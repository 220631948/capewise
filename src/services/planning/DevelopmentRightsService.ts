/**
 * ============================================================
 * FILE: src/services/planning/DevelopmentRightsService.ts
 * PURPOSE:
 *   Domain service implementing advisory City of Cape Town Development
 *   Management Scheme (MPBL Schedule 3: DMS 2015, as amended 2019 and
 *   2025-10-01) development rights, additional dwelling feasibility
 *   (DMS Item 21(b), Item 53, Item 25A, and 2025 SSRU amendment),
 *   building line setbacks, parking concessions, and commercial bulk rights.
 *
 * RESPONSIBILITIES:
 *   - Normalize arbitrary zoning strings (including R1/R2 aliases) to canonical DMS codes
 *   - Delegate all base zone bulk, coverage, height, and setback lookups to DmsScheduleRepository
 *   - Apply DMS Item 22 erf-size tiers for SR1 (R1) setbacks and floor space caps
 *   - Evaluate secondary dwelling feasibility under DMS Item 21(b) & Item 53
 *   - Apply Public Transport parking zone concessions (Standard, PT1, PT2) per DMS Item 137
 *   - Handle zero, negative, and out-of-range erf areas safely without throwing exceptions
 *
 * ARCHITECTURE ROLE:
 *   Thin domain projection over DmsScheduleRepository consumed by
 *   DevelopmentRightsCard, ParcelPlanningTab, ZoningEnvelopeMassingService,
 *   Dossier PDF Export, and Property Intelligence APIs.
 *
 * KEY ELEMENTS:
 *   - DevelopmentRightsService (class)
 *   - DevelopmentRightsService.evaluateDevelopmentRights(options)
 *   - SecondaryDwellingFeasibility, CommercialBulkRights, DevelopmentRightsResult (interfaces)
 *   - EvaluateDevelopmentRightsOptions (interface)
 *
 * DEPENDENCIES:
 *   - ../permitwise/DmsScheduleRepository (pure TypeScript, zero network/DB deps)
 *   - ../permitwise/dms2015RulesMatrix (types)
 *
 * DATA FLOW:
 *   Input:
 *     { zoningCode, erfAreaSqm, existingGfaSqm?, parkingZone? }
 *   Output:
 *     DevelopmentRightsResult (zoning, coverage, GFA, setbacks, secondaryDwelling, commercialBulk, parkingStandard)
 *
 * CHANGE NOTES:
 *   - 2026-09-14: Created for Planning Scheme & Heritage Spatial Register Package (Task 2).
 *   - 2026-12-28: Removed parallel hardcoded commercial/GR/SR1 tables; delegated all
 *     bulk/coverage/height/setback parameters to canonical DmsScheduleRepository;
 *     replaced legacy section 35 mis-citations with CoCT MPBL Schedule 3 DMS Item 21(b)/22/25A/53.
 *
 * AI AGENT NOTES:
 *   - All outputs are advisory decision-support only, never certified zoning certificates.
 *   - Always clamp numeric calculations to prevent negative floor areas or NaN values.
 * ============================================================
 */

import { defaultDmsScheduleRepository } from '../permitwise/DmsScheduleRepository';
import type { DmsZoneRules } from '../permitwise/dms2015RulesMatrix';

export interface SecondaryDwellingFeasibility {
  permitted: boolean; // Additional use right for SR1 (Item 21(b)/53) & primary right for SR2 (Item 26(a))
  status: 'primary_right' | 'conditional_consent' | 'prohibited';
  maxFootprintSqm: number; // Subordinated to main dwelling & DMS Item 22 floor space ceiling
  maxHeightWallPlateM: number; // 6.0m detached outbuilding / Item 53 reference
  maxHeightRoofM: number; // 8.0m detached outbuilding / Item 53 reference
  parkingBaysRequired: number; // Standard: 1, PT1: 1, PT2: 0 (DMS Item 137)
  siteCoverageCeilingPct: number; // 100% (no fixed DMS Item 22/27 coverage cap)
  policyReference: string;
  conditions: string[];
}

export interface CommercialBulkRights {
  floorFactor: number;
  maxPermissibleGfaSqm: number; // erfAreaSqm * floorFactor
  maxHeightM: number;
  primaryUses: string[];
  coverageCeilingPct: number;
}

export interface DevelopmentRightsResult {
  zoningCode: string;
  zoningCategory: 'Residential' | 'Commercial' | 'Industrial' | 'Mixed-Use' | 'Open Space' | 'Other';
  erfAreaSqm: number;
  maxCoverageSqm: number;
  coveragePct: number;
  maxGfaSqm: number;
  secondaryDwelling: SecondaryDwellingFeasibility | null;
  commercialBulk: CommercialBulkRights | null;
  setbacks: {
    streetSetbackM: number;
    commonSetbackM: number;
    rearSetbackM: number;
  };
  parkingStandard: {
    zone: 'Standard' | 'PT1' | 'PT2';
    mainDwellingBays: number;
    secondaryDwellingBays: number;
    totalBaysRequired: number;
  };
}

export interface EvaluateDevelopmentRightsOptions {
  zoningCode: string;
  erfAreaSqm: number;
  existingGfaSqm?: number;
  parkingZone?: 'Standard' | 'PT1' | 'PT2';
}

// Bounded Map cache for O(1) zoning code normalization across repeated spatial evaluations
const NORMALIZE_ZONING_CACHE_LIMIT = 500;
const normalizeZoningCache = new Map<string, string>();

export class DevelopmentRightsService {
  /**
   * Evaluates advisory City of Cape Town Development Management Scheme (DMS)
   * development rights, coverage, setbacks, additional dwelling feasibility,
   * commercial bulk factors, and parking standards via DmsScheduleRepository.
   *
   * Never throws on invalid, zero, or negative areas — degrades safely with zero values.
   */
  public static evaluateDevelopmentRights(
    options: EvaluateDevelopmentRightsOptions
  ): DevelopmentRightsResult {
    const rawZoning = options.zoningCode ?? '';
    const normalizedCode = this.normalizeZoningCode(rawZoning);
    const zoneRules = defaultDmsScheduleRepository.getZone(normalizedCode);
    const category = this.determineZoningCategory(normalizedCode, zoneRules);
    const parkingZone: 'Standard' | 'PT1' | 'PT2' = options.parkingZone ?? 'Standard';

    // Guard against negative or NaN area inputs; clamp to 0
    const rawArea = Number(options.erfAreaSqm);
    const safeErfArea = Number.isFinite(rawArea) && rawArea > 0 ? rawArea : 0;

    if (zoneRules) {
      // 1. Single Residential (SR1 / R1, SR2 / R2) — DMS Items 21, 22, 25A, 26, 27, 53
      if (zoneRules.code === 'SR1' || zoneRules.code === 'SR2') {
        return this.evaluateSingleResidentialRights(
          zoneRules,
          category,
          safeErfArea,
          options.existingGfaSqm,
          parkingZone
        );
      }

      // 2. Commercial / Mixed-Use (GB1-GB7, MU1-MU3, LB1) — DMS Items 50/51, 59/60, 63/64
      if (zoneRules.category === 'COMMERCIAL' || zoneRules.category === 'MIXED_USE') {
        return this.evaluateCommercialRights(zoneRules, category, safeErfArea, parkingZone);
      }

      // 3. General Residential (GR1-GR6) — DMS Items 34/35, 40/41
      if (zoneRules.category === 'RESIDENTIAL') {
        return this.evaluateGeneralResidentialRights(zoneRules, category, safeErfArea, parkingZone);
      }

      // 4. Industrial / Community / Open Space (GI1, GI2, CO1, OS1) — DMS Items 67/68, 98/99, 104/105
      return this.evaluateCanonicalZoneRights(zoneRules, category, safeErfArea, parkingZone);
    }

    // 5. Unrecognized / Non-DMS Zone Safe Fallback
    return this.evaluateFallbackRights(normalizedCode, category, safeErfArea, parkingZone);
  }

  /**
   * Normalizes arbitrary zoning strings (including 2025-10-01 R1/R2 aliases)
   * into canonical DMS zoning codes.
   */
  public static normalizeZoningCode(zoningRaw: string): string {
    if (!zoningRaw) return 'SR1';

    const cached = normalizeZoningCache.get(zoningRaw);
    if (cached) return cached;

    const clean = zoningRaw.trim().toUpperCase();
    let result: string | null = defaultDmsScheduleRepository.normalizeCode(clean);

    if (!result) {
      if (
        clean.includes('SINGLE RESIDENTIAL 2') ||
        clean.includes('SR 2') ||
        clean.includes('SR-2') ||
        clean.includes('INCREMENTAL')
      ) {
        result = 'SR2';
      } else if (
        clean.includes('SINGLE RESIDENTIAL') ||
        clean.includes('SR 1') ||
        clean.includes('SR-1')
      ) {
        result = 'SR1';
      }
    }

    if (!result) {
      for (let i = 1; i <= 7; i++) {
        if (
          clean.includes(`GENERAL BUSINESS ${i}`) ||
          clean.includes(`GB ${i}`) ||
          clean.includes(`GB-${i}`)
        ) {
          result = `GB${i}`;
          break;
        }
      }
    }

    if (!result) {
      for (let i = 1; i <= 3; i++) {
        if (
          clean.includes(`MIXED USE ${i}`) ||
          clean.includes(`MU ${i}`) ||
          clean.includes(`MU-${i}`) ||
          clean.includes(`MIXED-USE ${i}`)
        ) {
          result = `MU${i}`;
          break;
        }
      }
    }

    if (!result) {
      for (let i = 1; i <= 6; i++) {
        if (
          clean.includes(`GENERAL RESIDENTIAL ${i}`) ||
          clean.includes(`GR ${i}`) ||
          clean.includes(`GR-${i}`)
        ) {
          result = `GR${i}`;
          break;
        }
      }
    }

    if (!result) {
      if (clean.includes('BUSINESS') || clean.includes('COMMERCIAL') || clean.includes('RETAIL')) {
        result = 'GB1';
      } else if (clean.includes('MIXED')) {
        result = 'MU1';
      } else if (clean.includes('INDUSTRIAL') || clean.includes('FACTORY')) {
        result = 'GI1';
      } else if (
        clean.includes('OPEN SPACE') ||
        clean.includes('PARK') ||
        clean.includes('CONSERVATION')
      ) {
        result = 'OS1';
      } else if (clean.includes('COMMUNITY') || clean.includes('CIVIC')) {
        result = 'CO1';
      } else if (clean.includes('RESIDENTIAL')) {
        result = 'SR1';
      } else {
        result = clean;
      }
    }

    if (normalizeZoningCache.size >= NORMALIZE_ZONING_CACHE_LIMIT) {
      normalizeZoningCache.clear();
    }
    normalizeZoningCache.set(zoningRaw, result);

    return result;
  }

  /**
   * Resolves the statutory zoning category.
   */
  private static determineZoningCategory(
    code: string,
    zoneRules: DmsZoneRules | null
  ): DevelopmentRightsResult['zoningCategory'] {
    if (zoneRules) {
      switch (zoneRules.category) {
        case 'RESIDENTIAL':
          return 'Residential';
        case 'COMMERCIAL':
          return 'Commercial';
        case 'MIXED_USE':
          return 'Mixed-Use';
        case 'INDUSTRIAL':
          return 'Industrial';
        case 'OPEN_SPACE':
          return 'Open Space';
        default:
          return 'Other';
      }
    }
    if (code.startsWith('SR') || code.startsWith('GR') || code.startsWith('HR')) {
      return 'Residential';
    }
    if (code.startsWith('GB') || code.startsWith('LB')) {
      return 'Commercial';
    }
    if (code.startsWith('MU')) {
      return 'Mixed-Use';
    }
    if (code.startsWith('GI') || code === 'LI') {
      return 'Industrial';
    }
    if (code.startsWith('OS')) {
      return 'Open Space';
    }
    return 'Other';
  }

  /**
   * Evaluates SR1 (R1) / SR2 (R2) residential rights and DMS Item 21(b)/53/25A
   * additional dwelling feasibility from canonical DmsScheduleRepository.
   */
  private static evaluateSingleResidentialRights(
    zoneRules: DmsZoneRules,
    zoningCategory: DevelopmentRightsResult['zoningCategory'],
    erfAreaSqm: number,
    existingGfaSqm: number | undefined,
    parkingZone: 'Standard' | 'PT1' | 'PT2'
  ): DevelopmentRightsResult {
    const isSr1 = zoneRules.code === 'SR1';
    const sr1Tier = isSr1
      ? defaultDmsScheduleRepository.resolveSr1ErfTier(erfAreaSqm > 0 ? erfAreaSqm : 650)
      : null;

    // DMS Item 22 (SR1) and Item 27 (SR2) impose no fixed coverage percentage cap (100%, governed by building lines)
    const coveragePct = zoneRules.maxCoveragePct;
    const streetSetbackM = sr1Tier ? sr1Tier.streetSetbackM : zoneRules.streetSetbackM;
    const commonSetbackM = sr1Tier ? sr1Tier.commonSetbackM : zoneRules.commonSetbackM;
    const rearSetbackM = sr1Tier ? sr1Tier.rearSetbackM : zoneRules.rearSetbackM;

    const maxCoverageSqm = erfAreaSqm > 0 ? Math.round((erfAreaSqm * coveragePct) / 100) : 0;
    const uncappedGfa = erfAreaSqm > 0 ? Math.round(erfAreaSqm * zoneRules.maxFloorFactor) : 0;
    const maxGfaSqm =
      zoneRules.maxFloorSpaceCapM2 !== null
        ? Math.min(zoneRules.maxFloorSpaceCapM2, uncappedGfa)
        : uncappedGfa;

    // DMS Item 53(a): second dwelling floor space may not exceed main dwelling floor space
    // and combined floor space must comply with DMS Item 22 / Item 27 maximum floor space.
    const maxFootprintSqm =
      existingGfaSqm !== undefined && existingGfaSqm > 0
        ? erfAreaSqm > 0
          ? Math.min(Math.round(existingGfaSqm), Math.max(0, maxGfaSqm - Math.round(existingGfaSqm)))
          : Math.round(existingGfaSqm)
        : erfAreaSqm > 0
          ? Math.floor(maxGfaSqm / 2)
          : 0;

    // Parking rules per DMS Item 137: Standard: 1 bay, PT1: 1 bay, PT2: 0 bays
    const secondDwellingBays = parkingZone === 'PT2' ? 0 : 1;
    const mainDwellingBays = parkingZone === 'PT2' ? 0 : 1;
    const totalBaysRequired = mainDwellingBays + secondDwellingBays;

    const policyReference = isSr1
      ? 'CoCT MPBL Schedule 3 DMS Item 21(b) & Item 53 (Second Dwelling); Item 25A (Third Dwelling); 2025-10-01 SSRU Amendment'
      : 'CoCT MPBL Schedule 3 DMS Item 26(a) & Item 27 (Second Dwelling); Item 25A (Third Dwelling); 2025-10-01 SSRU Amendment';

    const secondaryDwelling: SecondaryDwellingFeasibility = {
      permitted: true,
      status: 'primary_right',
      maxFootprintSqm,
      maxHeightWallPlateM: 6.0,
      maxHeightRoofM: 8.0,
      parkingBaysRequired: secondDwellingBays,
      siteCoverageCeilingPct: coveragePct,
      policyReference,
      conditions: [
        'Must maintain DMS Item 22 / Item 27 building line setbacks',
        'Requires 1 additional parking bay per DMS Item 137 (0 bays in PT2 parking zone)',
        'Second dwelling floor space may not exceed main dwelling house without Council approval (DMS Item 53)',
        'Advisory decision-support only; building plans must be submitted to City of Cape Town',
      ],
    };

    return {
      zoningCode: zoneRules.code,
      zoningCategory,
      erfAreaSqm,
      maxCoverageSqm,
      coveragePct,
      maxGfaSqm,
      secondaryDwelling,
      commercialBulk: null,
      setbacks: {
        streetSetbackM,
        commonSetbackM,
        rearSetbackM,
      },
      parkingStandard: {
        zone: parkingZone,
        mainDwellingBays,
        secondaryDwellingBays: secondDwellingBays,
        totalBaysRequired,
      },
    };
  }

  /**
   * Evaluates Commercial / Mixed-Use rights (GB1-GB7, MU1-MU3, LB1) from DmsScheduleRepository.
   */
  private static evaluateCommercialRights(
    zoneRules: DmsZoneRules,
    zoningCategory: DevelopmentRightsResult['zoningCategory'],
    erfAreaSqm: number,
    parkingZone: 'Standard' | 'PT1' | 'PT2'
  ): DevelopmentRightsResult {
    const maxPermissibleGfaSqm =
      erfAreaSqm > 0 ? Math.round(erfAreaSqm * zoneRules.maxFloorFactor) : 0;
    const maxCoverageSqm =
      erfAreaSqm > 0 ? Math.round((erfAreaSqm * zoneRules.maxCoveragePct) / 100) : 0;

    const commercialBulk: CommercialBulkRights = {
      floorFactor: zoneRules.maxFloorFactor,
      maxPermissibleGfaSqm,
      maxHeightM: zoneRules.maxHeightM,
      primaryUses: zoneRules.primaryUses.map((u) => u.useName),
      coverageCeilingPct: zoneRules.maxCoveragePct,
    };

    return {
      zoningCode: zoneRules.code,
      zoningCategory,
      erfAreaSqm,
      maxCoverageSqm,
      coveragePct: zoneRules.maxCoveragePct,
      maxGfaSqm: maxPermissibleGfaSqm,
      secondaryDwelling: null,
      commercialBulk,
      setbacks: {
        streetSetbackM: zoneRules.streetSetbackM,
        commonSetbackM: zoneRules.commonSetbackM,
        rearSetbackM: zoneRules.rearSetbackM,
      },
      parkingStandard: {
        zone: parkingZone,
        mainDwellingBays: 0,
        secondaryDwellingBays: 0,
        totalBaysRequired: 0,
      },
    };
  }

  /**
   * Evaluates General Residential rights (GR1-GR6) from DmsScheduleRepository.
   */
  private static evaluateGeneralResidentialRights(
    zoneRules: DmsZoneRules,
    zoningCategory: DevelopmentRightsResult['zoningCategory'],
    erfAreaSqm: number,
    parkingZone: 'Standard' | 'PT1' | 'PT2'
  ): DevelopmentRightsResult {
    const maxGfaSqm = erfAreaSqm > 0 ? Math.round(erfAreaSqm * zoneRules.maxFloorFactor) : 0;
    const maxCoverageSqm =
      erfAreaSqm > 0 ? Math.round((erfAreaSqm * zoneRules.maxCoveragePct) / 100) : 0;
    const dwellingBays = parkingZone === 'PT2' ? 0 : 1;

    return {
      zoningCode: zoneRules.code,
      zoningCategory,
      erfAreaSqm,
      maxCoverageSqm,
      coveragePct: zoneRules.maxCoveragePct,
      maxGfaSqm,
      secondaryDwelling: null,
      commercialBulk: null,
      setbacks: {
        streetSetbackM: zoneRules.streetSetbackM,
        commonSetbackM: zoneRules.commonSetbackM,
        rearSetbackM: zoneRules.rearSetbackM,
      },
      parkingStandard: {
        zone: parkingZone,
        mainDwellingBays: dwellingBays,
        secondaryDwellingBays: 0,
        totalBaysRequired: dwellingBays,
      },
    };
  }

  /**
   * Evaluates canonical Industrial / Community / Open Space zones (GI1, GI2, CO1, OS1)
   * directly from DmsScheduleRepository.
   */
  private static evaluateCanonicalZoneRights(
    zoneRules: DmsZoneRules,
    zoningCategory: DevelopmentRightsResult['zoningCategory'],
    erfAreaSqm: number,
    parkingZone: 'Standard' | 'PT1' | 'PT2'
  ): DevelopmentRightsResult {
    const maxGfaSqm = erfAreaSqm > 0 ? Math.round(erfAreaSqm * zoneRules.maxFloorFactor) : 0;
    const maxCoverageSqm =
      erfAreaSqm > 0 ? Math.round((erfAreaSqm * zoneRules.maxCoveragePct) / 100) : 0;

    return {
      zoningCode: zoneRules.code,
      zoningCategory,
      erfAreaSqm,
      maxCoverageSqm,
      coveragePct: zoneRules.maxCoveragePct,
      maxGfaSqm,
      secondaryDwelling: null,
      commercialBulk: null,
      setbacks: {
        streetSetbackM: zoneRules.streetSetbackM,
        commonSetbackM: zoneRules.commonSetbackM,
        rearSetbackM: zoneRules.rearSetbackM,
      },
      parkingStandard: {
        zone: parkingZone,
        mainDwellingBays: 0,
        secondaryDwellingBays: 0,
        totalBaysRequired: 0,
      },
    };
  }

  /**
   * Fallback evaluation for non-DMS / unlisted zones.
   */
  private static evaluateFallbackRights(
    zoningCode: string,
    zoningCategory: DevelopmentRightsResult['zoningCategory'],
    erfAreaSqm: number,
    parkingZone: 'Standard' | 'PT1' | 'PT2'
  ): DevelopmentRightsResult {
    const coveragePct = zoningCategory === 'Open Space' ? 5 : 50;
    const floorFactor = zoningCategory === 'Open Space' ? 0.05 : 1.0;
    const maxCoverageSqm = erfAreaSqm > 0 ? Math.round((erfAreaSqm * coveragePct) / 100) : 0;
    const maxGfaSqm = erfAreaSqm > 0 ? Math.round(erfAreaSqm * floorFactor) : 0;

    return {
      zoningCode,
      zoningCategory,
      erfAreaSqm,
      maxCoverageSqm,
      coveragePct,
      maxGfaSqm,
      secondaryDwelling: null,
      commercialBulk: null,
      setbacks: {
        streetSetbackM: 3.5,
        commonSetbackM: 3.0,
        rearSetbackM: 3.0,
      },
      parkingStandard: {
        zone: parkingZone,
        mainDwellingBays: 0,
        secondaryDwellingBays: 0,
        totalBaysRequired: 0,
      },
    };
  }
}
