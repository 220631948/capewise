/**
 * ============================================================
 * FILE: src/services/planning/InfrastructureDemandService.ts
 * PURPOSE:
 *   Predictive infrastructure demand digital twin scenario engine
 *   for the City of Cape Town. Simulates multi-sectoral municipal
 *   utility demand shifts (potable water, sanitation effluent, peak
 *   power grid MVA, solid waste, classrooms, and primary clinics)
 *   alongside canonical six-service City of Cape Town Development
 *   Charges (DCs) under MPBL Item 139.
 *
 * RESPONSIBILITIES:
 *   - Execute transparent municipal engineering demand models for residential
 *     and non-residential GLA development proposals
 *   - Resolve suburb-specific baselines dynamically or emit explicit Cape Town
 *     Metro fallback provenance with zero hardcoded suburb assumptions
 *   - Compute six-service CoCT Development Charges via CoctDevelopmentChargesService
 *   - Flag capacity bottlenecks in bulk sewer, electrical substations, water
 *     reticulation, roads, or social amenities scoped to the requested suburb
 *
 * ARCHITECTURE ROLE:
 *   Canonical infrastructure demand and DC simulation service shared by
 *   /api/planning/simulate-infrastructure, /api/planning/workspace, and
 *   Studio 3 in /app/planning.
 *
 * KEY ELEMENTS:
 *   - DEFAULT_UTILITY_COEFFICIENTS (CoCT CSIR / Guidelines for Human Settlement)
 *   - NON_RESIDENTIAL_UTILITY_COEFFICIENTS (per 100 m² GLA)
 *   - InfrastructureDemandService.simulateDemand(input, tenantId, nowIso?)
 *
 * DEPENDENCIES:
 *   - @/types/planning (InfrastructureScenarioInput, InfrastructureScenarioResult, UtilityDemandCoefficients)
 *   - ./CoctDevelopmentChargesService (CoctDevelopmentChargesService, DEFAULT_DC_FINANCIAL_YEAR)
 *
 * DATA FLOW:
 *   Input:
 *     InfrastructureScenarioInput (residential units, non-residential GLA,
 *     target suburb, optional suburbBaseline, financialYear, exemptions)
 *   Output:
 *     InfrastructureScenarioResult with suburb-scoped baseline, projected physical
 *     demand, bottlenecks, and six-service CoCT Development Charges breakdown
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Removed all hardcoded suburb baselines and
 *     bottleneck strings; added non-residential GLA physical demand coefficients
 *     and wired canonical six-service CoctDevelopmentChargesService output.
 *   - Created 2026-09-03 for CapeWise Urban Planning Intelligence.
 *
 * AI AGENT NOTES:
 *   - Never hardcode suburb-specific baselines or street/substation names; always
 *     scope diagnostics to input.targetSuburbOrDistrict or Cape Town Metro fallback.
 * ============================================================
 */

import type {
  InfrastructureScenarioInput,
  InfrastructureScenarioResult,
  UtilityDemandCoefficients,
} from '@/types/planning';
import {
  CoctDevelopmentChargesService,
  DEFAULT_DC_FINANCIAL_YEAR,
  type DevelopmentChargeInput,
} from './CoctDevelopmentChargesService';
import { DevelopmentChargesService } from './DevelopmentChargesService';

export const CAPE_TOWN_METRO_BASELINE_LABEL = 'City of Cape Town (Metro)';

export const DEFAULT_UTILITY_COEFFICIENTS: UtilityDemandCoefficients = {
  potableWaterLpdPerCapita: 160,       // Litres per person per day (CoCT Level 1 water target)
  sanitationFlowLpdPerCapita: 125,     // Litres sewage per person per day (approx 78% of potable)
  electricityPeakKvaPerUnit: 3.5,      // After Diversity Maximum Demand (ADMD) kVA per residential dwelling
  solidWasteKgPerWeekPerHousehold: 18, // kg domestic refuse per household weekly
  schoolSeatsPer100Households: 42,     // 42 school-age children per 100 residential units
  clinicVisitsPerCapitaAnnual: 2.8,    // 2.8 primary healthcare visits per capita per year
};

/**
 * CSIR / CoCT engineering demand factors per 100 m² non-residential GLA.
 */
export const NON_RESIDENTIAL_UTILITY_COEFFICIENTS = {
  waterKlDayPer100M2: 0.45,
  sanitationKlDayPer100M2: 0.36,
  powerKvaPer100M2: 4.2,
  solidWasteKgWeekPer100M2: 24,
} as const;

const METRO_FALLBACK_EXISTING_UNITS = 2500;
const METRO_FALLBACK_PERSONS_PER_UNIT = 3.2;

function toNonNegativeNumber(value: unknown, fallback = 0): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return n;
}

export class InfrastructureDemandService {
  /**
   * Runs a suburb-aware infrastructure demand and six-service CoCT Development
   * Charges simulation for a target suburb or project scope.
   */
  public static simulateDemand(
    input: InfrastructureScenarioInput,
    tenantId = 'capewise-default',
    nowIso = new Date().toISOString(),
  ): InfrastructureScenarioResult {
    const coeff: UtilityDemandCoefficients = {
      ...DEFAULT_UTILITY_COEFFICIENTS,
      ...(input.coefficients || {}),
    };

    const resolvedSuburb = input.targetSuburbOrDistrict?.trim() || CAPE_TOWN_METRO_BASELINE_LABEL;
    const newUnits = Math.max(0, Math.round(toNonNegativeNumber(input.projectedNewUnits, 0)));
    const baselineUnits = Math.max(0, Math.round(toNonNegativeNumber(input.baselineUnits, 0)));
    const netUnits = Math.max(0, newUnits - baselineUnits);
    const newPop =
      input.projectedNewPopulation !== undefined && Number(input.projectedNewPopulation) >= 0
        ? Math.round(Number(input.projectedNewPopulation))
        : Math.round(netUnits * 3.4);

    // Aggregate non-residential GLA (m²) across specific categories or legacy commercialFloorAreaM2
    const retailGlaM2 = toNonNegativeNumber(input.retailGlaM2, 0);
    const officeGlaM2 = toNonNegativeNumber(input.officeGlaM2, 0);
    const industrialGlaM2 = toNonNegativeNumber(input.industrialGlaM2, 0);
    const warehouseGlaM2 = toNonNegativeNumber(input.warehouseGlaM2, 0);
    const communityGlaM2 = toNonNegativeNumber(input.communityGlaM2, 0);

    const categorizedGla = retailGlaM2 + officeGlaM2 + industrialGlaM2 + warehouseGlaM2 + communityGlaM2;
    const legacyCommercialGla = categorizedGla === 0 ? toNonNegativeNumber(input.commercialFloorAreaM2, 0) : 0;
    const totalNonResGlaM2 = categorizedGla + legacyCommercialGla;
    // Physical utility demand adds categorized GLA; legacy commercialFloorAreaM2 is reflected in DC calculations
    const nonResPer100 = categorizedGla / 100;

    // 1. Water Demand Calculation (Kilolitres / day)
    const waterDailyKl = Number(
      ((newPop * coeff.potableWaterLpdPerCapita) / 1000 + nonResPer100 * NON_RESIDENTIAL_UTILITY_COEFFICIENTS.waterKlDayPer100M2).toFixed(1),
    );

    // 2. Sanitation Effluent (Kilolitres / day)
    const sanitationDailyKl = Number(
      ((newPop * coeff.sanitationFlowLpdPerCapita) / 1000 + nonResPer100 * NON_RESIDENTIAL_UTILITY_COEFFICIENTS.sanitationKlDayPer100M2).toFixed(1),
    );

    // 3. Peak Electricity Grid Load (MVA)
    const totalKva =
      netUnits * coeff.electricityPeakKvaPerUnit +
      nonResPer100 * NON_RESIDENTIAL_UTILITY_COEFFICIENTS.powerKvaPer100M2;
    const peakPowerMva = Number((totalKva / 1000).toFixed(2));

    // 4. Solid Waste (Tonnes / week)
    const weeklyWasteKg =
      netUnits * coeff.solidWasteKgPerWeekPerHousehold +
      nonResPer100 * NON_RESIDENTIAL_UTILITY_COEFFICIENTS.solidWasteKgWeekPer100M2;
    const weeklyWasteTonnes = Number((weeklyWasteKg / 1000).toFixed(2));

    // 5. Social Amenities (Classrooms and Clinic Hours)
    const requiredSchoolClassrooms =
      netUnits > 0
        ? Math.ceil((netUnits * (coeff.schoolSeatsPer100Households / 100)) / 35)
        : 0;
    const weeklyClinicHours =
      newPop > 0
        ? Math.ceil(((newPop * coeff.clinicVisitsPerCapitaAnnual) / 52) * 0.35)
        : 0;

    // Dynamic suburb baseline or fail-closed Cape Town Metro fallback
    const hasSuburbBaseline =
      input.suburbBaseline !== undefined &&
      typeof input.suburbBaseline.existingUnits === 'number' &&
      input.suburbBaseline.existingUnits > 0;
    const hasSuburbCount =
      typeof input.suburbPropertyCount === 'number' &&
      Number.isFinite(input.suburbPropertyCount) &&
      input.suburbPropertyCount > 0;

    const existingUnits = Math.max(
      100,
      Math.round(
        hasSuburbBaseline
          ? input.suburbBaseline!.existingUnits!
          : hasSuburbCount
            ? input.suburbPropertyCount!
            : METRO_FALLBACK_EXISTING_UNITS,
      ),
    );
    const existingPopulation = Math.max(
      100,
      Math.round(
        input.suburbBaseline?.existingPopulation && input.suburbBaseline.existingPopulation > 0
          ? input.suburbBaseline.existingPopulation
          : existingUnits * METRO_FALLBACK_PERSONS_PER_UNIT,
      ),
    );
    const existingWaterKlDay = Number(
      ((existingPopulation * coeff.potableWaterLpdPerCapita) / 1000).toFixed(1),
    );
    const existingPowerMva = Number(
      ((existingUnits * coeff.electricityPeakKvaPerUnit) / 1000).toFixed(2),
    );
    const baselineProvenance =
      input.suburbBaseline?.provenance ||
      (hasSuburbBaseline || hasSuburbCount
        ? `Scaled to ${existingUnits.toLocaleString()} registered properties in ${resolvedSuburb}.`
        : 'Cape Town Metro fallback baseline (suburb valuation roll count unavailable).');
    const baselineSource =
      hasSuburbBaseline || hasSuburbCount
        ? `${resolvedSuburb} property count baseline (${existingUnits.toLocaleString()} properties)`
        : `${CAPE_TOWN_METRO_BASELINE_LABEL} average baseline`;
    const baseline = {
      existingPopulation,
      existingUnits,
      existingWaterKlDay,
      existingPowerMva,
      provenance: baselineProvenance,
    };

    const waterDeltaPct = Number(((waterDailyKl / Math.max(1, existingWaterKlDay)) * 100).toFixed(1));
    const sanitationDeltaPct = Number(
      ((sanitationDailyKl / Math.max(1, existingWaterKlDay * 0.8)) * 100).toFixed(1),
    );

    const bottlenecks: InfrastructureScenarioResult['projected']['bottlenecksIdentified'] = [];

    if (waterDeltaPct > 8.0) {
      bottlenecks.push({
        network: 'water_reticulation',
        severity: waterDeltaPct > 15.0 ? 'critical' : 'moderate',
        description: `Projected +${waterDailyKl} kL/day increases potable water demand by +${waterDeltaPct}% above the ${resolvedSuburb} baseline.`,
        suggestedCapitalProject: `CoCT Water & Sanitation Directorate: Assess local reticulation feeder main capacity for ${resolvedSuburb}.`,
      });
    }

    if (sanitationDeltaPct > 10.0) {
      bottlenecks.push({
        network: 'bulk_sewer',
        severity: sanitationDeltaPct > 18.0 ? 'critical' : 'moderate',
        description: `Projected +${sanitationDailyKl} kL/day effluent adds +${sanitationDeltaPct}% dry-weather flow to the ${resolvedSuburb} sewer catchment.`,
        suggestedCapitalProject: `CoCT Water & Sanitation Directorate: Verify outfall sewer and WWTW spare capacity serving ${resolvedSuburb}.`,
      });
    }

    if (peakPowerMva > 1.5) {
      bottlenecks.push({
        network: 'electrical_substation',
        severity: 'critical',
        description: `Peak demand addition of +${peakPowerMva} MVA requires bulk feeder review for the ${resolvedSuburb} distribution network.`,
        suggestedCapitalProject: `CoCT Energy Directorate: Conduct 11kV substation firm-capacity assessment for ${resolvedSuburb}.`,
      });
    }

    if (totalNonResGlaM2 >= 2500 || newUnits >= 250) {
      bottlenecks.push({
        network: 'road_capacity',
        severity: totalNonResGlaM2 >= 10000 || newUnits >= 750 ? 'critical' : 'moderate',
        description: `Combined trip generation (+${newUnits} units, +${Math.round(totalNonResGlaM2).toLocaleString()} m² GLA) triggers a Traffic Impact Assessment in ${resolvedSuburb}.`,
        suggestedCapitalProject: `CoCT Urban Mobility Directorate: Review arterial intersection capacity and PT corridor upgrades for ${resolvedSuburb}.`,
      });
    }

    if (requiredSchoolClassrooms >= 6) {
      bottlenecks.push({
        network: 'social_amenity',
        severity: 'moderate',
        description: `Projected population growth in ${resolvedSuburb} requires approximately ${requiredSchoolClassrooms} additional primary/secondary classrooms.`,
        suggestedCapitalProject: `Western Cape Education Department: Evaluate school capacity expansion within the ${resolvedSuburb} catchment.`,
      });
    }

    // Canonical six-service CoCT Development Charges calculation
    const resCategory =
      input.residentialCategory ??
      (input.landUseCategory === 'single_residential' ? 'single_residential' : 'general_residential');
    const baselineCommercialGlaM2 = toNonNegativeNumber(
      input.baselineCommercialGlaM2 ?? input.baselineCommercialFloorAreaM2,
      0,
    );

    const dcInput: DevelopmentChargeInput = {
      financialYear: input.financialYear ?? DEFAULT_DC_FINANCIAL_YEAR,
      suburb: resolvedSuburb,
      baseline: {
        residential: baselineUnits > 0 ? { [resCategory]: baselineUnits } : undefined,
        nonResidentialGlaM2:
          baselineCommercialGlaM2 > 0 ? { office: baselineCommercialGlaM2 } : undefined,
      },
      proposed: {
        residential: newUnits > 0 ? { [resCategory]: newUnits } : undefined,
        nonResidentialGlaM2:
          totalNonResGlaM2 > 0
            ? {
                ...(retailGlaM2 > 0 ? { retail: retailGlaM2 } : {}),
                ...(officeGlaM2 > 0 ? { office: officeGlaM2 } : {}),
                ...(industrialGlaM2 > 0 ? { industrial: industrialGlaM2 } : {}),
                ...(warehouseGlaM2 > 0 ? { warehouse: warehouseGlaM2 } : {}),
                ...(communityGlaM2 > 0 ? { community: communityGlaM2 } : {}),
                ...(legacyCommercialGla > 0 ? { office: legacyCommercialGla } : {}),
              }
            : undefined,
      },
      exemptions:
        input.exemptions ??
        (input.ssruOrAffordableExemption ? { ssruExemption: true } : undefined),
    };

    const developmentCharges = CoctDevelopmentChargesService.calculate(dcInput, nowIso);
    const nextYearEscalation = CoctDevelopmentChargesService.compareEscalation(
      dcInput,
      undefined,
      nowIso,
    );
    const developmentChargesEstimate = DevelopmentChargesService.estimate({
      landUseCategory: input.landUseCategory,
      baselineUnits,
      proposedUnits: newUnits,
      baselineCommercialFloorAreaM2: baselineCommercialGlaM2,
      proposedCommercialFloorAreaM2: totalNonResGlaM2,
      ssruOrAffordableExemption: Boolean(
        input.ssruOrAffordableExemption ||
          input.exemptions?.ssruExemption ||
          input.exemptions?.affordableHousing ||
          input.exemptions?.subsidizedHousing,
      ),
    });

    const glaFragment =
      totalNonResGlaM2 > 0 ? ` and +${Math.round(totalNonResGlaM2).toLocaleString()} m² non-residential GLA` : '';

    return {
      id: `infra-${Date.now()}`,
      input: {
        ...input,
        targetSuburbOrDistrict: resolvedSuburb,
      },
      baseline,
      baselineSource,
      projected: {
        waterDailyDemandKilolitres: waterDailyKl,
        waterBaselineComparisonDeltaPct: waterDeltaPct,
        sanitationDailyEffluentKilolitres: sanitationDailyKl,
        sanitationBaselineDeltaPct: sanitationDeltaPct,
        peakElectricityDemandMva: peakPowerMva,
        solidWasteWeeklyTonnes: weeklyWasteTonnes,
        requiredSchoolClassrooms,
        requiredPrimaryHealthCareHoursWeekly: weeklyClinicHours,
        bottlenecksIdentified: bottlenecks,
      },
      developmentCharges,
      developmentChargesEstimate,
      nextYearEscalation,
      differenceSummary: `Scenario '${input.scenarioName}' for ${resolvedSuburb} adds +${netUnits} units (+${newPop} people)${glaFragment}, increasing water load by +${waterDailyKl} kL/day (+${waterDeltaPct}%), grid load by +${peakPowerMva} MVA, and estimated CoCT Development Charges of R ${Math.round(developmentCharges.netPayableZar).toLocaleString('en-ZA')}.`,
      confidenceScore: input.suburbBaseline?.confidenceScore ?? 88,
      generatedAt: nowIso,
      tenantId,
    };
  }
}
