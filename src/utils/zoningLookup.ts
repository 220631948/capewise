/**
 * ============================================================
 * FILE: src/utils/zoningLookup.ts
 * PURPOSE:
 *   Thin adapter projecting canonical City of Cape Town Development
 *   Management Scheme (DMS) rules from DmsScheduleRepository into the
 *   ZoningRestrictionDetails profile consumed by property popups,
 *   zoning pickers, site assembly, and PDF property reports.
 *
 * RESPONSIBILITIES:
 *   - Project all 23 canonical CoCT MPBL Schedule 3 base zones from
 *     DmsScheduleRepository without duplicating static bulk tables
 *   - Export COCT_DMS_ZONING_OPTIONS for structured zoning pickers
 *   - Resolve zoning codes (including 2025-10-01 R1/R2 aliases) and
 *     descriptive strings via getZoningDetails()
 *
 * ARCHITECTURE ROLE:
 *   Adapter over src/services/permitwise/DmsScheduleRepository.ts
 *   preserving the ZoningRestrictionDetails and ZoningCodeOption contracts.
 *
 * KEY ELEMENTS:
 *   - ZoningRestrictionDetails, ZoningCodeOption interfaces
 *   - COCT_DMS_ZONING_OPTIONS list
 *   - getZoningDetails()
 *
 * DEPENDENCIES:
 *   - @/services/permitwise/DmsScheduleRepository
 *   - @/services/permitwise/dms2015RulesMatrix
 *
 * DATA FLOW:
 *   Input:
 *     zoningRaw: string (code, R1/R2 alias, or descriptive name)
 *   Output:
 *     ZoningRestrictionDetails projected from canonical DmsScheduleRepository
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Exported COCT_DMS_ZONING_OPTIONS and ZoningCodeOption for structured zoning pickers.
 *   - 2026-12-28: Refactored to derive all zoning parameters from canonical DmsScheduleRepository.
 *
 * AI AGENT NOTES:
 *   - Never reintroduce hardcoded FAR, height, coverage, or setback tables here.
 *   - All outputs are advisory decision-support, not certified zoning certificates.
 * ============================================================
 */

import { defaultDmsScheduleRepository } from '@/services/permitwise/DmsScheduleRepository';
import type { DmsZoneRules } from '@/services/permitwise/dms2015RulesMatrix';

export interface ZoningRestrictionDetails {
  code: string;
  name: string;
  category:
    | 'Residential'
    | 'Commercial'
    | 'Mixed Use'
    | 'Industrial'
    | 'Community'
    | 'Open Space'
    | 'Transport'
    | 'Other';
  primaryUses: string[];
  consentUses: string[];
  maxHeight: string;
  maxCoverage: string;
  far: string; // Floor Area Ratio
  setbacks: {
    street: string;
    side: string;
    rear: string;
  };
  restrictionsSummary: string[];
  developmentOpportunityScore: number; // 0 - 100
}

function mapCategory(
  category: DmsZoneRules['category']
): ZoningRestrictionDetails['category'] {
  switch (category) {
    case 'RESIDENTIAL':
      return 'Residential';
    case 'COMMERCIAL':
      return 'Commercial';
    case 'MIXED_USE':
      return 'Mixed Use';
    case 'INDUSTRIAL':
      return 'Industrial';
    case 'COMMUNITY':
      return 'Community';
    case 'OPEN_SPACE':
      return 'Open Space';
    default:
      return 'Other';
  }
}

function formatFar(floorFactor: number): string {
  return Number.isInteger(floorFactor) ? floorFactor.toFixed(1) : String(floorFactor);
}

function formatHeight(rules: DmsZoneRules): string {
  if (rules.maxHeightM === rules.maxHeightRoofM) {
    return `${rules.maxHeightM.toFixed(1)}m to top of roof`;
  }
  return `${rules.maxHeightM.toFixed(1)}m to wall plate, ${rules.maxHeightRoofM.toFixed(1)}m to top of roof`;
}

function projectZoneToDetails(rules: DmsZoneRules): ZoningRestrictionDetails {
  return {
    code: rules.code,
    name: rules.name,
    category: mapCategory(rules.category),
    primaryUses: rules.primaryUses.map((u) => u.useName),
    consentUses: rules.consentUses.map((u) => u.useName),
    maxHeight: formatHeight(rules),
    maxCoverage: rules.coverageDescription,
    far: formatFar(rules.maxFloorFactor),
    setbacks: {
      street: rules.setbackDescriptions.street,
      side: rules.setbackDescriptions.commonBoundary,
      rear: rules.setbackDescriptions.rear,
    },
    restrictionsSummary: [...rules.restrictionsSummary],
    developmentOpportunityScore: rules.developmentOpportunityScore,
  };
}

const ZONING_DATABASE: Record<string, ZoningRestrictionDetails> = Object.fromEntries(
  defaultDmsScheduleRepository.getAllZones().map((rules) => [
    rules.code,
    projectZoneToDetails(rules),
  ])
);

const ZONING_KEYS = Object.keys(ZONING_DATABASE);

export interface ZoningCodeOption {
  code: string;
  name: string;
  category: ZoningRestrictionDetails['category'];
}

export const COCT_DMS_ZONING_OPTIONS: readonly ZoningCodeOption[] = ZONING_KEYS.map((key) => {
  const entry = ZONING_DATABASE[key];
  return {
    code: entry.code,
    name: entry.name,
    category: entry.category,
  };
});

// Bounded Map cache for O(1) zoning detail lookup during repeated spatial/property evaluations
const CACHE_LIMIT = 500;
const zoningLookupCache = new Map<string, ZoningRestrictionDetails>();

/**
 * Resolves City of Cape Town advisory DMS zoning details from any zoning string,
 * canonical code, or R1/R2 alias via the canonical DmsScheduleRepository.
 */
export function getZoningDetails(zoningRaw?: string): ZoningRestrictionDetails {
  if (!zoningRaw) {
    return ZONING_DATABASE.SR1;
  }

  const cached = zoningLookupCache.get(zoningRaw);
  if (cached) {
    return cached;
  }

  const str = zoningRaw.toUpperCase().trim();
  let result: ZoningRestrictionDetails | undefined;

  // 1. Canonical repository normalization (covers all 23 zones + R1/R2 aliases)
  const canonicalCode = defaultDmsScheduleRepository.normalizeCode(str);
  if (canonicalCode && ZONING_DATABASE[canonicalCode]) {
    result = ZONING_DATABASE[canonicalCode];
  }

  if (!result) {
    // 2. Descriptive keyword fallback checks
    if (str.includes('BUSINESS') || str.includes('RETAIL') || str.includes('COMMERCIAL')) {
      result = ZONING_DATABASE.GB1;
    } else if (str.includes('MIXED')) {
      result = ZONING_DATABASE.MU1;
    } else if (str.includes('FLAT') || str.includes('APARTMENT') || str.includes('GENERAL RES')) {
      result = ZONING_DATABASE.GR2;
    } else if (str.includes('INDUSTRIAL') || str.includes('FACTORY')) {
      result = ZONING_DATABASE.GI1;
    } else if (str.includes('SCHOOL') || str.includes('COMMUNITY') || str.includes('CIVIC')) {
      result = ZONING_DATABASE.CO1;
    } else if (str.includes('PARK') || str.includes('OPEN SPACE') || str.includes('CONSERVATION')) {
      result = ZONING_DATABASE.OS1;
    } else {
      // Explicit unsupported-zone advisory fallback preserving caller code
      result = {
        ...ZONING_DATABASE.SR1,
        name: zoningRaw.length > 3 ? zoningRaw : `Zoning Code (${zoningRaw})`,
        code: str.slice(0, 6) || 'SR1',
      };
    }
  }

  if (zoningLookupCache.size >= CACHE_LIMIT) {
    zoningLookupCache.clear();
  }
  zoningLookupCache.set(zoningRaw, result);

  return result;
}
