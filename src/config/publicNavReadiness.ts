/**
 * ============================================================
 * FILE: src/config/publicNavReadiness.ts
 * PURPOSE:
 *   Lightweight dataset-readiness evaluator for public navigation surfaces
 *   (PublicLayout). Evaluates municipal arrears/prepaid readiness directly
 *   from src/config/cctOpenDataConfig.ts without pulling Lucide icons,
 *   Radix primitives, routeManifest.ts, or mapLayerRegistry.ts into the
 *   eager public landing bundle.
 *
 * RESPONSIBILITIES:
 *   - Evaluate whether at least one municipal arrears or prepaid electricity
 *     dataset is approved and configured with a live queryUrl
 *   - Build PublicNavReadinessFlags with optional caller overrides for tests
 *
 * ARCHITECTURE ROLE:
 *   Thin readiness adapter bridging src/config/cctOpenDataConfig.ts and
 *   src/config/publicNavCatalog.ts for src/layouts/PublicLayout.tsx.
 *
 * KEY ELEMENTS:
 *   - isPublicMunicipalArrearsReady()
 *   - getPublicNavReadiness()
 *
 * DEPENDENCIES:
 *   - ./cctOpenDataConfig (CCT_OPEN_DATA_CONFIG; zero-dependency config)
 *   - ./publicNavCatalog (PublicNavReadinessFlags type-only import)
 *
 * DATA FLOW:
 *   Input: Static dataset metadata from CCT_OPEN_DATA_CONFIG + optional overrides
 *   Output: Boolean readiness flags consumed by getReadyPublicExplorerRoutes()
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Created lightweight public navigation readiness helper so
 *     PublicLayout can gate /app/services/arrears without importing
 *     routeManifest.ts or mapLayerRegistry.ts.
 *
 * AI AGENT NOTES:
 *   - Never import React, Lucide, Radix, routeManifest.ts, or mapLayerRegistry.ts here.
 * ============================================================
 */

import { CCT_OPEN_DATA_CONFIG } from './cctOpenDataConfig';
import type { PublicNavReadinessFlags } from './publicNavCatalog';

/**
 * Returns true when at least one municipal arrears or prepaid electricity dataset
 * is approved for public display and configured with a live queryUrl.
 */
export function isPublicMunicipalArrearsReady(): boolean {
  const datasets = [
    CCT_OPEN_DATA_CONFIG.municipalArrearsDataset,
    CCT_OPEN_DATA_CONFIG.prepaidElectricityDataset,
  ];
  return datasets.some(
    (dataset) =>
      dataset.rights === 'approved' &&
      Boolean(dataset.queryUrl?.trim()),
  );
}

/**
 * Resolves readiness flags for public explorer navigation, allowing explicit
 * boolean overrides (e.g. in unit tests).
 */
export function getPublicNavReadiness(
  overrides?: PublicNavReadinessFlags,
): PublicNavReadinessFlags {
  return {
    municipalArrearsReady:
      overrides?.municipalArrearsReady ?? isPublicMunicipalArrearsReady(),
  };
}
