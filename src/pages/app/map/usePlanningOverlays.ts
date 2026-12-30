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
import { auth } from '@/lib/firebase';
import { scorecardToIsochronesGeoJSON } from '@/services/urban/scorecardGeoJson';
import type { AccessibilityScorecard } from '@/types/accessibilityScorecard';
import { loadPlanningOverlayServices } from './planningOverlayLoader';

interface UsePlanningOverlaysDeps {
  activeLayers: string[];
  selectedErf: any;
  toast: (opts: any) => void;
  viewportBBox?: [number, number, number, number] | null;
  fetchImpl?: typeof fetch;
  getIdToken?: () => Promise<string | null>;
}

async function defaultGetIdToken(): Promise<string | null> {
  const user = auth?.currentUser;
  if (!user || typeof user.getIdToken !== 'function') return null;
  try {
    return await user.getIdToken();
  } catch {
    return null;
  }
}

export function usePlanningOverlays({
  activeLayers,
  selectedErf,
  toast,
  viewportBBox = null,
  fetchImpl = fetch,
  getIdToken = defaultGetIdToken,
}: UsePlanningOverlaysDeps) {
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
    const parcelSg26 = String(selectedErf?.sg26 || selectedErf?.id || 'capetown-viewport');
    let cancelled = false;
    const controller = new AbortController();
    setPlanningOverlayLoading(true);
    setPlanningOverlayError(null);

    (async () => {
      try {
        const token = await getIdToken();
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        };
        if (token) {
          headers.Authorization = `Bearer ${token}`;
        }
        const response = await fetchImpl('/api/accessibility/scorecard', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            parcelSg26,
            origin: center,
          }),
          signal: controller.signal,
        });

        if (!response.ok) {
          const payload = (await response.json().catch(() => ({}))) as { message?: string };
          throw new Error(payload.message || `Accessibility scorecard request failed (HTTP ${response.status}).`);
        }

        const scorecard = (await response.json()) as AccessibilityScorecard;
        if (cancelled) return;

        const geojson = scorecardToIsochronesGeoJSON(scorecard);
        if (!geojson) {
          setPlanningIsochronesGeoJSON(null);
          setPlanningOverlayError(
            scorecard.unavailableReason ||
              'Pedestrian street-network routing is currently unavailable for this parcel.'
          );
          return;
        }
        setPlanningIsochronesGeoJSON(geojson);
      } catch (err: any) {
        if (cancelled || err?.name === 'AbortError') return;
        console.error('Failed to load network-backed 15-minute city isochrones:', err);
        setPlanningIsochronesGeoJSON(null);
        setPlanningOverlayError(err?.message || 'Failed to compute walking contours');
      } finally {
        if (!cancelled) setPlanningOverlayLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [activeLayers, selectedErf?.id, selectedErf?.sg26, selectedErf?.center, selectedCenterStr, fetchImpl, getIdToken]);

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
