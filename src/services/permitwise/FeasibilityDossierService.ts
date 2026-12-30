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
import type { ValuationProvenance } from '@/utils/municipalRatesCalculator';
import { DMS_2015_RULES_MATRIX } from './dms2015RulesMatrix';
import {
  OpportunityScoringService,
  type InfrastructureTier,
  type ParkingZone,
  type SynergyTier,
} from './OpportunityScoringService';
import {
  StatutoryHardBlockerService,
  type AssessmentVerdict,
  type SpatialBlockerContext,
} from './StatutoryHardBlockerService';
import {
  DepartureDeltaService,
  type ParcelSpatialContext,
  type ProposedBuildingEnvelope,
} from './DepartureDeltaService';
import {
  evaluateStrHospitalityCompliance,
  type StrComplianceStatus,
  type StrParkingZone,
} from '@/services/permitwise/StrHospitalityComplianceService';
import { computeStrRatesReclassificationDelta } from '@/services/municipalRatesService';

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

export interface FeasibilityDossierOptions {
  profile?: DossierProfile;
  valuationProvenance?: ValuationProvenance;
  opportunityScore?: number;
  zoningCapacityScore?: number;
  accessibilityScore?: number;
  climateResilienceScore?: number;
  departuresCount?: number;
  hardBlockers?: string[];
  spatialContext?: SpatialBlockerContext;
  proposedEnvelope?: ProposedBuildingEnvelope;
  existingBuiltGfaSqm?: number;
  parkingZone?: ParkingZone;
  transitDistanceM?: number;
  infrastructureTier?: InfrastructureTier;
  slopePct?: number;
  synergyTier?: SynergyTier;
  tenantId?: string;
  fixedTimestamp?: string;
  /** Optional PDF artefact bytes for seal-after-PDF ordering (PBI-042).
   *  When provided, pdfBinarySha256 is computed over these bytes and included
   *  in legalAndProvenance. When omitted, the canonical payload digest is used
   *  as before (backward compatible). */
  pdfBytes?: Uint8Array | Buffer;
  /** Optional Tier 2 Short-Term Rental & Hospitality compliance/rates appendix. */
  strHospitality?: StrDossierAppendixOptions;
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
    valuationProvenance?: ValuationProvenance;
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
    screeningStatus?: 'EVALUATED' | 'PROVISIONAL_BASELINE' | 'ZONING_UNAVAILABLE';
    blockerVerdict?: AssessmentVerdict;
    spatialLayersUnverified?: boolean;
    approvalPathway?: string;
  };
  opportunityScoring?: {
    score: number;
    tier: string;
    zoningCapacityScore: number;
    accessibilityScore: number;
    climateResilienceScore: number;
    verdict?: string;
    isProvisional?: boolean;
    provenanceNote?: string;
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
      valuationProvenance: options?.valuationProvenance,
      profile,
      tenantId: options?.tenantId || 'public',
      generatedAt: generatedIso,
      dossierId,
      address: feature.address,
      pdfBinarySha256,
      includeUnvaluedExplanatoryNote: true,
    });

    const zoningResolved = payload.zoning.code !== 'UNAVAILABLE';

    // 5. Profile-Specific Field Aggregation
    if (profile === 'TIER_2_FEASIBILITY') {
      const blockerAssessment = StatutoryHardBlockerService.evaluate(
        sg26Code,
        options?.spatialContext
      );
      const computedBlockersSummary = blockerAssessment.findings
        .filter((f) => f.active)
        .map((f) => `${f.name} (${f.statute})`);
      const effectiveBlockersSummary =
        options?.hardBlockers !== undefined ? options.hardBlockers : computedBlockersSummary;
      const spatialLayersUnverified =
        blockerAssessment.verdict === 'INSUFFICIENT_EVIDENCE' &&
        options?.hardBlockers === undefined;

      if (zoningResolved) {
        const baseParams = getDmsZoningParams(zoningCode);
        const bulk = calculateStatutoryBulk({ parcelAreaM2: extentM2, zoningCode });
        payload.statutoryEnvelope = {
          permissibleHeightM: bulk.maxPermissibleHeightMeters,
          permissibleGfaM2: bulk.gfaM2,
          floorFactor: bulk.floorFactor,
          maxCoveragePercent: bulk.maxCoveragePercent,
          maxCoverageFootprintM2: bulk.maxCoverageFootprintM2,
          streetSetbackM: baseParams.setbacks.streetMeters,
          commonSetbackM: baseParams.setbacks.commonBoundaryMeters,
          isFloorSpaceCapped: bulk.isFloorSpaceCapped,
        };

        const baselineProposal: ProposedBuildingEnvelope = options?.proposedEnvelope ?? {
          proposedHeightM: bulk.maxPermissibleHeightMeters,
          proposedFloorFactor: bulk.floorFactor,
          proposedCoveragePct: bulk.maxCoveragePercent,
          proposedStreetSetbackM: baseParams.setbacks.streetMeters,
          proposedCommonSetbackM: baseParams.setbacks.commonBoundaryMeters,
        };
        const departureSpatialContext: ParcelSpatialContext | undefined = options?.spatialContext
          ? {
              areaSqm: extentM2,
              isHeritage: options.spatialContext.isHeritageProtected,
              isHeritageGrade1Or2: options.spatialContext.isHeritageGrade1Or2,
              heritageGrade: options.spatialContext.heritageGrade ?? null,
              isCoastalSetback: options.spatialContext.isCoastalSetbackZone,
              isCoastalSetbackZone: options.spatialContext.isCoastalSetbackZone,
              isFloodline100Yr: options.spatialContext.isFloodLineHazard,
              is100YrFloodline: options.spatialContext.isFloodLineHazard,
              hasRoadReservation: options.spatialContext.hasRoadReservation,
            }
          : { areaSqm: extentM2 };

        const departureEval = DepartureDeltaService.evaluateDepartures(
          sg26Code,
          zoningCode,
          baselineProposal,
          departureSpatialContext
        );

        const requiredDeparturesCount =
          options?.departuresCount !== undefined
            ? options.departuresCount
            : departureEval.departuresRequiredCount;

        payload.departures = {
          hasDepartures: requiredDeparturesCount > 0,
          requiredDeparturesCount,
          hardBlockersDetected:
            effectiveBlockersSummary.length > 0 ||
            blockerAssessment.hasFatalBlocker ||
            departureEval.fatalBlockerDetected,
          blockersSummary: effectiveBlockersSummary,
          screeningStatus: options?.proposedEnvelope ? 'EVALUATED' : 'PROVISIONAL_BASELINE',
          blockerVerdict: blockerAssessment.verdict,
          spatialLayersUnverified,
          approvalPathway: blockerAssessment.approvalPathway,
        };

        const dmsMatrixEntry = DMS_2015_RULES_MATRIX[zoningCode];
        const canComputeOpportunity = Boolean(
          dmsMatrixEntry &&
            dmsMatrixEntry.maxCoveragePct !== undefined &&
            dmsMatrixEntry.maxFloorFactor !== undefined &&
            dmsMatrixEntry.maxHeightM !== undefined &&
            Number.isFinite(extentM2) &&
            extentM2 > 0
        );

        if (canComputeOpportunity) {
          const oppEval = OpportunityScoringService.evaluateOpportunity({
            sg26: sg26Code,
            siteAreaSqm: extentM2,
            baseZoningCode: zoningCode,
            existingBuiltGfaSqm: options?.existingBuiltGfaSqm,
            parkingZone: options?.parkingZone,
            transitDistanceM: options?.transitDistanceM,
            infrastructureTier: options?.infrastructureTier,
            slopePct: options?.slopePct,
            synergyTier: options?.synergyTier,
            spatialContext: options?.spatialContext
              ? {
                  isHeritageProtected: options.spatialContext.isHeritageProtected,
                  heritageGrade: options.spatialContext.heritageGrade,
                  isCoastalSetbackZone: options.spatialContext.isCoastalSetbackZone,
                  isFloodLineHazard: options.spatialContext.isFloodLineHazard,
                  hasRoadReserveRestriction: options.spatialContext.hasRoadReservation,
                  hasCriticalInfrastructureMoratorium:
                    options.spatialContext.hasCriticalInfrastructureMoratorium,
                }
              : undefined,
          });

          const score =
            options?.opportunityScore !== undefined
              ? options.opportunityScore
              : Math.round(oppEval.opportunityScore);
          const tier =
            score >= 75
              ? 'Tier 1 (High Development Potential)'
              : score >= 50
              ? 'Tier 2 (Moderate Feasibility)'
              : 'Tier 3 (Constrained Feasibility)';
          const hasDefaultAssumptions = Object.values(oppEval.dimensionProvenance).some(
            (source) => source === 'DEFAULT_ASSUMPTION'
          );
          const isProvisional = options?.opportunityScore === undefined && hasDefaultAssumptions;

          payload.opportunityScoring = {
            score,
            tier,
            zoningCapacityScore:
              options?.zoningCapacityScore !== undefined
                ? options.zoningCapacityScore
                : oppEval.subScores.zoningHeadroom,
            accessibilityScore:
              options?.accessibilityScore !== undefined
                ? options.accessibilityScore
                : oppEval.subScores.transitAccessibility,
            climateResilienceScore:
              options?.climateResilienceScore !== undefined
                ? options.climateResilienceScore
                : oppEval.subScores.slopeBuildability,
            verdict: oppEval.verdict,
            isProvisional,
            ...(isProvisional
              ? {
                  provenanceNote:
                    'Computed from resolved DMS 2015 zoning and parcel extent; unmapped site dimensions (transit, slope, existing GFA) use baseline assumptions.',
                }
              : {}),
          };
        } else if (options?.opportunityScore !== undefined) {
          const score = options.opportunityScore;
          payload.opportunityScoring = {
            score,
            tier:
              score >= 75
                ? 'Tier 1 (High Development Potential)'
                : score >= 50
                ? 'Tier 2 (Moderate Feasibility)'
                : 'Tier 3 (Constrained Feasibility)',
            zoningCapacityScore: options.zoningCapacityScore ?? score,
            accessibilityScore: options.accessibilityScore ?? score,
            climateResilienceScore: options.climateResilienceScore ?? score,
          };
        }
      } else {
        payload.statutoryEnvelope = undefined;
        payload.opportunityScoring = undefined;
        payload.departures = {
          hasDepartures: false,
          requiredDeparturesCount: 0,
          hardBlockersDetected:
            effectiveBlockersSummary.length > 0 || blockerAssessment.hasFatalBlocker,
          blockersSummary: effectiveBlockersSummary,
          screeningStatus: 'ZONING_UNAVAILABLE',
          blockerVerdict: blockerAssessment.verdict,
          spatialLayersUnverified,
          approvalPathway: blockerAssessment.approvalPathway,
        };
      }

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
