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
 *   - @/types/suburb (SuburbListItem)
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
import { SuburbListItem } from '@/types/suburb';

export interface SuburbChoroplethLayerProps {
  suburbs: SuburbListItem[];
  metric: 'medianValueZar' | 'zarPerSqm' | 'propertyCount' | 'valueChangePct';
  onSuburbHover?: (suburb: SuburbListItem | null) => void;
  mapRef: React.RefObject<any | null>;
}

const METRIC_CONFIG: Record<string, { label: string; unit: string; colorScale: string[] }> = {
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

export const SuburbChoroplethLayer: React.FC<SuburbChoroplethLayerProps> = ({
  suburbs,
  metric,
  onSuburbHover,
  mapRef,
}) => {
  const layerId = `suburb-choropleth-${metric}`;
  const sourceId = `suburb-choropleth-source-${metric}`;
  const config = METRIC_CONFIG[metric];

  const domain = useMemo(() => {
    const values = suburbs.map((s) => s[metric]).filter((v): v is number => v != null);
    if (values.length === 0) return [0, 1];
    return [Math.min(...values), Math.max(...values)];
  }, [suburbs, metric]);

  const colorStops = useMemo(() => {
    const colors = config.colorScale;
    const stops: [number, string][] = [];
    for (let i = 0; i < colors.length; i++) {
      const t = i / (colors.length - 1);
      const value = domain[0] + t * (domain[1] - domain[0]);
      stops.push([value, colors[i]]);
    }
    return stops;
  }, [config.colorScale, domain]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    // Fill layers render polygon geometry only. The previous version emitted a
    // Point at [0, 0] for every suburb, which drew nothing on a fill layer AND
    // placed each suburb at Null Island — a coordinate the GIS contract rejects.
    // Only suburbs carrying real polygon geometry are rendered; the rest are
    // omitted rather than given a fabricated position (no synthetic fallback).
    const geojson: GeoJSON.FeatureCollection<GeoJSON.Polygon, Record<string, unknown>> = {
      type: 'FeatureCollection',
      features: suburbs
        .filter((s) => s[metric] != null && s.geometry != null)
        .map((s) => ({
          type: 'Feature' as const,
          properties: {
            suburb: s.suburb,
            value: s[metric],
            medianValueZar: s.medianValueZar,
            zarPerSqm: s.zarPerSqm,
            propertyCount: s.propertyCount,
            valueChangePct: s.valueChangePct,
          },
          geometry: s.geometry as GeoJSON.Polygon,
        })),
    };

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
        'fill-color': {
          property: metric,
          stops: colorStops,
        },
        'fill-opacity': 0.7,
        'fill-outline-color': 'rgba(255, 255, 255, 0.6)',
      },
    });

    const handleMouseMove = (e: maplibregl.MapMouseEvent) => {
      const features = map.queryRenderedFeatures(e.point, { layers: [layerId] });
      if (features.length > 0) {
        map.getCanvas().style.cursor = 'pointer';
        const suburbName = features[0].properties.suburb as string;
        const fullSuburb = suburbs.find((s) => s.suburb === suburbName) || null;
        onSuburbHover?.(fullSuburb);
      } else {
        map.getCanvas().style.cursor = '';
        onSuburbHover?.(null);
      }
    };

    map.on('mousemove', layerId, handleMouseMove);
    map.on('mouseleave', layerId, () => {
      map.getCanvas().style.cursor = '';
      onSuburbHover?.(null);
    });

    return () => {
      map.off('mousemove', layerId, handleMouseMove);
      map.off('mouseleave', layerId, () => {});
      if (map.getLayer(layerId)) {
        map.removeLayer(layerId);
      }
      if (map.getSource(sourceId)) {
        map.removeSource(sourceId);
      }
    };
  }, [suburbs, metric, mapRef, onSuburbHover]);

  return null;
};

export default SuburbChoroplethLayer;