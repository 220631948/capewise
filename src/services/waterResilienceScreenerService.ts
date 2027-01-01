/**
 * ============================================================
 * FILE: src/services/waterResilienceScreenerService.ts
 * PURPOSE:
 *   Pure, Turf-free, MapLibre-free TypeScript orchestrator service for the
 *   public /water-resilience screener. Composes Cape Flats aquifer & water-table
 *   screening, drought resilience guidance, City of Cape Town Water By-law
 *   Section 14 plumbing CoC rules, DWS WARMS / National Water Act Section 21(a)
 *   checklists, and FY2024/25 stepped volumetric water & sanitation tariff math
 *   with gated FY2026/27 Annexure 6 fixed meter charges and optional borehole
 *   capex payback.
 *
 * RESPONSIBILITIES:
 *   - Compose evaluateCatchmentFloodAndWaterTableRisk (src/services/floodCatchmentRisk.ts)
 *   - Compose DROUGHT_WATER_STRESS_GUIDANCE (src/services/planning/droughtWaterStressGuidance.ts)
 *   - Compose evaluateTransferCocChecklist water CoC rules (src/services/permitwise/sellerComplianceScreener.ts)
 *   - Compose buildDwsWarmsChecklist (src/services/agriculturalComplianceService.ts)
 *   - Compute stepped FY2024/25 volumetric water and 70% volumetric sanitation bills
 *     strictly from COCT_TARIFF_CONFIG without duplicating tariff constants
 *   - Gate FY2026/27 fixed water and sanitation meter charges from
 *     COCT_ANNEXURE6_2026_27_METER_CHARGES strictly behind ANNEXURE6_FIXED_UTILITIES_VERIFIED
 *   - Estimate optional borehole capex payback strictly against verified volumetric
 *     totals (excluding provisional fixed meter charges)
 *
 * ARCHITECTURE ROLE:
 *   Pure domain orchestrator consumed by WaterResilienceScreenerPage.tsx and unit tests.
 *   Zero I/O, zero DOM APIs, zero @turf/* or MapLibre imports.
 *
 * KEY ELEMENTS:
 *   - WaterResilienceScreeningInput / WaterResilienceScreeningResult
 *   - SteppedWaterBillInput / SteppedWaterBillResult
 *   - BoreholePaybackEstimate
 *   - detectProvincialWesternCapeMunicipality()
 *   - computeCoctSteppedWaterBill()
 *   - screenWaterResilience()
 *
 * DEPENDENCIES:
 *   - @/config/complianceFlags (ANNEXURE6_FIXED_UTILITIES_VERIFIED)
 *   - @/components/property/coctUtilityTariffs (COCT_TARIFF_CONFIG, COCT_ANNEXURE6_2026_27_METER_CHARGES, CoctWaterMeterSizeMm)
 *   - @/services/floodCatchmentRisk (evaluateCatchmentFloodAndWaterTableRisk, FloodAndWaterTableRiskResult)
 *   - @/services/planning/droughtWaterStressGuidance (DROUGHT_WATER_STRESS_GUIDANCE)
 *   - @/services/permitwise/sellerComplianceScreener (evaluateTransferCocChecklist, SellerWaterSupplyType, TransferCocChecklistItem)
 *   - @/services/agriculturalComplianceService (buildDwsWarmsChecklist, DwsWarmsChecklist)
 *
 * DATA FLOW:
 *   Input:  Suburb/municipality, optional provincial toggle, monthly kiloliters,
 *           water supply type, meter size, optional borehole capex (ZAR)
 *   Output: Unified deterministic WaterResilienceScreeningResult
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Switched to Turf-free evaluateCatchmentFloodAndWaterTableRisk
 *     (src/services/floodCatchmentRisk.ts) so WaterResilienceScreenerPage does not
 *     transitively pull EnvironmentalHazardService / vendor-turf via riskService.ts.
 *   - 2026-12-31: Created standalone pure orchestrator for /water-resilience screener.
 *
 * AI AGENT NOTES:
 *   - Never duplicate tariff constants; always read from COCT_TARIFF_CONFIG and
 *     COCT_ANNEXURE6_2026_27_METER_CHARGES.
 *   - Never include provisional FY2026/27 fixed meter charges in verified numeric
 *     totals or borehole payback math while ANNEXURE6_FIXED_UTILITIES_VERIFIED is false.
 *   - Spell out statutory sections in plain English (no raw section symbols).
 *   - Never import @turf/*, SpatialComputationService, or maplibre-gl.
 * ============================================================
 */

import { ANNEXURE6_FIXED_UTILITIES_VERIFIED } from '@/config/complianceFlags';
import {
  COCT_ANNEXURE6_2026_27_METER_CHARGES,
  COCT_TARIFF_CONFIG,
  type Annexure6ChargeEntry,
  type CoctWaterMeterSizeMm,
} from '@/components/property/coctUtilityTariffs';
import {
  evaluateCatchmentFloodAndWaterTableRisk,
  type FloodAndWaterTableRiskResult,
} from '@/services/floodCatchmentRisk';
import { DROUGHT_WATER_STRESS_GUIDANCE } from '@/services/planning/droughtWaterStressGuidance';
import {
  evaluateTransferCocChecklist,
  type SellerWaterSupplyType,
  type TransferCocChecklistItem,
} from '@/services/permitwise/sellerComplianceScreener';
import {
  buildDwsWarmsChecklist,
  type DwsWarmsChecklist,
} from '@/services/agriculturalComplianceService';
import type { HazardRiskFactor } from '@/types/planning';

export type { CoctWaterMeterSizeMm, SellerWaterSupplyType };

export const SUPPORTED_WATER_METER_SIZES_MM: readonly CoctWaterMeterSizeMm[] = [
  15, 20, 25, 32, 40, 50, 80, 100, 150,
] as const;

export const DEFAULT_MONTHLY_KL = 18;
export const DEFAULT_WATER_METER_SIZE_MM: CoctWaterMeterSizeMm = 15;
export const DEFAULT_WATER_SUPPLY_TYPE: SellerWaterSupplyType = 'municipal';

export type WaterResilienceScope = 'coct' | 'provincial';

/**
 * Recognized Western Cape municipalities and towns outside the City of Cape Town
 * metropolitan catchment model. Used to automatically activate fail-closed
 * provincial groundwater and DWS WARMS screening when the user enters a rural or
 * outer-metro town.
 */
const WESTERN_CAPE_PROVINCIAL_MUNICIPALITY_REGEX =
  /\b(stellenbosch|paarl|franschhoek|wellington|drakenstein|hermanus|overstrand|stanford|gansbaai|kleinmond|pringle bay|betty'?s bay|george|knysna|plettenberg bay|mossel bay|oudtshoorn|worcester|breede valley|robertson|montagu|mcgregor|ceres|tulbagh|wolseley|malmesbury|swartland|darling|ribee?k|langebaan|saldanha|vredenburg|paternoster|st helena bay|velddrif|caledon|grabouw|elgin|villiersdorp|greyton|swellendam|bredasdorp|struisbaai|arniston|citrusdal|clanwilliam|vredendal|beaufort west|prince albert|calitzdorp|ladismith|barrydale)\b/i;

export function detectProvincialWesternCapeMunicipality(
  suburbOrMunicipality?: string | null
): boolean {
  const trimmed = (suburbOrMunicipality ?? '').trim();
  if (!trimmed) return false;
  return WESTERN_CAPE_PROVINCIAL_MUNICIPALITY_REGEX.test(trimmed);
}

export interface WaterTariffStepBreakdown {
  readonly id: 'step1' | 'step2' | 'step3' | 'step3_plus';
  readonly label: string;
  readonly klBilled: number;
  readonly rateZarPerKl: number;
  readonly costZar: number;
}

export interface SanitationTariffStepBreakdown {
  readonly id: 'step1' | 'step2';
  readonly label: string;
  readonly klBilled: number;
  readonly rateZarPerKl: number;
  readonly costZar: number;
}

export interface SteppedWaterBillInput {
  monthlyKl: number;
  meterSizeMm?: CoctWaterMeterSizeMm;
  boreholeCapexZar?: number | null;
  /** Optional test override; defaults to compile-time ANNEXURE6_FIXED_UTILITIES_VERIFIED. */
  annexure6FixedVerified?: boolean;
}

export interface BoreholePaybackEstimate {
  readonly capexZar: number;
  readonly estimatedMonthlyVolumetricSavingsZar: number;
  readonly estimatedAnnualVolumetricSavingsZar: number;
  readonly simplePaybackMonths: number;
  readonly simplePaybackYears: number;
  readonly excludesProvisionalFixedCharges: boolean;
  readonly assumptionNote: string;
}

export interface FixedMeterChargesSummary {
  readonly fiscalYear: '2026/2027';
  readonly meterSizeMm: CoctWaterMeterSizeMm;
  readonly verifiedByPrimaryPdf: boolean;
  readonly provisionalExcluded: boolean;
  readonly waterEntry: Annexure6ChargeEntry;
  readonly sanitationEntry: Annexure6ChargeEntry;
  readonly verifiedMonthlyFixedTotalZar: number | null;
  readonly provisionalReferenceTotalInclVatZar: number | null;
  readonly notice: string;
}

export interface SteppedWaterBillResult {
  readonly fiscalYear: string;
  readonly effectiveFrom: string;
  readonly effectiveTo: string;
  readonly tariffSource: string;
  readonly monthlyKl: number;
  readonly sanitationVolumetricRatio: number;
  readonly sanitationKl: number;
  readonly waterSteps: readonly WaterTariffStepBreakdown[];
  readonly sanitationSteps: readonly SanitationTariffStepBreakdown[];
  readonly exceedsStep3Threshold: boolean;
  readonly step3OverflowNote: string | null;
  readonly monthlyWaterZar: number;
  readonly monthlySanitationZar: number;
  readonly verifiedMonthlyVolumetricTotalZar: number;
  readonly verifiedAnnualVolumetricTotalZar: number;
  readonly fixedCharges: FixedMeterChargesSummary;
  readonly verifiedMonthlyCombinedTotalZar: number;
  readonly payback: BoreholePaybackEstimate | null;
}

export interface WaterResilienceScreeningInput {
  suburbOrAddress?: string | null;
  scope?: WaterResilienceScope;
  elevationM?: number | null;
  floodHazardArea?: boolean | null;
  monthlyKl: number;
  waterSource: SellerWaterSupplyType;
  meterSizeMm?: CoctWaterMeterSizeMm;
  boreholeCapexZar?: number | null;
  erfNumber?: string | null;
  /** Optional test override; defaults to compile-time ANNEXURE6_FIXED_UTILITIES_VERIFIED. */
  annexure6FixedVerified?: boolean;
}

export interface WaterResilienceScreeningResult {
  readonly jurisdictionMode: WaterResilienceScope;
  readonly isProvincialScreening: boolean;
  readonly locationLabel: string;
  readonly aquiferRisk: FloodAndWaterTableRiskResult;
  readonly droughtGuidance: Readonly<HazardRiskFactor>;
  readonly waterSource: SellerWaterSupplyType;
  readonly waterCoc: TransferCocChecklistItem;
  readonly dwsWarmsChecklist: DwsWarmsChecklist;
  readonly tariffEstimate: SteppedWaterBillResult;
  readonly disclaimers: readonly string[];
}

function roundZarCents(amount: number): number {
  return Math.round((amount + 1e-12) * 100) / 100;
}

/**
 * Computes indicative monthly City of Cape Town volumetric water and sanitation
 * charges using COCT_TARIFF_CONFIG (FY2024/25) and evaluates FY2026/27 Annexure 6
 * fixed meter charges gated strictly behind ANNEXURE6_FIXED_UTILITIES_VERIFIED.
 */
export function computeCoctSteppedWaterBill(
  input: SteppedWaterBillInput
): SteppedWaterBillResult {
  const { monthlyKl } = input;
  if (!Number.isFinite(monthlyKl) || monthlyKl < 0) {
    throw new RangeError('Monthly water consumption (kl) must be a non-negative finite number.');
  }

  const meterSizeMm: CoctWaterMeterSizeMm = input.meterSizeMm ?? DEFAULT_WATER_METER_SIZE_MM;
  const annexure6FixedVerified =
    input.annexure6FixedVerified ?? ANNEXURE6_FIXED_UTILITIES_VERIFIED;

  const { water, sanitation } = COCT_TARIFF_CONFIG;

  const step1Width = water.step1LimitKl;
  const step2Width = water.step2LimitKl - water.step1LimitKl;
  const step3Width = water.step3LimitKl - water.step2LimitKl;

  const step1Kl = Math.min(monthlyKl, step1Width);
  const step2Kl = Math.min(Math.max(monthlyKl - water.step1LimitKl, 0), step2Width);
  const step3Kl = Math.min(Math.max(monthlyKl - water.step2LimitKl, 0), step3Width);
  const overflowKl = Math.max(monthlyKl - water.step3LimitKl, 0);

  const waterSteps: WaterTariffStepBreakdown[] = [
    {
      id: 'step1',
      label: `Step 1 (0 to ${water.step1LimitKl} kl)`,
      klBilled: roundZarCents(step1Kl),
      rateZarPerKl: water.step1RateZarPerKl,
      costZar: roundZarCents(step1Kl * water.step1RateZarPerKl),
    },
    {
      id: 'step2',
      label: `Step 2 (${water.step1LimitKl} to ${water.step2LimitKl} kl)`,
      klBilled: roundZarCents(step2Kl),
      rateZarPerKl: water.step2RateZarPerKl,
      costZar: roundZarCents(step2Kl * water.step2RateZarPerKl),
    },
    {
      id: 'step3',
      label: `Step 3 (${water.step2LimitKl} to ${water.step3LimitKl} kl)`,
      klBilled: roundZarCents(step3Kl),
      rateZarPerKl: water.step3RateZarPerKl,
      costZar: roundZarCents(step3Kl * water.step3RateZarPerKl),
    },
  ];

  if (overflowKl > 0) {
    waterSteps.push({
      id: 'step3_plus',
      label: `Above ${water.step3LimitKl} kl (priced at Step 3 reference rate)`,
      klBilled: roundZarCents(overflowKl),
      rateZarPerKl: water.step3RateZarPerKl,
      costZar: roundZarCents(overflowKl * water.step3RateZarPerKl),
    });
  }

  const monthlyWaterZar = roundZarCents(
    waterSteps.reduce((acc, step) => acc + step.costZar, 0)
  );

  // Sanitation is billed at 70% of volumetric water consumption across Step 1 and Step 2
  const sanitationKl = roundZarCents(monthlyKl * sanitation.volumetricPercentage);
  const sanitationStep1LimitKl = roundZarCents(water.step1LimitKl * sanitation.volumetricPercentage);
  const sanStep1Kl = Math.min(sanitationKl, sanitationStep1LimitKl);
  const sanStep2Kl = Math.max(sanitationKl - sanitationStep1LimitKl, 0);

  const sanitationSteps: SanitationTariffStepBreakdown[] = [
    {
      id: 'step1',
      label: `Sanitation Step 1 (0 to ${sanitationStep1LimitKl} kl)`,
      klBilled: roundZarCents(sanStep1Kl),
      rateZarPerKl: sanitation.step1RateZarPerKl,
      costZar: roundZarCents(sanStep1Kl * sanitation.step1RateZarPerKl),
    },
    {
      id: 'step2',
      label: `Sanitation Step 2 (above ${sanitationStep1LimitKl} kl)`,
      klBilled: roundZarCents(sanStep2Kl),
      rateZarPerKl: sanitation.step2RateZarPerKl,
      costZar: roundZarCents(sanStep2Kl * sanitation.step2RateZarPerKl),
    },
  ];

  const monthlySanitationZar = roundZarCents(
    sanitationSteps.reduce((acc, step) => acc + step.costZar, 0)
  );

  const verifiedMonthlyVolumetricTotalZar = roundZarCents(
    monthlyWaterZar + monthlySanitationZar
  );
  const verifiedAnnualVolumetricTotalZar = roundZarCents(
    verifiedMonthlyVolumetricTotalZar * 12
  );

  const waterEntry = COCT_ANNEXURE6_2026_27_METER_CHARGES.water.domestic[meterSizeMm];
  const sanitationEntry = COCT_ANNEXURE6_2026_27_METER_CHARGES.sanitation.domestic[meterSizeMm];

  const hasBothMeterEntries =
    waterEntry.inclVat !== null && sanitationEntry.inclVat !== null;
  const rawCombinedFixedInclVat = hasBothMeterEntries
    ? roundZarCents(waterEntry.inclVat! + sanitationEntry.inclVat!)
    : null;

  const fixedChargesVerified = annexure6FixedVerified && rawCombinedFixedInclVat !== null;
  const verifiedMonthlyFixedTotalZar = fixedChargesVerified ? rawCombinedFixedInclVat : null;

  const fixedChargesNotice = fixedChargesVerified
    ? `Verified City of Cape Town FY${COCT_ANNEXURE6_2026_27_METER_CHARGES.fiscalYear} fixed water and sanitation meter charges (${meterSizeMm} mm domestic) are included in the combined monthly total.`
    : `Provisional — excluded from verified totals and payback math: City of Cape Town FY${COCT_ANNEXURE6_2026_27_METER_CHARGES.fiscalYear} fixed water and sanitation meter availability charges (${meterSizeMm} mm domestic) are pending primary Annexure 6 tariff PDF verification.`;

  const fixedCharges: FixedMeterChargesSummary = {
    fiscalYear: COCT_ANNEXURE6_2026_27_METER_CHARGES.fiscalYear,
    meterSizeMm,
    verifiedByPrimaryPdf: annexure6FixedVerified,
    provisionalExcluded: !fixedChargesVerified,
    waterEntry,
    sanitationEntry,
    verifiedMonthlyFixedTotalZar,
    provisionalReferenceTotalInclVatZar: rawCombinedFixedInclVat,
    notice: fixedChargesNotice,
  };

  const verifiedMonthlyCombinedTotalZar =
    verifiedMonthlyFixedTotalZar !== null
      ? roundZarCents(verifiedMonthlyVolumetricTotalZar + verifiedMonthlyFixedTotalZar)
      : verifiedMonthlyVolumetricTotalZar;

  let payback: BoreholePaybackEstimate | null = null;
  const capex = input.boreholeCapexZar;
  if (
    typeof capex === 'number' &&
    Number.isFinite(capex) &&
    capex > 0 &&
    verifiedMonthlyVolumetricTotalZar > 0
  ) {
    const simplePaybackMonths = Math.round((capex / verifiedMonthlyVolumetricTotalZar) * 10) / 10;
    const simplePaybackYears = Math.round((simplePaybackMonths / 12) * 10) / 10;
    payback = {
      capexZar: roundZarCents(capex),
      estimatedMonthlyVolumetricSavingsZar: verifiedMonthlyVolumetricTotalZar,
      estimatedAnnualVolumetricSavingsZar: verifiedAnnualVolumetricTotalZar,
      simplePaybackMonths,
      simplePaybackYears,
      excludesProvisionalFixedCharges: !fixedChargesVerified,
      assumptionNote:
        'Indicative gross payback compares installation capex against FY2024/25 volumetric water and sanitation charges only. It excludes provisional FY2026/27 fixed meter availability charges (which remain payable while a municipal connection stays active), pumping electricity, filtration maintenance, and seasonal yield limits.',
    };
  }

  return {
    fiscalYear: COCT_TARIFF_CONFIG.fiscalYear,
    effectiveFrom: COCT_TARIFF_CONFIG.effectiveFrom,
    effectiveTo: COCT_TARIFF_CONFIG.effectiveTo,
    tariffSource: COCT_TARIFF_CONFIG.source,
    monthlyKl: roundZarCents(monthlyKl),
    sanitationVolumetricRatio: sanitation.volumetricPercentage,
    sanitationKl,
    waterSteps,
    sanitationSteps,
    exceedsStep3Threshold: overflowKl > 0,
    step3OverflowNote:
      overflowKl > 0
        ? `Usage above ${water.step3LimitKl} kl/month is priced at the FY${COCT_TARIFF_CONFIG.fiscalYear} Step 3 reference rate; check the City of Cape Town tariff book for Step 4 high-consumption domestic surcharges.`
        : null,
    monthlyWaterZar,
    monthlySanitationZar,
    verifiedMonthlyVolumetricTotalZar,
    verifiedAnnualVolumetricTotalZar,
    fixedCharges,
    verifiedMonthlyCombinedTotalZar,
    payback,
  };
}

/**
 * Runs a complete, deterministic 0ms water resilience, aquifer context,
 * borehole compliance, and stepped tariff screen.
 */
export function screenWaterResilience(
  input: WaterResilienceScreeningInput
): WaterResilienceScreeningResult {
  const trimmedLocation = (input.suburbOrAddress ?? '').trim();
  const autoProvincial = detectProvincialWesternCapeMunicipality(trimmedLocation);
  const isProvincial =
    input.scope === 'provincial' || (input.scope === undefined && autoProvincial);
  const jurisdictionMode: WaterResilienceScope = isProvincial ? 'provincial' : 'coct';

  const aquiferRisk = evaluateCatchmentFloodAndWaterTableRisk(
    trimmedLocation || 'Cape Town Metro',
    input.elevationM ?? null,
    input.floodHazardArea ?? null,
    isProvincial
      ? {
          isProvincialFarm: true,
          municipality: trimmedLocation || 'Western Cape Provincial',
        }
      : {
          isProvincialFarm: false,
          municipality: 'City of Cape Town',
        }
  );

  const cocChecklist = evaluateTransferCocChecklist({
    hasGas: false,
    hasElectricFence: false,
    waterSource: input.waterSource,
    includeBeetleClause: false,
  });

  const waterCoc = cocChecklist.items.find((item) => item.id === 'water') ?? cocChecklist.items[0];

  const dwsWarmsChecklist = buildDwsWarmsChecklist({
    municipality: isProvincial ? trimmedLocation || 'Western Cape Provincial' : 'City of Cape Town',
  });

  const tariffEstimate = computeCoctSteppedWaterBill({
    monthlyKl: input.monthlyKl,
    meterSizeMm: input.meterSizeMm,
    boreholeCapexZar: input.boreholeCapexZar,
    annexure6FixedVerified: input.annexure6FixedVerified,
  });

  const disclaimers: string[] = [
    'Advisory screening only: aquifer basin and seasonal water-table tiers are regional screening estimates and do not replace a site-specific hydrogeological survey, borehole yield test, or water quality lab analysis.',
    'City of Cape Town Water By-law Section 14 plumbing compliance certificates must be issued by a City-accredited plumber confirming zero cross-connection between borehole and municipal reticulation.',
    'Borehole abstraction beyond domestic Schedule 1 limits requires verification against Department of Water and Sanitation (DWS) WARMS registration and National Water Act Section 21(a) authorisations.',
  ];

  if (isProvincial) {
    disclaimers.push(
      'Provincial screening mode active: City of Cape Town volumetric tariffs are shown for benchmark comparison only. Confirm local municipal tariffs, Catchment Management Agency (CMA) rules, and DWS WARMS standing directly.'
    );
  }

  return {
    jurisdictionMode,
    isProvincialScreening: aquiferRisk.isProvincialScreening,
    locationLabel: trimmedLocation || (isProvincial ? 'Western Cape Provincial' : 'Cape Town Metro'),
    aquiferRisk,
    droughtGuidance: DROUGHT_WATER_STRESS_GUIDANCE,
    waterSource: input.waterSource,
    waterCoc,
    dwsWarmsChecklist,
    tariffEstimate,
    disclaimers,
  };
}
