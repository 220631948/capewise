/**
 * ============================================================
 * FILE: src/components/landing/commercialSectionGating.ts
 * PURPOSE:
 *   Pure configuration and network-preference helpers for IntersectionObserver
 *   viewport gating and post-idle prefetching of below-the-fold commercial
 *   sections on the public landing page (src/pages/Landing.tsx).
 *
 * RESPONSIBILITIES:
 *   - Export IntersectionObserver options (rootMargin: '400px 0px')
 *   - Export stable per-section minHeight placeholders to prevent layout shift
 *     and prevent collapsed placeholders from triggering eager intersections
 *   - Respect navigator.connection?.saveData when deciding whether to run
 *     post-idle chunk prefetching
 *
 * ARCHITECTURE ROLE:
 *   Pure helper module consumed by src/pages/Landing.tsx and covered by unit
 *   regression tests.
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created to support IntersectionObserver gating and
 *     saveData-aware post-idle prefetching for Landing.tsx.
 * ============================================================
 */

export interface NetworkInformationLike {
  saveData?: boolean;
}

export interface NavigatorWithConnection {
  connection?: NetworkInformationLike;
}

export const COMMERCIAL_SECTION_OBSERVER_OPTIONS: IntersectionObserverInit = {
  rootMargin: '400px 0px',
};

/**
 * Stable per-section placeholder heights (px) so below-the-fold commercial
 * sections reserve space cleanly and do not stack into the 400px observer
 * lookahead margin simultaneously.
 */
export const COMMERCIAL_SECTION_MIN_HEIGHTS = {
  appScreensExplorer: 1280,
  customerSolutions: 1340,
  featureCards: 1680,
  productCapabilitiesMatrix: 3200,
  spatialStory: 1000,
  architectureEngineering: 1800,
  spatialWorkflowStrip: 1100,
  productRoadmap: 1500,
  pricing: 1400,
  cta: 820,
} as const;

/**
 * Returns true when post-idle prefetching of top commercial landing chunks is
 * permitted. Skips prefetching when the user enables data-saver mode via
 * `navigator.connection?.saveData`.
 */
export function shouldPrefetchCommercialSections(
  nav: NavigatorWithConnection | undefined = typeof navigator !== 'undefined'
    ? (navigator as Navigator & NavigatorWithConnection)
    : undefined,
): boolean {
  return !nav?.connection?.saveData;
}
