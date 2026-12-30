/**
 * ============================================================
 * FILE: src/pages/app/map/usePlanningOverlays.ts
 * PURPOSE:
 *   Owns the planning-overlay state cluster extracted from MapPage.tsx as
 *   modularization slice M2: isochrones / floodlines / hotspots GeoJSON,
 *   error and loading flags, the three activation-gated load effects, the
 *   retry handler and the error toast. Wraps the existing
 *   planningOverlayLoader.ts without changing its deferred-load semantics.
 *
 * RESPONSIBILITIES:
 *   - Hold the three GeoJSON overlays plus error/loading state
 *   - Load isochrones for the selected parcel center (or the default center)
 *   - Load floodlines / hotspots when their layers activate
 *   - Surface load failures through the injected toast
 *   - Provide handleRetryPlanningOverlays to clear and re-trigger
 *
 * ARCHITECTURE ROLE:
 *   React hook for MapPage. Takes the inputs its effects already read
 *   (activeLayers, selectedErf, toast) and returns exactly the six values
 *   MapPage call sites already destructure. No prop plumbing or JSX change.
 *
 * KEY ELEMENTS:
 *   - usePlanningOverlays({ activeLayers, selectedErf, toast })
 *
 * DEPENDENCIES:
 *   - react (useState, useEffect, useCallback)
 *   - ./planningOverlayLoader (loadPlanningOverlayServices)
 *
 * DATA FLOW:
 *   Input: active layer ids, the selected ERP record, and the toast function.
 *   Output: overlay GeoJSON, error, loading flag and retry handler.
 *
 * CHANGE NOTES:
 *   - 2026-11-17: Extracted from MapPage.tsx (M2). Effect bodies are
 *     byte-identical; only the surrounding hook wrapper is new.
 *
 * AI AGENT NOTES:
 *   - The `cancelled` guards prevent a stale layer/erf change from writing over
 *     a newer load. Do not remove them.
 *   - Keep the dynamic load via planningOverlayLoader; static imports defeat
 *     the PERF-005 eager-mount deferral.
 * ============================================================
 */

import { useState, useEffect, useCallback, useMemo } from 'react';
import { useParcelAccessibility } from '@/hooks/useParcelAccessibility';
import { scorecardToIsochronesGeoJSON } from '@/services/urban/scorecardGeoJson';
import { loadPlanningOverlayServices } from './planningOverlayLoader';

interface UsePlanningOverlaysDeps {
  activeLayers: string[];
  selectedErf: any;
  toast: (opts: any) => void;
  fetchImpl?: typeof fetch;
  getIdToken?: () => Promise<string | null>;
}

const DEFAULT_ISOCHRONE_CENTER: [number, number] = [18.4735, -34.0583]; // Cafda Village / Retreat center

export function usePlanningOverlays({
  activeLayers,
  selectedErf,
  toast,
  fetchImpl,
  getIdToken,
}: UsePlanningOverlaysDeps) {
  const [planningFloodlinesGeoJSON, setPlanningFloodlinesGeoJSON] = useState<any>(null);
  const [planningHotspotsGeoJSON, setPlanningHotspotsGeoJSON] = useState<any>(null);
  const [layerOverlayError, setLayerOverlayError] = useState<string | null>(null);
  const [layerOverlayLoading, setLayerOverlayLoading] = useState(false);

  const isochronesActive = activeLayers.includes('planning_isochrones');
  const selectedCenter: [number, number] = useMemo(() => {
    if (!selectedErf?.center) return DEFAULT_ISOCHRONE_CENTER;
    if (Array.isArray(selectedErf.center)) {
      return [selectedErf.center[0], selectedErf.center[1]];
    }
    return [(selectedErf.center as any).lng, (selectedErf.center as any).lat];
  }, [selectedErf?.center]);

  const parcelSg26 = String(selectedErf?.sg26 || selectedErf?.id || 'capetown-viewport');

  const {
    scorecard: accessibilityScorecard,
    isLoading: accessibilityLoading,
    error: accessibilityError,
    retry: retryAccessibility,
  } = useParcelAccessibility({
    parcelSg26,
    origin: selectedCenter,
    enabled: isochronesActive,
    fetchImpl,
    getIdToken,
  });

  const planningIsochronesGeoJSON = useMemo(
    () => (isochronesActive ? scorecardToIsochronesGeoJSON(accessibilityScorecard) : null),
    [isochronesActive, accessibilityScorecard]
  );

  useEffect(() => {
    let cancelled = false;
    if ((activeLayers.includes('planning_floodlines') || activeLayers.includes('environmental_hazards')) && !planningFloodlinesGeoJSON) {
      setLayerOverlayLoading(true);
      setLayerOverlayError(null);
      loadPlanningOverlayServices()
        .then(({ ClimateResilienceService }) => ClimateResilienceService.getFloodlinesGeoJSON())
        .then((geojson) => {
          if (cancelled) return;
          setPlanningFloodlinesGeoJSON(geojson);
          setLayerOverlayLoading(false);
        })
        .catch(err => {
          if (cancelled) return;
          setLayerOverlayError(err instanceof Error ? err.message : 'Floodline overlay failed to load.');
          setLayerOverlayLoading(false);
        });
    }
    return () => {
      cancelled = true;
    };
  }, [activeLayers, planningFloodlinesGeoJSON]);

  useEffect(() => {
    let cancelled = false;
    if (activeLayers.includes('planning_hotspots') && !planningHotspotsGeoJSON) {
      setLayerOverlayLoading(true);
      setLayerOverlayError(null);
      loadPlanningOverlayServices()
        .then(({ ServiceHotspotService }) => ServiceHotspotService.getHotspotsGeoJSON())
        .then((geojson) => {
          if (cancelled) return;
          setPlanningHotspotsGeoJSON(geojson);
          setLayerOverlayLoading(false);
        })
        .catch(err => {
          if (cancelled) return;
          setLayerOverlayError(err instanceof Error ? err.message : 'Hotspot overlay failed to load.');
          setLayerOverlayLoading(false);
        });
    }
    return () => {
      cancelled = true;
    };
  }, [activeLayers, planningHotspotsGeoJSON]);

  const planningOverlayError = layerOverlayError || (isochronesActive ? accessibilityError : null);
  const planningOverlayLoading = layerOverlayLoading || (isochronesActive && accessibilityLoading);

  const handleRetryPlanningOverlays = useCallback(() => {
    setLayerOverlayError(null);
    setPlanningFloodlinesGeoJSON(null);
    setPlanningHotspotsGeoJSON(null);
    if (isochronesActive) {
      retryAccessibility();
    }
  }, [isochronesActive, retryAccessibility]);

  // Surface planning overlay loading failures (loading/empty/error/stale) via toast, not silent console only
  useEffect(() => {
    if (planningOverlayError) {
      toast({
        title: 'Planning overlay unavailable',
        description: `${planningOverlayError} Toggle the layer off/on or retry. Overlays are suburb-scoped; no action needed if no parcel is selected.`,
        variant: 'destructive',
      });
    }
  }, [planningOverlayError, toast]);

  return {
    planningIsochronesGeoJSON,
    planningFloodlinesGeoJSON,
    planningHotspotsGeoJSON,
    planningOverlayError,
    planningOverlayLoading,
    handleRetryPlanningOverlays,
  };
}
