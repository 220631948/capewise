/**
 * ============================================================
 * FILE: src/services/permitwise/dmsParkingRequirement.ts
 * PURPOSE:
 *   Pure City of Cape Town Development Management Scheme (DMS 2015)
 *   Table 13 (Item 137) off-street parking bay calculator and
 *   PT1/PT2 public transport overlay parking relief types.
 *
 * RESPONSIBILITIES:
 *   - Define ParkingZone and ProposedLandUseClass domain types
 *   - Compute standard and effective off-street parking bay quotas,
 *     relief factors, and DMS Table 13 citations with zero GIS or
 *     network dependencies
 *
 * ARCHITECTURE ROLE:
 *   Zero-GIS pure utility module consumed directly by lightweight public
 *   screeners (e.g. microDeveloperYieldScreener.ts) and re-exported /
 *   delegated by OpportunityScoringService.ts.
 *
 * KEY ELEMENTS:
 *   - ParkingZone, ProposedLandUseClass, DmsParkingRequirementResult
 *   - calculateDmsParkingRequirement()
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript arithmetic)
 *
 * DATA FLOW:
 *   Input: landUse, siteAreaSqm, maxPermissibleGfaSqm, parkingZone
 *   Output: { standardBayRequirement, reliefFactor, effectiveBayRequirement, citation }
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Extracted from OpportunityScoringService.ts so public
 *     screeners can compute DMS Table 13 parking quotas without statically
 *     pulling StatutoryHardBlockerService, vendor-turf, or cctOpenDataClient.
 * ============================================================
 */

export type ParkingZone = 'STANDARD' | 'PT1' | 'PT2';

export type ProposedLandUseClass =
  | 'dwelling_house'
  | 'second_dwelling'
  | 'flats'
  | 'office'
  | 'retail'
  | 'restaurant'
  | 'industry';

export interface DmsParkingRequirementResult {
  standardBayRequirement: number;
  reliefFactor: number;
  effectiveBayRequirement: number;
  citation: string;
}

/**
 * Calculates off-street parking bay quotas under DMS Table 13 (Item 137).
 */
export function calculateDmsParkingRequirement(
  landUse: ProposedLandUseClass,
  siteAreaSqm: number,
  maxPermissibleGfaSqm: number,
  parkingZone: ParkingZone = 'STANDARD'
): DmsParkingRequirementResult {
  let standard: number;
  let effective: number;
  let reliefFactor: number;
  let citation: string;

  switch (landUse) {
    case 'dwelling_house': {
      standard = siteAreaSqm <= 350 ? 1 : 2;
      if (parkingZone === 'PT2') {
        effective = 0;
        reliefFactor = 0.0;
        citation = `DMS Table 13 (dwelling_house): PT2 zone exempts off-street parking (0 bays required vs ${standard} standard).`;
      } else if (parkingZone === 'PT1') {
        effective = Math.max(1, Math.ceil(standard * 0.5));
        reliefFactor = 0.5;
        citation = `DMS Table 13 (dwelling_house): PT1 zone grants 50% relief (effective ${effective} bay vs ${standard} standard).`;
      } else {
        effective = standard;
        reliefFactor = 1.0;
        citation = `DMS Table 13 (dwelling_house): Standard parking ratio requires ${standard} bay(s) for site area ${siteAreaSqm}m².`;
      }
      break;
    }
    case 'second_dwelling': {
      standard = 1;
      if (parkingZone === 'PT2') {
        effective = 0;
        reliefFactor = 0.0;
        citation = 'DMS Table 13 (second_dwelling): PT2 zone exempts off-street parking (0 bays required vs 1 standard).';
      } else if (parkingZone === 'PT1') {
        effective = 1;
        reliefFactor = 1.0;
        citation = 'DMS Table 13 (second_dwelling): PT1 zone requires 1 bay.';
      } else {
        effective = 1;
        reliefFactor = 1.0;
        citation = 'DMS Table 13 (second_dwelling): Standard parking ratio requires 1 bay.';
      }
      break;
    }
    case 'flats': {
      const units = Math.max(1, Math.floor(maxPermissibleGfaSqm / 80));
      standard = Math.ceil(units * 1.25);
      if (parkingZone === 'PT2') {
        effective = 0;
        reliefFactor = 0.0;
        citation = `DMS Table 13 (flats): PT2 zone exempts off-street parking (0 bays required for ${units} estimated units).`;
      } else if (parkingZone === 'PT1') {
        effective = units;
        reliefFactor = Math.round((units / standard) * 100) / 100;
        citation = `DMS Table 13 (flats): PT1 zone reduces quota to 1 bay per unit (${units} bays vs ${standard} standard).`;
      } else {
        effective = standard;
        reliefFactor = 1.0;
        citation = `DMS Table 13 (flats): Standard parking ratio requires 1.25 bays per unit (${standard} bays for ${units} units).`;
      }
      break;
    }
    case 'office': {
      standard = Math.ceil((maxPermissibleGfaSqm / 100) * 4);
      if (parkingZone === 'PT2') {
        effective = 0;
        reliefFactor = 0.0;
        citation = `DMS Table 13 (office): PT2 zone exempts off-street parking (0 bays required vs ${standard} standard).`;
      } else if (parkingZone === 'PT1') {
        effective = Math.ceil((maxPermissibleGfaSqm / 100) * 2);
        reliefFactor = 0.5;
        citation = `DMS Table 13 (office): PT1 zone reduces quota to 2 bays/100m² GFA (${effective} bays vs ${standard} standard).`;
      } else {
        effective = standard;
        reliefFactor = 1.0;
        citation = `DMS Table 13 (office): Standard parking ratio requires 4 bays/100m² GFA (${standard} bays).`;
      }
      break;
    }
    case 'retail': {
      standard = Math.ceil((maxPermissibleGfaSqm / 100) * 4);
      if (parkingZone === 'PT2') {
        effective = 0;
        reliefFactor = 0.0;
        citation = `DMS Table 13 (retail): PT2 zone exempts off-street parking (0 bays required vs ${standard} standard).`;
      } else if (parkingZone === 'PT1') {
        effective = Math.ceil((maxPermissibleGfaSqm / 100) * 2);
        reliefFactor = 0.5;
        citation = `DMS Table 13 (retail): PT1 zone reduces quota to 2 bays/100m² GFA (${effective} bays vs ${standard} standard).`;
      } else {
        effective = standard;
        reliefFactor = 1.0;
        citation = `DMS Table 13 (retail): Standard parking ratio requires 4 bays/100m² GFA (${standard} bays).`;
      }
      break;
    }
    case 'restaurant': {
      standard = Math.ceil(maxPermissibleGfaSqm / 25);
      if (parkingZone === 'PT2') {
        effective = 0;
        reliefFactor = 0.0;
        citation = `DMS Table 13 (restaurant): PT2 zone exempts off-street parking (0 bays required vs ${standard} standard).`;
      } else if (parkingZone === 'PT1') {
        effective = Math.ceil(maxPermissibleGfaSqm / 50);
        reliefFactor = 0.5;
        citation = `DMS Table 13 (restaurant): PT1 zone reduces quota to 1 bay/50m² GFA (${effective} bays vs ${standard} standard).`;
      } else {
        effective = standard;
        reliefFactor = 1.0;
        citation = `DMS Table 13 (restaurant): Standard parking ratio requires 1 bay/25m² GFA (${standard} bays).`;
      }
      break;
    }
    case 'industry': {
      standard = Math.ceil((maxPermissibleGfaSqm / 100) * 2);
      if (parkingZone === 'PT2') {
        effective = 0;
        reliefFactor = 0.0;
        citation = `DMS Table 13 (industry): PT2 zone exempts off-street parking (0 bays required vs ${standard} standard).`;
      } else if (parkingZone === 'PT1') {
        effective = Math.ceil((maxPermissibleGfaSqm / 100) * 1);
        reliefFactor = 0.5;
        citation = `DMS Table 13 (industry): PT1 zone reduces quota to 1 bay/100m² GFA (${effective} bays vs ${standard} standard).`;
      } else {
        effective = standard;
        reliefFactor = 1.0;
        citation = `DMS Table 13 (industry): Standard parking ratio requires 2 bays/100m² GFA (${standard} bays).`;
      }
      break;
    }
    default: {
      throw new Error(`Unsupported land use class for Table 13 parking calculation: ${landUse}`);
    }
  }

  return {
    standardBayRequirement: standard,
    reliefFactor,
    effectiveBayRequirement: effective,
    citation,
  };
}
