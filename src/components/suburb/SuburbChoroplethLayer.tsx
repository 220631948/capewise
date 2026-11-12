/**
 * ============================================================
 * FILE: src/components/suburb/SuburbChoroplethLayer.tsx
 * PURPOSE:
 *   Suburb polygon choropleth for the MapPage, filled by a chosen
 *   GV2025 metric.
 *
 * RESPONSIBILITIES:
 *   - Fetch GET /api/suburbs/choropleth once per session (module cache)
 *   - Rank features and assign a sequential palette colour per feature
 *   - Render fill + boundary layers via react-map-gl
 *
 * ARCHITECTURE ROLE:
 *   Map overlay mounted inside MapPage's <Map>, following the same
 *   declarative Source/Layer pattern as SuburbScanLayer. Geometry is
 *   never fetched from the City directly: the API serves a committed,
 *   simplified polygon artifact joined to the valuation snapshot.
 *
 * KEY ELEMENTS:
 *   - SuburbChoroplethLayer({ visible, metric })
 *   - SUBURB_METRICS: metric metadata (label, palette, direction)
 *
 * DEPENDENCIES:
 *   - react, react-map-gl/maplibre (Source, Layer)
 *   - @/types/suburb
 *
 * DATA FLOW:
 *   Input: /api/suburbs/choropleth (EPSG:4326 polygons + metrics)
 *   Output: fill/line layers on the MapLibre canvas
 *
 * CHANGE NOTES:
 *   - 2026-11-10: Initial circle-from-centroid sketch.
 *   - 2026-11-11: Rewritten as a polygon choropleth. The centroid variant
 *     needed per-parcel centroids that the valuation table does not carry,
 *     and would have required scanning ~900k parcels at request time.
 *
 * AI AGENT NOTES:
 *   - Never fetch the City's FeatureServer from the browser; it is a QA host
 *     that times out and is not CORS-friendly for heavy geometry.
 *   - Colours are computed per feature rather than via a MapLibre expression
 *     so the palette stays identical to the legend/table copy.
 *   - Coordinates are EPSG:4326 [longitude, latitude].
 * ============================================================
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Layer, Source } from 'react-map-gl/maplibre';
import type { SuburbChoroplethFeature, SuburbChoroplethResponse } from '@/types/suburb';

export type SuburbMetric =
  | 'medianValueZar'
  | 'zarPerSqm'
  | 'valueChangePct'
  | 'propertyCount';

export const SUBURB_METRICS: Record<
  SuburbMetric,
  { label: string; palette: string[]; ascending: boolean }
> = {
  medianValueZar: {
    label: 'Median value (ZAR)',
    palette: ['#e0f3db', '#a8ddb5', '#7bccc4', '#4eb3d3', '#2b8cbe', '#0868ac'],
    ascending: true,
  },
  zarPerSqm: {
    label: 'Value density (R/m²)',
    palette: ['#efedf5', '#dadaeb', '#bcbddc', '#9e9ac8', '#807dba', '#54278f'],
    ascending: true,
  },
  propertyCount: {
    label: 'Properties on record',
    palette: ['#fee8c8', '#fdd49e', '#fdbb84', '#fc8d59', '#d7301f', '#7f0000'],
    ascending: true,
  },
  valueChangePct: {
    label: 'Change 2022→2025',
    // Diverging: growth is green, decline is red.
    palette: ['#d73027', '#fdae61', '#ffffbf', '#a6d96a', '#1a9850'],
    ascending: true,
  },
};

export interface SuburbChoroplethLayerProps {
  visible: boolean;
  metric?: SuburbMetric;
  /** Reports a failed boundary load so the map UI can show it, not just fail silently. */
  onError?: (message: string) => void;
}

const SOURCE_ID = 'suburb-choropleth';
const FILL_LAYER_ID = 'suburb-choropleth-fill';
const LINE_LAYER_ID = 'suburb-choropleth-line';

let cachedFeatures: SuburbChoroplethFeature[] | null = null;
let cachedFeaturesAt = 0;
let inFlight: Promise<SuburbChoroplethFeature[]> | null = null;
// Matches the server's 10-minute stats TTL: without an expiry, reopening the
// map keeps colouring polygons from a snapshot the table has already replaced.
const CACHE_TTL_MS = 10 * 60 * 1000;

async function loadFeatures(): Promise<SuburbChoroplethFeature[]> {
  if (cachedFeatures && Date.now() - cachedFeaturesAt < CACHE_TTL_MS) {
    return cachedFeatures;
  }
  if (!inFlight) {
    // The shared request owns its lifetime: one component unmounting must not
    // abort a fetch another visible instance is still awaiting.
    const controller = new AbortController();
    inFlight = (async () => {
      const response = await fetch('/api/suburbs/choropleth', {
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error(`Suburb boundaries unavailable (${response.status})`);
      }
      const payload = (await response.json()) as SuburbChoroplethResponse;
      cachedFeatures = payload.features ?? [];
      cachedFeaturesAt = Date.now();
      return cachedFeatures;
    })().finally(() => {
      inFlight = null;
    });
  }
  return inFlight;
}

function assignColors(
  features: SuburbChoroplethFeature[],
  metric: SuburbMetric
): SuburbChoroplethFeature[] {
  const palette = SUBURB_METRICS[metric].palette;
  const values = features
    .map((f) => f.properties[metric])
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
    .sort((a, b) => a - b);

  if (values.length === 0) {
    // No numeric values: assign transparent fill so MapLibre doesn't default
    // to black for missing data.
    return features.map((feature) => ({
      ...feature,
      properties: { ...feature.properties, fillColor: '#00000000' },
    }));
  }

  // Diverging metrics (valueChangePct): anchor at zero so negative values
  // stay red and positive values stay green regardless of the data range.
  const isDiverging = metric === 'valueChangePct';
  const min = isDiverging ? Math.min(values[0], 0) : values[0];
  const max = isDiverging ? Math.max(values[values.length - 1], 0) : values[values.length - 1];
  const span = max - min || 1;

  return features.map((feature) => {
    const value = feature.properties[metric];
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      return { ...feature, properties: { ...feature.properties, fillColor: '#00000000' } };
    }
    // Position in [0, 1]: zero maps to the center color (#ffffbf) for diverging.
    const ratio = isDiverging
      ? 0.5 + 0.5 * (value / Math.max(Math.abs(min), Math.abs(max), 1))
      : (value - min) / span;
    const clamped = Math.min(1, Math.max(0, ratio));
    const fillColor = palette[
      Math.min(palette.length - 1, Math.floor(clamped * palette.length))
    ];
    return { ...feature, properties: { ...feature.properties, fillColor } };
  });
}

export const SuburbChoroplethLayer: React.FC<SuburbChoroplethLayerProps> = ({
  visible,
  metric = 'medianValueZar',
  onError,
}) => {
  const [features, setFeatures] = useState<SuburbChoroplethFeature[]>(
    // Don't seed with stale cached data: if the cache is expired, start empty
    // so the map doesn't show old valuations while loadFeatures() runs.
    () => (cachedFeatures && Date.now() - cachedFeaturesAt < CACHE_TTL_MS ? cachedFeatures : [])
  );
  const mountedRef = useRef(true);

  useEffect(() => {
    if (!visible) {
      mountedRef.current = false;
      return;
    }
    mountedRef.current = true;
    // Only reuse the cache while it is fresh; otherwise revalidate against the
    // API so reopen shows the same snapshot the table shows.
    if (cachedFeatures && Date.now() - cachedFeaturesAt < CACHE_TTL_MS) {
      setFeatures(cachedFeatures);
      return;
    }
    // Cache is expired: clear stale features before refresh so the map
    // doesn't show old valuations while loadFeatures() runs.
    setFeatures([]);
    loadFeatures()
      .then((loaded) => {
        if (mountedRef.current) setFeatures(loaded);
      })
      .catch((err: unknown) => {
        if (!mountedRef.current) return;
        console.warn('[suburbs] choropleth unavailable:', err);
        // A failed refresh must not leave stale polygons on the map.
        setFeatures([]);
        // The toggle is enabled but nothing draws: surface the failure so the
        // user sees an explanation instead of an apparently broken control.
        onError?.(
          err instanceof Error
            ? `Suburb values unavailable: ${err.message}`
            : 'Suburb values unavailable.'
        );
      });
    return () => {
      mountedRef.current = false;
    };
  }, [visible, onError]);

  // Revalidate the choropleth cache while the map stays open, so an open tab
  // does not display hours-old valuation colours after the table has refreshed
  // to a newer snapshot.
  useEffect(() => {
    if (!visible) return;
    const id = setInterval(() => {
      if (Date.now() - cachedFeaturesAt >= CACHE_TTL_MS) {
        cachedFeatures = null;
        cachedFeaturesAt = 0;
        // Clear stale features before refresh so the map doesn't show old
        // valuations while the refresh is in flight.
        setFeatures([]);
        loadFeatures()
          .then((loaded) => {
            if (mountedRef.current) setFeatures(loaded);
          })
          .catch((err) => {
            if (!mountedRef.current) return;
            console.warn('[suburbs] periodic choropleth refresh failed:', err);
            setFeatures([]);
            onError?.(
              err instanceof Error
                ? `Suburb values unavailable: ${err.message}`
                : 'Suburb values unavailable.'
            );
          });
      }
    }, CACHE_TTL_MS / 2);
    return () => clearInterval(id);
  }, [visible, onError]);

  const data = useMemo(() => {
    if (!visible || features.length === 0) return null;
    return {
      type: 'FeatureCollection' as const,
      features: assignColors(features, metric),
    };
  }, [features, metric, visible]);

  if (!visible || !data) return null;

  return (
    <Source id={SOURCE_ID} type="geojson" data={data}>
      <Layer
        id={FILL_LAYER_ID}
        type="fill"
        beforeId="d3-zoning-intensity-layer"
        paint={{
          'fill-color': ['get', 'fillColor'],
          'fill-opacity': 0.55,
        }}
      />
      <Layer
        id={LINE_LAYER_ID}
        type="line"
        beforeId="d3-zoning-intensity-layer"
        paint={{
          'line-color': '#ffffff',
          'line-opacity': 0.35,
          'line-width': 0.6,
        }}
      />
    </Source>
  );
};

export default SuburbChoroplethLayer;
