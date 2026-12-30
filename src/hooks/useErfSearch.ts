/**
 * ============================================================
 * FILE: src/hooks/useErfSearch.ts
 * PURPOSE:
 *   Provides ERF (property erf/parcel) search across multiple sources: offline-first
 *   IndexedDB cadastre layer, live City of Cape Town open-data parcels, Firestore
 *   `erfs` fallback, municipal area/suburb matching, and geocoding suggestions.
 *   Canonical parcel types are imported from src/types/domain.ts (FOUNDATION seam).
 *   Also fetches full detailed records for a single ERF with IndexedDB caching.
 *
 * RESPONSIBILITIES:
 *   - Query offline cadastre caching layer at 0ms latency for instant Erf and address matches
 *   - Search parcels by ERF number (live CCT first, Firestore fallback)
 *   - Generate type-ahead suggestions (Offline Cadastre, ERF patterns, municipal areas, CCT, geocode)
 *   - Fetch full ERF details with local cache read/write and geometry resolution
 *   - Sort suggestions by proximity to a map center
 *   - Trigger progressive background cadastre hydration during browser idle periods
 *
 * ARCHITECTURE ROLE:
 *   Search backbone for the parcel/address lookup experience, combining live
 *   municipal data with local caching layers. Now consumes the canonical
 *   ParcelRecord/ErfId from the domain seam.
 *
 * KEY ELEMENTS:
 *   - ParcelRecord, ErfId, ParcelId (canonical, re-exported from domain.ts)
 *   - useErfSearch()
 *   - searchByErfNumber, searchSuggestions, clearResults, fetchErfDetails
 *
 * DEPENDENCIES:
 *   - @turf/centroid (modular; never the @turf/turf barrel)
 *   - @/services/offlineCadastreService (searchOfflineCadastre, getOfflineRecordById, getOfflineGeometry, startProgressiveHydration)
 *   - @/source_connectors/cctOpenDataClient (searchCCTParcels, getLiveErfRecordById, CADASTRE_PARCELS_STORE)
 *   - @/services/appCacheService, @/services/geocodingService (dynamic import)
 *   - @/utils/apiConfig (isAbortError)
 *   - @/utils/capeTownMunicipalSearch
 *   - @/lib/safeFirestore, @/lib/firebase
 *   - @/types/domain (ParcelRecord, ParcelId, ErfId — canonical)
 *
 * DATA FLOW:
 *   Input:
 *     erfNumber / searchTerm / mapCenter; erfId for details
 *   Output:
 *     results: ParcelRecord[], isSearching, error
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Added client-side WGS84 coordinate pin short-circuit via parseCoordinateQuery()
 *     at the start of searchSuggestions so decimal-degree and DMS lookups return a selectable
 *     coordinate-pin ParcelRecord locally without calling searchCCTParcels or geocodeAddress
 *     and without setting authNotice for guest users.
 *   - 2026-12-28: Replaced private isAbortError helper with shared import from @/utils/apiConfig.
 *   - 2026-12-28: Forwarded combined internal + caller AbortSignal to searchCCTParcels and
 *     geocodeAddress, published finalized local matches before awaiting remote responses, and
 *     parallelized remote parcel + geocode lookups via Promise.allSettled.
 *   - 2026-12-26: Added optional AbortSignal parameter and internal monotonic sequence guard
 *     to searchSuggestions (plus sequence bump in clearResults and unmount cleanup) so stale
 *     or aborted suggestion lookups never overwrite newer results or loading indicators.
 *   - 2026-09-11 (Boost P0): Added sg26Code and suburb normalization to live CCT and cadastre store search suggestions.
 *   - Integrated offline-first cadastre caching layer as primary 0ms type-ahead resolver.
 *   - Preserved instant cadastre score-based ranking during activeCenter distance sort.
 *   - Enhanced suggestion deduplication by both ID and erfNumber.
 *   - Record ids are prefixed: 'cct-', 'geocode-', 'erf-direct-', 'area-code-', 'wcgp-'
 *   - Caches property details under the 'properties' cache namespace
 *   - ErfRecord inline interface deprecated in favor of ParcelRecord from
 *     domain.ts; kept as type alias so existing call sites compile.
 *   - Enhanced searchSuggestions with CADASTRE_PARCELS_STORE lookup and robust
 *     TAG_VALUE/Town_name/address fallback mapping without undefined strings.
 *   - Added CADASTRE_PARCELS_STORE fixture resolution in fetchErfDetails for wcgp- IDs.
 *   - 2026-09-16 perf: modular @turf/centroid replaces the @turf/turf barrel
 *     (zero call-site changes via `turf` shim).
 *   - 2026-09-21 (P0-2): formatSg26Code(erf) without suburb-as-allotment misuse.
 *   - 2026-09-22 (swarm P0): corrected stale (0,0)-default agent note; toValidGeoPoint() returns null per guards.
 *
 * AI AGENT NOTES:
 *   - Parsing is defensive; toValidGeoPoint() returns null for Null Island / out-of-range / NaN (never defaults to (0,0)).
 *   - Do NOT re-declare ErfRecord inline — import ParcelRecord from domain.ts.
 * ============================================================
 */
import { getDocs, getDoc } from '@/lib/safeFirestore';
import { useState, useCallback, useRef, useEffect } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { collection, query, where, doc } from 'firebase/firestore';
import { db } from '@/lib/firebase';
// Modular @turf import (tree-shaken): same v7 centroid the @turf/turf barrel
// re-exports; keeps the monolith out of the initial MapPage bundle (TBT).
import centroid from '@turf/centroid';

const turf = { centroid };
import {
  searchCCTParcels,
  queryCCTParcelsByCoords,
  getLiveErfRecordById,
  CADASTRE_PARCELS_STORE,
} from '@/source_connectors/cctOpenDataClient';
import { appCacheService } from '@/services/appCacheService';
import {
  searchOfflineCadastre,
  getOfflineRecordById,
  getOfflineGeometry,
  startProgressiveHydration,
  hydrateLiveCadastreRecords,
  geoJsonFeaturesToCadastreSeeds,
  isOfflineRecordStale,
  isSyntheticSeedHydrationAllowed,
  OfflineCadastreRecordProvenance,
  type OfflineParcelMetadata,
  type OfflineParcelGeometry,
  type CadastreSeedInput,
} from '@/services/offlineCadastreService';
import { isAbortError } from '@/utils/apiConfig';
import {
  parseErfQuery,
  searchMunicipalAreas,
  generateSyntheticErfRecord,
} from '@/utils/capeTownMunicipalSearch';
import {
  parseCoordinateQuery,
  type ParsedCoordinateValid,
} from '@/utils/coordinateParser';
import type { ParcelRecord, LngLatTuple } from '@/types/domain';
import { isValidLngLat, formatSg26Code } from '@/types/domain';

export type { ParcelRecord, ParcelId, ErfId } from '@/types/domain';

type InstantParcelRecord = ParcelRecord & {
  _isInstantCadastre?: boolean;
  isOffline?: boolean;
  recordProvenance?: OfflineCadastreRecordProvenance;
  syncedAt?: number | string;
  isStale?: boolean;
};

interface CCTFeatureProperties {
  OBJECTID?: string | number;
  ERF_NMBR?: string;
  PRTY_NMBR?: string;
  ERF_NO?: string;
  erf_number?: string;
  TAG_VALUE?: string;
  ALLOTMENT_AREA?: string;
  ADRS_STRT_NAME?: string;
  ADRS_STRT_NO?: string | number;
  ADRS_SBRB?: string;
  address?: string;
  STR_NAME?: string;
  ADR_NO?: string | number;
  LU_STR_NAME_TYPE?: string;
  OFC_SBRB_NAME?: string;
  Town_name?: string;
  MUNICNAME?: string;
  ZONING?: string;
  zoning?: string;
  SG26_CODE?: string;
  [key: string]: unknown;
}

type CCTSearchFeature = GeoJSON.Feature<GeoJSON.Geometry, CCTFeatureProperties>;

/** Normalize and guard coordinates; returns null for Null Island / out-of-range / NaN. */
function toValidGeoPoint(lng: number, lat: number): { lat: number; lng: number } | null {
  const coords: LngLatTuple = [lng, lat];
  if (!isValidLngLat(coords)) return null;
  return { lat, lng };
}

function isBrowserOnline(): boolean {
  if (typeof navigator === 'undefined') return true;
  return navigator.onLine !== false;
}

function buildCoordinatePinRecord(parsed: ParsedCoordinateValid): ParcelRecord {
  const coordId = `coord-pin-${parsed.lng.toFixed(6)}-${parsed.lat.toFixed(6)}`;
  const formatLabel =
    parsed.format === 'lo19' ? 'Lo19' : parsed.format === 'dms' ? 'DMS' : 'WGS84';
  const addressText = parsed.lo19
    ? `WGS84 ${parsed.formattedWgs84} · ${parsed.lo19.formatted}`
    : `WGS84 ${parsed.formattedWgs84}`;

  return {
    id: coordId,
    erfNumber: 'Coordinate Pin',
    allotmentArea: `${formatLabel} Coordinate`,
    municipality: 'City of Cape Town',
    address: addressText,
    center: { lat: parsed.lat, lng: parsed.lng },
    status: 'coordinate',
    geometry: {
      type: 'Point',
      coordinates: [parsed.lng, parsed.lat],
    },
    properties: {
      isCoordinatePin: true,
      coordinateFormat: parsed.format,
      formattedWgs84: parsed.formattedWgs84,
      formattedWgs84Hemisphere: parsed.formattedWgs84Hemisphere,
      lo19: parsed.lo19,
      rawInput: parsed.rawInput,
      rawQuery: parsed.rawInput.trim(),
      lng: parsed.lng,
      lat: parsed.lat,
    },
  };
}

function mapCctFeaturesToParcelRecords(
  features: CCTSearchFeature[],
  fallbackErfHint?: string,
): ParcelRecord[] {
  return (features
    .map((f: CCTSearchFeature) => {
      const props = f.properties || {};
      let lat = 0;
      let lng = 0;
      const centerFeature = f.geometry ? turf.centroid(f) : null;
      if (centerFeature) {
        lng = centerFeature.geometry.coordinates[0];
        lat = centerFeature.geometry.coordinates[1];
      } else if (f.geometry?.type === 'Polygon') {
        lng = f.geometry.coordinates[0][0][0];
        lat = f.geometry.coordinates[0][0][1];
      } else if (f.geometry?.type === 'MultiPolygon') {
        lng = f.geometry.coordinates[0][0][0][0];
        lat = f.geometry.coordinates[0][0][0][1];
      }
      const valid = toValidGeoPoint(lng, lat);
      if (!valid) return null;

      let formattedAddress: string | null = null;
      if (props.ADRS_STRT_NAME) {
        if (props.ADRS_STRT_NAME.includes(',')) {
          formattedAddress = props.ADRS_STRT_NAME;
        } else {
          const num = props.ADRS_STRT_NO ? `${props.ADRS_STRT_NO} ` : '';
          const suburb = props.ADRS_SBRB ? `, ${props.ADRS_SBRB}` : '';
          formattedAddress = `${num}${props.ADRS_STRT_NAME}${suburb}`.trim();
        }
      } else if (props.address) {
        formattedAddress = props.address;
      } else if (props.STR_NAME) {
        const num = props.ADR_NO ? `${props.ADR_NO} ` : '';
        const type = props.LU_STR_NAME_TYPE ? ` ${props.LU_STR_NAME_TYPE}` : '';
        const suburb = props.OFC_SBRB_NAME ? `, ${props.OFC_SBRB_NAME}` : '';
        formattedAddress = `${num}${props.STR_NAME}${type}${suburb}`.trim();
      }

      const fallbackErf = fallbackErfHint || (props.OBJECTID ? String(props.OBJECTID) : 'Unknown');
      const erfNumber =
        props.TAG_VALUE || props.ERF_NO || props.ERF_NMBR || props.PRTY_NMBR || props.erf_number || fallbackErf;
      const suburbName =
        props.ADRS_SBRB || props.OFC_SBRB_NAME || props.Town_name || props.ALLOTMENT_AREA || 'Cape Town';

      const rawSg26 = props.SG26_CODE;
      const isValidSg26 = typeof rawSg26 === 'string' && rawSg26.length === 26;
      const cctSg26 = isValidSg26
        ? rawSg26
        : erfNumber && erfNumber !== 'Unknown'
          ? formatSg26Code(erfNumber, suburbName)
          : undefined;

      const areaSqm =
        typeof props.Shape__Area === 'number' && props.Shape__Area > 0
          ? props.Shape__Area
          : undefined;

      return {
        id: `cct-${props.OBJECTID}`,
        erfNumber,
        allotmentArea:
          props.Town_name ||
          props.ALLOTMENT_AREA ||
          props.OFC_SBRB_NAME ||
          props.ADRS_SBRB ||
          props.MUNICNAME ||
          'City of Cape Town',
        suburb: suburbName,
        address: formattedAddress,
        center: valid,
        status: 'live',
        zoning: props.ZONING || props.zoning || 'Not available from source',
        areaSqm,
        sg26Code: cctSg26,
        properties: props,
        geometry: f.geometry,
        parcelFeature: f,
      };
    })
    .filter(Boolean) as ParcelRecord[]);
}

function combineAbortSignals(
  internalController: AbortController,
  callerSignal?: AbortSignal,
): { signal: AbortSignal; cleanup: () => void } {
  if (!callerSignal) {
    return { signal: internalController.signal, cleanup: () => {} };
  }

  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.any === 'function') {
    try {
      return {
        signal: AbortSignal.any([internalController.signal, callerSignal]),
        cleanup: () => {},
      };
    } catch {
      // Fall back to listener bridging if signals cannot be combined natively
    }
  }

  const onCallerAbort = () => {
    internalController.abort(callerSignal.reason);
  };

  if (callerSignal.aborted) {
    internalController.abort(callerSignal.reason);
  } else {
    callerSignal.addEventListener('abort', onCallerAbort, { once: true });
  }

  return {
    signal: internalController.signal,
    cleanup: () => callerSignal.removeEventListener('abort', onCallerAbort),
  };
}

function finalizeSuggestions(
  records: ParcelRecord[],
  activeCenter?: { lat: number; lng: number },
): ParcelRecord[] {
  // Final EPSG guard: remove any remaining Null Island / out-of-range entries
  const validRecords = records.filter((r) => {
    if (!r.center) return false;
    return isValidLngLat([r.center.lng, r.center.lat] as LngLatTuple);
  });

  // Deduplicate by ID and Erf number preserving highest priority hits
  const seenIds = new Set<string>();
  const seenErfs = new Set<string>();
  const deduped = validRecords.filter((r) => {
    if (!r.id || seenIds.has(r.id)) return false;
    if (r.erfNumber && seenErfs.has(r.erfNumber.toLowerCase())) return false;
    seenIds.add(r.id);
    if (r.erfNumber) seenErfs.add(r.erfNumber.toLowerCase());
    return true;
  });

  if (activeCenter) {
    deduped.sort((a, b) => {
      const aLive = a.status === 'live' ? 1 : 0;
      const bLive = b.status === 'live' ? 1 : 0;
      if (aLive !== bLive) return bLive - aLive;
      const aInstant = (a as InstantParcelRecord)._isInstantCadastre ? 1 : 0;
      const bInstant = (b as InstantParcelRecord)._isInstantCadastre ? 1 : 0;
      if (aInstant !== bInstant) return bInstant - aInstant;
      // Preserve relative score ranking for instant cadastre records
      if (aInstant === 1 && bInstant === 1) return 0;
      const da = (a.center.lat - activeCenter.lat) ** 2 + (a.center.lng - activeCenter.lng) ** 2;
      const db = (b.center.lat - activeCenter.lat) ** 2 + (b.center.lng - activeCenter.lng) ** 2;
      return da - db;
    });
  }

  return deduped;
}

function buildOfflineParcelRecord(
  offlineRecord: OfflineParcelMetadata,
  offlineGeom: OfflineParcelGeometry | null
): ParcelRecord | null {
  const validCenter = toValidGeoPoint(offlineRecord.center.lng, offlineRecord.center.lat);
  if (!validCenter) return null;

  const isLiveSynced =
    offlineRecord.recordProvenance === OfflineCadastreRecordProvenance.LIVE_SYNCED_CACHE;
  const isSynthetic =
    offlineRecord.recordProvenance === OfflineCadastreRecordProvenance.SYNTHETIC_SEED;
  if (!isLiveSynced && !isSynthetic) {
    return null;
  }
  const isStale = isOfflineRecordStale(offlineRecord);
  const fallbackPolygon: GeoJSON.Polygon = {
    type: 'Polygon',
    coordinates: [[
      [offlineRecord.center.lng - 0.0003, offlineRecord.center.lat - 0.0003],
      [offlineRecord.center.lng + 0.0003, offlineRecord.center.lat - 0.0003],
      [offlineRecord.center.lng + 0.0003, offlineRecord.center.lat + 0.0003],
      [offlineRecord.center.lng - 0.0003, offlineRecord.center.lat + 0.0003],
      [offlineRecord.center.lng - 0.0003, offlineRecord.center.lat - 0.0003]
    ]],
  };
  const geometry: GeoJSON.Geometry = offlineGeom
    ? ({ type: offlineGeom.type, coordinates: offlineGeom.coordinates } as GeoJSON.Geometry)
    : fallbackPolygon;

  const record: InstantParcelRecord = {
    id: offlineRecord.id,
    erfNumber: offlineRecord.erfNumber,
    allotmentArea: offlineRecord.allotmentArea,
    suburb: offlineRecord.suburb,
    municipality: offlineRecord.municipality,
    address: offlineRecord.address,
    center: validCenter,
    // Never assign statutory_verified to synthetic seeds or offline cached entries;
    // only verified LIVE_SYNCED_CACHE records may be labeled cached_offline.
    status: isLiveSynced ? ('cached_offline' as const) : ('demo' as const),
    zoning: offlineRecord.zoningDescription || offlineRecord.zoningCode,
    lastValuation: offlineRecord.valuationZar,
    areaSqm: offlineRecord.extentM2,
    geometry,
    parcelFeature: {
      type: 'Feature',
      id: offlineRecord.objectId || offlineRecord.id,
      geometry,
      properties: {
        OBJECTID: typeof offlineRecord.objectId === 'number' ? offlineRecord.objectId : 0,
        TAG_VALUE: offlineRecord.erfNumber,
        Town_name: offlineRecord.suburb,
        MUNICNAME: offlineRecord.municipality,
        ZONING: offlineRecord.zoningDescription || offlineRecord.zoningCode,
        ADRS_STRT_NAME: offlineRecord.address,
        MARKET_VALUATION: offlineRecord.valuationZar,
        recordProvenance: offlineRecord.recordProvenance,
        syncedAt: offlineRecord.syncedAt,
        isStale,
      }
    },
    properties: {
      isOfflineCadastre: true,
      shardKey: offlineRecord.shardKey,
      recordProvenance: offlineRecord.recordProvenance,
      syncedAt: offlineRecord.syncedAt,
      isStale,
    },
    recordProvenance: offlineRecord.recordProvenance,
    syncedAt: offlineRecord.syncedAt,
    isStale,
    _isInstantCadastre: isLiveSynced,
    isOffline: true
  };
  return record;
}

function parcelRecordToLiveSeed(record: ParcelRecord): CadastreSeedInput | null {
  if (!record || !record.center) return null;
  const status = String((record as { status?: unknown }).status ?? '').toLowerCase();
  if (
    status === 'demo' ||
    status === 'cached_offline' ||
    status === 'geocode' ||
    status === 'municipal_area' ||
    status === 'coordinate' ||
    status === 'coordinate_pin'
  ) {
    return null;
  }
  const lng = Number(record.center.lng);
  const lat = Number(record.center.lat);
  const valid = toValidGeoPoint(lng, lat);
  if (!valid) return null;

  const erfNumber = String(record.erfNumber || '').trim();
  if (!erfNumber || erfNumber === 'Unknown' || erfNumber === 'Unknown ERF') return null;

  const suburb = String(record.suburb || record.allotmentArea || 'Cape Town').trim() || 'Cape Town';
  const address =
    typeof record.address === 'string' && record.address.trim()
      ? record.address.trim()
      : `Erf ${erfNumber}, ${suburb}`;
  const geom = record.geometry as { type?: string; coordinates?: unknown } | undefined;
  const coordinates =
    (geom?.type === 'Polygon' || geom?.type === 'MultiPolygon') && Array.isArray(geom.coordinates)
      ? (geom.coordinates as number[][][] | number[][][][])
      : undefined;

  return {
    id: record.id,
    objectId: typeof (record as { objectId?: unknown }).objectId === 'number'
      ? (record as { objectId?: number }).objectId
      : undefined,
    erfNumber,
    suburb,
    allotmentArea: record.allotmentArea || suburb,
    municipality: record.municipality || 'City of Cape Town',
    address,
    zoningCode: String(record.zoning || 'Unspecified'),
    zoningDescription: typeof record.zoning === 'string' ? record.zoning : undefined,
    valuationZar: typeof record.lastValuation === 'number' ? record.lastValuation : undefined,
    extentM2: typeof record.areaSqm === 'number' ? record.areaSqm : undefined,
    center: { lng: valid.lng, lat: valid.lat },
    coordinates,
    recordProvenance: OfflineCadastreRecordProvenance.LIVE_SYNCED_CACHE,
    syncedAt: Date.now(),
  };
}

export function useErfSearch() {
  const [results, setResults] = useState<ParcelRecord[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Guests can search the offline cadastre but never the address-geocode proxy,
  // which is authenticated by design (geocodeRoutes.ts). Tell them which half of
  // search they lost instead of silently dropping address matches.
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [coordinateError, setCoordinateError] = useState<string | null>(null);
  const { user } = useAuth();
  const lastMapCenterRef = useRef<{ lat: number; lng: number } | null>(null);
  const suggestionsSeqRef = useRef(0);
  const activeSearchAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    startProgressiveHydration();
    return () => {
      suggestionsSeqRef.current += 1;
      activeSearchAbortRef.current?.abort();
      activeSearchAbortRef.current = null;
    };
  }, []);

  /**
   * Fetches the absolute latest full data for a single ERF by its ID with live-first
   * resolution when online and synced offline cache fallback when offline or unreachable.
   */
  const fetchErfDetails = async (erfId: string): Promise<ParcelRecord | null> => {
    setIsSearching(true);
    setError(null);
    try {
      const online = isBrowserOnline();

      // 1. Check local session property cache (skip demo/stale offline entries when online)
      const cachedProperty = await appCacheService.get<ParcelRecord>('properties', erfId);
      if (cachedProperty) {
        const cachedAny = cachedProperty as Record<string, unknown>;
        const isSyntheticOrOffline =
          cachedAny.status === 'demo' ||
          cachedAny.status === 'cached_offline' ||
          cachedAny.isOffline === true ||
          cachedAny.recordProvenance === OfflineCadastreRecordProvenance.SYNTHETIC_SEED;
        if (!online || !isSyntheticOrOffline) {
          return cachedProperty;
        }
      }

      const resolveFromSyncedOfflineCache = async (): Promise<ParcelRecord | null> => {
        const offlineRecord = await getOfflineRecordById(erfId);
        if (!offlineRecord) return null;
        const offlineGeom = await getOfflineGeometry(offlineRecord.id);
        return buildOfflineParcelRecord(offlineRecord, offlineGeom);
      };

      // When offline, resolve directly from synced offline cadastre cache
      if (!online) {
        const offlineResolved = await resolveFromSyncedOfflineCache();
        if (offlineResolved) return offlineResolved;
        return cachedProperty ?? null;
      }

      let result: ParcelRecord | null = null;
      if (erfId.startsWith('erf-direct-')) {
        const cachedInSearchResults = results.find(r => r.id === erfId);
        if (cachedInSearchResults) return cachedInSearchResults;
        const erfNum = erfId.replace('erf-direct-', '');
        return generateSyntheticErfRecord(erfNum);
      }
      if (erfId.startsWith('geocode-') || erfId.startsWith('coord-')) {
        const cachedInSearchResults = results.find(r => r.id === erfId);
        if (cachedInSearchResults) return cachedInSearchResults;
        return null;
      }

      // Live-first resolution for cct-*, wcgp-*, cadastre-*, and Firestore document IDs
      if (erfId.startsWith('cct-')) {
        const objectId = erfId.replace('cct-', '');
        result = await getLiveErfRecordById(objectId, { allowFallback: false });
      } else if (erfId.startsWith('wcgp-') || erfId.startsWith('cadastre-')) {
        const rawNumericId = erfId.replace(/^(wcgp|cadastre)-/, '');
        if (/^\d+$/.test(rawNumericId)) {
          result = await getLiveErfRecordById(rawNumericId, { allowFallback: false });
        }
        if (!result) {
          try {
            const erfRef = doc(db, 'erfs', erfId);
            const snap = await getDoc(erfRef);
            if (snap && snap.exists()) {
              result = { id: snap.id, ...snap.data() } as ParcelRecord;
            }
          } catch (firestoreErr) {
            console.warn('[useErfSearch] Firestore getDoc unavailable for legacy ID:', firestoreErr);
          }
        }
        if (!result && isSyntheticSeedHydrationAllowed()) {
          const p = CADASTRE_PARCELS_STORE.find(x => x.id === erfId);
          if (p) {
            const valid = toValidGeoPoint(p.center.lng, p.center.lat);
            if (valid) {
              result = {
                id: p.id,
                erfNumber: p.erfNumber,
                allotmentArea: p.suburb,
                address: p.address,
                center: valid,
                status: 'demo' as const,
                zoning: p.zoningDescription,
                geometry: { type: 'Polygon', coordinates: p.coordinates },
                parcelFeature: {
                  type: 'Feature',
                  id: p.objectId,
                  geometry: { type: 'Polygon', coordinates: p.coordinates },
                  properties: {
                    OBJECTID: p.objectId,
                    TAG_VALUE: p.erfNumber,
                    Town_name: p.suburb,
                    MUNICNAME: p.municipality,
                    ZONING: p.zoningDescription,
                    ADRS_STRT_NAME: p.address,
                    MARKET_VALUATION: p.valuationZar,
                    recordProvenance: OfflineCadastreRecordProvenance.SYNTHETIC_SEED,
                  }
                }
              };
            }
          }
        }
      } else if (erfId.startsWith('MOCK-')) {
        const cachedInSearchResults = results.find(r => r.id === erfId);
        if (cachedInSearchResults) return cachedInSearchResults;
        if (isSyntheticSeedHydrationAllowed()) {
          result = {
            id: erfId,
            erfNumber: '1029',
            allotmentArea: 'Cafda Village',
            address: '5 Retreat Road, Cafda Village, Cape Town',
            suburb: 'Cafda Village',
            municipality: 'City of Cape Town',
            zoning: 'SR1',
            status: 'demo',
            lastValuation: 1850000,
            areaSqm: 540,
            center: { lat: -34.0547, lng: 18.4877 },
            properties: {
              ERF_NO: '1029',
              ALLOT_AREA: 'Cafda Village',
              ZONING: 'SR1',
              RATE_CODE: 'RES',
              LAST_VAL: 1850000,
              recordProvenance: OfflineCadastreRecordProvenance.SYNTHETIC_SEED,
            }
          };
        }
      } else {
        try {
          const erfRef = doc(db, 'erfs', erfId);
          const snap = await getDoc(erfRef);
          if (snap && snap.exists()) {
            result = { id: snap.id, ...snap.data() } as ParcelRecord;
          }
        } catch (firestoreErr) {
          console.warn("[useErfSearch] Firestore getDoc unavailable, checking local results:", firestoreErr);
          const cachedInSearchResults = results.find(r => r.id === erfId);
          if (cachedInSearchResults) return cachedInSearchResults;
        }
      }

      // 2. Write-through hydrate validated live response into IndexedDB & session cache
      if (result) {
        const liveSeed = parcelRecordToLiveSeed(result);
        if (liveSeed) {
          void hydrateLiveCadastreRecords([liveSeed], {
            shardKey: 'erf-detail-lookup',
            suburb: liveSeed.suburb,
          }).catch(() => {});
        }
        await appCacheService.set('properties', erfId, result);
        return result;
      }

      // 3. Fallback to synced offline cadastre store if live lookup yielded no result
      const offlineFallback = await resolveFromSyncedOfflineCache();
      if (offlineFallback) {
        return offlineFallback;
      }

      return null;
    } catch (err: unknown) {
      console.error("Fetch details failed:", err);
      setError(err instanceof Error && err.message ? err.message : "Failed to load ERF details.");
      return null;
    } finally {
      setIsSearching(false);
    }
  };

  const searchByErfNumber = async (erfNumber: string, allotmentArea?: string) => {
    if (!erfNumber) {
      setResults([]);
      return;
    }

    setIsSearching(true);
    setError(null);

    try {
       // Prioritize live open data layer search
       const liveData = await searchCCTParcels(erfNumber);
       if (liveData && liveData.features) {
          const parsed = (liveData.features.map((f: CCTSearchFeature) => {
             const props = f.properties || {};
             let lat = 0, lng = 0;
             const centroid = f.geometry ? turf.centroid(f) : null;
             if (centroid) {
               lng = centroid.geometry.coordinates[0];
               lat = centroid.geometry.coordinates[1];
             } else if (f.geometry?.type === 'Polygon') {
               lng = f.geometry.coordinates[0][0][0];
               lat = f.geometry.coordinates[0][0][1];
             }
             // EPSG:4326 guard — reject Null Island / out-of-range before emitting
             const valid = toValidGeoPoint(lng, lat);
             if (!valid) return null;
             return {
                id: `cct-${props.OBJECTID}`,
                erfNumber: props.ERF_NMBR || props.PRTY_NMBR || 'Unknown',
                allotmentArea: props.ALLOTMENT_AREA || 'City of Cape Town',
                address: props.ADRS_STRT_NAME ? `${props.ADRS_STRT_NO} ${props.ADRS_STRT_NAME}, ${props.ADRS_SBRB}` : null,
                center: valid,
                status: 'live',
                zoning: props.ZONING || 'Not available from source',
                geometry: f.geometry,
                parcelFeature: f
             };
          }).filter(Boolean) as ParcelRecord[]);
          const liveSeeds = geoJsonFeaturesToCadastreSeeds(liveData.features);
          if (liveSeeds.length > 0) {
            void hydrateLiveCadastreRecords(liveSeeds, { shardKey: 'erf-search' }).catch(() => {});
          }
          setResults(parsed);
          return;
       }

      // Fallback to local FB if needed
      let q = query(
        collection(db, 'erfs'),
        where('erfNumber', '==', erfNumber)
      );

      if (allotmentArea) {
        q = query(q, where('allotmentArea', '==', allotmentArea));
      }

      const snap = await getDocs(q);
      const data = snap.docs.map(doc => ({ id: doc.id, ...doc.data() } as ParcelRecord));
      setResults(data);
    } catch (err: unknown) {
      console.error("Search failed:", err);
      setError(err instanceof Error && err.message ? err.message : "Search operation failed.");
    } finally {
      setIsSearching(false);
    }
  };

  // Live prefix search for suggestions
  const searchSuggestions = useCallback(async (
    searchTerm: string,
    mapCenter?: { lat: number; lng: number },
    options?: { signal?: AbortSignal } | AbortSignal,
  ) => {
    const callerSignal: AbortSignal | undefined =
      options && typeof options === 'object' && 'aborted' in options
        ? (options as AbortSignal)
        : (options as { signal?: AbortSignal } | undefined)?.signal;

    // Abort any previously active suggestion fetch immediately
    activeSearchAbortRef.current?.abort();
    activeSearchAbortRef.current = null;

    const seq = ++suggestionsSeqRef.current;
    if (callerSignal?.aborted) return;

    if (searchTerm.length < 2) {
      setResults((prev) => (prev.length === 0 ? prev : []));
      setAuthNotice((prev) => (prev === null ? prev : null));
      setCoordinateError((prev) => (prev === null ? prev : null));
      setIsSearching((prev) => (prev === false ? prev : false));
      return;
    }

    const internalController = new AbortController();
    activeSearchAbortRef.current = internalController;
    const { signal, cleanup: cleanupCombinedSignal } = combineAbortSignals(
      internalController,
      callerSignal,
    );

    const isStale = () => Boolean(signal.aborted) || seq !== suggestionsSeqRef.current;

    if (isStale()) {
      cleanupCombinedSignal();
      if (activeSearchAbortRef.current === internalController) {
        activeSearchAbortRef.current = null;
      }
      return;
    }

    // 0. Client-side coordinate parsing runs FIRST (0ms, no auth required, skips /api/geocode/forward)
    const parsedCoord = parseCoordinateQuery(searchTerm);
    if (parsedCoord.kind === 'invalid') {
      setResults((prev) => (prev.length === 0 ? prev : []));
      setAuthNotice((prev) => (prev === null ? prev : null));
      setCoordinateError(parsedCoord.message);
      setError(null);
      setIsSearching(false);
      cleanupCombinedSignal();
      if (activeSearchAbortRef.current === internalController) {
        activeSearchAbortRef.current = null;
      }
      return;
    }

    if (parsedCoord.kind === 'valid') {
      setAuthNotice((prev) => (prev === null ? prev : null));
      setCoordinateError((prev) => (prev === null ? prev : null));
      setError(null);

      const coordRecord = buildCoordinatePinRecord(parsedCoord);
      setResults([coordRecord]);

      const online = isBrowserOnline();
      if (!online) {
        setIsSearching(false);
        cleanupCombinedSignal();
        if (activeSearchAbortRef.current === internalController) {
          activeSearchAbortRef.current = null;
        }
        return;
      }

      setIsSearching(true);
      try {
        const parcelData = await queryCCTParcelsByCoords(parsedCoord.lng, parsedCoord.lat, {
          signal,
        });
        if (isStale()) return;

        if (parcelData && Array.isArray(parcelData.features) && parcelData.features.length > 0) {
          const liveSeeds = geoJsonFeaturesToCadastreSeeds(parcelData.features);
          if (liveSeeds.length > 0) {
            void hydrateLiveCadastreRecords(liveSeeds, {
              shardKey: 'search-coordinate-lookup',
            }).catch(() => {});
          }
          const liveParcels = mapCctFeaturesToParcelRecords(
            parcelData.features as CCTSearchFeature[],
          );
          if (isStale()) return;
          if (liveParcels.length > 0) {
            setResults([...liveParcels, coordRecord]);
          }
        }
      } catch (coordErr) {
        if (isAbortError(coordErr) || isStale()) return;
        console.warn('[useErfSearch] Coordinate parcel lookup fallback:', coordErr);
      } finally {
        cleanupCombinedSignal();
        if (activeSearchAbortRef.current === internalController) {
          activeSearchAbortRef.current = null;
        }
        if (!isStale()) {
          setIsSearching(false);
        }
      }
      return;
    }

    setCoordinateError((prev) => (prev === null ? prev : null));
    setIsSearching(true);
    setError(null);

    try {
      const online = isBrowserOnline();
      const erfQueryMatch = parseErfQuery(searchTerm);

      let activeCenter = mapCenter;
      if (mapCenter) {
        if (lastMapCenterRef.current) {
          const latDiff = Math.abs(mapCenter.lat - lastMapCenterRef.current.lat);
          const lngDiff = Math.abs(mapCenter.lng - lastMapCenterRef.current.lng);
          if (latDiff < 0.00001 && lngDiff < 0.00001) {
            activeCenter = lastMapCenterRef.current;
          } else {
            lastMapCenterRef.current = mapCenter;
          }
        } else {
          lastMapCenterRef.current = mapCenter;
        }
      }

      // 1. Start live CCT open data parcel lookup immediately when online (do not await before local hits)
      const cctPromise: Promise<ParcelRecord[]> = online
        ? (async () => {
            try {
              const liveData = await searchCCTParcels(searchTerm, { signal });
              if (isStale()) return [];
              if (liveData && liveData.features && liveData.features.length > 0) {
                const liveSeeds = geoJsonFeaturesToCadastreSeeds(liveData.features);
                if (liveSeeds.length > 0) {
                  void hydrateLiveCadastreRecords(liveSeeds, { shardKey: 'search-suggestions' }).catch(() => {});
                }
                return liveData.features
                  .map((f: CCTSearchFeature) => {
                    const props = f.properties || {};
                    let lat = 0, lng = 0;
                    const centroid = f.geometry ? turf.centroid(f) : null;
                    if (centroid) {
                      lng = centroid.geometry.coordinates[0];
                      lat = centroid.geometry.coordinates[1];
                    } else if (f.geometry?.type === 'Polygon') {
                      lng = f.geometry.coordinates[0][0][0];
                      lat = f.geometry.coordinates[0][0][1];
                    } else if (f.geometry?.type === 'MultiPolygon') {
                      lng = f.geometry.coordinates[0][0][0][0];
                      lat = f.geometry.coordinates[0][0][0][1];
                    }
                    const valid = toValidGeoPoint(lng, lat);
                    if (!valid) return null;

                    // Robust address formatting without "undefined"
                    let formattedAddress: string | null = null;
                    if (props.ADRS_STRT_NAME) {
                      if (props.ADRS_STRT_NAME.includes(',')) {
                        formattedAddress = props.ADRS_STRT_NAME;
                      } else {
                        const num = props.ADRS_STRT_NO ? `${props.ADRS_STRT_NO} ` : '';
                        const suburb = props.ADRS_SBRB ? `, ${props.ADRS_SBRB}` : '';
                        formattedAddress = `${num}${props.ADRS_STRT_NAME}${suburb}`.trim();
                      }
                    } else if (props.address) {
                      formattedAddress = props.address;
                    } else if (props.STR_NAME) {
                      const num = props.ADR_NO ? `${props.ADR_NO} ` : '';
                      const type = props.LU_STR_NAME_TYPE ? ` ${props.LU_STR_NAME_TYPE}` : '';
                      const suburb = props.OFC_SBRB_NAME ? `, ${props.OFC_SBRB_NAME}` : '';
                      formattedAddress = `${num}${props.STR_NAME}${type}${suburb}`.trim();
                    }

                    const fallbackErf = erfQueryMatch?.erfNum || (props.OBJECTID ? String(props.OBJECTID) : 'Unknown');
                    const erfNumber = props.TAG_VALUE || props.ERF_NO || props.ERF_NMBR || props.PRTY_NMBR || props.erf_number || fallbackErf;
                    const suburbName = props.ADRS_SBRB || props.OFC_SBRB_NAME || props.Town_name || props.ALLOTMENT_AREA || 'Cape Town';

                    const rawSg26 = props.SG26_CODE;
                    const isValidSg26 = typeof rawSg26 === 'string' && rawSg26.length === 26;
                    const cctSg26 = isValidSg26
                      ? rawSg26
                      : (erfNumber && erfNumber !== 'Unknown' ? formatSg26Code(erfNumber, suburbName) : undefined);

                    return {
                      id: `cct-${props.OBJECTID}`,
                      erfNumber,
                      allotmentArea: props.Town_name || props.ALLOTMENT_AREA || props.OFC_SBRB_NAME || props.ADRS_SBRB || props.MUNICNAME || 'City of Cape Town',
                      suburb: suburbName,
                      address: formattedAddress,
                      center: valid,
                      status: 'live',
                      zoning: props.ZONING || props.zoning || 'Not available from source',
                      sg26Code: cctSg26,
                      properties: props,
                      geometry: f.geometry,
                      parcelFeature: f
                    };
                  })
                  .filter(Boolean) as ParcelRecord[];
              }
              return [];
            } catch (cctErr) {
              if (isAbortError(cctErr) || isStale()) return [];
              console.warn("CCT live search fallback", cctErr);
              return [];
            }
          })()
        : Promise.resolve([]);

      let localRecords: ParcelRecord[] = [];

      // 2. Synced Offline Cadastre Layer lookup (fallback/supplementary, never labeled statutory_verified)
      try {
        const offlineHits = await searchOfflineCadastre(searchTerm, { mapCenter, limit: 6 });
        if (isStale()) return;
        if (offlineHits && offlineHits.length > 0) {
          const offlineRecords: ParcelRecord[] = offlineHits.map(m => {
            const valid = toValidGeoPoint(m.center.lng, m.center.lat);
            if (!valid) return null;
            const rawErf = m.erfNumber || '';
            const sg26Code = rawErf ? formatSg26Code(rawErf) : undefined;
            const isLiveSynced =
              m.recordProvenance === OfflineCadastreRecordProvenance.LIVE_SYNCED_CACHE;
            const isSynthetic =
              m.recordProvenance === OfflineCadastreRecordProvenance.SYNTHETIC_SEED;
            if (!isLiveSynced && !isSynthetic) {
              return null;
            }
            const isStaleRecord = isOfflineRecordStale(m);
            return {
              id: m.id,
              erfNumber: m.erfNumber,
              allotmentArea: m.allotmentArea || m.suburb,
              suburb: m.suburb,
              municipality: m.municipality,
              address: m.address,
              center: valid,
              status: isLiveSynced ? ('cached_offline' as const) : ('demo' as const),
              zoning: m.zoningDescription || m.zoningCode,
              sg26Code,
              lastValuation: m.valuationZar,
              areaSqm: m.extentM2,
              properties: {
                isOfflineCadastre: true,
                shardKey: m.shardKey,
                zoningCode: m.zoningCode,
                SG26_CODE: sg26Code,
                recordProvenance: m.recordProvenance,
                syncedAt: m.syncedAt,
                isStale: isStaleRecord,
              },
              recordProvenance: m.recordProvenance,
              syncedAt: m.syncedAt,
              isStale: isStaleRecord,
              _isInstantCadastre: isLiveSynced,
              isOffline: true
            } as InstantParcelRecord;
          }).filter(Boolean) as ParcelRecord[];

          localRecords = [...localRecords, ...offlineRecords];
        }
      } catch (offlineErr) {
        if (isAbortError(offlineErr) || isStale()) return;
        console.warn('[useErfSearch] Offline cadastre search fallback error:', offlineErr);
      }

      if (isStale()) return;

      // 3. Direct ERF pattern check (e.g., "Erf 1234", "ERF 5432 Sea Point", "99401")
      if (erfQueryMatch) {
        const syntheticRecord = generateSyntheticErfRecord(erfQueryMatch.erfNum, erfQueryMatch.areaHint);
        localRecords.push(syntheticRecord);
      }

      // 4. Municipal area codes & Suburb names check (e.g., "8001", "7530", "Sea Point", "Bellville")
      const matchedAreas = searchMunicipalAreas(searchTerm);
      if (matchedAreas.length > 0) {
        const areaRecords: ParcelRecord[] = matchedAreas.map(area => ({
          id: `area-code-${area.code}`,
          erfNumber: `Postal Area ${area.code}`,
          allotmentArea: `${area.suburb} (${area.region})`,
          address: `${area.suburb}, Cape Town — Code ${area.code}`,
          center: area.center,
          status: 'municipal_area',
          zoning: area.primaryZoning,
          lastValuation: area.avgLandValueZar,
          valuationSource: `CoCT Area Index ${area.code}`,
          municipality: 'City of Cape Town',
          properties: {
            isMunicipalArea: true,
            areaCode: area.code,
            description: area.description,
            bbox: area.bbox,
            zoom: area.zoom
          }
        }));
        localRecords = [...localRecords, ...areaRecords];
      }

      // 5. Tier-2 demo fixtures restricted strictly to explicit demo mode
      if (isSyntheticSeedHydrationAllowed()) {
        const cleanTerm = searchTerm.trim().toLowerCase();
        const matchedTier2 = CADASTRE_PARCELS_STORE.filter(p =>
          p.erfNumber === cleanTerm ||
          (erfQueryMatch && p.erfNumber === erfQueryMatch.erfNum) ||
          p.address.toLowerCase().includes(cleanTerm) ||
          cleanTerm.includes(p.address.toLowerCase()) ||
          p.suburb.toLowerCase().includes(cleanTerm) ||
          (cleanTerm.includes('retreat') && p.address.toLowerCase().includes('retreat'))
        );
        if (matchedTier2.length > 0) {
          const tier2Records = (matchedTier2.map(p => {
            const valid = toValidGeoPoint(p.center.lng, p.center.lat);
            if (!valid) return null;
            const rawErf = p.erfNumber || '';
            const syntheticSg26 = rawErf ? formatSg26Code(rawErf, p.suburb) : undefined;
            return {
              id: p.id,
              erfNumber: p.erfNumber,
              allotmentArea: p.suburb,
              suburb: p.suburb,
              address: p.address,
              center: valid,
              status: 'demo' as const,
              zoning: p.zoningDescription,
              sg26Code: syntheticSg26,
              recordProvenance: OfflineCadastreRecordProvenance.SYNTHETIC_SEED,
              geometry: { type: 'Polygon', coordinates: p.coordinates },
              parcelFeature: {
                type: 'Feature',
                id: p.objectId,
                geometry: { type: 'Polygon', coordinates: p.coordinates },
                properties: {
                  OBJECTID: p.objectId,
                  TAG_VALUE: p.erfNumber,
                  Town_name: p.suburb,
                  MUNICNAME: p.municipality,
                  ZONING: p.zoningDescription,
                  ADRS_STRT_NAME: p.address,
                  MARKET_VALUATION: p.valuationZar,
                  SG26_CODE: syntheticSg26,
                  recordProvenance: OfflineCadastreRecordProvenance.SYNTHETIC_SEED,
                }
              }
            } as InstantParcelRecord;
          }).filter(Boolean) as ParcelRecord[]);
          localRecords = [...localRecords, ...tier2Records];
        }
      }

      if (isStale()) return;

      // Publish finalized local matches immediately while remote lookups continue (keep isSearching true).
      // Skip setResults([]) when there are no local hits so prior suggestions do not flicker.
      const finalizedLocal = finalizeSuggestions(localRecords, activeCenter);
      if (finalizedLocal.length > 0) {
        setResults(finalizedLocal);
      }

      // 6. When online and local matches are fewer than 3, launch geocoding concurrently with live CCT lookup
      const shouldGeocode = online && finalizedLocal.length < 3;
      const geocodePromise: Promise<ParcelRecord[]> = shouldGeocode
        ? (async () => {
            try {
              const { geocodeAddress } = await import('@/services/geocodingService');
              if (isStale()) return [];
              const geocodeResults = await geocodeAddress(searchTerm, { signal });
              if (isStale()) return [];

              if (geocodeResults && geocodeResults.length > 0) {
                return geocodeResults
                  .map((r, i) => {
                    const valid = toValidGeoPoint(r.lng, r.lat);
                    if (!valid) return null;
                    return {
                      id: `geocode-${r.source}-${i}`,
                      erfNumber: 'Address Match',
                      allotmentArea: r.formattedAddress || 'Location Match',
                      address: r.address || r.formattedAddress,
                      center: valid,
                      status: 'geocode'
                    };
                  })
                  .filter(Boolean) as ParcelRecord[];
              }
              return [];
            } catch (geocodeErr) {
              if (isAbortError(geocodeErr) || isStale()) return [];
              console.warn("Geocoding failed during search suggestions", geocodeErr);
              return [];
            }
          })()
        : Promise.resolve([]);

      const [cctSettled, geocodeSettled] = await Promise.allSettled([cctPromise, geocodePromise]);
      if (isStale()) return;

      const cctRecords = cctSettled.status === 'fulfilled' ? cctSettled.value : [];
      const rawGeocodeRecords = geocodeSettled.status === 'fulfilled' ? geocodeSettled.value : [];

      const liveAndLocal = finalizeSuggestions([...cctRecords, ...localRecords], activeCenter);
      const needsGeocodeFallback = liveAndLocal.length < 3;

      if (needsGeocodeFallback) {
        if (!user) {
          setAuthNotice('Sign in to search addresses and places by name.');
        } else {
          setAuthNotice(null);
        }
      } else {
        setAuthNotice((prev) => (prev === null ? prev : null));
      }

      const geocodeRecords = needsGeocodeFallback ? rawGeocodeRecords : [];
      const merged = finalizeSuggestions(
        [...cctRecords, ...localRecords, ...geocodeRecords],
        activeCenter,
      );

      if (isStale()) return;
      setResults(merged);
    } catch (err: unknown) {
      if (isAbortError(err) || isStale()) return;
      console.error("Suggestions failed:", err);
    } finally {
      cleanupCombinedSignal();
      if (activeSearchAbortRef.current === internalController) {
        activeSearchAbortRef.current = null;
      }
      if (!isStale()) {
        setIsSearching(false);
      }
    }
  }, [user]);

  const clearResults = useCallback(() => {
    suggestionsSeqRef.current += 1;
    activeSearchAbortRef.current?.abort();
    activeSearchAbortRef.current = null;
    setResults((prev) => (prev.length === 0 ? prev : []));
    setAuthNotice((prev) => (prev === null ? prev : null));
    setCoordinateError((prev) => (prev === null ? prev : null));
    setIsSearching((prev) => (prev === false ? prev : false));
  }, []);

  return {
    results,
    isSearching,
    error,
    authNotice,
    coordinateError,
    searchByErfNumber,
    searchSuggestions,
    clearResults,
    fetchErfDetails,
  };
}
