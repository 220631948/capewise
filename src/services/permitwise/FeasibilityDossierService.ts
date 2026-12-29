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
 *   - 2026-12-28: Removed hardcoded Tier 2 scoring/departure defaults (75/80/70/85/0)
 *     in favor of explicit status, nullable scores, and provenance labels.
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
import { calculateStatutoryBulk, getDmsZoningParams } from '@/services/ZoningEnvelopeMassingService';
import { computeArtifactDigestAsync } from '@/services/reports/browserSealDigest';
import { buildBaseFeasibilityDossierPayload } from '@/utils/feasibilityDossierBuilder';

export type DossierProfile = 'TIER_1_FACTUAL' | 'TIER_2_FEASIBILITY';

export type DossierScoringStatus = 'COMPUTED' | 'PROVISIONAL' | 'UNAVAILABLE';
export type DossierDepartureStatus = 'VERIFIED' | 'PROVISIONAL_SCREENING' | 'UNAVAILABLE';

export interface FeasibilityDossierOptions {
  profile?: DossierProfile;
  opportunityScore?: number | null;
  zoningCapacityScore?: number | null;
  accessibilityScore?: number | null;
  climateResilienceScore?: number | null;
  departuresCount?: number | null;
  hardBlockers?: string[];
  departuresStatus?: DossierDepartureStatus;
  departuresProvenance?: string;
  blockerVerdict?: string;
  scoringStatus?: DossierScoringStatus;
  scoringProvenance?: string;
  valuationProvenance?: string;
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
    extentM2: number;
    address?: string;
    registeredOwner: string;
  };
  municipalRates: {
    valuationStatus: 'VALUED' | 'UNVALUED_SUPPLEMENTARY_ROLL_REQUIRED';
    valuationZar: number | null;
    valuationProvenance?: string;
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
    status: DossierDepartureStatus;
    hasDepartures: boolean;
    requiredDeparturesCount: number | null;
    hardBlockersDetected: boolean;
    blockersSummary: string[];
    blockerVerdict?: string;
    provenanceLabel: string;
  };
  opportunityScoring?: {
    status: DossierScoringStatus;
    score: number | null;
    tier: string;
    zoningCapacityScore: number | null;
    accessibilityScore: number | null;
    climateResilienceScore: number | null;
    provenanceLabel: string;
  };
  environmentalHazards?: {
    floodLineExposure: {
      status: 'DATA_NOT_RELEASED' | 'RELEASED';
      disclaimer: string;
    };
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
    const extentM2 =
      Number(feature.areaSqm) ||
      Number((feature.properties as Record<string, unknown> | undefined)?.['SHAPE.STArea()']) ||
      540;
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

    // 1-4. Delegate base payload assembly (rates, zoning rights, canonical SHA-256 seal, provenance)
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
    });

    const zoningResolved = payload.zoning.code !== 'UNAVAILABLE';
    payload.municipalRates.valuationProvenance =
      options?.valuationProvenance ??
      (payload.municipalRates.valuationStatus === 'VALUED'
        ? 'Authoritative Municipal Roll'
        : 'Unavailable — Not Assessed on General Valuation Roll');

    // 5. Profile-Specific Field Aggregation
    if (profile === 'TIER_2_FEASIBILITY') {
      payload.statutoryEnvelope = zoningResolved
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

      const hasDeparturesInput =
        typeof options?.departuresCount === 'number' && Number.isFinite(options.departuresCount);
      const hardBlockersList = Array.isArray(options?.hardBlockers) ? options.hardBlockers : [];
      const departuresCountValue = zoningResolved && hasDeparturesInput ? options!.departuresCount! : null;
      const departuresStatus: DossierDepartureStatus =
        options?.departuresStatus ??
        (departuresCountValue !== null ? 'PROVISIONAL_SCREENING' : 'UNAVAILABLE');
      const departuresProvenance =
        options?.departuresProvenance ??
        (departuresStatus === 'UNAVAILABLE'
          ? zoningResolved
            ? 'Unavailable — Section 42 departure & statutory blocker screening inputs not supplied'
            : 'Unavailable — Resolved DMS 2015 zoning is required for departure screening'
          : 'Provisional Screening — Parcel-derived DMS 2015 envelope & blocker check');

      payload.departures = {
        status: departuresStatus,
        hasDepartures: departuresCountValue !== null && departuresCountValue > 0,
        requiredDeparturesCount: departuresCountValue,
        hardBlockersDetected: hardBlockersList.length > 0,
        blockersSummary: hardBlockersList,
        ...(options?.blockerVerdict ? { blockerVerdict: options.blockerVerdict } : {}),
        provenanceLabel: departuresProvenance,
      };

      const hasValidScore =
        zoningResolved &&
        typeof options?.opportunityScore === 'number' &&
        Number.isFinite(options.opportunityScore);
      const resolvedScore = hasValidScore ? Math.round(options!.opportunityScore!) : null;
      const resolvedZoningCap =
        typeof options?.zoningCapacityScore === 'number' && Number.isFinite(options.zoningCapacityScore)
          ? Math.round(options.zoningCapacityScore)
          : null;
      const resolvedAccessibility =
        typeof options?.accessibilityScore === 'number' && Number.isFinite(options.accessibilityScore)
          ? Math.round(options.accessibilityScore)
          : null;
      const resolvedClimate =
        typeof options?.climateResilienceScore === 'number' && Number.isFinite(options.climateResilienceScore)
          ? Math.round(options.climateResilienceScore)
          : null;

      const scoringStatus: DossierScoringStatus = hasValidScore
        ? options?.scoringStatus ?? 'PROVISIONAL'
        : 'UNAVAILABLE';
      const tier =
        resolvedScore === null
          ? zoningResolved
            ? 'Unavailable — Scoring Inputs Not Supplied'
            : 'Unavailable — Zoning Required'
          : resolvedScore >= 75
          ? 'Tier 1 (High Development Potential)'
          : resolvedScore >= 50
          ? 'Tier 2 (Moderate Feasibility)'
          : 'Tier 3 (Constrained Feasibility)';
      const scoringProvenance =
        options?.scoringProvenance ??
        (scoringStatus === 'UNAVAILABLE'
          ? zoningResolved
            ? 'Unavailable — Opportunity scoring evaluation was not supplied'
            : 'Unavailable — Resolved DMS 2015 zoning is required for opportunity scoring'
          : 'Provisional Screening — Computed from parcel zoning, extent, and available spatial context');

      payload.opportunityScoring = {
        status: scoringStatus,
        score: resolvedScore,
        tier,
        zoningCapacityScore: resolvedZoningCap,
        accessibilityScore: resolvedAccessibility,
        climateResilienceScore: resolvedClimate,
        provenanceLabel: scoringProvenance,
      };

      // Zero-mock hazard screening: floodlines fail-closed with DATA_NOT_RELEASED
      payload.environmentalHazards = {
        floodLineExposure: {
          status: 'DATA_NOT_RELEASED',
          disclaimer:
            'Official 1:100yr Municipal Flood Line Data Not Released in City Open Data Portal — Site-specific hydrological engineering assessment required.',
        },
      };
    }

    return payload;
  }
}
