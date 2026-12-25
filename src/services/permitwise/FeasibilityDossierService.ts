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
 *   - ./dms2015RulesMatrix (getDmsZoningRules)
 *   - @/services/ZoningEnvelopeMassingService (calculateStatutoryBulk, getDmsZoningParams)
 *   - @/services/SpatialComputationService (coctFY2025)
 *   - @/services/reports/browserSealDigest (computeCanonicalPayloadDigestAsync, computeArtifactDigestAsync, deriveShortCode)
 *
 * CHANGE NOTES:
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
import { getDmsZoningRules } from './dms2015RulesMatrix';
import {
  calculateStatutoryBulk,
  getDmsZoningParams,
} from '@/services/ZoningEnvelopeMassingService';
import { coctFY2025 } from '@/services/SpatialComputationService';
import {
  computeCanonicalPayloadDigestAsync,
  computeArtifactDigestAsync,
  deriveShortCode,
} from '@/services/reports/browserSealDigest';
import type { CanonicalSealPayload } from '@/services/reports/types';

export type DossierProfile = 'TIER_1_FACTUAL' | 'TIER_2_FEASIBILITY';

export interface FeasibilityDossierOptions {
  profile?: DossierProfile;
  opportunityScore?: number;
  zoningCapacityScore?: number;
  accessibilityScore?: number;
  climateResilienceScore?: number;
  departuresCount?: number;
  hardBlockers?: string[];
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
    score: number;
    tier: string;
    zoningCapacityScore: number;
    accessibilityScore: number;
    climateResilienceScore: number;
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
    const zoningCode = String(feature.zoning ?? '')
      .toUpperCase()
      .trim();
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
    const hasValuation = rawValuation > 0;

    const generatedIso = options?.fixedTimestamp ?? new Date().toISOString();
    const dossierId = `DOS-${erf}-${Date.now().toString(36).toUpperCase()}`;

    // 1. Municipal Rates Calculation (Dual-Model Engine)
    const isCommercial =
      zoningCode.includes('GB') ||
      zoningCode.includes('MU') ||
      zoningCode.includes('CO') ||
      zoningCode.includes('IN') ||
      zoningCode.includes('GI');

    const judicialNotice =
      'NOTICE: Municipal property rates tariffs for the City of Cape Town remain subject to High Court litigation (SAPOA v City of Cape Town, 30 April 2026) declaring differential value-band sliding tariffs unlawful. Figures are displayed under both the promulgated sliding scale and the post-judgment interim uniform rate.';

    let municipalRates: FeasibilityDossierPayload['municipalRates'];

    if (hasValuation) {
      const promulgated = coctFY2025(rawValuation, zoningCode);
      const promulgatedRateFactor = promulgated.isCommercial
        ? promulgated.band.commercialRateFactor
        : promulgated.band.residentialRateFactor;
      const interimFactor = isCommercial ? 0.01308 : 0.00654;
      const residentialRebate = isCommercial ? 0 : promulgated.exemptValueZar;
      const interimTaxable = Math.max(0, rawValuation - residentialRebate);
      const interimMonthly = (interimTaxable * interimFactor) / 12;

      municipalRates = {
        valuationStatus: 'VALUED',
        valuationZar: rawValuation,
        promulgatedModel: {
          monthlyRatesZar: promulgated.monthlyPropertyRatesZar,
          rateFactor: promulgatedRateFactor,
          annualRatesZar: promulgated.monthlyPropertyRatesZar * 12,
          description: `City of Cape Town Promulgated Sliding Scale Tariff (coctFY2025 - ${promulgated.band.tier})`,
        },
        interimUniformModel: {
          monthlyRatesZar: interimMonthly,
          rateFactor: interimFactor,
          annualRatesZar: interimMonthly * 12,
          description: isCommercial
            ? 'Post-Judgment Interim Uniform Rate (1.308% Commercial Base)'
            : 'Post-Judgment Interim Uniform Rate (0.654% Residential Base)',
        },
        judicialNotice,
      };
    } else {
      municipalRates = {
        valuationStatus: 'UNVALUED_SUPPLEMENTARY_ROLL_REQUIRED',
        valuationZar: null,
        promulgatedModel: {
          monthlyRatesZar: null,
          rateFactor: 0,
          annualRatesZar: null,
          description: 'Not Assessed on General Valuation Roll',
        },
        interimUniformModel: {
          monthlyRatesZar: null,
          rateFactor: 0,
          annualRatesZar: null,
          description: 'Not Assessed on General Valuation Roll',
        },
        judicialNotice,
        explanatoryNote:
          'Property not individually valued on current General Valuation Roll (common on state-owned land, newly subdivided erven, or unlinked sectional titles). Valuation and monthly rates require Supplementary Roll inspection or formal valuation.',
      };
    }

    // 2. Statutory Zoning Rights Table
    const rules = getDmsZoningRules(zoningCode);
    const baseParams = getDmsZoningParams(zoningCode);
    // An unresolved zone (absent code, or a code the DMS matrix does not carry) must never be
    // sealed as if it were a real entitlement: `category === 'OTHER'` is the matrix's own
    // "unrecognised" marker, so it is treated here as unavailable rather than as rights.
    const zoningResolved = zoningCode.length > 0 && rules.category !== 'OTHER';

    // 3. Canonical Payload Serialization & SHA-256 Sealing (POPIA Separable Identity)
    const canonicalPayload = {
      erf,
      extentM2,
      zoningCode: zoningResolved ? zoningCode : 'ZONING_UNAVAILABLE',
      sg26Code,
      valuationZar: hasValuation ? rawValuation : 0,
      profile,
      generatedAt: generatedIso,
      tenantId: options?.tenantId || 'public',
    };

    const seal = await computeCanonicalPayloadDigestAsync(
      canonicalPayload as unknown as CanonicalSealPayload
    );
    const shortCode = deriveShortCode(seal);

    // PBI-042: When PDF artefact bytes are provided, compute pdfBinarySha256 over
    // the final PDF bytes (seal-after-PDF ordering). When omitted, the canonical
    // payload digest is used as before (backward compatible).
    let pdfBinarySha256: string | undefined;
    if (options?.pdfBytes) {
      pdfBinarySha256 = await computeArtifactDigestAsync(options.pdfBytes);
    }

    // 4. Assemble Dossier Base
    const payload: FeasibilityDossierPayload = {
      dossierId,
      dossierProfile: profile,
      generatedAt: generatedIso,
      property: {
        erfNumber: erf,
        sg26Code,
        suburb,
        municipality,
        extentM2,
        address: feature.address,
        registeredOwner: 'Private Individual (POPIA Protected)',
      },
      municipalRates,
      zoning: {
        code: zoningResolved ? zoningCode : 'UNAVAILABLE',
        schemeName: zoningResolved
          ? rules.name
          : 'Not confirmed against the CoCT DMS 2015 scheme map',
        category: zoningResolved ? rules.category || baseParams.category : 'UNAVAILABLE',
        primaryRights: zoningResolved ? rules.primaryUses.map((u) => u.useName) : [],
        consentUses: zoningResolved ? rules.consentUses.map((u) => u.useName) : [],
        prohibitedUses: zoningResolved
          ? rules.prohibitedUses || ['Prohibited uses per DMS 2015 schedule']
          : ['Not determined — zoning unavailable'],
      },
      legalAndProvenance: {
        cryptographicSealSha256: seal,
        shortCode,
        statutoryDisclaimer:
          'STATUTORY NOTICE: This dossier provides automated spatial intelligence compiled from City of Cape Town open spatial datasets. It does not constitute statutory land use approval or professional town planning representation under the Planning Profession Act 36 of 2002.',
        dataLicenseAttribution:
          'Data derived under City of Cape Town Council Open Data Policy 27781 (Sections 2.1.3, 7.2) and Chief Surveyor-General cadastral feeds under the Spatial Data Infrastructure Act 54 of 2003.',
        cadastralSource:
          'Surveyor-General SG26 Cadastre • CoCT Development Management Scheme (DMS 2015)',
        ...(pdfBinarySha256 ? { pdfBinarySha256 } : {}),
      },
    };

    // 5. Profile-Specific Field Aggregation
    if (profile === 'TIER_2_FEASIBILITY') {
      const score = options?.opportunityScore ?? 75;
      const tier =
        score >= 75
          ? 'Tier 1 (High Development Potential)'
          : score >= 50
            ? 'Tier 2 (Moderate Feasibility)'
            : 'Tier 3 (Constrained Feasibility)';

      payload.statutoryEnvelope = zoningResolved
        ? (() => {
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
        zoningCapacityScore: options?.zoningCapacityScore ?? 80,
        accessibilityScore: options?.accessibilityScore ?? 70,
        climateResilienceScore: options?.climateResilienceScore ?? 85,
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
