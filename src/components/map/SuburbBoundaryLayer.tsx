/**
 * ============================================================
 * FILE: src/components/map/SuburbBoundaryLayer.tsx
 * PURPOSE:
 *   Renders official City of Cape Town suburb/ward boundary polygons
 *   (118 wards from ODP_SPLIT_5/layer 6) as a default-on, clickable,
 *   hoverable MapLibre layer. Clicking a suburb adds it to the active
 *   geographic scope (multi-suburb, additive); hovering highlights the
 *   boundary and shows the ward name. Geometry is fetched live from the
 *   municipal wards FeatureServer via /api/proxy; no polygon is ever
 *   derived, interpolated or fabricated in the browser.
 *
 * RESPONSIBILITIES:
 *   - Fetch suburb/ward polygons from ODP_SPLIT_5/layer 6 via cctOpenDataClient
 *   - Reject Null-Island ([0,0]) and out-of-extent geometry before it reaches the map
 *   - Declare fill, stroke and label MapLibre layers from design tokens via maplibreTokens
 *   - Click: add ward to geographic scope via useGeographicScope; feature-state selected
 *   - Hover: temporary highlight + ward name tooltip via feature-state
 *   - Expose load status for the 10 core UI states (loading, empty, error, partial)
 *
 * ARCHITECTURE ROLE:
 *   Map overlay mounted from MapPage inside the MapWorkspaceProvider. It is
 *   deliberately queryable-only: geometry arrives at runtime through the
 *   CCT ODP client, not through a tile endpoint. Interoperates with
 *   GeographicScopeBar (scope chips) and any scope-aware filter/analysis
 *   component.
 *
 * KEY ELEMENTS:
 *   - SuburbBoundaryLayer (default export component)
 *   - SUBURB_BOUNDARY_LAYER_IDS (source + fill/line/symbol/hover layer ids)
 *   - isRenderableSuburbGeometry (Null-Island guard, exported for tests)
 *   - SuburbBoundaryStatus (load state union)
 *   - Ward feature-id: promoted uppercase `OBJECTID` via `<Source promoteId="OBJECTID">` for feature-state lookups
 *
 * DEPENDENCIES:
 *   - react-map-gl/maplibre (useMap, type MapMouseEvent, Source, Layer)
 *   - ../source_connectors/cctOpenDataClient (queryAllCctSuburbWardsGeoJson)
 *   - ./maplibreTokens (readMapPaintTokens)
 *   - ./hooks/useGeographicScope (addSuburb, activeSuburbs, isInScope)
 *
 * DATA FLOW:
 *   Input:
 *     visible, bbox [minLng, minLat, maxLng, maxLat], themeKey, onStatusChange
 *   Output:
 *     A GeoJSON source and four MapLibre layers; status callbacks to the host
 *     'capewise:suburb-selected' CustomEvent on click
 *   Events:
 *     map click -> useGeographicScope.addSuburb(wardName)
 *     map mousemove -> hover highlight + tooltip
 * ============================================================
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useMap } from 'react-map-gl/maplibre';
import type { MapMouseEvent } from 'react-map-gl/maplibre';
import { Source, Layer, type LayerProps } from 'react-map-gl/maplibre';
import type { FeatureCollection } from 'geojson';
import { queryAllCctSuburbWardsGeoJson } from '@/source_connectors/cctOpenDataClient';
import { readMapPaintTokens } from './maplibreTokens';
import { useGeographicScope } from '@/hooks/useGeographicScope';

export const SUBURB_BOUNDARY_LAYER_IDS = {
  source: 'suburb-boundaries-source',
  fill: 'suburb-boundaries-fill',
  line: 'suburb-boundaries-line',
  symbol: 'suburb-boundaries-symbol',
  hover: 'suburb-boundaries-hover',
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

function readWardObjectId(props: Record<string, unknown> | null | undefined): number | null {
  if (!props) return null;
  const raw = props.OBJECTID;
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string' && raw.trim() !== '') {
    const parsed = Number(raw);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

const HOVER_LAYER: LayerProps = {
  id: SUBURB_BOUNDARY_LAYER_IDS.hover,
  type: 'line',
  source: SUBURB_BOUNDARY_LAYER_IDS.source,
  paint: {
    'line-color': '#f59e0b', // amber-500 hover highlight
    'line-width': 4,
    'line-opacity': 0.9,
    'line-dasharray': [4, 2],
  },
  filter: ['==', ['get', 'WARD_NAME'], ''],
};

export default function SuburbBoundaryLayer({
  visible,
  bbox,
  themeKey,
  onStatusChange,
}: SuburbBoundaryLayerProps) {
  const mapRef = useMap();
  const [geometry, setGeometry] = useState<FeatureCollection>(EMPTY_COLLECTION);
  const tokens = useMemo(() => {
    void themeKey;
    return readMapPaintTokens();
  }, [themeKey]);
  const statusRef = useRef<SuburbBoundaryStatus>('idle');
  const {
    addSuburb,
    activeSuburbs,
    isInScope,
  } = useGeographicScope();
  const hoveredWardIdRef = useRef<number | null>(null);

  const publishStatus = (next: SuburbBoundaryStatus, detail?: { featureCount?: number; message?: string }) => {
    statusRef.current = next;
    onStatusChange?.(next, detail);
  };
  const publishStatusRef = useRef(publishStatus);
  publishStatusRef.current = publishStatus;

  // Fetch all 118 wards when the layer becomes visible. Small enough to load once.
  useEffect(() => {
    if (!visible) {
      hoveredWardIdRef.current = null;
      setGeometry(EMPTY_COLLECTION);
      if (statusRef.current !== 'idle') publishStatusRef.current('idle');
      return;
    }
    let cancelled = false;
    publishStatusRef.current('loading');
    queryAllCctSuburbWardsGeoJson()
      .then((collection) => {
        if (cancelled) return;
        const arcgisError = (collection as { error?: { code?: number; message?: string } } | undefined)?.error;
        if (arcgisError) {
          const message = arcgisError.message || 'ArcGIS ward geometry request failed';
          setGeometry(EMPTY_COLLECTION);
          publishStatusRef.current('error', { message });
          return;
        }
        const rawFeatures = Array.isArray(collection?.features) ? collection.features : [];
        const features = rawFeatures.filter((f) => isRenderableSuburbGeometry((f as { geometry?: unknown })?.geometry));
        const truncated = (collection as { exceededTransferLimit?: boolean } | undefined)?.exceededTransferLimit === true;

        setGeometry({ type: 'FeatureCollection', features } as FeatureCollection);

        if (features.length === 0) {
          publishStatusRef.current(truncated ? 'partial' : 'empty', { featureCount: 0, message: truncated ? 'Suburb geometry request exceeded the source transfer limit' : undefined });
          return;
        }
        publishStatusRef.current(truncated ? 'partial' : 'ready', { featureCount: features.length, message: truncated ? 'Suburb geometry request exceeded the source transfer limit' : undefined });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        const message = error instanceof Error ? error.message : 'Suburb geometry request failed';
        setGeometry(EMPTY_COLLECTION);
        publishStatusRef.current('error', { message });
      });

    return () => {
      cancelled = true;
    };
  }, [visible]);

  // Hooks must run unconditionally: the early return below would otherwise
  // skip these and change the hook count between renders (React error #310).
  // --- Interaction handlers (imperative; layers are declarative) ---
  useEffect(() => {
    const mapInstance = mapRef.current?.getMap();
    if (!mapInstance) return;

    let rafId: number | null = null;
    let pendingPoint: MapMouseEvent['point'] | null = null;

    const cancelPendingHoverFrame = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      pendingPoint = null;
    };

    const handleMouseMove = (e: MapMouseEvent) => {
      pendingPoint = e.point;
      if (rafId !== null) return;

      rafId = requestAnimationFrame(() => {
        rafId = null;
        const point = pendingPoint;
        pendingPoint = null;
        if (!point) return;
        if (!mapInstance.getLayer(SUBURB_BOUNDARY_LAYER_IDS.fill)) return;

        const features = mapInstance.queryRenderedFeatures(point, {
          layers: [SUBURB_BOUNDARY_LAYER_IDS.fill],
        });
        const props = features.length > 0
          ? (features[0].properties as Record<string, unknown> | undefined)
          : null;
        const rawFeatureId = features[0]?.id;
        const wardId =
          readWardObjectId(props) ??
          (typeof rawFeatureId === 'number' && Number.isFinite(rawFeatureId) ? rawFeatureId : null);

        if (wardId !== hoveredWardIdRef.current) {
          if (hoveredWardIdRef.current !== null) {
            mapInstance.setFeatureState(
              { source: SUBURB_BOUNDARY_LAYER_IDS.source, id: hoveredWardIdRef.current },
              { hover: false }
            );
          }
          hoveredWardIdRef.current = wardId;
          if (wardId !== null) {
            mapInstance.setFeatureState(
              { source: SUBURB_BOUNDARY_LAYER_IDS.source, id: wardId },
              { hover: true }
            );
            if (mapInstance.getLayer(SUBURB_BOUNDARY_LAYER_IDS.hover)) {
              mapInstance.setFilter(SUBURB_BOUNDARY_LAYER_IDS.hover, ['==', ['id'], wardId]);
            }
          } else if (mapInstance.getLayer(SUBURB_BOUNDARY_LAYER_IDS.hover)) {
            mapInstance.setFilter(SUBURB_BOUNDARY_LAYER_IDS.hover, ['==', ['get', 'WARD_NAME'], '']);
          }
        }
      });
    };

    const handleClick = (e: MapMouseEvent) => {
      const features = mapInstance.queryRenderedFeatures(e.point, {
        layers: [SUBURB_BOUNDARY_LAYER_IDS.fill],
      });
      if (features.length === 0) return;

      const props = features[0].properties as Record<string, unknown> | undefined;
      const wardName = typeof props?.WARD_NAME === 'string' ? props.WARD_NAME : null;
      const objectId = readWardObjectId(props);
      if (!wardName || objectId === null) return;

      mapInstance.setFeatureState(
        { source: SUBURB_BOUNDARY_LAYER_IDS.source, id: objectId },
        { selected: true }
      );

      addSuburb(wardName);

      mapInstance.getContainer().dispatchEvent(
        new CustomEvent('capewise:suburb-selected', {
          detail: { suburbName: wardName, objectId, lngLat: e.lngLat },
        })
      );
    };

    const handleMouseLeave = () => {
      cancelPendingHoverFrame();
      const prevWardId = hoveredWardIdRef.current;
      if (prevWardId === null) return;
      hoveredWardIdRef.current = null;
      mapInstance.setFeatureState(
        { source: SUBURB_BOUNDARY_LAYER_IDS.source, id: prevWardId },
        { hover: false }
      );
      if (mapInstance.getLayer(SUBURB_BOUNDARY_LAYER_IDS.hover)) {
        mapInstance.setFilter(SUBURB_BOUNDARY_LAYER_IDS.hover, ['==', ['get', 'WARD_NAME'], '']);
      }
    };

    mapInstance.on('mousemove', SUBURB_BOUNDARY_LAYER_IDS.fill, handleMouseMove);
    mapInstance.on('click', SUBURB_BOUNDARY_LAYER_IDS.fill, handleClick);
    mapInstance.on('mouseleave', SUBURB_BOUNDARY_LAYER_IDS.fill, handleMouseLeave);

    return () => {
      cancelPendingHoverFrame();
      hoveredWardIdRef.current = null;
      mapInstance.off('mousemove', SUBURB_BOUNDARY_LAYER_IDS.fill, handleMouseMove);
      mapInstance.off('click', SUBURB_BOUNDARY_LAYER_IDS.fill, handleClick);
      mapInstance.off('mouseleave', SUBURB_BOUNDARY_LAYER_IDS.fill, handleMouseLeave);
    };
  }, [mapRef, addSuburb]);

  // Update feature-state selected when activeSuburbs changes (scope changes from elsewhere)
  useEffect(() => {
    const mapInstance = mapRef.current?.getMap();
    if (!mapInstance || !mapInstance.getSource(SUBURB_BOUNDARY_LAYER_IDS.source)) return;
    geometry.features.forEach((f) => {
      const props = f.properties as Record<string, unknown> | null | undefined;
      const wardName = typeof props?.WARD_NAME === 'string' ? props.WARD_NAME : null;
      const objectId = readWardObjectId(props);
      if (!wardName || objectId === null) return;
      const selected = isInScope(wardName);
      mapInstance.setFeatureState(
        { source: SUBURB_BOUNDARY_LAYER_IDS.source, id: objectId },
        { selected }
      );
    });
  }, [mapRef, activeSuburbs, isInScope, geometry]);

  const fillLayer = useMemo<LayerProps>(
    () => ({
      id: SUBURB_BOUNDARY_LAYER_IDS.fill,
      type: 'fill',
      source: SUBURB_BOUNDARY_LAYER_IDS.source,
      paint: {
        ...(tokens.fill ? { 'fill-color': tokens.fill } : {}),
        'fill-opacity': 0.15,
      },
    }),
    [tokens]
  );

  const lineLayer = useMemo<LayerProps>(
    () => ({
      id: SUBURB_BOUNDARY_LAYER_IDS.line,
      type: 'line',
      source: SUBURB_BOUNDARY_LAYER_IDS.source,
      paint: {
        ...(tokens.line ? { 'line-color': tokens.line } : {}),
        'line-width': 1.5,
      },
    }),
    [tokens]
  );

  const symbolLayer = useMemo<LayerProps>(
    () => ({
      id: SUBURB_BOUNDARY_LAYER_IDS.symbol,
      type: 'symbol',
      source: SUBURB_BOUNDARY_LAYER_IDS.source,
      minzoom: 11,
      layout: {
        'text-field': ['coalesce', ['get', 'WARD_NAME'], ''],
        'text-font': ['Noto Sans Bold'],
        'text-size': 11,
        'text-allow-overlap': false,
      },
      paint: {
        ...(tokens.label ? { 'text-color': tokens.label } : {}),
        ...(tokens.halo ? { 'text-halo-color': tokens.halo } : {}),
        'text-halo-width': 1.2,
      },
    }),
    [tokens]
  );

  if (!visible || geometry.features.length === 0) return null;

  return (
    <Source id={SUBURB_BOUNDARY_LAYER_IDS.source} type="geojson" data={geometry} promoteId="OBJECTID">
      <Layer {...fillLayer} />
      <Layer {...lineLayer} />
      <Layer {...symbolLayer} />
      <Layer {...HOVER_LAYER} />
    </Source>
  );
}
