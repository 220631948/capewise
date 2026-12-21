/**
 * ============================================================
 * FILE: src/components/suburb/index.ts
 * PURPOSE:
 *   Barrel export for suburb components.
 *   Provides stable import path for consumers.
 *
 * RESPONSIBILITIES:
 *   - Re-export suburb components and types
 *
 * ARCHITECTURE ROLE:
 *   Bridge between suburb component set and consumers.
 *
 * CHANGE NOTES:
 *   - 2026-11-10: Initial creation per design doc docs/designs/suburb-comparison-dashboard.md
 *
 * AI AGENT NOTES:
 *   - Keep exports minimal and intentional.
 * ============================================================
 */

export { SuburbAcknowledgementBanner } from './SuburbAcknowledgementBanner';
export type { SuburbAcknowledgementBannerProps } from './SuburbAcknowledgementBanner';

export { SuburbTable } from './SuburbTable';
export type { SuburbTableProps } from './SuburbTable';

export { SuburbRow } from './SuburbRow';

export { SuburbChoroplethLayer } from './SuburbChoroplethLayer';
export type { SuburbChoroplethLayerProps } from './SuburbChoroplethLayer';

export { SuburbTermsOfUseBanner } from './SuburbTermsOfUseModal';
export type { SuburbTermsOfUseBannerProps } from './SuburbTermsOfUseModal';
