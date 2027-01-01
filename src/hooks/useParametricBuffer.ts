/**
 * ============================================================
 * FILE: src/hooks/useParametricBuffer.ts
 * PURPOSE:
 *   Parametric buffer workflow state for CapeWise. Wraps EPSG:4326-
 *   guarded, unit-aware Turf.js buffer generation (steps 64) and
 *   intersection queries so UI panels can drive buffer creation,
 *   validation, clearing/replacement, and result introspection.
 *
 * RESPONSIBILITIES:
 *   - Maintain center (LngLatTuple), distance, unit, and buffer error
 *   - Convert between user units (meters/kilometers/feet/miles) and
 *     canonical meters for Turf buffer + validation (<50000m)
 *   - Validate EPSG:4326 Null-Island/range and radius guards and surface
 *     human-readable error states for panel empty/error UIs
 *   - Expose generate(), setCenter(), setDistance(), setUnit(), clear()
 *   - Keep bufferFeature (Feature<Polygon>) ready for MapLibre layer
 *   - Optionally run intersection via spatialAnalysisBus when allFeatures present
 *
 * ARCHITECTURE ROLE:
 *   Consumed by ParametricBufferPanel and MapPage buffer wiring. Delegates
 *   true geometry construction to spatialAnalysisBus.createParametricBuffer
 *   and intersection to queryIntersectingFeatures. Buffer GeoJSON is EPSG:4326
 *   storage; MapLibre reprojects to EPSG:3857 viewport on the fly.
 *
 * KEY ELEMENTS:
 *   - useParametricBuffer(initialCenter?)
 *   - ParametricBufferState (center/distance/unit/bufferFeature/error/isValid)
 *   - helpers toMeters / buffer lifecycle
 *
 * DEPENDENCIES:
 *   - @/types/domain (LngLatTuple, assertValidLngLat)
 *   - @/services/spatialAnalysisBus (createParametricBuffer, queryIntersectingFeatures)
 *
 * DATA FLOW:
 *   Input:
 *     Caller-supplied center [lng, lat], distance number, unit enum,
 *     optional allFeatures seam for post-buffer intersection.
 *   Output:
 *     Buffer Feature + validation state + helpers for rendering layers
 *     and result counts (EPSG:4326 storage, 3857 viewport rendering).
 *
 * CHANGE NOTES:
 *   - Radius validation is strictly >0 && <50000m (<50km)
 *   - Steps fixed at 64 for smoothness; not exposed to UI
 *   - On clear(), bufferFeature and intersection results reset, but center/distance/unit persist
 *
 * AI AGENT NOTES:
 *   - Always store buffer in EPSG:4326; do not reproject before render —
 *     MapLibre handles EPSG:3857 viewport reprojection natively
 *   - Surface error states directly in ParametricBufferPanel with state-error tokens
 * ============================================================
 */

import { useCallback, useMemo, useRef, useState } from 'react';
import type { LngLatTuple } from '@/types/domain';
import {
  type BufferUnit,
  isValidBufferRadiusMeters,
  toMeters,
  validateLngLat,
} from '@/services/spatialBufferUnits';
import { loadSpatialAnalysisBus } from '@/services/spatialAnalysisBusLoader';

export interface ParametricBufferState {
  center: LngLatTuple | null;
  distance: number;
  unit: BufferUnit;
  radiusMeters: number;
  bufferFeature: GeoJSON.Feature<GeoJSON.Polygon> | null;
  isValid: boolean;
  error: string | null;
  intersectingCount: number;
  groupedResults: Array<{ category: string; count: number; features: unknown[] }>;
}

export function useParametricBuffer(initialCenter?: LngLatTuple | null) {
  const [center, setCenter] = useState<LngLatTuple | null>(initialCenter ?? null);
  const [distance, setDistance] = useState<number>(500);
  const [unit, setUnit] = useState<BufferUnit>('meters');
  const [bufferFeature, setBufferFeature] = useState<GeoJSON.Feature<GeoJSON.Polygon> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [intersecting, setIntersecting] = useState<{ flat: unknown[]; grouped: Array<{ category: string; count: number; features: unknown[] }> } | null>(null);
  const bufferOpSeqRef = useRef(0);
  const reconcileSeqRef = useRef(0);

  const radiusMeters = useMemo(() => {
    if (!Number.isFinite(distance)) return 0;
    return toMeters(distance, unit);
  }, [distance, unit]);

  const radiusValid = useMemo(() => isValidBufferRadiusMeters(radiusMeters), [radiusMeters]);
  const centerValid = useMemo(() => (center ? validateLngLat(center) : { valid: false, reason: 'No center selected.' } as const), [center]);

  const canGenerate = useMemo(() => {
    return centerValid.valid && radiusValid.valid;
  }, [centerValid, radiusValid]);

  const isValid = canGenerate && !error && !!bufferFeature;

  const generate = useCallback(
    async (opts?: { center?: LngLatTuple; distance?: number; unit?: BufferUnit; allFeatures?: unknown[] }) => {
      const c = opts?.center ?? center;
      const d = opts?.distance ?? distance;
      const u = opts?.unit ?? unit;

      if (!c) {
        setError('Select a feature or click the map to choose a buffer center.');
        return null;
      }
      const cValid = validateLngLat(c);
      if (!cValid.valid) {
        setError(cValid.reason ?? 'Invalid center coordinate.');
        return null;
      }
      const m = toMeters(d, u);
      const rCheck = isValidBufferRadiusMeters(m);
      if (!rCheck.valid) {
        setError(rCheck.reason ?? 'Invalid radius.');
        return null;
      }
      const reqId = ++bufferOpSeqRef.current;
      reconcileSeqRef.current += 1;
      let bus: Awaited<ReturnType<typeof loadSpatialAnalysisBus>>;
      try {
        bus = await loadSpatialAnalysisBus();
      } catch (err) {
        if (reqId === bufferOpSeqRef.current) {
          setError(err instanceof Error ? err.message : 'Failed to load buffer analysis module.');
        }
        return null;
      }
      if (reqId !== bufferOpSeqRef.current) {
        return null;
      }
      const result = bus.createParametricBuffer(c, d, u);
      if (!result.isValid || !result.feature) {
        setError(result.error ?? 'Failed to generate buffer.');
        setBufferFeature(null);
        setIntersecting(null);
        return null;
      }
      setCenter(c);
      setDistance(d);
      setUnit(u);
      setBufferFeature(result.feature);
      setError(null);

      // Optional intersection
      if (opts?.allFeatures) {
        try {
          const res = bus.queryIntersectingFeatures(result.feature, opts.allFeatures as unknown[]);
          setIntersecting(res);
        } catch {
          setIntersecting(null);
        }
      } else {
        setIntersecting(null);
      }
      return result.feature;
    },
    [center, distance, unit]
  );

  const clear = useCallback(() => {
    bufferOpSeqRef.current += 1;
    reconcileSeqRef.current += 1;
    setBufferFeature(null);
    setError(null);
    setIntersecting(null);
  }, []);

  const reconcileIntersecting = useCallback(
    async (allFeatures: unknown[]) => {
      if (!bufferFeature) {
        setIntersecting(null);
        return null;
      }
      const reqId = ++reconcileSeqRef.current;
      try {
        const { queryIntersectingFeatures } = await loadSpatialAnalysisBus();
        if (reqId !== reconcileSeqRef.current) return null;
        const res = queryIntersectingFeatures(bufferFeature as unknown as GeoJSON.Feature, allFeatures as unknown[]);
        setIntersecting(res);
        return res;
      } catch {
        if (reqId === reconcileSeqRef.current) {
          setIntersecting(null);
        }
        return null;
      }
    },
    [bufferFeature]
  );

  const state: ParametricBufferState = useMemo(
    () => ({
      center,
      distance,
      unit,
      radiusMeters,
      bufferFeature,
      isValid,
      error,
      intersectingCount: intersecting?.flat.length ?? 0,
      groupedResults: intersecting?.grouped ?? []
    }),
    [center, distance, unit, radiusMeters, bufferFeature, isValid, error, intersecting]
  );

  return {
    center,
    distance,
    unit,
    radiusMeters,
    bufferFeature,
    error,
    isValid,
    canGenerate,
    centerValid,
    radiusValid,
    state,
    setCenter,
    setDistance,
    setUnit,
    generate,
    clear,
    reconcileIntersecting,
    intersectingFlat: intersecting?.flat ?? [],
    intersectingGrouped: intersecting?.grouped ?? []
  };
}
