/**
 * ============================================================
 * FILE: src/components/landing/spatial/index.ts
 * PURPOSE:
 *   Barrel export for the CapeWise landing spatial UI primitive system.
 *   Import spatial components from '@/components/landing/spatial' instead
 *   of individual file paths to keep import lines clean.
 *
 * RESPONSIBILITIES:
 *   - Re-export all named exports from SpatialCard and SpatialPrimitives
 *
 * ARCHITECTURE ROLE:
 *   Barrel module; no runtime code.
 *
 * KEY ELEMENTS:
 *   - Re-exports: SpatialCard, SpatialCardProps
 *   - Re-exports: GeoBadge, LayerChip, SpatialMetric, GeoConnection,
 *     SectionDivider, SpatialSectionHeader, SpatialStepBadge, InsightCard
 *
 * DEPENDENCIES:
 *   - ./SpatialCard
 *   - ./SpatialPrimitives
 *
 * DATA FLOW:
 *   Input: None (barrel only)
 *   Output: Re-exported spatial primitives
 *
 * CHANGE NOTES:
 *   - 2026-09-10: Created for spatial UI primitive system.
 *
 * AI AGENT NOTES:
 *   - Keep in sync when adding new primitive files to this directory
 * ============================================================
 */

export { SpatialCard } from './SpatialCard';
export type { SpatialCardProps } from './SpatialCard';

export {
  GeoBadge,
  LayerChip,
  SpatialMetric,
  GeoConnection,
  SectionDivider,
  SpatialSectionHeader,
  SpatialStepBadge,
  InsightCard,
} from './SpatialPrimitives';

export type {
  GeoBadgeProps,
  LayerChipProps,
  SpatialMetricProps,
  GeoConnectionProps,
  SectionDividerProps,
  SpatialSectionHeaderProps,
  SpatialStepBadgeProps,
  InsightCardProps,
} from './SpatialPrimitives';
