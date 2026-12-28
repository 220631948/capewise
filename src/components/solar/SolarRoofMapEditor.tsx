/**
 * ============================================================
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * ============================================================
 * FILE: src/components/solar/SolarRoofMapEditor.tsx
 * PURPOSE:
 *   Lazy-loaded interactive MapLibre GL roof polygon studio for /app/solar.
 *   Mounts MapLibre GL with satellite/street basemaps, reuses DrawControl for
 *   polygon, rectangle, and direct vertex-select editing, provides debounced
 *   Cape Town erf/address search, and computes live UTM Zone 34S area.
 *
 * RESPONSIBILITIES:
 *   - Render interactive MapLibre GL canvas over Cape Town (EPSG:3857 render,
 *     EPSG:4326 [lng, lat] interchange)
 *   - Provide instant-feedback Polygon, Rectangle, and Direct Vertex-Edit tools
 *   - Provide >=300ms debounced erf & street address search via /api/search
 *   - Validate drawn/edited polygons live (Null Island, Cape Town bounds,
 *     @turf/kinks self-intersection, ring closure, area range)
 *   - Clean up timers, abort controllers, draw listeners, and map resources on unmount
 *
 * ARCHITECTURE ROLE:
 *   Code-split via React.lazy() inside SitesTab.tsx so MapLibre GL and
 *   @mapbox/mapbox-gl-draw stay out of the initial /app/solar bundle.
 *
 * DEPENDENCIES:
 *   - react-map-gl/maplibre, maplibre-gl, @mapbox/mapbox-gl-draw
 *   - src/components/map/DrawControl.tsx
 *   - src/utils/solarGeometry.ts
 * ============================================================
 */

import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import Map, {
  NavigationControl,
  Source,
  Layer,
  type MapRef,
  type MapLayerMouseEvent,
} from 'react-map-gl/maplibre';
import type MapboxDraw from '@mapbox/mapbox-gl-draw';
import 'maplibre-gl/dist/maplibre-gl.css';
import {
  Pentagon,
  Square,
  MousePointer2,
  Move,
  Trash2,
  Search,
  MapPin,
  Loader2,
  AlertCircle,
  CheckCircle2,
  Layers,
  Crosshair,
} from 'lucide-react';
import { DrawControl } from '@/components/map/DrawControl';
import { Button, Badge } from '@/components/ui';
import {
  validateRoofPolygonCoordinates,
  ensureClosedRing,
  normalizeSearchHitLngLat,
} from '@/utils/solarGeometry';
import { resolveApiUrl } from '@/utils/apiConfig';
import { auth } from '@/lib/firebase';
import type { Position2D, SolarSite } from '@/types/solar';

const CAPE_TOWN_DEFAULT_CENTER: Position2D = [18.4241, -33.9249];
const SEARCH_DEBOUNCE_MS = 350;

export type DrawToolMode = 'simple_select' | 'draw_polygon' | 'draw_rectangle' | 'direct_select';

export interface ParcelSearchSelection {
  name: string;
  address: string;
  erfNumber: string;
  center: Position2D;
}

export interface SolarRoofMapEditorProps {
  selectedSite?: SolarSite;
  activeRoofId?: string;
  draftCoordinates: Position2D[][] | null;
  studioMode: 'browse' | 'create-site' | 'add-roof' | 'edit-roof';
  onDraftGeometryChange: (coords: Position2D[][] | null) => void;
  onSelectRoof?: (roofId: string) => void;
  onParcelSelected?: (parcel: ParcelSearchSelection) => void;
  onRequestStartDraw?: (mode: 'create-site' | 'add-roof' | 'edit-roof') => void;
}

interface SearchHit {
  id: string;
  name: string;
  address: string;
  erfNumber: string;
  suburb: string;
  center: Position2D;
}

function isWebGLSupported(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    return Boolean(gl);
  } catch {
    return false;
  }
}

function resolveCssTokenColor(cssVar: string, fallbackRgb: string): string {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return fallbackRgb;
  }
  const value = getComputedStyle(document.documentElement).getPropertyValue(cssVar).trim();
  return value || fallbackRgb;
}

function buildBasemapStyle(basemap: 'satellite' | 'street') {
  if (basemap === 'satellite') {
    return {
      version: 8 as const,
      sources: {
        'esri-imagery': {
          type: 'raster' as const,
          tiles: [
            'https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
          ],
          tileSize: 256,
          maxzoom: 19,
          attribution: 'Tiles &copy; Esri',
        },
        'esri-labels': {
          type: 'raster' as const,
          tiles: [
            'https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
          ],
          tileSize: 256,
          maxzoom: 19,
        },
      },
      layers: [
        {
          id: 'esri-imagery-layer',
          type: 'raster' as const,
          source: 'esri-imagery',
        },
        {
          id: 'esri-labels-layer',
          type: 'raster' as const,
          source: 'esri-labels',
          paint: { 'raster-opacity': 0.85 },
        },
      ],
    };
  }

  return {
    version: 8 as const,
    sources: {
      'esri-streets': {
        type: 'raster' as const,
        tiles: [
          'https://services.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
        ],
        tileSize: 256,
        maxzoom: 19,
        attribution: 'Tiles &copy; Esri',
      },
    },
    layers: [
      {
        id: 'esri-streets-layer',
        type: 'raster' as const,
        source: 'esri-streets',
      },
    ],
  };
}

function extractPolygonCoordsFromFeature(feature: unknown): Position2D[][] | null {
  if (!feature || typeof feature !== 'object') return null;
  const geom = (feature as { geometry?: { type?: string; coordinates?: unknown } }).geometry;
  if (!geom || geom.type !== 'Polygon' || !Array.isArray(geom.coordinates) || geom.coordinates.length === 0) {
    return null;
  }
  const rawOuter = geom.coordinates[0];
  if (!Array.isArray(rawOuter)) return null;
  const ring: Position2D[] = [];
  for (const pt of rawOuter) {
    if (!Array.isArray(pt) || pt.length < 2) return null;
    const lng = Number(pt[0]);
    const lat = Number(pt[1]);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
    ring.push([Number(lng.toFixed(7)), Number(lat.toFixed(7))]);
  }
  if (ring.length < 3) return null;
  return [ensureClosedRing(ring)];
}

export const SolarRoofMapEditor: React.FC<SolarRoofMapEditorProps> = ({
  selectedSite,
  activeRoofId,
  draftCoordinates,
  studioMode,
  onDraftGeometryChange,
  onSelectRoof,
  onParcelSelected,
  onRequestStartDraw,
}) => {
  const [webglAvailable] = useState(() => isWebGLSupported());
  const mapRef = useRef<MapRef | null>(null);
  const drawRef = useRef<MapboxDraw | null>(null);
  const [mapLoaded, setMapLoaded] = useState(false);
  const [basemap, setBasemap] = useState<'satellite' | 'street'>('satellite');
  const [activeTool, setActiveTool] = useState<DrawToolMode>('simple_select');
  const [drawReady, setDrawReady] = useState(false);

  // Debounced erf & street-address search state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchHits, setSearchHits] = useState<SearchHit[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [showSearchDropdown, setShowSearchDropdown] = useState(false);
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchAbortRef = useRef<AbortController | null>(null);

  const mapStyle = useMemo(() => buildBasemapStyle(basemap), [basemap]);

  const paintColors = useMemo(
    () => ({
      primaryFill: resolveCssTokenColor('--color-primary-500', 'rgb(14, 152, 217)'),
      primaryStroke: resolveCssTokenColor('--color-primary-600', 'rgb(2, 132, 199)'),
      activeStroke: resolveCssTokenColor('--color-state-warning', 'rgb(217, 119, 6)'),
    }),
    [],
  );

  // Saved roof planes GeoJSON for the currently selected site
  const savedRoofsGeoJson = useMemo(() => {
    const features = (selectedSite?.roofCaptures ?? [])
      .filter((roof) => !(studioMode === 'edit-roof' && roof.id === activeRoofId))
      .map((roof) => ({
        type: 'Feature' as const,
        id: roof.id,
        properties: {
          roofId: roof.id,
          name: roof.name || 'Rooftop Plane',
          areaM2: roof.estimatedAreaM2,
          isActive: roof.id === activeRoofId ? 1 : 0,
        },
        geometry: {
          type: 'Polygon' as const,
          coordinates: roof.coordinates,
        },
      }));
    return {
      type: 'FeatureCollection' as const,
      features,
    };
  }, [selectedSite, activeRoofId, studioMode]);

  // Live geometry validation readout
  const liveValidation = useMemo(() => {
    if (!draftCoordinates) return null;
    return validateRoofPolygonCoordinates(draftCoordinates);
  }, [draftCoordinates]);

  // Fly map to selected site center when selectedSite changes
  useEffect(() => {
    if (!mapLoaded || !selectedSite?.centerCoordinate) return;
    const [lng, lat] = selectedSite.centerCoordinate;
    mapRef.current?.flyTo({
      center: [lng, lat],
      zoom: 19,
      duration: 750,
    });
  }, [mapLoaded, selectedSite?.id, selectedSite?.centerCoordinate]);

  // Sync DrawControl features when entering edit-roof mode or clearing draft
  useEffect(() => {
    const draw = drawRef.current;
    if (!draw || !drawReady) return;

    if (studioMode === 'edit-roof' && draftCoordinates) {
      const existing = draw.getAll().features;
      const existingCoords = existing[0] ? extractPolygonCoordsFromFeature(existing[0]) : null;
      const isSame =
        existingCoords && JSON.stringify(existingCoords) === JSON.stringify(draftCoordinates);
      if (!isSame) {
        draw.deleteAll();
        const addedIds = draw.add({
          type: 'Feature',
          properties: { roofId: activeRoofId ?? 'draft' },
          geometry: {
            type: 'Polygon',
            coordinates: draftCoordinates,
          },
        });
        const featureId = addedIds[0];
        if (featureId) {
          try {
            draw.changeMode('direct_select', { featureId });
            setActiveTool('direct_select');
          } catch {
            setActiveTool('simple_select');
          }
        }
      }
    } else if (studioMode === 'browse') {
      if (draw.getAll().features.length > 0) {
        draw.deleteAll();
      }
      try {
        draw.changeMode('simple_select');
      } catch {
        // Ignore if mode already active
      }
      setActiveTool('simple_select');
    }
  }, [studioMode, activeRoofId, draftCoordinates, drawReady]);

  // Debounced erf / street address search (>= 300ms)
  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (searchTimerRef.current) {
      clearTimeout(searchTimerRef.current);
      searchTimerRef.current = null;
    }
    if (searchAbortRef.current) {
      searchAbortRef.current.abort();
      searchAbortRef.current = null;
    }

    if (trimmed.length < 2) {
      setSearchHits([]);
      setSearchError(null);
      setSearchLoading(false);
      return;
    }

    setSearchLoading(true);
    setSearchError(null);

    searchTimerRef.current = setTimeout(() => {
      const controller = new AbortController();
      searchAbortRef.current = controller;

      void (async () => {
        try {
          const headers: Record<string, string> = {};
          const idToken = await auth.currentUser?.getIdToken().catch(() => null);
          if (idToken) {
            headers.Authorization = `Bearer ${idToken}`;
          }
          const url = `${resolveApiUrl('/api/search')}?q=${encodeURIComponent(trimmed)}`;
          const res = await fetch(url, { headers, signal: controller.signal });
          const payload = await res.json().catch(() => ({}));
          if (!res.ok) {
            throw new Error(payload?.error || `Search failed (HTTP ${res.status})`);
          }
          const rawHits = Array.isArray(payload?.hits) ? payload.hits : [];
          const normalized: SearchHit[] = [];
          for (const item of rawHits) {
            if (!item || typeof item !== 'object') continue;
            const rec = item as Record<string, unknown>;
            const center = normalizeSearchHitLngLat(rec);
            if (!center) continue;
            const rawAddress = rec.address;
            const street =
              typeof rawAddress === 'string'
                ? rawAddress
                : rawAddress && typeof rawAddress === 'object' && 'street' in rawAddress
                  ? String((rawAddress as { street?: unknown }).street ?? '')
                  : '';
            const erfRaw = rec.erfNumber ? String(rec.erfNumber) : '';
            const erfLabel = erfRaw
              ? erfRaw.toUpperCase().startsWith('ERF')
                ? erfRaw
                : `ERF ${erfRaw}`
              : '';
            normalized.push({
              id: String(rec.objectID ?? rec.id ?? `${center[0]}-${center[1]}`),
              name: String(rec.name ?? (street || erfLabel || 'Cape Town Parcel')),
              address: street || String(rec.name ?? ''),
              erfNumber: erfLabel,
              suburb: String(rec.suburb ?? ''),
              center,
            });
          }
          if (!controller.signal.aborted) {
            setSearchHits(normalized);
            setShowSearchDropdown(true);
          }
        } catch (err: unknown) {
          if (err instanceof DOMException && err.name === 'AbortError') return;
          if (!controller.signal.aborted) {
            setSearchError(err instanceof Error ? err.message : 'Unable to search parcels.');
            setSearchHits([]);
          }
        } finally {
          if (!controller.signal.aborted) {
            setSearchLoading(false);
          }
        }
      })();
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      if (searchTimerRef.current) {
        clearTimeout(searchTimerRef.current);
        searchTimerRef.current = null;
      }
      if (searchAbortRef.current) {
        searchAbortRef.current.abort();
        searchAbortRef.current = null;
      }
    };
  }, [searchQuery]);

  const handleSelectSearchHit = useCallback(
    (hit: SearchHit) => {
      setShowSearchDropdown(false);
      setSearchQuery(hit.address || hit.name);
      mapRef.current?.flyTo({
        center: hit.center,
        zoom: 19,
        duration: 900,
      });
      onParcelSelected?.({
        name: hit.name,
        address: hit.address,
        erfNumber: hit.erfNumber,
        center: hit.center,
      });
    },
    [onParcelSelected],
  );

  // Instant-feedback tool switching (no debounce)
  const activateDrawTool = useCallback(
    (mode: DrawToolMode) => {
      const draw = drawRef.current;
      setActiveTool(mode);

      if ((mode === 'draw_polygon' || mode === 'draw_rectangle') && studioMode === 'browse') {
        onRequestStartDraw?.(selectedSite ? 'add-roof' : 'create-site');
      }

      if (!draw) return;

      if (mode === 'draw_polygon' || mode === 'draw_rectangle') {
        // Keep one active draft polygon on canvas for crisp feedback
        draw.deleteAll();
        onDraftGeometryChange(null);
        try {
          draw.changeMode(mode as never);
        } catch {
          // Fallback to polygon mode if rectangle mode unavailable
          draw.changeMode('draw_polygon');
        }
        return;
      }

      if (mode === 'direct_select') {
        const features = draw.getAll().features;
        if (features.length > 0 && features[0].id) {
          draw.changeMode('direct_select', { featureId: String(features[0].id) });
        } else if (selectedSite && activeRoofId) {
          onRequestStartDraw?.('edit-roof');
        }
        return;
      }

      draw.changeMode('simple_select');
    },
    [studioMode, selectedSite, activeRoofId, onRequestStartDraw, onDraftGeometryChange],
  );

  const handleClearDraft = useCallback(() => {
    drawRef.current?.deleteAll();
    onDraftGeometryChange(null);
    setActiveTool('simple_select');
  }, [onDraftGeometryChange]);

  const handleDrawCreate = useCallback(
    (evt: { features?: unknown[] }) => {
      const created = evt.features?.[0];
      const coords = extractPolygonCoordsFromFeature(created);
      if (!coords) return;

      // Keep only the most recently drawn polygon in the draw layer
      const draw = drawRef.current;
      const createdId = (created as { id?: string })?.id;
      if (draw && createdId) {
        for (const f of draw.getAll().features) {
          if (f.id && String(f.id) !== String(createdId)) {
            draw.delete(String(f.id));
          }
        }
      }

      onDraftGeometryChange(coords);
      setActiveTool('simple_select');
    },
    [onDraftGeometryChange],
  );

  const handleDrawUpdate = useCallback(
    (evt: { features?: unknown[] }) => {
      const updated = evt.features?.[0];
      const coords = extractPolygonCoordsFromFeature(updated);
      if (coords) {
        onDraftGeometryChange(coords);
      }
    },
    [onDraftGeometryChange],
  );

  const handleDrawDelete = useCallback(() => {
    onDraftGeometryChange(null);
  }, [onDraftGeometryChange]);

  const handleMapClick = useCallback(
    (evt: MapLayerMouseEvent) => {
      if (activeTool === 'draw_polygon' || activeTool === 'draw_rectangle') return;
      const feature = evt.features?.[0];
      const roofId = feature?.properties?.roofId;
      if (typeof roofId === 'string' && roofId) {
        onSelectRoof?.(roofId);
      }
    },
    [activeTool, onSelectRoof],
  );

  const handleRecenterCapeTown = useCallback(() => {
    const center = selectedSite?.centerCoordinate ?? CAPE_TOWN_DEFAULT_CENTER;
    mapRef.current?.flyTo({
      center,
      zoom: selectedSite ? 19 : 14,
      duration: 600,
    });
  }, [selectedSite]);

  if (!webglAvailable) {
    return (
      <div
        className="rounded-xl border border-surface-200 bg-surface-50 p-6 flex flex-col gap-3"
        role="region"
        aria-label="Roof map studio fallback"
      >
        <div className="flex items-start gap-2.5 text-surface-700">
          <AlertCircle className="h-5 w-5 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-1">
            <p className="text-sm font-semibold text-surface-900">
              Interactive WebGL map canvas is unavailable in this browser context
            </p>
            <p className="text-xs text-surface-600">
              Use the accessible Coordinate Inspector &amp; Manual Fallback below to enter or refine
              EPSG:4326 [longitude, latitude] roof vertices with live Cape Town bounds and UTM Zone
              34S area validation.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-surface-200 bg-surface-100 overflow-hidden shadow-sm">
      {/* Studio Top Bar: Search + Drawing Tools + Basemap */}
      <div className="p-3 bg-surface-50 border-b border-surface-200 flex flex-col gap-2.5">
        <div className="flex flex-col lg:flex-row lg:items-center gap-2.5 justify-between">
          {/* Debounced Erf & Street Address Search */}
          <div className="relative flex-1 max-w-md">
            <label htmlFor="solar-parcel-search" className="sr-only">
              Search Cape Town erf or street address
            </label>
            <div className="relative flex items-center">
              <Search
                className="h-4 w-4 text-surface-500 absolute left-3 pointer-events-none"
                aria-hidden="true"
              />
              <input
                id="solar-parcel-search"
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onFocus={() => {
                  if (searchHits.length > 0) setShowSearchDropdown(true);
                }}
                placeholder="Search Cape Town erf or street address…"
                className="w-full pl-9 pr-8 py-1.5 bg-surface-100 border border-border-control rounded-lg text-xs text-surface-900 placeholder:text-fg-placeholder focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
              {searchLoading && (
                <Loader2
                  className="h-3.5 w-3.5 text-primary-600 animate-spin absolute right-2.5"
                  aria-hidden="true"
                />
              )}
            </div>

            {searchError && (
              <p className="mt-1 text-[11px] text-state-error" role="alert">
                {searchError}
              </p>
            )}

            {showSearchDropdown && searchHits.length > 0 && (
              <ul
                role="listbox"
                aria-label="Matching Cape Town parcels"
                className="absolute z-30 mt-1 w-full rounded-lg border border-surface-200 bg-surface-100 shadow-lg max-h-56 overflow-y-auto divide-y divide-surface-200"
              >
                {searchHits.map((hit) => (
                  <li key={hit.id} role="option" aria-selected={false}>
                    <button
                      type="button"
                      onClick={() => handleSelectSearchHit(hit)}
                      className="w-full px-3 py-2 text-left hover:bg-surface-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring flex items-start gap-2"
                    >
                      <MapPin className="h-3.5 w-3.5 text-primary-600 shrink-0 mt-0.5" aria-hidden="true" />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-surface-900 truncate">
                          {hit.name}
                        </div>
                        <div className="text-[11px] text-surface-500 truncate">
                          {[hit.erfNumber, hit.suburb].filter(Boolean).join(' · ')}
                        </div>
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Instant-feedback Draw Toolbar */}
          <div
            className="flex flex-wrap items-center gap-1.5"
            role="toolbar"
            aria-label="Roof polygon drawing tools"
          >
            <Button
              type="button"
              size="sm"
              variant={activeTool === 'draw_polygon' ? 'default' : 'outline'}
              onClick={() => activateDrawTool('draw_polygon')}
              className="h-8 text-xs gap-1.5"
            >
              <Pentagon className="h-3.5 w-3.5" aria-hidden="true" />
              Polygon
            </Button>
            <Button
              type="button"
              size="sm"
              variant={activeTool === 'draw_rectangle' ? 'default' : 'outline'}
              onClick={() => activateDrawTool('draw_rectangle')}
              className="h-8 text-xs gap-1.5"
            >
              <Square className="h-3.5 w-3.5" aria-hidden="true" />
              Rectangle
            </Button>
            <Button
              type="button"
              size="sm"
              variant={activeTool === 'direct_select' ? 'default' : 'outline'}
              onClick={() => activateDrawTool('direct_select')}
              disabled={!draftCoordinates && !activeRoofId}
              className="h-8 text-xs gap-1.5"
            >
              <Move className="h-3.5 w-3.5" aria-hidden="true" />
              Edit Vertices
            </Button>
            <Button
              type="button"
              size="sm"
              variant={activeTool === 'simple_select' ? 'default' : 'outline'}
              onClick={() => activateDrawTool('simple_select')}
              className="h-8 text-xs gap-1.5"
            >
              <MousePointer2 className="h-3.5 w-3.5" aria-hidden="true" />
              Select
            </Button>
            {draftCoordinates && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={handleClearDraft}
                aria-label="Clear draft polygon"
                className="h-8 text-xs gap-1 text-state-error border-state-error-border"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                Clear
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setBasemap((prev) => (prev === 'satellite' ? 'street' : 'satellite'))}
              className="h-8 text-xs gap-1.5"
            >
              <Layers className="h-3.5 w-3.5" aria-hidden="true" />
              {basemap === 'satellite' ? 'Street' : 'Satellite'}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={handleRecenterCapeTown}
              aria-label="Recenter map on active site"
              className="h-8 px-2"
            >
              <Crosshair className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </div>
        </div>

        {/* Live UTM Zone 34S Area & Topology Status Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline" className="text-[11px] bg-surface-100 text-surface-700 border-surface-200">
              {studioMode === 'create-site'
                ? 'Drawing New Site'
                : studioMode === 'add-roof'
                  ? 'Adding Roof Plane'
                  : studioMode === 'edit-roof'
                    ? 'Editing Vertices'
                    : 'Inspecting Site'}
            </Badge>
            {liveValidation ? (
              liveValidation.valid ? (
                <span className="inline-flex items-center gap-1.5 text-state-success font-medium">
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Live Area (EPSG:32734): {liveValidation.areaM2.toLocaleString()} m²
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-state-error font-medium" role="alert">
                  <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
                  {liveValidation.error}
                </span>
              )
            ) : (
              <span className="text-surface-500">
                Click Polygon or Rectangle to trace a rooftop on the aerial imagery, or select a saved roof plane to drag vertices.
              </span>
            )}
          </div>
          <span className="text-[11px] text-surface-500 font-mono">
            EPSG:4326 → EPSG:32734 (UTM 34S)
          </span>
        </div>
      </div>

      {/* MapLibre GL Canvas */}
      <div className="relative h-[420px] w-full bg-surface-200">
        <Map
          ref={mapRef}
          initialViewState={{
            longitude: selectedSite?.centerCoordinate?.[0] ?? CAPE_TOWN_DEFAULT_CENTER[0],
            latitude: selectedSite?.centerCoordinate?.[1] ?? CAPE_TOWN_DEFAULT_CENTER[1],
            zoom: selectedSite ? 19 : 15,
          }}
          style={{ width: '100%', height: '100%' }}
          mapStyle={mapStyle}
          interactiveLayerIds={['solar-saved-roofs-fill']}
          onLoad={() => setMapLoaded(true)}
          onClick={handleMapClick}
        >
          <NavigationControl position="bottom-right" showCompass showZoom />

          <Source id="solar-saved-roofs" type="geojson" data={savedRoofsGeoJson}>
            <Layer
              id="solar-saved-roofs-fill"
              type="fill"
              paint={{
                'fill-color': paintColors.primaryFill,
                'fill-opacity': ['case', ['==', ['get', 'isActive'], 1], 0.45, 0.22],
              }}
            />
            <Layer
              id="solar-saved-roofs-outline"
              type="line"
              paint={{
                'line-color': [
                  'case',
                  ['==', ['get', 'isActive'], 1],
                  paintColors.activeStroke,
                  paintColors.primaryStroke,
                ],
                'line-width': ['case', ['==', ['get', 'isActive'], 1], 3, 2],
              }}
            />
          </Source>

          {mapLoaded && (
            <DrawControl
              ref={drawRef}
              onReady={(draw) => {
                drawRef.current = draw;
                setDrawReady(true);
              }}
              onCreate={handleDrawCreate}
              onUpdate={handleDrawUpdate}
              onDelete={handleDrawDelete}
            />
          )}
        </Map>
      </div>
    </div>
  );
};

export default SolarRoofMapEditor;
