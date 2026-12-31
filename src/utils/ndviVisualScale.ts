/**
 * ============================================================
 * FILE: src/utils/ndviVisualScale.ts
 * PURPOSE:
 *   Canonical NDVI visual classification and design-token mapping shared across
 *   Earth Observation UI components (PropertySpatialContextCard,
 *   EnvironmentalSummaryCard). Thresholds mirror classifyCanopyHealth in
 *   src/services/geospatialProviders/StacSentinelProvider.ts.
 *
 * RESPONSIBILITIES:
 *   - Map numeric NDVI scores onto canonical canopy vigor tiers (>0.5, >=0.3, >=0.1, <0.1)
 *   - Return compliant Tailwind v4 semantic state token classes (no raw hex)
 *   - Provide consistent unavailable styling when NDVI is null or non-finite
 *
 * ARCHITECTURE ROLE:
 *   Pure browser-safe leaf utility consumed by map and area environmental cards.
 *
 * KEY ELEMENTS:
 *   - NdviTier, NdviVisualTokens
 *   - getNdviTier(ndvi)
 *   - getNdviVisualTokens(ndvi)
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript)
 *
 * DATA FLOW:
 *   Input: measured NDVI number or null/undefined
 *   Output: tier, human label, and semantic Tailwind text/bar/badge classes
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Created to unify conflicting NDVI color thresholds across
 *     PropertySpatialContextCard and EnvironmentalSummaryCard.
 *
 * AI AGENT NOTES:
 *   - Keep breakpoints strictly synchronized with classifyCanopyHealth in
 *     src/services/geospatialProviders/StacSentinelProvider.ts.
 * ============================================================
 */

export type NdviTier = 'EXCELLENT' | 'MODERATE' | 'SPARSE' | 'DEGRADED';

export interface NdviVisualTokens {
  tier: NdviTier | null;
  label: string;
  textClass: string;
  barClass: string;
  badgeClass: string;
}

/**
 * Classifies a measured NDVI value using the canonical StacSentinelProvider
 * breakpoints (> 0.5, >= 0.3, >= 0.1, < 0.1).
 */
export function getNdviTier(ndvi: number): NdviTier {
  if (ndvi > 0.5) return 'EXCELLENT';
  if (ndvi >= 0.3) return 'MODERATE';
  if (ndvi >= 0.1) return 'SPARSE';
  return 'DEGRADED';
}

/**
 * Returns unified semantic design-token classes and labels for a measured NDVI
 * score or an unavailable/unmeasured state.
 */
export function getNdviVisualTokens(ndvi: number | null | undefined): NdviVisualTokens {
  if (typeof ndvi !== 'number' || !Number.isFinite(ndvi)) {
    return {
      tier: null,
      label: 'Unavailable',
      textClass: 'text-fg-secondary',
      barClass: 'bg-surface-300',
      badgeClass: 'bg-surface-200 text-surface-700',
    };
  }

  const tier = getNdviTier(ndvi);
  if (tier === 'EXCELLENT') {
    return {
      tier,
      label: 'Dense Canopy',
      textClass: 'text-state-success',
      barClass: 'bg-state-success',
      badgeClass: 'bg-state-success/15 text-state-success',
    };
  }
  if (tier === 'MODERATE') {
    return {
      tier,
      label: 'Moderate',
      textClass: 'text-state-info',
      barClass: 'bg-state-info',
      badgeClass: 'bg-state-info/15 text-state-info',
    };
  }
  if (tier === 'SPARSE') {
    return {
      tier,
      label: 'Sparse',
      textClass: 'text-state-warning',
      barClass: 'bg-state-warning',
      badgeClass: 'bg-state-warning/15 text-state-warning',
    };
  }
  return {
    tier,
    label: 'Degraded',
    textClass: 'text-state-error',
    barClass: 'bg-state-error',
    badgeClass: 'bg-state-error/15 text-state-error',
  };
}
