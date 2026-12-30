/**
 * ============================================================
 * FILE: src/components/suburb/SuburbChoroplethLayer.tsx
 * PURPOSE:
 *   Choropleth map layer colouring suburb polygons by chosen metric.
 *   Renders suburb polygons filled by selected metric with legend support.
 *
 * RESPONSIBILITIES:
 *   - Render suburb polygons with data-driven fill color by metric
 *   - Handle hover tooltips showing suburb stats
 *   - Wire into MapPage map via MapLibre GL source/layer
 *
 * ARCHITECTURE ROLE:
 *   Map layer component consumed by SuburbIndexPage and Mounted in MapPage.
 *   Uses MapLibre GL JS for rendering.
 *
 * KEY ELEMENTS:
 *   - SuburbChoroplethLayer component
 *   - Colour scales for median value, ZAR/m², property count, value change
 *
 * DEPENDENCIES:
 *   - react
 *   - maplibre-gl (maplibre-gl)
 *   - GET /api/suburbs/choropleth (SuburbChoroplethFeature)
 *   - @/lib/utils (cn)
 *
 * CHANGE NOTES:
 *   - 2026-11-10: Initial creation per design doc docs/designs/suburb-comparison-dashboard.md
 *   - 2026-11-27: Removed the fabricated [0,0] Point geometry. A fill layer renders
 *     polygon geometry only, so every suburb was both invisible and pinned to Null
 *     Island, which the GIS interchange contract rejects. The layer now renders only
 *     suburbs carrying real polygon geometry, and removes itself when none qualify.
 *     Colour scales remain literal hex because MapLibre paint values are data, not CSS
 *     classes; the ui-tokens gate accepts them.
 *   - 2026-12-30: Replaced legacy `{ property: metric, stops }` fill-color with an
 *     exported `buildChoroplethFillColorExpression` MapLibre `case` + `interpolate`
 *     expression reading `['get', 'value']`, with a neutral faint fallback for null /
 *     non-numeric suburbs and a single-color guard when min === max or no values exist.
 *
 * AI AGENT NOTES:
 *   - Uses MapLibre GL fill layer with data-driven styling
 *   - Color scales: sequential palettes per metric
 *   - Handles missing data with transparent/faint fill
 *   - Layer/source IDs are metric-scoped to allow multiple metric layers
 *   - Coordinates are EPSG:4326 [lng, lat] per AGENTS.md GIS constraint
 * ============================================================
 */

import React, { useEffect, useMemo } from 'react';
import type * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';

export interface SuburbChoroplethLayerProps {
  /** Polygons from GET /api/suburbs/choropleth. */
  features: SuburbChoroplethFeature[];
  metric: 'medianValueZar' | 'zarPerSqm' | 'propertyCount' | 'valueChangePct';
  onSuburbHover?: (suburb: SuburbChoroplethFeature['properties'] | null) => void;
  mapRef: React.RefObject<any | null>;
}

/** Neutral faint fill for unvalued suburbs (null or non-numeric `value`). */
export const CHOROPLETH_MISSING_FILL_COLOR = 'rgba(148, 163, 184, 0.25)';

const METRIC_CONFIG: Record<
  SuburbChoroplethLayerProps['metric'],
  { label: string; unit: string; colorScale: string[] }
> = {
  medianValueZar: {
    label: 'Median Value (ZAR)',
    unit: 'R',
    colorScale: ['#f7fcf5', '#e0f3db', '#ccebc5', '#a8ddb5', '#7bccc4', '#4eb3d3', '#2b8cbe', '#0868ac', '#084081'],
  },
  zarPerSqm: {
    label: 'ZAR/m²',
    unit: 'R',
    colorScale: ['#fcfbfd', '#efedf5', '#dadaeb', '#bcbddc', '#9e9ac8', '#807dba', '#6a51a3', '#54278f', '#3f007d'],
  },
  propertyCount: {
    label: 'Properties on Record',
    unit: '',
    colorScale: ['#fff7ec', '#fee8c8', '#fdd49e', '#fdbb84', '#fc8d59', '#ef6548', '#d7301f', '#b30000', '#7f0000'],
  },
  valueChangePct: {
    label: 'Value Change (%)',
    unit: '%',
    colorScale: ['#d73027', '#f46d43', '#fdae61', '#fee08b', '#ffffbf', '#d9ef8b', '#a6d96a', '#66bd63', '#1a9850'],
  },
};

/**
 * One polygon from GET /api/suburbs/choropleth. Geometry is the live CoCT
 * boundary; `value` is the metric for that suburb, or null when the suburb
 * has no valuation row (kept, not dropped, so the boundary still draws).
 */
export interface SuburbChoroplethFeature {
  properties: {
    suburb: string;
    value: number | null;
    metric: string;
    provenanceBadge?: string | null;
  };
  geometry: GeoJSON.Polygon | GeoJSON.MultiPolygon;
}

/**
 * Build a MapLibre `fill-color` expression keyed on `['get', 'value']`.
 *
 * - Null or non-numeric `value` falls through to `CHOROPLETH_MISSING_FILL_COLOR`
 *   so unvalued suburbs render faintly without triggering expression errors.
 * - When valued features span a range (`max > min`), emits a linear
 *   `interpolate` expression with strictly ascending stop keys.
 * - When all valued features share one value (`min === max`) or no finite
 *   values exist, returns a single scale color inside the `case` branch
 *   instead of duplicate stop keys.
 */
export function buildChoroplethFillColorExpression(
  features: SuburbChoroplethFeature[],
  metric: SuburbChoroplethLayerProps['metric'],
): unknown[] {
  const config = METRIC_CONFIG[metric] ?? METRIC_CONFIG.medianValueZar;
  const colors = config.colorScale;
  const singleColor = colors[Math.floor(colors.length / 2)] ?? colors[0] ?? CHOROPLETH_MISSING_FILL_COLOR;

  const values = features
    .filter((f) => f.geometry != null)
    .map((f) => f.properties.value)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));

  let valuedExpression: unknown = singleColor;

  if (values.length > 0 && colors.length >= 2) {
    const min = Math.min(...values);
    const max = Math.max(...values);

    if (max > min) {
      const flatStops: (number | string)[] = [];
      let prevStop = -Infinity;
      for (let i = 0; i < colors.length; i++) {
        const stopVal =
          i === 0
            ? min
            : i === colors.length - 1
              ? max
              : min + (i / (colors.length - 1)) * (max - min);
        if (stopVal > prevStop) {
          flatStops.push(stopVal, colors[i]);
          prevStop = stopVal;
        }
      }
      if (flatStops.length >= 4) {
        valuedExpression = ['interpolate', ['linear'], ['get', 'value'], ...flatStops];
      }
    }
  }

  return [
    'case',
    ['==', ['typeof', ['get', 'value']], 'number'],
    valuedExpression,
    CHOROPLETH_MISSING_FILL_COLOR,
  ];
}

export const SuburbChoroplethLayer: React.FC<SuburbChoroplethLayerProps> = ({
  features,
  metric,
  onSuburbHover,
  mapRef,
}) => {
  const layerId = `suburb-choropleth-${metric}`;
  const sourceId = `suburb-choropleth-source-${metric}`;

  const geojson = useMemo<GeoJSON.FeatureCollection>(() => ({
    type: 'FeatureCollection',
    features: features
      .filter((f) => f.geometry != null)
      .map((f) => ({
        type: 'Feature' as const,
        properties: {
          suburb: f.properties.suburb,
          metric: f.properties.metric,
          value: f.properties.value,
        },
        geometry: f.geometry,
      })),
  }), [features]);

  const fillColorExpression = useMemo(
    () => buildChoroplethFillColorExpression(features, metric),
    [features, metric],
  );

  useEffect(() => {
    const map = mapRef.current?.getMap();
    if (!map) return;

    if (geojson.features.length === 0) {
      // Nothing renderable: remove any layer left from a previous metric/dataset
      // so a stale choropleth cannot keep painting after the data changed.
      if (map.getLayer(layerId)) map.removeLayer(layerId);
      if (map.getSource(sourceId)) map.removeSource(sourceId);
      return;
    }

    const existingSource = map.getSource(sourceId);
    if (existingSource) {
      existingSource.setData(geojson);
    } else {
      map.addSource(sourceId, {
        type: 'geojson',
        data: geojson,
      });
    }

    if (map.getLayer(layerId)) {
      map.removeLayer(layerId);
    }

    map.addLayer({
      id: layerId,
      type: 'fill',
      source: sourceId,
      paint: {
        'fill-color': fillColorExpression,
        'fill-opacity': 0.7,
        'fill-outline-color': 'rgba(255, 255, 255, 0.6)',
      },
    });

    const handleMouseMove = (e: maplibregl.MapMouseEvent) => {
      const rendered = map.queryRenderedFeatures(e.point, { layers: [layerId] });
      if (rendered.length > 0) {
        map.getCanvas().style.cursor = 'pointer';
        const suburbName = rendered[0].properties?.suburb as string | undefined;
        const hit = features.find((f) => f.properties.suburb === suburbName) || null;
        onSuburbHover?.(hit ? hit.properties : null);
      } else {
        map.getCanvas().style.cursor = '';
        onSuburbHover?.(null);
      }
    };

    const handleMouseLeave = () => {
      map.getCanvas().style.cursor = '';
      onSuburbHover?.(null);
    };

    map.on('mousemove', layerId, handleMouseMove);
    map.on('mouseleave', layerId, handleMouseLeave);

    return () => {
      map.off('mousemove', layerId, handleMouseMove);
      map.off('mouseleave', layerId, handleMouseLeave);
      if (map.getLayer(layerId)) {
        map.removeLayer(layerId);
      }
      if (map.getSource(sourceId)) {
        map.removeSource(sourceId);
      }
    };
  }, [geojson, features, metric, mapRef, onSuburbHover, fillColorExpression, layerId, sourceId]);

  return null;
};

export default SuburbChoroplethLayer;