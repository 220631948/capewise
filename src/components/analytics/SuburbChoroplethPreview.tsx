/**
 * ============================================================
 * FILE: src/components/analytics/SuburbChoroplethPreview.tsx
 * PURPOSE:
 *   Lazy-loaded interactive SVG choropleth viewer for live City of
 *   Cape Town suburb polygons returned by GET /api/suburbs/choropleth.
 *   Renders metric-coloured polygons with keyboard/pointer inspection
 *   and click-to-compare suburb selection without WebGL overhead.
 *
 * RESPONSIBILITIES:
 *   - Project EPSG:4326 [lng, lat] Polygon/MultiPolygon rings to SVG paths
 *   - Colour suburb polygons across quantile buckets using semantic CSS tokens
 *   - Support metric switching (medianValueZar, zarPerSqm, propertyCount, valueChangePct)
 *   - Display hovered/selected suburb provenanceBadge and GV2025 metrics
 *   - Allow clicking a suburb polygon to add/remove it from multi-suburb comparison
 *
 * ARCHITECTURE ROLE:
 *   Lazy-loaded visual module consumed by AnalyticsPage.tsx when
 *   GET /api/suburbs/choropleth is available (HTTP 200).
 *
 * KEY ELEMENTS:
 *   - SuburbChoroplethPreview (default + named export)
 *   - projectRingToSvgPath()
 *
 * DEPENDENCIES:
 *   - react
 *   - lucide-react (Map, Plus, Check)
 *   - @/types/suburb (SuburbChoroplethMetric, SuburbChoroplethResponse)
 *   - @/utils/formatters (formatZar)
 *
 * DATA FLOW:
 *   Input:  SuburbChoroplethResponse, active metric, compared suburb names
 *   Output: Interactive SVG choropleth + hover inspector + onToggleCompare callbacks
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Initial creation for live /app/analytics choropleth drill-down.
 *
 * AI AGENT NOTES:
 *   - Zero hardcoded hex colors: uses semantic Tailwind/CSS token fills and opacity ramps.
 *   - Coordinates are EPSG:4326 [lng, lat]; latitude scale corrected by cos(-33.92 deg).
 * ============================================================
 */

import React, { useMemo, useState } from 'react';
import { Map as MapIcon, Plus, Check } from 'lucide-react';
import type { SuburbChoroplethMetric, SuburbChoroplethResponse } from '@/types/suburb';
import { formatZar } from '@/utils/formatters';

export interface SuburbChoroplethPreviewProps {
  choropleth: SuburbChoroplethResponse;
  metric: SuburbChoroplethMetric;
  onMetricChange: (metric: SuburbChoroplethMetric) => void;
  comparedSuburbs: readonly string[];
  onToggleCompare: (suburbName: string) => void;
  isLoading?: boolean;
}

const METRIC_LABELS: Record<SuburbChoroplethMetric, string> = {
  medianValueZar: 'Median GV2025 Value (ZAR)',
  zarPerSqm: 'Median ZAR / m²',
  propertyCount: 'Residential Properties',
  valueChangePct: 'GV2022 → GV2025 Change (%)',
};

const BUCKET_OPACITIES = [0.22, 0.4, 0.58, 0.78, 0.96] as const;

function formatMetricValue(metric: SuburbChoroplethMetric, value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'Unvalued';
  if (metric === 'medianValueZar') return formatZar(value);
  if (metric === 'zarPerSqm') return `${formatZar(value)}/m²`;
  if (metric === 'propertyCount') return value.toLocaleString();
  const sign = value > 0 ? '+' : '';
  return `${sign}${value.toFixed(1)}%`;
}

function collectCoords(geometry: GeoJSON.Polygon | GeoJSON.MultiPolygon): number[][][] {
  if (geometry.type === 'Polygon') {
    return geometry.coordinates;
  }
  const rings: number[][][] = [];
  for (const poly of geometry.coordinates) {
    for (const ring of poly) {
      rings.push(ring);
    }
  }
  return rings;
}

export const SuburbChoroplethPreview: React.FC<SuburbChoroplethPreviewProps> = ({
  choropleth,
  metric,
  onMetricChange,
  comparedSuburbs,
  onToggleCompare,
  isLoading = false,
}) => {
  const [hoveredSuburb, setHoveredSuburb] = useState<string | null>(null);

  const comparedSet = useMemo(() => new Set(comparedSuburbs), [comparedSuburbs]);

  const { projectedFeatures, quantiles } = useMemo(() => {
    let minLng = Number.POSITIVE_INFINITY;
    let maxLng = Number.NEGATIVE_INFINITY;
    let minLat = Number.POSITIVE_INFINITY;
    let maxLat = Number.NEGATIVE_INFINITY;

    const numericValues: number[] = [];

    for (const feature of choropleth.features) {
      if (!feature.geometry) continue;
      const val = feature.properties.value;
      if (typeof val === 'number' && Number.isFinite(val)) {
        numericValues.push(val);
      }
      const rings = collectCoords(feature.geometry);
      for (const ring of rings) {
        for (const coord of ring) {
          const [lng, lat] = coord;
          if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
          if (lng < minLng) minLng = lng;
          if (lng > maxLng) maxLng = lng;
          if (lat < minLat) minLat = lat;
          if (lat > maxLat) maxLat = lat;
        }
      }
    }

    numericValues.sort((a, b) => a - b);
    const q = [0.2, 0.4, 0.6, 0.8].map((p) => {
      if (numericValues.length === 0) return 0;
      return numericValues[Math.min(numericValues.length - 1, Math.floor(p * numericValues.length))];
    });

    const width = 800;
    const height = 460;
    const pad = 16;
    const cosLat = Math.cos((-33.92 * Math.PI) / 180);
    const spanLng = Math.max(1e-6, (maxLng - minLng) * cosLat);
    const spanLat = Math.max(1e-6, maxLat - minLat);
    const scale = Math.min((width - pad * 2) / spanLng, (height - pad * 2) / spanLat);
    const offsetX = (width - spanLng * scale) / 2;
    const offsetY = (height - spanLat * scale) / 2;

    const project = (lng: number, lat: number): [number, number] => [
      offsetX + (lng - minLng) * cosLat * scale,
      offsetY + (maxLat - lat) * scale,
    ];

    const items = choropleth.features.map((feature, idx) => {
      const rings = collectCoords(feature.geometry);
      const pathParts: string[] = [];
      for (const ring of rings) {
        if (ring.length < 3) continue;
        const cmds: string[] = [];
        for (let i = 0; i < ring.length; i += 1) {
          const [x, y] = project(ring[i][0], ring[i][1]);
          cmds.push(`${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`);
        }
        cmds.push('Z');
        pathParts.push(cmds.join(''));
      }

      const val = feature.properties.value;
      let bucket = -1;
      if (typeof val === 'number' && Number.isFinite(val)) {
        bucket = 0;
        for (let b = 0; b < q.length; b += 1) {
          if (val >= q[b]) bucket = b + 1;
        }
      }

      return {
        key: `${feature.properties.suburb || 'suburb'}-${idx}`,
        suburb: feature.properties.suburb,
        properties: feature.properties,
        d: pathParts.join(' '),
        bucket,
      };
    });

    return {
      projectedFeatures: items,
      quantiles: {
        min: numericValues[0] ?? null,
        max: numericValues[numericValues.length - 1] ?? null,
        breaks: q,
      },
    };
  }, [choropleth.features]);

  const activeFeature = useMemo(() => {
    if (!hoveredSuburb) return null;
    return projectedFeatures.find((f) => f.suburb === hoveredSuburb) ?? null;
  }, [hoveredSuburb, projectedFeatures]);

  return (
    <section
      aria-label="Cape Town Suburb Valuation Choropleth Map"
      className="bg-surface-50 border border-surface-200 rounded-xl p-5 shadow-sm space-y-4"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-surface-200 pb-3">
        <div>
          <div className="flex items-center gap-2">
            <MapIcon className="h-4 w-4 text-primary-600" aria-hidden="true" />
            <h3 className="text-base font-bold text-surface-900 font-display">
              Live Suburb Choropleth View
            </h3>
            <span className="text-[10px] font-mono bg-primary-50 text-primary-700 border border-primary-200 px-2 py-0.5 rounded-sm font-semibold">
              {choropleth.matched} matched · {choropleth.unmatched} unvalued
            </span>
          </div>
          <p className="text-xs text-surface-600 mt-0.5">
            Hover to inspect live GV2025 roll figures or click any suburb polygon to pin it into the side-by-side comparison.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <label htmlFor="analytics-choropleth-metric" className="text-xs font-semibold text-surface-600">
            Metric
          </label>
          <select
            id="analytics-choropleth-metric"
            name="choroplethMetric"
            value={metric}
            onChange={(e) => onMetricChange(e.target.value as SuburbChoroplethMetric)}
            aria-label="Select choropleth metric"
            className="text-xs font-semibold text-surface-800 bg-surface-100 border border-border-control rounded-lg px-3 py-2 min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            {(Object.keys(METRIC_LABELS) as SuburbChoroplethMetric[]).map((key) => (
              <option key={key} value={key}>
                {METRIC_LABELS[key]}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        <div className="lg:col-span-8 bg-surface-100 border border-surface-200 rounded-lg p-2 relative overflow-hidden">
          {isLoading && (
            <div className="absolute inset-0 bg-surface-50/70 flex items-center justify-center z-10 text-xs font-mono text-surface-600">
              Updating choropleth metric…
            </div>
          )}
          <svg
            viewBox="0 0 800 460"
            role="img"
            aria-label={`Cape Town suburb choropleth coloured by ${METRIC_LABELS[metric]} across ${choropleth.matched} matched suburbs`}
            className="w-full h-[360px] sm:h-[420px]"
          >
            {projectedFeatures.map((item) => {
              const isSelected = comparedSet.has(item.suburb);
              const isHovered = hoveredSuburb === item.suburb;
              const fillOpacity =
                item.bucket >= 0 ? BUCKET_OPACITIES[item.bucket] : 0.12;
              return (
                <path
                  key={item.key}
                  d={item.d}
                  className={
                    item.bucket >= 0
                      ? 'fill-primary-600 stroke-surface-50 cursor-pointer transition-opacity'
                      : 'fill-surface-400 stroke-surface-50 cursor-pointer'
                  }
                  fillOpacity={isHovered ? 1 : fillOpacity}
                  strokeWidth={isSelected || isHovered ? 2 : 0.6}
                  onMouseEnter={() => setHoveredSuburb(item.suburb)}
                  onMouseLeave={() => setHoveredSuburb(null)}
                  onClick={() => {
                    if (item.suburb) onToggleCompare(item.suburb);
                  }}
                >
                  <title>
                    {item.suburb}: {formatMetricValue(metric, item.properties.value)}
                  </title>
                </path>
              );
            })}
          </svg>
        </div>

        <div className="lg:col-span-4 flex flex-col justify-between gap-4 bg-surface-100/60 border border-surface-200 rounded-lg p-4">
          <div className="space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wider text-surface-600 font-mono">
              Polygon Inspector
            </h4>
            {activeFeature ? (
              <div className="space-y-2.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <span className="text-sm font-bold text-surface-900">
                    {activeFeature.suburb}
                  </span>
                  <span className="text-[10px] font-mono bg-primary-50 text-primary-700 border border-primary-200 px-1.5 py-0.5 rounded-sm">
                    {comparedSet.has(activeFeature.suburb) ? 'Pinned' : 'Click to pin'}
                  </span>
                </div>
                <dl className="grid grid-cols-2 gap-2 pt-1 border-t border-surface-200 font-mono">
                  <div>
                    <dt className="text-[10px] text-surface-500 font-sans">Median GV2025</dt>
                    <dd className="font-bold text-surface-900">
                      {formatMetricValue('medianValueZar', activeFeature.properties.medianValueZar)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[10px] text-surface-500 font-sans">ZAR / m²</dt>
                    <dd className="font-bold text-surface-900">
                      {formatMetricValue('zarPerSqm', activeFeature.properties.zarPerSqm)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[10px] text-surface-500 font-sans">GV2022 → GV2025</dt>
                    <dd className="font-bold text-surface-900">
                      {formatMetricValue('valueChangePct', activeFeature.properties.valueChangePct)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[10px] text-surface-500 font-sans">Residential Props</dt>
                    <dd className="font-bold text-surface-900">
                      {formatMetricValue('propertyCount', activeFeature.properties.propertyCount)}
                    </dd>
                  </div>
                </dl>
                <p className="text-[10px] text-surface-500 pt-1">
                  {activeFeature.properties.provenanceBadge ??
                    'Boundary present; no GV2025 valuation row matched'}
                </p>
                <button
                  type="button"
                  onClick={() => onToggleCompare(activeFeature.suburb)}
                  className="w-full inline-flex items-center justify-center gap-1.5 min-h-[44px] rounded-lg border border-primary-300 bg-primary-50 text-primary-700 hover:bg-primary-100 text-xs font-semibold px-3 py-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  {comparedSet.has(activeFeature.suburb) ? (
                    <>
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      Remove from Comparison
                    </>
                  ) : (
                    <>
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      Pin to Comparison
                    </>
                  )}
                </button>
              </div>
            ) : (
              <p className="text-xs text-surface-500 leading-relaxed">
                Move your pointer over any Cape Town suburb boundary on the map to inspect its live GV2025 median valuation, ZAR/m², and growth rate. Click a polygon to compare up to 4 suburbs side by side.
              </p>
            )}
          </div>

          <div className="space-y-2 border-t border-surface-200 pt-3">
            <div className="flex items-center justify-between text-[10px] font-mono text-surface-600">
              <span>{formatMetricValue(metric, quantiles.min)}</span>
              <span>Quantile scale</span>
              <span>{formatMetricValue(metric, quantiles.max)}</span>
            </div>
            <div className="grid grid-cols-5 gap-1 h-2.5" aria-hidden="true">
              {BUCKET_OPACITIES.map((op) => (
                <div
                  key={op}
                  className="bg-primary-600 rounded-xs"
                  style={{ opacity: op }}
                />
              ))}
            </div>
            <p className="text-[10px] text-surface-500">
              Source: {choropleth.source}
            </p>
          </div>
        </div>
      </div>
    </section>
  );
};

export default SuburbChoroplethPreview;
