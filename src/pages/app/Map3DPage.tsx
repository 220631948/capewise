/**
 * ============================================================
 * FILE: src/pages/app/Map3DPage.tsx
 * PURPOSE:
 *   Photorealistic 3D map explorer for Cape Town built on MapLibre GL.
 *   Renders AWS Terrarium 3D terrain elevation, OpenFreeMap 3D extruded
 *   buildings, live Erf search and 2D-to-3D parcel handoff, DMS 2015
 *   zoning envelope fill-extrusions with statutory setbacks, an expandable
 *   MassingSimulator panel, curated Cape Town viewpoints, WebGL2 gating,
 *   and a super-admin restriction barrier.
 *
 * RESPONSIBILITIES:
 *   - Render MapLibre GL 3D canvas with AWS Terrarium DEM terrain and
 *     OpenFreeMap 3D building extrusions
 *   - Provide layer visibility toggles (3D Terrain, 3D Buildings, Zoning Envelope)
 *   - Resolve Cape Town Erfs via ?erf= query params, location.state handoff
 *     (resolveMapHandoff), and interactive Erf search (resolveParcelByErf)
 *   - Render parcel boundary and DMS 2015 zoning envelope fill-extrusion
 *     with statutory setback toggle, ESTIMATE disclaimer, and MassingSimulator
 *   - Preserve curated Cape Town viewpoints, reduced-motion transitions,
 *     WebGL2 gating, and SuperAdmin barrier hook ordering
 *
 * ARCHITECTURE ROLE:
 *   Route-level page under /app/map3d; standalone 3D spatial exploration
 *   and massing workflow distinct from the 2D MapLibre workspace.
 *
 * KEY ELEMENTS:
 *   - Map3DPage component (named export + default export)
 *   - buildMap3DStyle, resolveInitial3DParcelFromHandoff, buildFallbackFootprintPolygon
 *   - CAPE_TOWN_VIEWPOINTS constant
 *   - WebGL2 gating & SuperAdmin barrier screen
 *
 * DEPENDENCIES:
 *   - react-map-gl/maplibre (Map, Source, Layer, AttributionControl)
 *   - @/lib/mapNavigationState (resolveMapHandoff, extractValidLngLat, normalizeErfLookupNumber)
 *   - @/source_connectors/cctOpenDataClient (resolveParcelByErf)
 *   - @/services/ZoningEnvelopeMassingService (createZoningEnvelopeFeature, DMS_STATUTORY_DISCLAIMER)
 *   - @/components/3d/MassingSimulator
 *   - @/contexts/WorkspaceContext, ThemeContext, useProfile, MotionPreferenceContext
 *
 * DATA FLOW:
 *   Input:
 *     URL ?erf= query params, React Router location.state handoff, user Erf
 *     search queries, layer/setback toggles, and camera/viewpoint controls
 *   Output:
 *     MapLibre GL 3D canvas with terrain, 3D buildings, parcel boundary,
 *     DMS 2015 zoning envelope extrusion, and interactive massing metrics
 *
 * CHANGE NOTES:
 *   - Migrated from @vis.gl/react-google-maps to react-map-gl/maplibre
 *   - Migrated fallback labels raster source from Carto to Esri World Reference to eliminate watermark.
 *   - 2026-09-14 landing perf: imports @/utils/maplibreConfig so worker URL
 *     + pmtiles protocol init in this lazy route chunk (entry is config-free).
 *   - 2026-10-26: Replaced surface-950 with neutral tokens to prevent dark mode white inversion and enforce WCAG contrast.
 *   - 2026-12-21: Collapsed mobile explorer/hotspot cards into a bottom sheet (<640px) and removed duplicate native NavigationControl.
 *   - 2026-12-24: Switched camera transitions to imperative MapRef flyTo/easeTo, mounted explicit compact AttributionControl, and removed rigid hotspot list clipping.
 *   - 2026-12-27: Added AWS Terrarium DEM terrain, OpenFreeMap 3D buildings, HUD layer toggles, Erf search + ?erf=/location.state handoff, DMS 2015 zoning envelope extrusion with statutory setbacks, ESTIMATE disclaimer, and expandable MassingSimulator.
 *
 * AI AGENT NOTES:
 *   - Uses MapLibre GL map instance; no Google Maps dependency.
 *   - Keep all React hooks strictly above the SuperAdmin barrier early return.
 *   - Strictly enforce WGS84 EPSG:4326 [lng, lat] and reject Null Island [0, 0].
 * ============================================================
 */
import React, { useState, useRef, useCallback, useEffect, useMemo } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router';
import Map, { type MapRef, AttributionControl, Source, Layer } from 'react-map-gl/maplibre';
import 'maplibre-gl/dist/maplibre-gl.css';
import '@/utils/maplibreConfig';
import centroid from '@turf/centroid';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import {
  Globe,
  Compass,
  Navigation,
  ZoomIn,
  ZoomOut,
  AlertTriangle,
  Maximize2,
  Minimize2,
  ShieldAlert,
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  LayoutDashboard,
  Menu,
  Search,
  Mountain,
  Building2,
  Box,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { useTheme } from '@/contexts/ThemeContext';
import { resolveMapCanvasBackgroundColor } from './map/mapThemeSync';
import { isWebGL2Available } from '@/utils/webgl';
import { useProfile } from '@/contexts/useProfile';
import { SpatialDiagnosticsOverlay } from '@/components/map/SpatialDiagnosticsOverlay';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { ViewportHudShell, ViewportHudSlot, ViewportHudBottomSheet } from '@/components/ui/ViewportHudShell';
import { HeadingSection, SectionHeading } from '@/components/ui/SectionHeading';
import { useMotionPreference } from '@/contexts/MotionPreferenceContext';
import {
  extractValidLngLat,
  normalizeErfLookupNumber,
  resolveMapHandoff,
} from '@/lib/mapNavigationState';
import {
  resolveParcelByErf,
  type ResolvedStatutoryParcel,
} from '@/source_connectors/cctOpenDataClient';
import {
  assertValidGeometry,
  createZoningEnvelopeFeature,
  DMS_STATUTORY_DISCLAIMER,
  type ZoningEnvelopeFeature,
} from '@/services/ZoningEnvelopeMassingService';
import { MassingSimulator } from '@/components/3d/MassingSimulator';
import type { ParcelRecord } from '@/types/domain';

export interface Viewpoint {
  name: string;
  description: string;
  lat: number;
  lng: number;
  heading: number;
  tilt: number;
  range: number;
  zoom: number;
}

export interface Map3DStyleOptions {
  mapMode: 'HYBRID' | 'SATELLITE';
  showBuildings: boolean;
  isDarkTheme?: boolean;
}

export interface Map3DParcelState {
  parcelId: string;
  erfNumber: string;
  suburb: string;
  address: string;
  zoningCode: string;
  extentM2: number;
  center: [number, number];
  geometry: GeoJSON.Polygon | GeoJSON.MultiPolygon;
  isApproximateFootprint: boolean;
  isDemoFixture: boolean;
  sourceLabel: string;
}

export type Map3DHandoffResolution =
  | { kind: 'focus_parcel'; parcel: Map3DParcelState; targetZoom?: number }
  | { kind: 'lookup_erf'; erfNumber: string; fallbackCenter?: [number, number]; fallbackZoom?: number }
  | { kind: 'camera'; center: [number, number]; zoom?: number }
  | { kind: 'none' };

export interface Map3DPageProps {
  resolveParcelFn?: typeof resolveParcelByErf;
}

const MIN_ZOOM = 2;
const MAX_ZOOM = 20;
const BASE_ZOOM = 14.5;
const PARCEL_FOCUS_ZOOM = 17.8;
const BASE_RANGE_METERS = 1500;
const FLY_TO_DURATION_MS = 1200;
const EASE_TO_DURATION_MS = 300;
const DEFAULT_EXTENT_M2 = 500;

export function zoomToRangeMeters(zoom: number): number {
  return Math.round(BASE_RANGE_METERS * Math.pow(2, BASE_ZOOM - zoom));
}

function getTransitionDuration(defaultMs: number, isMotionReduced: boolean): number {
  return isMotionReduced ? 0 : defaultMs;
}

export const CAPE_TOWN_VIEWPOINTS: Viewpoint[] = [
  {
    name: "Table Mountain",
    description: "Iconic flat-topped mountain overlooking the city Bowl",
    lat: -33.9573,
    lng: 18.4241,
    heading: 320,
    tilt: 65,
    range: 3000,
    zoom: 13.5
  },
  {
    name: "Cape Town CBD",
    description: "Financial hub and high-rise property core",
    lat: -33.9188,
    lng: 18.4233,
    heading: 130,
    tilt: 55,
    range: 1200,
    zoom: 15.0
  },
  {
    name: "V&A Waterfront",
    description: "Historic harbor mixed-use development",
    lat: -33.9015,
    lng: 18.4190,
    heading: 220,
    tilt: 50,
    range: 1200,
    zoom: 15.0
  },
  {
    name: "Cape Town Stadium",
    description: "World Cup stadium in Green Point precinct",
    lat: -33.9036,
    lng: 18.4111,
    heading: 180,
    tilt: 60,
    range: 1200,
    zoom: 15.0
  },
  {
    name: "Lions Head Summit",
    description: "Scenic peak surrounding the City Bowl",
    lat: -33.9177,
    lng: 18.4027,
    heading: 90,
    tilt: 55,
    range: 2000,
    zoom: 14.1
  }
];

/**
 * Builds the MapLibre GL style specification for the 3D Explorer, mounting
 * AWS Terrarium DEM tiles (`aws-terrarium`) and OpenFreeMap 3D building
 * extrusions (`openfreemap-buildings`) alongside Esri imagery/labels.
 */
export function buildMap3DStyle({
  mapMode,
  showBuildings,
  isDarkTheme = true,
}: Map3DStyleOptions) {
  return {
    version: 8 as const,
    sources: {
      'esri-satellite': {
        type: 'raster' as const,
        tiles: [
          'https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        ],
        tileSize: 256,
        attribution: '© Esri, Maxar, Earthstar Geographics',
      },
      'carto-labels': {
        type: 'raster' as const,
        tiles: [
          'https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
        ],
        tileSize: 256,
      },
      'aws-terrarium': {
        type: 'raster-dem' as const,
        tiles: [
          'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png',
        ],
        encoding: 'terrarium' as const,
        tileSize: 256,
        maxzoom: 15,
      },
      'openfreemap-buildings': {
        type: 'vector' as const,
        url: 'https://tiles.openfreemap.org/planet',
        attribution: 'Buildings © OpenStreetMap contributors via OpenFreeMap',
      },
    },
    layers: [
      {
        id: 'background',
        type: 'background' as const,
        paint: {
          'background-color': resolveMapCanvasBackgroundColor(isDarkTheme),
        },
      },
      {
        id: 'esri-satellite-layer',
        type: 'raster' as const,
        source: 'esri-satellite',
        minzoom: 0,
        maxzoom: 22,
      },
      ...(mapMode === 'HYBRID'
        ? [
            {
              id: 'carto-labels-layer',
              type: 'raster' as const,
              source: 'carto-labels',
              minzoom: 0,
              maxzoom: 22,
            },
          ]
        : []),
      ...(showBuildings
        ? [
            {
              id: 'openfreemap-buildings-3d',
              type: 'fill-extrusion' as const,
              source: 'openfreemap-buildings',
              'source-layer': 'building',
              minzoom: 13,
              paint: {
                'fill-extrusion-color': '#1e293b',
                'fill-extrusion-height': ['get', 'render_height'] as ['get', string],
                'fill-extrusion-base': ['get', 'render_min_height'] as ['get', string],
                'fill-extrusion-opacity': 0.65,
              },
            },
          ]
        : []),
    ],
  };
}

/**
 * Generates a validated WGS84 EPSG:4326 square footprint polygon centered at
 * `center` when a resolved parcel provides a centroid and site extent but no
 * polygon boundary. Strictly rejects Null Island [0, 0] and invalid coords.
 */
export function buildFallbackFootprintPolygon(
  center: [number, number],
  areaSqm: number,
): GeoJSON.Polygon {
  const validCenter = extractValidLngLat(center);
  if (!validCenter) {
    throw new Error('Invalid WGS84 coordinates for fallback parcel footprint.');
  }
  const [lng, lat] = validCenter;
  const clampedArea =
    typeof areaSqm === 'number' && Number.isFinite(areaSqm) && areaSqm > 0
      ? Math.max(100, Math.min(areaSqm, 100000))
      : DEFAULT_EXTENT_M2;
  const halfSideMeters = Math.sqrt(clampedArea) / 2;
  const deltaLat = halfSideMeters / 111320;
  const cosLat = Math.max(0.1, Math.cos((lat * Math.PI) / 180));
  const deltaLng = halfSideMeters / (111320 * cosLat);

  const polygon: GeoJSON.Polygon = {
    type: 'Polygon',
    coordinates: [
      [
        [lng - deltaLng, lat - deltaLat],
        [lng + deltaLng, lat - deltaLat],
        [lng + deltaLng, lat + deltaLat],
        [lng - deltaLng, lat + deltaLat],
        [lng - deltaLng, lat - deltaLat],
      ],
    ],
  };
  return assertValidGeometry(polygon) as GeoJSON.Polygon;
}

function tryExtractValidPolygonGeometry(
  rawGeometry: unknown,
): GeoJSON.Polygon | GeoJSON.MultiPolygon | null {
  if (!rawGeometry || typeof rawGeometry !== 'object') return null;
  try {
    return assertValidGeometry(rawGeometry);
  } catch {
    return null;
  }
}

function extractCenterFromParcelRecord(
  parcel: ParcelRecord,
  targetCoordinates?: [number, number],
): [number, number] | null {
  const fromTarget = extractValidLngLat(targetCoordinates);
  if (fromTarget) return fromTarget;

  const fromCenter = extractValidLngLat(parcel.center);
  if (fromCenter) return fromCenter;

  const rawGeom =
    parcel.geometry ??
    (parcel as { parcelFeature?: { geometry?: unknown } }).parcelFeature?.geometry;
  const validGeom = tryExtractValidPolygonGeometry(rawGeom);
  if (validGeom) {
    try {
      const c = centroid({ type: 'Feature', properties: {}, geometry: validGeom });
      const coords = extractValidLngLat(c?.geometry?.coordinates);
      if (coords) return coords;
    } catch {
      // Fall through
    }
  }
  return null;
}

function parcelRecordTo3DState(
  parcel: ParcelRecord,
  options?: { isVerifiedDemoFixture?: boolean; targetCoordinates?: [number, number] },
): Map3DParcelState | null {
  const center = extractCenterFromParcelRecord(parcel, options?.targetCoordinates);
  if (!center) return null;

  const props = (parcel.properties ?? {}) as Record<string, unknown>;
  const rawArea = Number(
    parcel.areaSqm ??
      props['SHAPE.STArea()'] ??
      props.SHAPE_Area ??
      props.Shape__Area ??
      props.extentM2 ??
      DEFAULT_EXTENT_M2,
  );
  const extentM2 = Number.isFinite(rawArea) && rawArea > 0 ? Math.round(rawArea) : DEFAULT_EXTENT_M2;

  const rawGeom =
    parcel.geometry ??
    (parcel as { parcelFeature?: { geometry?: unknown } }).parcelFeature?.geometry;
  const validGeometry = tryExtractValidPolygonGeometry(rawGeom);
  const geometry = validGeometry ?? buildFallbackFootprintPolygon(center, extentM2);

  const erfNumber =
    normalizeErfLookupNumber(parcel.erfNumber || props.ERF_NO || props.PRTY_NMBR || parcel.id) ||
    String(parcel.id || 'Unknown');
  const suburb = String(
    parcel.suburb || parcel.allotmentArea || props.SUBURB || props.OFC_SBRB_NAME || 'Cape Town',
  ).trim();
  const address = String(parcel.address || `Erf ${erfNumber}, ${suburb}`).trim();
  const zoningCode = String(parcel.zoning || props.ZONING || 'SR1').trim() || 'SR1';
  const isDemoFixture =
    options?.isVerifiedDemoFixture === true ||
    parcel.provenance?.verificationStatus === 'demo-fixture';
  const sourceLabel =
    parcel.provenance?.sourceName ||
    (isDemoFixture
      ? 'CapeWise Demo Fixture Cadastre (Non-Authoritative)'
      : 'City of Cape Town Open Data Portal (Live Cadastre)');

  return {
    parcelId: String(parcel.id || `erf-${erfNumber}`),
    erfNumber,
    suburb,
    address,
    zoningCode,
    extentM2,
    center,
    geometry,
    isApproximateFootprint: !validGeometry,
    isDemoFixture,
    sourceLabel,
  };
}

function resolvedStatutoryParcelTo3DState(
  resolved: ResolvedStatutoryParcel,
): Map3DParcelState | null {
  const center = extractValidLngLat(resolved.coordinates) ?? extractValidLngLat(resolved.center);
  if (!center) return null;

  const extentM2 =
    typeof resolved.extentM2 === 'number' && Number.isFinite(resolved.extentM2) && resolved.extentM2 > 0
      ? Math.round(resolved.extentM2)
      : DEFAULT_EXTENT_M2;
  const validGeometry = tryExtractValidPolygonGeometry(resolved.geometry);
  const geometry = validGeometry ?? buildFallbackFootprintPolygon(center, extentM2);

  return {
    parcelId: resolved.parcelId,
    erfNumber: resolved.erfNumber,
    suburb: resolved.suburb,
    address: resolved.address,
    zoningCode: resolved.zoningCode || 'SR1',
    extentM2,
    center,
    geometry,
    isApproximateFootprint: !validGeometry,
    isDemoFixture: resolved.isDemoFixture,
    sourceLabel: resolved.sourceLabel,
  };
}

/**
 * Pure parser combining `resolveMapHandoff(location.state)` and URL `?erf=`
 * query parameters for `/app/map3d`. Enforces EPSG:4326 validation and never
 * silently falls back to synthetic demo fixtures.
 */
export function resolveInitial3DParcelFromHandoff(
  locationState: unknown,
  searchParams: URLSearchParams,
): Map3DHandoffResolution {
  const handoff = resolveMapHandoff(locationState);

  if (handoff.intent?.mode === 'focus_parcel') {
    const parcelState = parcelRecordTo3DState(handoff.intent.parcel, {
      isVerifiedDemoFixture: handoff.intent.isVerifiedDemoFixture,
      targetCoordinates: handoff.intent.targetCoordinates,
    });
    if (parcelState) {
      return {
        kind: 'focus_parcel',
        parcel: parcelState,
        ...(handoff.intent.targetZoom !== undefined ? { targetZoom: handoff.intent.targetZoom } : {}),
      };
    }
    const fallbackErf = normalizeErfLookupNumber(
      handoff.intent.parcel.erfNumber || handoff.intent.parcel.id,
    );
    if (fallbackErf) {
      return { kind: 'lookup_erf', erfNumber: fallbackErf };
    }
  }

  if (handoff.intent?.mode === 'lookup_erf') {
    return {
      kind: 'lookup_erf',
      erfNumber: handoff.intent.erfNumber,
      ...(handoff.intent.fallbackCenter ? { fallbackCenter: handoff.intent.fallbackCenter } : {}),
      ...(handoff.intent.fallbackZoom !== undefined ? { fallbackZoom: handoff.intent.fallbackZoom } : {}),
    };
  }

  if (handoff.intent?.mode === 'camera') {
    return {
      kind: 'camera',
      center: handoff.intent.center,
      ...(handoff.intent.zoom !== undefined ? { zoom: handoff.intent.zoom } : {}),
    };
  }

  const queryErf = normalizeErfLookupNumber(searchParams.get('erf'));
  if (queryErf) {
    return { kind: 'lookup_erf', erfNumber: queryErf };
  }

  return { kind: 'none' };
}

export const Map3DPage: React.FC<Map3DPageProps> = ({
  resolveParcelFn = resolveParcelByErf,
}) => {
  useRouteMeta({ title: '3D Map Explorer — CapeWise GIS' });
  const { activeProject } = useWorkspace();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const [webglAvailable] = useState(() => isWebGL2Available());
  const { isMapFullscreen, setIsMapFullscreen, resolvedTheme } = useTheme();
  const isDarkTheme = resolvedTheme === 'dark';
  const { isMotionReduced } = useMotionPreference();
  const { isSuperAdmin, browseMode, setBrowseMode } = useProfile();

  const mapRef = useRef<MapRef | null>(null);
  const isMapLoadedRef = useRef(false);
  const pendingCameraRef = useRef<{
    center: [number, number];
    zoom: number;
    tilt: number;
    heading: number;
  } | null>(null);
  const hotspotListRef = useRef<HTMLDivElement | null>(null);
  const massingSimulatorRef = useRef<HTMLDivElement | null>(null);
  const lastResolvedErfRef = useRef<string | null>(null);

  // Local camera telemetry state synced from MapLibre onMove and imperative controls
  const [camera, setCamera] = useState({
    center: { lat: -33.9249, lng: 18.4241 }, // Cape Town City Bowl
    zoom: BASE_ZOOM,
    tilt: 55,
    heading: 0,
    range: BASE_RANGE_METERS,
  });

  const [activeViewpoint, setActiveViewpoint] = useState<string | null>(null);
  const [mapMode, setMapMode] = useState<'HYBRID' | 'SATELLITE'>('HYBRID');
  const [showTerrain, setShowTerrain] = useState(true);
  const [showBuildings, setShowBuildings] = useState(true);
  const [showZoningEnvelope, setShowZoningEnvelope] = useState(true);
  const [applySetbacks, setApplySetbacks] = useState(false);
  const [showMassingSimulator, setShowMassingSimulator] = useState(false);
  const [isMobileSheetOpen, setIsMobileSheetOpen] = useState(false);
  const [hasMoreHotspotsBelow, setHasMoreHotspotsBelow] = useState(false);

  const [erfInput, setErfInput] = useState(() => normalizeErfLookupNumber(searchParams.get('erf')));
  const [activeParcel, setActiveParcel] = useState<Map3DParcelState | null>(null);
  const [isSearchingErf, setIsSearchingErf] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  const flyCameraToCoordinates = useCallback(
    (center: [number, number], zoom: number, tilt = 55, heading = -15) => {
      const validCenter = extractValidLngLat(center);
      if (!validCenter) return;
      const [lng, lat] = validCenter;
      const normalizedHeading = ((heading % 360) + 360) % 360;
      if (isMapLoadedRef.current && mapRef.current) {
        pendingCameraRef.current = null;
        mapRef.current.flyTo({
          center: [lng, lat],
          zoom,
          pitch: tilt,
          bearing: heading,
          duration: getTransitionDuration(FLY_TO_DURATION_MS, isMotionReduced),
        });
      } else {
        pendingCameraRef.current = { center: [lng, lat], zoom, tilt, heading };
      }
      setCamera({
        center: { lat, lng },
        zoom,
        tilt,
        heading: normalizedHeading,
        range: zoomToRangeMeters(zoom),
      });
    },
    [isMotionReduced],
  );

  const handleMapLoad = useCallback(() => {
    isMapLoadedRef.current = true;
    const pending = pendingCameraRef.current;
    if (pending && mapRef.current) {
      pendingCameraRef.current = null;
      mapRef.current.flyTo({
        center: pending.center,
        zoom: pending.zoom,
        pitch: pending.tilt,
        bearing: pending.heading,
        duration: getTransitionDuration(FLY_TO_DURATION_MS, isMotionReduced),
      });
    }
  }, [isMotionReduced]);

  useEffect(() => {
    if (!showMassingSimulator) return;
    massingSimulatorRef.current?.scrollIntoView?.({
      behavior: isMotionReduced ? 'auto' : 'smooth',
      block: 'start',
    });
  }, [showMassingSimulator, isMotionReduced]);

  const updateHotspotOverflow = useCallback(() => {
    const el = hotspotListRef.current;
    if (!el) {
      setHasMoreHotspotsBelow(false);
      return;
    }
    const isOverflowing = el.scrollHeight > el.clientHeight + 2;
    const isAtBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 2;
    setHasMoreHotspotsBelow(isOverflowing && !isAtBottom);
  }, []);

  useEffect(() => {
    const el = hotspotListRef.current;
    if (!el) return;
    updateHotspotOverflow();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(updateHotspotOverflow);
    observer.observe(el);
    return () => observer.disconnect();
  }, [updateHotspotOverflow, isSuperAdmin, browseMode]);

  // Process incoming location.state handoff or ?erf= URL query parameter
  const searchErfParam = searchParams.get('erf') ?? '';
  useEffect(() => {
    let cancelled = false;
    const currentParams = new URLSearchParams(searchErfParam ? { erf: searchErfParam } : {});
    const resolution = resolveInitial3DParcelFromHandoff(location.state, currentParams);

    if (resolution.kind === 'focus_parcel') {
      lastResolvedErfRef.current = resolution.parcel.erfNumber;
      setErfInput(resolution.parcel.erfNumber);
      setActiveParcel(resolution.parcel);
      setActiveViewpoint(null);
      setSearchError(null);
      flyCameraToCoordinates(
        resolution.parcel.center,
        resolution.targetZoom ?? PARCEL_FOCUS_ZOOM,
      );
      return () => {
        cancelled = true;
      };
    }

    if (resolution.kind === 'camera') {
      flyCameraToCoordinates(resolution.center, resolution.zoom ?? PARCEL_FOCUS_ZOOM);
      return () => {
        cancelled = true;
      };
    }

    if (resolution.kind === 'lookup_erf') {
      if (lastResolvedErfRef.current === resolution.erfNumber) {
        return () => {
          cancelled = true;
        };
      }
      setErfInput(resolution.erfNumber);
      setIsSearchingErf(true);
      setSearchError(null);

      void (async () => {
        try {
          const resolved = await resolveParcelFn(resolution.erfNumber);
          if (cancelled) return;
          if (!resolved) {
            setSearchError(
              `No Cape Town parcel matched Erf ${resolution.erfNumber}. Verify the Erf number and try again.`,
            );
            if (resolution.fallbackCenter) {
              flyCameraToCoordinates(
                resolution.fallbackCenter,
                resolution.fallbackZoom ?? PARCEL_FOCUS_ZOOM,
              );
            }
            return;
          }
          const parcelState = resolvedStatutoryParcelTo3DState(resolved);
          if (!parcelState) {
            setSearchError(
              `Parcel Erf ${resolution.erfNumber} returned invalid coordinates and could not be focused.`,
            );
            return;
          }
          lastResolvedErfRef.current = parcelState.erfNumber;
          setActiveParcel(parcelState);
          setActiveViewpoint(null);
          setSearchError(null);
          flyCameraToCoordinates(parcelState.center, PARCEL_FOCUS_ZOOM);
        } catch (err: unknown) {
          if (cancelled) return;
          const message =
            err instanceof Error && err.message
              ? err.message
              : 'Unable to look up that Erf right now. Please try again.';
          setSearchError(message);
        } finally {
          if (!cancelled) {
            setIsSearchingErf(false);
          }
        }
      })();
    }

    return () => {
      cancelled = true;
    };
  }, [location.state, searchErfParam, resolveParcelFn, flyCameraToCoordinates]);

  const mapStyle = useMemo(
    () => buildMap3DStyle({ mapMode, showBuildings, isDarkTheme }),
    [mapMode, showBuildings, isDarkTheme],
  );

  const terrainSpecification = useMemo(
    () => (showTerrain ? { source: 'aws-terrarium', exaggeration: 1.5 } : undefined),
    [showTerrain],
  );

  const parcelBoundaryGeoJson = useMemo(() => {
    if (!activeParcel) return null;
    return {
      type: 'FeatureCollection' as const,
      features: [
        {
          type: 'Feature' as const,
          geometry: activeParcel.geometry,
          properties: {
            id: activeParcel.parcelId,
            erfNumber: activeParcel.erfNumber,
          },
        },
      ],
    };
  }, [activeParcel]);

  const zoningEnvelopeFeature = useMemo<ZoningEnvelopeFeature | null>(() => {
    if (!activeParcel) return null;
    try {
      return createZoningEnvelopeFeature({
        id: activeParcel.parcelId,
        erfNumber: activeParcel.erfNumber,
        areaSqm: activeParcel.extentM2,
        zoning: activeParcel.zoningCode,
        geometry: activeParcel.geometry,
        applySetbacks,
      });
    } catch {
      return null;
    }
  }, [activeParcel, applySetbacks]);

  const zoningEnvelopeGeoJson = useMemo(() => {
    if (!showZoningEnvelope || !zoningEnvelopeFeature) return null;
    return {
      type: 'FeatureCollection' as const,
      features: [zoningEnvelopeFeature],
    };
  }, [showZoningEnvelope, zoningEnvelopeFeature]);

  const handleErfSearchSubmit = useCallback(
    async (event: React.SyntheticEvent<HTMLFormElement>) => {
      event.preventDefault();
      const cleaned = normalizeErfLookupNumber(erfInput);
      if (!cleaned) {
        setSearchError('Enter a Cape Town Erf number to locate its 3D envelope.');
        return;
      }

      setIsSearchingErf(true);
      setSearchError(null);
      try {
        const resolved = await resolveParcelFn(cleaned);
        if (!resolved) {
          setSearchError(
            `No Cape Town parcel matched Erf ${cleaned}. Verify the Erf number and try again.`,
          );
          return;
        }
        const parcelState = resolvedStatutoryParcelTo3DState(resolved);
        if (!parcelState) {
          setSearchError(
            `Parcel Erf ${cleaned} returned invalid coordinates and could not be focused.`,
          );
          return;
        }
        lastResolvedErfRef.current = parcelState.erfNumber;
        setActiveParcel(parcelState);
        setActiveViewpoint(null);
        setSearchError(null);
        setSearchParams({ erf: parcelState.erfNumber }, { replace: true });
        flyCameraToCoordinates(parcelState.center, PARCEL_FOCUS_ZOOM);
      } catch (err: unknown) {
        const message =
          err instanceof Error && err.message
            ? err.message
            : 'Unable to look up that Erf right now. Please try again.';
        setSearchError(message);
      } finally {
        setIsSearchingErf(false);
      }
    },
    [erfInput, resolveParcelFn, setSearchParams, flyCameraToCoordinates],
  );

  const handleClearActiveParcel = useCallback(() => {
    lastResolvedErfRef.current = null;
    setActiveParcel(null);
    setShowMassingSimulator(false);
    setApplySetbacks(false);
    setSearchError(null);
    if (searchParams.has('erf')) {
      const next = new URLSearchParams(searchParams);
      next.delete('erf');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const openWorkspaceMenu = () => {
    window.dispatchEvent(new CustomEvent('capewise:open-workspace-menu'));
  };

  if (isSuperAdmin && browseMode !== 'general') {
    return (
      <HeadingSection level={1}>
        <div id="superadmin-map3d-restriction" className="absolute inset-0 flex items-center justify-center bg-surface-50 dark:bg-surface-100 p-6 overflow-y-auto w-full h-full">
          <div className="max-w-xl w-full bg-surface-50 dark:bg-surface-100 border border-surface-200 dark:border-surface-300 rounded-2xl p-8 shadow-2xl space-y-6 text-center">
            <div className="mx-auto w-16 h-16 bg-state-warning/10 border border-state-warning/20 rounded-full flex items-center justify-center">
              <ShieldAlert className="w-8 h-8 text-state-warning animate-pulse" />
            </div>
            
            <div className="space-y-2">
              <SectionHeading className="text-xl font-bold tracking-tight text-surface-900 font-display">
                SuperAdmin 3D Map Barrier Mode
              </SectionHeading>
              <p className="text-xs text-surface-500 uppercase tracking-widest font-mono font-bold">
                System Invariant Enforced
              </p>
            </div>
          
          <p className="text-sm text-surface-600 leading-relaxed">
            The Interactive GIS Photorealistic 3D Map Canvas is restricted for global platform administrators to safeguard spatial buffer calculations, protect multi-tenant organizational isolation, and enforce EPSG geographic boundaries.
          </p>

          <div className="text-xs text-surface-500 bg-surface-50 dark:bg-surface-100 p-3.5 rounded-lg border border-surface-200 dark:border-surface-300 text-left font-mono leading-relaxed space-y-2">
            <div>
              <span className="font-bold text-surface-900 block mb-1">💡 Administrative Guidelines:</span>
              To access client-side map visualizers, 3D explorations, or Cape Town statutory tariff matrices, switch to general browse mode or trigger an impersonation session.
            </div>
            <div className="pt-2 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => setBrowseMode('general')}
                className="inline-flex min-h-[44px] items-center justify-center px-4 py-2 bg-primary-600 hover:bg-primary-700 text-surface-50 dark:text-surface-900 text-xs font-bold rounded-xl transition-colors shadow-md cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
              >
                Switch to General Browse Mode
              </button>
              <Link
                to="/app/map"
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 px-4 py-2 bg-surface-100 hover:bg-surface-200 text-surface-900 border border-surface-200 dark:border-surface-300 text-xs font-semibold rounded-xl transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                Return to 2D Map
              </Link>
              <button
                type="button"
                onClick={openWorkspaceMenu}
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 px-4 py-2 bg-surface-100 hover:bg-surface-200 text-surface-900 border border-surface-200 dark:border-surface-300 text-xs font-semibold rounded-xl transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
              >
                <Menu className="h-4 w-4" aria-hidden="true" />
                Workspace Menu
              </button>
            </div>
            </div>
          </div>
        </div>
      </HeadingSection>
    );
  }

  const handleSelectViewpoint = (vp: Viewpoint) => {
    mapRef.current?.flyTo({
      center: [vp.lng, vp.lat],
      zoom: vp.zoom,
      pitch: vp.tilt,
      bearing: vp.heading,
      duration: getTransitionDuration(FLY_TO_DURATION_MS, isMotionReduced),
    });
    setCamera({
      center: { lat: vp.lat, lng: vp.lng },
      zoom: vp.zoom,
      tilt: vp.tilt,
      heading: vp.heading,
      range: vp.range,
    });
    setActiveViewpoint(vp.name);
    setIsMobileSheetOpen(false);
  };

  const handleZoom = (delta: number) => {
    const currentZoom = mapRef.current?.getZoom?.() ?? camera.zoom;
    const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, currentZoom + delta));
    mapRef.current?.easeTo({
      zoom: nextZoom,
      duration: getTransitionDuration(EASE_TO_DURATION_MS, isMotionReduced),
    });
    setCamera(prev => ({
      ...prev,
      zoom: nextZoom,
      range: zoomToRangeMeters(nextZoom),
    }));
  };

  const handleRotate = (angle: number) => {
    const currentBearing = mapRef.current?.getBearing?.() ?? camera.heading;
    const nextBearing = currentBearing + angle;
    mapRef.current?.easeTo({
      bearing: nextBearing,
      duration: getTransitionDuration(EASE_TO_DURATION_MS, isMotionReduced),
    });
    setCamera(prev => ({
      ...prev,
      heading: ((nextBearing % 360) + 360) % 360,
    }));
  };

  return (
    <div className="map3d-viewport flex h-full w-full relative bg-surface-50 dark:bg-surface-100 text-surface-900 font-sans">
      <h1 className="sr-only">Cape Town 3D Explorer & Photorealistic Elevation</h1>
      <div className="flex-1 relative">
        {!webglAvailable ? (
          <HeadingSection>
            <div className="absolute inset-0 flex items-center justify-center bg-surface-50 dark:bg-surface-100 p-6 z-0">
               <div className="text-center max-w-md bg-surface-50 dark:bg-surface-100 border border-surface-200 dark:border-surface-300 p-8 rounded-2xl shadow-2xl">
                  <div className="h-12 w-12 bg-state-warning/10 border border-state-warning/20 text-state-warning rounded-full flex items-center justify-center mx-auto mb-4">
                    <AlertTriangle className="h-5 w-5 animate-pulse" />
                  </div>
                  <SectionHeading className="text-sm font-bold text-surface-900 mb-2">WebGL2 Not Supported</SectionHeading>
                  <p className="text-[11px] text-surface-500 mb-6 leading-relaxed">
                    Photorealistic 3D rendering of Cape Town and the Western Cape requires WebGL2. 
                    Your current browser or sandbox platform does not support WebGL2 graphics acceleration.
                  </p>
                  <HeadingSection>
                    <div className="bg-surface-50 dark:bg-surface-100 p-4 border border-surface-200 dark:border-surface-300 rounded-xl text-left space-y-2">
                      <SectionHeading className="text-[10px] uppercase font-bold tracking-wider text-surface-600">Recommended Steps</SectionHeading>
                      <ul className="text-[11px] text-surface-600 space-y-1.5 pl-4 list-disc">
                        <li>Use major modern desktop browsers (Chrome, Safari, Firefox, Edge)</li>
                        <li>Ensure hardware acceleration is enabled in browser settings</li>
                        <li>Open this application outside sandboxed environments or iframe viewports</li>
                      </ul>
                    </div>
                  </HeadingSection>
                <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                  <Link
                    to="/app/map"
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 px-4 py-2 rounded-xl bg-primary-600 hover:bg-primary-700 text-surface-50 dark:text-surface-900 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
                  >
                    <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                    Return to 2D Map
                  </Link>
                  <button
                    type="button"
                    onClick={openWorkspaceMenu}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 px-4 py-2 rounded-xl bg-surface-100 hover:bg-surface-200 text-surface-900 border border-surface-200 dark:border-surface-300 text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
                  >
                    <Menu className="h-4 w-4" aria-hidden="true" />
                    Workspace Menu
                  </button>
                </div>
              </div>
            </div>
          </HeadingSection>
        ) : (
          <Map
            ref={mapRef}
            attributionControl={false}
            initialViewState={{
              latitude: camera.center.lat,
              longitude: camera.center.lng,
              zoom: camera.zoom,
              pitch: camera.tilt,
              bearing: camera.heading,
            }}
            style={{ width: '100%', height: '100%' }}
            mapStyle={mapStyle}
            terrain={terrainSpecification}
            maxPitch={85}
            onLoad={handleMapLoad}
            onMove={(e) => {
              setCamera(prev => ({
                ...prev,
                center: { lat: e.viewState.latitude, lng: e.viewState.longitude },
                zoom: e.viewState.zoom,
                tilt: e.viewState.pitch,
                heading: ((e.viewState.bearing % 360) + 360) % 360,
                range: zoomToRangeMeters(e.viewState.zoom),
              }));
            }}
          >
            {parcelBoundaryGeoJson && (
              <Source id="map3d-parcel-boundary-src" type="geojson" data={parcelBoundaryGeoJson}>
                <Layer
                  id="map3d-parcel-boundary-line"
                  type="line"
                  paint={{
                    'line-color': '#f59e0b',
                    'line-width': 2.5,
                    'line-opacity': 0.95,
                  }}
                />
              </Source>
            )}

            {zoningEnvelopeGeoJson && (
              <Source id="map3d-zoning-envelope-src" type="geojson" data={zoningEnvelopeGeoJson}>
                <Layer
                  id="map3d-zoning-envelope-extrusion"
                  type="fill-extrusion"
                  paint={{
                    'fill-extrusion-color': ['get', 'color'],
                    'fill-extrusion-height': ['get', 'height'],
                    'fill-extrusion-base': ['get', 'baseHeight'],
                    'fill-extrusion-opacity': 0.45,
                  }}
                />
                <Layer
                  id="map3d-zoning-envelope-outline"
                  type="line"
                  paint={{
                    'line-color': '#0284c7',
                    'line-width': 2.5,
                    'line-opacity': 0.9,
                  }}
                />
              </Source>
            )}

            <AttributionControl position="bottom-right" compact />
          </Map>
        )}

        <ViewportHudShell ariaLabel="3D Explorer HUD controls">
          {/* Collapsible mobile bottom-sheet (<640px, collapsed by default) / top-left desktop slot */}
          <ViewportHudBottomSheet
            title="Cape Town 3D Explorer"
            summary={
              activeParcel
                ? `ERF ${activeParcel.erfNumber} · ${activeParcel.zoningCode}`
                : `${mapMode === 'HYBRID' ? 'Hybrid' : 'Satellite'} · ${CAPE_TOWN_VIEWPOINTS.length} Hotspots`
            }
            icon={<Globe className="h-4 w-4 text-primary-500" />}
            desktopZone="top-left"
            defaultMobileOpen={false}
            mobileOpen={isMobileSheetOpen}
            onMobileOpenChange={setIsMobileSheetOpen}
            contentClassName="sm:max-h-[calc(100dvh-7rem)] sm:overflow-y-auto sm:pr-1"
          >
            {/* Persistent Compact Exit Navigation Bar */}
            <nav
              aria-label="3D Explorer Exit Navigation"
              className="bg-surface-50/95 dark:bg-surface-100/95 text-surface-900 backdrop-blur-md shadow-xl rounded-2xl p-1.5 border border-surface-200 dark:border-surface-300 flex items-center gap-1.5"
            >
              <button
                type="button"
                onClick={openWorkspaceMenu}
                aria-label="Open Workspace Menu"
                title="Open Workspace Menu"
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 px-3 rounded-xl text-xs font-semibold text-surface-800 hover:text-surface-900 hover:bg-surface-100 dark:hover:bg-surface-200 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
              >
                <Menu className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Workspace</span>
              </button>
              <Link
                to="/app/map"
                aria-label="Return to 2D Map"
                title="Return to 2D Map"
                className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 px-3 rounded-xl bg-primary-600 hover:bg-primary-700 text-surface-50 dark:text-surface-900 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
              >
                <ArrowLeft className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>2D Map</span>
              </Link>
              <Link
                to="/app/dashboard"
                aria-label="Go to Command Center"
                title="Go to Command Center"
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center p-2 rounded-xl text-surface-700 hover:text-surface-900 hover:bg-surface-100 dark:hover:bg-surface-200 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
              >
                <LayoutDashboard className="h-4 w-4 shrink-0" aria-hidden="true" />
              </Link>
            </nav>

            {/* Main Context, Erf Search & 3D Layer Controls Card */}
            <HeadingSection>
              <div className="bg-surface-50/95 dark:bg-surface-100/95 text-surface-900 backdrop-blur-md shadow-2xl rounded-2xl p-4 border border-surface-200 dark:border-surface-300 space-y-3">
                <div>
                  <div className="flex items-center gap-2 mb-1.5">
                    <Globe className="h-5 w-5 text-primary-500" aria-hidden="true" />
                    <SectionHeading className="font-bold text-md tracking-tight">Cape Town 3D Explorer</SectionHeading>
                  </div>
                  <p className="text-xs text-surface-500 leading-relaxed">
                    3D terrain, building extrusions, and DMS 2015 zoning envelopes across Cape Town.
                  </p>
                </div>

                {/* Erf Search Form */}
                <form
                  onSubmit={(e) => {
                    void handleErfSearchSubmit(e);
                  }}
                  className="space-y-1.5 border-t border-surface-200 dark:border-surface-300 pt-3"
                  aria-label="Search Cape Town Erf in 3D"
                >
                  <label
                    htmlFor="map3d-erf-search"
                    className="block text-[11px] font-semibold text-surface-700"
                  >
                    Inspect Parcel by Erf Number
                  </label>
                  <div className="flex items-center gap-1.5">
                    <div className="relative flex-1 min-w-0">
                      <Search
                        className="h-3.5 w-3.5 text-surface-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                        aria-hidden="true"
                      />
                      <input
                        id="map3d-erf-search"
                        type="search"
                        value={erfInput}
                        onChange={(e) => {
                          setErfInput(e.target.value);
                          if (searchError) setSearchError(null);
                        }}
                        placeholder="e.g. 1029 or 1423"
                        className="w-full min-h-[44px] sm:min-h-[38px] pl-8 pr-3 py-1.5 rounded-xl bg-surface-100 dark:bg-surface-200 border border-border-control text-xs text-surface-900 placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={isSearchingErf}
                      className="min-h-[44px] sm:min-h-[38px] px-3 rounded-xl bg-primary-600 hover:bg-primary-700 disabled:opacity-60 text-surface-50 dark:text-surface-900 text-xs font-semibold transition-colors cursor-pointer shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
                    >
                      {isSearchingErf ? 'Finding...' : 'Locate'}
                    </button>
                  </div>
                  {searchError && (
                    <div
                      role="alert"
                      className="flex items-start gap-1.5 rounded-lg bg-state-error-bg border border-state-error-border text-state-error px-2.5 py-2 text-[11px] leading-snug"
                    >
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                      <span>{searchError}</span>
                    </div>
                  )}
                </form>

                {/* Basemap Mode Selector */}
                <div className="flex items-center justify-between gap-2 border-t border-surface-200 dark:border-surface-300 pt-3">
                  <span className="text-xs font-semibold text-surface-600">Basemap Mode</span>
                  <div className="flex bg-surface-50 dark:bg-surface-100 rounded-lg p-0.5 border border-surface-200 dark:border-surface-300 gap-1">
                    {(['HYBRID', 'SATELLITE'] as const).map(mode => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => setMapMode(mode)}
                        aria-pressed={mapMode === mode}
                        className={`min-h-[44px] sm:min-h-[36px] text-[10px] uppercase font-bold px-3 py-1.5 rounded-md transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                          mapMode === mode
                            ? 'bg-primary-600 text-surface-50 dark:bg-primary-600 dark:text-surface-900'
                            : 'text-surface-600 hover:text-surface-900 hover:bg-surface-200'
                        }`}
                      >
                        {mode === 'HYBRID' ? 'Hybrid' : 'Satellite'}
                      </button>
                    ))}
                  </div>
                </div>

                {/* 3D Layer Toggles */}
                <div className="space-y-1.5 border-t border-surface-200 dark:border-surface-300 pt-3">
                  <span className="text-[11px] font-semibold text-surface-600 block">3D Layers</span>
                  <div className="grid grid-cols-3 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setShowTerrain(prev => !prev)}
                      aria-pressed={showTerrain}
                      aria-label="Toggle 3D Terrain"
                      title="3D Terrain"
                      className={`min-h-[44px] sm:min-h-[36px] px-1.5 py-1.5 rounded-lg border text-[11px] font-semibold flex items-center justify-center gap-1 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring ${
                        showTerrain
                          ? 'bg-primary-600/15 border-primary-500 text-primary-700 dark:text-primary-300'
                          : 'bg-surface-50 dark:bg-surface-100 border-surface-200 dark:border-surface-300 text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-200'
                      }`}
                    >
                      <Mountain className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>Terrain</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowBuildings(prev => !prev)}
                      aria-pressed={showBuildings}
                      aria-label="Toggle 3D Buildings"
                      title="3D Buildings"
                      className={`min-h-[44px] sm:min-h-[36px] px-1.5 py-1.5 rounded-lg border text-[11px] font-semibold flex items-center justify-center gap-1 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring ${
                        showBuildings
                          ? 'bg-primary-600/15 border-primary-500 text-primary-700 dark:text-primary-300'
                          : 'bg-surface-50 dark:bg-surface-100 border-surface-200 dark:border-surface-300 text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-200'
                      }`}
                    >
                      <Building2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>Buildings</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowZoningEnvelope(prev => !prev)}
                      aria-pressed={showZoningEnvelope}
                      aria-label="Toggle Zoning Envelope"
                      title="Zoning Envelope"
                      className={`min-h-[44px] sm:min-h-[36px] px-1.5 py-1.5 rounded-lg border text-[11px] font-semibold flex items-center justify-center gap-1 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring ${
                        showZoningEnvelope
                          ? 'bg-primary-600/15 border-primary-500 text-primary-700 dark:text-primary-300'
                          : 'bg-surface-50 dark:bg-surface-100 border-surface-200 dark:border-surface-300 text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-200'
                      }`}
                    >
                      <Box className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>Envelope</span>
                    </button>
                  </div>
                </div>
              </div>
            </HeadingSection>

            {/* Active Parcel & DMS 2015 Zoning Envelope Card */}
            {activeParcel && (
              <div
                data-testid="map3d-active-parcel-card"
                className="bg-surface-50/95 dark:bg-surface-100/95 text-surface-900 backdrop-blur-md shadow-2xl rounded-2xl p-4 border border-surface-200 dark:border-surface-300 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-xs font-bold font-mono text-surface-900">
                        ERF {activeParcel.erfNumber}
                      </span>
                      <span
                        className={`text-[10px] font-bold uppercase px-1.5 py-0.5 rounded-md ${
                          activeParcel.isDemoFixture
                            ? 'bg-state-warning-bg text-state-warning border border-state-warning-border'
                            : 'bg-state-success-bg text-state-success border border-state-success-border'
                        }`}
                      >
                        {activeParcel.isDemoFixture ? 'DEMO FIXTURE' : 'LIVE CADASTRE'}
                      </span>
                    </div>
                    <p className="text-[11px] text-surface-600 truncate mt-0.5">
                      {activeParcel.address}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleClearActiveParcel}
                    aria-label="Clear active parcel"
                    className="min-h-[44px] min-w-[44px] sm:min-h-[32px] sm:min-w-[32px] rounded-lg flex items-center justify-center text-surface-500 hover:text-surface-900 hover:bg-surface-200 transition-colors cursor-pointer shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>

                {zoningEnvelopeFeature && (
                  <div className="grid grid-cols-2 gap-2 text-[11px] bg-surface-100/80 dark:bg-surface-200/60 p-2.5 rounded-xl border border-surface-200 dark:border-surface-300">
                    <div>
                      <span className="text-surface-500 block">DMS Zoning</span>
                      <span className="font-bold text-primary-600 dark:text-primary-400">
                        {zoningEnvelopeFeature.properties.zoningCode}
                      </span>
                    </div>
                    <div>
                      <span className="text-surface-500 block">Site Extent</span>
                      <span className="font-bold font-mono">
                        {activeParcel.extentM2.toLocaleString()} m²
                      </span>
                    </div>
                    <div>
                      <span className="text-surface-500 block">Max Height</span>
                      <span className="font-bold font-mono">
                        {zoningEnvelopeFeature.properties.maxPermissibleHeightMeters}m
                      </span>
                    </div>
                    <div>
                      <span className="text-surface-500 block">Permissible GFA</span>
                      <span className="font-bold font-mono">
                        {zoningEnvelopeFeature.properties.gfaM2.toLocaleString()} m²
                      </span>
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setApplySetbacks(prev => !prev)}
                    aria-pressed={applySetbacks}
                    disabled={!zoningEnvelopeFeature}
                    className={`min-h-[44px] sm:min-h-[36px] flex-1 px-2.5 py-1.5 rounded-xl border text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring ${
                      applySetbacks
                        ? 'bg-primary-600 text-surface-50 dark:text-surface-900 border-primary-600'
                        : 'bg-surface-50 dark:bg-surface-100 border-surface-200 dark:border-surface-300 text-surface-700 hover:bg-surface-100 dark:hover:bg-surface-200'
                    }`}
                  >
                    {applySetbacks ? 'Setbacks: Applied' : 'Apply Statutory Setbacks'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowMassingSimulator(prev => !prev)}
                    aria-expanded={showMassingSimulator}
                    className="min-h-[44px] sm:min-h-[36px] flex-1 px-2.5 py-1.5 rounded-xl border border-surface-200 dark:border-surface-300 bg-surface-50 dark:bg-surface-100 hover:bg-surface-100 dark:hover:bg-surface-200 text-surface-800 text-[11px] font-semibold inline-flex items-center justify-center gap-1 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>Massing Simulator</span>
                    {showMassingSimulator ? (
                      <ChevronUp className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    )}
                  </button>
                </div>

                {/* Mandatory Non-Statutory ESTIMATE Disclaimer whenever a zoning envelope renders */}
                {showZoningEnvelope && zoningEnvelopeFeature && (
                  <div
                    data-testid="map3d-statutory-disclaimer"
                    className="rounded-xl bg-state-warning-bg border border-state-warning-border p-2.5 space-y-1 text-[11px]"
                  >
                    <div className="flex items-center gap-1.5 font-bold text-state-warning">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>ESTIMATE · NON-STATUTORY</span>
                    </div>
                    <p className="text-surface-700 dark:text-surface-800 leading-snug">
                      {DMS_STATUTORY_DISCLAIMER}
                    </p>
                  </div>
                )}

                {showMassingSimulator && (
                  <div ref={massingSimulatorRef} className="pt-1">
                    <MassingSimulator
                      key={`${activeParcel.parcelId}-${activeParcel.zoningCode}`}
                      parcelAreaM2={activeParcel.extentM2}
                      zoningCode={activeParcel.zoningCode}
                      erfNumber={activeParcel.erfNumber}
                    />
                  </div>
                )}
              </div>
            )}

            {/* Quick Viewpoints List */}
            <div className="bg-surface-50/95 dark:bg-surface-100/95 text-surface-900 backdrop-blur-md shadow-2xl rounded-2xl p-4 border border-surface-200 dark:border-surface-300 flex flex-col gap-2">
              <div className="flex items-center gap-1.5 mb-1">
                <Compass className="h-4 w-4 text-state-success" aria-hidden="true" />
                <span className="text-xs font-bold text-surface-600">Geospatial Key Hotspots</span>
              </div>
              <div className="relative">
                <div
                  ref={hotspotListRef}
                  onScroll={updateHotspotOverflow}
                  className="space-y-1.5 sm:max-h-[14rem] sm:overflow-y-auto pr-1"
                >
                  {CAPE_TOWN_VIEWPOINTS.map((vp) => {
                    const isActive = activeViewpoint === vp.name;
                    return (
                      <button
                        key={vp.name}
                        type="button"
                        onClick={() => handleSelectViewpoint(vp)}
                        aria-pressed={isActive}
                        className={`w-full min-h-[44px] text-left p-2.5 rounded-xl border transition-colors flex flex-col justify-center gap-0.5 group cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                          isActive
                            ? 'bg-primary-600/10 border-primary-500 text-surface-900'
                            : 'bg-surface-50/50 dark:bg-surface-100/50 hover:bg-surface-100 dark:hover:bg-surface-200 border-surface-200 dark:border-surface-300'
                        }`}
                      >
                        <div className="flex justify-between items-center w-full">
                          <span className={`text-xs font-semibold transition-colors ${
                            isActive ? 'text-primary-600 dark:text-primary-400' : 'text-surface-900 group-hover:text-primary-600'
                          }`}>
                            {vp.name}
                          </span>
                          <Navigation className={`h-3 w-3 rotate-45 transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform ${
                            isActive ? 'text-primary-600 dark:text-primary-400' : 'text-surface-500'
                          }`} aria-hidden="true" />
                        </div>
                        <span className="text-[10px] text-surface-500 line-clamp-1">{vp.description}</span>
                      </button>
                    );
                  })}
                </div>
                {hasMoreHotspotsBelow && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none hidden sm:flex items-end justify-center absolute inset-x-0 bottom-0 h-8 rounded-b-xl bg-linear-to-t from-surface-50/95 dark:from-surface-100/95 to-transparent pb-0.5"
                  >
                    <ChevronDown className="h-3.5 w-3.5 text-surface-500" />
                  </div>
                )}
              </div>
            </div>
          </ViewportHudBottomSheet>

          {/* Single Right-Side Navigation & Status Stack */}
          <ViewportHudSlot zone="top-right" className="gap-3" dataOverlayId="map3d-controls">
            {/* Active Project/Context Banner */}
            {activeProject && (
              <HeadingSection>
                <div className="hidden sm:block bg-surface-50/95 dark:bg-surface-100/95 text-surface-900 backdrop-blur-md shadow-xl rounded-2xl p-3 border border-surface-200 dark:border-surface-300 max-w-xs text-right">
                  <div className="text-[10px] text-primary-600 dark:text-primary-400 font-bold uppercase tracking-wider">PROJECT INTEL</div>
                  <SectionHeading className="font-bold text-xs text-surface-900 truncate mt-0.5">{activeProject.title}</SectionHeading>
                </div>
              </HeadingSection>
            )}

            {/* Custom Navigation HUD controls */}
            <div className="bg-surface-50/95 dark:bg-surface-100/95 text-surface-900 backdrop-blur-md shadow-xl rounded-2xl p-1.5 border border-surface-200 dark:border-surface-300 flex flex-col gap-1">
              <button
                type="button"
                onClick={() => handleZoom(1)}
                title="Zoom In"
                aria-label="Zoom In"
                className="min-h-[44px] min-w-[44px] rounded-lg hover:bg-surface-200 flex items-center justify-center text-surface-700 hover:text-surface-900 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <ZoomIn className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => handleZoom(-1)}
                title="Zoom Out"
                aria-label="Zoom Out"
                className="min-h-[44px] min-w-[44px] rounded-lg hover:bg-surface-200 flex items-center justify-center text-surface-700 hover:text-surface-900 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <ZoomOut className="h-4 w-4" aria-hidden="true" />
              </button>
              <div className="h-px bg-surface-200 dark:bg-surface-300 my-0.5" aria-hidden="true" />
              <button
                type="button"
                onClick={() => handleRotate(-45)}
                title="Rotate Counter-Clockwise"
                aria-label="Rotate Counter-Clockwise"
                className="min-h-[44px] min-w-[44px] rounded-lg hover:bg-surface-200 flex items-center justify-center text-surface-700 hover:text-surface-900 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <Compass className="h-4 w-4 -rotate-45" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => handleRotate(45)}
                title="Rotate Clockwise"
                aria-label="Rotate Clockwise"
                className="min-h-[44px] min-w-[44px] rounded-lg hover:bg-surface-200 flex items-center justify-center text-surface-700 hover:text-surface-900 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <Compass className="h-4 w-4 rotate-45" aria-hidden="true" />
              </button>
              <div className="h-px bg-surface-200 dark:bg-surface-300 my-0.5" aria-hidden="true" />
              <button
                type="button"
                onClick={() => setIsMapFullscreen(!isMapFullscreen)}
                title={isMapFullscreen ? "Exit Fullscreen Immersive Viewport" : "Enter Fullscreen Immersive Viewport"}
                aria-label={isMapFullscreen ? "Exit Fullscreen Immersive Viewport" : "Enter Fullscreen Immersive Viewport"}
                className={`min-h-[44px] min-w-[44px] rounded-lg hover:bg-surface-200 flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                  isMapFullscreen ? 'text-state-warning bg-surface-200' : 'text-surface-700 hover:text-surface-900'
                }`}
              >
                {isMapFullscreen ? (
                  <Minimize2 className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Maximize2 className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            </div>

            {/* HUD Telemetry Stats - Gated for developers */}
            {(isSuperAdmin || (typeof window !== 'undefined' && Boolean((window as Window & { __capewise_dev_mode?: unknown }).__capewise_dev_mode))) && (
              <div className="bg-surface-900/90 text-[10px] font-mono p-2.5 rounded-xl border border-surface-800 text-surface-400 flex flex-col gap-1 w-44 backdrop-blur-sm shadow-md">
                <div className="flex justify-between">
                  <span>LAT:</span>
                  <span className="text-surface-200 font-bold">{camera.center.lat.toFixed(5)}</span>
                </div>
                <div className="flex justify-between">
                  <span>LNG:</span>
                  <span className="text-surface-200 font-bold">{camera.center.lng.toFixed(5)}</span>
                </div>
                <div className="flex justify-between">
                  <span>ZOOM:</span>
                  <span className="text-surface-200 font-bold">{camera.zoom.toFixed(1)}</span>
                </div>
                <div className="flex justify-between">
                  <span>HEADING:</span>
                  <span className="text-surface-200 font-bold">{Math.round(camera.heading)}°</span>
                </div>
                <div className="flex justify-between">
                  <span>TILT:</span>
                  <span className="text-surface-200 font-bold">{Math.round(camera.tilt)}°</span>
                </div>
                <div className="flex justify-between">
                  <span>RANGE:</span>
                  <span className="text-surface-200 font-bold">{Math.round(camera.range)}m</span>
                </div>
              </div>
            )}
          </ViewportHudSlot>
        </ViewportHudShell>

        <SpatialDiagnosticsOverlay className="hidden sm:block absolute bottom-[var(--hud-bottom-inset)] left-[var(--hud-side-inset)] z-20" />

      </div>
    </div>
  );
};

export default Map3DPage;
