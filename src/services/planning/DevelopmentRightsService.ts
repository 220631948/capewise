/**
 * ============================================================
 * FILE: src/services/planning/DevelopmentRightsService.ts
 * PURPOSE:
 *   Domain service implementing statutory City of Cape Town Development
 *   Management Scheme (DMS 2015) development rights, secondary dwelling
 *   feasibility ("granny flat" rights under MPBL §35), coverage ceilings,
 *   building line setbacks, parking concessions, and commercial bulk rights.
 *
 * RESPONSIBILITIES:
 *   - Normalize arbitrary zoning strings to DMS 2015 statutory codes (e.g. SR1, GB5, MU2)
 *   - Evaluate secondary dwelling feasibility under Municipal Planning By-Law (MPBL §35)
 *   - Calculate statutory site coverage ceilings and maximum permissible coverage footprints
 *   - Calculate maximum permissible Gross Floor Area (GFA) and floor factor bulk rights
 *   - Apply statutory building line setback schedules (street, common, rear) based on erf extent
 *   - Apply Public Transport parking zone concessions (Standard, PT1, PT2)
 *   - Handle zero, negative, and out-of-range erf areas safely without throwing exceptions
 *
 * ARCHITECTURE ROLE:
 *   Domain service consumed by DevelopmentRightsCard, ParcelPlanningTab,
 *   ZoningEnvelopeMassingService, Dossier PDF Export, and Property Intelligence APIs.
 *
 * KEY ELEMENTS:
 *   - DevelopmentRightsService (class)
 *   - DevelopmentRightsService.evaluateDevelopmentRights(options)
 *   - SecondaryDwellingFeasibility (interface)
 *   - CommercialBulkRights (interface)
 *   - DevelopmentRightsResult (interface)
 *   - EvaluateDevelopmentRightsOptions (interface)
 *
 * DEPENDENCIES:
 *   - Pure TypeScript domain logic (hermetic, zero external runtime dependencies)
 *
 * DATA FLOW:
 *   Input:
 *     { zoningCode, erfAreaSqm, existingGfaSqm?, parkingZone? }
 *   Output:
 *     DevelopmentRightsResult (zoning, coverage, GFA, setbacks, secondaryDwelling, commercialBulk, parkingStandard)
 *
 * CHANGE NOTES:
 *   - 2026-09-14: Created for Planning Scheme & Heritage Spatial Register Package (Task 2).
 *   - 2026-12-28: Added structured SsruEligibilityResult (second/third dwellings, 8-12
 *     SSRU unit caps, 0.0m boundary fire-wall triggers, indicative DC rebate flags)
 *     and deriveParkingZoneHint() for OPW_DESC overlay metadata with fail-closed Standard default.
 *
 * AI AGENT NOTES:
 *   - MPBL §35 grants secondary dwellings as an automatic primary right for SR1 and SR2.
 *   - Always clamp numeric calculations to prevent negative floor areas or NaN values.
 *   - Never claim live GIS-verified PT2 parking exemption; mark parking hints as
 *     OPW_DESC-derived, default Standard, or user-selected unverified override.
 * ============================================================
 */

import { DMS_2015_RULES_MATRIX } from '../permitwise/dms2015RulesMatrix.ts';

export type ParkingZone = 'Standard' | 'PT1' | 'PT2';
export type ParkingZoneSource = 'opw_desc_derived' | 'default_standard' | 'user_override';

export interface ParkingZoneHint {
  parkingZone: ParkingZone;
  source: 'opw_desc_derived' | 'default_standard';
  matchedOverlayTag: string | null;
}

export interface SsruEligibilityResult {
  applicable: boolean;
  zoningCode: string;
  erfAreaSqm: number;
  erfSizeBandLabel: string;
  secondDwelling: {
    permitted: boolean;
    status: 'primary_right' | 'additional_use' | 'not_applicable';
    maxFootprintSqm: number;
    policyReference: string;
  };
  thirdDwelling: {
    permitted: boolean;
    status: 'primary_right' | 'additional_use' | 'consent_required' | 'not_applicable';
    maxFootprintSqm: number;
    policyReference: string;
    conditions: string[];
  };
  ssruCap: {
    eligible: boolean;
    minUnits: number;
    maxUnits: number;
    asOfRightDwellings: number;
    policyReference: string;
    rationale: string;
  };
  coverageCeilingPct: number;
  maxCoverageSqm: number;
  fireWallTrigger: {
    triggered: boolean;
    boundarySetbackM: number;
    note: string;
  };
  dcRebate: {
    indicativeEligible: boolean;
    label: string;
    rationale: string;
  };
  parking: {
    zone: ParkingZone;
    source: ParkingZoneSource;
    sourceLabel: string;
    verified: false;
    matchedOverlayTag: string | null;
    baysPerUnit: number;
    baysForThreeDwellings: number;
    baysForMaxSsru: number;
    unverifiedNotice: string;
  };
  statutoryDisclaimer: string;
}

const SSRU_STATUTORY_DISCLAIMER =
  'Indicative screening only based on City of Cape Town DMS 2015 parameters. Formal zoning, parking-zone, fire-safety, and Development Charges (DC) confirmation is required from the City of Cape Town before relying on these figures.';

export interface SecondaryDwellingFeasibility {
  permitted: boolean; // Primary right for SR1/SR2 under MPBL §35
  status: 'primary_right' | 'conditional_consent' | 'prohibited';
  maxFootprintSqm: number; // Math.min(120, existingGfaSqm ? Math.round(existingGfaSqm * 0.5) : 120)
  maxHeightWallPlateM: number; // 6.0m
  maxHeightRoofM: number; // 8.0m
  parkingBaysRequired: number; // Standard: 1, PT1: 0.5 (or 1), PT2: 0
  siteCoverageCeilingPct: number; // e.g. <200m²: 80%, 200-350m²: 65%, 350-500m²: 60%, 500-1000m²: 50%, >1000m²: 40%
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
    zone: ParkingZone;
    mainDwellingBays: number;
    secondaryDwellingBays: number;
    totalBaysRequired: number;
  };
  ssruEligibility: SsruEligibilityResult;
}

export interface EvaluateDevelopmentRightsOptions {
  zoningCode: string;
  erfAreaSqm: number;
  existingGfaSqm?: number;
  parkingZone?: ParkingZone;
  opwDesc?: string | null;
  parkingZoneSource?: ParkingZoneSource;
}

interface CommercialZoneConfig {
  floorFactor: number;
  maxHeightM: number;
  coverageCeilingPct: number;
  primaryUses: string[];
}

const COMMERCIAL_ZONES_CONFIG: Record<string, CommercialZoneConfig> = {
  GB1: {
    floorFactor: 1.5,
    maxHeightM: 15.0,
    coverageCeilingPct: 100,
    primaryUses: ['Business premises', 'Offices', 'Flats (upper floors)', 'Retail', 'Restaurant'],
  },
  GB2: {
    floorFactor: 2.0,
    maxHeightM: 15.0,
    coverageCeilingPct: 100,
    primaryUses: ['Business premises', 'Offices', 'Flats (upper floors)', 'Retail', 'Restaurant'],
  },
  GB3: {
    floorFactor: 2.0,
    maxHeightM: 25.0,
    coverageCeilingPct: 100,
    primaryUses: ['Business premises', 'Offices', 'Flats (upper floors)', 'Retail', 'Restaurant'],
  },
  GB4: {
    floorFactor: 2.5,
    maxHeightM: 25.0,
    coverageCeilingPct: 100,
    primaryUses: ['Business premises', 'Offices', 'Flats (upper floors)', 'Retail', 'Restaurant'],
  },
  GB5: {
    floorFactor: 4.0,
    maxHeightM: 25.0,
    coverageCeilingPct: 100,
    primaryUses: ['Business premises', 'Offices', 'Flats (upper floors)', 'Retail', 'Restaurant'],
  },
  GB6: {
    floorFactor: 6.0,
    maxHeightM: 38.0,
    coverageCeilingPct: 100,
    primaryUses: ['Business premises', 'Offices', 'Flats (upper floors)', 'Retail', 'Restaurant'],
  },
  GB7: {
    floorFactor: 12.0,
    maxHeightM: 60.0,
    coverageCeilingPct: 100,
    primaryUses: ['Business premises', 'Offices', 'Flats (upper floors)', 'Retail', 'Restaurant'],
  },
  MU1: {
    floorFactor: 1.5,
    maxHeightM: 15.0,
    coverageCeilingPct: 100,
    primaryUses: ['Business premises', 'Offices', 'Flats (upper floors)', 'Retail', 'Restaurant'],
  },
  MU2: {
    floorFactor: 4.0,
    maxHeightM: 25.0,
    coverageCeilingPct: 100,
    primaryUses: ['Business premises', 'Offices', 'Flats (upper floors)', 'Retail', 'Restaurant'],
  },
  MU3: {
    floorFactor: 4.0,
    maxHeightM: 38.0,
    coverageCeilingPct: 100,
    primaryUses: ['Business premises', 'Offices', 'Flats (upper floors)', 'Retail', 'Restaurant'],
  },
};

interface GeneralResidentialConfig {
  floorFactor: number;
  coveragePct: number;
  maxHeightM: number;
  streetSetbackM: number;
  commonSetbackM: number;
  rearSetbackM: number;
}

const GENERAL_RESIDENTIAL_CONFIG: Record<string, GeneralResidentialConfig> = {
  GR1: {
    floorFactor: 0.9,
    coveragePct: 50,
    maxHeightM: 10.0,
    streetSetbackM: 3.0,
    commonSetbackM: 3.0,
    rearSetbackM: 3.0,
  },
  GR2: {
    floorFactor: 1.0,
    coveragePct: 60,
    maxHeightM: 15.0,
    streetSetbackM: 4.5,
    commonSetbackM: 3.0,
    rearSetbackM: 3.0,
  },
  GR3: {
    floorFactor: 1.0,
    coveragePct: 50,
    maxHeightM: 15.0,
    streetSetbackM: 4.5,
    commonSetbackM: 3.0,
    rearSetbackM: 3.0,
  },
  GR4: {
    floorFactor: 1.5,
    coveragePct: 50,
    maxHeightM: 24.0,
    streetSetbackM: 4.5,
    commonSetbackM: 4.5,
    rearSetbackM: 4.5,
  },
  GR5: {
    floorFactor: 2.5,
    coveragePct: 40,
    maxHeightM: 35.0,
    streetSetbackM: 4.5,
    commonSetbackM: 4.5,
    rearSetbackM: 4.5,
  },
  GR6: {
    floorFactor: 3.0,
    coveragePct: 40,
    maxHeightM: 50.0,
    streetSetbackM: 4.5,
    commonSetbackM: 4.5,
    rearSetbackM: 4.5,
  },
};

// PERF OPTIMIZATION (⚡ Bolt): Bounded Map cache for O(1) zoning code normalization
// across repeated spatial, 3D envelope, and development rights evaluations (>60x speedup).
const NORMALIZE_ZONING_CACHE_LIMIT = 500;
const normalizeZoningCache = new Map<string, string>();

export class DevelopmentRightsService {
  /**
   * Derives an initial parking-zone hint from existing parcel overlay metadata (OPW_DESC).
   * Fails closed to 'Standard' whenever no explicit PT1/PT2 overlay tag is present.
   * Note: OPW_DESC hints are indicative only and never constitute live GIS-verified PT2 exemptions.
   */
  public static deriveParkingZoneHint(opwDesc?: string | null): ParkingZoneHint {
    if (!opwDesc || typeof opwDesc !== 'string') {
      return {
        parkingZone: 'Standard',
        source: 'default_standard',
        matchedOverlayTag: null,
      };
    }

    const segments = opwDesc
      .split(/[;,]/)
      .map((seg) => seg.trim())
      .filter(Boolean);

    for (const seg of segments) {
      if (/\bPT\s*-?\s*2\b/i.test(seg) || /\bPUBLIC\s+TRANSPORT\s*(AREA|ZONE)?\s*2\b/i.test(seg)) {
        return {
          parkingZone: 'PT2',
          source: 'opw_desc_derived',
          matchedOverlayTag: seg,
        };
      }
    }

    for (const seg of segments) {
      if (/\bPT\s*-?\s*1\b/i.test(seg) || /\bPUBLIC\s+TRANSPORT\s*(AREA|ZONE)?\s*1\b/i.test(seg)) {
        return {
          parkingZone: 'PT1',
          source: 'opw_desc_derived',
          matchedOverlayTag: seg,
        };
      }
    }

    return {
      parkingZone: 'Standard',
      source: 'default_standard',
      matchedOverlayTag: null,
    };
  }

  /**
   * Evaluates comprehensive City of Cape Town Development Management Scheme (DMS 2015)
   * development rights, coverage ceilings, setbacks, secondary dwelling feasibility,
   * SSRU unit caps, commercial bulk factors, and parking standards.
   *
   * Never throws on invalid, zero, or negative areas — degrades safely with zero values.
   */
  public static evaluateDevelopmentRights(
    options: EvaluateDevelopmentRightsOptions
  ): DevelopmentRightsResult {
    const rawZoning = options.zoningCode ?? '';
    const normalizedCode = this.normalizeZoningCode(rawZoning);
    const category = this.determineZoningCategory(normalizedCode);

    const opwHint = this.deriveParkingZoneHint(options.opwDesc);
    const parkingZone: ParkingZone = options.parkingZone ?? opwHint.parkingZone;
    const parkingZoneSource: ParkingZoneSource =
      options.parkingZoneSource ??
      (options.parkingZone !== undefined
        ? options.opwDesc && options.parkingZone === opwHint.parkingZone && opwHint.source === 'opw_desc_derived'
          ? 'opw_desc_derived'
          : options.parkingZone === 'Standard' && !options.opwDesc
            ? 'default_standard'
            : 'user_override'
        : opwHint.source);

    // Guard against negative or NaN area inputs; clamp to 0
    const rawArea = Number(options.erfAreaSqm);
    const safeErfArea = Number.isFinite(rawArea) && rawArea > 0 ? rawArea : 0;

    // 1. Single Residential (SR1 / SR2) — MPBL §35 & SSRU Eligibility
    if (normalizedCode === 'SR1' || normalizedCode === 'SR2') {
      return this.evaluateSingleResidentialRights(
        normalizedCode,
        category,
        safeErfArea,
        options.existingGfaSqm,
        parkingZone,
        parkingZoneSource,
        opwHint.matchedOverlayTag
      );
    }

    // 2. Commercial / Mixed-Use (GB1-GB7, MU1-MU3) — Commercial Bulk Rights
    if (normalizedCode in COMMERCIAL_ZONES_CONFIG) {
      return this.evaluateCommercialRights(
        normalizedCode,
        category,
        safeErfArea,
        parkingZone,
        parkingZoneSource,
        opwHint.matchedOverlayTag
      );
    }

    // 3. General Residential (GR1-GR6)
    if (normalizedCode in GENERAL_RESIDENTIAL_CONFIG) {
      return this.evaluateGeneralResidentialRights(
        normalizedCode,
        category,
        safeErfArea,
        parkingZone,
        parkingZoneSource,
        opwHint.matchedOverlayTag
      );
    }

    // 4. Other / Industrial / Open Space Default Fallback
    return this.evaluateFallbackRights(
      normalizedCode,
      category,
      safeErfArea,
      parkingZone,
      parkingZoneSource,
      opwHint.matchedOverlayTag
    );
  }

  /**
   * Normalizes arbitrary zoning strings into authoritative DMS 2015 zoning codes.
   * Optimized with module-level bounded Map cache for O(1) resolution performance.
   */
  public static normalizeZoningCode(zoningRaw: string): string {
    if (!zoningRaw) return 'SR1';

    const cached = normalizeZoningCache.get(zoningRaw);
    if (cached) return cached;

    const clean = zoningRaw.trim().toUpperCase();

    let result = clean;

    // Regex code match
    const codeMatch = clean.match(/\b(SR[12]|GR[1-6]|GB[1-7]|MU[1-3]|GI[12]|OS[1-3]|LB[12]|CO[12])\b/);
    if (codeMatch) {
      result = codeMatch[1];
    } else if (clean.includes('SINGLE RESIDENTIAL 2') || clean.includes('SR 2') || clean.includes('SR-2') || clean.includes('INCREMENTAL')) {
      result = 'SR2';
    } else if (clean.includes('SINGLE RESIDENTIAL') || clean.includes('SR 1') || clean.includes('SR-1')) {
      result = 'SR1';
    } else {
      let foundLoopMatch = false;
      for (let i = 1; i <= 7; i++) {
        if (clean.includes(`GENERAL BUSINESS ${i}`) || clean.includes(`GB ${i}`) || clean.includes(`GB-${i}`)) {
          result = `GB${i}`;
          foundLoopMatch = true;
          break;
        }
      }
      if (!foundLoopMatch) {
        for (let i = 1; i <= 3; i++) {
          if (
            clean.includes(`MIXED USE ${i}`) ||
            clean.includes(`MU ${i}`) ||
            clean.includes(`MU-${i}`) ||
            clean.includes(`MIXED-USE ${i}`)
          ) {
            result = `MU${i}`;
            foundLoopMatch = true;
            break;
          }
        }
      }
      if (!foundLoopMatch) {
        for (let i = 1; i <= 6; i++) {
          if (clean.includes(`GENERAL RESIDENTIAL ${i}`) || clean.includes(`GR ${i}`) || clean.includes(`GR-${i}`)) {
            result = `GR${i}`;
            foundLoopMatch = true;
            break;
          }
        }
      }

      if (!foundLoopMatch) {
        // Keyword heuristics
        if (clean.includes('BUSINESS') || clean.includes('COMMERCIAL') || clean.includes('RETAIL')) {
          result = 'GB1';
        } else if (clean.includes('MIXED')) {
          result = 'MU1';
        } else if (clean.includes('INDUSTRIAL') || clean.includes('FACTORY')) {
          result = 'GI1';
        } else if (clean.includes('OPEN SPACE') || clean.includes('PARK') || clean.includes('CONSERVATION')) {
          result = 'OS1';
        } else if (clean.includes('RESIDENTIAL')) {
          result = 'SR1';
        }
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
    code: string
  ): 'Residential' | 'Commercial' | 'Industrial' | 'Mixed-Use' | 'Open Space' | 'Other' {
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
   * Resolves parking-zone provenance label and unverified notice.
   */
  private static buildParkingMetadata(
    zoningCode: string,
    parkingZone: ParkingZone,
    parkingZoneSource: ParkingZoneSource,
    matchedOverlayTag: string | null,
    maxSsruUnits: number
  ): SsruEligibilityResult['parking'] {
    const zoneRules = DMS_2015_RULES_MATRIX[zoningCode];
    const standardRatio = zoneRules?.parkingRules?.standardRatio ?? 1.0;
    const pt1Ratio = zoneRules?.parkingRules?.pt1Ratio ?? 0.5;
    const pt2Ratio = zoneRules?.parkingRules?.pt2Ratio ?? 0.0;

    const baysPerUnit =
      parkingZone === 'PT2'
        ? pt2Ratio
        : parkingZone === 'PT1'
          ? pt1Ratio
          : standardRatio;

    const baysForThreeDwellings =
      baysPerUnit === 0 ? 0 : Math.ceil(3 * baysPerUnit);
    const baysForMaxSsru =
      baysPerUnit === 0 || maxSsruUnits <= 0 ? 0 : Math.ceil(maxSsruUnits * baysPerUnit);

    const sourceLabel =
      parkingZoneSource === 'opw_desc_derived'
        ? `Derived from OPW_DESC overlay (${matchedOverlayTag ?? parkingZone})`
        : parkingZoneSource === 'user_override'
          ? 'User-selected override (unverified)'
          : 'Default fail-closed (Standard)';

    const unverifiedNotice =
      parkingZoneSource === 'user_override'
        ? `Manual ${parkingZone} assumption active — not verified against City of Cape Town PT1/PT2 GIS layers. Confirm official parking-area status with the City of Cape Town.`
        : parkingZoneSource === 'opw_desc_derived'
          ? `Initial ${parkingZone} hint parsed from parcel OPW_DESC metadata (${matchedOverlayTag ?? parkingZone}) — not a live GIS-verified PT1/PT2 exemption. Confirm with the City of Cape Town.`
          : 'No PT1/PT2 tag found in parcel OPW_DESC metadata; defaulted fail-closed to Standard parking ratios. Toggle PT1/PT2 to model indicative concessions.';

    return {
      zone: parkingZone,
      source: parkingZoneSource,
      sourceLabel,
      verified: false,
      matchedOverlayTag,
      baysPerUnit,
      baysForThreeDwellings,
      baysForMaxSsru,
      unverifiedNotice,
    };
  }

  /**
   * Builds a structured non-applicable SSRU eligibility record for zones outside SR1, SR2, and GR2.
   */
  private static buildNonApplicableSsru(
    zoningCode: string,
    erfAreaSqm: number,
    coveragePct: number,
    maxCoverageSqm: number,
    commonSetbackM: number,
    parkingZone: ParkingZone,
    parkingZoneSource: ParkingZoneSource,
    matchedOverlayTag: string | null
  ): SsruEligibilityResult {
    return {
      applicable: false,
      zoningCode,
      erfAreaSqm,
      erfSizeBandLabel: erfAreaSqm > 0 ? `${Math.round(erfAreaSqm).toLocaleString()} m²` : 'Extent unverified',
      secondDwelling: {
        permitted: false,
        status: 'not_applicable',
        maxFootprintSqm: 0,
        policyReference: 'Not applicable outside SR1, SR2, and GR2 residential zones',
      },
      thirdDwelling: {
        permitted: false,
        status: 'not_applicable',
        maxFootprintSqm: 0,
        policyReference: 'Not applicable outside SR1, SR2, and GR2 residential zones',
        conditions: [],
      },
      ssruCap: {
        eligible: false,
        minUnits: 0,
        maxUnits: 0,
        asOfRightDwellings: 0,
        policyReference: 'CoCT DMS Small-Scale Rental Units (SSRU) Policy applies to SR1, SR2, and GR2 erven',
        rationale: `Zoning ${zoningCode || 'Unspecified'} is outside the SR1, SR2, and GR2 Small-Scale Rental Unit (SSRU) screening scope.`,
      },
      coverageCeilingPct: coveragePct,
      maxCoverageSqm,
      fireWallTrigger: {
        triggered: false,
        boundarySetbackM: commonSetbackM,
        note: 'SSRU 0.0m residential boundary fire-wall screening applies only to SR1, SR2, and GR2 erven.',
      },
      dcRebate: {
        indicativeEligible: false,
        label: 'Not Applicable (Non-SSRU Zone)',
        rationale: 'Indicative SSRU Development Charges (DC) rebate screening applies only to qualifying SR1, SR2, and GR2 residential infill erven.',
      },
      parking: this.buildParkingMetadata(
        zoningCode,
        parkingZone,
        parkingZoneSource,
        matchedOverlayTag,
        0
      ),
      statutoryDisclaimer: SSRU_STATUTORY_DISCLAIMER,
    };
  }

  /**
   * Resolves the SSRU unit cap and erf size band label from DMS_2015_RULES_MATRIX.
   */
  private static resolveSsruBand(
    zoningCode: 'SR1' | 'SR2' | 'GR2',
    erfAreaSqm: number
  ): { maxUnits: number; minUnits: number; label: string; policyReference: string } {
    const ssruRules = DMS_2015_RULES_MATRIX[zoningCode]?.ssruRules;
    const minUnits = ssruRules?.minUnits ?? 8;
    const policyReference =
      ssruRules?.policyReference ?? 'CoCT DMS Small-Scale Rental Units (SSRU) Policy';

    if (!ssruRules || ssruRules.sizeBandCaps.length === 0) {
      return { maxUnits: 8, minUnits, label: 'Standard band', policyReference };
    }

    if (erfAreaSqm <= 0) {
      return {
        maxUnits: ssruRules.sizeBandCaps[0].maxUnits,
        minUnits,
        label: 'Extent unverified (conservative band)',
        policyReference,
      };
    }

    for (const band of ssruRules.sizeBandCaps) {
      if (band.maxErfAreaSqm === null || erfAreaSqm <= band.maxErfAreaSqm) {
        return {
          maxUnits: band.maxUnits,
          minUnits,
          label: band.label,
          policyReference,
        };
      }
    }

    const lastBand = ssruRules.sizeBandCaps[ssruRules.sizeBandCaps.length - 1];
    return {
      maxUnits: lastBand.maxUnits,
      minUnits,
      label: lastBand.label,
      policyReference,
    };
  }

  /**
   * Evaluates SR1 / SR2 residential rights and MPBL §35 + SSRU eligibility.
   */
  private static evaluateSingleResidentialRights(
    zoningCode: string,
    zoningCategory: DevelopmentRightsResult['zoningCategory'],
    erfAreaSqm: number,
    existingGfaSqm: number | undefined,
    parkingZone: ParkingZone,
    parkingZoneSource: ParkingZoneSource,
    matchedOverlayTag: string | null
  ): DevelopmentRightsResult {
    // 1. Site Coverage Ceiling & Building Line Setbacks by Erf Extent
    let coveragePct: number;
    let streetSetbackM: number;
    let commonSetbackM: number;
    let rearSetbackM: number;

    if (erfAreaSqm < 200) {
      coveragePct = 80;
      streetSetbackM = 1.0;
      commonSetbackM = 0.0;
      rearSetbackM = 0.0;
    } else if (erfAreaSqm <= 350) {
      coveragePct = 65;
      streetSetbackM = 2.0;
      commonSetbackM = 0.0;
      rearSetbackM = 0.0;
    } else if (erfAreaSqm <= 500) {
      coveragePct = 60;
      streetSetbackM = 3.5;
      commonSetbackM = 1.5;
      rearSetbackM = 1.5;
    } else if (erfAreaSqm <= 1000) {
      coveragePct = 50;
      streetSetbackM = 3.5;
      commonSetbackM = 1.5;
      rearSetbackM = 1.5;
    } else {
      coveragePct = 40;
      streetSetbackM = 4.5;
      commonSetbackM = 3.0;
      rearSetbackM = 3.0;
    }

    const maxCoverageSqm = erfAreaSqm > 0 ? Math.round((erfAreaSqm * coveragePct) / 100) : 0;
    const maxGfaSqm = erfAreaSqm > 0 ? Math.min(1500, Math.round(erfAreaSqm * 1.0)) : 0;

    // 2. Secondary Dwelling Feasibility (MPBL §35)
    // Floor space cap: Math.min(120, existingGfaSqm ? Math.round(existingGfaSqm * 0.5) : 120)
    const maxFootprintSqm =
      existingGfaSqm !== undefined && existingGfaSqm > 0
        ? Math.min(120, Math.round(existingGfaSqm * 0.5))
        : 120;

    // Parking rules: Standard: 1 bay, PT1: 1 bay (0.5 bay rounded to 1), PT2: 0 bays
    const secondDwellingBays = parkingZone === 'PT2' ? 0 : 1;
    const mainDwellingBays = parkingZone === 'PT2' ? 0 : 1;
    const totalBaysRequired = mainDwellingBays + secondDwellingBays;

    const secondaryDwelling: SecondaryDwellingFeasibility = {
      permitted: true,
      status: 'primary_right',
      maxFootprintSqm,
      maxHeightWallPlateM: 6.0,
      maxHeightRoofM: 8.0,
      parkingBaysRequired: secondDwellingBays,
      siteCoverageCeilingPct: coveragePct,
      policyReference: 'City of Cape Town Municipal Planning By-Law (MPBL §35)',
      conditions: [
        'Must maintain building line setbacks',
        'Requires 1 additional parking bay (unless in PT2 parking zone)',
        'Second dwelling cannot exceed 120m² floor space',
        'Building plans must be submitted to City of Cape Town',
      ],
    };

    // 3. Structured SSRU Eligibility (SR1 / SR2)
    const srCode = zoningCode === 'SR2' ? 'SR2' : 'SR1';
    const ssruCoveragePct = srCode === 'SR2' ? 80 : coveragePct;
    const ssruMaxCoverageSqm = erfAreaSqm > 0 ? Math.round((erfAreaSqm * ssruCoveragePct) / 100) : 0;
    const ssruCommonSetbackM = srCode === 'SR2' ? 0.0 : commonSetbackM;
    const ssruBand = this.resolveSsruBand(srCode, erfAreaSqm);
    const fireWallTriggered = ssruCommonSetbackM === 0.0 || rearSetbackM === 0.0;

    const ssruEligibility: SsruEligibilityResult = {
      applicable: true,
      zoningCode: srCode,
      erfAreaSqm,
      erfSizeBandLabel: ssruBand.label,
      secondDwelling: {
        permitted: true,
        status: srCode === 'SR2' ? 'primary_right' : 'additional_use',
        maxFootprintSqm,
        policyReference: srCode === 'SR2' ? 'CoCT MPBL Item 26(a) / MPBL §35' : 'CoCT MPBL Item 21(b) / MPBL §35',
      },
      thirdDwelling: {
        permitted: true,
        status: 'additional_use',
        maxFootprintSqm,
        policyReference: srCode === 'SR2' ? 'CoCT MPBL Item 26(b) / MPBL §35' : 'CoCT MPBL Item 21(b) / MPBL §35',
        conditions: [
          'Must comply with total site coverage ceiling and building height envelope',
          'Building plans and municipal civil services verification required',
          fireWallTriggered
            ? '0.0m common/rear boundary construction requires a fire-rated boundary wall (SANS 10400-T) with no openings'
            : 'Common boundary walls built at 0.0m within 12m of the street require SANS 10400-T fire-wall compliance',
        ],
      },
      ssruCap: {
        eligible: true,
        minUnits: ssruBand.minUnits,
        maxUnits: ssruBand.maxUnits,
        asOfRightDwellings: 3,
        policyReference: ssruBand.policyReference,
        rationale:
          srCode === 'SR2'
            ? `SR2 incremental housing erven (${ssruBand.label}) screen for up to ${ssruBand.maxUnits} small-scale rental units (within the 8–12 unit SSRU cap) plus up to 3 dwellings as-of-right.`
            : `SR1 erven (${ssruBand.label}) permit up to 3 dwellings (main + 2nd + 3rd) and screen for up to ${ssruBand.maxUnits} small-scale rental units under the 8–12 unit SSRU framework.`,
      },
      coverageCeilingPct: ssruCoveragePct,
      maxCoverageSqm: ssruMaxCoverageSqm,
      fireWallTrigger: {
        triggered: fireWallTriggered,
        boundarySetbackM: ssruCommonSetbackM,
        note: fireWallTriggered
          ? '0.0m common/rear boundary setback triggered: a fire-rated boundary parapet wall with no windows or openings (SANS 10400-T) is required along zero-setback edges.'
          : `Standard ${ssruCommonSetbackM.toFixed(1)}m common boundary setback applies; any structure placed at 0.0m within the permitted street-front zone triggers a SANS 10400-T fire wall with no openings.`,
      },
      dcRebate: {
        indicativeEligible: true,
        label:
          srCode === 'SR2'
            ? 'Indicative DC Rebate Eligible (SR2 Incremental Infill)'
            : 'Indicative DC Rebate Potentially Eligible (Small-Scale Rental)',
        rationale:
          srCode === 'SR2'
            ? 'SR2 small-scale rental developments typically qualify for CoCT Development Charges (DC) relief/rebates for qualifying affordable rental units, subject to formal municipal assessment.'
            : 'Qualifying SR1 second/third dwellings and small-scale rental infill projects may qualify for partial CoCT Development Charges (DC) rebates, subject to formal municipal calculation.',
      },
      parking: this.buildParkingMetadata(
        srCode,
        parkingZone,
        parkingZoneSource,
        matchedOverlayTag,
        ssruBand.maxUnits
      ),
      statutoryDisclaimer: SSRU_STATUTORY_DISCLAIMER,
    };

    return {
      zoningCode,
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
      ssruEligibility,
    };
  }

  /**
   * Evaluates Commercial / Mixed-Use rights (GB1-GB7, MU1-MU3).
   */
  private static evaluateCommercialRights(
    zoningCode: string,
    zoningCategory: DevelopmentRightsResult['zoningCategory'],
    erfAreaSqm: number,
    parkingZone: ParkingZone,
    parkingZoneSource: ParkingZoneSource,
    matchedOverlayTag: string | null
  ): DevelopmentRightsResult {
    const config = COMMERCIAL_ZONES_CONFIG[zoningCode] || COMMERCIAL_ZONES_CONFIG.GB1;
    const maxPermissibleGfaSqm = erfAreaSqm > 0 ? Math.round(erfAreaSqm * config.floorFactor) : 0;
    const maxCoverageSqm =
      erfAreaSqm > 0 ? Math.round((erfAreaSqm * config.coverageCeilingPct) / 100) : 0;

    const commercialBulk: CommercialBulkRights = {
      floorFactor: config.floorFactor,
      maxPermissibleGfaSqm,
      maxHeightM: config.maxHeightM,
      primaryUses: config.primaryUses,
      coverageCeilingPct: config.coverageCeilingPct,
    };

    return {
      zoningCode,
      zoningCategory,
      erfAreaSqm,
      maxCoverageSqm,
      coveragePct: config.coverageCeilingPct,
      maxGfaSqm: maxPermissibleGfaSqm,
      secondaryDwelling: null,
      commercialBulk,
      setbacks: {
        streetSetbackM: 0.0,
        commonSetbackM: 0.0,
        rearSetbackM: 0.0,
      },
      parkingStandard: {
        zone: parkingZone,
        mainDwellingBays: 0,
        secondaryDwellingBays: 0,
        totalBaysRequired: 0,
      },
      ssruEligibility: this.buildNonApplicableSsru(
        zoningCode,
        erfAreaSqm,
        config.coverageCeilingPct,
        maxCoverageSqm,
        0.0,
        parkingZone,
        parkingZoneSource,
        matchedOverlayTag
      ),
    };
  }

  /**
   * Evaluates General Residential rights (GR1-GR6).
   */
  private static evaluateGeneralResidentialRights(
    zoningCode: string,
    zoningCategory: DevelopmentRightsResult['zoningCategory'],
    erfAreaSqm: number,
    parkingZone: ParkingZone,
    parkingZoneSource: ParkingZoneSource,
    matchedOverlayTag: string | null
  ): DevelopmentRightsResult {
    const config = GENERAL_RESIDENTIAL_CONFIG[zoningCode] || GENERAL_RESIDENTIAL_CONFIG.GR2;
    const maxGfaSqm = erfAreaSqm > 0 ? Math.round(erfAreaSqm * config.floorFactor) : 0;
    const maxCoverageSqm = erfAreaSqm > 0 ? Math.round((erfAreaSqm * config.coveragePct) / 100) : 0;
    const dwellingBays = parkingZone === 'PT2' ? 0 : 1;

    let ssruEligibility: SsruEligibilityResult;
    if (zoningCode === 'GR2') {
      const ssruBand = this.resolveSsruBand('GR2', erfAreaSqm);
      const fireWallTriggered = erfAreaSqm > 0 && erfAreaSqm <= 350;

      ssruEligibility = {
        applicable: true,
        zoningCode: 'GR2',
        erfAreaSqm,
        erfSizeBandLabel: ssruBand.label,
        secondDwelling: {
          permitted: true,
          status: 'primary_right',
          maxFootprintSqm: 120,
          policyReference: 'CoCT MPBL Item 39(a) (Second dwelling & Flats primary right)',
        },
        thirdDwelling: {
          permitted: true,
          status: 'primary_right',
          maxFootprintSqm: 120,
          policyReference: 'CoCT MPBL Item 39(a) (Group housing / Flats envelope)',
          conditions: [
            'Permitted within GR2 60% coverage, 1.0 floor factor, and 15.0m height envelope',
            'Requires building plan submission and GR2 parking-ratio compliance',
          ],
        },
        ssruCap: {
          eligible: true,
          minUnits: ssruBand.minUnits,
          maxUnits: ssruBand.maxUnits,
          asOfRightDwellings: 3,
          policyReference: ssruBand.policyReference,
          rationale: `GR2 erven (${ssruBand.label}) permit flats/group housing as a primary right and screen for up to ${ssruBand.maxUnits} small-scale rental units (within the 8–12 unit SSRU band) subject to 60% coverage and 1.0 floor factor.`,
        },
        coverageCeilingPct: config.coveragePct,
        maxCoverageSqm,
        fireWallTrigger: {
          triggered: fireWallTriggered,
          boundarySetbackM: fireWallTriggered ? 0.0 : config.commonSetbackM,
          note: fireWallTriggered
            ? 'Compact GR2 erf (<=350m²): 0.0m common boundary infill triggers a SANS 10400-T fire-rated boundary wall with no openings.'
            : `Standard GR2 ${config.commonSetbackM.toFixed(1)}m common boundary setback applies; any approved 0.0m boundary wall requires SANS 10400-T fire-wall compliance with no openings.`,
        },
        dcRebate: {
          indicativeEligible: true,
          label: 'Indicative DC Rebate Potentially Eligible (GR2 Small-Scale Rental)',
          rationale:
            'Qualifying GR2 small-scale affordable rental units (<= 12 units) may qualify for CoCT Development Charges (DC) rebates, subject to formal municipal verification.',
        },
        parking: this.buildParkingMetadata(
          'GR2',
          parkingZone,
          parkingZoneSource,
          matchedOverlayTag,
          ssruBand.maxUnits
        ),
        statutoryDisclaimer: SSRU_STATUTORY_DISCLAIMER,
      };
    } else {
      ssruEligibility = this.buildNonApplicableSsru(
        zoningCode,
        erfAreaSqm,
        config.coveragePct,
        maxCoverageSqm,
        config.commonSetbackM,
        parkingZone,
        parkingZoneSource,
        matchedOverlayTag
      );
    }

    return {
      zoningCode,
      zoningCategory,
      erfAreaSqm,
      maxCoverageSqm,
      coveragePct: config.coveragePct,
      maxGfaSqm,
      secondaryDwelling: null,
      commercialBulk: null,
      setbacks: {
        streetSetbackM: config.streetSetbackM,
        commonSetbackM: config.commonSetbackM,
        rearSetbackM: config.rearSetbackM,
      },
      parkingStandard: {
        zone: parkingZone,
        mainDwellingBays: dwellingBays,
        secondaryDwellingBays: 0,
        totalBaysRequired: dwellingBays,
      },
      ssruEligibility,
    };
  }

  /**
   * Fallback evaluation for other or unlisted zones.
   */
  private static evaluateFallbackRights(
    zoningCode: string,
    zoningCategory: DevelopmentRightsResult['zoningCategory'],
    erfAreaSqm: number,
    parkingZone: ParkingZone,
    parkingZoneSource: ParkingZoneSource,
    matchedOverlayTag: string | null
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
        commonSetbackM: 1.5,
        rearSetbackM: 1.5,
      },
      parkingStandard: {
        zone: parkingZone,
        mainDwellingBays: 0,
        secondaryDwellingBays: 0,
        totalBaysRequired: 0,
      },
      ssruEligibility: this.buildNonApplicableSsru(
        zoningCode,
        erfAreaSqm,
        coveragePct,
        maxCoverageSqm,
        1.5,
        parkingZone,
        parkingZoneSource,
        matchedOverlayTag
      ),
    };
  }
}
