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
 *   - 2026-12-29: Added optional strHospitalityAppendix on TIER_2_FEASIBILITY dossiers
 *     combining deterministic DMS 2015 STR compliance, Item 137 parking, and FY2026/27
 *     residential-to-commercial rates reclassification delta with explicit disclaimers.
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
import {
  evaluateStrHospitalityCompliance,
  type StrComplianceStatus,
  type StrParkingZone,
} from '@/services/permitwise/StrHospitalityComplianceService';
import { computeStrRatesReclassificationDelta } from '@/services/municipalRatesService';
import {
  GeotechnicalScreeningService,
  type DewateringSeverity,
  type GeotechnicalCoverageStatus,
  type NhbrcSiteClass,
  type ShoringMethod,
} from '@/services/permitwise/GeotechnicalScreeningService';

export type DossierProfile = 'TIER_1_FACTUAL' | 'TIER_2_FEASIBILITY';

export interface StrDossierAppendixOptions {
  enabled: boolean;
  guestBedrooms?: number;
  payingGuests?: number;
  ownerResidentOnPremises?: boolean;
  parkingArea?: StrParkingZone;
}

export interface StrHospitalityAppendixPayload {
  status: StrComplianceStatus;
  resolvedZoneCode: string | null;
  applicableUseCategory: string | null;
  verdictSummary: string;
  policyReference: string;
  applicationType: string | null;
  assumptions: {
    guestBedrooms: number;
    payingGuests: number;
    ownerResidentOnPremises: boolean;
    parkingArea: StrParkingZone;
  };
  parking: {
    totalRequiredBays: number;
    guestRoomBays: number;
    baseDwellingOrStaffBays: number;
    formulaApplied: string;
    dmsCitation: string;
  } | null;
  ratesReclassificationDelta: {
    marketValueZar: number;
    taxYear: '2026/27';
    residentialAnnualZar: number;
    residentialMonthlyZar: number;
    commercialAnnualZar: number;
    commercialMonthlyZar: number;
    annualDeltaZar: number;
    monthlyDeltaZar: number;
    multiplier: number | null;
    fy2025BaselineDeltaZar: number;
  } | null;
  assumptionDisclaimers: string[];
  safeHarborNotice: string;
}

export interface SignagePermitAppendixPayload {
  controlArea: 'MAXIMUM_CONTROL' | 'PARTIAL_CONTROL' | 'MINIMUM_CONTROL' | 'UNKNOWN_COVERAGE';
  baseZoneControlArea: 'MAXIMUM_CONTROL' | 'PARTIAL_CONTROL' | 'MINIMUM_CONTROL' | 'UNKNOWN_COVERAGE';
  complianceStatus: 'ELIGIBLE_WITH_PERMIT' | 'CONDITIONAL_REVIEW' | 'PROHIBITED' | 'UNKNOWN_COVERAGE';
  zoningCode: string | null;
  prohibitionChecks: Array<{
    gateId: string;
    title: string;
    status: 'TRIGGERED' | 'CLEAR' | 'UNKNOWN_COVERAGE';
    severity: 'HARD_PROHIBITION' | 'REVIEW_REQUIRED' | 'INFO';
    detail: string;
    provenance: string;
  }>;
  sanralJurisdiction: boolean;
  sanralNotice: string | null;
  roadSummary: string;
  spacingSummary: string;
  ledLightTrespassSummary: string;
  maxRooftopSignAreaM2: number | null;
  maxFacadeSignAreaM2: number | null;
  wallPlateHeightMeters: number | null;
  roofHeightMeters: number | null;
  estimatedMonthlyLeaseYieldZar: number | null;
  estimatedAnnualLeaseYieldZar: number | null;
  missingRateCardWarning: string | null;
  heritageDataSource: string;
  warnings: string[];
  safeHarborNotice: string;
  screenedAt: string;
}

export interface GeotechnicalDossierAppendixOptions {
  enabled: boolean;
  coordinates?: readonly [number, number] | [number, number] | null;
  elevationM?: number | null;
  slopePercentage?: number | null;
  floodHazardArea?: boolean | null;
  excavationDepthM?: number;
  basementLevels?: number;
  retainingHeightM?: number;
}

export interface GeotechnicalDossierAppendixPayload {
  status: GeotechnicalCoverageStatus;
  geologicalUnitCode: string | null;
  geologicalUnitName: string | null;
  siteClass: NhbrcSiteClass;
  siteClassLabel: string;
  isHighRiskFoundation: boolean;
  excavationDepthM: number;
  basementLevels: number;
  retainingHeightM: number;
  slopePercentage: number | null;
  shoringMethod: ShoringMethod;
  shoringLabel: string;
  dewateringTriggered: boolean;
  dewateringSeverity: DewateringSeverity;
  estimatedWaterTableDepthM: number | null;
  statutoryTriggers: Array<{
    key: string;
    title: string;
    statute: string;
    notice: string;
  }>;
  dataSource: string;
  safeHarborNotice: string;
}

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
  /** Optional Tier 2 Short-Term Rental & Hospitality compliance/rates appendix. */
  strHospitality?: StrDossierAppendixOptions;
  /** Optional geotechnical & basement excavation screening appendix (sealed into SHA-256 digest when enabled). */
  geotechnical?: GeotechnicalDossierAppendixOptions;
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
  /** True when compiled for an unauthenticated preview request with redacted statutory/seal fields. */
  previewOnly?: boolean;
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
  strHospitalityAppendix?: StrHospitalityAppendixPayload;
  signagePermitAppendix?: SignagePermitAppendixPayload;
  geotechnicalAppendix?: GeotechnicalDossierAppendixPayload;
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

    // Optional geotechnical screening appendix (computed before sealing so it is
    // cryptographically bound into the canonical SHA-256 digest when enabled).
    let geotechnicalAppendix: GeotechnicalDossierAppendixPayload | undefined;
    if (options?.geotechnical?.enabled) {
      const featureCenter =
        options.geotechnical.coordinates ??
        (Array.isArray((feature as unknown as { center?: unknown }).center)
          ? ((feature as unknown as { center: [number, number] }).center)
          : null);
      const geoRes = GeotechnicalScreeningService.screenParcel({
        coordinates: featureCenter,
        suburb,
        elevationM: options.geotechnical.elevationM ?? null,
        slopePercentage: options.geotechnical.slopePercentage ?? null,
        floodHazardArea: options.geotechnical.floodHazardArea ?? null,
        excavationDepthM: options.geotechnical.excavationDepthM ?? 0,
        basementLevels: options.geotechnical.basementLevels ?? 0,
        retainingHeightM: options.geotechnical.retainingHeightM ?? 0,
      });

      geotechnicalAppendix = {
        status: geoRes.status,
        geologicalUnitCode: geoRes.geologicalUnit?.code ?? null,
        geologicalUnitName: geoRes.geologicalUnit?.name ?? null,
        siteClass: geoRes.siteClass,
        siteClassLabel: geoRes.siteClassLabel,
        isHighRiskFoundation: geoRes.isHighRiskFoundation,
        excavationDepthM: geoRes.excavationSummary.effectiveExcavationDepthM,
        basementLevels: geoRes.excavationSummary.basementLevels,
        retainingHeightM: geoRes.excavationSummary.retainingHeightM,
        slopePercentage: geoRes.excavationSummary.slopePercentage,
        shoringMethod: geoRes.shoringAdvisory.method,
        shoringLabel: geoRes.shoringAdvisory.label,
        dewateringTriggered: geoRes.dewateringAlert.triggered,
        dewateringSeverity: geoRes.dewateringAlert.severity,
        estimatedWaterTableDepthM: geoRes.dewateringAlert.estimatedWaterTableDepthM,
        statutoryTriggers: geoRes.statutoryTriggers.map((t) => ({
          key: t.code,
          title: t.title,
          statute: t.statute,
          notice: t.notice,
        })),
        dataSource: geoRes.dataSource,
        safeHarborNotice: geoRes.safeHarborNotice,
      };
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
      ...(geotechnicalAppendix ? { extraCanonicalFields: { geotechnicalAppendix } } : {}),
    });

    if (geotechnicalAppendix) {
      payload.geotechnicalAppendix = geotechnicalAppendix;
    }

    const zoningResolved = payload.zoning.code !== 'UNAVAILABLE';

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

      // Optional STR Hospitality Compliance, Item 137 Parking & Rates Reclassification Appendix
      if (options?.strHospitality?.enabled) {
        const guestBedrooms = Math.max(
          1,
          Math.min(60, Math.floor(options.strHospitality.guestBedrooms ?? 3))
        );
        const payingGuests = Math.max(
          1,
          Math.min(120, Math.floor(options.strHospitality.payingGuests ?? guestBedrooms * 2))
        );
        const ownerResidentOnPremises = options.strHospitality.ownerResidentOnPremises ?? true;
        const parkingArea: StrParkingZone = options.strHospitality.parkingArea ?? 'Standard';

        const strEval = evaluateStrHospitalityCompliance({
          zoningCode: zoningResolved ? zoningCode : null,
          guestBedrooms,
          payingGuests,
          residentOperator: ownerResidentOnPremises,
          parkingZone: parkingArea,
        });

        const ratesDelta =
          rawValuation > 0 ? computeStrRatesReclassificationDelta(rawValuation) : null;

        payload.strHospitalityAppendix = {
          status: strEval.status,
          resolvedZoneCode:
            strEval.zoningCode === 'ZONING_UNAVAILABLE' ? null : strEval.zoningCode,
          applicableUseCategory:
            strEval.applicableUseCategory === 'None' ? null : strEval.applicableUseCategory,
          verdictSummary: strEval.summary,
          policyReference: strEval.policyReference,
          applicationType: strEval.requiredApplication || null,
          assumptions: {
            guestBedrooms,
            payingGuests,
            ownerResidentOnPremises,
            parkingArea,
          },
          parking: strEval.parking
            ? {
                totalRequiredBays: strEval.parking.totalBaysRequired,
                guestRoomBays: strEval.parking.guestRoomBays,
                baseDwellingOrStaffBays: strEval.parking.operatorDwellingBays,
                formulaApplied: strEval.parking.rationale,
                dmsCitation: strEval.parking.policyReference,
              }
            : null,
          ratesReclassificationDelta: ratesDelta
            ? {
                marketValueZar: ratesDelta.marketValueZar,
                taxYear: '2026/27',
                residentialAnnualZar: ratesDelta.fy2026_27.residential.annualRatesZar,
                residentialMonthlyZar: ratesDelta.fy2026_27.residential.monthlyRatesZar,
                commercialAnnualZar: ratesDelta.fy2026_27.commercial.annualRatesZar,
                commercialMonthlyZar: ratesDelta.fy2026_27.commercial.monthlyRatesZar,
                annualDeltaZar: ratesDelta.fy2026_27.annualDeltaZar,
                monthlyDeltaZar: ratesDelta.fy2026_27.monthlyDeltaZar,
                multiplier: ratesDelta.fy2026_27.rateMultiplier,
                fy2025BaselineDeltaZar: ratesDelta.fy2025Baseline.annualDeltaZar,
              }
            : null,
          assumptionDisclaimers: [
            `Hospitality screening assumes ${guestBedrooms} guest bedroom(s), up to ${payingGuests} paying guest(s), ${ownerResidentOnPremises ? 'resident' : 'non-resident'} operator, and ${parkingArea} parking area.`,
            ...(ratesDelta
              ? ratesDelta.notices
              : [
                  'Municipal valuation roll value is unavailable; residential-to-commercial rates delta is omitted rather than estimated.',
                ]),
            'No seasonal ADR or occupancy revenue benchmarks are fabricated in this sealed appendix.',
          ],
          safeHarborNotice: strEval.statutoryDisclaimer,
        };
      }
    }

    return payload;
  }
}
