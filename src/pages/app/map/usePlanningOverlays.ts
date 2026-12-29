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

import { useState, useEffect, useCallback, useRef } from 'react';
import { loadPlanningOverlayServices } from './planningOverlayLoader';

interface UsePlanningOverlaysDeps {
  activeLayers: string[];
  selectedErf: any;
  toast: (opts: any) => void;
  viewportBBox?: [number, number, number, number] | null;
}

export function usePlanningOverlays({ activeLayers, selectedErf, toast, viewportBBox = null }: UsePlanningOverlaysDeps) {
  const [planningIsochronesGeoJSON, setPlanningIsochronesGeoJSON] = useState<any>(null);
  const [planningFloodlinesGeoJSON, setPlanningFloodlinesGeoJSON] = useState<any>(null);
  const [planningHotspotsGeoJSON, setPlanningHotspotsGeoJSON] = useState<any>(null);
  const [planningOverlayError, setPlanningOverlayError] = useState<string | null>(null);
  const [planningOverlayLoading, setPlanningOverlayLoading] = useState(false);
  const lastDegradedNoticeRef = useRef<string | null>(null);
  const lastFloodlinesQueryKeyRef = useRef<string | null>(null);

  const floodlinesActive =
    activeLayers.includes('planning_floodlines') || activeLayers.includes('environmental_hazards');
  const quantizedViewportKey =
    viewportBBox && viewportBBox.length === 4 && viewportBBox.every((n) => Number.isFinite(n))
      ? viewportBBox.map((n) => n.toFixed(3)).join(',')
      : 'no-bbox';

  // Load dynamic planning overlays GeoJSON data when activated in LayerPanel
  const selectedCenterStr = selectedErf?.center ? (Array.isArray(selectedErf.center) ? selectedErf.center.join(',') : `${(selectedErf.center as any).lng},${(selectedErf.center as any).lat}`) : '';
  useEffect(() => {
    if (!activeLayers.includes('planning_isochrones')) {
      setPlanningIsochronesGeoJSON(null);
      setPlanningOverlayLoading(false);
      setPlanningOverlayError(null);
      return;
    }
    const center: [number, number] = selectedErf?.center
      ? (Array.isArray(selectedErf.center)
          ? [selectedErf.center[0], selectedErf.center[1]]
          : [(selectedErf.center as any).lng, (selectedErf.center as any).lat])
      : [18.4735, -34.0583]; // Cafda Village / Retreat center
    // The services are loaded on activation, so this gate is now async. `cancelled` keeps a
    // stale layer/erf change from writing over the newer one (the previous body was
    // synchronous and did not need it).
    let cancelled = false;
    setPlanningOverlayLoading(true);
    setPlanningOverlayError(null);
    loadPlanningOverlayServices()
      .then(({ FifteenMinuteCityService }) => {
        if (cancelled) return;
        setPlanningIsochronesGeoJSON(FifteenMinuteCityService.getIsochronesGeoJSON(center));
      })
      .catch((err: any) => {
        if (cancelled) return;
        console.error('Failed to generate 15-minute city isochrones:', err);
        setPlanningOverlayError(err?.message || 'Failed to compute isochrones');
      })
      .finally(() => {
        if (!cancelled) setPlanningOverlayLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeLayers, selectedErf?.id, selectedErf?.center, selectedCenterStr]);

  useEffect(() => {
    let cancelled = false;
    if (!floodlinesActive) {
      lastFloodlinesQueryKeyRef.current = null;
      lastDegradedNoticeRef.current = null;
      return;
    }

    if (planningFloodlinesGeoJSON && lastFloodlinesQueryKeyRef.current === quantizedViewportKey) {
      return;
    }

    lastFloodlinesQueryKeyRef.current = quantizedViewportKey;
    setPlanningOverlayLoading(true);
    setPlanningOverlayError(null);
    loadPlanningOverlayServices()
      .then(({ ClimateResilienceService }) =>
        ClimateResilienceService.getFloodlinesGeoJSON(viewportBBox)
      )
      .then((geojson) => {
        if (cancelled) return;
        setPlanningFloodlinesGeoJSON(geojson);
        setPlanningOverlayLoading(false);
        const notice = geojson?.metadata?.degraded ? geojson.metadata.notice : null;
        if (notice && lastDegradedNoticeRef.current !== notice) {
          lastDegradedNoticeRef.current = notice;
          toast({
            title: 'Live coastal overlays temporarily unavailable',
            description: notice,
          });
        } else if (!geojson?.metadata?.degraded) {
          lastDegradedNoticeRef.current = null;
        }
      })
      .catch(err => {
        if (cancelled) return;
        setPlanningOverlayError(err instanceof Error ? err.message : 'Floodline overlay failed to load.');
        setPlanningOverlayLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [floodlinesActive, quantizedViewportKey, viewportBBox, planningFloodlinesGeoJSON, toast]);

  useEffect(() => {
    let cancelled = false;
    if (activeLayers.includes('planning_hotspots') && !planningHotspotsGeoJSON) {
      setPlanningOverlayLoading(true);
      setPlanningOverlayError(null);
      loadPlanningOverlayServices()
        .then(({ ServiceHotspotService }) => ServiceHotspotService.getHotspotsGeoJSON())
        .then((geojson) => {
          if (cancelled) return;
          setPlanningHotspotsGeoJSON(geojson);
          setPlanningOverlayLoading(false);
        })
        .catch(err => {
          if (cancelled) return;
          setPlanningOverlayError(err instanceof Error ? err.message : 'Hotspot overlay failed to load.');
          setPlanningOverlayLoading(false);
        });
    }
    return () => {
      cancelled = true;
    };
  }, [activeLayers, planningHotspotsGeoJSON]);

  const handleRetryPlanningOverlays = useCallback(() => {
    setPlanningOverlayError(null);
    lastFloodlinesQueryKeyRef.current = null;
    lastDegradedNoticeRef.current = null;
    setPlanningFloodlinesGeoJSON(null);
    setPlanningHotspotsGeoJSON(null);
    setPlanningIsochronesGeoJSON(null);
  }, []);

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
