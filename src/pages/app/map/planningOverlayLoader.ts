/**
 * ============================================================
 * FILE: src/pages/app/map/planningOverlayLoader.ts
 * PURPOSE:
 *   Activation-gated loader for the three planning-overlay services
 *   (FifteenMinuteCityService, ClimateResilienceService, ServiceHotspotService).
 *   Extracted verbatim from MapPage.tsx (module-level loader block) without
 *   changing the shared-promise semantics, retry-on-failure behavior, or the
 *   peek/load observability contract.
 *
 * RESPONSIBILITIES:
 *   - PlanningOverlayServices interface (type-only shape of the three services)
 *   - peekPlanningOverlayServices(): null until an activation gate has run
 *   - loadPlanningOverlayServices(): loads once, shares one promise across
 *     concurrent callers, clears the request on failure so retries can re-attempt
 *   - Module-level state so multiple MapPage instances / tests observe one cache
 *
 * ARCHITECTURE ROLE:
 *   Pure module (no DOM, no React hooks). MapPage.tsx re-exports peek/load so
 *   src/pages/app/__tests__/MapPageEagerImports.test.tsx keeps importing from
 *   @/pages/app/MapPage with no contract change.
 *
 * KEY ELEMENTS:
 *   - PlanningOverlayServices interface
 *   - peekPlanningOverlayServices()
 *   - loadPlanningOverlayServices()
 *   - planningOverlayServices / planningOverlayServicesRequest module state
 *
 * DEPENDENCIES:
 *   - Dynamic imports of @/services/planning/{FifteenMinuteCityService,ClimateResilienceService,ServiceHotspotService}
 *
 * DATA FLOW:
 *   Input: none (triggered by planning_* layer activation gates in MapPage)
 *   Output: PlanningOverlayServices (cached after first load)
 *
 * CHANGE NOTES:
 *   - 2026-11-05: Extracted from MapPage.tsx module-level loader block;
 *     behavior preserved verbatim; MapPage re-exports peek/load for test compat.
 *
 * AI AGENT NOTES:
 *   - Invariant: a failed load clears planningOverlayServicesRequest (retryable).
 *   - Invariant: concurrent callers share one promise (single chunk fetch).
 *   - Invariant: keep the dynamic import() form — static imports would defeat
 *     the PERF-005 eager-mount deferral this module exists to enforce.
 * ============================================================
 */

export interface PlanningOverlayServices {
  FifteenMinuteCityService: typeof import('@/services/planning/FifteenMinuteCityService').FifteenMinuteCityService;
  ClimateResilienceService: typeof import('@/services/planning/ClimateResilienceService').ClimateResilienceService;
  ServiceHotspotService: typeof import('@/services/planning/ServiceHotspotService').ServiceHotspotService;
}

let planningOverlayServices: PlanningOverlayServices | null = null;
let planningOverlayServicesRequest: Promise<PlanningOverlayServices> | null = null;

/** null until an activation gate has run: the observable "absent before trigger" state. */
export function peekPlanningOverlayServices(): PlanningOverlayServices | null {
  return planningOverlayServices;
}

/** Loads (once) the planning-overlay services required by the `planning_*` layer gates. */
export function loadPlanningOverlayServices(): Promise<PlanningOverlayServices> {
  if (planningOverlayServices) return Promise.resolve(planningOverlayServices);
  if (!planningOverlayServicesRequest) {
    planningOverlayServicesRequest = Promise.all([
      import('@/services/planning/FifteenMinuteCityService'),
      import('@/services/planning/ClimateResilienceService'),
      import('@/services/planning/ServiceHotspotService'),
    ])
      .then(([isochrones, resilience, hotspots]) => {
        planningOverlayServices = {
          FifteenMinuteCityService: isochrones.FifteenMinuteCityService,
          ClimateResilienceService: resilience.ClimateResilienceService,
          ServiceHotspotService: hotspots.ServiceHotspotService,
        };
        return planningOverlayServices;
      })
      .catch((err) => {
        planningOverlayServicesRequest = null;
        throw err;
      });
  }
  return planningOverlayServicesRequest;
}
