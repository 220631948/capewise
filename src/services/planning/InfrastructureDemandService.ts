/**
 * ============================================================
 * FILE: src/services/planning/InfrastructureDemandService.ts
 * PURPOSE:
 *   Predictive infrastructure demand scenario engine for the City
 *   of Cape Town. Computes deterministic CSIR Red Book incremental
 *   municipal utility demand (water, sanitation, peak power MVA,
 *   solid waste, classrooms, clinic hours) and honestly marks
 *   suburb baseline comparisons as DATA_UNAVAILABLE unless a
 *   verified suburb baseline is supplied.
 *
 * RESPONSIBILITIES:
 *   - Execute transparent CSIR Red Book municipal engineering demand formulas
 *   - Compare against a verified suburb baseline ONLY when supplied in input
 *   - Return structured baselineStatus: 'DATA_UNAVAILABLE' when no verified
 *     suburb baseline exists (never substitute hardcoded Retreat/Cafda numbers)
 *   - Emit geography-neutral capacity review advisories without fabricated
 *     Retreat Road or Cafda 11kV substation claims
 *
 * ARCHITECTURE ROLE:
 *   Digital twin service powering the Infrastructure Demand Studio in /app/planning.
 *
 * KEY ELEMENTS:
 *   - DEFAULT_UTILITY_COEFFICIENTS (CoCT CSIR / Guidelines for Human Settlement)
 *   - simulateDemand(input, tenantId)
 *
 * DEPENDENCIES:
 *   - @/types/planning (InfrastructureScenarioInput, InfrastructureScenarioResult, UtilityDemandCoefficients)
 *
 * DATA FLOW:
 *   Input:
 *     InfrastructureScenarioInput (units, population, target density, suburb, optional verified baseline)
 *   Output:
 *     InfrastructureScenarioResult with projected demand and truthful baselineStatus
 *
 * CHANGE NOTES:
 *   - Created 2026-09-03 for CapeWise Urban Planning Intelligence.
 *   - 2026-12-28: Removed hardcoded Retreat / Cafda Village baseline
 *     (14500 pop / 4100 units / 2320 kL / 14.3 MVA) and fabricated Retreat Road
 *     / Cafda 11kV / Cafda Primary bottleneck strings. Baseline comparison now
 *     degrades explicitly with baselineStatus: 'DATA_UNAVAILABLE' when unbacked.
 *
 * AI AGENT NOTES:
 *   - Every demand coefficient is grounded in South African CSIR planning benchmarks.
 *   - Never fabricate suburb-specific substation or pipeline baselines.
 * ============================================================
 */

import {
  InfrastructureScenarioInput,
  InfrastructureScenarioResult,
  UtilityDemandCoefficients,
  PlanningDataStatus,
} from '@/types/planning';

export const DEFAULT_UTILITY_COEFFICIENTS: UtilityDemandCoefficients = {
  potableWaterLpdPerCapita: 160,       // Litres per person per day (CoCT Level 1 water target)
  sanitationFlowLpdPerCapita: 125,     // Litres sewage per person per day (approx 78% of potable)
  electricityPeakKvaPerUnit: 3.5,      // After Diversity Maximum Demand (ADMD) kVA per residential dwelling
  solidWasteKgPerWeekPerHousehold: 18, // kg domestic refuse per household weekly
  schoolSeatsPer100Households: 42,     // 42 school-age children per 100 residential units
  clinicVisitsPerCapitaAnnual: 2.8,    // 2.8 primary healthcare visits per capita per year
};

export class InfrastructureDemandService {
  /**
   * Runs an infrastructure demand simulation for a target suburb or project scope.
   */
  public static simulateDemand(
    input: InfrastructureScenarioInput,
    tenantId = 'capewise-default'
  ): InfrastructureScenarioResult {
    const coeff: UtilityDemandCoefficients = {
      ...DEFAULT_UTILITY_COEFFICIENTS,
      ...(input.coefficients || {}),
    };

    const newUnits = Number(input.projectedNewUnits) || 100;
    const newPop = Number(input.projectedNewPopulation) || Math.round(newUnits * 3.4);
    const geography = input.targetSuburbOrDistrict || 'Target Geography';

    // 1. Water Demand Calculation (Kilolitres / day)
    const waterDailyL = newPop * coeff.potableWaterLpdPerCapita;
    const waterDailyKl = Number((waterDailyL / 1000).toFixed(1));

    // 2. Sanitation Effluent (Kilolitres / day)
    const sanitationDailyL = newPop * coeff.sanitationFlowLpdPerCapita;
    const sanitationDailyKl = Number((sanitationDailyL / 1000).toFixed(1));

    // 3. Peak Electricity Grid Load (MVA)
    const totalKva = newUnits * coeff.electricityPeakKvaPerUnit;
    const peakPowerMva = Number((totalKva / 1000).toFixed(2));

    // 4. Solid Waste (Tonnes / week)
    const weeklyWasteKg = newUnits * coeff.solidWasteKgPerWeekPerHousehold;
    const weeklyWasteTonnes = Number((weeklyWasteKg / 1000).toFixed(2));

    // 5. Social Amenities (Classrooms and Clinic Hours)
    const requiredSchoolClassrooms = Math.ceil((newUnits * (coeff.schoolSeatsPer100Households / 100)) / 35);
    const weeklyClinicHours = Math.ceil(((newPop * coeff.clinicVisitsPerCapitaAnnual) / 52) * 0.35);

    const hasVerifiedBaseline =
      Boolean(input.baseline) &&
      Number(input.baseline?.existingWaterKlDay) > 0 &&
      Number(input.baseline?.existingPopulation) > 0;

    const baseline = hasVerifiedBaseline
      ? {
          existingPopulation: Number(input.baseline!.existingPopulation),
          existingUnits: Number(input.baseline!.existingUnits) || 0,
          existingWaterKlDay: Number(input.baseline!.existingWaterKlDay),
          existingPowerMva: Number(input.baseline!.existingPowerMva) || 0,
        }
      : {
          existingPopulation: 0,
          existingUnits: 0,
          existingWaterKlDay: 0,
          existingPowerMva: 0,
        };

    const baselineStatus: PlanningDataStatus = hasVerifiedBaseline ? 'AVAILABLE' : 'DATA_UNAVAILABLE';

    const waterDeltaPct = hasVerifiedBaseline
      ? Number(((waterDailyKl / baseline.existingWaterKlDay) * 100).toFixed(1))
      : 0;
    const sanitationDeltaPct = hasVerifiedBaseline
      ? Number(((sanitationDailyKl / (baseline.existingWaterKlDay * 0.8)) * 100).toFixed(1))
      : 0;

    const bottlenecks: Array<{
      network: 'water_reticulation' | 'bulk_sewer' | 'electrical_substation' | 'road_capacity' | 'social_amenity';
      severity: 'low' | 'moderate' | 'critical';
      description: string;
      suggestedCapitalProject: string;
    }> = [];

    if (hasVerifiedBaseline && waterDeltaPct > 8.0) {
      bottlenecks.push({
        network: 'water_reticulation',
        severity: 'moderate',
        description: `Projected +${waterDailyKl} kL/day (+${waterDeltaPct}% over verified ${geography} baseline) requires reticulation hydraulic verification.`,
        suggestedCapitalProject: `CoCT Water & Sanitation Directorate: Confirm local feeder main capacity for ${geography}.`,
      });
    }

    if (peakPowerMva > 1.5) {
      bottlenecks.push({
        network: 'electrical_substation',
        severity: 'moderate',
        description: `Projected incremental peak load of +${peakPowerMva} MVA requires substation capacity confirmation for ${geography}.`,
        suggestedCapitalProject: `CoCT Energy Directorate: Request medium-voltage network capacity assessment for ${geography}.`,
      });
    }

    if (requiredSchoolClassrooms >= 6) {
      bottlenecks.push({
        network: 'social_amenity',
        severity: 'moderate',
        description: `Projected population growth in ${geography} implies demand for approximately ${requiredSchoolClassrooms} additional classrooms (CSIR benchmark).`,
        suggestedCapitalProject: `Western Cape Education Department: Assess local school seat capacity in ${geography}.`,
      });
    }

    const differenceSummary = hasVerifiedBaseline
      ? `Scenario '${input.scenarioName}' adds +${newUnits} units (+${newPop} people), increasing municipal water load by ${waterDailyKl} kL/day (+${waterDeltaPct}%) and grid demand by ${peakPowerMva} MVA.`
      : `Scenario '${input.scenarioName}' adds +${newUnits} units (+${newPop} people), modeling +${waterDailyKl} kL/day potable water and +${peakPowerMva} MVA peak demand (CSIR benchmark; suburb baseline DATA_UNAVAILABLE).`;

    return {
      id: `infra-${Date.now()}`,
      input,
      baseline,
      baselineStatus,
      dataStatus: hasVerifiedBaseline ? 'AVAILABLE' : 'PARTIAL',
      unavailableReason: hasVerifiedBaseline
        ? undefined
        : `DATA_UNAVAILABLE: No verified municipal utility baseline is connected for ${geography}; incremental CSIR demand projections are shown without baseline percentages.`,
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
      differenceSummary,
      confidenceScore: hasVerifiedBaseline ? 75 : 55,
      generatedAt: new Date().toISOString(),
      tenantId,
    };
  }
}
