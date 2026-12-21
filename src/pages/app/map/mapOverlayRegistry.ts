/**
 * ============================================================
 * FILE: src/pages/app/map/mapOverlayRegistry.ts
 * PURPOSE:
 *   Registry of synthetic mock planning and zoning GeoJSON overlays for /app/map.
 *   Extracted from MapPage.tsx (Phase 3.3) to isolate static and procedural GeoJSON
 *   fixtures, reduce monolithic file size, and enable standalone unit testing.
 *
 * EXPORTS:
 *   - zonationOverlayGeoJson: FeatureCollection for SR1, GR2, GB1 zones
 *   - landUseOverlayGeoJson: FeatureCollection for Mixed Use and Educational Campus
 *   - heritageOverlayGeoJson: FeatureCollection for Table Mountain Heritage Overlay (HPO)
 *   - getD3ZoningIntensityGeoJson(): Dynamically generated D3 heat buffer GeoJSON
 *   - d3ZoningIntensityGeoJson: Precomputed / memoized instance
 *
 * GIS INVARIANTS:
 *   - EPSG:4326 [longitude, latitude] coordinate ordering
 *   - Cape Town metropolitan bounds (~18.3 - 18.7° E, -34.4 - -33.7° S)
 * ============================================================
 */

import { point } from '@turf/helpers';
import buffer from '@turf/buffer';

export interface ZoneFeatureProperties {
  zone: string;
  color: string;
  label: string;
}

export interface LandUseFeatureProperties {
  use: string;
  color: string;
  label: string;
}

export interface HeritageFeatureProperties {
  status: string;
  color: string;
  label: string;
}

export interface HeatPointFeatureProperties {
  name: string;
  intensity: number;
  color: string;
  opacity: number;
}

// 1. Zonation Overlay GeoJSON (SR1, GR2, GB1)
export const zonationOverlayGeoJson: GeoJSON.FeatureCollection<
  GeoJSON.Polygon,
  ZoneFeatureProperties
> = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      id: 'zone-1',
      properties: { zone: 'Single Residential 1 (SR1)', color: '#eab308', label: 'SR1' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.45, -33.98],
            [18.465, -33.98],
            [18.465, -33.965],
            [18.45, -33.965],
            [18.45, -33.98],
          ],
        ],
      },
    },
    {
      type: 'Feature',
      id: 'zone-2',
      properties: { zone: 'General Residential 2 (GR2)', color: '#f97316', label: 'GR2' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.465, -33.98],
            [18.48, -33.98],
            [18.48, -33.965],
            [18.465, -33.965],
            [18.465, -33.98],
          ],
        ],
      },
    },
    {
      type: 'Feature',
      id: 'zone-3',
      properties: { zone: 'General Business 1 (GB1)', color: '#ef4444', label: 'GB1' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.455, -33.999],
            [18.47, -33.999],
            [18.47, -33.98],
            [18.455, -33.98],
            [18.455, -33.999],
          ],
        ],
      },
    },
  ],
};

// 2. Land Use Overlay GeoJSON (Mixed Use Priority & Educational Campus)
export const landUseOverlayGeoJson: GeoJSON.FeatureCollection<
  GeoJSON.Polygon,
  LandUseFeatureProperties
> = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      id: 'lu-1',
      properties: { use: 'Mixed Use Priority (MU)', color: '#a855f7', label: 'MU' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.445, -33.965],
            [18.455, -33.965],
            [18.455, -33.95],
            [18.445, -33.95],
            [18.445, -33.965],
          ],
        ],
      },
    },
    {
      type: 'Feature',
      id: 'lu-2',
      properties: { use: 'Educational Campus (ED)', color: '#0ea5e9', label: 'ED' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.465, -33.97],
            [18.485, -33.97],
            [18.485, -33.95],
            [18.465, -33.95],
            [18.465, -33.97],
          ],
        ],
      },
    },
  ],
};

// 3. Heritage Protection Overlay GeoJSON (Table Mountain HPO)
export const heritageOverlayGeoJson: GeoJSON.FeatureCollection<
  GeoJSON.Polygon,
  HeritageFeatureProperties
> = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      id: 'heritage-1',
      properties: {
        status: 'Table Mountain Heritage Overlay Zone (HPO)',
        color: '#16a34a',
        label: 'HPO',
      },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.41, -33.95],
            [18.44, -33.95],
            [18.44, -33.925],
            [18.41, -33.925],
            [18.41, -33.95],
          ],
        ],
      },
    },
  ],
};

// 4. Zero-dependency YlOrRd color interpolation
function getYlOrRdColor(intensity: number): string {
  const t = Math.max(0, Math.min(1, intensity / 100));
  if (t < 0.5) {
    const k = t * 2;
    const r = Math.round(255 + (253 - 255) * k);
    const g = Math.round(255 + (141 - 255) * k);
    const b = Math.round(178 + (60 - 178) * k);
    return `rgb(${r}, ${g}, ${b})`;
  } else {
    const k = (t - 0.5) * 2;
    const r = Math.round(253 + (189 - 253) * k);
    const g = Math.round(141 + (0 - 141) * k);
    const b = Math.round(60 + (38 - 60) * k);
    return `rgb(${r}, ${g}, ${b})`;
  }
}

function getRadiusMeters(intensity: number): number {
  const clamped = Math.max(0, Math.min(100, intensity));
  return 150 + (clamped / 100) * (400 - 150);
}

const D3_DENSITY_HUBS: Array<{ name: string; coords: [number, number]; intensity: number }> = [
  { name: 'Claremont GB1 Density Hub', coords: [18.461, -33.9806], intensity: 85 },
  { name: 'Green Point MU2 Density Hub', coords: [18.405, -33.9055], intensity: 92 },
  { name: 'Gardens GR4 Density Hub', coords: [18.411, -33.9325], intensity: 78 },
  { name: 'Sea Point GR5 Density Hub', coords: [18.384, -33.9215], intensity: 95 },
  { name: 'Rondebosch GB2 Density Hub', coords: [18.472, -33.965], intensity: 70 },
  { name: 'Bellville MU1 Density Hub', coords: [18.629, -33.894], intensity: 88 },
  { name: 'Wynberg GR2 Density Hub', coords: [18.468, -34.008], intensity: 65 },
  { name: 'Constantia SR1 Density Hub', coords: [18.423, -34.022], intensity: 30 },
];

/**
 * Builds the procedural D3 zoning intensity heatmap GeoJSON buffers.
 */
export function getD3ZoningIntensityGeoJson(): GeoJSON.FeatureCollection<
  GeoJSON.Polygon | GeoJSON.MultiPolygon,
  HeatPointFeatureProperties
> {
  const features = D3_DENSITY_HUBS.map((p, idx) => {
    const color = getYlOrRdColor(p.intensity);
    const radiusMeters = getRadiusMeters(p.intensity);
    const pt = point(p.coords);
    const buffered = buffer(pt, radiusMeters, { units: 'meters' }) as GeoJSON.Feature<
      GeoJSON.Polygon | GeoJSON.MultiPolygon
    >;

    return {
      ...buffered,
      id: `d3-heat-${idx}`,
      properties: {
        name: p.name,
        intensity: p.intensity,
        color: color,
        opacity: 0.55,
      },
    };
  });

  return {
    type: 'FeatureCollection',
    features,
  };
}

export const d3ZoningIntensityGeoJson = getD3ZoningIntensityGeoJson();
