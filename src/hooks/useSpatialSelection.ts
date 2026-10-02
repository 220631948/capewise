/**
 * ============================================================
 * FILE: src/hooks/useSpatialSelection.ts
 * PURPOSE:
 *   ArcGIS Pro-inspired spatial selection state for CapeWise. Provides
 *   single, multi (Ctrl/Cmd+Shift + click), lasso/polygon, and box/
 *   rectangle selection semantics with keyboard (Enter/Space) activation,
 *   hover distinct from selection, selected-count badge, and durable
 *   GeoJSON selection layer payloads.
 *
 * RESPONSIBILITIES:
 *   - Maintain a Map<string, SelectedFeature> with stable ids (OBJECTID,
 *     ERF_NO, or generated id)
 *   - Expose selection modes: single, multi, lasso, box
 *   - Provide helpers: selectOne, toggleOne, addMany, removeOne, clear,
 *     isSelected, derived selectedIds/selectedFeatures/selectedCount,
 *     selectionCollection (FeatureCollection for map layers)
 *   - Handle Ctrl/Cmd additive semantics and Shift range semantics via
 *     caller-provided modifier flags
 *   - Support lasso/box via polygon-geometry intersection (bus helper)
 *
 * ARCHITECTURE ROLE:
 *   Consumed by MapPage selection handlers, SelectionToolbar, and
 *   IntersectionResultsPanel. Works with the single ingestion seam
 *   `collectAllVectorFeatures` and `queryIntersectingFeatures` from
 *   spatialAnalysisBus. Selection state lives in memory (not persisted)
 *   and is reflected in CadastreDataTableModal via selectedIds prop.
 *
 * KEY ELEMENTS:
 *   - SelectionMode union: 'single' | 'multi' | 'lasso' | 'box'
 *   - SelectedFeature interface (id, sourceId, feature, properties, geometry, lngLat)
 *   - useSpatialSelection() hook return shape
 *
 * DEPENDENCIES:
 *   - react (useState, useCallback, useMemo)
 *   - @/services/spatialAnalysisBus (queryIntersectingFeatures)
 *   - @turf/helpers (feature), @turf/centroid (modular; never the barrel)
 *
 * DATA FLOW:
 *   Input:
 *     Caller-supplied feature objects (GeoJSON Feature | parcel record |
 *     map queryRenderedFeature) and mode toggles.
 *   Output:
 *     Selection state + selectionCollection (GeoJSON FeatureCollection)
 *     rendered by SelectionHighlightLayers on MapLibre.
 *
 * CHANGE NOTES:
 *   - Multi-select preserves prior selection; single replaces it
 *   - Lasso/box accept either a GeoJSON Polygon geometry or a Feature
 *     and internally run true intersection to populate selection
 *   - Keyboard accessibility: callers should call selectOne/toggleOne on
 *     Enter/Space for the focused feature
 *   - 2026-09-16 perf: modular @turf/helpers + @turf/centroid replace the
 *     @turf/turf barrel (zero call-site changes via `turf` shim).
 *
 * AI AGENT NOTES:
 *   - Do NOT confuse hover (transient amber dashed) with selection
 *     (persistent primary-500 solid fill + outline)
 *   - Keep selection ids stable across vector refreshes: prefer
 *     feature.id || properties.OBJECTID || properties.ERF_NO
 *   - Preserve selection while switching RightDetailDrawer tabs/panels —
 *     state is owned here, not by the drawer
 * ============================================================
 */

import { useCallback, useMemo, useState } from 'react';
// Modular @turf imports (tree-shaken): same v7 functions the @turf/turf barrel
// re-exports; keeps the monolith out of the initial MapPage bundle (TBT).
import { feature } from '@turf/helpers';
import centroid from '@turf/centroid';

const turf = { feature, centroid };
import { queryIntersectingFeatures } from '@/services/spatialAnalysisBus';

export type SelectionMode = 'single' | 'multi' | 'lasso' | 'box';

export interface SelectedFeature {
  id: string;
  sourceId: string;
  feature: GeoJSON.Feature;
  properties: Record<string, unknown>;
  geometry: GeoJSON.Geometry;
  lngLat?: [number, number];
}

function deriveFeatureId(feature: GeoJSON.Feature & { layer?: { id: string } }): string {
  const props = (feature.properties ?? {}) as Record<string, unknown>;
  const candidate =
    (feature.id as string | undefined) ??
    (props.OBJECTID as string | number | undefined)?.toString() ??
    (props.id as string | undefined) ??
    (props.ERF_NO as string | undefined) ??
    (props.erfNumber as string | undefined);
  if (candidate) return String(candidate);
  // fallback: hash geometry coordinates prefix
  try {
    const geom = feature.geometry as unknown as { coordinates?: unknown };
    const coordStr = JSON.stringify(geom.coordinates)?.slice(0, 40) ?? Math.random().toString(36).slice(2, 8);
    return `feat-${coordStr.replace(/[^a-zA-Z0-9]/g, '')}`;
  } catch {
    return `feat-${Math.random().toString(36).slice(2, 8)}`;
  }
}

function toLngLat(feature: GeoJSON.Feature): [number, number] | undefined {
  try {
    const geom = feature.geometry as GeoJSON.Geometry;
    if (geom.type === 'Point') {
      return (geom as GeoJSON.Point).coordinates as [number, number];
    }
    const centroid = turf.centroid(feature as unknown as GeoJSON.Feature);
    return (centroid.geometry.coordinates as [number, number]);
  } catch {
    return undefined;
  }
}

export function useSpatialSelection() {
  const [mode, setMode] = useState<SelectionMode>('single');
  const [selected, setSelected] = useState<Map<string, SelectedFeature>>(new Map());
  const [lastSelectedId, setLastSelectedId] = useState<string | null>(null);

  const selectedIds = useMemo(() => new Set(selected.keys()), [selected]);
  const selectedFeatures = useMemo(() => Array.from(selected.values()), [selected]);
  const selectedCount = selected.size;

  const selectionCollection = useMemo<GeoJSON.FeatureCollection>(() => {
    return {
      type: 'FeatureCollection',
      features: selectedFeatures.map((s) => s.feature)
    };
  }, [selectedFeatures]);

  const isSelected = useCallback((id: string) => selected.has(String(id)), [selected]);

  const selectOne = useCallback((rawFeature: unknown) => {
    const feature = rawFeature as GeoJSON.Feature & { layer?: { id: string } };
    if (!feature?.geometry) return;
    const id = deriveFeatureId(feature);
    const props = (feature.properties ?? {}) as Record<string, unknown>;
    const sourceId = (feature as { layer?: { id: string } }).layer?.id ?? (props.layerId as string) ?? 'unknown';
    const next: SelectedFeature = {
      id,
      sourceId,
      feature: feature as GeoJSON.Feature,
      properties: props,
      geometry: feature.geometry,
      lngLat: toLngLat(feature as GeoJSON.Feature)
    };
    setSelected(new Map([[id, next]]));
    setLastSelectedId(id);
  }, []);

  const toggleOne = useCallback((rawFeature: unknown) => {
    const feature = rawFeature as GeoJSON.Feature & { layer?: { id: string } };
    if (!feature?.geometry) return;
    const id = deriveFeatureId(feature);
    setSelected((prev) => {
      const next = new Map(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        const props = (feature.properties ?? {}) as Record<string, unknown>;
        const sourceId = (feature as { layer?: { id: string } }).layer?.id ?? (props.layerId as string) ?? 'unknown';
        next.set(id, {
          id,
          sourceId,
          feature: feature as GeoJSON.Feature,
          properties: props,
          geometry: feature.geometry,
          lngLat: toLngLat(feature as GeoJSON.Feature)
        });
      }
      return next;
    });
    setLastSelectedId(id);
  }, []);

  const addMany = useCallback((rawFeatures: unknown[]) => {
    const list = rawFeatures as Array<GeoJSON.Feature & { layer?: { id: string } }>;
    if (!list?.length) return;
    setSelected((prev) => {
      const next = new Map(prev);
      list.forEach((feature) => {
        if (!feature?.geometry) return;
        const id = deriveFeatureId(feature);
        const props = (feature.properties ?? {}) as Record<string, unknown>;
        const sourceId = (feature as { layer?: { id: string } }).layer?.id ?? (props.layerId as string) ?? 'unknown';
        next.set(id, {
          id,
          sourceId,
          feature: feature as GeoJSON.Feature,
          properties: props,
          geometry: feature.geometry,
          lngLat: toLngLat(feature as GeoJSON.Feature)
        });
      });
      return next;
    });
  }, []);

  const replaceWithMany = useCallback((rawFeatures: unknown[]) => {
    const list = rawFeatures as Array<GeoJSON.Feature & { layer?: { id: string } }>;
    const next = new Map<string, SelectedFeature>();
    list.forEach((feature) => {
      if (!feature?.geometry) return;
      const id = deriveFeatureId(feature);
      const props = (feature.properties ?? {}) as Record<string, unknown>;
      const sourceId = (feature as { layer?: { id: string } }).layer?.id ?? (props.layerId as string) ?? 'unknown';
      next.set(id, {
        id,
        sourceId,
        feature: feature as GeoJSON.Feature,
        properties: props,
        geometry: feature.geometry,
        lngLat: toLngLat(feature as GeoJSON.Feature)
      });
    });
    setSelected(next);
    if (next.size > 0) setLastSelectedId(Array.from(next.keys())[0] ?? null);
  }, []);

  const removeOne = useCallback((id: string) => {
    const key = String(id);
    setSelected((prev) => {
      if (!prev.has(key)) return prev;
      const next = new Map(prev);
      next.delete(key);
      return next;
    });
    if (lastSelectedId === key) setLastSelectedId(null);
  }, [lastSelectedId]);

  const clear = useCallback(() => {
    setSelected(new Map());
    setLastSelectedId(null);
  }, []);

  /**
   * Lasso/polygon selection: given a polygon geometry/feature and a seam-collected
   * feature array, compute intersecting features via the bus and replace or add.
   * Caller decides additive vs replace based on modifier keys.
   */
  const selectByPolygon = useCallback(
    (polygon: GeoJSON.Geometry | GeoJSON.Feature, allFeatures: unknown[], additive = false) => {
      if (!polygon) return;
      const polygonFeature: GeoJSON.Feature =
        (polygon as GeoJSON.Feature).type === 'Feature'
          ? (polygon as GeoJSON.Feature)
          : turf.feature(polygon as GeoJSON.Geometry);
      const { flat } = queryIntersectingFeatures(polygonFeature, allFeatures);
      if (additive) addMany(flat as unknown[]);
      else replaceWithMany(flat as unknown[]);
      return flat;
    },
    [addMany, replaceWithMany]
  );

  return {
    mode,
    setMode,
    selected,
    selectedIds,
    selectedFeatures,
    selectedCount,
    selectionCollection,
    isSelected,
    selectOne,
    toggleOne,
    addMany,
    replaceWithMany,
    removeOne,
    clear,
    selectByPolygon,
    lastSelectedId
  };
}
