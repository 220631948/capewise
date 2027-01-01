/**
 * ============================================================
 * FILE: src/services/planning/DevelopmentChargesService.ts
 * PURPOSE:
 *   Lean City of Cape Town (CoCT) Development Charges (DC) estimator
 *   calculating indicative statutory bulk engineering service
 *   contributions across all six municipal engineering services
 *   under the Municipal Planning By-Law (MPBL) Item 139.
 *
 * RESPONSIBILITIES:
 *   - Maintain the current financial year (1 July) six-service CoCT
 *     unit-rate schedule for residential units and non-residential GLA
 *   - Calculate net additional demand (proposed minus baseline) with
 *     zero-flooring when proposed demand does not exceed baseline
 *   - Apply optional SSRU / affordable housing exemption rebates to
 *     qualifying residential units
 *   - Emit itemized service charges, totals, tariff effective date,
 *     and mandatory MPBL Item 139 advisory disclaimer
 *
 * ARCHITECTURE ROLE:
 *   Domain calculation service invoked by InfrastructureDemandService
 *   and surfaced via POST /api/planning/simulate-infrastructure.
 *
 * KEY ELEMENTS:
 *   - COCT_DC_TARIFF_SCHEDULE (FY 2025/26, effective 2025-07-01)
 *   - DevelopmentChargesService.estimate(input)
 *   - inferDcLandUseFromZoning(zoning)
 *
 * DEPENDENCIES:
 *   - @/types/planning (DcLandUseCategory, DcEngineeringServiceId,
 *     DevelopmentChargeLineItem, DevelopmentChargesEstimate)
 *
 * DATA FLOW:
 *   Input:
 *     landUseCategory, baseline/proposed residential units,
 *     baseline/proposed commercial GLA (m2), ssruOrAffordableExemption
 *   Output:
 *     DevelopmentChargesEstimate with itemized six-service ZAR values
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created lean CoCT six-service Development Charges
 *     estimator for parcel detail and Planning Studio 3 workflows.
 *
 * AI AGENT NOTES:
 *   - All estimates are strictly advisory under MPBL Item 139; final
 *     monetary liability is assessed by City of Cape Town municipal
 *     civil engineers during land-use or building plan approval.
 * ============================================================
 */

import type {
  DcEngineeringServiceId,
  DcLandUseCategory,
  DevelopmentChargeLineItem,
  DevelopmentChargesEstimate,
} from '@/types/planning';

export interface DcTariffServiceMeta {
  id: DcEngineeringServiceId;
  label: string;
  demandDriver: string;
}

export const COCT_DC_SERVICES: readonly DcTariffServiceMeta[] = [
  {
    id: 'roads',
    label: 'Roads',
    demandDriver: 'Peak trip generation (trips/day)',
  },
  {
    id: 'stormwater',
    label: 'Stormwater',
    demandDriver: 'Impervious runoff contribution (C-factor)',
  },
  {
    id: 'water',
    label: 'Water',
    demandDriver: 'Average annual daily demand (kL/day)',
  },
  {
    id: 'sewerage',
    label: 'Sewerage',
    demandDriver: 'Average dry-weather flow (kL/day)',
  },
  {
    id: 'solid_waste',
    label: 'Solid Waste',
    demandDriver: 'Refuse generation (t/week)',
  },
  {
    id: 'public_transport_community',
    label: 'Public Transport / Community Facilities',
    demandDriver: 'Public transit & civic facility demand',
  },
] as const;

export const COCT_DC_TARIFF_META = {
  tariffEffectiveDate: '2025-07-01',
  financialYear: 'FY 2025/26',
  tariffScheduleVersion: 'CoCT-DC-2025.07',
  vatRatePct: 15,
  statutoryReference: 'City of Cape Town Municipal Planning By-Law Item 139',
  disclaimer:
    'Advisory estimate only. Development Charges (DCs) are statutory bulk engineering contributions levied by the City of Cape Town under MPBL Item 139. Final Development Charges are formally assessed and confirmed by City of Cape Town municipal civil engineers during land-use or building plan approval.',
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
      stormwater: 8650,
      water: 6420,
      sewerage: 9850,
      solid_waste: 2180,
      public_transport_community: 5900,
    },
    general_residential: {
      roads: 16200,
      stormwater: 5100,
      water: 4850,
      sewerage: 7420,
      solid_waste: 1740,
      public_transport_community: 4650,
    },
  },
  nonResidentialPer100m2Gla: {
    commercial_office: {
      roads: 28500,
      stormwater: 6900,
      water: 3400,
      sewerage: 5150,
      solid_waste: 1950,
      public_transport_community: 6200,
    },
    commercial_retail: {
      roads: 42600,
      stormwater: 7400,
      water: 4100,
      sewerage: 6250,
      solid_waste: 3150,
      public_transport_community: 8400,
    },
    industrial: {
      roads: 19400,
      stormwater: 8200,
      water: 3750,
      sewerage: 4900,
      solid_waste: 2450,
      public_transport_community: 3100,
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
  landUseCategory?: DcLandUseCategory;
  baselineUnits?: number;
  proposedUnits?: number;
  baselineCommercialFloorAreaM2?: number;
  proposedCommercialFloorAreaM2?: number;
  enableConversionCredit?: boolean;
  baselineCommercialCategory?: 'commercial_office' | 'commercial_retail' | 'industrial';
  ssruOrAffordableExemption?: boolean;
}

function roundZar(value: number): number {
  return Math.round(value * 100) / 100;
}

function sanitizeNonNegative(value: unknown, fallback = 0): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return num;
}

/**
 * Maps a City of Cape Town DMS zoning code (e.g. SR1, GR2, GB1, GI1, MU2)
 * to a sensible default Development Charges land-use category.
 */
export function inferDcLandUseFromZoning(zoning?: string | null): DcLandUseCategory {
  const normalized = (zoning || '').trim().toUpperCase();
  if (!normalized) return 'general_residential';
  if (normalized.startsWith('SR')) return 'single_residential';
  if (normalized.startsWith('GR')) return 'general_residential';
  if (normalized.startsWith('MU')) return 'mixed_use';
  if (normalized.startsWith('GI') || normalized.startsWith('RI')) return 'industrial';
  if (normalized.startsWith('LB')) return 'commercial_office';
  if (normalized.startsWith('GB') || normalized.startsWith('CB')) return 'commercial_retail';
  return 'general_residential';
}

export class DevelopmentChargesService {
  /**
   * Estimates City of Cape Town six-service Development Charges based on
   * net additional residential units and/or net additional non-residential GLA.
   */
  public static estimate(input: DevelopmentChargesInput): DevelopmentChargesEstimate {
    const landUseCategory: DcLandUseCategory = VALID_DC_LAND_USE_CATEGORIES.includes(
      input.landUseCategory as DcLandUseCategory,
    )
      ? (input.landUseCategory as DcLandUseCategory)
      : 'general_residential';

    const baselineUnits = Math.round(sanitizeNonNegative(input.baselineUnits, 0));
    const proposedUnits = Math.round(sanitizeNonNegative(input.proposedUnits, 0));
    const netAdditionalUnits = Math.max(0, proposedUnits - baselineUnits);

    const baselineGla = roundZar(sanitizeNonNegative(input.baselineCommercialFloorAreaM2, 0));
    const proposedGla = roundZar(sanitizeNonNegative(input.proposedCommercialFloorAreaM2, 0));
    const netAdditionalGla = roundZar(Math.max(0, proposedGla - baselineGla));

    const conversionCreditEnabled = Boolean(input.enableConversionCredit);
    const surrenderedCommercialFloorAreaM2 = conversionCreditEnabled
      ? roundZar(Math.max(0, baselineGla - proposedGla))
      : 0;
    const surrenderedGlaBlocks = surrenderedCommercialFloorAreaM2 / 100;

    const ssruOrAffordableExemption = Boolean(input.ssruOrAffordableExemption);

    const resRateProfile: 'single_residential' | 'general_residential' =
      landUseCategory === 'single_residential' ? 'single_residential' : 'general_residential';

    const nonResRateProfile: 'commercial_office' | 'commercial_retail' | 'industrial' =
      landUseCategory === 'industrial'
        ? 'industrial'
        : landUseCategory === 'commercial_office'
        ? 'commercial_office'
        : 'commercial_retail';

    const surrenderedRateProfile: 'commercial_office' | 'commercial_retail' | 'industrial' =
      input.baselineCommercialCategory
        ? input.baselineCommercialCategory
        : landUseCategory === 'industrial'
        ? 'industrial'
        : landUseCategory === 'commercial_retail'
        ? 'commercial_retail'
        : 'commercial_office';

    const appliesResidential =
      landUseCategory === 'single_residential' ||
      landUseCategory === 'general_residential' ||
      landUseCategory === 'mixed_use' ||
      (conversionCreditEnabled && netAdditionalUnits > 0);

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
      const surrenderedRate =
        COCT_DC_UNIT_RATES_ZAR.nonResidentialPer100m2Gla[surrenderedRateProfile][service.id];

      const residentialGross = roundZar(effectiveNetUnits * resRate);
      const nonResidentialGross = roundZar(effectiveNetGlaBlocks * nonResRate);
      const grossChargeZar = roundZar(residentialGross + nonResidentialGross);

      const surrenderedCreditAvailable =
        conversionCreditEnabled && surrenderedGlaBlocks > 0
          ? roundZar(surrenderedGlaBlocks * surrenderedRate)
          : 0;
      const conversionCreditZar =
        conversionCreditEnabled && residentialGross > 0
          ? roundZar(Math.min(residentialGross, surrenderedCreditAvailable))
          : 0;

      // SSRU / affordable housing exemption applies to the remaining qualifying residential component
      const postCreditResidential = roundZar(Math.max(0, residentialGross - conversionCreditZar));
      const exemptionDiscountZar = ssruOrAffordableExemption ? postCreditResidential : 0;
      const netChargeZar = roundZar(
        Math.max(0, grossChargeZar - conversionCreditZar - exemptionDiscountZar),
      );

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
        conversionCreditZar,
        exemptionDiscountZar,
        netChargeZar,
      };
    });

    const grossTotalZar = roundZar(items.reduce((sum, item) => sum + item.grossChargeZar, 0));
    const conversionCreditTotalZar = roundZar(
      items.reduce((sum, item) => sum + (item.conversionCreditZar ?? 0), 0),
    );
    const exemptionDiscountZar = roundZar(items.reduce((sum, item) => sum + item.exemptionDiscountZar, 0));
    const netPayableZar = roundZar(items.reduce((sum, item) => sum + item.netChargeZar, 0));
    const estimatedVatZar = roundZar(netPayableZar * (COCT_DC_TARIFF_META.vatRatePct / 100));
    const netPayableInclVatZar = roundZar(netPayableZar + estimatedVatZar);

    const conversionCreditReason =
      conversionCreditEnabled && surrenderedCommercialFloorAreaM2 > 0 && conversionCreditTotalZar > 0
        ? `Cross-use conversion credit applied: ${surrenderedCommercialFloorAreaM2.toLocaleString('en-ZA')} m² surrendered commercial GLA offset against proposed residential demand per engineering service (floored at R 0 per service).`
        : conversionCreditEnabled
        ? 'Cross-use conversion credit enabled (no surrendered commercial GLA offset applicable).'
        : null;

    const exemptionReason =
      ssruOrAffordableExemption && exemptionDiscountZar > 0
        ? 'SSRU / Affordable Housing exemption applied to qualifying residential units (non-residential GLA remains chargeable).'
        : ssruOrAffordableExemption
        ? 'SSRU / Affordable Housing exemption enabled (no net additional residential units to exempt).'
        : null;

    return {
      landUseCategory,
      baselineUnits,
      proposedUnits,
      netAdditionalUnits,
      baselineCommercialFloorAreaM2: baselineGla,
      proposedCommercialFloorAreaM2: proposedGla,
      netAdditionalCommercialFloorAreaM2: netAdditionalGla,
      conversionCreditEnabled,
      surrenderedCommercialFloorAreaM2,
      conversionCreditTotalZar,
      conversionCreditReason,
      ssruOrAffordableExemption,
      exemptionReason,
      items,
      grossTotalZar,
      exemptionDiscountZar,
      netPayableZar,
      vatRatePct: COCT_DC_TARIFF_META.vatRatePct,
      estimatedVatZar,
      netPayableInclVatZar,
      tariffEffectiveDate: COCT_DC_TARIFF_META.tariffEffectiveDate,
      financialYear: COCT_DC_TARIFF_META.financialYear,
      tariffScheduleVersion: COCT_DC_TARIFF_META.tariffScheduleVersion,
      statutoryReference: COCT_DC_TARIFF_META.statutoryReference,
      disclaimer: COCT_DC_TARIFF_META.disclaimer,
    };
  }
}
