/**
 * ============================================================
 * FILE: src/components/suburb/index.ts
 * PURPOSE:
 *   Barrel export for suburb dashboard components.
 *
 * RESPONSIBILITIES:
 *   - Re-export the components and prop types consumed by pages/map
 *
 * ARCHITECTURE ROLE:
 *   Stable import path for the suburb component set.
 *
 * CHANGE NOTES:
 *   - 2026-11-10: Initial creation per design doc docs/designs/suburb-comparison-dashboard.md
 *   - 2026-11-11: Dropped SuburbAcknowledgementBanner (superseded by the terms
 *     modal; nothing rendered it).
 *
 * AI AGENT NOTES:
 *   - Keep exports minimal and intentional.
 * ============================================================
 */

export { SuburbTable } from './SuburbTable';
export type { SuburbTableProps, SuburbSortField } from './SuburbTable';

export { SuburbRow } from './SuburbRow';

export { SuburbChoroplethLayer } from './SuburbChoroplethLayer';
export type { SuburbChoroplethLayerProps } from './SuburbChoroplethLayer';

export { SuburbTermsOfUseBanner } from './SuburbTermsOfUseModal';
export type { SuburbTermsOfUseBannerProps } from './SuburbTermsOfUseModal';
