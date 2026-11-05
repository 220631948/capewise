/**
 * ============================================================
 * FILE: src/pages/app/map/planningOverlayLoader.ts
 * PURPOSE:
 *   Activation-gated dynamic loader for CapeWise planning-overlay services.
 *   Defers loading of heavy planning services (FifteenMinuteCity, ClimateResilience,
 *   ServiceHotspot) until a planning layer is explicitly activated on the map.
 *
 * RESPONSIBILITIES:
 *   - Provide singleton dynamic import promise for planning services
 *   - Expose peekPlanningOverlayServices() for synchronous inspection without triggering load
 *   - Expose loadPlanningOverlayServices() for activation gates with shared promise deduplication
 *
 * ARCHITECTURE ROLE:
 *   Extracted from MapPage.tsx (PERF-005 WP-2) to decouple heavy analytical
 *   service imports from initial MapPage chunk parsing.
 *
 * KEY ELEMENTS:
 *   - PlanningOverlayServices interface
 *   - peekPlanningOverlayServices()
 *   - loadPlanningOverlayServices()
 *
 * DEPENDENCIES:
 *   - Dynamic import() of FifteenMinuteCityService, ClimateResilienceService, ServiceHotspotService
 *
 * DATA FLOW:
 *   Input: Layer activation trigger (activeLayers includes 'planning_*')
 *   Output: Resolved PlanningOverlayServices singleton object
 *
 * CHANGE NOTES:
 *   - Behavior-preserving extraction from MapPage.tsx.
 *   - Shared promise ensures concurrent activation of multiple planning layers triggers only one chunk fetch.
 *   - Rejection clears cached request to permit user retry.
 *
 * AI AGENT NOTES:
 *   - Invariant: Never statically import planning services in this module or MapPage.tsx.
 * ============================================================
 */

export interface PlanningOverlayServices {
    FifteenMinuteCityService: typeof import('@/services/planning/FifteenMinuteCityService').FifteenMinuteCityService;
    ClimateResilienceService: typeof import('@/services/planning/ClimateResilienceService').ClimateResilienceService;
    ServiceHotspotService: typeof import('@/services/planning/ServiceHotspotService').ServiceHotspotService;
}

let planningOverlayServices: PlanningOverlayServices | null = null;
let planningOverlayServicesRequest: Promise<PlanningOverlayServices> | null = null;

/**
 * null until an activation gate has run: the observable "absent before trigger" state.
 */
export function peekPlanningOverlayServices(): PlanningOverlayServices | null {
    return planningOverlayServices;
}

/**
 * Loads (once) the planning-overlay services required by the `planning_*` layer gates.
 */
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
