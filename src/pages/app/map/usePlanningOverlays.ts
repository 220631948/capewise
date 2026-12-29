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

import { useState, useEffect, useCallback } from 'react';
import type { AccessibilityScorecard } from '@/types/accessibilityScorecard';
import { loadPlanningOverlayServices } from './planningOverlayLoader';

interface UsePlanningOverlaysDeps {
  activeLayers: string[];
  selectedErf: any;
  toast: (opts: any) => void;
}

const ISOCHRONE_BAND_STYLES = [
  { key: 'minutes15' as const, minutes: 15, color: '#6366f1', label: '15 Min Walk (Network)' },
  { key: 'minutes10' as const, minutes: 10, color: '#0e98d9', label: '10 Min Walk (Network)' },
  { key: 'minutes5' as const, minutes: 5, color: '#10b981', label: '5 Min Walk (Network)' },
];

/**
 * Converts an available network-backed AccessibilityScorecard into a MapLibre
 * GeoJSON FeatureCollection. Returns null when routing is unavailable or timed out.
 */
export function scorecardContoursToFeatureCollection(
  scorecard: AccessibilityScorecard | null | undefined
): GeoJSON.FeatureCollection | null {
  if (!scorecard || scorecard.status !== 'available' || !scorecard.isochroneContours) {
    return null;
  }

  const contours = scorecard.isochroneContours;
  const features: GeoJSON.Feature<GeoJSON.Polygon>[] = ISOCHRONE_BAND_STYLES.map((band) => {
    const sourceFeature = contours[band.key];
    return {
      type: 'Feature',
      properties: {
        ...(sourceFeature.properties ?? {}),
        minutes: band.minutes,
        color: band.color,
        label: band.label,
        type: 'routed_network_isochrone_band',
        geometryKind: 'routed-network',
        networkVersion: contours.networkVersion,
        evidenceTier: scorecard.provenance.evidenceTier,
        attributions: scorecard.provenance.attributions ?? [],
      },
      geometry: sourceFeature.geometry,
    };
  });

  return {
    type: 'FeatureCollection',
    features,
  };
}

export function usePlanningOverlays({ activeLayers, selectedErf, toast }: UsePlanningOverlaysDeps) {
  const [planningIsochronesGeoJSON, setPlanningIsochronesGeoJSON] = useState<any>(null);
  const [planningFloodlinesGeoJSON, setPlanningFloodlinesGeoJSON] = useState<any>(null);
  const [planningHotspotsGeoJSON, setPlanningHotspotsGeoJSON] = useState<any>(null);
  const [planningOverlayError, setPlanningOverlayError] = useState<string | null>(null);
  const [planningOverlayLoading, setPlanningOverlayLoading] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);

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
    const parcelSg26 = String(
      selectedErf?.sg26 || selectedErf?.sgCode || selectedErf?.id || 'capewise-map-center'
    );

    let cancelled = false;
    const controller = new AbortController();
    setPlanningOverlayLoading(true);
    setPlanningOverlayError(null);

    fetch('/api/accessibility/scorecard', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ parcelSg26, origin: center }),
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) {
          let serverMessage = `Accessibility routing service returned HTTP ${response.status}.`;
          try {
            const payload = (await response.json()) as { message?: string; error?: string };
            if (payload?.message || payload?.error) {
              serverMessage = String(payload.message || payload.error);
            }
          } catch {
            // Keep default HTTP status message
          }
          throw new Error(serverMessage);
        }
        return (await response.json()) as AccessibilityScorecard;
      })
      .then((scorecard) => {
        if (cancelled) return;
        const featureCollection = scorecardContoursToFeatureCollection(scorecard);
        if (!featureCollection) {
          setPlanningIsochronesGeoJSON(null);
          setPlanningOverlayError(
            scorecard?.unavailableReason ||
              'Walking network isochrones are currently unavailable for this location.'
          );
          return;
        }
        setPlanningIsochronesGeoJSON(featureCollection);
      })
      .catch((err: any) => {
        if (cancelled || err?.name === 'AbortError') return;
        console.error('Failed to load network-backed 15-minute city isochrones:', err);
        setPlanningIsochronesGeoJSON(null);
        setPlanningOverlayError(
          err?.message || 'Walking network isochrones are currently unavailable.'
        );
      })
      .finally(() => {
        if (!cancelled) setPlanningOverlayLoading(false);
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [activeLayers, selectedErf?.id, selectedErf?.sg26, selectedErf?.sgCode, selectedErf?.center, selectedCenterStr, retryNonce]);

  useEffect(() => {
    let cancelled = false;
    if ((activeLayers.includes('planning_floodlines') || activeLayers.includes('environmental_hazards')) && !planningFloodlinesGeoJSON) {
      setPlanningOverlayLoading(true);
      setPlanningOverlayError(null);
      loadPlanningOverlayServices()
        .then(({ ClimateResilienceService }) => ClimateResilienceService.getFloodlinesGeoJSON())
        .then((geojson) => {
          if (cancelled) return;
          setPlanningFloodlinesGeoJSON(geojson);
          setPlanningOverlayLoading(false);
        })
        .catch(err => {
          if (cancelled) return;
          setPlanningOverlayError(err instanceof Error ? err.message : 'Floodline overlay failed to load.');
          setPlanningOverlayLoading(false);
        });
    }
    return () => {
      cancelled = true;
    };
  }, [activeLayers, planningFloodlinesGeoJSON]);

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
    setPlanningFloodlinesGeoJSON(null);
    setPlanningHotspotsGeoJSON(null);
    setPlanningIsochronesGeoJSON(null);
    setRetryNonce((prev) => prev + 1);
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
