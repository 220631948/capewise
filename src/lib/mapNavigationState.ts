/**
 * ============================================================
 * FILE: src/lib/mapNavigationState.ts
 * PURPOSE:
 *   Typed cross-page navigation handoff contract and pure resolver
 *   for `/app/map`. Replaces ad-hoc `location.state` payloads with a
 *   discriminated `MapHandoffIntent` union (`camera`, `lookup_erf`,
 *   `focus_parcel`), typed builder helpers, and safe legacy-state
 *   normalization that never silently substitutes synthetic demo
 *   fixture `wcgp-1029`.
 *
 * RESPONSIBILITIES:
 *   - Define `MapHandoffIntent`, `MapNavigationState`, and
 *     `ResolvedMapNavigationState` contracts
 *   - Export typed builders: `buildCameraHandoff`,
 *     `buildErfLookupHandoff`, `buildParcelFocusHandoff`
 *   - Export pure parser `resolveMapHandoff` and cold-mount guard
 *     `hasMapHandoffIntent` with zero React or Firestore side effects
 *   - Export `hydrateVerifiedDemoFixture` restricting demo-store
 *     hydration to explicit exact `wcgp-` fixture IDs only
 *
 * ARCHITECTURE ROLE:
 *   Shared navigation contract in `src/lib/` consumed by `MapPage.tsx`
 *   and all `/app/map` callers (BookmarksPage, DealsPage,
 *   DealDossierDrawer, WatchlistAlertsPopover, WatchlistsPage,
 *   ParcelDetailPage, AppLayout, OmniSearchPalette, PlanningPage,
 *   LiveMvpGisCard).
 *
 * KEY ELEMENTS:
 *   - MapHandoffIntent (discriminated union: camera | lookup_erf | focus_parcel)
 *   - MapNavigationState, ResolvedMapNavigationState
 *   - buildCameraHandoff, buildErfLookupHandoff, buildParcelFocusHandoff
 *   - resolveMapHandoff, hasMapHandoffIntent, hydrateVerifiedDemoFixture
 *
 * DEPENDENCIES:
 *   - @/types/domain (GeoPoint, LngLatTuple, ParcelRecord, isValidLngLat, toGeoPoint)
 *   - @/hooks/useDrawings (type Drawing)
 *
 * DATA FLOW:
 *   Input:
 *     Typed builder arguments from caller pages/components, or
 *     unknown `location.state` received by `MapPage.tsx`
 *   Output:
 *     Typed `MapNavigationState` objects for React Router `state`,
 *     and normalized `ResolvedMapNavigationState` for `MapPage.tsx`
 *
 * CHANGE NOTES:
 *   - Coordinate order is strictly EPSG:4326 `[lng, lat]`; Null Island
 *     `[0, 0]` and out-of-range coordinates are rejected.
 *   - Legacy `{ focusErf: { center } }` without `id`/`erfNumber`
 *     normalizes to `camera` mode so bookmarks never load `wcgp-1029`.
 *   - Legacy bare-string `focusErf` or partial `focusErf` lacking
 *     coordinates/geometry normalizes to `lookup_erf` for live lookup.
 *   - Demo fixture hydration never uses `endsWith` suffix matching.
 *
 * AI AGENT NOTES:
 *   - Keep this module 100% pure: never import React, Firebase, or
 *     browser DOM globals so Node unit tests run without mocks.
 *   - Preserve `savedMapId`, `focusDrawing`, `activateLayers`, and
 *     `showBuffer` alongside `handoff`.
 * ============================================================
 */

import {
  isValidLngLat,
  toGeoPoint,
  type GeoPoint,
  type LngLatTuple,
  type ParcelRecord,
} from '@/types/domain';
import type { Drawing } from '@/hooks/useDrawings';

export interface CameraHandoffIntent {
  mode: 'camera';
  /** EPSG:4326 [lng, lat] */
  center: LngLatTuple;
  zoom?: number;
}

export interface ErfLookupHandoffIntent {
  mode: 'lookup_erf';
  erfNumber: string;
  allotmentArea?: string;
  parcelId?: string;
  address?: string;
  /** Optional EPSG:4326 [lng, lat] fallback when Firestore lookup returns no match */
  fallbackCenter?: LngLatTuple;
  fallbackZoom?: number;
}

export interface ParcelFocusHandoffIntent {
  mode: 'focus_parcel';
  parcel: ParcelRecord;
  /**
   * Must be explicitly true AND parcel.id must exactly match a `wcgp-`
   * synthetic demo fixture ID to allow hydration from CADASTRE_PARCELS_STORE.
   */
  allowDemoFixtureHydration?: boolean;
  /** Optional EPSG:4326 [lng, lat] override for initial camera framing */
  targetCoordinates?: LngLatTuple;
  targetZoom?: number;
}

export type MapHandoffIntent =
  | CameraHandoffIntent
  | ErfLookupHandoffIntent
  | ParcelFocusHandoffIntent;

export interface MapNavigationOptions {
  activateLayers?: string[];
  showBuffer?: boolean;
  savedMapId?: string;
  focusDrawing?: Drawing;
}

export interface MapNavigationState extends MapNavigationOptions {
  handoff?: MapHandoffIntent;
}

export interface ResolvedMapNavigationState {
  intent: MapHandoffIntent | null;
  activateLayers: string[];
  showBuffer: boolean;
  savedMapId?: string;
  focusDrawing?: Drawing;
}

export type CoordinateInput =
  | LngLatTuple
  | GeoPoint
  | { longitude: number; latitude: number; zoom?: number }
  | { lng: number; lat: number; zoom?: number };

export interface DemoFixtureLike {
  id: string;
  erfNumber: string;
  allotmentArea: string;
  suburb: string;
  municipality: string;
  zoningCode: string;
  zoningDescription: string;
  extentM2?: number;
  center: GeoPoint;
  coordinates: number[][][];
}

function toFiniteZoom(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 24
    ? value
    : undefined;
}

function toNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function toStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return Array.from(
    new Set(
      value
        .filter((item): item is string => typeof item === 'string')
        .map((item) => item.trim())
        .filter((item) => item.length > 0),
    ),
  );
}

/**
 * Normalizes a coordinate input (`[lng, lat]`, `{ lng, lat }`, or `{ longitude, latitude }`)
 * into a validated EPSG:4326 `LngLatTuple`, rejecting NaN, out-of-range values, and Null Island `[0, 0]`.
 */
export function normalizeLngLatInput(input: unknown): LngLatTuple | undefined {
  if (!input) return undefined;

  if (Array.isArray(input) && input.length >= 2) {
    const lng = input[0];
    const lat = input[1];
    if (typeof lng === 'number' && typeof lat === 'number') {
      const tuple: LngLatTuple = [lng, lat];
      return isValidLngLat(tuple) ? tuple : undefined;
    }
    return undefined;
  }

  if (typeof input === 'object') {
    const obj = input as Record<string, unknown>;
    const lng = typeof obj.lng === 'number' ? obj.lng : obj.longitude;
    const lat = typeof obj.lat === 'number' ? obj.lat : obj.latitude;
    if (typeof lng === 'number' && typeof lat === 'number') {
      const tuple: LngLatTuple = [lng, lat];
      return isValidLngLat(tuple) ? tuple : undefined;
    }
  }

  return undefined;
}

/**
 * Strips common display prefixes ("ERF ", "erf-") when deriving a lookup ERF number,
 * while never producing an empty string unless the input itself had no identifier.
 */
export function normalizeErfLookupNumber(raw: unknown): string | undefined {
  const str = toNonEmptyString(raw);
  if (!str) return undefined;
  const stripped = str.replace(/^erf[\s-]+/i, '').trim();
  return stripped.length > 0 ? stripped : str;
}

export interface BuildCameraHandoffInput {
  center: CoordinateInput;
  zoom?: number;
  activateLayers?: string[];
  showBuffer?: boolean;
}

export function buildCameraHandoff(input: BuildCameraHandoffInput): MapNavigationState {
  const center = normalizeLngLatInput(input.center);
  const embeddedZoom =
    typeof input.center === 'object' && input.center !== null && !Array.isArray(input.center) && 'zoom' in input.center
      ? toFiniteZoom((input.center as { zoom?: unknown }).zoom)
      : undefined;
  const zoom = toFiniteZoom(input.zoom) ?? embeddedZoom;
  const activateLayers = toStringArray(input.activateLayers);

  const state: MapNavigationState = {};
  if (center) {
    state.handoff = {
      mode: 'camera',
      center,
      ...(zoom !== undefined ? { zoom } : {}),
    };
  }
  if (activateLayers.length > 0) {
    state.activateLayers = activateLayers;
  }
  if (input.showBuffer) {
    state.showBuffer = true;
  }
  return state;
}

export interface BuildErfLookupHandoffInput {
  erfNumber: string;
  allotmentArea?: string;
  parcelId?: string;
  address?: string;
  fallbackCenter?: CoordinateInput | null;
  fallbackZoom?: number;
  activateLayers?: string[];
  showBuffer?: boolean;
}

export function buildErfLookupHandoff(input: BuildErfLookupHandoffInput): MapNavigationState {
  const erfNumber = normalizeErfLookupNumber(input.erfNumber);
  const allotmentArea = toNonEmptyString(input.allotmentArea);
  const parcelId = toNonEmptyString(input.parcelId);
  const address = toNonEmptyString(input.address);
  const fallbackCenter = normalizeLngLatInput(input.fallbackCenter);
  const fallbackZoom = toFiniteZoom(input.fallbackZoom);
  const activateLayers = toStringArray(input.activateLayers);

  const state: MapNavigationState = {};
  if (erfNumber) {
    state.handoff = {
      mode: 'lookup_erf',
      erfNumber,
      ...(allotmentArea ? { allotmentArea } : {}),
      ...(parcelId ? { parcelId } : {}),
      ...(address ? { address } : {}),
      ...(fallbackCenter ? { fallbackCenter } : {}),
      ...(fallbackZoom !== undefined ? { fallbackZoom } : {}),
    };
  } else if (fallbackCenter) {
    state.handoff = {
      mode: 'camera',
      center: fallbackCenter,
      ...(fallbackZoom !== undefined ? { zoom: fallbackZoom } : {}),
    };
  }

  if (activateLayers.length > 0) {
    state.activateLayers = activateLayers;
  }
  if (input.showBuffer) {
    state.showBuffer = true;
  }
  return state;
}

export interface BuildParcelFocusHandoffInput {
  parcel: ParcelRecord;
  allowDemoFixtureHydration?: boolean;
  targetCoordinates?: CoordinateInput | null;
  targetZoom?: number;
  activateLayers?: string[];
  showBuffer?: boolean;
}

export function buildParcelFocusHandoff(input: BuildParcelFocusHandoffInput): MapNavigationState {
  const targetCoordinates = normalizeLngLatInput(input.targetCoordinates);
  const targetZoom = toFiniteZoom(input.targetZoom);
  const activateLayers = toStringArray(input.activateLayers);
  const normalizedCenter = normalizeLngLatInput(input.parcel.center);
  const parcel: ParcelRecord = normalizedCenter
    ? { ...input.parcel, center: toGeoPoint(normalizedCenter) }
    : input.parcel;

  const state: MapNavigationState = {
    handoff: {
      mode: 'focus_parcel',
      parcel,
      ...(input.allowDemoFixtureHydration ? { allowDemoFixtureHydration: true } : {}),
      ...(targetCoordinates ? { targetCoordinates } : {}),
      ...(targetZoom !== undefined ? { targetZoom } : {}),
    },
  };

  if (activateLayers.length > 0) {
    state.activateLayers = activateLayers;
  }
  if (input.showBuffer) {
    state.showBuffer = true;
  }
  return state;
}

function hasGeometry(parcel: Record<string, unknown>): boolean {
  const geom = parcel.geometry ?? (parcel.parcelFeature as Record<string, unknown> | undefined)?.geometry;
  return Boolean(geom && typeof geom === 'object' && 'type' in geom);
}

function resolveTypedHandoff(rawHandoff: unknown): MapHandoffIntent | null {
  if (!rawHandoff || typeof rawHandoff !== 'object') return null;
  const h = rawHandoff as Record<string, unknown>;

  if (h.mode === 'camera') {
    const center = normalizeLngLatInput(h.center);
    if (!center) return null;
    const zoom = toFiniteZoom(h.zoom);
    return {
      mode: 'camera',
      center,
      ...(zoom !== undefined ? { zoom } : {}),
    };
  }

  if (h.mode === 'lookup_erf') {
    const erfNumber = normalizeErfLookupNumber(h.erfNumber);
    const fallbackCenter = normalizeLngLatInput(h.fallbackCenter);
    const fallbackZoom = toFiniteZoom(h.fallbackZoom);
    if (!erfNumber) {
      return fallbackCenter
        ? {
            mode: 'camera',
            center: fallbackCenter,
            ...(fallbackZoom !== undefined ? { zoom: fallbackZoom } : {}),
          }
        : null;
    }
    const allotmentArea = toNonEmptyString(h.allotmentArea);
    const parcelId = toNonEmptyString(h.parcelId);
    const address = toNonEmptyString(h.address);
    return {
      mode: 'lookup_erf',
      erfNumber,
      ...(allotmentArea ? { allotmentArea } : {}),
      ...(parcelId ? { parcelId } : {}),
      ...(address ? { address } : {}),
      ...(fallbackCenter ? { fallbackCenter } : {}),
      ...(fallbackZoom !== undefined ? { fallbackZoom } : {}),
    };
  }

  if (h.mode === 'focus_parcel') {
    if (!h.parcel || typeof h.parcel !== 'object') return null;
    const rawParcel = h.parcel as Record<string, unknown>;
    const id = toNonEmptyString(rawParcel.id);
    const erfNumber = toNonEmptyString(rawParcel.erfNumber);
    const centerTuple = normalizeLngLatInput(rawParcel.center);
    const targetCoordinates = normalizeLngLatInput(h.targetCoordinates);
    const targetZoom = toFiniteZoom(h.targetZoom);

    if (!id && !erfNumber) {
      const cameraCenter = centerTuple ?? targetCoordinates;
      return cameraCenter
        ? {
            mode: 'camera',
            center: cameraCenter,
            ...(targetZoom !== undefined ? { zoom: targetZoom } : {}),
          }
        : null;
    }

    const parcel = {
      ...(rawParcel as unknown as ParcelRecord),
      ...(centerTuple ? { center: toGeoPoint(centerTuple) } : {}),
    };

    return {
      mode: 'focus_parcel',
      parcel,
      ...(h.allowDemoFixtureHydration === true ? { allowDemoFixtureHydration: true } : {}),
      ...(targetCoordinates ? { targetCoordinates } : {}),
      ...(targetZoom !== undefined ? { targetZoom } : {}),
    };
  }

  return null;
}

/**
 * Pure parser that resolves either the typed `MapNavigationState` contract
 * or legacy router state shapes into a normalized `ResolvedMapNavigationState`.
 */
export function resolveMapHandoff(rawState: unknown): ResolvedMapNavigationState {
  if (!rawState || typeof rawState !== 'object') {
    return {
      intent: null,
      activateLayers: [],
      showBuffer: false,
    };
  }

  const state = rawState as Record<string, unknown>;
  const activateLayers = toStringArray(state.activateLayers);
  const showBuffer = state.showBuffer === true;
  const savedMapId = toNonEmptyString(state.savedMapId);
  const focusDrawing =
    state.focusDrawing && typeof state.focusDrawing === 'object'
      ? (state.focusDrawing as Drawing)
      : undefined;

  const base: ResolvedMapNavigationState = {
    intent: null,
    activateLayers,
    showBuffer,
    ...(savedMapId ? { savedMapId } : {}),
    ...(focusDrawing ? { focusDrawing } : {}),
  };

  // 1. Typed handoff contract takes precedence
  if ('handoff' in state && state.handoff !== undefined) {
    return {
      ...base,
      intent: resolveTypedHandoff(state.handoff),
    };
  }

  // 2. Legacy `queryErfNumber`
  const legacyQueryErf = normalizeErfLookupNumber(state.queryErfNumber);
  const legacyCoords = normalizeLngLatInput(state.targetCoordinates ?? state.coordinates);
  const legacyZoom = toFiniteZoom(state.targetZoom);
  if (legacyQueryErf) {
    return {
      ...base,
      intent: {
        mode: 'lookup_erf',
        erfNumber: legacyQueryErf,
        ...(legacyCoords ? { fallbackCenter: legacyCoords } : {}),
        ...(legacyZoom !== undefined ? { fallbackZoom: legacyZoom } : {}),
      },
    };
  }

  // 3. Legacy `focusErf` (string or object)
  if ('focusErf' in state && state.focusErf !== undefined && state.focusErf !== null) {
    if (typeof state.focusErf === 'string') {
      const erfNumber = normalizeErfLookupNumber(state.focusErf);
      if (erfNumber) {
        return {
          ...base,
          intent: {
            mode: 'lookup_erf',
            erfNumber,
            parcelId: toNonEmptyString(state.focusErf),
            ...(legacyCoords ? { fallbackCenter: legacyCoords } : {}),
            ...(legacyZoom !== undefined ? { fallbackZoom: legacyZoom } : {}),
          },
        };
      }
      return {
        ...base,
        intent: legacyCoords
          ? {
              mode: 'camera',
              center: legacyCoords,
              ...(legacyZoom !== undefined ? { zoom: legacyZoom } : {}),
            }
          : null,
      };
    }

    if (typeof state.focusErf === 'object') {
      const rawErf = state.focusErf as Record<string, unknown>;
      const id = toNonEmptyString(rawErf.id);
      const erfNumber = toNonEmptyString(rawErf.erfNumber);
      const centerTuple = normalizeLngLatInput(rawErf.center);
      const embeddedZoom =
        rawErf.center && typeof rawErf.center === 'object' && !Array.isArray(rawErf.center)
          ? toFiniteZoom((rawErf.center as Record<string, unknown>).zoom)
          : undefined;
      const parcelHasGeom = hasGeometry(rawErf);

      // Legacy non-enriched bookmark: `{ focusErf: { center: bookmark.mapState } }`
      if (!id && !erfNumber) {
        const cameraCenter = centerTuple ?? legacyCoords;
        const zoom = legacyZoom ?? embeddedZoom;
        return {
          ...base,
          intent: cameraCenter
            ? {
                mode: 'camera',
                center: cameraCenter,
                ...(zoom !== undefined ? { zoom } : {}),
              }
            : null,
        };
      }

      // Legacy partial watchlist alert: `{ focusErf: { id, erfNumber, allotmentArea } }` without center/geometry
      if (!centerTuple && !parcelHasGeom && !legacyCoords) {
        const lookupNumber = normalizeErfLookupNumber(erfNumber ?? id);
        if (lookupNumber) {
          const allotmentArea = toNonEmptyString(rawErf.allotmentArea);
          return {
            ...base,
            intent: {
              mode: 'lookup_erf',
              erfNumber: lookupNumber,
              ...(allotmentArea ? { allotmentArea } : {}),
              ...(id ? { parcelId: id } : {}),
            },
          };
        }
        return base;
      }

      const parcel: ParcelRecord = {
        ...(rawErf as unknown as ParcelRecord),
        ...(centerTuple ? { center: toGeoPoint(centerTuple) } : {}),
      };

      return {
        ...base,
        intent: {
          mode: 'focus_parcel',
          parcel,
          allowDemoFixtureHydration: false,
          ...(legacyCoords ? { targetCoordinates: legacyCoords } : {}),
          ...(legacyZoom !== undefined ? { targetZoom: legacyZoom } : {}),
        },
      };
    }
  }

  // 4. Legacy `targetCoordinates` camera-only handoff
  if (legacyCoords) {
    return {
      ...base,
      intent: {
        mode: 'camera',
        center: legacyCoords,
        ...(legacyZoom !== undefined ? { zoom: legacyZoom } : {}),
      },
    };
  }

  return base;
}

/**
 * Returns true when `location.state` carries any map handoff intent,
 * saved map restoration, or drawing focus that should prevent cold-start
 * profile default bounds from overriding the map viewport.
 */
export function hasMapHandoffIntent(rawState: unknown): boolean {
  const resolved = resolveMapHandoff(rawState);
  return (
    resolved.intent !== null ||
    Boolean(resolved.savedMapId) ||
    Boolean(resolved.focusDrawing)
  );
}

/**
 * Hydrates a parcel from synthetic `DEMO_FIXTURE_CADASTRE` ONLY when:
 *  1. `allowDemoFixtureHydration` is explicitly `true`, AND
 *  2. `parcel.id` is an explicit `wcgp-` demo fixture ID that matches
 *     an entry in `demoFixtures` by exact ID equality.
 *
 * Never performs `endsWith` suffix matching or `erfNumber` matching so
 * production parcels (including short numeric ERF IDs like "9" or "29")
 * are never overwritten by synthetic demo fixture `wcgp-1029`.
 */
export function hydrateVerifiedDemoFixture<T extends DemoFixtureLike>(
  parcel: ParcelRecord,
  allowDemoFixtureHydration: boolean,
  demoFixtures: readonly T[],
): ParcelRecord {
  if (!allowDemoFixtureHydration) return parcel;
  const parcelId = toNonEmptyString(parcel.id);
  if (!parcelId || !parcelId.startsWith('wcgp-')) return parcel;

  const matched = demoFixtures.find((fixture) => fixture.id === parcelId);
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
    areaSqm: matched.extentM2,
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
