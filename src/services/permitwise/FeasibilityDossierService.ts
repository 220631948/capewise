/**
 * ============================================================
 * FILE: src/services/permitwise/FeasibilityDossierService.ts
 * PURPOSE:
 *   Immutable Feasibility Dossier Generation engine (FEAT-PERM-004, FEAT-COMM-002).
 *   Aggregates statutory zoning rights (PBI-026), Section 42 departure evaluations
 *   (PBI-027), opportunity scoring (PBI-028), and 3D massing envelope metrics
 *   (PBI-008) into a cryptographically sealed snapshot under a Dual-Profile Engine
 *   (Profile A: Tier 1 Factual Snapshot R199; Profile B: Tier 2 Mathematical Pre-Feasibility R450).
 *
 * RESPONSIBILITIES:
 *   - Compile parcel identity, DMS 2015 rights, departures, and scoring
 *   - Generate deterministic SHA-256 cryptographic seal of canonical payload (ReportSealEngine)
 *   - Derive verifiable short code ("CW-" + 8-char hex prefix)
 *   - Implement Dual-Model rates engine (promulgated coctFY2025 vs interim uniform rate)
 *   - Enforce High Court litigation notice (SAPOA v City of Cape Town, 30 April 2026)
 *   - Enforce POPIA separable identity layer (natural-person registered owner redaction)
 *   - Quarantine synthetic hazard fixtures (floodlines fail-closed with DATA_NOT_RELEASED)
 *   - Expose statutory safe-harbor notices per RES-027 (Act 36 of 2002) and RES-028 (CoCT Policy 27781)
 *
 * ARCHITECTURE ROLE:
 *   Core domain service consumed by FeasibilityDossierExportModal.tsx, commercial
 *   checkout endpoints, and PermitWise authenticated route handlers.
 *
 * KEY ELEMENTS:
 *   - FeasibilityDossierService (generateDossier)
 *   - FeasibilityDossierPayload
 *   - FeasibilityDossierOptions
 *
 * DEPENDENCIES:
 *   - @/types/spatial (ErfRecord)
 *   - @/services/ZoningEnvelopeMassingService (calculateStatutoryBulk, getDmsZoningParams)
 *   - @/services/reports/browserSealDigest (computeArtifactDigestAsync)
 *   - @/utils/feasibilityDossierBuilder (buildBaseFeasibilityDossierPayload)
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Delegated base dossier construction (dual-model rates, SAPOA judicial
 *     notice, DMS 2015 zoning rights, canonical SHA-256 sealing, statutory provenance) to
 *     src/utils/feasibilityDossierBuilder.ts (which composes municipalRatesCalculator.ts,
 *     dmsZoningRightsMapper.ts, and dossierStatutoryConstants.ts) while keeping
 *     TIER_2_FEASIBILITY enrichment here.
 *   - 2026-12-25: Switched SHA-256 sealing from Node-only ReportSealEngine.ts to
 *     browser-safe Web Crypto helpers in browserSealDigest.ts so Vite client bundles
 *     do not import node:crypto.
 *   - 2026-10-27: Zoning fail-closed. An absent code, or one the DMS schedule does not carry
 *     (`category === 'OTHER'`), is sealed as ZONING_UNAVAILABLE with no rights and no statutory
 *     envelope; previously both cases fabricated `SR1` and sealed a real entitlement onto a
 *     cryptographic, paid artifact. The fabricated zone also drove the residential/commercial
 *     rates branch, so an unvalued zone silently produced residential tariffs.
 *   - 2026-10-24 (PBI-032 / PBI-039 Reconciliation): Unified Dual-Profile engine
 *     (TIER_1_FACTUAL vs TIER_2_FEASIBILITY). Wired ReportSealEngine SHA-256 and
 *     CW- short codes. Added Dual-Model rates calculation with SAPOA judicial notice,
 *     POPIA owner redaction, zero-mock hazard screening, and unvalued parcel handling.
 * ============================================================
 */

import { ErfRecord } from '@/types/spatial';
import type {
  EnvironmentalHazardResult,
  EnvironmentalHazardVerdict,
  HazardType,
} from '@/types/environmentalHazard';
import { calculateStatutoryBulk, getDmsZoningParams } from '@/services/ZoningEnvelopeMassingService';
import { computeArtifactDigestAsync } from '@/services/reports/browserSealDigest';
import { buildBaseFeasibilityDossierPayload } from '@/utils/feasibilityDossierBuilder';

export type DossierProfile = 'TIER_1_FACTUAL' | 'TIER_2_FEASIBILITY';

export interface FeasibilityDossierOptions {
  profile?: DossierProfile;
  opportunityScore?: number;
  zoningCapacityScore?: number;
  accessibilityScore?: number;
  climateResilienceScore?: number;
  departuresCount?: number;
  hardBlockers?: string[];
  floodRiskTier?: string | null;
  tenantId?: string;
  fixedTimestamp?: string;
  /** Optional PDF artefact bytes for seal-after-PDF ordering (PBI-042).
   *  When provided, pdfBinarySha256 is computed over these bytes and included
   *  in legalAndProvenance. When omitted, the canonical payload digest is used
   *  as before (backward compatible). */
  pdfBytes?: Uint8Array | Buffer;
}

export interface MunicipalRatesModelResult {
  monthlyRatesZar: number | null;
  rateFactor: number;
  annualRatesZar: number | null;
  description: string;
}

export interface FeasibilityDossierPayload {
  dossierId: string;
  dossierProfile: DossierProfile;
  generatedAt: string;
  property: {
    erfNumber: string;
    sg26Code: string;
    suburb: string;
    municipality: string;
    extentM2: number | null;
    address?: string;
    registeredOwner: string;
  };
  municipalRates: {
    valuationStatus: 'VALUED' | 'UNVALUED_SUPPLEMENTARY_ROLL_REQUIRED';
    valuationZar: number | null;
    promulgatedModel: MunicipalRatesModelResult;
    interimUniformModel: MunicipalRatesModelResult;
    judicialNotice: string;
    explanatoryNote?: string;
  };
  zoning: {
    code: string;
    schemeName: string;
    category: string;
    primaryRights: string[];
    consentUses: string[];
    prohibitedUses: string[];
  };
  statutoryEnvelope?: {
    permissibleHeightM: number;
    permissibleGfaM2: number;
    floorFactor: number;
    maxCoveragePercent: number;
    maxCoverageFootprintM2: number;
    streetSetbackM: number;
    commonSetbackM: number;
    isFloorSpaceCapped: boolean;
  };
  departures?: {
    hasDepartures: boolean;
    requiredDeparturesCount: number;
    hardBlockersDetected: boolean;
    blockersSummary: string[];
  };
  opportunityScoring?: {
    score: number | null;
    tier: string;
    zoningCapacityScore: number | null;
    accessibilityScore: number | null;
    climateResilienceScore: number | null;
  };
  environmentalHazards?: {
    evaluation: EnvironmentalHazardResult;
    floodLineExposure: {
      status: EnvironmentalHazardVerdict;
      verdict: EnvironmentalHazardVerdict;
      primaryHazardType: HazardType | null;
      watercourseOrReach: string | null;
      nearestDistanceMeters: number;
      disclaimer: string;
    };
    floodRiskTier?: string | null;
    slopeAnalysis?: {
      gradientPercent: number;
      category: string;
    };
  };
  legalAndProvenance: {
    cryptographicSealSha256: string;
    shortCode: string;
    statutoryDisclaimer: string;
    dataLicenseAttribution: string;
    cadastralSource: string;
    /** SHA-256 of final PDF artefact bytes (PBI-042). Present when dossier was
     *  sealed after PDF generation; absent when sealed before PDF (pre-PBI-042). */
    pdfBinarySha256?: string;
  };
}

function asOptionalFiniteScore(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function extractFeatureCoordinates(
  feature: ErfRecord
): [number, number] | { lat: number; lng: number } | null {
  if (feature.center && typeof feature.center === 'object') {
    return feature.center;
  }
  const extended = feature as unknown as {
    lngLat?: unknown;
    coordinates?: unknown;
    geometry?: { type?: string; coordinates?: unknown };
  };
  if (
    Array.isArray(extended.lngLat) &&
    extended.lngLat.length >= 2 &&
    typeof extended.lngLat[0] === 'number' &&
    typeof extended.lngLat[1] === 'number'
  ) {
    return [extended.lngLat[0], extended.lngLat[1]];
  }
  if (
    Array.isArray(extended.coordinates) &&
    extended.coordinates.length >= 2 &&
    typeof extended.coordinates[0] === 'number' &&
    typeof extended.coordinates[1] === 'number'
  ) {
    return [extended.coordinates[0], extended.coordinates[1]];
  }
  if (
    extended.geometry?.type === 'Point' &&
    Array.isArray(extended.geometry.coordinates) &&
    extended.geometry.coordinates.length >= 2 &&
    typeof extended.geometry.coordinates[0] === 'number' &&
    typeof extended.geometry.coordinates[1] === 'number'
  ) {
    return [extended.geometry.coordinates[0], extended.geometry.coordinates[1]];
  }
  return null;
}

export class FeasibilityDossierService {
  /**
   * Compiles an immutable, cryptographically sealed feasibility dossier.
   */
  public static async generateDossier(
    feature: ErfRecord,
    options?: FeasibilityDossierOptions
  ): Promise<FeasibilityDossierPayload> {
    const profile: DossierProfile = options?.profile ?? 'TIER_2_FEASIBILITY';
    const erf = String(feature.erfNumber || feature.id || '1029');
    const rawExtentM2 =
      Number(feature.areaSqm) ||
      Number((feature.properties as Record<string, unknown> | undefined)?.['SHAPE.STArea()']);
    const extentM2: number | null =
      Number.isFinite(rawExtentM2) && rawExtentM2 > 0 ? rawExtentM2 : null;
    const zoningCode = String(feature.zoning ?? '').toUpperCase().trim();
    const sg26Code =
      (feature as unknown as { sg26Code?: string }).sg26Code ||
      feature.propertyId ||
      feature.id ||
      `C01600000000${erf.padStart(8, '0')}00000`;
    const suburb = feature.suburb || feature.allotmentArea || 'Cape Town Metro';
    const municipality = 'City of Cape Town';

    const rawValuation = Number(
      feature.lastValuation ||
      (feature.properties as Record<string, unknown> | undefined)?.currentValuationZar ||
      0
    );

    const generatedIso = options?.fixedTimestamp ?? new Date().toISOString();
    const dossierId = `DOS-${erf}-${Date.now().toString(36).toUpperCase()}`;

    // PBI-042: When PDF artefact bytes are provided, compute pdfBinarySha256 over
    // the final PDF bytes (seal-after-PDF ordering). When omitted, the canonical
    // payload digest is used as before (backward compatible).
    let pdfBinarySha256: string | undefined;
    if (options?.pdfBytes) {
      pdfBinarySha256 = await computeArtifactDigestAsync(options.pdfBytes);
    }

    const coordinates = extractFeatureCoordinates(feature);

    // 1-4. Delegate base payload assembly (rates, zoning rights, local flood/coastal screening, canonical SHA-256 seal, provenance)
    const payload = await buildBaseFeasibilityDossierPayload({
      erfNumber: erf,
      sg26Code,
      suburb,
      municipality,
      extentM2,
      zoningCode,
      municipalValuationZar: rawValuation,
      profile,
      tenantId: options?.tenantId || 'public',
      generatedAt: generatedIso,
      dossierId,
      address: feature.address,
      pdfBinarySha256,
      includeUnvaluedExplanatoryNote: true,
      coordinates,
      floodRiskTier: options?.floodRiskTier ?? null,
    });

    const zoningResolved = payload.zoning.code !== 'UNAVAILABLE';

    // 5. Profile-Specific Field Aggregation
    if (profile === 'TIER_2_FEASIBILITY') {
      const score = asOptionalFiniteScore(options?.opportunityScore);
      const tier =
        score === null
          ? 'UNAVAILABLE'
          : score >= 75
          ? 'Tier 1 (High Development Potential)'
          : score >= 50
          ? 'Tier 2 (Moderate Feasibility)'
          : 'Tier 3 (Constrained Feasibility)';

      payload.statutoryEnvelope =
        zoningResolved && extentM2 !== null
          ? (() => {
              const baseParams = getDmsZoningParams(zoningCode);
              const bulk = calculateStatutoryBulk({ parcelAreaM2: extentM2, zoningCode });
              return {
                permissibleHeightM: bulk.maxPermissibleHeightMeters,
                permissibleGfaM2: bulk.gfaM2,
                floorFactor: bulk.floorFactor,
                maxCoveragePercent: bulk.maxCoveragePercent,
                maxCoverageFootprintM2: bulk.maxCoverageFootprintM2,
                streetSetbackM: baseParams.setbacks.streetMeters,
                commonSetbackM: baseParams.setbacks.commonBoundaryMeters,
                isFloorSpaceCapped: bulk.isFloorSpaceCapped,
              };
            })()
          : undefined;

      payload.departures = {
        hasDepartures: (options?.departuresCount ?? 0) > 0,
        requiredDeparturesCount: options?.departuresCount ?? 0,
        hardBlockersDetected: (options?.hardBlockers?.length ?? 0) > 0,
        blockersSummary: options?.hardBlockers ?? [],
      };

      payload.opportunityScoring = {
        score,
        tier,
        zoningCapacityScore: asOptionalFiniteScore(options?.zoningCapacityScore),
        accessibilityScore: asOptionalFiniteScore(options?.accessibilityScore),
        climateResilienceScore: asOptionalFiniteScore(options?.climateResilienceScore),
      };
    }

    return payload;
  }
}
