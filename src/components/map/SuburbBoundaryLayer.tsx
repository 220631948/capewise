/**
 * ============================================================
 * FILE: src/components/map/SuburbBoundaryLayer.tsx
 * PURPOSE:
 *   Renders official City of Cape Town suburb boundary polygons as a
 *   default-on, independently toggleable MapLibre layer, and reports the
 *   load outcome (including truncation) so the surrounding UI can state
 *   honestly what is on screen. Geometry is fetched live from the municipal
 *   suburbs FeatureServer; no polygon is ever derived, interpolated or
 *   fabricated in the browser.
 *
 * RESPONSIBILITIES:
 *   - Fetch suburb polygons from the curated open-data catalog through /api/proxy
 *   - Reject Null-Island ([0,0]) and out-of-extent geometry before it reaches the map
 *   - Declare fill, stroke and label MapLibre layers from design tokens
 *   - Expose load status for the 10 core UI states (loading, empty, error, partial)
 *
 * ARCHITECTURE ROLE:
 *   Map overlay mounted from MapPage inside the MapWorkspaceProvider. It is
 *   deliberately queryable-only, matching the CctSources pattern: it is not an
 *   entry in ALL_SOURCES/MapSourceContract because its data arrives at runtime
 *   through the ArcGIS client, not through a tile endpoint.
 *
 * KEY ELEMENTS:
 *   - SuburbBoundaryLayer (default export component)
 *   - SUBURB_BOUNDARY_LAYER_IDS (source + fill/line/symbol layer ids)
 *   - isRenderableSuburbGeometry (Null-Island guard, exported for tests)
 *   - SuburbBoundaryStatus (load state union)
 *
 * DEPENDENCIES:
 *   - react-map-gl/maplibre (Source, Layer)
 *   - ../services/openDataCatalogService (CURATED_OPEN_DATASETS, queryOpenDatasetGeoJson)
 *   - ./maplibreTokens (readMapPaintTokens)
 *
 * DATA FLOW:
 *   Input:
 *     visible, bbox [minLng, minLat, maxLng, maxLat], themeKey, onStatusChange
 *   Output:
 *     A GeoJSON source and three MapLibre layers; status callbacks to the host
 *
 * CHANGE NOTES:
 *   - 2026-11-12: Created. Replaces src/components/map/SuburbLayer.tsx, which
 *     dissolved parcel geometry by suburb name and was mounted only from dead
 *     code, so its polygons never reached the map.
 *   - A failed or truncated fetch renders nothing and reports partial failure;
 *     there is no synthetic fallback geometry by deliberate decision.
 *
 * AI AGENT NOTES:
 *   - Interchange stays EPSG:4326 [longitude, latitude]; never reorder to lat/lng.
 *   - Never hardcode a paint color: read it through maplibreTokens.
 *   - The fetch is viewport-scoped, so a far zoom-out can legitimately return
 *     fewer suburbs than exist. Report that as truncated, never as empty.
 * ============================================================
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Source, Layer, type LayerProps } from 'react-map-gl/maplibre';
import type { FeatureCollection } from 'geojson';
import { CURATED_OPEN_DATASETS, queryOpenDatasetGeoJson, type QueryDatasetOptions } from '@/services/openDataCatalogService';
import { readMapPaintTokens } from './maplibreTokens';

export const SUBURB_BOUNDARY_LAYER_IDS = {
  source: 'suburb-boundaries-source',
  fill: 'suburb-boundaries-fill',
  line: 'suburb-boundaries-line',
  symbol: 'suburb-boundaries-symbol',
} as const;

export type SuburbBoundaryStatus =
  | 'idle'
  | 'loading'
  | 'ready'
  | 'partial'
  | 'empty'
  | 'error';

export interface SuburbBoundaryLayerProps {
  visible: boolean;
  /** Viewport extent [minLng, minLat, maxLng, maxLat] in EPSG:4326. */
  bbox?: [number, number, number, number];
  /** Theme identity; change re-resolves paint tokens so dark mode is honoured. */
  themeKey?: string;
  onStatusChange?: (status: SuburbBoundaryStatus, detail?: { featureCount?: number; message?: string }) => void;
}

/** ArcGIS refuses envelopes this wide; keep requests to a sane viewport. */
const MAX_FEATURE_REQUEST = 2000;

const SUBURB_DATASET_ID = 'cct-valuations-2022-2025';

/**
 * Null-Island + extent guard. Rejects the [0,0] sentinel, non-finite values and
 * coordinates outside the Western Cape envelope. Exported so tests can pin the
 * contract without mounting a map.
 */
export function isRenderableSuburbGeometry(geometry: unknown): boolean {
  if (!geometry || typeof geometry !== 'object') return false;
  const type = (geometry as { type?: unknown }).type;
  if (type !== 'Polygon' && type !== 'MultiPolygon') return false;

  const coordinates = (geometry as { coordinates?: unknown }).coordinates;
  if (!Array.isArray(coordinates)) return false;

  const visit = (node: unknown): boolean => {
    if (!Array.isArray(node)) return false;
    if (typeof node[0] === 'number' && typeof node[1] === 'number') {
      const [lng, lat] = [node[0], node[1]];
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) return false;
      if (lng === 0 && lat === 0) return false;
      // Western Cape envelope, generous padding around Cape Town.
      if (lng < 16.0 || lng > 25.0) return false;
      if (lat < -35.5 || lat > -30.0) return false;
      return true;
    }
    return node.every(visit);
  };

  return visit(coordinates);
}

const EMPTY_COLLECTION: FeatureCollection = {
  type: 'FeatureCollection',
  features: [],
};

export default function SuburbBoundaryLayer({
  visible,
  bbox,
  themeKey,
  onStatusChange,
}: SuburbBoundaryLayerProps) {
  const [geometry, setGeometry] = useState<FeatureCollection>(EMPTY_COLLECTION);
  const tokens = useMemo(() => readMapPaintTokens(), [themeKey]);
  const statusRef = useRef<SuburbBoundaryStatus>('idle');

  const publishStatus = (next: SuburbBoundaryStatus, detail?: { featureCount?: number; message?: string }) => {
    statusRef.current = next;
    onStatusChange?.(next, detail);
  };

  const bboxKey = bbox ? bbox.join(',') : '';
  const debouncedBboxKey = useDebouncedValue(bboxKey, 400);

  useEffect(() => {
    if (!visible) {
      setGeometry(EMPTY_COLLECTION);
      if (statusRef.current !== 'idle') publishStatus('idle');
      return;
    }
    let cancelled = false;
    const dataset = CURATED_OPEN_DATASETS.find((d) => d.id === SUBURB_DATASET_ID);
    if (!dataset) {
      publishStatus('error', { message: 'Suburb dataset is not present in the open-data catalog' });
      return;
    }

    const options: QueryDatasetOptions = { limit: MAX_FEATURE_REQUEST };
    if (debouncedBboxKey) {
      const parsed = debouncedBboxKey.split(',').map(Number);
      if (parsed.length === 4 && parsed.every(Number.isFinite)) {
        options.bbox = [parsed[0], parsed[1], parsed[2], parsed[3]];
      }
    }

    publishStatus('loading');
    queryOpenDatasetGeoJson(dataset, options)
      .then((payload) => {
        if (cancelled) return;
        const collection = payload?.featureCollection;
        const rawFeatures = Array.isArray(collection?.features) ? collection.features : [];
        const features = rawFeatures.filter((f) => isRenderableSuburbGeometry((f as { geometry?: unknown })?.geometry));
        const truncated = (collection as { exceededTransferLimit?: boolean } | undefined)?.exceededTransferLimit === true;

        setGeometry({ type: 'FeatureCollection', features } as FeatureCollection);

        if (features.length === 0) {
          publishStatus(truncated ? 'partial' : 'empty', { featureCount: 0, message: truncated ? 'Suburb geometry request exceeded the source transfer limit' : undefined });
          return;
        }
        publishStatus(truncated ? 'partial' : 'ready', { featureCount: features.length, message: truncated ? 'Suburb geometry request exceeded the source transfer limit' : undefined });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        const message = error instanceof Error ? error.message : 'Suburb geometry request failed';
        setGeometry(EMPTY_COLLECTION);
        publishStatus('error', { message });
      });

    return () => {
      cancelled = true;
    };
  }, [visible, debouncedBboxKey]);

  if (!visible || geometry.features.length === 0) return null;

  // A token that does not resolve is left out of the paint object rather than
  // replaced with a literal: MapLibre falls back to its own default, and the
  // missing token stays visible as a defect instead of hiding behind a constant.
  const fillLayer: LayerProps = {
    id: SUBURB_BOUNDARY_LAYER_IDS.fill,
    type: 'fill',
    source: SUBURB_BOUNDARY_LAYER_IDS.source,
    paint: {
      ...(tokens.fill ? { 'fill-color': tokens.fill } : {}),
      'fill-opacity': 0.15,
    },
  };

  const lineLayer: LayerProps = {
    id: SUBURB_BOUNDARY_LAYER_IDS.line,
    type: 'line',
    source: SUBURB_BOUNDARY_LAYER_IDS.source,
    paint: {
      ...(tokens.line ? { 'line-color': tokens.line } : {}),
      'line-width': 1.5,
    },
  };

  const symbolLayer: LayerProps = {
    id: SUBURB_BOUNDARY_LAYER_IDS.symbol,
    type: 'symbol',
    source: SUBURB_BOUNDARY_LAYER_IDS.source,
    minzoom: 11,
    layout: {
      'text-field': ['coalesce', ['get', 'OFFICIAL_SUBURB'], ['get', 'SUBURB'], ''],
      'text-font': ['Noto Sans Bold'],
      'text-size': 11,
      'text-allow-overlap': false,
    },
    paint: {
      ...(tokens.label ? { 'text-color': tokens.label } : {}),
      ...(tokens.halo ? { 'text-halo-color': tokens.halo } : {}),
      'text-halo-width': 1.2,
    },
  };

  return (
    <Source id={SUBURB_BOUNDARY_LAYER_IDS.source} type="geojson" data={geometry}>
      <Layer {...fillLayer} />
      <Layer {...lineLayer} />
      <Layer {...symbolLayer} />
    </Source>
  );
}

/** Debounces a raw value; used for viewport-driven refetches only. */
function useDebouncedValue<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}
