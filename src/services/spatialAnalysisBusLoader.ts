/**
 * ============================================================
 * FILE: src/services/spatialAnalysisBusLoader.ts
 * PURPOSE:
 *   Shared on-demand dynamic loader for @/services/spatialAnalysisBus.
 *   Keeps heavy Turf geometry and spatial-query code out of the eager
 *   MapPage bundle until a user triggers buffer analysis, lasso/box
 *   selection, attribute/location selection queries, or table-to-map sync.
 *
 * RESPONSIBILITIES:
 *   - SpatialAnalysisBusModule type (type-only module shape)
 *   - peekSpatialAnalysisBus(): null until the first dynamic load resolves
 *   - loadSpatialAnalysisBus(): loads once, shares one promise across
 *     concurrent callers, clears cached request on failure so retries succeed
 *
 * ARCHITECTURE ROLE:
 *   Pure loader module (no DOM, no React hooks) mirroring
 *   src/pages/app/map/planningOverlayLoader.ts. Shared by MapPage,
 *   useSpatialSelection, useParametricBuffer, and tableMapSync.
 *
 * KEY ELEMENTS:
 *   - SpatialAnalysisBusModule type
 *   - peekSpatialAnalysisBus()
 *   - loadSpatialAnalysisBus()
 *
 * DEPENDENCIES:
 *   - Dynamic import of @/services/spatialAnalysisBus
 *
 * DATA FLOW:
 *   Input: none (triggered on first spatial tool or table sync action)
 *   Output: SpatialAnalysisBusModule (cached after first load)
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created following planningOverlayLoader.ts shared-promise
 *     and failure-reset semantics.
 *
 * AI AGENT NOTES:
 *   - Invariant: a failed load clears spatialAnalysisBusRequest (retryable).
 *   - Invariant: concurrent callers share one promise (single chunk fetch).
 *   - Invariant: keep the dynamic import() form — static imports defeat
 *     MapPage bundle deferral.
 * ============================================================
 */

export type SpatialAnalysisBusModule = typeof import('@/services/spatialAnalysisBus');

let spatialAnalysisBusModule: SpatialAnalysisBusModule | null = null;
let spatialAnalysisBusRequest: Promise<SpatialAnalysisBusModule> | null = null;

/** null until an on-demand spatial action has loaded the bus. */
export function peekSpatialAnalysisBus(): SpatialAnalysisBusModule | null {
  return spatialAnalysisBusModule;
}

/** Loads (once) the spatialAnalysisBus module on demand with failure-reset retry semantics. */
export function loadSpatialAnalysisBus(): Promise<SpatialAnalysisBusModule> {
  if (spatialAnalysisBusModule) return Promise.resolve(spatialAnalysisBusModule);
  if (!spatialAnalysisBusRequest) {
    spatialAnalysisBusRequest = import('@/services/spatialAnalysisBus')
      .then((mod) => {
        spatialAnalysisBusModule = mod;
        return mod;
      })
      .catch((err) => {
        spatialAnalysisBusRequest = null;
        throw err;
      });
  }
  return spatialAnalysisBusRequest;
}
