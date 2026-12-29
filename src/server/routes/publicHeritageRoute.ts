/**
 * ============================================================
 * FILE: src/server/routes/publicHeritageRoute.ts
 * PURPOSE:
 *   Rate-limited public Express handler for GET /api/public/heritage/screen.
 *   Evaluates single-parcel Cape Town Heritage Protection Overlay Zone (HPOZ)
 *   status via live CoCT ODP_SPLIT_3 caching with fail-soft static fallback,
 *   NHRA Section 34 (60-year rule), NHRA Section 38 (>5,000 m² NID threshold),
 *   and StatutoryHardBlockerService heritage classifications.
 *
 * RESPONSIBILITIES:
 *   - Validate and sanitize Erf, suburb, coordinates, yearBuilt, structureAgeYears, and extentM2
 *   - Reject invalid or [0, 0] coordinates fail-closed with HTTP 400
 *   - Resolve parcel coordinates via live CoCT Erf lookup (with 409 suburb disambiguation)
 *     or explicit WGS84 [lng, lat], with honest DEMO_FIXTURE_CADASTRE fallback for demo fixtures
 *   - Call HeritageService.checkHeritageStatusLive() (15-minute TTL cache + static fallback)
 *   - Attach HERITAGE_GRADE_1_OR_2 (FATAL_BLOCKER) and HERITAGE_STRUCTURE_60YR (CONDITIONAL_GATE)
 *     findings from StatutoryHardBlockerService.evaluate()
 *   - Enforce COCT_COMMERCIAL_CLEARANCE_APPROVED = false (single-parcel advisory verdicts only,
 *     no bulk HPOZ GeoJSON or raw ODP table exports) and WD_STAT_01_NO_PI_CLEARED = false
 *     (no personal owner details, always include POPIA warranty notice and statutory disclaimer)
 *
 * ARCHITECTURE ROLE:
 *   Public route handler mounted at GET /api/public/heritage/screen behind planningLimiter
 *   in server.ts. Keeps GET /api/planning/heritage/:parcelId and POST /api/permitwise/blockers
 *   fail-closed behind requireAuth().
 *
 * KEY ELEMENTS:
 *   - handlePublicHeritageScreenRequest(req, res, deps?)
 *   - PublicHeritageScreenDeps
 *   - PublicHeritageScreenResponse
 *
 * DEPENDENCIES:
 *   - ../../services/planning/HeritageService
 *   - ../../services/planning/heritageDisclaimer
 *   - ../../services/permitwise/StatutoryHardBlockerService
 *   - ../commercial/coctErfLookupService
 *   - ../../utils/coordinateGuards
 *   - ../../config/complianceFlags
 *
 * DATA FLOW:
 *   Input: GET /api/public/heritage/screen?erf=...&suburb=...&yearBuilt=...&extentM2=...
 *   Output: Single-parcel advisory heritage screening JSON with provenance and blocker verdicts
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for public /heritage screener and R450 Tier 2 dossier funnel.
 *
 * AI AGENT NOTES:
 *   - Never expose bulk HPOZ GeoJSON polygons or owner PII on this public endpoint.
 *   - Never label any parcel as heritage-clear.
 *   - Coordinate order is strictly EPSG:4326 [longitude, latitude]; reject [0, 0].
 * ============================================================
 */

import {
  HeritageService,
  type HeritageCheckOptions,
  type HeritageStatusResult,
} from '../../services/planning/HeritageService';
import {
  HERITAGE_STATUTORY_DISCLAIMER,
  deriveHeritageRequiredApprovals,
} from '../../services/planning/heritageDisclaimer';
import {
  StatutoryHardBlockerService,
  type AssessmentVerdict,
  type BlockerEvidenceStatus,
  type StatutoryHardBlockerFinding,
} from '../../services/permitwise/StatutoryHardBlockerService';
import {
  CoctCadastreUnavailableError,
  lookupLiveCoctErf,
  type CoctErfLookupResult,
  type CoctLookupOptions,
} from '../commercial/coctErfLookupService';
import {
  NULL_ISLAND_EPSILON_1E4,
  isValidLngLat,
} from '../../utils/coordinateGuards';
import { WD_STAT_01_NO_PI_CLEARED } from '../../config/complianceFlags';

const VALID_ERF_RE = /^[A-Za-z0-9\-/ ]{1,32}$/;
const MAX_SUBURB_LEN = 80;
const MIN_YEAR_BUILT = 1600;
const MAX_STRUCTURE_AGE = 500;
const MAX_EXTENT_M2 = 10_000_000;
const SECTION_38_THRESHOLD_M2 = 5000;

export interface PublicHeritageParcelStoreRecord {
  id: string;
  erfNumber?: string;
  suburb?: string;
  municipality?: string;
  zoningCode?: string;
  extentM2?: number | null;
  center?: { lng: number; lat: number };
  centroidLng?: number;
  centroidLat?: number;
  lngLat?: [number, number];
}

export interface PublicHeritageScreenDeps {
  parcelsStore?: PublicHeritageParcelStoreRecord[];
  lookupLiveErf?: (
    erfNumber: string,
    suburb?: string,
    options?: CoctLookupOptions
  ) => Promise<CoctErfLookupResult>;
  fetchImpl?: typeof fetch;
  live?: boolean;
  now?: () => Date;
}

export interface PublicHeritageBlockerSummary {
  verdict: AssessmentVerdict;
  hasFatalBlocker: boolean;
  fatalBlockersCount: number;
  conditionalGatesCount: number;
  approvalPathway: string;
  evidenceStatus: BlockerEvidenceStatus;
  findings: StatutoryHardBlockerFinding[];
  statutoryNotices: string[];
}

export interface PublicHeritageScreenResponse {
  success: true;
  timestamp: string;
  parcel: {
    parcelId: string;
    erfNumber: string;
    sg26Code: string | null;
    suburb: string;
    municipality: string;
    zoning: string | null;
    extentM2: number | null;
    coordinates: [number, number];
    provenance: 'live-cadastre' | 'DEMO_FIXTURE_CADASTRE' | 'user-coordinates';
  };
  assessment: HeritageStatusResult;
  blockers: PublicHeritageBlockerSummary;
  section38: {
    triggered: boolean;
    thresholdM2: number;
    extentM2: number | null;
    notice: string;
  };
  requiredApprovals: string[];
  hasRenovationRiskTrigger: boolean;
  provenance: {
    dataSource: 'cct-odp-split3-live' | 'cct-hpoz-static-seed';
    datasetId: string;
    datasetVersionDate: string;
    retrievedAt: string;
    liveFallbackReason: string | null;
    parcelProvenance: 'live-cadastre' | 'DEMO_FIXTURE_CADASTRE' | 'user-coordinates';
  };
  disclaimer: string;
  popiaNotice: string;
}

function getPublicPopiaNotice(cleared: boolean = WD_STAT_01_NO_PI_CLEARED): string {
  if (cleared) {
    return 'POPIA Notice: Legal counsel clearance verified for non-personal property pack distribution.';
  }
  return 'POPIA Notice: Personal owner details are redacted in public previews. Unqualified bank-submission POPIA warranties remain gated pending legal counsel sign-off (WD-STAT-01).';
}

function readSingleQueryParam(value: unknown): string {
  if (Array.isArray(value)) {
    return typeof value[0] === 'string' || typeof value[0] === 'number'
      ? String(value[0]).trim()
      : '';
  }
  if (typeof value === 'string' || typeof value === 'number') {
    return String(value).trim();
  }
  return '';
}

function extractFixtureCoords(record: PublicHeritageParcelStoreRecord): [number, number] | null {
  const lng =
    record.center?.lng ??
    record.centroidLng ??
    (Array.isArray(record.lngLat) ? record.lngLat[0] : null);
  const lat =
    record.center?.lat ??
    record.centroidLat ??
    (Array.isArray(record.lngLat) ? record.lngLat[1] : null);
  if (
    typeof lng === 'number' &&
    typeof lat === 'number' &&
    isValidLngLat(lng, lat, NULL_ISLAND_EPSILON_1E4)
  ) {
    return [lng, lat];
  }
  return null;
}

export async function handlePublicHeritageScreenRequest(
  req: {
    query?: Record<string, unknown>;
  },
  res: {
    status: (code: number) => { json: (data: unknown) => unknown };
    json: (data: unknown) => unknown;
    setHeader?: (name: string, value: string) => void;
  },
  deps?: PublicHeritageScreenDeps
): Promise<void> {
  const query = req.query ?? {};
  const nowDate = deps?.now ? deps.now() : new Date();
  const currentYear = nowDate.getFullYear();

  const rawErf = readSingleQueryParam(query.erf ?? query.erfNumber);
  const cleanErf = rawErf.replace(/^erf\s*/i, '').trim();
  const rawSuburb = readSingleQueryParam(query.suburb).slice(0, MAX_SUBURB_LEN);
  const rawLng = readSingleQueryParam(query.lng);
  const rawLat = readSingleQueryParam(query.lat);
  const rawYearBuilt = readSingleQueryParam(query.yearBuilt);
  const rawStructureAge = readSingleQueryParam(query.structureAgeYears);
  const rawExtentM2 = readSingleQueryParam(query.extentM2 ?? query.extent);

  // 1. Validate optional scalar inputs strictly
  if (cleanErf && !VALID_ERF_RE.test(cleanErf)) {
    res.status(400).json({
      success: false,
      error: 'Invalid Erf number format. Use letters, digits, hyphens, or slashes up to 32 characters.',
      code: 'INVALID_ERF',
    });
    return;
  }

  let yearBuilt: number | undefined;
  if (rawYearBuilt) {
    const parsedYear = Number(rawYearBuilt);
    if (
      !Number.isFinite(parsedYear) ||
      !Number.isInteger(parsedYear) ||
      parsedYear < MIN_YEAR_BUILT ||
      parsedYear > currentYear + 1
    ) {
      res.status(400).json({
        success: false,
        error: `Invalid construction year. Provide a whole year between ${MIN_YEAR_BUILT} and ${currentYear + 1}.`,
        code: 'INVALID_YEAR_BUILT',
      });
      return;
    }
    yearBuilt = parsedYear;
  }

  let structureAgeYears: number | undefined;
  if (rawStructureAge) {
    const parsedAge = Number(rawStructureAge);
    if (
      !Number.isFinite(parsedAge) ||
      !Number.isInteger(parsedAge) ||
      parsedAge < 0 ||
      parsedAge > MAX_STRUCTURE_AGE
    ) {
      res.status(400).json({
        success: false,
        error: `Invalid structure age. Provide a whole number of years between 0 and ${MAX_STRUCTURE_AGE}.`,
        code: 'INVALID_STRUCTURE_AGE',
      });
      return;
    }
    structureAgeYears = parsedAge;
  }

  let userExtentM2: number | null = null;
  if (rawExtentM2) {
    const parsedExtent = Number(rawExtentM2);
    if (!Number.isFinite(parsedExtent) || parsedExtent <= 0 || parsedExtent > MAX_EXTENT_M2) {
      res.status(400).json({
        success: false,
        error: 'Invalid site extent. Provide a positive square-metre area.',
        code: 'INVALID_EXTENT',
      });
      return;
    }
    userExtentM2 = Math.round(parsedExtent);
  }

  // 2. Validate explicit coordinates when supplied (strict EPSG:4326 + reject [0, 0])
  const hasAnyCoord = Boolean(rawLng || rawLat);
  let explicitCoordinates: [number, number] | null = null;
  if (hasAnyCoord) {
    if (!rawLng || !rawLat) {
      res.status(400).json({
        success: false,
        error: 'Both longitude (lng) and latitude (lat) are required when screening by coordinates.',
        code: 'INVALID_COORDINATES',
      });
      return;
    }
    const lng = Number(rawLng);
    const lat = Number(rawLat);
    if (!isValidLngLat(lng, lat, NULL_ISLAND_EPSILON_1E4)) {
      res.status(400).json({
        success: false,
        error: 'Coordinates must be valid WGS84 [longitude, latitude] values and cannot be [0, 0].',
        code: 'INVALID_COORDINATES',
      });
      return;
    }
    explicitCoordinates = [lng, lat];
  }

  if (!cleanErf && !explicitCoordinates) {
    res.status(400).json({
      success: false,
      error: 'Provide an Erf number (erf) or valid WGS84 coordinates (lng and lat) to run a heritage screening.',
      code: 'MISSING_QUERY_PARAMS',
    });
    return;
  }

  // 3. Resolve parcel context & coordinates
  let resolvedParcel: PublicHeritageScreenResponse['parcel'] | null = null;

  if (explicitCoordinates) {
    resolvedParcel = {
      parcelId: cleanErf ? `erf-${cleanErf}` : `coord-${explicitCoordinates[0].toFixed(5)}-${explicitCoordinates[1].toFixed(5)}`,
      erfNumber: cleanErf || 'Coordinate Screening',
      sg26Code: null,
      suburb: rawSuburb || 'Cape Town',
      municipality: 'City of Cape Town',
      zoning: null,
      extentM2: userExtentM2,
      coordinates: explicitCoordinates,
      provenance: 'user-coordinates',
    };
  } else {
    const lookupFn = deps?.lookupLiveErf ?? lookupLiveCoctErf;
    let liveUnavailable = false;

    try {
      const lookupResult = await lookupFn(cleanErf.toUpperCase(), rawSuburb ? rawSuburb.toUpperCase() : undefined, {
        fetchFn: deps?.fetchImpl,
      });

      if (lookupResult.status === 'ambiguous') {
        res.status(409).json({
          success: false,
          error: 'Multiple Cape Town suburbs match this Erf number. Select a suburb to continue.',
          code: 'ERF_AMBIGUOUS',
          suburbs: lookupResult.suburbs,
        });
        return;
      }

      if (lookupResult.status === 'found' && lookupResult.parcel.coordinates) {
        const [lng, lat] = lookupResult.parcel.coordinates;
        if (!isValidLngLat(lng, lat, NULL_ISLAND_EPSILON_1E4)) {
          res.status(422).json({
            success: false,
            error: 'Resolved cadastre parcel lacks valid WGS84 centroid coordinates.',
            code: 'INVALID_PARCEL_COORDINATES',
          });
          return;
        }
        resolvedParcel = {
          parcelId: lookupResult.parcel.sg26Code || `erf-${lookupResult.parcel.erfNumber}`,
          erfNumber: lookupResult.parcel.erfNumber,
          sg26Code: lookupResult.parcel.sg26Code || null,
          suburb: lookupResult.parcel.suburb || rawSuburb || 'Cape Town',
          municipality: lookupResult.parcel.municipality || 'City of Cape Town',
          zoning: lookupResult.parcel.zoning || null,
          extentM2: userExtentM2 ?? lookupResult.parcel.extentM2 ?? null,
          coordinates: [lng, lat],
          provenance: 'live-cadastre',
        };
      }
    } catch (err) {
      if (err instanceof CoctCadastreUnavailableError) {
        liveUnavailable = true;
      } else {
        liveUnavailable = true;
      }
    }

    // Honest fail-soft lookup against deterministic demo fixture store if live CoCT returned no match or was unavailable
    if (!resolvedParcel) {
      const store = deps?.parcelsStore ?? [];
      const normalizedErf = cleanErf.toLowerCase();
      const normalizedSuburb = rawSuburb.toLowerCase();
      const fixtureMatch = store.find((p) => {
        const erfMatch =
          (p.erfNumber && p.erfNumber.toLowerCase() === normalizedErf) ||
          p.id.toLowerCase() === normalizedErf ||
          p.id.toLowerCase() === `wcgp-${normalizedErf}`;
        if (!erfMatch) return false;
        if (normalizedSuburb && p.suburb) {
          return p.suburb.toLowerCase().includes(normalizedSuburb);
        }
        return true;
      });

      const fixtureCoords = fixtureMatch ? extractFixtureCoords(fixtureMatch) : null;
      if (fixtureMatch && fixtureCoords) {
        resolvedParcel = {
          parcelId: fixtureMatch.id,
          erfNumber: fixtureMatch.erfNumber || cleanErf,
          sg26Code: null,
          suburb: fixtureMatch.suburb || rawSuburb || 'Cape Town',
          municipality: fixtureMatch.municipality || 'City of Cape Town',
          zoning: fixtureMatch.zoningCode || null,
          extentM2:
            userExtentM2 ??
            (typeof fixtureMatch.extentM2 === 'number' && fixtureMatch.extentM2 > 0
              ? Math.round(fixtureMatch.extentM2)
              : null),
          coordinates: fixtureCoords,
          provenance: 'DEMO_FIXTURE_CADASTRE',
        };
      } else if (liveUnavailable) {
        res.status(503).json({
          success: false,
          error:
            'City of Cape Town cadastre lookup is temporarily unavailable. Please try again shortly or screen using coordinates.',
          code: 'COCT_CADASTRE_UNAVAILABLE',
        });
        return;
      } else {
        res.status(404).json({
          success: false,
          error: rawSuburb
            ? `No City of Cape Town parcel found for Erf ${cleanErf} in ${rawSuburb}.`
            : `No City of Cape Town parcel found for Erf ${cleanErf}.`,
          code: rawSuburb ? 'ERF_NOT_FOUND_IN_SUBURB' : 'ERF_NOT_FOUND',
        });
        return;
      }
    }
  }

  // 4. Live HPOZ & Section 34 evaluation (server-side 15m TTL cache + static fallback)
  const heritageOptions: HeritageCheckOptions = {
    yearBuilt,
    structureAgeYears,
    source: yearBuilt !== undefined || structureAgeYears !== undefined ? 'user-entered' : undefined,
  };

  const assessment =
    deps?.live === false
      ? HeritageService.checkHeritageStatus(resolvedParcel.coordinates, heritageOptions)
      : await HeritageService.checkHeritageStatusLive(resolvedParcel.coordinates, heritageOptions, {
          fetchImpl: deps?.fetchImpl,
          timeoutMs: 12_000,
        });

  // 5. Attach StatutoryHardBlockerService heritage blocker classifications
  const evidenceProvenance: BlockerEvidenceStatus =
    resolvedParcel.provenance === 'DEMO_FIXTURE_CADASTRE'
      ? 'DEMO_FIXTURE_SPATIAL'
      : assessment.dataSource === 'cct-odp-split3-live' && resolvedParcel.provenance === 'live-cadastre'
        ? 'SERVER_VERIFIED_SPATIAL'
        : 'USER_SUPPLIED_UNVERIFIED';

  const blockerAssessment = StatutoryHardBlockerService.evaluate(
    resolvedParcel.sg26Code || resolvedParcel.parcelId,
    {
      evidenceProvenance,
      subScreeners: {
        heritageScreener: {
          verdict:
            assessment.verdict === 'REVIEW_REQUIRED' ? 'UNKNOWN_COVERAGE' : assessment.verdict,
          grade: assessment.grade ?? undefined,
          isStructureAge60Plus: assessment.section34.isStructureAge60Plus,
          structureAgeYears: assessment.section34.ageYears,
          source: assessment.section34.source,
          section34: {
            yearBuilt: assessment.section34.yearBuilt,
            ageYears: assessment.section34.ageYears,
            isStructureAge60Plus: assessment.section34.isStructureAge60Plus,
            source: assessment.section34.source,
          },
        },
      },
    }
  );

  const heritageFindings = blockerAssessment.findings.filter(
    (f) => f.key === 'HERITAGE_GRADE_1_OR_2' || f.key === 'HERITAGE_STRUCTURE_60YR'
  );
  const hasGrade1Or2FatalBlocker = heritageFindings.some(
    (f) => f.key === 'HERITAGE_GRADE_1_OR_2' && f.active
  );

  // 6. NHRA Section 38 (>5,000 m² NID threshold) & required approvals
  const effectiveExtentM2 = resolvedParcel.extentM2;
  const section38Triggered =
    effectiveExtentM2 !== null && effectiveExtentM2 > SECTION_38_THRESHOLD_M2;
  const section38Notice =
    effectiveExtentM2 === null
      ? 'Site extent not available from cadastre. Enter the erf extent in square metres to screen the NHRA Section 38 5,000 m² Notice of Intent to Develop (NID) threshold.'
      : section38Triggered
        ? `Site extent (${effectiveExtentM2.toLocaleString()} m²) exceeds 5,000 m². A Notice of Intent to Develop (NID) to Heritage Western Cape is required under NHRA Section 38.`
        : `Site extent (${effectiveExtentM2.toLocaleString()} m²) is below the 5,000 m² single-erf NID threshold. Confirm whether cumulative development or consolidation triggers NHRA Section 38.`;

  const requiredApprovals = deriveHeritageRequiredApprovals(
    assessment,
    section38Triggered,
    hasGrade1Or2FatalBlocker
  );

  const hasRenovationRiskTrigger =
    assessment.verdict === 'INSIDE_MAPPED_HPOZ' ||
    assessment.verdict === 'WITHIN_50M_BUFFER' ||
    hasGrade1Or2FatalBlocker ||
    assessment.section34.section34Triggered ||
    assessment.section34.source === 'unverified' ||
    section38Triggered;

  const dataSource = assessment.dataSource ?? 'cct-hpoz-static-seed';

  res.setHeader?.('Cache-Control', 'private, max-age=60');
  res.status(200).json({
    success: true,
    timestamp: nowDate.toISOString(),
    parcel: resolvedParcel,
    assessment,
    blockers: {
      verdict: blockerAssessment.verdict,
      hasFatalBlocker: blockerAssessment.hasFatalBlocker,
      fatalBlockersCount: blockerAssessment.fatalBlockersCount,
      conditionalGatesCount: blockerAssessment.conditionalGatesCount,
      approvalPathway: blockerAssessment.approvalPathway,
      evidenceStatus: blockerAssessment.evidenceStatus,
      findings: heritageFindings,
      statutoryNotices: blockerAssessment.statutoryNotices,
    },
    section38: {
      triggered: section38Triggered,
      thresholdM2: SECTION_38_THRESHOLD_M2,
      extentM2: effectiveExtentM2,
      notice: section38Notice,
    },
    requiredApprovals,
    hasRenovationRiskTrigger,
    provenance: {
      dataSource,
      datasetId: assessment.datasetId,
      datasetVersionDate: assessment.datasetVersionDate,
      retrievedAt: assessment.retrievedAt,
      liveFallbackReason: assessment.liveFallbackReason ?? null,
      parcelProvenance: resolvedParcel.provenance,
    },
    disclaimer: HERITAGE_STATUTORY_DISCLAIMER,
    popiaNotice: getPublicPopiaNotice(),
  } satisfies PublicHeritageScreenResponse);
}
