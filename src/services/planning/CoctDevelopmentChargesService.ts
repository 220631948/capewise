/**
 * ============================================================
 * FILE: src/services/planning/CoctDevelopmentChargesService.ts
 * PURPOSE:
 *   Single canonical, versioned City of Cape Town (CoCT) Development Charges
 *   (DC) statutory tariff calculation engine under MPBL Item 139.
 *   Computes itemized rand-value engineering service contributions across all
 *   six statutory municipal services from baseline-vs-proposed land-use deltas,
 *   statutory exemptions/rebates, and annual 1 July CPAP tariff escalations.
 *
 * RESPONSIBILITIES:
 *   - Maintain the single versioned 1 July CoCT DC tariff schedule (FY 2024/25,
 *     FY 2025/26, and projected FY 2026/27)
 *   - Calculate itemized rand values for all six statutory services:
 *     Roads, Stormwater, Water, Sewerage, Solid Waste, and Public Transport /
 *     Community Facilities
 *   - Support residential unit categories (Single Residential, General Residential,
 *     Flats, Second/Third Dwellings) and non-residential GLA categories in m²
 *     (Retail, Office, Industrial, Warehouse, Community)
 *   - Credit existing lawful baseline rights and floor negative deltas at zero
 *   - Apply statutory exemptions and rebates (Subsidized Housing, Affordable
 *     Housing, Small-Scale Rental Unit / SSRU) with line-item transparency
 *   - Compare current financial year tariffs against next 1 July escalated tariffs
 *   - Emit mandatory MPBL Item 139 statutory advisory disclaimer on every output
 *
 * ARCHITECTURE ROLE:
 *   Pure shared domain service consumed by server API routes
 *   (planningWorkspaceRoutes.ts, server.ts), InfrastructureDemandService.ts,
 *   ConsolidationYieldService.ts, ParcelDevelopmentChargesPanel.tsx,
 *   PlanningPage.tsx, and dossierPdfService.ts so unit rates never drift.
 *
 * KEY ELEMENTS:
 *   - COCT_DC_TARIFF_SCHEDULES, DEFAULT_DC_FINANCIAL_YEAR
 *   - COCT_DC_SERVICES, COCT_DC_STATUTORY_DISCLAIMER
 *   - CoctDevelopmentChargesService.calculate(input)
 *   - CoctDevelopmentChargesService.compareEscalation(input, targetYear?)
 *   - CoctDevelopmentChargesService.getSchedule(financialYear?)
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript; safe for browser, Node/Express, and PDF engines)
 *
 * DATA FLOW:
 *   Input: DevelopmentChargeInput (baseline/proposed land uses, financialYear, exemptions)
 *   Output: DevelopmentChargeResult (six-service breakdown, gross, exemptions, net payable, provenance)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial canonical six-service CoCT DC engine implementation.
 *   - 2026-12-29: Removed unused trailing assignment to remainingResidentialEligibleZar
 *     flagged by CodeQL (js/useless-assignment-to-local).
 *
 * AI AGENT NOTES:
 *   - Keep all CoCT DC unit rates and escalation factors strictly inside this
 *     module so UI, backend routes, consolidation advisories, and PDFs never drift.
 *   - Never add Node-only imports (fs, crypto, express) so client/PDF bundles stay clean.
 * ============================================================
 */

export type DevelopmentChargeFinancialYear = '2024/25' | '2025/26' | '2026/27';

export type DevelopmentChargeServiceKey =
  | 'roads'
  | 'stormwater'
  | 'water'
  | 'sewerage'
  | 'solid_waste'
  | 'public_transport_community';

export type ResidentialLandUseCategory =
  | 'single_residential'
  | 'general_residential'
  | 'flats'
  | 'second_third_dwelling';

export type NonResidentialLandUseCategory =
  | 'retail'
  | 'office'
  | 'industrial'
  | 'warehouse'
  | 'community';

export interface DevelopmentChargeLandUseMix {
  residential?: Partial<Record<ResidentialLandUseCategory, number>>;
  nonResidentialGlaM2?: Partial<Record<NonResidentialLandUseCategory, number>>;
}

export interface DevelopmentChargeExemptionsInput {
  /** 100% exemption for qualifying state-subsidized / BNG housing units. */
  subsidizedHousing?: boolean;
  /** 50% statutory rebate on qualifying affordable / inclusionary residential units. */
  affordableHousing?: boolean;
  /** CoCT Small-Scale Rental Unit (SSRU) exemption for qualifying micro-rental / 2nd-3rd dwelling units (up to 8 units per erf). */
  ssruExemption?: boolean;
  /** Optional explicit count of qualifying SSRU units (defaults to net second/third dwellings or capped residential units when ssruExemption is enabled). */
  ssruQualifyingUnits?: number;
}

export interface DevelopmentChargeInput {
  financialYear?: DevelopmentChargeFinancialYear;
  suburb?: string;
  erfNumber?: string;
  zoningCode?: string;
  erfAreaM2?: number;
  baseline?: DevelopmentChargeLandUseMix;
  proposed: DevelopmentChargeLandUseMix;
  exemptions?: DevelopmentChargeExemptionsInput;
}

export interface DevelopmentChargeServiceRateMap {
  roads: number;
  stormwater: number;
  water: number;
  sewerage: number;
  solid_waste: number;
  public_transport_community: number;
}

export interface DevelopmentChargeTariffSchedule {
  financialYear: DevelopmentChargeFinancialYear;
  version: string;
  effectiveDate: string;
  isProjected: boolean;
  escalationRatePct: number;
  escalationIndexNote: string;
  policyReference: string;
  /** ZAR per dwelling unit (excl. VAT) by residential category. */
  residentialUnitRatesZar: Record<ResidentialLandUseCategory, DevelopmentChargeServiceRateMap>;
  /** ZAR per 100 m² GLA (excl. VAT) by non-residential category. */
  nonResidentialPer100M2RatesZar: Record<NonResidentialLandUseCategory, DevelopmentChargeServiceRateMap>;
}

export interface DevelopmentChargeServiceLineItem {
  serviceKey: DevelopmentChargeServiceKey;
  serviceLabel: string;
  unitBasis: string;
  proposedChargeZar: number;
  baselineCreditZar: number;
  netBeforeExemptionsZar: number;
  shareOfGrossPct: number;
}

export interface DevelopmentChargeExemptionLine {
  code: 'SUBSIDIZED_HOUSING' | 'AFFORDABLE_HOUSING_REBATE' | 'SSRU_EXEMPTION';
  label: string;
  policyReference: string;
  deductionZar: number;
}

export interface DevelopmentChargeDeltaSummary {
  baselineResidentialUnits: number;
  proposedResidentialUnits: number;
  netAdditionalResidentialUnits: number;
  baselineNonResidentialGlaM2: number;
  proposedNonResidentialGlaM2: number;
  netAdditionalNonResidentialGlaM2: number;
  zeroDeltaFloored: boolean;
}

export interface DevelopmentChargeEscalationComparison {
  baseFinancialYear: DevelopmentChargeFinancialYear;
  targetFinancialYear: DevelopmentChargeFinancialYear;
  targetEffectiveDate: string;
  targetVersion: string;
  targetIsProjected: boolean;
  escalationRatePct: number;
  baseNetPayableZar: number;
  targetNetPayableZar: number;
  increaseZar: number;
  increasePct: number;
}

export interface DevelopmentChargeResult {
  tariffVersion: string;
  financialYear: DevelopmentChargeFinancialYear;
  effectiveDate: string;
  isProjectedSchedule: boolean;
  policyReference: string;
  suburb: string;
  erfNumber?: string;
  zoningCode?: string;
  deltaSummary: DevelopmentChargeDeltaSummary;
  services: DevelopmentChargeServiceLineItem[];
  /** Compatibility alias of `services` (6 statutory CoCT engineering services). */
  items: DevelopmentChargeServiceLineItem[];
  grossChargeZar: number;
  exemptions: DevelopmentChargeExemptionLine[];
  totalExemptionDeductionZar: number;
  netPayableZar: number;
  vatTreatmentNote: string;
  statutoryDisclaimer: string;
  calculatedAt: string;
}

export const DEFAULT_DC_FINANCIAL_YEAR: DevelopmentChargeFinancialYear = '2025/26';

export const AVAILABLE_DC_FINANCIAL_YEARS: readonly DevelopmentChargeFinancialYear[] = [
  '2024/25',
  '2025/26',
  '2026/27',
] as const;

export const COCT_DC_POLICY_REFERENCE =
  'City of Cape Town Development Charges Policy for Engineering Services (MPBL Item 139)';

export const COCT_DC_STATUTORY_DISCLAIMER =
  'Advisory estimate only based on the published City of Cape Town Development Charges Policy for Engineering Services under the Municipal Planning By-Law (MPBL Item 139). Final payable Development Charges liability is formally determined and invoiced by the City of Cape Town upon land-use or building plan approval, subject to annual 1 July CPAP escalation and site-specific engineering assessments.';

export const COCT_DC_SERVICE_METADATA: Record<
  DevelopmentChargeServiceKey,
  { label: string; shortLabel: string; unitBasis: string; sectorCode: string }
> = {
  roads: {
    label: 'Roads & Transport Network',
    shortLabel: 'Roads',
    unitBasis: 'Trips / day (AADT)',
    sectorCode: 'ROADS_TRANSPORT_INFRASTRUCTURE',
  },
  stormwater: {
    label: 'Stormwater Management',
    shortLabel: 'Stormwater',
    unitBasis: 'Impervious runoff (C-factor)',
    sectorCode: 'STORMWATER_MANAGEMENT',
  },
  water: {
    label: 'Bulk Potable Water',
    shortLabel: 'Water',
    unitBasis: 'kL / day (AADD)',
    sectorCode: 'BULK_POTABLE_WATER',
  },
  sewerage: {
    label: 'Sewerage Conveyance & Treatment',
    shortLabel: 'Sewerage',
    unitBasis: 'kL / day (ADWF)',
    sectorCode: 'SEWERAGE_CONVEYANCE_AND_TREATMENT',
  },
  solid_waste: {
    label: 'Solid Waste Management',
    shortLabel: 'Solid Waste',
    unitBasis: 'kg / day refuse load',
    sectorCode: 'SOLID_WASTE_MANAGEMENT',
  },
  public_transport_community: {
    label: 'Public Transport & Community Facilities',
    shortLabel: 'Public Transport / Community',
    unitBasis: 'Person-trips / civic load',
    sectorCode: 'PUBLIC_TRANSPORT_COMMUNITY_FACILITIES',
  },
};

export const COCT_DC_SERVICE_KEYS: readonly DevelopmentChargeServiceKey[] = [
  'roads',
  'stormwater',
  'water',
  'sewerage',
  'solid_waste',
  'public_transport_community',
] as const;

export const RESIDENTIAL_CATEGORY_LABELS: Record<ResidentialLandUseCategory, string> = {
  single_residential: 'Single Residential (SR1/SR2)',
  general_residential: 'General Residential / Townhouses (GR1-GR2)',
  flats: 'Flats / Apartments (GR3-GR6)',
  second_third_dwelling: 'Second / Third Dwelling (SSRU)',
};

export const NON_RESIDENTIAL_CATEGORY_LABELS: Record<NonResidentialLandUseCategory, string> = {
  retail: 'Retail / Commercial GLA',
  office: 'Business Office GLA',
  industrial: 'General / Light Industrial GLA',
  warehouse: 'Warehouse / Logistics GLA',
  community: 'Community / Institutional GLA',
};

/**
 * Base FY 2024/25 unit tariffs (ZAR, excl. VAT) aligned with published CoCT
 * Development Charges unit-cost calculator structure (effective 1 July 2024).
 */
const FY2024_25_RESIDENTIAL_RATES: Record<ResidentialLandUseCategory, DevelopmentChargeServiceRateMap> = {
  single_residential: {
    roads: 24800,
    stormwater: 8650,
    water: 6420,
    sewerage: 9850,
    solid_waste: 1680,
    public_transport_community: 5100,
  },
  general_residential: {
    roads: 18600,
    stormwater: 6480,
    water: 5140,
    sewerage: 7880,
    solid_waste: 1510,
    public_transport_community: 4250,
  },
  flats: {
    roads: 14900,
    stormwater: 4820,
    water: 4380,
    sewerage: 6720,
    solid_waste: 1340,
    public_transport_community: 3900,
  },
  second_third_dwelling: {
    roads: 9920,
    stormwater: 3250,
    water: 3210,
    sewerage: 4925,
    solid_waste: 1120,
    public_transport_community: 2550,
  },
};

const FY2024_25_NON_RESIDENTIAL_PER_100M2_RATES: Record<
  NonResidentialLandUseCategory,
  DevelopmentChargeServiceRateMap
> = {
  retail: {
    roads: 38400,
    stormwater: 7920,
    water: 4650,
    sewerage: 7120,
    solid_waste: 2840,
    public_transport_community: 7450,
  },
  office: {
    roads: 26700,
    stormwater: 6850,
    water: 3480,
    sewerage: 5340,
    solid_waste: 1720,
    public_transport_community: 5620,
  },
  industrial: {
    roads: 17900,
    stormwater: 7420,
    water: 5260,
    sewerage: 8040,
    solid_waste: 2150,
    public_transport_community: 3180,
  },
  warehouse: {
    roads: 13400,
    stormwater: 7150,
    water: 2450,
    sewerage: 3760,
    solid_waste: 1420,
    public_transport_community: 2140,
  },
  community: {
    roads: 15200,
    stormwater: 5400,
    water: 3120,
    sewerage: 4780,
    solid_waste: 1480,
    public_transport_community: 2950,
  },
};

function scaleServiceRateMap(
  base: DevelopmentChargeServiceRateMap,
  factor: number,
): DevelopmentChargeServiceRateMap {
  return {
    roads: Math.round(base.roads * factor),
    stormwater: Math.round(base.stormwater * factor),
    water: Math.round(base.water * factor),
    sewerage: Math.round(base.sewerage * factor),
    solid_waste: Math.round(base.solid_waste * factor),
    public_transport_community: Math.round(base.public_transport_community * factor),
  };
}

function scaleRateTable<K extends string>(
  table: Record<K, DevelopmentChargeServiceRateMap>,
  factor: number,
): Record<K, DevelopmentChargeServiceRateMap> {
  const result = {} as Record<K, DevelopmentChargeServiceRateMap>;
  for (const key of Object.keys(table) as K[]) {
    result[key] = scaleServiceRateMap(table[key], factor);
  }
  return result;
}

const FY2025_26_ESCALATION = 1.064; // +6.4% 1 July 2025 CPAP escalation
const FY2026_27_ESCALATION = 1.065; // +6.5% projected 1 July 2026 CPAP escalation

const FY2025_26_RESIDENTIAL_RATES = scaleRateTable(FY2024_25_RESIDENTIAL_RATES, FY2025_26_ESCALATION);
const FY2025_26_NON_RESIDENTIAL_RATES = scaleRateTable(
  FY2024_25_NON_RESIDENTIAL_PER_100M2_RATES,
  FY2025_26_ESCALATION,
);

const FY2026_27_RESIDENTIAL_RATES = scaleRateTable(FY2025_26_RESIDENTIAL_RATES, FY2026_27_ESCALATION);
const FY2026_27_NON_RESIDENTIAL_RATES = scaleRateTable(
  FY2025_26_NON_RESIDENTIAL_RATES,
  FY2026_27_ESCALATION,
);

export const COCT_DC_TARIFF_SCHEDULES: Record<
  DevelopmentChargeFinancialYear,
  DevelopmentChargeTariffSchedule
> = {
  '2024/25': {
    financialYear: '2024/25',
    version: 'COCT-DC-2024.07',
    effectiveDate: '2024-07-01',
    isProjected: false,
    escalationRatePct: 0,
    escalationIndexNote: 'Base published 1 July 2024 CoCT Development Charges schedule',
    policyReference: COCT_DC_POLICY_REFERENCE,
    residentialUnitRatesZar: FY2024_25_RESIDENTIAL_RATES,
    nonResidentialPer100M2RatesZar: FY2024_25_NON_RESIDENTIAL_PER_100M2_RATES,
  },
  '2025/26': {
    financialYear: '2025/26',
    version: 'COCT-DC-2025.07',
    effectiveDate: '2025-07-01',
    isProjected: false,
    escalationRatePct: 6.4,
    escalationIndexNote: '1 July 2025 annual Civil Engineering Price Adjustment (CPAP) escalation (+6.4%)',
    policyReference: COCT_DC_POLICY_REFERENCE,
    residentialUnitRatesZar: FY2025_26_RESIDENTIAL_RATES,
    nonResidentialPer100M2RatesZar: FY2025_26_NON_RESIDENTIAL_RATES,
  },
  '2026/27': {
    financialYear: '2026/27',
    version: 'COCT-DC-2026.07-PROJ',
    effectiveDate: '2026-07-01',
    isProjected: true,
    escalationRatePct: 6.5,
    escalationIndexNote: 'Projected 1 July 2026 annual CPAP escalation (+6.5% over FY 2025/26)',
    policyReference: COCT_DC_POLICY_REFERENCE,
    residentialUnitRatesZar: FY2026_27_RESIDENTIAL_RATES,
    nonResidentialPer100M2RatesZar: FY2026_27_NON_RESIDENTIAL_RATES,
  },
};

function sanitizeNonNegativeNumber(val: unknown): number {
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return n;
}

function emptyServiceTotals(): DevelopmentChargeServiceRateMap {
  return {
    roads: 0,
    stormwater: 0,
    water: 0,
    sewerage: 0,
    solid_waste: 0,
    public_transport_community: 0,
  };
}

function computeMixCharges(
  mix: DevelopmentChargeLandUseMix | undefined,
  schedule: DevelopmentChargeTariffSchedule,
): {
  totalByService: DevelopmentChargeServiceRateMap;
  residentialByService: DevelopmentChargeServiceRateMap;
  secondThirdDwellingTotalZar: number;
  totalResidentialUnits: number;
  secondThirdDwellingUnits: number;
  totalNonResidentialGlaM2: number;
} {
  const totalByService = emptyServiceTotals();
  const residentialByService = emptyServiceTotals();
  let secondThirdDwellingTotalZar = 0;
  let totalResidentialUnits = 0;
  let secondThirdDwellingUnits = 0;
  let totalNonResidentialGlaM2 = 0;

  if (!mix) {
    return {
      totalByService,
      residentialByService,
      secondThirdDwellingTotalZar,
      totalResidentialUnits,
      secondThirdDwellingUnits,
      totalNonResidentialGlaM2,
    };
  }

  if (mix.residential) {
    for (const cat of Object.keys(schedule.residentialUnitRatesZar) as ResidentialLandUseCategory[]) {
      const units = sanitizeNonNegativeNumber(mix.residential[cat]);
      if (units <= 0) continue;
      totalResidentialUnits += units;
      if (cat === 'second_third_dwelling') {
        secondThirdDwellingUnits += units;
      }
      const rates = schedule.residentialUnitRatesZar[cat];
      for (const svc of COCT_DC_SERVICE_KEYS) {
        const amount = units * rates[svc];
        totalByService[svc] += amount;
        residentialByService[svc] += amount;
        if (cat === 'second_third_dwelling') {
          secondThirdDwellingTotalZar += amount;
        }
      }
    }
  }

  if (mix.nonResidentialGlaM2) {
    for (const cat of Object.keys(
      schedule.nonResidentialPer100M2RatesZar,
    ) as NonResidentialLandUseCategory[]) {
      const gla = sanitizeNonNegativeNumber(mix.nonResidentialGlaM2[cat]);
      if (gla <= 0) continue;
      totalNonResidentialGlaM2 += gla;
      const factor = gla / 100;
      const rates = schedule.nonResidentialPer100M2RatesZar[cat];
      for (const svc of COCT_DC_SERVICE_KEYS) {
        totalByService[svc] += factor * rates[svc];
      }
    }
  }

  return {
    totalByService,
    residentialByService,
    secondThirdDwellingTotalZar,
    totalResidentialUnits,
    secondThirdDwellingUnits,
    totalNonResidentialGlaM2,
  };
}

function roundZar(value: number): number {
  return Math.round(value * 100) / 100;
}

export function isValidDcFinancialYear(value: unknown): value is DevelopmentChargeFinancialYear {
  return (
    typeof value === 'string' &&
    (AVAILABLE_DC_FINANCIAL_YEARS as readonly string[]).includes(value)
  );
}

export function getNextDcFinancialYear(
  fy: DevelopmentChargeFinancialYear,
): DevelopmentChargeFinancialYear {
  if (fy === '2024/25') return '2025/26';
  if (fy === '2025/26') return '2026/27';
  return '2026/27';
}

export class CoctDevelopmentChargesService {
  /**
   * Returns the canonical versioned tariff schedule for the requested financial year.
   */
  public static getSchedule(
    financialYear: DevelopmentChargeFinancialYear = DEFAULT_DC_FINANCIAL_YEAR,
  ): DevelopmentChargeTariffSchedule {
    return COCT_DC_TARIFF_SCHEDULES[financialYear] ?? COCT_DC_TARIFF_SCHEDULES[DEFAULT_DC_FINANCIAL_YEAR];
  }

  /**
   * Lists all available 1 July financial year tariff schedules.
   */
  public static listSchedules(): DevelopmentChargeTariffSchedule[] {
    return AVAILABLE_DC_FINANCIAL_YEARS.map((fy) => COCT_DC_TARIFF_SCHEDULES[fy]);
  }

  /**
   * Computes statutory six-service City of Cape Town Development Charges from
   * baseline-vs-proposed land-use deltas and exemption rules.
   */
  public static calculate(
    input: DevelopmentChargeInput,
    nowIso = new Date().toISOString(),
  ): DevelopmentChargeResult {
    const financialYear: DevelopmentChargeFinancialYear = isValidDcFinancialYear(input.financialYear)
      ? input.financialYear
      : DEFAULT_DC_FINANCIAL_YEAR;
    const schedule = this.getSchedule(financialYear);

    const baselineTotals = computeMixCharges(input.baseline, schedule);
    const proposedTotals = computeMixCharges(input.proposed, schedule);

    let rawGrossTotal = 0;
    let rawNetResidentialTotal = 0;
    let anyNegativeDelta = false;

    const rawNetByService = emptyServiceTotals();

    for (const svc of COCT_DC_SERVICE_KEYS) {
      const diff = proposedTotals.totalByService[svc] - baselineTotals.totalByService[svc];
      if (diff <= 0 && (proposedTotals.totalByService[svc] > 0 || baselineTotals.totalByService[svc] > 0)) {
        anyNegativeDelta = true;
      }
      const net = Math.max(0, diff);
      rawNetByService[svc] = net;
      rawGrossTotal += net;

      const resNet = Math.max(
        0,
        proposedTotals.residentialByService[svc] - baselineTotals.residentialByService[svc],
      );
      rawNetResidentialTotal += resNet;
    }

    const grossChargeZar = roundZar(rawGrossTotal);

    const services: DevelopmentChargeServiceLineItem[] = COCT_DC_SERVICE_KEYS.map((svc) => {
      const meta = COCT_DC_SERVICE_METADATA[svc];
      const netBeforeExemptionsZar = roundZar(rawNetByService[svc]);
      const shareOfGrossPct =
        grossChargeZar > 0
          ? Number(((netBeforeExemptionsZar / grossChargeZar) * 100).toFixed(1))
          : 0;
      return {
        serviceKey: svc,
        serviceLabel: meta.label,
        unitBasis: meta.unitBasis,
        proposedChargeZar: roundZar(proposedTotals.totalByService[svc]),
        baselineCreditZar: roundZar(baselineTotals.totalByService[svc]),
        netBeforeExemptionsZar,
        shareOfGrossPct,
      };
    });

    // Apply statutory exemptions & rebates in deterministic order, capped at remaining residential / gross balance
    const exemptions: DevelopmentChargeExemptionLine[] = [];
    const ex = input.exemptions ?? {};
    let remainingResidentialEligibleZar = Math.min(grossChargeZar, roundZar(rawNetResidentialTotal));

    if (ex.subsidizedHousing && remainingResidentialEligibleZar > 0) {
      const deduction = roundZar(remainingResidentialEligibleZar);
      exemptions.push({
        code: 'SUBSIDIZED_HOUSING',
        label: 'State-Subsidized / BNG Housing Exemption (100% Residential)',
        policyReference: 'CoCT DC Policy Section 8.2 (Subsidized Housing Exemption)',
        deductionZar: deduction,
      });
      remainingResidentialEligibleZar = 0;
    }

    if (ex.ssruExemption && remainingResidentialEligibleZar > 0) {
      // Qualifying Small-Scale Rental Units (up to 8 micro-rental / 2nd-3rd dwelling units per erf)
      const netSecondThirdUnits = Math.max(
        0,
        proposedTotals.secondThirdDwellingUnits - baselineTotals.secondThirdDwellingUnits,
      );
      const netTotalResUnits = Math.max(
        0,
        proposedTotals.totalResidentialUnits - baselineTotals.totalResidentialUnits,
      );
      const requestedUnits =
        typeof ex.ssruQualifyingUnits === 'number' && ex.ssruQualifyingUnits > 0
          ? ex.ssruQualifyingUnits
          : netSecondThirdUnits > 0
          ? netSecondThirdUnits
          : Math.min(8, netTotalResUnits);
      const qualifyingUnits = Math.min(8, Math.max(0, requestedUnits));

      if (qualifyingUnits > 0) {
        const ssruUnitRateSum = COCT_DC_SERVICE_KEYS.reduce(
          (sum, svc) => sum + schedule.residentialUnitRatesZar.second_third_dwelling[svc],
          0,
        );
        const deduction = roundZar(
          Math.min(remainingResidentialEligibleZar, qualifyingUnits * ssruUnitRateSum),
        );
        if (deduction > 0) {
          exemptions.push({
            code: 'SSRU_EXEMPTION',
            label: `Small-Scale Rental Unit (SSRU) Exemption (${qualifyingUnits} qualifying ${qualifyingUnits === 1 ? 'unit' : 'units'})`,
            policyReference: 'CoCT DC Policy SSRU / Micro-Developer Exemption (up to 8 units/erf)',
            deductionZar: deduction,
          });
          remainingResidentialEligibleZar = roundZar(
            Math.max(0, remainingResidentialEligibleZar - deduction),
          );
        }
      }
    }

    if (ex.affordableHousing && remainingResidentialEligibleZar > 0) {
      const deduction = roundZar(remainingResidentialEligibleZar * 0.5);
      if (deduction > 0) {
        exemptions.push({
          code: 'AFFORDABLE_HOUSING_REBATE',
          label: 'Affordable / Inclusionary Housing Rebate (50% Residential)',
          policyReference: 'CoCT DC Policy Section 8.3 (Affordable Housing Threshold Rebate)',
          deductionZar: deduction,
        });
      }
    }

    const totalExemptionDeductionZar = roundZar(
      Math.min(
        grossChargeZar,
        exemptions.reduce((sum, item) => sum + item.deductionZar, 0),
      ),
    );
    const netPayableZar = roundZar(Math.max(0, grossChargeZar - totalExemptionDeductionZar));

    const netAdditionalResidentialUnits = Math.max(
      0,
      proposedTotals.totalResidentialUnits - baselineTotals.totalResidentialUnits,
    );
    const netAdditionalNonResidentialGlaM2 = Math.max(
      0,
      Math.round((proposedTotals.totalNonResidentialGlaM2 - baselineTotals.totalNonResidentialGlaM2) * 100) /
        100,
    );

    const zeroDeltaFloored =
      grossChargeZar === 0 &&
      (anyNegativeDelta ||
        proposedTotals.totalResidentialUnits <= baselineTotals.totalResidentialUnits) &&
      proposedTotals.totalNonResidentialGlaM2 <= baselineTotals.totalNonResidentialGlaM2;

    return {
      tariffVersion: schedule.version,
      financialYear: schedule.financialYear,
      effectiveDate: schedule.effectiveDate,
      isProjectedSchedule: schedule.isProjected,
      policyReference: schedule.policyReference,
      suburb: input.suburb?.trim() || 'Cape Town Metro',
      ...(input.erfNumber ? { erfNumber: input.erfNumber.trim() } : {}),
      ...(input.zoningCode ? { zoningCode: input.zoningCode.trim().toUpperCase() } : {}),
      deltaSummary: {
        baselineResidentialUnits: baselineTotals.totalResidentialUnits,
        proposedResidentialUnits: proposedTotals.totalResidentialUnits,
        netAdditionalResidentialUnits,
        baselineNonResidentialGlaM2: baselineTotals.totalNonResidentialGlaM2,
        proposedNonResidentialGlaM2: proposedTotals.totalNonResidentialGlaM2,
        netAdditionalNonResidentialGlaM2,
        zeroDeltaFloored,
      },
      services,
      items: services,
      grossChargeZar,
      exemptions,
      totalExemptionDeductionZar,
      netPayableZar,
      vatTreatmentNote:
        'Figures exclude VAT where applicable; confirm municipal tax treatment on formal CoCT DC invoice.',
      statutoryDisclaimer: COCT_DC_STATUTORY_DISCLAIMER,
      calculatedAt: nowIso,
    };
  }

  /**
   * Compares the calculated net payable DC for the input financial year against
   * a target (typically next 1 July) financial year tariff schedule.
   */
  public static compareEscalation(
    input: DevelopmentChargeInput,
    targetFinancialYear?: DevelopmentChargeFinancialYear,
    nowIso = new Date().toISOString(),
  ): DevelopmentChargeEscalationComparison {
    const baseFy: DevelopmentChargeFinancialYear = isValidDcFinancialYear(input.financialYear)
      ? input.financialYear
      : DEFAULT_DC_FINANCIAL_YEAR;
    const targetFy = targetFinancialYear ?? getNextDcFinancialYear(baseFy);

    const baseResult = this.calculate({ ...input, financialYear: baseFy }, nowIso);
    const targetResult = this.calculate({ ...input, financialYear: targetFy }, nowIso);
    const targetSchedule = this.getSchedule(targetFy);

    const increaseZar = roundZar(Math.max(0, targetResult.netPayableZar - baseResult.netPayableZar));
    const increasePct =
      baseResult.netPayableZar > 0
        ? Number(((increaseZar / baseResult.netPayableZar) * 100).toFixed(2))
        : 0;

    return {
      baseFinancialYear: baseFy,
      targetFinancialYear: targetFy,
      targetEffectiveDate: targetSchedule.effectiveDate,
      targetVersion: targetSchedule.version,
      targetIsProjected: targetSchedule.isProjected,
      escalationRatePct: targetSchedule.escalationRatePct,
      baseNetPayableZar: baseResult.netPayableZar,
      targetNetPayableZar: targetResult.netPayableZar,
      increaseZar,
      increasePct,
    };
  }
}
