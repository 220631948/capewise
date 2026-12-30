/**
 * ============================================================
 * FILE: src/pages/app/map/siteAssemblyLoader.ts
 * PURPOSE:
 *   Activation-gated loader for siteAssemblyService helpers used by
 *   MapPage 3D multi-parcel massing envelopes. Mirrors the shared-promise
 *   and failure-reset pattern of planningOverlayLoader.ts so MapPage does
 *   not statically bundle siteAssemblyService or force reverse static
 *   imports from SiteAssemblyStudio and PlanningTab back into MapPage.
 *
 * RESPONSIBILITIES:
 *   - SiteAssemblyServiceHelpers interface (type-only shape of loaded helpers)
 *   - peekSiteAssemblyService(): null until an activation gate has run
 *   - loadSiteAssemblyService(): loads once, shares one promise across
 *     concurrent callers, clears the request on failure so retries can re-attempt
 *
 * ARCHITECTURE ROLE:
 *   Pure module (no DOM, no React hooks). Consumed by MapPage.tsx only when
 *   assembledParcels.length > 0 and 3D massing is active.
 *
 * KEY ELEMENTS:
 *   - SiteAssemblyServiceHelpers interface
 *   - peekSiteAssemblyService()
 *   - loadSiteAssemblyService()
 *   - siteAssemblyService / siteAssemblyServiceRequest module state
 *
 * DEPENDENCIES:
 *   - Dynamic import of @/services/siteAssemblyService
 *
 * DATA FLOW:
 *   Input: none (triggered by 3D multi-parcel massing activation gate in MapPage)
 *   Output: SiteAssemblyServiceHelpers (cached after first load)
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created activation-gated loader matching planningOverlayLoader.ts
 *     to decouple MapPage from siteAssemblyService.
 *
 * AI AGENT NOTES:
 *   - Invariant: a failed load clears siteAssemblyServiceRequest (retryable).
 *   - Invariant: concurrent callers share one promise (single chunk fetch).
 *   - Invariant: keep the dynamic import() form — static imports would inline
 *     siteAssemblyService into MapPage and re-introduce reverse chunk coupling.
 * ============================================================
 */

export interface SiteAssemblyServiceHelpers {
  mergeParcelGeometries: typeof import('@/services/siteAssemblyService').mergeParcelGeometries;
}

let siteAssemblyService: SiteAssemblyServiceHelpers | null = null;
let siteAssemblyServiceRequest: Promise<SiteAssemblyServiceHelpers> | null = null;

/** null until an activation gate has run: the observable "absent before trigger" state. */
export function peekSiteAssemblyService(): SiteAssemblyServiceHelpers | null {
  return siteAssemblyService;
}

/** Loads (once) the siteAssemblyService helper required for 3D multi-parcel massing. */
export function loadSiteAssemblyService(): Promise<SiteAssemblyServiceHelpers> {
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
