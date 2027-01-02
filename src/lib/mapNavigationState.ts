/**
 * ============================================================
 * FILE: src/lib/mapNavigationState.ts
 * PURPOSE:
 *   Typed router-state handoff contract, builder functions, and pure resolver
 *   for cross-page navigation into /app/map. Replaces ad-hoc location.state
 *   payloads so non-enriched bookmarks, watchlist alerts, deals, search hits,
 *   and planning views never silently fall back to synthetic demo fixtures.
 *
 * RESPONSIBILITIES:
 *   - Define the discriminated MapHandoffIntent union (camera, lookup_erf, focus_parcel)
 *   - Export typed builders (buildCameraHandoff, buildErfLookupHandoff, buildParcelFocusHandoff)
 *   - Export pure parser resolveMapHandoff and cold-mount guard hasMapHandoffIntent
 *   - Enforce EPSG:4326 [lng, lat] coordinate validation and Null Island rejection
 *   - Restrict demo fixture hydration to explicit wcgp-* verified fixtures only
 *
 * ARCHITECTURE ROLE:
 *   Shared pure library consumed by MapPage.tsx and all /app/map callers across
 *   pages, layouts, and components. Free of React and Firestore side effects so
 *   unit tests run directly in Node.
 *
 * KEY ELEMENTS:
 *   - MapHandoffIntent, MapCameraHandoffIntent, MapErfLookupHandoffIntent, MapParcelFocusHandoffIntent
 *   - MapNavigationState, ResolvedMapHandoff
 *   - buildCameraHandoff, buildErfLookupHandoff, buildParcelFocusHandoff
 *   - resolveMapHandoff, hasMapHandoffIntent, hydrateVerifiedDemoParcel
 *   - extractValidLngLat, normalizeErfLookupNumber
 *
 * DEPENDENCIES:
 *   - @/types/domain (ParcelRecord, LngLatTuple, isValidLngLat, isNullIsland)
 *   - @/hooks/useDrawings (Drawing type)
 *   - @/source_connectors/cctOpenDataClient (CADASTRE_PARCELS_STORE)
 *
 * DATA FLOW:
 *   Input:
 *     Typed builder params from caller pages/components, or unknown location.state
 *   Output:
 *     Typed MapNavigationState for React Router navigation, or normalized
 *     ResolvedMapHandoff consumed by MapPage.tsx
 *
 * CHANGE NOTES:
 *   - Uses string-literal `mode` discriminant rather than boolean flags so
 *     narrowing remains sound without strictNullChecks in tsconfig.json
 *   - Legacy router state shapes (bare string focusErf, center-only focusErf,
 *     coordinate-less focusErf, queryErfNumber, targetCoordinates) are normalized
 *     safely without matching CADASTRE_PARCELS_STORE
 *
 * AI AGENT NOTES:
 *   - Never add suffix matching (endsWith) or loose erfNumber matching against
 *     CADASTRE_PARCELS_STORE
 *   - Always preserve EPSG:4326 [longitude, latitude] ordering and reject [0, 0]
 *   - Keep this module free of React and Firebase imports
 * ============================================================
 */

import {
  isNullIsland,
  isValidLngLat,
  type LngLatTuple,
  type ParcelRecord,
} from '@/types/domain';
import type { Drawing } from '@/hooks/useDrawings';
import { CADASTRE_PARCELS_STORE } from '@/fixtures/cadastreDemoFixtures';

export interface MapCameraHandoffIntent {
  mode: 'camera';
  center: LngLatTuple;
  zoom?: number;
}

export interface MapErfLookupHandoffIntent {
  mode: 'lookup_erf';
  erfNumber: string;
  parcelId?: string;
  allotmentArea?: string;
  address?: string;
  fallbackCenter?: LngLatTuple;
  fallbackZoom?: number;
}

export interface MapParcelFocusHandoffIntent {
  mode: 'focus_parcel';
  parcel: ParcelRecord;
  /**
   * True only when the caller explicitly passes a verified DEMO_FIXTURE_CADASTRE
   * (`wcgp-*`) fixture record that is permitted to hydrate from CADASTRE_PARCELS_STORE.
   */
  isVerifiedDemoFixture?: boolean;
  targetCoordinates?: LngLatTuple;
  targetZoom?: number;
}

export type MapHandoffIntent =
  | MapCameraHandoffIntent
  | MapErfLookupHandoffIntent
  | MapParcelFocusHandoffIntent;

export interface MapNavigationState {
  mapHandoff?: MapHandoffIntent;
  savedMapId?: string;
  focusDrawing?: Drawing;
  activateLayers?: string[];
  showBuffer?: boolean;
  viewMode?: '2d' | '3d';
  drawerTab?: string;
  agentQuery?: string;
}

export interface ResolvedMapHandoff {
  intent: MapHandoffIntent | null;
  savedMapId?: string;
  focusDrawing?: Drawing;
  activateLayers: string[];
  showBuffer: boolean;
  viewMode?: '2d' | '3d';
  drawerTab?: string;
  agentQuery?: string;
}

export interface CameraHandoffParams {
  center: LngLatTuple;
  zoom?: number;
  activateLayers?: string[];
  showBuffer?: boolean;
  viewMode?: '2d' | '3d';
  drawerTab?: string;
  agentQuery?: string;
}

export interface ErfLookupHandoffParams {
  erfNumber: string;
  parcelId?: string;
  allotmentArea?: string;
  address?: string;
  fallbackCenter?: LngLatTuple;
  fallbackZoom?: number;
  activateLayers?: string[];
  showBuffer?: boolean;
  viewMode?: '2d' | '3d';
  drawerTab?: string;
  agentQuery?: string;
}

export interface ParcelFocusHandoffParams {
  parcel: ParcelRecord;
  isVerifiedDemoFixture?: boolean;
  targetCoordinates?: LngLatTuple;
  targetZoom?: number;
  activateLayers?: string[];
  showBuffer?: boolean;
  viewMode?: '2d' | '3d';
  drawerTab?: string;
  agentQuery?: string;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * Extracts and validates an EPSG:4326 `[lng, lat]` tuple from an array or
 * `{ lng, lat }` / `{ longitude, latitude }` object. Rejects non-finite numbers,
 * out-of-range coordinates, and Null Island `[0, 0]`.
 */
export function extractValidLngLat(input: unknown): LngLatTuple | null {
  if (!input) return null;

  let lng: unknown;
  let lat: unknown;

  if (Array.isArray(input) && input.length >= 2) {
    lng = input[0];
    lat = input[1];
  } else if (typeof input === 'object') {
    const obj = input as {
      lng?: unknown;
      lat?: unknown;
      longitude?: unknown;
      latitude?: unknown;
    };
    lng = obj.lng ?? obj.longitude;
    lat = obj.lat ?? obj.latitude;
  } else {
    return null;
  }

  if (!isFiniteNumber(lng) || !isFiniteNumber(lat)) return null;
  const tuple: LngLatTuple = [lng, lat];
  if (isNullIsland(tuple) || !isValidLngLat(tuple)) return null;
  return tuple;
}

function normalizeZoom(value: unknown): number | undefined {
  if (isFiniteNumber(value) && value >= 0 && value <= 24) {
    return value;
  }
  return undefined;
}

function normalizeActivateLayers(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
}

function normalizeString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * Normalizes an ERF identifier for Firestore `erfs.erfNumber` lookup.
 * Strips leading "Erf " / "erf-" labels while preserving numeric digits and
 * non-empty identifiers. Never fabricates a fallback or demo ID.
 */
export function normalizeErfLookupNumber(raw: unknown): string {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return String(raw);
  }
  if (typeof raw !== 'string') return '';
  return raw.trim().replace(/^erf[\s#:-]+/i, '').trim();
}

function hasUsableGeometry(geometry: unknown): boolean {
  if (!geometry || typeof geometry !== 'object') return false;
  const g = geometry as { type?: unknown; coordinates?: unknown };
  return typeof g.type === 'string' && Array.isArray(g.coordinates) && g.coordinates.length > 0;
}

function hasParcelLocation(parcel: Record<string, unknown>): boolean {
  if (extractValidLngLat(parcel.center)) return true;
  if (hasUsableGeometry(parcel.geometry)) return true;
  const feature = parcel.parcelFeature as { geometry?: unknown } | undefined;
  if (feature && hasUsableGeometry(feature.geometry)) return true;
  return false;
}

/**
 * Builds a typed router state for camera-only map navigation (e.g. non-enriched
 * bookmarks with saved coordinates and zoom).
 */
export function buildCameraHandoff(params: CameraHandoffParams): MapNavigationState {
  const state: MapNavigationState = {
    mapHandoff: {
      mode: 'camera',
      center: params.center,
      ...(normalizeZoom(params.zoom) !== undefined ? { zoom: normalizeZoom(params.zoom) } : {}),
    },
  };
  if (params.activateLayers && params.activateLayers.length > 0) {
    state.activateLayers = params.activateLayers;
  }
  if (params.showBuffer) {
    state.showBuffer = true;
  }
  if (params.viewMode === '2d' || params.viewMode === '3d') {
    state.viewMode = params.viewMode;
  }
  if (normalizeString(params.drawerTab)) {
    state.drawerTab = normalizeString(params.drawerTab);
  }
  if (normalizeString(params.agentQuery)) {
    state.agentQuery = normalizeString(params.agentQuery);
  }
  return state;
}

/**
 * Builds a typed router state that instructs MapPage to query live Firestore
 * `erfs` by ERF number, fly to the matched parcel, and open the drawer (or pan
 * to optional `fallbackCenter` with a non-blocking notice when not found).
 */
export function buildErfLookupHandoff(params: ErfLookupHandoffParams): MapNavigationState {
  const erfNumber = normalizeErfLookupNumber(params.erfNumber);
  const intent: MapErfLookupHandoffIntent = {
    mode: 'lookup_erf',
    erfNumber,
    ...(normalizeString(params.parcelId) ? { parcelId: normalizeString(params.parcelId) } : {}),
    ...(normalizeString(params.allotmentArea) ? { allotmentArea: normalizeString(params.allotmentArea) } : {}),
    ...(normalizeString(params.address) ? { address: normalizeString(params.address) } : {}),
    ...(params.fallbackCenter ? { fallbackCenter: params.fallbackCenter } : {}),
    ...(normalizeZoom(params.fallbackZoom) !== undefined
      ? { fallbackZoom: normalizeZoom(params.fallbackZoom) }
      : {}),
  };

  const state: MapNavigationState = { mapHandoff: intent };
  if (params.activateLayers && params.activateLayers.length > 0) {
    state.activateLayers = params.activateLayers;
  }
  if (params.showBuffer) {
    state.showBuffer = true;
  }
  if (params.viewMode === '2d' || params.viewMode === '3d') {
    state.viewMode = params.viewMode;
  }
  if (normalizeString(params.drawerTab)) {
    state.drawerTab = normalizeString(params.drawerTab);
  }
  if (normalizeString(params.agentQuery)) {
    state.agentQuery = normalizeString(params.agentQuery);
  }
  return state;
}

/**
 * Builds a typed router state for focusing a known parcel record directly on
 * the map without running suffix lookups against demo fixtures.
 */
export function buildParcelFocusHandoff(params: ParcelFocusHandoffParams): MapNavigationState {
  const intent: MapParcelFocusHandoffIntent = {
    mode: 'focus_parcel',
    parcel: params.parcel,
    ...(params.isVerifiedDemoFixture === true ? { isVerifiedDemoFixture: true } : {}),
    ...(params.targetCoordinates ? { targetCoordinates: params.targetCoordinates } : {}),
    ...(normalizeZoom(params.targetZoom) !== undefined
      ? { targetZoom: normalizeZoom(params.targetZoom) }
      : {}),
  };

  const state: MapNavigationState = { mapHandoff: intent };
  if (params.activateLayers && params.activateLayers.length > 0) {
    state.activateLayers = params.activateLayers;
  }
  if (params.showBuffer) {
    state.showBuffer = true;
  }
  if (params.viewMode === '2d' || params.viewMode === '3d') {
    state.viewMode = params.viewMode;
  }
  if (normalizeString(params.drawerTab)) {
    state.drawerTab = normalizeString(params.drawerTab);
  }
  if (normalizeString(params.agentQuery)) {
    state.agentQuery = normalizeString(params.agentQuery);
  }
  return state;
}

/**
 * Hydrates a parcel from DEMO_FIXTURE_CADASTRE (`CADASTRE_PARCELS_STORE`) ONLY
 * when the caller explicitly marked `isVerifiedDemoFixture === true` AND the
 * parcel carries an explicit `wcgp-` ID that matches a fixture ID exactly.
 *
 * Production parcels — including short numeric ERF IDs such as "9" or "29" —
 * are always returned untouched.
 */
export function hydrateVerifiedDemoParcel(
  parcel: ParcelRecord,
  isVerifiedDemoFixture?: boolean,
): ParcelRecord {
  if (isVerifiedDemoFixture !== true) return parcel;
  if (typeof parcel.id !== 'string' || !parcel.id.startsWith('wcgp-')) return parcel;

  const matched = CADASTRE_PARCELS_STORE.find((p) => p.id === parcel.id);
  if (!matched) return parcel;

  return {
    ...parcel,
    id: matched.id,
    erfNumber: matched.erfNumber,
    allotmentArea: matched.allotmentArea,
    suburb: matched.suburb,
    municipality: matched.municipality,
    zoning: matched.zoningCode,
    center: parcel.center || matched.center,
    geometry: parcel.geometry || { type: 'Polygon', coordinates: matched.coordinates },
    areaSqm: parcel.areaSqm ?? matched.extentM2,
    properties: {
      ...(parcel.properties || {}),
      'SHAPE.STArea()': matched.extentM2,
      extentM2: matched.extentM2,
      ERF_NO: matched.erfNumber,
      SUBURB: matched.suburb,
      ZONING: matched.zoningDescription,
    },
  };
}

function resolveTypedIntent(rawIntent: unknown): MapHandoffIntent | null {
  if (!rawIntent || typeof rawIntent !== 'object') return null;
  const candidate = rawIntent as Record<string, unknown>;

  if (candidate.mode === 'camera') {
    const center = extractValidLngLat(candidate.center);
    if (!center) return null;
    const zoom = normalizeZoom(candidate.zoom);
    return {
      mode: 'camera',
      center,
      ...(zoom !== undefined ? { zoom } : {}),
    };
  }

  if (candidate.mode === 'lookup_erf') {
    const erfNumber = normalizeErfLookupNumber(candidate.erfNumber);
    const fallbackCenter = extractValidLngLat(candidate.fallbackCenter);
    const fallbackZoom = normalizeZoom(candidate.fallbackZoom);

    if (!erfNumber) {
      // If ERF number is missing but valid fallback coordinates exist, pan camera safely.
      if (fallbackCenter) {
        return {
          mode: 'camera',
          center: fallbackCenter,
          ...(fallbackZoom !== undefined ? { zoom: fallbackZoom } : {}),
        };
      }
      return null;
    }

    const parcelId = normalizeString(candidate.parcelId);
    const allotmentArea = normalizeString(candidate.allotmentArea);
    const address = normalizeString(candidate.address);
    return {
      mode: 'lookup_erf',
      erfNumber,
      ...(parcelId ? { parcelId } : {}),
      ...(allotmentArea ? { allotmentArea } : {}),
      ...(address ? { address } : {}),
      ...(fallbackCenter ? { fallbackCenter } : {}),
      ...(fallbackZoom !== undefined ? { fallbackZoom } : {}),
    };
  }

  if (candidate.mode === 'focus_parcel') {
    if (!candidate.parcel || typeof candidate.parcel !== 'object') return null;
    const parcelObj = candidate.parcel as Record<string, unknown>;
    const rawId = normalizeString(parcelObj.id);
    const rawErfNumber = normalizeErfLookupNumber(parcelObj.erfNumber);
    const hasIdentity = Boolean(rawId || rawErfNumber);
    const validCenter = extractValidLngLat(parcelObj.center);
    const targetCoordinates = extractValidLngLat(candidate.targetCoordinates);
    const targetZoom = normalizeZoom(candidate.targetZoom);

    if (!hasIdentity) {
      // Center-only parcel payload without identity must never select a synthetic parcel.
      const fallback = targetCoordinates || validCenter;
      if (fallback) {
        return {
          mode: 'camera',
          center: fallback,
          ...(targetZoom !== undefined ? { zoom: targetZoom } : {}),
        };
      }
      return null;
    }

    const isVerifiedDemoFixture = candidate.isVerifiedDemoFixture === true;
    const hydrated = hydrateVerifiedDemoParcel(
      parcelObj as unknown as ParcelRecord,
      isVerifiedDemoFixture,
    );

    if (!hasParcelLocation(hydrated as unknown as Record<string, unknown>) && !targetCoordinates) {
      // Identity present but no coordinates or geometry: upgrade to live Firestore lookup.
      const lookupErf = rawErfNumber || normalizeErfLookupNumber(rawId);
      if (!lookupErf) return null;
      const allotmentArea = normalizeString(parcelObj.allotmentArea);
      const address = normalizeString(parcelObj.address);
      return {
        mode: 'lookup_erf',
        erfNumber: lookupErf,
        ...(rawId ? { parcelId: rawId } : {}),
        ...(allotmentArea ? { allotmentArea } : {}),
        ...(address ? { address } : {}),
      };
    }

    return {
      mode: 'focus_parcel',
      parcel: hydrated,
      ...(isVerifiedDemoFixture ? { isVerifiedDemoFixture: true } : {}),
      ...(targetCoordinates ? { targetCoordinates } : {}),
      ...(targetZoom !== undefined ? { targetZoom } : {}),
    };
  }

  return null;
}

function resolveLegacyIntent(state: Record<string, unknown>): MapHandoffIntent | null {
  // 1. Legacy queryErfNumber
  const queryErfNumber = normalizeErfLookupNumber(state.queryErfNumber);
  if (queryErfNumber) {
    const fallbackCenter = extractValidLngLat(state.targetCoordinates || state.coordinates);
    const fallbackZoom = normalizeZoom(state.targetZoom);
    return {
      mode: 'lookup_erf',
      erfNumber: queryErfNumber,
      ...(fallbackCenter ? { fallbackCenter } : {}),
      ...(fallbackZoom !== undefined ? { fallbackZoom } : {}),
    };
  }

  // 2. Legacy focusErf (bare string, center-only bookmark, coordinate-less alert, or full record)
  if (state.focusErf !== undefined && state.focusErf !== null) {
    const rawFocusErf = state.focusErf;
    const extraCoords = extractValidLngLat(state.targetCoordinates || state.coordinates);
    const extraZoom = normalizeZoom(state.targetZoom);

    // 2a. Bare string focusErf (legacy DealDossierDrawer fallback) -> lookup_erf
    if (typeof rawFocusErf === 'string') {
      const erfNumber = normalizeErfLookupNumber(rawFocusErf);
      if (erfNumber) {
        return {
          mode: 'lookup_erf',
          erfNumber,
          parcelId: rawFocusErf.trim(),
          ...(extraCoords ? { fallbackCenter: extraCoords } : {}),
          ...(extraZoom !== undefined ? { fallbackZoom: extraZoom } : {}),
        };
      }
      if (extraCoords) {
        return {
          mode: 'camera',
          center: extraCoords,
          ...(extraZoom !== undefined ? { zoom: extraZoom } : {}),
        };
      }
      return null;
    }

    if (typeof rawFocusErf === 'object') {
      const erfObj = rawFocusErf as Record<string, unknown>;
      const rawId = normalizeString(erfObj.id);
      const rawErfNumber = normalizeErfLookupNumber(erfObj.erfNumber);
      const hasIdentity = Boolean(rawId || rawErfNumber);

      // Extract optional zoom from bookmark.mapState passed as focusErf.center
      const centerZoom =
        erfObj.center && typeof erfObj.center === 'object' && !Array.isArray(erfObj.center)
          ? normalizeZoom((erfObj.center as { zoom?: unknown }).zoom)
          : undefined;
      const validCenter = extractValidLngLat(erfObj.center);

      // 2b. Missing id & erfNumber (legacy non-enriched BookmarksPage) -> camera
      if (!hasIdentity) {
        const cameraCenter = validCenter || extraCoords;
        if (!cameraCenter) return null;
        const zoom = extraZoom ?? centerZoom;
        return {
          mode: 'camera',
          center: cameraCenter,
          ...(zoom !== undefined ? { zoom } : {}),
        };
      }

      // 2c. Identity without coordinates or geometry (legacy WatchlistAlertsPopover) -> lookup_erf
      if (!hasParcelLocation(erfObj) && !extraCoords) {
        const lookupErf = rawErfNumber || normalizeErfLookupNumber(rawId);
        if (!lookupErf) return null;
        const allotmentArea = normalizeString(erfObj.allotmentArea);
        const address = normalizeString(erfObj.address);
        return {
          mode: 'lookup_erf',
          erfNumber: lookupErf,
          ...(rawId ? { parcelId: rawId } : {}),
          ...(allotmentArea ? { allotmentArea } : {}),
          ...(address ? { address } : {}),
        };
      }

      // 2d. Full parcel focus (never demo-hydrated for legacy callers)
      return {
        mode: 'focus_parcel',
        parcel: erfObj as unknown as ParcelRecord,
        ...(extraCoords ? { targetCoordinates: extraCoords } : {}),
        ...(extraZoom !== undefined ? { targetZoom: extraZoom } : {}),
      };
    }
  }

  // 3. Legacy targetCoordinates without focusErf -> camera
  const targetCoords = extractValidLngLat(state.targetCoordinates);
  if (targetCoords) {
    const zoom = normalizeZoom(state.targetZoom);
    return {
      mode: 'camera',
      center: targetCoords,
      ...(zoom !== undefined ? { zoom } : {}),
    };
  }

  return null;
}

/**
 * Pure parser that resolves both the typed `MapNavigationState` contract and
 * legacy router-state payloads into a normalized `ResolvedMapHandoff`.
 */
export function resolveMapHandoff(rawState: unknown): ResolvedMapHandoff {
  const empty: ResolvedMapHandoff = {
    intent: null,
    activateLayers: [],
    showBuffer: false,
  };

  if (!rawState || typeof rawState !== 'object') {
    return empty;
  }

  const state = rawState as Record<string, unknown>;
  const savedMapId = normalizeString(state.savedMapId);
  const focusDrawing =
    state.focusDrawing && typeof state.focusDrawing === 'object'
      ? (state.focusDrawing as Drawing)
      : undefined;
  const activateLayers = normalizeActivateLayers(state.activateLayers);
  const showBuffer = state.showBuffer === true;
  const viewMode = state.viewMode === '3d' || state.viewMode === '2d' ? state.viewMode : undefined;
  const drawerTab = normalizeString(state.drawerTab);
  const agentQuery = normalizeString(state.agentQuery);

  const intent =
    state.mapHandoff !== undefined
      ? resolveTypedIntent(state.mapHandoff)
      : resolveLegacyIntent(state);

  return {
    intent,
    ...(savedMapId ? { savedMapId } : {}),
    ...(focusDrawing ? { focusDrawing } : {}),
    activateLayers,
    showBuffer,
    ...(viewMode ? { viewMode } : {}),
    ...(drawerTab ? { drawerTab } : {}),
    ...(agentQuery ? { agentQuery } : {}),
  };
}

/**
 * Shared cold-mount guard used by MapPage.tsx to ensure profile default map
 * bounds do not override incoming camera, ERF lookup, parcel focus, saved map,
 * or drawing handoffs.
 */
export function hasMapHandoffIntent(rawState: unknown): boolean {
  const resolved = resolveMapHandoff(rawState);
  return Boolean(resolved.intent || resolved.savedMapId || resolved.focusDrawing);
}

/**
 * Returns true when a selected search parcel record represents a Google Place
 * or partial street address that lacks verified municipal cadastre metadata and
 * should trigger live coordinate parcel lookup (`fetchParcelAtCoordinates`) on
 * MapPage rather than rendering fabricated statutory defaults.
 */
export function needsLiveParcelLookup(record: ParcelRecord | null | undefined): boolean {
  if (!record || typeof record !== 'object') return false;
  const props = record.properties as Record<string, unknown> | undefined;
  const isCoordPin = Boolean(
    record.status === 'coordinate_pin' ||
      props?.isCoordinatePin === true ||
      (typeof record.id === 'string' && record.id.startsWith('coord-pin-')),
  );
  if (isCoordPin) return false;
  if (props?._isGooglePlace === true) return true;

  const hasVerifiedCadastre = Boolean(
    record.sg26Code ||
      record.status === 'live' ||
      record.provenance?.verificationStatus === 'verified-source-record' ||
      props?._isInstantCadastre === true,
  );
  if (hasVerifiedCadastre) return false;

  const hasStatutoryMetadata = Boolean(
    (typeof record.zoning === 'string' && record.zoning.trim().length > 0) ||
      (typeof record.lastValuation === 'number' && Number.isFinite(record.lastValuation)) ||
      (typeof record.areaSqm === 'number' && Number.isFinite(record.areaSqm)),
  );
  return !hasStatutoryMetadata;
}

export interface ParsedMap3DQueryIntent {
  is3D: boolean;
  erf?: string;
  viewpoint?: string;
  tab?: string;
}

/**
 * Pure parser for 3D deep-link query parameters (`?view=3d`, `?erf=`,
 * `?viewpoint=`, and optional `?tab=`).
 */
export function parseMap3DQueryIntent(search: string | URLSearchParams): ParsedMap3DQueryIntent {
  const params = typeof search === 'string' ? new URLSearchParams(search) : search;
  const viewRaw = params.get('view')?.trim().toLowerCase();
  const erf = normalizeString(params.get('erf'));
  const viewpoint = normalizeString(params.get('viewpoint'));
  const tab = normalizeString(params.get('tab'))?.toLowerCase();

  return {
    is3D: viewRaw === '3d',
    ...(erf ? { erf } : {}),
    ...(viewpoint ? { viewpoint } : {}),
    ...(tab ? { tab } : {}),
  };
}
