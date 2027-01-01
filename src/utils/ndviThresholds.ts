/**
 * ============================================================
 * FILE: src/utils/ndviThresholds.ts
 * PURPOSE:
 *   Canonical frontend NDVI classification thresholds, labels, and semantic
 *   design-token styling aligned with StacSentinelProvider.classifyCanopyHealth().
 *
 * RESPONSIBILITIES:
 *   - Enforce a single NDVI tier scale across all EO UI cards:
 *       > 0.5  -> EXCELLENT (Dense Canopy)
 *       >= 0.3 -> MODERATE (Moderate Greenery)
 *       >= 0.1 -> SPARSE (Sparse Vegetation)
 *       < 0.1  -> DEGRADED (Built Surface / Bare Ground)
 *   - Format signed NDVI values without "+-" prefixes or "-0.00".
 *
 * ARCHITECTURE ROLE:
 *   Pure browser-safe utility consumed by NdviVegetationCard,
 *   PropertySpatialContextCard, and EnvironmentalSummaryCard.
 *
 * KEY ELEMENTS:
 *   - NDVI_THRESHOLDS
 *   - NdviCanopyTier
 *   - NdviPresentation
 *   - classifyNdviPresentation()
 *   - formatSignedNdvi()
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript).
 *
 * DATA FLOW:
 *   Input:  Measured NDVI score in [-1, 1] + optional provincial farm flag
 *   Output: Canonical tier, copy labels, and semantic Tailwind v4 classes
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created to unify conflicting NDVI thresholds across EO cards.
 *
 * AI AGENT NOTES:
 *   - Keep thresholds strictly synchronized with classifyCanopyHealth() in
 *     src/services/geospatialProviders/StacSentinelProvider.ts.
 * ============================================================
 */

export const NDVI_THRESHOLDS = {
  EXCELLENT_MIN_EXCLUSIVE: 0.5,
  MODERATE_MIN: 0.3,
  SPARSE_MIN: 0.1,
} as const;

export type NdviCanopyTier = 'EXCELLENT' | 'MODERATE' | 'SPARSE' | 'DEGRADED';

export interface NdviPresentation {
  tier: NdviCanopyTier;
  label: string;
  shortLabel: string;
  cardClass: string;
  badgeClass: string;
  textClass: string;
  barClass: string;
}

/**
 * Formats a finite spectral index (-1.0 to +1.0) with explicit sign and
 * without "+-" prefixes or "-0.00".
 */
export function formatSignedNdvi(val: number): string {
  const rounded = Number(val.toFixed(2));
  if (Object.is(rounded, -0)) return '0.00';
  return rounded >= 0 ? `+${rounded.toFixed(2)}` : rounded.toFixed(2);
}

/**
 * Classifies a measured NDVI value into canonical tier, labels, and semantic
 * styling aligned with StacSentinelProvider.classifyCanopyHealth():
 *   - > 0.5:  EXCELLENT
 *   - >= 0.3: MODERATE
 *   - >= 0.1: SPARSE
 *   - < 0.1:  DEGRADED
 */
export function classifyNdviPresentation(
  ndvi: number,
  options: { isProvincialFarm?: boolean } = {},
): NdviPresentation {
  const isFarm = Boolean(options.isProvincialFarm);

  if (ndvi > NDVI_THRESHOLDS.EXCELLENT_MIN_EXCLUSIVE) {
    return {
      tier: 'EXCELLENT',
      label: isFarm ? 'High Crop / Orchard Vigor' : 'Dense Canopy / Lush Garden',
      shortLabel: 'Dense Canopy',
      cardClass: 'bg-state-success/10 border-state-success/20',
      badgeClass: 'bg-state-success/15 text-state-success',
      textClass: 'text-state-success',
      barClass: 'bg-state-success',
    };
  }

  if (ndvi >= NDVI_THRESHOLDS.MODERATE_MIN) {
    return {
      tier: 'MODERATE',
      label: isFarm ? 'Moderate Crop / Pasture Vigor' : 'Moderate Greenery / Lawn',
      shortLabel: 'Moderate',
      cardClass: 'bg-primary-500/10 border-primary-500/20',
      badgeClass: 'bg-state-info/15 text-state-info',
      textClass: 'text-primary-600 dark:text-primary-400',
      barClass: 'bg-state-info',
    };
  }

  if (ndvi >= NDVI_THRESHOLDS.SPARSE_MIN) {
    return {
      tier: 'SPARSE',
      label: isFarm ? 'Sparse Grazing / Dry Veld' : 'Sparse Fynbos / Shrubland',
      shortLabel: 'Sparse',
      cardClass: 'bg-state-warning/10 border-state-warning/20',
      badgeClass: 'bg-state-warning/15 text-state-warning',
      textClass: 'text-state-warning',
      barClass: 'bg-state-warning',
    };
  }

  return {
    tier: 'DEGRADED',
    label: isFarm ? 'Fallow / Bare Soil' : 'Built Surface / Bare Ground',
    shortLabel: 'Bare / Built',
    cardClass: 'bg-muted border-border-default',
    badgeClass: 'bg-state-error/15 text-state-error',
    textClass: 'text-fg-primary',
    barClass: 'bg-state-error',
  };
}
