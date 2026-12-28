/**
 * ============================================================
 * FILE: src/pages/app/map/capeTownViewpoints.ts
 * PURPOSE:
 *   Shared curated Cape Town 3D landmark viewpoints and pure camera-range
 *   helpers used by the unified 3D mode on /app/map and re-exported by
 *   Map3DPage for backward compatibility.
 *
 * RESPONSIBILITIES:
 *   - Export Viewpoint interface and CAPE_TOWN_VIEWPOINTS (5 landmarks)
 *   - Export findCapeTownViewpoint(query) for ?viewpoint= URL deep-linking
 *   - Export zoomToRangeMeters(zoom) camera telemetry helper
 *
 * ARCHITECTURE ROLE:
 *   Pure, framework-free spatial constants module consumed by MapPage,
 *   UnifiedMapControlStack, useMapSessionBinding, Map3DPage, and unit tests.
 *
 * KEY ELEMENTS:
 *   - Viewpoint interface
 *   - CAPE_TOWN_VIEWPOINTS constant
 *   - findCapeTownViewpoint(query)
 *   - zoomToRangeMeters(zoom)
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript)
 *
 * DATA FLOW:
 *   Input: viewpoint slug/name query or zoom level
 *   Output: Viewpoint camera preset or range in meters
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Extracted from Map3DPage.tsx during consolidation of 3D
 *     Explorer into unified 3D mode on MapPage.tsx.
 * ============================================================
 */

export interface Viewpoint {
  id: string;
  name: string;
  description: string;
  lat: number;
  lng: number;
  heading: number;
  tilt: number;
  range: number;
  zoom: number;
}

const BASE_ZOOM = 14.5;
const BASE_RANGE_METERS = 1500;

export function zoomToRangeMeters(zoom: number): number {
  return Math.round(BASE_RANGE_METERS * Math.pow(2, BASE_ZOOM - zoom));
}

export const CAPE_TOWN_VIEWPOINTS: Viewpoint[] = [
  {
    id: 'table-mountain',
    name: 'Table Mountain',
    description: 'Iconic flat-topped mountain overlooking the city Bowl',
    lat: -33.9573,
    lng: 18.4241,
    heading: 320,
    tilt: 65,
    range: 3000,
    zoom: 13.5,
  },
  {
    id: 'cape-town-cbd',
    name: 'Cape Town CBD',
    description: 'Financial hub and high-rise property core',
    lat: -33.9188,
    lng: 18.4233,
    heading: 130,
    tilt: 55,
    range: 1200,
    zoom: 15.0,
  },
  {
    id: 'va-waterfront',
    name: 'V&A Waterfront',
    description: 'Historic harbor mixed-use development',
    lat: -33.9015,
    lng: 18.419,
    heading: 220,
    tilt: 50,
    range: 1200,
    zoom: 15.0,
  },
  {
    id: 'cape-town-stadium',
    name: 'Cape Town Stadium',
    description: 'World Cup stadium in Green Point precinct',
    lat: -33.9036,
    lng: 18.4111,
    heading: 180,
    tilt: 60,
    range: 1200,
    zoom: 15.0,
  },
  {
    id: 'lions-head',
    name: 'Lions Head Summit',
    description: 'Scenic peak surrounding the City Bowl',
    lat: -33.9177,
    lng: 18.4027,
    heading: 90,
    tilt: 55,
    range: 2000,
    zoom: 14.1,
  },
];

function normalizeViewpointKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/&/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Matches a ?viewpoint= query parameter against CAPE_TOWN_VIEWPOINTS by
 * canonical id/slug (e.g. "table-mountain", "cbd", "waterfront") or exact name.
 */
export function findCapeTownViewpoint(query: string | null | undefined): Viewpoint | null {
  if (!query || typeof query !== 'string') return null;
  const normalized = normalizeViewpointKey(query);
  if (!normalized) return null;

  return (
    CAPE_TOWN_VIEWPOINTS.find(
      (vp) =>
        vp.id === normalized ||
        normalizeViewpointKey(vp.name) === normalized ||
        vp.name.toLowerCase() === query.trim().toLowerCase()
    ) ?? null
  );
}
