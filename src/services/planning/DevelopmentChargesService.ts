/**
 * ============================================================
 * FILE: src/services/planning/DevelopmentChargesService.ts
 * PURPOSE:
 *   City of Cape Town (CoCT) Development Charges (DC) estimator
 *   calculating indicative statutory bulk engineering service
 *   contributions across all six municipal engineering services
 *   under SPLUMA Section 49, MPBL Sections 66 and 100(2)(b), and
 *   CoCT Development Charges Policy 41358.
 *
 * RESPONSIBILITIES:
 *   - Export the canonical six-service CoCT engineering taxonomy
 *     (Roads, Public Transport, Stormwater, Sewerage, Water, Solid Waste)
 *     plus a separate CoCT Energy Directorate note for electricity
 *   - Validate tariff schedule effective and expiry dates and emit
 *     explicit scheduleStatus ('active' | 'expired')
 *   - Fail closed with status 'unmapped_zoning' when zoning or land-use
 *     category is unsupported or missing rather than defaulting to
 *     general_residential
 *   - Surface non-zeroing SSRU / affordable housing eligibility
 *     disclosures (exemptionVerificationRequired: true) while keeping
 *     gross indicative charges visible
 *   - Emit itemized service charges, totals, tariff validity metadata,
 *     and registry-backed statutory advisory disclaimers
 *
 * ARCHITECTURE ROLE:
 *   Domain calculation service invoked by InfrastructureDemandService
 *   and surfaced via POST /api/planning/simulate-infrastructure and
 *   shared across BulkServicesDcEstimator and SecondDwellingScreenerPanel.
 *
 * KEY ELEMENTS:
 *   - COCT_DC_SERVICES (canonical six CoCT civil engineering services)
 *   - COCT_ELECTRICITY_DIRECTORATE_NOTE
 *   - COCT_DC_TARIFF_META (FY 2025/26, 2025-07-01 to 2026-06-30)
 *   - DevelopmentChargesService.estimate(input)
 *   - inferDcLandUseFromZoning(zoning)
 *
 * DEPENDENCIES:
 *   - @/types/planning (DcLandUseCategory, DcEngineeringServiceId,
 *     DcEstimateStatus, DcScheduleStatus, DevelopmentChargeLineItem,
 *     DevelopmentChargesEstimate)
 *   - ../permitwise/statutoryCitationRegistry (getStatutoryCitation)
 *
 * DATA FLOW:
 *   Input:
 *     landUseCategory, zoning, baseline/proposed residential units,
 *     baseline/proposed commercial GLA (m2), ssruOrAffordableExemption,
 *     asOfDate
 *   Output:
 *     DevelopmentChargesEstimate with fail-closed status, tariff expiry
 *     metadata, and itemized six-service ZAR values
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created lean CoCT six-service Development Charges
 *     estimator for parcel detail and Planning Studio 3 workflows.
 *   - 2026-12-29: Replaced wrong statutory citations with registry-backed
 *     DEVELOPMENT_CHARGES_POLICY_41358, unified six-service taxonomy,
 *     added tariff expiry gating, fail-closed unmapped-zoning handling,
 *     and non-zeroing SSRU/affordable housing eligibility disclosures.
 *
 * AI AGENT NOTES:
 *   - All estimates are strictly advisory under SPLUMA Section 49,
 *     MPBL Sections 66 and 100(2)(b), and CoCT DC Policy 41358; final
 *     monetary liability is assessed by City of Cape Town municipal
 *     civil engineers during land-use or building plan approval.
 * ============================================================
 */

import type {
  DcEngineeringServiceId,
  DcLandUseCategory,
  DcScheduleStatus,
  DevelopmentChargeLineItem,
  DevelopmentChargesEstimate,
} from '@/types/planning';
import { getStatutoryCitation } from '../permitwise/statutoryCitationRegistry';

export interface DcTariffServiceMeta {
  id: DcEngineeringServiceId;
  label: string;
  demandDriver: string;
  description: string;
}

export const COCT_DC_SERVICES: readonly DcTariffServiceMeta[] = [
  {
    id: 'roads',
    label: 'Roads',
    demandDriver: 'Peak trip generation (trips/day)',
    description: 'Local and arterial road network capacity and intersection upgrades',
  },
  {
    id: 'public_transport',
    label: 'Public Transport',
    demandDriver: 'Public transit corridor demand (trips/day)',
    description: 'Municipal public transport corridors, stops, and transit infrastructure',
  },
  {
    id: 'stormwater',
    label: 'Stormwater',
    demandDriver: 'Impervious runoff contribution (C-factor)',
    description: 'Impervious surface runoff attenuation and municipal drainage upgrades',
  },
  {
    id: 'sewerage',
    label: 'Sewerage',
    demandDriver: 'Average dry-weather flow (kL/day)',
    description: 'Wastewater pipeline conveyance and treatment works capacity',
  },
  {
    id: 'water',
    label: 'Water',
    demandDriver: 'Average annual daily demand (kL/day)',
    description: 'Municipal potable water reticulation and bulk supply capacity',
  },
  {
    id: 'solid_waste',
    label: 'Solid Waste',
    demandDriver: 'Refuse generation (t/week)',
    description: 'Municipal solid waste collection, transfer, and landfill capacity',
  },
] as const;

export const COCT_ELECTRICITY_DIRECTORATE_NOTE =
  'Electricity supply and shared-network connection charges are levied separately by the City of Cape Town Energy Directorate rather than under the six Civil Engineering Services Development Charges.';

const DC_STATUTORY_CITATION = getStatutoryCitation('DEVELOPMENT_CHARGES_POLICY_41358');

export const COCT_DC_TARIFF_META = {
  tariffEffectiveDate: '2025-07-01',
  tariffExpiryDate: '2026-06-30',
  financialYear: 'FY 2025/26',
  tariffScheduleVersion: 'CoCT-DC-2025.07',
  vatRatePct: 15,
  statutoryCitationKey: DC_STATUTORY_CITATION.key,
  statutoryReference: DC_STATUTORY_CITATION.fullCitation,
  disclaimer: `Advisory estimate only. Development Charges (DCs) are statutory bulk engineering contributions levied by the City of Cape Town under ${DC_STATUTORY_CITATION.fullCitation}. Final Development Charges are formally assessed and confirmed by City of Cape Town municipal civil engineers during land-use or building plan approval.`,
} as const;

/**
 * Indicative City of Cape Town 1 July FY 2025/26 unit rates (ZAR, excl. VAT).
 * Residential rates are expressed per net additional dwelling unit.
 * Non-residential rates are expressed per 100 m2 of net additional GLA.
 */
export const COCT_DC_UNIT_RATES_ZAR: Readonly<{
  residentialPerUnit: Record<'single_residential' | 'general_residential', Record<DcEngineeringServiceId, number>>;
  nonResidentialPer100m2Gla: Record<'commercial_office' | 'commercial_retail' | 'industrial', Record<DcEngineeringServiceId, number>>;
}> = {
  residentialPerUnit: {
    single_residential: {
      roads: 24800,
      public_transport: 5900,
      stormwater: 8650,
      sewerage: 9850,
      water: 6420,
      solid_waste: 2180,
    },
    general_residential: {
      roads: 16200,
      public_transport: 4650,
      stormwater: 5100,
      sewerage: 7420,
      water: 4850,
      solid_waste: 1740,
    },
  },
  nonResidentialPer100m2Gla: {
    commercial_office: {
      roads: 28500,
      public_transport: 6200,
      stormwater: 6900,
      sewerage: 5150,
      water: 3400,
      solid_waste: 1950,
    },
    commercial_retail: {
      roads: 42600,
      public_transport: 8400,
      stormwater: 7400,
      sewerage: 6250,
      water: 4100,
      solid_waste: 3150,
    },
    industrial: {
      roads: 19400,
      public_transport: 3100,
      stormwater: 8200,
      sewerage: 4900,
      water: 3750,
      solid_waste: 2450,
    },
  },
};

export const VALID_DC_LAND_USE_CATEGORIES: readonly DcLandUseCategory[] = [
  'single_residential',
  'general_residential',
  'commercial_office',
  'commercial_retail',
  'industrial',
  'mixed_use',
] as const;

export interface DevelopmentChargesInput {
  landUseCategory?: DcLandUseCategory | null;
  zoning?: string | null;
  baselineUnits?: number;
  proposedUnits?: number;
  baselineCommercialFloorAreaM2?: number;
  proposedCommercialFloorAreaM2?: number;
  ssruOrAffordableExemption?: boolean;
  asOfDate?: Date | string;
}

function roundZar(value: number): number {
  return Math.round(value * 100) / 100;
}

function sanitizeNonNegative(value: unknown, fallback = 0): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return num;
}

function resolveAsOfIsoDate(asOfDate?: Date | string): string {
  if (asOfDate instanceof Date && Number.isFinite(asOfDate.getTime())) {
    return asOfDate.toISOString().slice(0, 10);
  }
  if (typeof asOfDate === 'string' && asOfDate.trim().length > 0) {
    const trimmed = asOfDate.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      return trimmed;
    }
    const parsed = new Date(trimmed);
    if (Number.isFinite(parsed.getTime())) {
      return parsed.toISOString().slice(0, 10);
    }
  }
  return new Date().toISOString().slice(0, 10);
}

/**
 * Evaluates whether the loaded CoCT DC tariff schedule is active or expired
 * as of the given date (defaults to today's UTC date).
 */
export function evaluateDcScheduleStatus(asOfDate?: Date | string): DcScheduleStatus {
  const isoDate = resolveAsOfIsoDate(asOfDate);
  if (isoDate > COCT_DC_TARIFF_META.tariffExpiryDate) {
    return 'expired';
  }
  return 'active';
}

/**
 * Maps a City of Cape Town DMS zoning code (e.g. SR1, GR2, GB1, GI1, MU2)
 * to a supported Development Charges land-use category.
 * Fails closed by returning null for unmapped zones (AG, OS1, CO1, TR1, UT, etc.)
 * and empty or missing zoning strings.
 */
export function inferDcLandUseFromZoning(zoning?: string | null): DcLandUseCategory | null {
  const normalized = (zoning || '').trim().toUpperCase();
  if (!normalized) return null;
  if (normalized.startsWith('SR')) return 'single_residential';
  if (normalized.startsWith('GR')) return 'general_residential';
  if (normalized.startsWith('MU')) return 'mixed_use';
  if (normalized.startsWith('GI') || normalized.startsWith('RI')) return 'industrial';
  if (normalized.startsWith('LB')) return 'commercial_office';
  if (normalized.startsWith('GB') || normalized.startsWith('CB')) return 'commercial_retail';
  return null;
}

const TARIFF_EXPIRED_NOTICE =
  `The loaded City of Cape Town ${COCT_DC_TARIFF_META.financialYear} flat tariff schedule (${COCT_DC_TARIFF_META.tariffEffectiveDate} to ${COCT_DC_TARIFF_META.tariffExpiryDate}) has expired and was superseded on 1 July 2026. Authoritative FY 2026/27 payable totals are withheld until verified CoCT DC Policy 41358 unit-cost tables are loaded.`;

const SSRU_EXEMPTION_DISCLOSURE =
  'SSRU and subsidized/affordable housing Development Charges relief cannot be auto-applied. Gross indicative charges remain shown; eligibility must be verified and confirmed by City of Cape Town municipal civil engineers under CoCT DC Policy 41358.';

export class DevelopmentChargesService {
  /**
   * Estimates City of Cape Town six-service Development Charges based on
   * net additional residential units and/or net additional non-residential GLA.
   * Fails closed on unmapped zoning, flags expired tariff schedules, and
   * never auto-zeroes residential charges on unverified exemption toggles.
   */
  public static estimate(input: DevelopmentChargesInput): DevelopmentChargesEstimate {
    const scheduleStatus = evaluateDcScheduleStatus(input.asOfDate);
    const tariffExpiredNotice = scheduleStatus === 'expired' ? TARIFF_EXPIRED_NOTICE : null;

    const baselineUnits = Math.round(sanitizeNonNegative(input.baselineUnits, 0));
    const proposedUnits = Math.round(sanitizeNonNegative(input.proposedUnits, 0));
    const netAdditionalUnits = Math.max(0, proposedUnits - baselineUnits);

    const baselineGla = roundZar(sanitizeNonNegative(input.baselineCommercialFloorAreaM2, 0));
    const proposedGla = roundZar(sanitizeNonNegative(input.proposedCommercialFloorAreaM2, 0));
    const netAdditionalGla = roundZar(Math.max(0, proposedGla - baselineGla));

    const ssruOrAffordableExemption = Boolean(input.ssruOrAffordableExemption);
    const exemptionVerificationRequired = ssruOrAffordableExemption;
    const exemptionReason = ssruOrAffordableExemption ? SSRU_EXEMPTION_DISCLOSURE : null;

    const explicitCategory = VALID_DC_LAND_USE_CATEGORIES.includes(
      input.landUseCategory as DcLandUseCategory,
    )
      ? (input.landUseCategory as DcLandUseCategory)
      : null;

    const resolvedCategory = explicitCategory ?? inferDcLandUseFromZoning(input.zoning);

    if (!resolvedCategory) {
      const normalizedZoning = (input.zoning || '').trim().toUpperCase();
      const unmappedZoningReason = normalizedZoning
        ? `Zoning code "${normalizedZoning}" is not mapped to a standard Development Charges land-use category. Select a supported land-use category or consult a City of Cape Town municipal civil engineer.`
        : 'No supported Development Charges land-use category or mappable DMS zoning code was provided. Select a supported land-use category or consult a City of Cape Town municipal civil engineer.';

      return {
        status: 'unmapped_zoning',
        scheduleStatus,
        authoritativePayableWithheld: true,
        landUseCategory: null,
        unmappedZoningReason,
        baselineUnits,
        proposedUnits,
        netAdditionalUnits,
        baselineCommercialFloorAreaM2: baselineGla,
        proposedCommercialFloorAreaM2: proposedGla,
        netAdditionalCommercialFloorAreaM2: netAdditionalGla,
        ssruOrAffordableExemption,
        exemptionVerificationRequired,
        exemptionReason,
        items: [],
        grossTotalZar: 0,
        exemptionDiscountZar: 0,
        netPayableZar: 0,
        vatRatePct: COCT_DC_TARIFF_META.vatRatePct,
        estimatedVatZar: 0,
        netPayableInclVatZar: 0,
        tariffEffectiveDate: COCT_DC_TARIFF_META.tariffEffectiveDate,
        tariffExpiryDate: COCT_DC_TARIFF_META.tariffExpiryDate,
        tariffExpiredNotice,
        financialYear: COCT_DC_TARIFF_META.financialYear,
        tariffScheduleVersion: COCT_DC_TARIFF_META.tariffScheduleVersion,
        statutoryReference: COCT_DC_TARIFF_META.statutoryReference,
        disclaimer: COCT_DC_TARIFF_META.disclaimer,
      };
    }

    const landUseCategory = resolvedCategory;

    const resRateProfile: 'single_residential' | 'general_residential' =
      landUseCategory === 'single_residential' ? 'single_residential' : 'general_residential';

    const nonResRateProfile: 'commercial_office' | 'commercial_retail' | 'industrial' =
      landUseCategory === 'industrial'
        ? 'industrial'
        : landUseCategory === 'commercial_office'
        ? 'commercial_office'
        : 'commercial_retail';

    const appliesResidential =
      landUseCategory === 'single_residential' ||
      landUseCategory === 'general_residential' ||
      landUseCategory === 'mixed_use';

    const appliesNonResidential =
      landUseCategory === 'commercial_office' ||
      landUseCategory === 'commercial_retail' ||
      landUseCategory === 'industrial' ||
      landUseCategory === 'mixed_use' ||
      netAdditionalGla > 0;

    const effectiveNetUnits = appliesResidential ? netAdditionalUnits : 0;
    const effectiveNetGlaBlocks = appliesNonResidential ? netAdditionalGla / 100 : 0;

    const items: DevelopmentChargeLineItem[] = COCT_DC_SERVICES.map((service) => {
      const resRate = COCT_DC_UNIT_RATES_ZAR.residentialPerUnit[resRateProfile][service.id];
      const nonResRate = COCT_DC_UNIT_RATES_ZAR.nonResidentialPer100m2Gla[nonResRateProfile][service.id];

      const residentialGross = roundZar(effectiveNetUnits * resRate);
      const nonResidentialGross = roundZar(effectiveNetGlaBlocks * nonResRate);
      const grossChargeZar = roundZar(residentialGross + nonResidentialGross);

      // SSRU / affordable housing relief requires CoCT civil engineer verification; never auto-zero gross charges.
      const exemptionDiscountZar = 0;
      const netChargeZar = grossChargeZar;

      const unitRateZar =
        effectiveNetUnits > 0 && effectiveNetGlaBlocks === 0
          ? resRate
          : effectiveNetGlaBlocks > 0 && effectiveNetUnits === 0
          ? nonResRate
          : appliesResidential && !appliesNonResidential
          ? resRate
          : nonResRate;

      return {
        serviceId: service.id,
        serviceLabel: service.label,
        demandDriver: service.demandDriver,
        unitRateZar,
        grossChargeZar,
        exemptionDiscountZar,
        netChargeZar,
      };
    });

    const grossTotalZar = roundZar(items.reduce((sum, item) => sum + item.grossChargeZar, 0));
    const exemptionDiscountZar = 0;
    const netPayableZar = grossTotalZar;
    const estimatedVatZar = roundZar(netPayableZar * (COCT_DC_TARIFF_META.vatRatePct / 100));
    const netPayableInclVatZar = roundZar(netPayableZar + estimatedVatZar);

    return {
      status: scheduleStatus === 'expired' ? 'tariff_expired' : 'estimated',
      scheduleStatus,
      authoritativePayableWithheld: scheduleStatus === 'expired',
      landUseCategory,
      unmappedZoningReason: null,
      baselineUnits,
      proposedUnits,
      netAdditionalUnits,
      baselineCommercialFloorAreaM2: baselineGla,
      proposedCommercialFloorAreaM2: proposedGla,
      netAdditionalCommercialFloorAreaM2: netAdditionalGla,
      ssruOrAffordableExemption,
      exemptionVerificationRequired,
      exemptionReason,
      items,
      grossTotalZar,
      exemptionDiscountZar,
      netPayableZar,
      vatRatePct: COCT_DC_TARIFF_META.vatRatePct,
      estimatedVatZar,
      netPayableInclVatZar,
      tariffEffectiveDate: COCT_DC_TARIFF_META.tariffEffectiveDate,
      tariffExpiryDate: COCT_DC_TARIFF_META.tariffExpiryDate,
      tariffExpiredNotice,
      financialYear: COCT_DC_TARIFF_META.financialYear,
      tariffScheduleVersion: COCT_DC_TARIFF_META.tariffScheduleVersion,
      statutoryReference: COCT_DC_TARIFF_META.statutoryReference,
      disclaimer: COCT_DC_TARIFF_META.disclaimer,
    };
  }
}
