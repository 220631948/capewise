/**
 * ============================================================
 * FILE: src/services/commercial/dossierCatalog.ts
 * PURPOSE:
 *   Canonical pure domain catalog for CapeWise commercial parcel
 *   dossier SKUs (TIER_1_FACTUAL, TIER_2_FEASIBILITY, TIER_3_LIQUOR_SITING).
 *
 * RESPONSIBILITIES:
 *   - Define canonical DossierProfile union and exhaustive SKU catalog
 *   - Store authoritative ZAR base prices (199, 450, 550), SARS Section 20
 *     invoice line-item labels, library badge labels, and lowercase search
 *     keywords in one shared module
 *   - Provide pure profile parsing, lookup, and search-matching helpers
 *     usable by both Node server routes and Vite browser bundles
 *
 * ARCHITECTURE ROLE:
 *   Pure domain module with zero runtime I/O, zero React imports, and
 *   zero third-party SDK dependencies (mirrors src/services/billing/planCatalog.ts).
 *
 * KEY ELEMENTS:
 *   - DossierProfile, VALID_DOSSIER_PROFILES, DossierSkuDefinition
 *   - DOSSIER_SKU_CATALOG
 *   - isDossierProfile, parseDossierProfile, getDossierSku, resolveDossierSku
 *   - matchesDossierProfileSearch
 *
 * DEPENDENCIES:
 *   - None (zero external dependencies)
 *
 * DATA FLOW:
 *   Input: Raw or typed DossierProfile identifier and/or user search query
 *   Output: Authoritative DossierSkuDefinition, parsed DossierProfile, or match boolean
 *
 * CHANGE NOTES:
 *   - 2027-01-02: Initial canonical commercial dossier SKU catalog centralizing
 *     Tier 1 (R199), Tier 2 (R450), and Tier 3 WCLA Liquor Siting (R550).
 * ============================================================
 */

export type DossierProfile = 'TIER_1_FACTUAL' | 'TIER_2_FEASIBILITY' | 'TIER_3_LIQUOR_SITING';

export const VALID_DOSSIER_PROFILES: readonly DossierProfile[] = [
  'TIER_1_FACTUAL',
  'TIER_2_FEASIBILITY',
  'TIER_3_LIQUOR_SITING',
] as const;

export interface DossierSkuDefinition {
  id: DossierProfile;
  basePriceZar: number;
  invoiceLineItemLabel: string;
  libraryBadgeLabel: string;
  searchKeywords: readonly string[];
}

export const DOSSIER_SKU_CATALOG: Readonly<Record<DossierProfile, DossierSkuDefinition>> = {
  TIER_1_FACTUAL: {
    id: 'TIER_1_FACTUAL',
    basePriceZar: 199,
    invoiceLineItemLabel: 'CapeWise Factual Snapshot Dossier (Tier 1)',
    libraryBadgeLabel: 'Tier 1 Factual',
    searchKeywords: ['tier 1', 'tier 1 factual', 'factual', 'snapshot'],
  },
  TIER_2_FEASIBILITY: {
    id: 'TIER_2_FEASIBILITY',
    basePriceZar: 450,
    invoiceLineItemLabel: 'CapeWise Feasibility Dossier (Tier 2)',
    libraryBadgeLabel: 'Tier 2 Feasibility',
    searchKeywords: ['tier 2', 'tier 2 feasibility', 'feasibility'],
  },
  TIER_3_LIQUOR_SITING: {
    id: 'TIER_3_LIQUOR_SITING',
    basePriceZar: 550,
    invoiceLineItemLabel: 'CapeWise WCLA Liquor Siting Dossier (Tier 3)',
    libraryBadgeLabel: 'WCLA Liquor Siting',
    searchKeywords: [
      'tier 3',
      'tier 3 liquor',
      'wcla',
      'liquor',
      'liquor siting',
      'wcla liquor siting',
    ],
  },
};

export function isDossierProfile(raw: unknown): raw is DossierProfile {
  return (
    typeof raw === 'string' &&
    (VALID_DOSSIER_PROFILES as readonly string[]).includes(raw)
  );
}

/**
 * Parse an unknown value into a valid DossierProfile without silently
 * defaulting unknown values to Tier 1. Returns `undefined` if invalid.
 */
export function parseDossierProfile(raw: unknown): DossierProfile | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return isDossierProfile(trimmed) ? trimmed : undefined;
}

/**
 * Exhaustive lookup for a known DossierProfile.
 */
export function getDossierSku(profile: DossierProfile): DossierSkuDefinition {
  return DOSSIER_SKU_CATALOG[profile];
}

/**
 * Resolve a DossierSkuDefinition from an unknown profile value.
 * Falls back to TIER_1_FACTUAL only when the input is absent or unrecognized.
 */
export function resolveDossierSku(
  raw: unknown,
  fallback: DossierProfile = 'TIER_1_FACTUAL'
): DossierSkuDefinition {
  const parsed = parseDossierProfile(raw);
  return DOSSIER_SKU_CATALOG[parsed ?? fallback];
}

/**
 * Match a lowercase search query against a dossier profile's canonical
 * search keywords and library badge label.
 */
export function matchesDossierProfileSearch(profile: unknown, query: string): boolean {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return true;
  const sku = resolveDossierSku(profile);
  return (
    sku.libraryBadgeLabel.toLowerCase().includes(normalized) ||
    sku.searchKeywords.some((keyword) => keyword.includes(normalized))
  );
}
