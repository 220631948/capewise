/**
 * ============================================================
 * FILE: src/data/wardDemographics.ts
 * PURPOSE:
 *   Curated City of Cape Town ward demographics database derived from
 *   Statistics South Africa (StatsSA) Census 2022. Provides structured
 *   demographic context (population, density, household size, employment,
 *   median age) as summary-fuel for AI spatial intelligence and property
 *   investment feasibility.
 *
 * RESPONSIBILITIES:
 *   - Provide verified ward-level demographic profiles for key Cape Town areas
 *   - Resolve ward statistics by CoCT ward name or spatial coordinates
 *   - Provide metropolitan benchmark baseline when specific ward is unmatched
 *   - Guarantee attribution to StatsSA Census 2022 and role as summary-fuel
 *
 * ARCHITECTURE ROLE:
 *   Consumed by server.ts areaSummary assembler and agent tools to enrich
 *   the canonical evidence packet without requiring heavy offline GIS joins.
 *
 * KEY ELEMENTS:
 *   - DemographicsWardRecord (from src/types/areaSummary)
 *   - CCT_WARD_DEMOGRAPHICS (dictionary of curated Census 2022 ward profiles)
 *   - CCT_METRO_BENCHMARK (City of Cape Town metropolitan average baseline)
 *   - resolveWardDemographics (lookup function by wardName or coordinates)
 *
 * DEPENDENCIES:
 *   - src/types/areaSummary (DemographicsWardRecord)
 *
 * DATA FLOW:
 *   Input:
 *     wardName (e.g. "Ward 115", "Ward 77") or coordinates [lon, lat]
 *   Output:
 *     DemographicsWardRecord matching StatsSA Census 2022 schemas
 *
 * CHANGE NOTES:
 *   - 2026-09-13: Initial implementation for Phase 3 environmental + AI intelligence.
 *
 * AI AGENT NOTES:
 *   - Demographics data is summary fuel only; not an independent UI layer this phase.
 *   - Disclaimers regarding ward-level aggregation must accompany AI summaries.
 * ============================================================
 */

import type { DemographicsWardRecord } from '../types/areaSummary';
import { resolveLicenceDisplayLabel } from '../config/licenceRegistry';

export const WARD_DEMOGRAPHICS_LICENCE_DATASET_ID = 'DATA-032' as const;
const WARD_DEMOGRAPHICS_LICENCE_LABEL = resolveLicenceDisplayLabel(WARD_DEMOGRAPHICS_LICENCE_DATASET_ID);

export const CCT_METRO_BENCHMARK: DemographicsWardRecord = {
  wardCode: 'CPT-METRO',
  wardName: 'City of Cape Town Metropolitan Average',
  population: 4772846,
  populationDensityPerKm2: 1950,
  averageHouseholdSize: 3.2,
  medianAge: 29,
  employmentRate: 72.4,
  censusYear: 2022,
  licenceDatasetId: WARD_DEMOGRAPHICS_LICENCE_DATASET_ID,
  licenceLabel: WARD_DEMOGRAPHICS_LICENCE_LABEL,
  attribution: 'StatsSA Census 2022',
  role: 'summary-fuel',
};

export const CCT_WARD_DEMOGRAPHICS: Record<
  string,
  Omit<DemographicsWardRecord, 'attribution' | 'role' | 'censusYear' | 'licenceDatasetId' | 'licenceLabel'>
> = {
  // Ward 115: Cape Town CBD, Waterfront, Green Point, Mouille Point, Sea Point
  'Ward 115': {
    wardCode: '19100115',
    wardName: 'Ward 115 (Cape Town CBD / Atlantic Seaboard / Waterfront)',
    population: 36850,
    populationDensityPerKm2: 4120,
    averageHouseholdSize: 1.8,
    medianAge: 35,
    employmentRate: 88.5,
  },
  // Ward 77: Gardens, Tamboerskloof, Vredehoek, Oranjezicht, Higgovale
  'Ward 77': {
    wardCode: '19100077',
    wardName: 'Ward 77 (City Bowl / Gardens / Vredehoek / Oranjezicht)',
    population: 29400,
    populationDensityPerKm2: 3250,
    averageHouseholdSize: 2.1,
    medianAge: 34,
    employmentRate: 86.2,
  },
  // Ward 57: Woodstock, Salt River, Observatory, University Estate
  'Ward 57': {
    wardCode: '19100057',
    wardName: 'Ward 57 (Woodstock / Salt River / Observatory)',
    population: 34200,
    populationDensityPerKm2: 5600,
    averageHouseholdSize: 2.4,
    medianAge: 31,
    employmentRate: 79.8,
  },
  // Ward 58: Rondebosch, Claremont (North), Newlands
  'Ward 58': {
    wardCode: '19100058',
    wardName: 'Ward 58 (Rondebosch / Newlands / Claremont North)',
    population: 31100,
    populationDensityPerKm2: 2890,
    averageHouseholdSize: 2.5,
    medianAge: 28,
    employmentRate: 84.1,
  },
  // Ward 59: Claremont (Central & South), Kenilworth
  'Ward 59': {
    wardCode: '19100059',
    wardName: 'Ward 59 (Claremont CBD / Kenilworth)',
    population: 32600,
    populationDensityPerKm2: 4400,
    averageHouseholdSize: 2.2,
    medianAge: 33,
    employmentRate: 82.5,
  },
  // Ward 9: Bellville Central, Oakdale, Boston
  'Ward 9': {
    wardCode: '19100009',
    wardName: 'Ward 9 (Bellville CBD / Boston / Oakdale)',
    population: 38400,
    populationDensityPerKm2: 3850,
    averageHouseholdSize: 2.9,
    medianAge: 32,
    employmentRate: 76.4,
  },
  // Ward 10: Bellville South, Transnet, Stikland
  'Ward 10': {
    wardCode: '19100010',
    wardName: 'Ward 10 (Bellville South / Stikland Industrial)',
    population: 35100,
    populationDensityPerKm2: 2950,
    averageHouseholdSize: 3.4,
    medianAge: 30,
    employmentRate: 68.2,
  },
  // Ward 54: Sea Point, Camps Bay, Clifton, Bantry Bay, Bakoven
  'Ward 54': {
    wardCode: '19100054',
    wardName: 'Ward 54 (Atlantic Seaboard / Camps Bay / Clifton)',
    population: 27800,
    populationDensityPerKm2: 2100,
    averageHouseholdSize: 2.0,
    medianAge: 39,
    employmentRate: 89.1,
  },
  // Ward 61: Simon's Town, Fish Hoek, Kommetjie, Scarborough
  'Ward 61': {
    wardCode: '19100061',
    wardName: 'Ward 61 (South Peninsula / Fish Hoek / Kommetjie)',
    population: 34900,
    populationDensityPerKm2: 890,
    averageHouseholdSize: 2.6,
    medianAge: 42,
    employmentRate: 80.5,
  },
  // Ward 4: Milnerton, Century City, Summer Greens
  'Ward 4': {
    wardCode: '19100004',
    wardName: 'Ward 4 (Century City / Milnerton / Summer Greens)',
    population: 39600,
    populationDensityPerKm2: 3400,
    averageHouseholdSize: 2.6,
    medianAge: 31,
    employmentRate: 81.3,
  },
};

/**
 * Resolves StatsSA Census 2022 demographics for a Cape Town location by ward name or coordinates.
 */
export function resolveWardDemographics(
  wardName?: string,
  coords?: [number, number]
): DemographicsWardRecord {
  if (wardName) {
    const cleanName = wardName.trim();
    // Direct match
    if (CCT_WARD_DEMOGRAPHICS[cleanName]) {
      return {
        ...CCT_WARD_DEMOGRAPHICS[cleanName],
        censusYear: 2022,
        licenceDatasetId: WARD_DEMOGRAPHICS_LICENCE_DATASET_ID,
        licenceLabel: WARD_DEMOGRAPHICS_LICENCE_LABEL,
        attribution: 'StatsSA Census 2022',
        role: 'summary-fuel',
      };
    }

    // Number extraction match: e.g. "Ward 115" -> 115
    const match = cleanName.match(/\b\d+\b/);
    if (match) {
      const key = `Ward ${match[0]}`;
      if (CCT_WARD_DEMOGRAPHICS[key]) {
        return {
          ...CCT_WARD_DEMOGRAPHICS[key],
          censusYear: 2022,
          licenceDatasetId: WARD_DEMOGRAPHICS_LICENCE_DATASET_ID,
          licenceLabel: WARD_DEMOGRAPHICS_LICENCE_LABEL,
          attribution: 'StatsSA Census 2022',
          role: 'summary-fuel',
        };
      }
    }
  }

  // Geographic rough approximation if coordinates provided
  if (coords && Array.isArray(coords) && coords.length === 2) {
    const [lon, lat] = coords;
    // CBD / City Bowl area (lon ~ 18.40 - 18.44, lat ~ -33.95 to -33.90)
    if (lon >= 18.40 && lon <= 18.44 && lat >= -33.95 && lat <= -33.90) {
      return {
        ...CCT_WARD_DEMOGRAPHICS['Ward 115'],
        censusYear: 2022,
        licenceDatasetId: WARD_DEMOGRAPHICS_LICENCE_DATASET_ID,
        licenceLabel: WARD_DEMOGRAPHICS_LICENCE_LABEL,
        attribution: 'StatsSA Census 2022',
        role: 'summary-fuel',
      };
    }
    // Claremont / Southern suburbs (lon ~ 18.45 - 18.49, lat ~ -34.01 to -33.96)
    if (lon >= 18.45 && lon <= 18.49 && lat >= -34.01 && lat <= -33.96) {
      return {
        ...CCT_WARD_DEMOGRAPHICS['Ward 59'],
        censusYear: 2022,
        licenceDatasetId: WARD_DEMOGRAPHICS_LICENCE_DATASET_ID,
        licenceLabel: WARD_DEMOGRAPHICS_LICENCE_LABEL,
        attribution: 'StatsSA Census 2022',
        role: 'summary-fuel',
      };
    }
    // Bellville / Northern suburbs (lon ~ 18.60 - 18.67, lat ~ -33.92 to -33.87)
    if (lon >= 18.60 && lon <= 18.67 && lat >= -33.92 && lat <= -33.87) {
      return {
        ...CCT_WARD_DEMOGRAPHICS['Ward 9'],
        censusYear: 2022,
        licenceDatasetId: WARD_DEMOGRAPHICS_LICENCE_DATASET_ID,
        licenceLabel: WARD_DEMOGRAPHICS_LICENCE_LABEL,
        attribution: 'StatsSA Census 2022',
        role: 'summary-fuel',
      };
    }
  }

  // Fallback to City of Cape Town metropolitan average baseline
  return {
    ...CCT_METRO_BENCHMARK,
    wardName: wardName ? `${wardName} (Metro Average Benchmark)` : CCT_METRO_BENCHMARK.wardName,
  };
}
