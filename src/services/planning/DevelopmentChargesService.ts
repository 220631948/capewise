/**
 * ============================================================
 * FILE: src/services/planning/DevelopmentChargesService.ts
 * PURPOSE:
 *   City of Cape Town (CoCT) Development Charges (DC) estimator
 *   calculating indicative statutory bulk engineering service
 *   contributions across the six canonical municipal engineering
 *   services under SPLUMA Section 49, MPBL Sections 66 and 100(2)(b),
 *   and CoCT Development Charges Policy 41358 (FY 2026/27).
 *
 * RESPONSIBILITIES:
 *   - Maintain the versioned FY 2026/27 (effective 1 July 2026 to
 *     30 June 2027) six-service CoCT Policy 41358 unit engineering
 *     costs and land-use demand factors (including SR1 erf-size tiers)
 *   - Flag expired tariff schedules when the current date exceeds
 *     effectiveTo rather than presenting stale rates as current
 *   - Calculate net additional demand (proposed minus baseline) with
 *     zero-flooring when proposed demand does not exceed baseline
 *   - Fail closed on unmapped or blank zoning codes (`unmapped_zoning`)
 *     instead of defaulting to general_residential
 *   - Gate SSRU and subsidized housing exemptions behind structured
 *     eligibility verification so unverified claims retain full gross
 *     liability with an advisory notice
 *   - Emit itemized six-service charges, totals, tariff provenance,
 *     and verified statutory advisory disclaimer
 *
 * ARCHITECTURE ROLE:
 *   Domain calculation service invoked by InfrastructureDemandService
 *   and surfaced via POST /api/planning/simulate-infrastructure.
 *
 * KEY ELEMENTS:
 *   - COCT_DC_SERVICES (six canonical Policy 41358 services)
 *   - COCT_DC_TARIFF_META (FY 2026/27, effective 2026-07-01..2027-06-30)
 *   - COCT_DC_UNIT_ENGINEERING_COSTS_ZAR & COCT_DC_DEMAND_FACTORS
 *   - resolveSr1ErfSizeTier(erfAreaSqm)
 *   - evaluateDcExemptionEligibility(input)
 *   - DevelopmentChargesService.estimate(input)
 *   - inferDcLandUseFromZoning(zoning)
 *
 * DEPENDENCIES:
 *   - @/types/planning (DcLandUseCategory, DcEngineeringServiceId,
 *     DcSr1ErfSizeTier, DcExemptionEligibilityInput,
 *     DevelopmentChargeLineItem, DevelopmentChargesEstimate)
 *   - @/services/permitwise/statutoryCitationRegistry (getStatutoryCitation)
 *
 * DATA FLOW:
 *   Input:
 *     landUseCategory, zoningCode, erfAreaSqm, baseline/proposed
 *     residential units, baseline/proposed commercial GLA (m2),
 *     exemptionEligibility, optional coupledResidentialDemand
 *   Output:
 *     DevelopmentChargesEstimate (calculated or fail-closed unmapped_zoning)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created lean CoCT six-service Development Charges
 *     estimator for parcel detail and Planning Studio 3 workflows.
 *   - 2026-12-29: Overhauled to FY 2026/27 Policy 41358 engineering-unit
 *     math, SR1 erf-size tiers, statutoryCitationRegistry binding,
 *     fail-closed unmapped_zoning, and gated SSRU/subsidy eligibility.
 *
 * AI AGENT NOTES:
 *   - All estimates are strictly advisory under SPLUMA Section 49,
 *     MPBL Sections 66 and 100(2)(b), and CoCT DC Policy 41358; final
 *     monetary liability is assessed by City of Cape Town municipal
 *     civil engineers during land-use or building plan approval.
 * ============================================================
 */

import { getStatutoryCitation } from '@/services/permitwise/statutoryCitationRegistry';
import type {
  DcApprovedHousingProgramme,
  DcEngineeringServiceId,
  DcExemptionEligibilityInput,
  DcExemptionStatus,
  DcLandUseCategory,
  DcSr1ErfSizeTier,
  DevelopmentChargeLineItem,
  DevelopmentChargesEstimate,
} from '@/types/planning';

const POLICY_41358_CITATION = getStatutoryCitation('DEVELOPMENT_CHARGES_POLICY_41358');

export interface DcTariffServiceMeta {
  id: DcEngineeringServiceId;
  label: string;
  demandDriver: string;
  engineeringUnit: string;
  sectorDescription: string;
}

export const COCT_DC_SERVICES: readonly DcTariffServiceMeta[] = [
  {
    id: 'roads',
    label: 'Roads',
    demandDriver: 'Peak trip generation (trips/day)',
    engineeringUnit: 'trips/day',
    sectorDescription: 'Local and arterial road network capacity and intersection upgrades',
  },
  {
    id: 'public_transport',
    label: 'Public Transport',
    demandDriver: 'Public transport trip generation (trips/day)',
    engineeringUnit: 'trips/day',
    sectorDescription: 'Public transport corridors, interchanges, and non-motorised transport infrastructure',
  },
  {
    id: 'stormwater',
    label: 'Stormwater',
    demandDriver: 'Effective impervious runoff area (ha*C)',
    engineeringUnit: 'ha*C',
    sectorDescription: 'Impervious surface runoff attenuation and bulk municipal drainage upgrades',
  },
  {
    id: 'sewerage',
    label: 'Sewerage',
    demandDriver: 'Average dry-weather flow (kL/day)',
    engineeringUnit: 'kL/day',
    sectorDescription: 'Bulk wastewater pipeline conveyance and treatment works capacity',
  },
  {
    id: 'water',
    label: 'Water',
    demandDriver: 'Average annual daily demand (kL/day)',
    engineeringUnit: 'kL/day',
    sectorDescription: 'Bulk potable water supply, storage reservoirs, and feeder mains',
  },
  {
    id: 'solid_waste',
    label: 'Solid Waste',
    demandDriver: 'Refuse generation (t/week)',
    engineeringUnit: 't/week',
    sectorDescription: 'Municipal refuse collection, transfer stations, and landfill airspace capacity',
  },
] as const;

export const COCT_DC_TARIFF_META = {
  tariffEffectiveDate: '2026-07-01',
  effectiveFrom: '2026-07-01',
  effectiveTo: '2027-06-30',
  financialYear: 'FY 2026/27',
  tariffScheduleVersion: 'CoCT-DC-2026.07',
  policyNumber: '41358',
  vatRatePct: 15,
  statutoryCitationKey: POLICY_41358_CITATION.key,
  statutoryReference: POLICY_41358_CITATION.fullCitation,
  disclaimer:
    'Advisory estimate only. Development Charges (DCs) are statutory bulk engineering contributions levied by the City of Cape Town under SPLUMA Section 49, MPBL Sections 66 and 100(2)(b), and CoCT Development Charges Policy 41358. Final Development Charges are formally assessed and confirmed by City of Cape Town municipal civil engineers during land-use or building plan approval.',
} as const;

/**
 * Policy 41358 FY 2026/27 (effective 1 July 2026) indicative unit engineering
 * costs in ZAR (excl. VAT) per engineering demand unit.
 */
export const COCT_DC_UNIT_ENGINEERING_COSTS_ZAR: Readonly<Record<DcEngineeringServiceId, number>> = {
  roads: 6950,            // ZAR per trip/day
  public_transport: 2850, // ZAR per public transport trip/day
  stormwater: 365000,     // ZAR per effective impervious hectare (ha*C)
  sewerage: 23500,        // ZAR per kL/day (ADWF)
  water: 16800,           // ZAR per kL/day (AADD)
  solid_waste: 138000,    // ZAR per t/week
};

/**
 * Policy 41358 engineering demand factors per dwelling unit (residential) or
 * per 100 m2 GLA (non-residential), across all six engineering services.
 */
export const COCT_DC_DEMAND_FACTORS: Readonly<{
  sr1ByErfSizeTier: Record<DcSr1ErfSizeTier, Record<DcEngineeringServiceId, number>>;
  generalResidentialPerUnit: Record<DcEngineeringServiceId, number>;
  nonResidentialPer100m2Gla: Record<
    'commercial_office' | 'commercial_retail' | 'industrial',
    Record<DcEngineeringServiceId, number>
  >;
}> = {
  sr1ByErfSizeTier: {
    sr1_lt_250: {
      roads: 2.0,
      public_transport: 1.0,
      stormwater: 0.008,
      sewerage: 0.35,
      water: 0.45,
      solid_waste: 0.012,
    },
    sr1_250_to_500: {
      roads: 3.0,
      public_transport: 1.0,
      stormwater: 0.015,
      sewerage: 0.48,
      water: 0.65,
      solid_waste: 0.015,
    },
    sr1_500_to_1000: {
      roads: 3.5,
      public_transport: 1.0,
      stormwater: 0.022,
      sewerage: 0.56,
      water: 0.8,
      solid_waste: 0.018,
    },
    sr1_gt_1000: {
      roads: 4.0,
      public_transport: 1.0,
      stormwater: 0.03,
      sewerage: 0.7,
      water: 1.0,
      solid_waste: 0.018,
    },
  },
  generalResidentialPerUnit: {
    roads: 2.5,
    public_transport: 1.2,
    stormwater: 0.01,
    sewerage: 0.425,
    water: 0.544,
    solid_waste: 0.018,
  },
  nonResidentialPer100m2Gla: {
    commercial_office: {
      roads: 4.2,
      public_transport: 2.4,
      stormwater: 0.018,
      sewerage: 0.32,
      water: 0.4,
      solid_waste: 0.016,
    },
    commercial_retail: {
      roads: 6.5,
      public_transport: 3.2,
      stormwater: 0.02,
      sewerage: 0.36,
      water: 0.45,
      solid_waste: 0.026,
    },
    industrial: {
      roads: 2.8,
      public_transport: 1.1,
      stormwater: 0.022,
      sewerage: 0.3,
      water: 0.42,
      solid_waste: 0.02,
    },
  },
};

export const SR1_ERF_SIZE_TIER_LABELS: Readonly<Record<DcSr1ErfSizeTier, string>> = {
  sr1_lt_250: 'SR1 Erf < 250 m²',
  sr1_250_to_500: 'SR1 Erf 250–500 m²',
  sr1_500_to_1000: 'SR1 Erf 500–1,000 m²',
  sr1_gt_1000: 'SR1 Erf > 1,000 m²',
};

export const VALID_DC_LAND_USE_CATEGORIES: readonly DcLandUseCategory[] = [
  'single_residential',
  'general_residential',
  'commercial_office',
  'commercial_retail',
  'industrial',
  'mixed_use',
] as const;

export const VALID_APPROVED_HOUSING_PROGRAMMES: readonly DcApprovedHousingProgramme[] = [
  'bng_rdp',
  'flisp',
  'social_housing_shra',
  'cru',
] as const;

export const POLICY_41358_EXEMPTION_THRESHOLDS = {
  maxSsruUnitFloorAreaM2: 100,
  maxSsruMunicipalValuationZar: 500000,
  maxSsruNetAdditionalUnits: 8,
  maxSubsidisedUnitFloorAreaM2: 100,
} as const;

export interface CoupledResidentialPhysicalDemand {
  waterKlPerDay: number;
  sewerageKlPerDay: number;
  solidWasteTonnesPerWeek: number;
}

export interface DevelopmentChargesInput {
  landUseCategory?: DcLandUseCategory | null;
  zoningCode?: string | null;
  erfAreaSqm?: number | null;
  baselineUnits?: number;
  proposedUnits?: number;
  baselineCommercialFloorAreaM2?: number;
  proposedCommercialFloorAreaM2?: number;
  ssruOrAffordableExemption?: boolean;
  exemptionEligibility?: DcExemptionEligibilityInput | null;
  coupledResidentialDemand?: CoupledResidentialPhysicalDemand | null;
  asOfDate?: Date | string;
}

export interface DcExemptionEvaluationResult {
  requested: boolean;
  status: DcExemptionStatus;
  appliesToResidential: boolean;
  reason: string | null;
  verificationNotes: string[];
}

function roundZar(value: number): number {
  return Math.round(value * 100) / 100;
}

function roundDemand(value: number): number {
  return Math.round(value * 10000) / 10000;
}

function sanitizeNonNegative(value: unknown, fallback = 0): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return num;
}

function sanitizePositiveOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return null;
  return num;
}

/**
 * Checks whether the active FY 2026/27 tariff schedule has expired relative
 * to the supplied date (or today's UTC date when omitted).
 */
export function isTariffScheduleExpired(asOfDate?: Date | string): boolean {
  let isoDate: string;
  if (typeof asOfDate === 'string' && /^\d{4}-\d{2}-\d{2}/.test(asOfDate.trim())) {
    isoDate = asOfDate.trim().slice(0, 10);
  } else if (asOfDate instanceof Date && !Number.isNaN(asOfDate.getTime())) {
    isoDate = asOfDate.toISOString().slice(0, 10);
  } else {
    isoDate = new Date().toISOString().slice(0, 10);
  }
  return isoDate > COCT_DC_TARIFF_META.effectiveTo;
}

/**
 * Resolves the Policy 41358 Single Residential (SR1) erf-size tier from parcel area in m2.
 */
export function resolveSr1ErfSizeTier(erfAreaSqm?: number | null): {
  tier: DcSr1ErfSizeTier;
  label: string;
} {
  const area = sanitizePositiveOrNull(erfAreaSqm);
  if (area === null) {
    return {
      tier: 'sr1_500_to_1000',
      label: `${SR1_ERF_SIZE_TIER_LABELS.sr1_500_to_1000} (default — erf area not supplied)`,
    };
  }
  if (area < 250) {
    return { tier: 'sr1_lt_250', label: SR1_ERF_SIZE_TIER_LABELS.sr1_lt_250 };
  }
  if (area < 500) {
    return { tier: 'sr1_250_to_500', label: SR1_ERF_SIZE_TIER_LABELS.sr1_250_to_500 };
  }
  if (area <= 1000) {
    return { tier: 'sr1_500_to_1000', label: SR1_ERF_SIZE_TIER_LABELS.sr1_500_to_1000 };
  }
  return { tier: 'sr1_gt_1000', label: SR1_ERF_SIZE_TIER_LABELS.sr1_gt_1000 };
}

/**
 * Maps a City of Cape Town DMS zoning code (e.g. SR1, GR2, GB1, GI1, MU2)
 * to a Policy 41358 Development Charges land-use category.
 * Fails closed by returning `null` for agricultural (AG), open space (OS*),
 * community (CO*), transport (TR*), utility (UT), rural (RU), blank, or
 * unrecognized zoning codes.
 */
export function inferDcLandUseFromZoning(zoning?: string | null): DcLandUseCategory | null {
  const normalized = (zoning || '').trim().toUpperCase();
  if (!normalized) return null;
  if (/^SR\d*$/.test(normalized)) return 'single_residential';
  if (/^GR\d*$/.test(normalized)) return 'general_residential';
  if (/^MU\d*$/.test(normalized)) return 'mixed_use';
  if (/^(GI|RI)\d*$/.test(normalized)) return 'industrial';
  if (/^LB\d*$/.test(normalized)) return 'commercial_office';
  if (/^(GB|CB)\d*$/.test(normalized)) return 'commercial_retail';
  return null;
}

/**
 * Evaluates structured SSRU or subsidized housing exemption eligibility under
 * CoCT Development Charges Policy 41358. Fails closed (retaining full gross
 * liability) whenever eligibility criteria are missing or exceed thresholds.
 */
export function evaluateDcExemptionEligibility(params: {
  legacyFlag?: boolean;
  eligibility?: DcExemptionEligibilityInput | null;
  landUseCategory: DcLandUseCategory;
  zoningCode: string | null;
  netAdditionalUnits: number;
}): DcExemptionEvaluationResult {
  const { legacyFlag, eligibility, landUseCategory, zoningCode, netAdditionalUnits } = params;
  const requested = Boolean(legacyFlag) || Boolean(eligibility?.requested) || Boolean(eligibility?.pathway && eligibility.pathway !== 'none');

  if (!requested) {
    return {
      requested: false,
      status: 'not_requested',
      appliesToResidential: false,
      reason: null,
      verificationNotes: [],
    };
  }

  const isResidentialEligibleCategory =
    landUseCategory === 'single_residential' ||
    landUseCategory === 'general_residential' ||
    landUseCategory === 'mixed_use';

  if (!isResidentialEligibleCategory) {
    return {
      requested: true,
      status: 'unverified',
      appliesToResidential: false,
      reason:
        'SSRU / Affordable Housing exemption applies only to qualifying residential components; non-residential categories remain fully chargeable.',
      verificationNotes: [
        'Selected land-use category is non-residential and does not qualify for residential DC relief.',
      ],
    };
  }

  const pathway = eligibility?.pathway ?? 'none';
  const effectiveZoning = (eligibility?.zoningCode || zoningCode || '').trim().toUpperCase();
  const unitFloorAreaM2 = sanitizePositiveOrNull(eligibility?.unitFloorAreaM2);
  const municipalValuationZar = sanitizePositiveOrNull(eligibility?.municipalValuationZar);
  const approvedProgramme = eligibility?.approvedHousingProgramme ?? null;
  const programmeConfirmed = Boolean(eligibility?.municipalProgrammeConfirmed);

  if (pathway === 'none') {
    return {
      requested: true,
      status: 'unverified',
      appliesToResidential: false,
      reason:
        'Exemption relief requested without verified Policy 41358 eligibility inputs. Full gross Development Charges are retained pending verification of erf zoning, unit floor area, valuation band, or approved housing programme.',
      verificationNotes: [
        'Select a Policy 41358 relief pathway (SSRU Qualifying Units or Approved Subsidised Housing Programme) and supply supporting eligibility criteria.',
      ],
    };
  }

  const notes: string[] = [];

  if (pathway === 'ssru_qualifying') {
    if (!effectiveZoning || !/^(SR|GR)\d*$/.test(effectiveZoning)) {
      notes.push('Confirm qualifying residential zoning (SR1, SR2, or GR zone) for SSRU relief.');
    }
    if (unitFloorAreaM2 === null) {
      notes.push(
        `Provide average unit floor area (must be ≤ ${POLICY_41358_EXEMPTION_THRESHOLDS.maxSsruUnitFloorAreaM2} m² for SSRU eligibility).`,
      );
    } else if (unitFloorAreaM2 > POLICY_41358_EXEMPTION_THRESHOLDS.maxSsruUnitFloorAreaM2) {
      notes.push(
        `Unit floor area (${unitFloorAreaM2} m²) exceeds the ${POLICY_41358_EXEMPTION_THRESHOLDS.maxSsruUnitFloorAreaM2} m² Policy 41358 SSRU threshold.`,
      );
    }
    if (municipalValuationZar === null) {
      notes.push(
        `Provide municipal property valuation (must be ≤ R ${POLICY_41358_EXEMPTION_THRESHOLDS.maxSsruMunicipalValuationZar.toLocaleString()} for SSRU relief band).`,
      );
    } else if (municipalValuationZar > POLICY_41358_EXEMPTION_THRESHOLDS.maxSsruMunicipalValuationZar) {
      notes.push(
        `Municipal valuation (R ${municipalValuationZar.toLocaleString()}) exceeds the R ${POLICY_41358_EXEMPTION_THRESHOLDS.maxSsruMunicipalValuationZar.toLocaleString()} SSRU relief band.`,
      );
    }
    if (netAdditionalUnits > POLICY_41358_EXEMPTION_THRESHOLDS.maxSsruNetAdditionalUnits) {
      notes.push(
        `Scheme adds ${netAdditionalUnits} net residential units, exceeding the small-scale rental unit (SSRU) cap of ${POLICY_41358_EXEMPTION_THRESHOLDS.maxSsruNetAdditionalUnits} units. Larger affordable schemes require an approved Subsidised Housing Programme.`,
      );
    }

    if (notes.length > 0) {
      return {
        requested: true,
        status: 'unverified',
        appliesToResidential: false,
        reason:
          'SSRU exemption criteria not verified under CoCT DC Policy 41358. Full gross Development Charges are retained pending municipal verification.',
        verificationNotes: notes,
      };
    }

    return {
      requested: true,
      status: 'verified',
      appliesToResidential: true,
      reason:
        netAdditionalUnits > 0
          ? `Verified Policy 41358 SSRU relief applied to qualifying residential units (${effectiveZoning}, ${unitFloorAreaM2} m²/unit, valuation R ${municipalValuationZar!.toLocaleString()}; non-residential GLA remains chargeable).`
          : 'Verified Policy 41358 SSRU relief enabled (no net additional residential units to exempt).',
      verificationNotes: [],
    };
  }

  // pathway === 'subsidised_housing_programme'
  if (!approvedProgramme || !VALID_APPROVED_HOUSING_PROGRAMMES.includes(approvedProgramme)) {
    notes.push('Select an approved state-subsidised housing programme (BNG/RDP, FLISP, Social Housing SHRA, or CRU).');
  }
  if (!programmeConfirmed) {
    notes.push('Confirm formal City of Cape Town Human Settlements / Director programme approval.');
  }
  if (unitFloorAreaM2 === null) {
    notes.push(
      `Provide average unit floor area (must be ≤ ${POLICY_41358_EXEMPTION_THRESHOLDS.maxSubsidisedUnitFloorAreaM2} m² for subsidised housing relief).`,
    );
  } else if (unitFloorAreaM2 > POLICY_41358_EXEMPTION_THRESHOLDS.maxSubsidisedUnitFloorAreaM2) {
    notes.push(
      `Unit floor area (${unitFloorAreaM2} m²) exceeds the ${POLICY_41358_EXEMPTION_THRESHOLDS.maxSubsidisedUnitFloorAreaM2} m² subsidised housing threshold.`,
    );
  }

  if (notes.length > 0) {
    return {
      requested: true,
      status: 'unverified',
      appliesToResidential: false,
      reason:
        'Subsidised housing programme exemption not verified under CoCT DC Policy 41358. Full gross Development Charges are retained pending municipal verification.',
      verificationNotes: notes,
    };
  }

  return {
    requested: true,
    status: 'verified',
    appliesToResidential: true,
    reason:
      netAdditionalUnits > 0
        ? `Verified Policy 41358 Subsidised Housing Programme (${approvedProgramme!.toUpperCase()}) relief applied to qualifying residential units (non-residential GLA remains chargeable).`
        : `Verified Policy 41358 Subsidised Housing Programme (${approvedProgramme!.toUpperCase()}) relief enabled (no net additional residential units to exempt).`,
    verificationNotes: [],
  };
}

export class DevelopmentChargesService {
  /**
   * Estimates City of Cape Town six-service Development Charges under
   * FY 2026/27 Policy 41358 engineering-unit math, SR1 erf-size tiering,
   * fail-closed unmapped-zoning handling, and gated exemption eligibility.
   */
  public static estimate(input: DevelopmentChargesInput): DevelopmentChargesEstimate {
    const normalizedZoning = (input.zoningCode || '').trim().toUpperCase() || null;
    const erfAreaSqm = sanitizePositiveOrNull(input.erfAreaSqm);

    const explicitCategory = VALID_DC_LAND_USE_CATEGORIES.includes(
      input.landUseCategory as DcLandUseCategory,
    )
      ? (input.landUseCategory as DcLandUseCategory)
      : null;

    const resolvedCategory: DcLandUseCategory | null =
      explicitCategory ?? inferDcLandUseFromZoning(normalizedZoning);

    const baselineUnits = Math.round(sanitizeNonNegative(input.baselineUnits, 0));
    const proposedUnits = Math.round(sanitizeNonNegative(input.proposedUnits, 0));
    const netAdditionalUnits = Math.max(0, proposedUnits - baselineUnits);

    const baselineGla = roundZar(sanitizeNonNegative(input.baselineCommercialFloorAreaM2, 0));
    const proposedGla = roundZar(sanitizeNonNegative(input.proposedCommercialFloorAreaM2, 0));
    const netAdditionalGla = roundZar(Math.max(0, proposedGla - baselineGla));

    const tariffScheduleExpired = isTariffScheduleExpired(input.asOfDate);
    const tariffExpiryNotice = tariffScheduleExpired
      ? `Tariff schedule ${COCT_DC_TARIFF_META.tariffScheduleVersion} (${COCT_DC_TARIFF_META.financialYear}) expired on ${COCT_DC_TARIFF_META.effectiveTo}. Confirm current City of Cape Town 1 July tariffs before relying on these figures.`
      : null;

    // Fail closed when zoning is unmapped or blank and no explicit land-use category was selected
    if (!resolvedCategory) {
      const zoningLabel = normalizedZoning ? `Zoning code "${normalizedZoning}"` : 'Blank or missing zoning';
      return {
        status: 'unmapped_zoning',
        landUseCategory: null,
        zoningCode: normalizedZoning,
        erfAreaSqm,
        sr1ErfSizeTier: null,
        sr1ErfSizeTierLabel: null,
        unmappedZoningReason: `${zoningLabel} does not map to a standard CoCT DC Policy 41358 tariff category. Select a supported land-use category or request a formal assessment from City of Cape Town municipal civil engineers.`,
        baselineUnits,
        proposedUnits,
        netAdditionalUnits,
        baselineCommercialFloorAreaM2: baselineGla,
        proposedCommercialFloorAreaM2: proposedGla,
        netAdditionalCommercialFloorAreaM2: netAdditionalGla,
        ssruOrAffordableExemption: false,
        exemptionStatus: 'not_requested',
        exemptionReason: null,
        exemptionVerificationNotes: [],
        items: [],
        grossTotalZar: null,
        exemptionDiscountZar: null,
        netPayableZar: null,
        vatRatePct: COCT_DC_TARIFF_META.vatRatePct,
        estimatedVatZar: null,
        netPayableInclVatZar: null,
        tariffEffectiveDate: COCT_DC_TARIFF_META.tariffEffectiveDate,
        tariffEffectiveFrom: COCT_DC_TARIFF_META.effectiveFrom,
        tariffEffectiveTo: COCT_DC_TARIFF_META.effectiveTo,
        tariffScheduleExpired,
        tariffExpiryNotice,
        financialYear: COCT_DC_TARIFF_META.financialYear,
        tariffScheduleVersion: COCT_DC_TARIFF_META.tariffScheduleVersion,
        statutoryReference: COCT_DC_TARIFF_META.statutoryReference,
        disclaimer: COCT_DC_TARIFF_META.disclaimer,
      };
    }

    const sr1Resolution =
      resolvedCategory === 'single_residential' ? resolveSr1ErfSizeTier(erfAreaSqm) : null;

    const residentialFactors: Record<DcEngineeringServiceId, number> = sr1Resolution
      ? COCT_DC_DEMAND_FACTORS.sr1ByErfSizeTier[sr1Resolution.tier]
      : COCT_DC_DEMAND_FACTORS.generalResidentialPerUnit;

    const nonResRateProfile: 'commercial_office' | 'commercial_retail' | 'industrial' =
      resolvedCategory === 'industrial'
        ? 'industrial'
        : resolvedCategory === 'commercial_office'
        ? 'commercial_office'
        : 'commercial_retail';

    const nonResidentialFactors = COCT_DC_DEMAND_FACTORS.nonResidentialPer100m2Gla[nonResRateProfile];

    const appliesResidential =
      resolvedCategory === 'single_residential' ||
      resolvedCategory === 'general_residential' ||
      resolvedCategory === 'mixed_use';

    const appliesNonResidential =
      resolvedCategory === 'commercial_office' ||
      resolvedCategory === 'commercial_retail' ||
      resolvedCategory === 'industrial' ||
      resolvedCategory === 'mixed_use' ||
      netAdditionalGla > 0;

    const effectiveNetUnits = appliesResidential ? netAdditionalUnits : 0;
    const effectiveNetGlaBlocks = appliesNonResidential ? netAdditionalGla / 100 : 0;

    const exemptionEval = evaluateDcExemptionEligibility({
      legacyFlag: input.ssruOrAffordableExemption,
      eligibility: input.exemptionEligibility,
      landUseCategory: resolvedCategory,
      zoningCode: normalizedZoning,
      netAdditionalUnits: effectiveNetUnits,
    });

    const coupled = input.coupledResidentialDemand ?? null;

    const items: DevelopmentChargeLineItem[] = COCT_DC_SERVICES.map((service) => {
      const unitEngineeringCostZar = COCT_DC_UNIT_ENGINEERING_COSTS_ZAR[service.id];
      const resFactor = residentialFactors[service.id];
      const nonResFactor = nonResidentialFactors[service.id];

      let residentialDemandQty = effectiveNetUnits * resFactor;
      if (coupled && effectiveNetUnits > 0) {
        if (service.id === 'water' && Number.isFinite(coupled.waterKlPerDay) && coupled.waterKlPerDay >= 0) {
          residentialDemandQty = coupled.waterKlPerDay;
        } else if (
          service.id === 'sewerage' &&
          Number.isFinite(coupled.sewerageKlPerDay) &&
          coupled.sewerageKlPerDay >= 0
        ) {
          residentialDemandQty = coupled.sewerageKlPerDay;
        } else if (
          service.id === 'solid_waste' &&
          Number.isFinite(coupled.solidWasteTonnesPerWeek) &&
          coupled.solidWasteTonnesPerWeek >= 0
        ) {
          residentialDemandQty = coupled.solidWasteTonnesPerWeek;
        }
      }

      const nonResidentialDemandQty = effectiveNetGlaBlocks * nonResFactor;
      const demandQuantity = roundDemand(residentialDemandQty + nonResidentialDemandQty);

      const residentialGross = roundZar(residentialDemandQty * unitEngineeringCostZar);
      const nonResidentialGross = roundZar(nonResidentialDemandQty * unitEngineeringCostZar);
      const grossChargeZar = roundZar(residentialGross + nonResidentialGross);

      const exemptionDiscountZar = exemptionEval.appliesToResidential ? residentialGross : 0;
      const netChargeZar = roundZar(Math.max(0, grossChargeZar - exemptionDiscountZar));

      const resPerUnitRateZar = roundZar(resFactor * unitEngineeringCostZar);
      const nonResPer100m2RateZar = roundZar(nonResFactor * unitEngineeringCostZar);
      const unitRateZar =
        effectiveNetUnits > 0 && effectiveNetGlaBlocks === 0
          ? resPerUnitRateZar
          : effectiveNetGlaBlocks > 0 && effectiveNetUnits === 0
          ? nonResPer100m2RateZar
          : appliesResidential && !appliesNonResidential
          ? resPerUnitRateZar
          : nonResPer100m2RateZar;

      return {
        serviceId: service.id,
        serviceLabel: service.label,
        demandDriver: service.demandDriver,
        engineeringUnit: service.engineeringUnit,
        demandQuantity,
        unitEngineeringCostZar,
        unitRateZar,
        grossChargeZar,
        exemptionDiscountZar,
        netChargeZar,
      };
    });

    const grossTotalZar = roundZar(items.reduce((sum, item) => sum + item.grossChargeZar, 0));
    const exemptionDiscountZar = roundZar(items.reduce((sum, item) => sum + item.exemptionDiscountZar, 0));
    const netPayableZar = roundZar(Math.max(0, grossTotalZar - exemptionDiscountZar));
    const estimatedVatZar = roundZar(netPayableZar * (COCT_DC_TARIFF_META.vatRatePct / 100));
    const netPayableInclVatZar = roundZar(netPayableZar + estimatedVatZar);

    return {
      status: 'calculated',
      landUseCategory: resolvedCategory,
      zoningCode: normalizedZoning,
      erfAreaSqm,
      sr1ErfSizeTier: sr1Resolution?.tier ?? null,
      sr1ErfSizeTierLabel: sr1Resolution?.label ?? null,
      unmappedZoningReason: null,
      baselineUnits,
      proposedUnits,
      netAdditionalUnits,
      baselineCommercialFloorAreaM2: baselineGla,
      proposedCommercialFloorAreaM2: proposedGla,
      netAdditionalCommercialFloorAreaM2: netAdditionalGla,
      ssruOrAffordableExemption: exemptionEval.appliesToResidential,
      exemptionStatus: exemptionEval.status,
      exemptionReason: exemptionEval.reason,
      exemptionVerificationNotes: exemptionEval.verificationNotes,
      items,
      grossTotalZar,
      exemptionDiscountZar,
      netPayableZar,
      vatRatePct: COCT_DC_TARIFF_META.vatRatePct,
      estimatedVatZar,
      netPayableInclVatZar,
      tariffEffectiveDate: COCT_DC_TARIFF_META.tariffEffectiveDate,
      tariffEffectiveFrom: COCT_DC_TARIFF_META.effectiveFrom,
      tariffEffectiveTo: COCT_DC_TARIFF_META.effectiveTo,
      tariffScheduleExpired,
      tariffExpiryNotice,
      financialYear: COCT_DC_TARIFF_META.financialYear,
      tariffScheduleVersion: COCT_DC_TARIFF_META.tariffScheduleVersion,
      statutoryReference: COCT_DC_TARIFF_META.statutoryReference,
      disclaimer: COCT_DC_TARIFF_META.disclaimer,
    };
  }
}
