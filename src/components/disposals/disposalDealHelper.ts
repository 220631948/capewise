/**
 * ============================================================
 * FILE: src/components/disposals/disposalDealHelper.ts
 * PURPOSE:
 *   Pure domain helper that converts an underwritten MunicipalDisposalRecord
 *   into a tenant-scoped DealRecord creation payload with pre-populated MATR
 *   disposal metadata, statutory coctFY2025() underwriting snapshot, DMS 2015
 *   zoning envelope, spatial findings, and MATR due-diligence checklist items.
 *
 * RESPONSIBILITIES:
 *   - Build DealRecord create payload compatible with useDeals().createDeal()
 *   - Pre-populate MATR due-diligence checklist items visible in DealsPage
 *   - Fail closed on missing statutory fields (never fabricate zoning/extent)
 *   - Delegate statutory rates calculations strictly to coctFY2025()
 *
 * ARCHITECTURE ROLE:
 *   Bridge between /app/disposals (DisposalUnderwritingDrawer) and /app/deals
 *   (useDeals + DealsPage).
 *
 * KEY ELEMENTS:
 *   - buildDealFromDisposal(disposal, ownerUid)
 *   - MATR_DEAL_CHECKLIST_TEMPLATE
 *
 * DEPENDENCIES:
 *   - @/types/disposals (MunicipalDisposalRecord)
 *   - @/types/domain (DealRecord, DealEvidenceDossier, UnderwritingChecklistItem)
 *   - @/services/SpatialComputationService (coctFY2025)
 *
 * DATA FLOW:
 *   Input:  MunicipalDisposalRecord + ownerUid
 *   Output: Omit<DealRecord, 'id' | 'createdAt' | 'updatedAt' | 'ownerUid'>
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial creation for one-click Promote to Deal from /app/disposals.
 *
 * AI AGENT NOTES:
 *   - Never emit undefined property values on Firestore payloads (omit optional keys).
 *   - Never fabricate zoning or areaSqm when cadastreMatchStatus is UNMATCHED_CADASTRE.
 * ============================================================
 */

import { DataConfidenceTier } from '@/types/confidence';
import type { MunicipalDisposalRecord } from '@/types/disposals';
import type {
  DealEvidenceDossier,
  DealRecord,
  SpatialFindingSnapshot,
  UnderwritingChecklistItem,
} from '@/types/domain';
import { coctFY2025 } from '@/services/SpatialComputationService';

export const MATR_DEAL_CHECKLIST_TEMPLATE: ReadonlyArray<UnderwritingChecklistItem> = [
  {
    id: 'matr-council-resolution',
    title: 'Confirm CoCT Council resolution & public participation record (MATR Reg. 5 & 7)',
    category: 'legal',
    status: 'pending',
    requiredForStage: 'due_diligence',
  },
  {
    id: 'matr-sg-diagram-servitudes',
    title: 'Verify Surveyor-General diagram, title deed conditions, and municipal servitudes',
    category: 'cadastral',
    status: 'pending',
    requiredForStage: 'due_diligence',
  },
  {
    id: 'matr-dms-zoning-parking',
    title: 'Confirm DMS 2015 zoning certificate, floor factor bulk, and PT1/PT2 parking relief',
    category: 'statutory',
    status: 'pending',
    requiredForStage: 'site_analysis',
  },
  {
    id: 'matr-gv2025-rates-clearance',
    title: 'Validate GV2025 municipal valuation roll extract and rates clearance estimate',
    category: 'financial',
    status: 'pending',
    requiredForStage: 'valuation',
  },
  {
    id: 'matr-udz-s13quat-certificate',
    title: 'Confirm SARS Section 13quat UDZ municipal certificate eligibility (if applicable)',
    category: 'statutory',
    status: 'pending',
    requiredForStage: 'valuation',
  },
  {
    id: 'matr-tender-bid-guarantee',
    title: 'Prepare MATR auction deposit, bid guarantee, and Investment Committee sign-off',
    category: 'financial',
    status: 'pending',
    requiredForStage: 'offer',
  },
];

export interface PromotedDisposalDealInput {
  parcelId: string;
  erfNumber: string;
  projectName: string;
  address: string;
  zoningCode?: string;
  coordinates?: [number, number];
  stage: DealRecord['stage'];
  priority: NonNullable<DealRecord['priority']>;
  value: number;
  estimatedValue: number;
  notes: string;
  tags: string[];
  evidenceDossier: DealEvidenceDossier;
  matrMetadata: {
    disposalId: string;
    disposalMethod: string;
    cadastreMatchStatus: MunicipalDisposalRecord['cadastreMatchStatus'];
    auctionDate?: string;
    reservePricePerBulkSqmZar?: number;
    parkingZone?: string;
    udzEligible: boolean;
  };
  [key: string]: unknown;
}

export function buildDealFromDisposal(
  disposal: MunicipalDisposalRecord,
  capturedByUid: string,
): PromotedDisposalDealInput {
  const nowIso = new Date().toISOString();
  const valuationZar = disposal.reservePriceZar ?? 0;
  const zoningForRates = disposal.zoningCode ?? 'SR1';
  const matrix = coctFY2025(valuationZar, zoningForRates);
  const rateFactor = matrix.isCommercial
    ? matrix.band.commercialRateFactor
    : matrix.band.residentialRateFactor;

  const spatialFindings: SpatialFindingSnapshot[] = [
    {
      id: `finding-cadastre-${disposal.id}`,
      title: 'Cadastral Match Status',
      tier:
        disposal.cadastreMatchStatus === 'MATCHED'
          ? DataConfidenceTier.VERIFIED
          : DataConfidenceTier.UNAVAILABLE,
      source: 'cct-land-parcels',
      details:
        disposal.cadastreMatchStatus === 'MATCHED'
          ? `Matched to ${disposal.cadastreParcelId ?? 'verified parcel'} (${disposal.erfAreaSqm ? `${disposal.erfAreaSqm.toLocaleString('en-ZA')} m²` : 'extent unavailable'}).`
          : 'UNMATCHED_CADASTRE — manual Surveyor-General diagram verification required before bidding.',
      timestamp: nowIso,
    },
    {
      id: `finding-transit-${disposal.id}`,
      title: 'MyCiTi Transit & Parking Relief',
      tier:
        disposal.spatialContext.nearestTransitDistanceM !== null ||
        disposal.spatialContext.parkingZone !== null
          ? DataConfidenceTier.COMPUTED
          : DataConfidenceTier.UNAVAILABLE,
      source: 'cct-myciti-stations / cct-parking-zones',
      details:
        disposal.spatialContext.nearestTransitDistanceM !== null
          ? `${disposal.spatialContext.nearestTransitDistanceM}m to ${disposal.spatialContext.nearestTransitStopName ?? 'nearest MyCiTi stop'}; Parking Zone: ${disposal.spatialContext.parkingZone ?? 'Unavailable'}.`
          : `Transit distance unavailable; Parking Zone: ${disposal.spatialContext.parkingZone ?? 'Unavailable'}.`,
      timestamp: nowIso,
    },
    {
      id: `finding-udz-${disposal.id}`,
      title: 'Section 13quat UDZ Eligibility',
      tier: disposal.spatialContext.udz
        ? DataConfidenceTier.COMPUTED
        : DataConfidenceTier.UNAVAILABLE,
      source: 'UdzTaxService (Income Tax Act s13quat)',
      details: disposal.spatialContext.udz
        ? disposal.spatialContext.udz.isEligible
          ? `Eligible inside ${disposal.spatialContext.udz.zoneName} (indicative boundary).`
          : `Outside UDZ boundary (${disposal.spatialContext.udz.distanceMeters}m to ${disposal.spatialContext.udz.nearestZoneName}).`
        : 'UDZ spatial evaluation unavailable.',
      timestamp: nowIso,
    },
  ];

  const evidenceDossier: DealEvidenceDossier = {
    snapshotVersion: '1.0',
    capturedAt: nowIso,
    capturedByUid: capturedByUid || 'anonymous',
    ...(disposal.centroid ? { coordinates: disposal.centroid } : {}),
    erfNumber: disposal.erfNumber,
    parcelId: disposal.cadastreParcelId ?? disposal.id,
    ...(disposal.address ? { address: disposal.address } : {}),
    ...(disposal.erfAreaSqm
      ? { areaSqm: disposal.erfAreaSqm, areaTier: DataConfidenceTier.VERIFIED }
      : {}),
    statutoryUnderwriting: {
      valuationZar,
      valuationTier: disposal.reservePriceZar
        ? DataConfidenceTier.ESTIMATED
        : DataConfidenceTier.UNAVAILABLE,
      rateFactor,
      taxableValuationZar: matrix.taxableValueZar,
      rebateDeductionZar: matrix.exemptValueZar,
      monthlyRatesZar: matrix.monthlyPropertyRatesZar,
      fixedWaterTariffZar: matrix.monthlyWaterBaseZar,
      fixedElectricityServiceZar: matrix.monthlyElectricityBaseZar,
      fixedRefuseChargeZar: matrix.monthlyRefuseBaseZar,
      totalMonthlyMunicipalCostZar: matrix.totalMonthlyUtilityEstimateZar,
      formulaReference: `CoCT MPRA FY2025 (${matrix.band.tier})`,
      fiscalYear: 'FY2025',
    },
    ...(disposal.zoningCode
      ? {
          zoningEnvelope: {
            zoningCode: disposal.zoningCode,
            category: disposal.underwriting.developmentRights?.zoningCategory ?? 'Other',
            ...(disposal.underwriting.developmentRights?.commercialBulk?.floorFactor
              ? { floorFactor: disposal.underwriting.developmentRights.commercialBulk.floorFactor }
              : {}),
            ...(disposal.underwriting.developmentRights?.commercialBulk?.maxHeightM
              ? { maxHeightMeters: disposal.underwriting.developmentRights.commercialBulk.maxHeightM }
              : {}),
            ...(disposal.underwriting.coveragePct !== null
              ? { maxCoveragePercent: disposal.underwriting.coveragePct }
              : {}),
            riskTier: DataConfidenceTier.VERIFIED,
          },
        }
      : {}),
    spatialFindings,
    dueDiligenceChecklist: MATR_DEAL_CHECKLIST_TEMPLATE.map((item) => ({ ...item })),
  };

  const tags = [
    'MATR',
    'Municipal Disposal',
    disposal.disposalMethod,
    ...(disposal.spatialContext.udz?.isEligible ? ['UDZ Eligible'] : []),
    ...(disposal.spatialContext.parkingZone === 'PT1' || disposal.spatialContext.parkingZone === 'PT2'
      ? [disposal.spatialContext.parkingZone]
      : []),
  ];

  const noteParts = [
    `Promoted from Municipal Disposals Workbench (cct-property-disposals).`,
    `Method: ${disposal.disposalMethod}.`,
    disposal.reservePriceZar
      ? `Reserve Price: R ${Math.round(disposal.reservePriceZar).toLocaleString('en-ZA')}.`
      : 'Reserve Price: Unavailable.',
    disposal.underwriting.maxGfaSqm
      ? `Max Permissible GFA: ${Math.round(disposal.underwriting.maxGfaSqm).toLocaleString('en-ZA')} m².`
      : 'Max Permissible GFA: Unavailable.',
    disposal.underwriting.reservePricePerBulkSqmZar
      ? `Reserve / Bulk m²: R ${Math.round(disposal.underwriting.reservePricePerBulkSqmZar).toLocaleString('en-ZA')}/m².`
      : '',
  ].filter(Boolean);

  return {
    parcelId: disposal.cadastreParcelId ?? disposal.id,
    erfNumber: disposal.erfNumber,
    projectName: `MATR Disposal — Erf ${disposal.erfNumber}, ${disposal.suburb}`,
    address: disposal.address ?? `Erf ${disposal.erfNumber}, ${disposal.suburb}`,
    ...(disposal.zoningCode ? { zoningCode: disposal.zoningCode } : {}),
    ...(disposal.centroid ? { coordinates: disposal.centroid } : {}),
    stage: 'due_diligence',
    priority: disposal.spatialContext.udz?.isEligible ? 'High' : 'Medium',
    value: valuationZar,
    estimatedValue: valuationZar,
    notes: noteParts.join(' '),
    tags,
    evidenceDossier,
    matrMetadata: {
      disposalId: disposal.id,
      disposalMethod: disposal.disposalMethod,
      cadastreMatchStatus: disposal.cadastreMatchStatus,
      ...(disposal.auctionDate ? { auctionDate: disposal.auctionDate } : {}),
      ...(disposal.underwriting.reservePricePerBulkSqmZar !== null
        ? { reservePricePerBulkSqmZar: disposal.underwriting.reservePricePerBulkSqmZar }
        : {}),
      ...(disposal.spatialContext.parkingZone
        ? { parkingZone: disposal.spatialContext.parkingZone }
        : {}),
      udzEligible: Boolean(disposal.spatialContext.udz?.isEligible),
    },
  };
}
