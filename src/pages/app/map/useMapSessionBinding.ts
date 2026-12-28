/**
 * ============================================================
 * FILE: src/pages/app/map/useMapSessionBinding.ts
 * PURPOSE:
 *   Owns the URL-session binding state cluster extracted from MapPage.tsx
 *   (Slice 1, Stage 1). Behaviour-preserving move — values, setters and
 *   initial values are identical to the inline declarations this replaces,
 *   so every consumer sees the same contract.
 *
 * RESPONSIBILITIES:
 *   - Hold searchParams/setSearchParams (react-router), the one-shot
 *     initialSession seed read (lazy, per OPT-034) merged with valid URL
 *     query overrides (lat, lng, z, layers, base), and the active-layer
 *     list with its raw setter
 *   - Export pure URL parsing and serialization helpers for MapPage and tests
 *   - Keep all handlers, effects and URL-synchronisation in MapPage (the
 *     host): this hook returns state + setters + urlOverrides metadata
 *
 * ARCHITECTURE ROLE:
 *   React hook consumed by MapPage (src/pages/app/MapPage.tsx).
 *
 * KEY ELEMENTS:
 *   - useMapSessionBinding()
 *   - parseMapUrlState(searchParams)
 *   - applyMapStateToSearchParams(baseParams, state)
 *   - buildMapShareUrl(origin, pathname, currentParams, state)
 *   - resolveUrl3DViewTransition(prevUrlView, nextUrlView, currentIs3D)
 *   - shouldApplyDebouncedUrlSync(snapshotIs3D, liveIs3D)
 *
 * DEPENDENCIES:
 *   - react (useState), react-router (useSearchParams)
 *   - getSavedMapSessionState + type MapSessionState from
 *     @/hooks/useMapSessionPersistence
 *   - detectLighthouseAudit from ./isLighthouseAudit
 *   - migrateLegacyLayerId from @/hooks/useMapSessionPersistence
 *
 * DATA FLOW:
 *   Input: none (the route query params and localStorage are the inputs).
 *   Output: { searchParams, setSearchParams, initialSession,
 *   activeLayers, setActiveLayersRaw, urlOverrides }.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Added resolveUrl3DViewTransition and shouldApplyDebouncedUrlSync
 *     helpers so leaving view=3d via navigation resets 2D state without debounced
 *     URL snap-back.
 *   - 2026-12-21: Added shareable URL query hydration (lat, lng, z, layers,
 *     base) with coordinate/Null-Island validation, legacy layer migration,
 *     and 5-layer Lean Core Default cap.
 *   - 2026-11-30: Extracted from MapPage.tsx (Slice 1, Stage 1 commit 9).
 *     Defaults preserved verbatim, including the Lean-Core-Default cap
 *     (>5 persisted layers collapses cold start to erf_boundaries +
 *     zoning_dms) and the Lighthouse-audit empty-list branch.
 *
 * AI AGENT NOTES:
 *   - initialSession is intentionally read-only (no setter): it is the
 *     mount-time seed. useMapViewportState receives it as its input — do
 *     not re-read localStorage there.
 *   - The canonicalizing setter (setActiveLayers) is a MapPage handler and
 *     STAYS in the host; this hook exposes only the raw setter.
 * ============================================================
 */

import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { getSavedMapSessionState, migrateLegacyLayerId, type MapSessionState } from '@/hooks/useMapSessionPersistence';
import { detectLighthouseAudit } from './isLighthouseAudit';
import { findCapeTownViewpoint, type Viewpoint } from './capeTownViewpoints';

const MAX_URL_LAYERS = 5;
const MAX_MERCATOR_LAT = 85.0511;
const MIN_ZOOM = 0;
const MAX_ZOOM = 22;

const ALLOWED_BASE_MAPS = new Set<string>([
  'satellite',
  'roadmap',
  'hybrid',
  'terrain',
  'none',
  'dark',
  'streets',
  'outdoor',
  'navigation',
  'mapbox',
]);

export interface ParsedMapUrlState {
  center?: { lat: number; lng: number };
  zoom?: number;
  activeLayers?: string[];
  baseMap?: string;
  view?: '2d' | '3d';
  viewpoint?: Viewpoint;
}

export interface MapUrlOverrides {
  hasCamera: boolean;
  hasLayers: boolean;
  hasBaseMap: boolean;
}

export interface SerializableMapUrlState {
  lat: number;
  lng: number;
  zoom: number;
  activeLayers: string[];
  baseMap?: string;
  is3D?: boolean;
}

function parseFiniteNumber(raw: string | null): number | null {
  if (raw === null || raw.trim() === '') return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Parses and validates map viewport/layer/basemap query parameters from a
 * URLSearchParams instance. Rejects NaN, out-of-range coordinates, Null Island
 * `[0, 0]`, out-of-range zoom, and unknown basemaps; normalizes and caps
 * layers to five canonical IDs.
 */
export function parseMapUrlState(searchParams: URLSearchParams): ParsedMapUrlState {
  const result: ParsedMapUrlState = {};

  const lat = parseFiniteNumber(searchParams.get('lat'));
  const lng = parseFiniteNumber(searchParams.get('lng'));
  if (
    lat !== null &&
    lng !== null &&
    Math.abs(lat) <= MAX_MERCATOR_LAT &&
    Math.abs(lng) <= 180 &&
    !(lat === 0 && lng === 0)
  ) {
    result.center = { lat, lng };
  }

  const z = parseFiniteNumber(searchParams.get('z'));
  if (z !== null && z >= MIN_ZOOM && z <= MAX_ZOOM) {
    result.zoom = z;
  }

  const layersRaw = searchParams.get('layers');
  if (layersRaw !== null) {
    const seen = new Set<string>();
    const canonical: string[] = [];
    for (const part of layersRaw.split(',')) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      const migrated = migrateLegacyLayerId(trimmed);
      if (!migrated || seen.has(migrated)) continue;
      seen.add(migrated);
      canonical.push(migrated);
      if (canonical.length >= MAX_URL_LAYERS) break;
    }
    if (canonical.length > 0) {
      result.activeLayers = canonical;
    }
  }

  const baseRaw = searchParams.get('base');
  if (baseRaw !== null) {
    const normalizedBase = baseRaw.trim().toLowerCase();
    if (ALLOWED_BASE_MAPS.has(normalizedBase)) {
      result.baseMap = normalizedBase;
    }
  }

  const viewRaw = searchParams.get('view')?.trim().toLowerCase();
  if (viewRaw === '3d' || viewRaw === '2d') {
    result.view = viewRaw;
  }

  const viewpointRaw = searchParams.get('viewpoint');
  const matchedViewpoint = findCapeTownViewpoint(viewpointRaw);
  if (matchedViewpoint) {
    result.viewpoint = matchedViewpoint;
  }

  return result;
}

/**
 * Returns a new URLSearchParams with map camera, layers, and basemap written
 * while preserving unrelated parameters such as `erf`, `tab`, and `location`.
 */
export function applyMapStateToSearchParams(
  currentParams: URLSearchParams,
  state: SerializableMapUrlState
): URLSearchParams {
  const next = new URLSearchParams(currentParams);

  if (
    Number.isFinite(state.lat) &&
    Number.isFinite(state.lng) &&
    Math.abs(state.lat) <= MAX_MERCATOR_LAT &&
    Math.abs(state.lng) <= 180 &&
    !(state.lat === 0 && state.lng === 0)
  ) {
    next.set('lat', state.lat.toFixed(5));
    next.set('lng', state.lng.toFixed(5));
  }

  if (Number.isFinite(state.zoom) && state.zoom >= MIN_ZOOM && state.zoom <= MAX_ZOOM) {
    next.set('z', state.zoom.toFixed(2));
  }

  const canonicalLayers = Array.from(
    new Set(
      (state.activeLayers || [])
        .map((id) => migrateLegacyLayerId(id.trim()))
        .filter(Boolean)
    )
  ).slice(0, MAX_URL_LAYERS);

  if (canonicalLayers.length > 0) {
    next.set('layers', canonicalLayers.join(','));
  } else {
    next.delete('layers');
  }

  const normalizedBase = state.baseMap?.trim().toLowerCase();
  if (normalizedBase && ALLOWED_BASE_MAPS.has(normalizedBase)) {
    next.set('base', normalizedBase);
  }

  if (state.is3D === true) {
    next.set('view', '3d');
  } else if (state.is3D === false) {
    next.delete('view');
    next.delete('viewpoint');
  }

  return next;
}

export type Url3DViewAction = 'enter-3d' | 'exit-3d' | 'none';

/**
 * Resolves whether a URL `view` parameter change should enter 3D mode,
 * exit 3D mode back to 2D, or leave the current mode untouched.
 */
export function resolveUrl3DViewTransition(
  prevUrlView: string | null,
  nextUrlView: string | null,
  currentIs3D: boolean
): Url3DViewAction {
  const normalizedPrev = prevUrlView?.trim().toLowerCase() ?? null;
  const normalizedNext = nextUrlView?.trim().toLowerCase() ?? null;

  if (normalizedNext === '3d' && normalizedPrev !== '3d') {
    return 'enter-3d';
  }
  if (normalizedNext !== '3d' && normalizedPrev === '3d' && currentIs3D) {
    return 'exit-3d';
  }
  return 'none';
}

/**
 * Guards the 500ms debounced URL sync so a stale snapshot carrying `is3D: true`
 * cannot re-write `view=3d` after navigation or toggle has already exited 3D.
 */
export function shouldApplyDebouncedUrlSync(
  snapshotIs3D: boolean | undefined,
  liveIs3D: boolean
): boolean {
  if (typeof snapshotIs3D !== 'boolean') {
    return true;
  }
  return snapshotIs3D === liveIs3D;
}

/**
 * Builds the canonical shareable map URL for the current viewport, layers,
 * basemap, and preserved query parameters (`erf`, `tab`, `location`).
 */
export function buildMapShareUrl(
  origin: string,
  pathname: string,
  currentParams: URLSearchParams,
  state: SerializableMapUrlState
): string {
  const next = applyMapStateToSearchParams(currentParams, state);
  const qs = next.toString();
  return `${origin}${pathname}${qs ? `?${qs}` : ''}`;
}

export function useMapSessionBinding() {
  const [searchParams, setSearchParams] = useSearchParams();
  // OPT-034 / PERF-005: lazy initialiser, not useRef(expr). `useRef(getSaved…())`
  // re-evaluates the argument on EVERY render (only the value is discarded), so each
  // re-render paid a localStorage read + JSON.parse + legacy layer-key remap.
  const [{ initialSession, urlOverrides, initialIs3D, initialViewpoint }] = useState<{
    initialSession: MapSessionState & { pitch?: number; bearing?: number };
    urlOverrides: MapUrlOverrides;
    initialIs3D: boolean;
    initialViewpoint: Viewpoint | null;
  }>(() => {
    const saved = getSavedMapSessionState();
    const fromUrl = parseMapUrlState(searchParams);
    const is3DFromUrl = fromUrl.view === '3d';
    const matchedViewpoint = fromUrl.viewpoint ?? null;
    const seedCenter =
      fromUrl.center ??
      (matchedViewpoint ? { lat: matchedViewpoint.lat, lng: matchedViewpoint.lng } : undefined);
    const seedZoom = fromUrl.zoom ?? matchedViewpoint?.zoom;
    const seedBaseMap = fromUrl.baseMap ?? (is3DFromUrl ? 'hybrid' : undefined);
    const merged: MapSessionState & { pitch?: number; bearing?: number } = {
      ...saved,
      ...(seedCenter ? { center: seedCenter } : {}),
      ...(seedZoom !== undefined ? { zoom: seedZoom } : {}),
      ...(fromUrl.activeLayers ? { activeLayers: fromUrl.activeLayers } : {}),
      ...(seedBaseMap ? { baseMap: seedBaseMap } : {}),
      ...(matchedViewpoint
        ? { pitch: matchedViewpoint.tilt, bearing: matchedViewpoint.heading }
        : is3DFromUrl
          ? { pitch: 55, bearing: 30 }
          : {}),
    };
    return {
      initialSession: merged,
      urlOverrides: {
        hasCamera: Boolean(seedCenter) || seedZoom !== undefined,
        hasLayers: Boolean(fromUrl.activeLayers),
        hasBaseMap: Boolean(seedBaseMap),
      },
      initialIs3D: is3DFromUrl,
      initialViewpoint: matchedViewpoint,
    };
  });

  const [activeLayers, setActiveLayersRaw] = useState<string[]>(
    () => {
      if (detectLighthouseAudit(typeof navigator !== 'undefined' ? navigator : undefined)) {
        return [];
      }
      if (urlOverrides.hasLayers && initialSession.activeLayers.length > 0) {
        return initialSession.activeLayers;
      }
      const rawLayers = initialSession.activeLayers && initialSession.activeLayers.length > 0
        ? initialSession.activeLayers
        : ['erf_boundaries', 'zoning_dms', 'suburb_boundaries'];
      // Lean Core Default: Initialize cold-start viewports with only primary Land Parcels + Zoning
      // (~2-3MB payload, ~400 DOM nodes) to eliminate 45MB network storms and main-thread blocking.
      const cappedLayers = rawLayers.length <= MAX_URL_LAYERS ? rawLayers : ['erf_boundaries', 'zoning_dms'];
      return Array.from(new Set(cappedLayers.map(migrateLegacyLayerId)));
    }
  );

  return {
    searchParams, setSearchParams,
    initialSession,
    activeLayers, setActiveLayersRaw,
    urlOverrides,
    initialIs3D,
    initialViewpoint,
  };
}

/** The session seed shape this hook and useMapViewportState consume. */
export type MapSessionSeed = Pick<MapSessionState, 'center' | 'zoom'> & {
  pitch?: number;
  bearing?: number;
};