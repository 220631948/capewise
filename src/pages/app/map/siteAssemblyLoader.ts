/**
 * ============================================================
 * FILE: src/pages/app/map/siteAssemblyLoader.ts
 * PURPOSE:
 *   Activation-gated dynamic loader for @/services/siteAssemblyService
 *   (specifically mergeParcelGeometries used by 3D multi-parcel massing
 *   in MapPage.tsx). Keeps siteAssemblyService out of the eager MapPage
 *   chunk and eliminates reverse static imports from SiteAssemblyStudio
 *   and PlanningTab into MapPage.
 *
 * RESPONSIBILITIES:
 *   - SiteAssemblyService interface (type-only shape of needed exports)
 *   - peekSiteAssemblyService(): null until an activation gate has run
 *   - loadSiteAssemblyService(): loads once, shares one promise across
 *     concurrent callers, clears cached request on failure so retries succeed
 *
 * ARCHITECTURE ROLE:
 *   Pure module (no DOM, no React hooks) mirroring planningOverlayLoader.ts.
 *
 * KEY ELEMENTS:
 *   - SiteAssemblyService interface (with SiteAssemblyServiceHelpers alias)
 *   - peekSiteAssemblyService()
 *   - loadSiteAssemblyService()
 *
 * DEPENDENCIES:
 *   - Dynamic import of @/services/siteAssemblyService
 *
 * DATA FLOW:
 *   Input: none (triggered when assembledParcels.length > 0 and 3D massing is active)
 *   Output: SiteAssemblyService (cached after first load)
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created following planningOverlayLoader.ts shared-promise
 *     and failure-reset semantics.
 *
 * AI AGENT NOTES:
 *   - Invariant: a failed load clears siteAssemblyServiceRequest (retryable).
 *   - Invariant: concurrent callers share one promise (single chunk fetch).
 *   - Invariant: keep the dynamic import() form — static imports hoist
 *     siteAssemblyService into MapPage and create reverse chunk dependencies.
 * ============================================================
 */

export interface SiteAssemblyService {
  mergeParcelGeometries: typeof import('@/services/siteAssemblyService').mergeParcelGeometries;
}

export type SiteAssemblyServiceHelpers = SiteAssemblyService;

let siteAssemblyService: SiteAssemblyService | null = null;
let siteAssemblyServiceRequest: Promise<SiteAssemblyService> | null = null;

/** null until an activation gate has run: the observable "absent before trigger" state. */
export function peekSiteAssemblyService(): SiteAssemblyService | null {
  return siteAssemblyService;
}

/** Loads (once) the site-assembly geometry merger required when 3D multi-parcel massing is active. */
export function loadSiteAssemblyService(): Promise<SiteAssemblyService> {
  if (siteAssemblyService) return Promise.resolve(siteAssemblyService);
  if (!siteAssemblyServiceRequest) {
    siteAssemblyServiceRequest = import('@/services/siteAssemblyService')
      .then((mod) => {
        siteAssemblyService = {
          mergeParcelGeometries: mod.mergeParcelGeometries,
        };
        return siteAssemblyService;
      })
      .catch((err) => {
        siteAssemblyServiceRequest = null;
        throw err;
      });
  }
  return siteAssemblyServiceRequest;
}
