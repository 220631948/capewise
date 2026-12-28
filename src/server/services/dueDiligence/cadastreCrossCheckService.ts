/**
 * ============================================================
 * FILE: src/server/services/dueDiligence/cadastreCrossCheckService.ts
 * PURPOSE:
 *   Deterministic cadastre cross-check engine for CapeWise due diligence.
 *   Compares extracted legal document fields (erf number, registered
 *   extent in m², zoning code, and servitude clauses) against City of
 *   Cape Town (CoCT) ArcGIS FeatureServer and optional PostGIS cadastre
 *   truth, producing a field-level discrepancy matrix (MATCH | MISMATCH |
 *   UNVERIFIED) with exact numeric extent deltas and advisory disclaimers.
 *
 * RESPONSIBILITIES:
 *   - Resolve live CoCT Property + Zoning cadastre truth by erf/suburb or
 *     EPSG:4326 [lng, lat] center, with optional PostGIS lookup hook.
 *   - Deterministically classify erfNumber, registeredExtentSqm, zoningCode,
 *     and servitudes as MATCH, MISMATCH, or UNVERIFIED.
 *   - Compute exact numeric extent delta (documentExtent - cadastreExtent)
 *     and percentage delta against configurable tolerance thresholds.
 *   - Keep every MISMATCH and UNVERIFIED finding explicitly advisory so
 *     CapeWise never claims legal clearance or replaces a conveyancer.
 *
 * ARCHITECTURE ROLE:
 *   Pure deterministic service consumed by dueDiligenceRoutes.ts and the
 *   agent-core document_extract_verify tool.
 * ============================================================
 */

import type {
  CadastreTruthRecord,
  CrossCheckStatus,
  DiscrepancyMatrixRow,
  DiscrepancySummaryCounts,
  ExtractedDocumentFields,
} from '../../../types/dueDiligence.ts';

export const DUE_DILIGENCE_ADVISORY_DISCLAIMER =
  'Advisory screening only. Automated document extraction and cadastre cross-checks do not constitute legal clearance, title certification, or conveyancing advice. Confirm all discrepancies, servitudes, and restrictive title conditions with a registered conveyancer and the Deeds Office.';

const COCT_PROPERTY_QUERY_URL =
  'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Property/FeatureServer/0/query';
const COCT_ZONING_QUERY_URL =
  'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Zoning/FeatureServer/0/query';

export interface ExtentToleranceOptions {
  /** Absolute tolerance in square meters (default: 1.0 m²). */
  absoluteToleranceSqm?: number;
  /** Relative percentage tolerance (default: 1.0%). */
  percentTolerance?: number;
}

export interface CrossCheckOutput {
  discrepancyMatrix: DiscrepancyMatrixRow[];
  summary: DiscrepancySummaryCounts;
  advisoryDisclaimer: string;
}

export function normalizeErfIdentifier(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const cleaned = raw
    .toUpperCase()
    .replace(/\b(?:ERF|PORTION|PTN|RE|REM|NO\.?|NUMBER)\b/g, ' ')
    .replace(/[^A-Z0-9]/g, '')
    .replace(/^0+(?=\d)/, '');
  return cleaned.length > 0 ? cleaned : null;
}

export function normalizeZoningCode(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim().toUpperCase();
  if (!trimmed) return null;

  // Extract standard CoCT DMS zoning code token if embedded in a longer label, e.g. "General Residential 4 (GR4)"
  const parenCode = trimmed.match(/\(([A-Z]{2,4}\d?[A-Z]?)\)/);
  if (parenCode) return parenCode[1];

  const directCode = trimmed.match(/\b(SR[12]|GR[1-6]|GB[1-7]|MU[1-3]|GI[12]|CO[12]|OS[1-3]|TR[12]|AG|RU|UT|LB[12])\b/);
  if (directCode) return directCode[1];

  return trimmed.replace(/\s+/g, ' ');
}

function normalizeServitudeText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Deterministic field-level cross-check between extracted document facts
 * and authoritative cadastre truth.
 */
export function crossCheckDocumentAgainstCadastre(
  extracted: ExtractedDocumentFields,
  cadastre: CadastreTruthRecord,
  options: ExtentToleranceOptions = {}
): CrossCheckOutput {
  const absTol = options.absoluteToleranceSqm ?? 1.0;
  const pctTol = options.percentTolerance ?? 1.0;

  const rows: DiscrepancyMatrixRow[] = [];

  // 1. Erf Number comparison
  const docErfNorm = normalizeErfIdentifier(extracted.erfNumber);
  const cadErfNorm = normalizeErfIdentifier(cadastre.erfNumber);
  let erfStatus: CrossCheckStatus = 'UNVERIFIED';
  let erfAdvisory = '';

  if (!docErfNorm || extracted.confidence.erfNumber === 'unreadable') {
    erfStatus = 'UNVERIFIED';
    erfAdvisory =
      extracted.unverifiedReasons.erfNumber ||
      'Advisory: Erf number could not be verified from the uploaded document. Confirm against the Deeds Office copy.';
  } else if (!cadErfNorm) {
    erfStatus = 'UNVERIFIED';
    erfAdvisory =
      'Advisory: Municipal cadastre erf record was unavailable for comparison. Confirm parcel identity manually.';
  } else if (docErfNorm === cadErfNorm) {
    erfStatus = 'MATCH';
    erfAdvisory = 'Extracted erf number matches the municipal cadastre record.';
  } else {
    erfStatus = 'MISMATCH';
    erfAdvisory = `Advisory mismatch: Document states Erf "${extracted.erfNumber}" while municipal cadastre records Erf "${cadastre.erfNumber}". Verify parcel selection and diagram linkage with a conveyancer.`;
  }

  rows.push({
    field: 'erfNumber',
    label: 'Erf Number',
    documentValue: extracted.erfNumber,
    cadastreValue: cadastre.erfNumber,
    status: erfStatus,
    advisory: erfAdvisory,
  });

  // 2. Registered Extent (m²) comparison with exact numeric delta
  const docExtent =
    typeof extracted.registeredExtentSqm === 'number' &&
    Number.isFinite(extracted.registeredExtentSqm) &&
    extracted.registeredExtentSqm > 0
      ? extracted.registeredExtentSqm
      : null;
  const cadExtent =
    typeof cadastre.extentSqm === 'number' &&
    Number.isFinite(cadastre.extentSqm) &&
    cadastre.extentSqm > 0
      ? cadastre.extentSqm
      : null;

  let extentStatus: CrossCheckStatus = 'UNVERIFIED';
  let numericDeltaSqm: number | null = null;
  let percentDelta: number | null = null;
  let extentAdvisory = '';

  if (docExtent === null || extracted.confidence.registeredExtentSqm === 'unreadable') {
    extentStatus = 'UNVERIFIED';
    extentAdvisory =
      extracted.unverifiedReasons.registeredExtentSqm ||
      'Advisory: Registered extent in square meters was not readable in the document. Verify against the approved Surveyor-General diagram.';
  } else if (cadExtent === null) {
    extentStatus = 'UNVERIFIED';
    extentAdvisory =
      'Advisory: Cadastre polygon area is unavailable for comparison. Confirm registered extent against Surveyor-General records.';
  } else {
    numericDeltaSqm = Number((docExtent - cadExtent).toFixed(2));
    percentDelta = Number((((docExtent - cadExtent) / cadExtent) * 100).toFixed(2));
    const withinTolerance =
      Math.abs(numericDeltaSqm) <= absTol || Math.abs(percentDelta) <= pctTol;

    if (withinTolerance) {
      extentStatus = 'MATCH';
      extentAdvisory = `Registered extent (${docExtent} m²) is within tolerance of cadastre extent (${cadExtent} m²; delta ${numericDeltaSqm >= 0 ? '+' : ''}${numericDeltaSqm} m²).`;
    } else {
      extentStatus = 'MISMATCH';
      extentAdvisory = `Advisory mismatch: Document extent (${docExtent} m²) differs from municipal cadastre (${cadExtent} m²) by ${numericDeltaSqm >= 0 ? '+' : ''}${numericDeltaSqm} m² (${percentDelta >= 0 ? '+' : ''}${percentDelta}%). Confirm boundaries with a land surveyor or conveyancer.`;
    }
  }

  rows.push({
    field: 'registeredExtentSqm',
    label: 'Registered Extent (m²)',
    documentValue: docExtent,
    cadastreValue: cadExtent,
    status: extentStatus,
    numericDeltaSqm,
    percentDelta,
    advisory: extentAdvisory,
  });

  // 3. Zoning Code comparison
  const docZoningNorm = normalizeZoningCode(extracted.zoningCode);
  const cadZoningNorm = normalizeZoningCode(cadastre.zoningCode);
  let zoningStatus: CrossCheckStatus = 'UNVERIFIED';
  let zoningAdvisory = '';

  if (!docZoningNorm || extracted.confidence.zoningCode === 'unreadable') {
    zoningStatus = 'UNVERIFIED';
    zoningAdvisory =
      extracted.unverifiedReasons.zoningCode ||
      'Advisory: Zoning code was absent or unreadable in this document (title deeds often omit zoning). Confirm against a CoCT zoning certificate.';
  } else if (!cadZoningNorm) {
    zoningStatus = 'UNVERIFIED';
    zoningAdvisory =
      'Advisory: Municipal zoning layer returned no code for this parcel. Verify zoning directly with the City of Cape Town.';
  } else if (docZoningNorm === cadZoningNorm) {
    zoningStatus = 'MATCH';
    zoningAdvisory = `Document zoning (${docZoningNorm}) matches municipal DMS zoning (${cadZoningNorm}).`;
  } else {
    zoningStatus = 'MISMATCH';
    zoningAdvisory = `Advisory mismatch: Document indicates zoning "${extracted.zoningCode}" (${docZoningNorm}) while municipal GIS records "${cadastre.zoningCode}" (${cadZoningNorm}). Confirm whether a rezoning or scheme amendment is pending.`;
  }

  rows.push({
    field: 'zoningCode',
    label: 'Zoning Code',
    documentValue: extracted.zoningCode,
    cadastreValue: cadastre.zoningCode,
    status: zoningStatus,
    advisory: zoningAdvisory,
  });

  // 4. Servitudes comparison
  const docServitudes = Array.isArray(extracted.servitudeClauses)
    ? extracted.servitudeClauses.filter((s) => typeof s === 'string' && s.trim().length > 0)
    : [];
  const cadServitudes = cadastre.knownServitudes;

  let servStatus: CrossCheckStatus = 'UNVERIFIED';
  let servAdvisory = '';

  if (extracted.confidence.servitudeClauses === 'unreadable') {
    servStatus = 'UNVERIFIED';
    servAdvisory =
      extracted.unverifiedReasons.servitudes ||
      'Advisory: Servitude clauses could not be read reliably from the document. Manual conveyancer review of the title deed is required.';
  } else if (cadServitudes === null) {
    servStatus = 'UNVERIFIED';
    servAdvisory =
      docServitudes.length > 0
        ? `Advisory: Document cites ${docServitudes.length} servitude clause(s), which cannot be auto-cleared against municipal GIS layers alone. Confirm registered servitudes with a conveyancer.`
        : 'Advisory: No servitude clauses were extracted, and municipal GIS does not contain private deed servitudes. Confirm absence of unmapped servitudes with a conveyancer.';
  } else {
    const normDoc = docServitudes.map(normalizeServitudeText);
    const normCad = cadServitudes.map(normalizeServitudeText);

    const allDocInCad = normDoc.every((ds) =>
      normCad.some((cs) => cs.includes(ds) || ds.includes(cs))
    );
    const allCadInDoc = normCad.every((cs) =>
      normDoc.some((ds) => ds.includes(cs) || cs.includes(ds))
    );

    if (docServitudes.length === 0 && cadServitudes.length === 0) {
      servStatus = 'UNVERIFIED';
      servAdvisory =
        'Advisory: Neither the document nor the cadastre register lists servitudes; confirm unmapped servitudes with a conveyancer before commitment.';
    } else if (allDocInCad && allCadInDoc) {
      servStatus = 'MATCH';
      servAdvisory = `Extracted servitude clause(s) align with the ${cadServitudes.length} recorded cadastre servitude(s). Advisory only — confirm wording with a conveyancer.`;
    } else {
      servStatus = 'MISMATCH';
      servAdvisory = `Advisory mismatch: Extracted servitude clauses (${docServitudes.length}) differ from recorded cadastre servitudes (${cadServitudes.length}). Conveyancer inspection of registered title deed endorsements is required.`;
    }
  }

  rows.push({
    field: 'servitudes',
    label: 'Servitudes',
    documentValue: docServitudes.length > 0 ? docServitudes : null,
    cadastreValue: cadServitudes,
    status: servStatus,
    advisory: servAdvisory,
  });

  const summary: DiscrepancySummaryCounts = {
    matchCount: rows.filter((r) => r.status === 'MATCH').length,
    mismatchCount: rows.filter((r) => r.status === 'MISMATCH').length,
    unverifiedCount: rows.filter((r) => r.status === 'UNVERIFIED').length,
  };

  return {
    discrepancyMatrix: rows,
    summary,
    advisoryDisclaimer: DUE_DILIGENCE_ADVISORY_DISCLAIMER,
  };
}

export interface CadastreLookupInput {
  erfNumber?: string | null;
  suburb?: string | null;
  parcelId?: string | null;
  center?: [number, number] | null;
  providedCadastre?: Partial<CadastreTruthRecord> | null;
}

export interface CadastreLookupDeps {
  fetchImpl?: typeof fetch;
  postgisLookup?: (input: {
    erfNumber?: string | null;
    suburb?: string | null;
    parcelId?: string | null;
    center?: [number, number] | null;
  }) => Promise<CadastreTruthRecord | null>;
  now?: () => Date;
}

function escapeSqlLiteral(val: string): string {
  return val.replace(/'/g, "''").trim();
}

/**
 * Resolves authoritative cadastre truth from:
 *   1. Provided verified parcel context (when caller supplies live ParcelDetailPage / ProjectDetailPage cadastre),
 *   2. Optional PostGIS lookup hook (when SQL_HOST / PostGIS is active),
 *   3. Live CoCT ArcGIS Property + Zoning FeatureServers.
 * Never fabricates fallback numbers if upstream sources are unavailable.
 */
export async function resolveCadastreTruth(
  input: CadastreLookupInput,
  deps: CadastreLookupDeps = {}
): Promise<CadastreTruthRecord> {
  const nowIso = (deps.now ? deps.now() : new Date()).toISOString();

  // 1. Optional PostGIS lookup (when configured/injected)
  if (deps.postgisLookup) {
    try {
      const pgRecord = await deps.postgisLookup({
        erfNumber: input.erfNumber,
        suburb: input.suburb,
        parcelId: input.parcelId,
        center: input.center,
      });
      if (pgRecord && (pgRecord.erfNumber || pgRecord.extentSqm || pgRecord.zoningCode)) {
        return pgRecord;
      }
    } catch {
      // Fall through to CoCT live FeatureServer or provided record
    }
  }

  // 2. Live CoCT ArcGIS FeatureServer query (by center or erfNumber)
  const fetchImpl = deps.fetchImpl ?? fetch;
  const hasValidCenter =
    Array.isArray(input.center) &&
    input.center.length === 2 &&
    Number.isFinite(input.center[0]) &&
    Number.isFinite(input.center[1]) &&
    Math.abs(input.center[0]) >= 0.001 &&
    Math.abs(input.center[1]) >= 0.001 &&
    input.center[0] >= -180 &&
    input.center[0] <= 180 &&
    input.center[1] >= -90 &&
    input.center[1] <= 90;

  const cleanErf = normalizeErfIdentifier(input.erfNumber);

  if (hasValidCenter || cleanErf) {
    try {
      const params = new URLSearchParams({
        f: 'geojson',
        outFields: 'OBJECTID,SL_LAND_PRCL_KEY,PRTY_NMBR,OFC_SBRB_NAME,ZONING,Shape__Area',
        returnGeometry: 'false',
        resultRecordCount: '1',
      });

      if (hasValidCenter && input.center) {
        params.set(
          'geometry',
          JSON.stringify({ x: input.center[0], y: input.center[1], spatialReference: { wkid: 4326 } })
        );
        params.set('geometryType', 'esriGeometryPoint');
        params.set('inSR', '4326');
        params.set('spatialRel', 'esriSpatialRelIntersects');
        params.set('where', '1=1');
      } else if (cleanErf) {
        const suburbFilter = input.suburb?.trim()
          ? ` AND UPPER(OFC_SBRB_NAME) = '${escapeSqlLiteral(input.suburb.toUpperCase())}'`
          : '';
        params.set('where', `PRTY_NMBR = '${escapeSqlLiteral(cleanErf)}'${suburbFilter}`);
      }

      const propRes = await fetchImpl(`${COCT_PROPERTY_QUERY_URL}?${params.toString()}`, {
        signal: AbortSignal.timeout(8_000),
      });

      if (propRes.ok) {
        const propJson = (await propRes.json()) as {
          features?: Array<{ properties?: Record<string, unknown> }>;
        };
        const props = propJson?.features?.[0]?.properties;
        if (props) {
          let zoningCode =
            typeof props.ZONING === 'string' && props.ZONING.trim().length > 0
              ? props.ZONING.trim()
              : null;

          // Enrich zoning from Zoning FeatureServer if Property layer omitted it and we have center
          if (!zoningCode && hasValidCenter && input.center) {
            try {
              const zParams = new URLSearchParams({
                f: 'geojson',
                geometry: JSON.stringify({
                  x: input.center[0],
                  y: input.center[1],
                  spatialReference: { wkid: 4326 },
                }),
                geometryType: 'esriGeometryPoint',
                inSR: '4326',
                spatialRel: 'esriSpatialRelIntersects',
                outFields: 'INT_ZONE_CODE,INT_ZONE_DESC,ZONING',
                returnGeometry: 'false',
                resultRecordCount: '1',
                where: '1=1',
              });
              const zRes = await fetchImpl(`${COCT_ZONING_QUERY_URL}?${zParams.toString()}`, {
                signal: AbortSignal.timeout(6_000),
              });
              if (zRes.ok) {
                const zJson = (await zRes.json()) as {
                  features?: Array<{ properties?: Record<string, unknown> }>;
                };
                const zProps = zJson?.features?.[0]?.properties;
                zoningCode =
                  (typeof zProps?.INT_ZONE_CODE === 'string' && zProps.INT_ZONE_CODE.trim()) ||
                  (typeof zProps?.ZONING === 'string' && zProps.ZONING.trim()) ||
                  null;
              }
            } catch {
              // Keep zoningCode null if secondary zoning fetch fails
            }
          }

          const rawArea = props.Shape__Area ?? props.SHAPE_Area;
          const areaNum =
            typeof rawArea === 'number' && Number.isFinite(rawArea) && rawArea > 0
              ? Number(rawArea.toFixed(2))
              : null;

          const parcelKey =
            props.SL_LAND_PRCL_KEY !== undefined && props.SL_LAND_PRCL_KEY !== null
              ? `cct-${String(props.SL_LAND_PRCL_KEY)}`
              : props.OBJECTID !== undefined && props.OBJECTID !== null
                ? `cct-${String(props.OBJECTID)}`
                : input.parcelId ?? null;

          return {
            source: 'coct-live',
            parcelId: parcelKey,
            erfNumber:
              props.PRTY_NMBR !== undefined && props.PRTY_NMBR !== null
                ? String(props.PRTY_NMBR).trim()
                : input.erfNumber ?? null,
            suburb:
              typeof props.OFC_SBRB_NAME === 'string' && props.OFC_SBRB_NAME.trim().length > 0
                ? props.OFC_SBRB_NAME.trim()
                : input.suburb ?? null,
            extentSqm: areaNum ?? input.providedCadastre?.extentSqm ?? null,
            zoningCode: zoningCode ?? input.providedCadastre?.zoningCode ?? null,
            knownServitudes: input.providedCadastre?.knownServitudes ?? null,
            retrievedAt: nowIso,
          };
        }
      }
    } catch {
      // Fall through to provided cadastre context or unavailable record
    }
  }

  // 3. Provided live cadastre record (e.g. already loaded on ParcelDetailPage)
  if (
    input.providedCadastre &&
    (input.providedCadastre.erfNumber ||
      input.providedCadastre.extentSqm ||
      input.providedCadastre.zoningCode)
  ) {
    return {
      source: input.providedCadastre.source ?? 'provided',
      parcelId: input.providedCadastre.parcelId ?? input.parcelId ?? null,
      erfNumber: input.providedCadastre.erfNumber ?? input.erfNumber ?? null,
      suburb: input.providedCadastre.suburb ?? input.suburb ?? null,
      extentSqm:
        typeof input.providedCadastre.extentSqm === 'number' &&
        Number.isFinite(input.providedCadastre.extentSqm) &&
        input.providedCadastre.extentSqm > 0
          ? Number(input.providedCadastre.extentSqm.toFixed(2))
          : null,
      zoningCode: input.providedCadastre.zoningCode ?? null,
      knownServitudes: input.providedCadastre.knownServitudes ?? null,
      retrievedAt: input.providedCadastre.retrievedAt ?? nowIso,
    };
  }

  return {
    source: 'unavailable',
    parcelId: input.parcelId ?? null,
    erfNumber: input.erfNumber ?? null,
    suburb: input.suburb ?? null,
    extentSqm: null,
    zoningCode: null,
    knownServitudes: null,
    retrievedAt: nowIso,
  };
}
