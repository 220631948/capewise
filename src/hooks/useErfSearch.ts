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
 *   - ErfRecord (deprecated alias -> ParcelRecord for backward compat)
 *   - ParcelRecord, ErfId, ParcelId (canonical, re-exported from domain.ts)
 *   - useErfSearch()
 *   - searchByErfNumber, searchSuggestions, clearResults, fetchErfDetails
 *
 * DEPENDENCIES:
 *   - @turf/turf (centroid)
 *   - @/services/offlineCadastreService (searchOfflineCadastre, getOfflineRecordById, getOfflineGeometry, startProgressiveHydration)
 *   - @/source_connectors/cctOpenDataClient (searchCCTParcels, getLiveErfRecordById, CADASTRE_PARCELS_STORE)
 *   - @/services/appCacheService, @/services/geocodingService (dynamic import)
 *   - @/utils/capeTownMunicipalSearch
 *   - @/lib/safeFirestore, @/lib/firebase
 *   - @/types/domain (ParcelRecord, ParcelId, ErfId — canonical)
 *
 * DATA FLOW:
 *   Input:
 *     erfNumber / searchTerm / mapCenter; erfId for details
 *   Output:
 *     results: ParcelRecord[] (aliased as ErfRecord[] for compat), isSearching, error
 *
 * CHANGE NOTES:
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
 *   - 2026-09-27: Removed fabricated values from the two live CCT mapping blocks.
 *     searchByErfNumber no longer falls back to 'Unknown' for a missing erf, no
 *     longer renders SUB_CNCL_NMBR (a subcouncil identifier) as the allotment
 *     area, and now builds the address as ADR_NO + ADR_NO_SFX + STR_NAME +
 *     LU_STR_NAME_TYPE + OFC_SBRB_NAME — the previous builder dropped the house
 *     number entirely and ordered the street type before the street name. Both
 *     blocks now read the connector's __source / __liveStatus stamps and set
 *     status 'live' only for 'coc-live'. Area comes from Shape__Area via
 *     areaSqm with a formatted label, never from a suburb name.
 *     searchSuggestions no longer uses OBJECTID as an erf fallback (OBJECTID is
 *     a row id, not an erf number) and no longer calls formatSyntheticSg26 for a
 *     live CoCT row lacking SG26_CODE; a genuine 26-char code is passed through
 *     and the field is omitted otherwise. formatSyntheticSg26 remains in use on
 *     the Tier-2 demo paths (lines ~387, ~465) where the row is labelled demo.
 *   - 2026-09-30: Added an `ambiguity` return value carrying the authoritative
 *     live-registry match count from the connector (__matchedCount /
 *     __matchedCountKnown). Both searchByErfNumber and searchSuggestions
 *     populate it; a failed count probe yields matchedCountKnown=false so the
 *     total is reported as UNKNOWN, never as 0 or as the capped page length.
 *     Consumers (OmniSearchCommandPalette) must gate a definitive single-parcel
 *     selection on `ambiguous === false`.
 *
 * AI AGENT NOTES:
 *   - Parsing is defensive; coordinates default to (0,0) when geometry is absent.
 *   - Do NOT re-declare ErfRecord inline — import ParcelRecord from domain.ts.
 *   - Only connector __source === 'coc-live' may map to status 'live'. A
 *     'tier2-fixture', 'none', or 'unreachable-*' source must surface as 'demo'
 *     and keep liveStatus so the UI can explain the downgrade.
 *   - Never synthesize an SG26_CODE for a live row: it is a statutory join key
 *     that cannot join to Zoning and may collide with a real parcel.
 *   - SUB_CNCL_NMBR is a subcouncil id, Town_name/OFC_SBRB_NAME are suburbs.
 *     Neither is an area. Only Shape__Area is area.
 * ============================================================
 */
import { getDocs, getDoc } from '@/lib/safeFirestore';
import { useState, useCallback, useRef, useEffect } from 'react';
import { collection, query, where, doc } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import * as turf from '@turf/turf';
import { searchCCTParcels, getLiveErfRecordById, CADASTRE_PARCELS_STORE } from '@/source_connectors/cctOpenDataClient';
import { appCacheService } from '@/services/appCacheService';
import {
  searchOfflineCadastre,
  getOfflineRecordById,
  getOfflineGeometry,
  startProgressiveHydration
} from '@/services/offlineCadastreService';
import { parseErfQuery, searchMunicipalAreas, generateSyntheticErfRecord } from '@/utils/capeTownMunicipalSearch';
import type { ParcelRecord as CanonicalParcelRecord } from '@/types/domain';
import { isValidLngLat, formatSyntheticSg26 } from '@/types/domain';
import type { LngLatTuple } from '@/types/domain';

export type { ParcelRecord, ParcelId, ErfId } from '@/types/domain';

/** Normalize and guard coordinates; returns null for Null Island / out-of-range / NaN. */
function toValidGeoPoint(lng: number, lat: number): { lat: number; lng: number } | null {
  const coords: LngLatTuple = [lng, lat];
  if (!isValidLngLat(coords)) return null;
  return { lat, lng };
}

/**
 * @deprecated Use ParcelRecord from @/types/domain — kept as alias for backward compat.
 * Will be removed after all consumers migrate; the inline 120-line interface
 * is now the single canonical ParcelRecord in domain.ts.
 */
export type ErfRecord = CanonicalParcelRecord;

export function useErfSearch() {
  const [results, setResults] = useState<ErfRecord[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /**
   * Authoritative ambiguity state for the most recent live CoCT query.
   *
   * `matchedCount` is the true registry total (from ArcGIS returnCountOnly), NOT
   * the length of the returned page. `matchedCountKnown === false` means the count
   * probe failed, so the total is UNKNOWN and the UI must not claim a number.
   * `ambiguous` is true when more than one parcel matched, which is the normal,
   * expected outcome for a bare Erf such as '1029' (48 real matches).
   */
  const [ambiguity, setAmbiguity] = useState<{
    ambiguous: boolean;
    matchedCount: number | null;
    matchedCountKnown: boolean;
  }>({ ambiguous: false, matchedCount: null, matchedCountKnown: false });
  const lastMapCenterRef = useRef<{ lat: number; lng: number } | null>(null);

  useEffect(() => {
    startProgressiveHydration();
  }, []);

  /**
   * Fetches the absolute latest full data for a single ERF by its ID with local database caching.
   */
  const fetchErfDetails = async (erfId: string): Promise<ErfRecord | null> => {
    setIsSearching(true);
    setError(null);
    try {
      // 1. Try local IndexedDB property cache
      const cachedProperty = await appCacheService.get<ErfRecord>('properties', erfId);
      if (cachedProperty) {
        return cachedProperty;
      }

      // 1.5 Try offline cadastre store
      const offlineRecord = await getOfflineRecordById(erfId);
      if (offlineRecord) {
        const offlineGeom = await getOfflineGeometry(offlineRecord.id);
        const validCenter = toValidGeoPoint(offlineRecord.center.lng, offlineRecord.center.lat);
        if (validCenter) {
          const geomType = offlineGeom?.type || 'Polygon';
          const coordinates = (offlineGeom?.coordinates as any) || [[
            [offlineRecord.center.lng - 0.0003, offlineRecord.center.lat - 0.0003],
            [offlineRecord.center.lng + 0.0003, offlineRecord.center.lat - 0.0003],
            [offlineRecord.center.lng + 0.0003, offlineRecord.center.lat + 0.0003],
            [offlineRecord.center.lng - 0.0003, offlineRecord.center.lat + 0.0003],
            [offlineRecord.center.lng - 0.0003, offlineRecord.center.lat - 0.0003]
          ]];
          const resolved: ErfRecord = {
            id: offlineRecord.id,
            erfNumber: offlineRecord.erfNumber,
            allotmentArea: offlineRecord.allotmentArea,
            suburb: offlineRecord.suburb,
            municipality: offlineRecord.municipality,
            address: offlineRecord.address,
            center: validCenter,
            status: 'statutory_verified' as const,
            zoning: offlineRecord.zoningDescription || offlineRecord.zoningCode,
            lastValuation: offlineRecord.valuationZar,
            areaSqm: offlineRecord.extentM2,
            geometry: { type: geomType, coordinates } as any,
            parcelFeature: {
              type: 'Feature',
              id: offlineRecord.objectId || offlineRecord.id,
              geometry: { type: geomType, coordinates },
              properties: {
                OBJECTID: typeof offlineRecord.objectId === 'number' ? offlineRecord.objectId : 0,
                TAG_VALUE: offlineRecord.erfNumber,
                Town_name: offlineRecord.suburb,
                MUNICNAME: offlineRecord.municipality,
                ZONING: offlineRecord.zoningDescription || offlineRecord.zoningCode,
                ADRS_STRT_NAME: offlineRecord.address,
                MARKET_VALUATION: offlineRecord.valuationZar
              }
            },
            properties: {
              isOfflineCadastre: true,
              shardKey: offlineRecord.shardKey
            },
            _isInstantCadastre: true,
            isOffline: true
          } as any;
          await appCacheService.set('properties', erfId, resolved);
          return resolved;
        }
      }

      let result: ErfRecord | null = null;
      if (erfId.startsWith('erf-direct-')) {
        const cachedInSearchResults = results.find(r => r.id === erfId);
        if (cachedInSearchResults) return cachedInSearchResults;
        const erfNum = erfId.replace('erf-direct-', '');
        return generateSyntheticErfRecord(erfNum);
      }
      if (erfId.startsWith('geocode-')) {
        const cachedInSearchResults = results.find(r => r.id === erfId);
        if (cachedInSearchResults) return cachedInSearchResults;
        return null;
      }
      if (erfId.startsWith('cct-')) {
        const objectId = erfId.replace('cct-', '');
        result = await getLiveErfRecordById(objectId);
      } else if (erfId.startsWith('wcgp-') || erfId.startsWith('cadastre-')) {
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
                  MARKET_VALUATION: p.valuationZar
                }
              }
            };
          }
        }
      } else if (erfId.startsWith('MOCK-')) {
        const cachedInSearchResults = results.find(r => r.id === erfId);
        if (cachedInSearchResults) return cachedInSearchResults;
        result = {
          id: erfId,
          erfNumber: '1029',
          allotmentArea: 'Cafda Village',
          address: '5 Retreat Road, Cafda Village, Cape Town',
          suburb: 'Cafda Village',
          municipality: 'City of Cape Town',
          zoning: 'SR1',
          lastValuation: 1850000,
          areaSqm: 540,
          center: { lat: -34.0547, lng: 18.4877 },
          properties: {
            ERF_NO: '1029',
            ALLOT_AREA: 'Cafda Village',
            ZONING: 'SR1',
            RATE_CODE: 'RES',
            LAST_VAL: 1850000
          }
        };
      } else {
        try {
          const erfRef = doc(db, 'erfs', erfId);
          const snap = await getDoc(erfRef);
          if (snap && snap.exists()) {
            result = { id: snap.id, ...snap.data() } as ErfRecord;
          }
        } catch (firestoreErr) {
          console.warn("[useErfSearch] Firestore getDoc unavailable, checking local results:", firestoreErr);
          const cachedInSearchResults = results.find(r => r.id === erfId);
          if (cachedInSearchResults) return cachedInSearchResults;
        }
      }

      // 2. Write back to local IndexedDB property cache if found
      if (result) {
        await appCacheService.set('properties', erfId, result);
      }
      return result;
    } catch (err: any) {
      console.error("Fetch details failed:", err);
      setError(err.message || "Failed to load ERF details.");
      return null;
    } finally {
      setIsSearching(false);
    }
  };

  const searchByErfNumber = async (erfNumber: string, allotmentArea?: string) => {
    if (!erfNumber) {
      setResults([]);
      setAmbiguity({ ambiguous: false, matchedCount: null, matchedCountKnown: false });
      return;
    }

    setIsSearching(true);
    setError(null);

    try {
       // Prioritize live open data layer search
        const liveData: any = await searchCCTParcels(erfNumber);
        if (liveData && liveData.features) {
           // P0 TRUST: never label fixture-derived rows as live. searchCCTParcels
           // stamps __source with the provenance of whatever it actually returned,
           // and __liveStatus distinguishes a genuine registry no-match from an
           // unreachable registry. Only 'coc-live' may become status 'live'.
           const isLive = liveData.__source === 'coc-live';
           const liveStatus = liveData.__liveStatus ?? null;
           // P0 TRUST (ambiguity): a bare Erf can match many parcels across the
           // city. Record the authoritative total so callers can refuse to treat
           // the first hit as definitive until the user disambiguates.
           const cctMatchedCount: number | null = liveData.__matchedCount ?? null;
           const cctMatchedCountKnown: boolean = liveData.__matchedCountKnown === true;
           setAmbiguity({
             ambiguous: cctMatchedCountKnown ? cctMatchedCount > 1 : liveData.__truncated === true,
             matchedCount: cctMatchedCountKnown ? cctMatchedCount : null,
             matchedCountKnown: cctMatchedCountKnown,
           });
           const parsed = (liveData.features.map((f: any) => {
              const props = f.properties;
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
              // CoCT Property area lives ONLY in the Shape__Area measure field.
              // SUB_CNCL_NMBR is a subcouncil identifier and must never be shown
              // as an allotment area.
              const shapeArea = Number(props.Shape__Area);
              const hasArea = Number.isFinite(shapeArea) && shapeArea > 0;
              // Canonical address = ADR_NO + ADR_NO_SFX + STR_NAME +
              // LU_STR_NAME_TYPE + suburb. The house number is mandatory; the
              // previous builder omitted ADR_NO entirely and put the street type
              // before the street name.
              const houseNo = String(props.ADR_NO ?? '').trim();
              const houseSuffix = String(props.ADR_NO_SFX ?? '').trim();
              const number = houseNo ? `${houseNo}${houseSuffix}` : '';
              const liveAddress = props.STR_NAME
                ? [[number, props.STR_NAME, props.LU_STR_NAME_TYPE].filter(Boolean).join(' '), props.OFC_SBRB_NAME]
                    .filter(Boolean).join(', ')
                : null;
              const demoAddress = props.ADRS_STRT_NAME
                ? [props.ADRS_STRT_NO, props.ADRS_STRT_NAME, props.ADRS_SBRB].filter(Boolean).join(' ')
                : null;
              return {
                 id: `cct-${props.OBJECTID}`,
                 // PRTY_NMBR is the canonical erf field. No 'Unknown' sentinel:
                 // a missing erf must surface as absent, not as a fake value.
                 erfNumber: props.PRTY_NMBR ?? props.SG26_CODE ?? null,
                 allotmentArea: hasArea ? `${Math.round(shapeArea).toLocaleString('en-ZA')} m²` : 'Area not available',
                 suburb: props.OFC_SBRB_NAME || null,
                 // Never surface __source: 'coc-live' when the registry was
                 // unreachable and we are showing a demo row.
                 status: isLive ? 'live' : 'demo',
                 liveStatus,
                 address: liveAddress || demoAddress,
                 center: valid,
                 ...(hasArea ? { areaSqm: shapeArea } : {}),
                 zoning: props.ZONING || 'Not available from source',
                 geometry: f.geometry,
                 parcelFeature: f
             };
          }).filter(Boolean) as ErfRecord[]);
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
      const data = snap.docs.map(doc => ({ id: doc.id, ...doc.data() } as ErfRecord));
      setResults(data);
    } catch (err: any) {
      console.error("Search failed:", err);
      setError(err.message || "Search operation failed.");
    } finally {
      setIsSearching(false);
    }
  };

  // Live prefix search for suggestions
  const searchSuggestions = useCallback(async (searchTerm: string, mapCenter?: { lat: number; lng: number }) => {
    if (searchTerm.length < 2) {
      setResults([]);
      return;
    }

    setIsSearching(true);
    setError(null);

    try {
      let parsed: ErfRecord[] = [];

      // 0. Instant Offline Cadastre Layer lookup (0ms latency, IndexedDB / memory)
      try {
        const offlineHits = await searchOfflineCadastre(searchTerm, { mapCenter, limit: 6 });
        if (offlineHits && offlineHits.length > 0) {
          const offlineRecords: ErfRecord[] = offlineHits.map(m => {
            const valid = toValidGeoPoint(m.center.lng, m.center.lat);
            if (!valid) return null;
            const rawErf = m.erfNumber || '';
            const suburbName = m.suburb || m.allotmentArea || 'Cape Town';
            const sg26Code = rawErf ? formatSyntheticSg26(rawErf, suburbName) : undefined;
            return {
              id: m.id,
              erfNumber: m.erfNumber,
              allotmentArea: m.allotmentArea || m.suburb,
              suburb: m.suburb,
              municipality: m.municipality,
              address: m.address,
              center: valid,
              status: 'statutory_verified' as const,
              zoning: m.zoningDescription || m.zoningCode,
              sg26Code,
              lastValuation: m.valuationZar,
              areaSqm: m.extentM2,
              properties: {
                isOfflineCadastre: true,
                shardKey: m.shardKey,
                zoningCode: m.zoningCode,
                SG26_CODE: sg26Code
              },
              _isInstantCadastre: true,
              isOffline: true
            } as any;
          }).filter(Boolean) as ErfRecord[];

          parsed = [...offlineRecords, ...parsed];
        }
      } catch (offlineErr) {
        console.warn('[useErfSearch] Offline cadastre search fallback error:', offlineErr);
      }

      // 1. Direct ERF pattern check (e.g., "Erf 1234", "ERF 5432 Sea Point", "99401")
      const erfQueryMatch = parseErfQuery(searchTerm);
      if (erfQueryMatch) {
        const syntheticRecord = generateSyntheticErfRecord(erfQueryMatch.erfNum, erfQueryMatch.areaHint);
        parsed.push(syntheticRecord);
      }

      // 2. Municipal area codes & Suburb names check (e.g., "8001", "7530", "Sea Point", "Bellville")
      const matchedAreas = searchMunicipalAreas(searchTerm);
      if (matchedAreas.length > 0) {
        const areaRecords: ErfRecord[] = matchedAreas.map(area => ({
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
        parsed = [...parsed, ...areaRecords];
      }

      // 2.5 Query local Tier-2 Cadastre store for instant fixtures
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
          const syntheticSg26 = rawErf ? formatSyntheticSg26(rawErf, p.suburb) : undefined;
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
                SG26_CODE: syntheticSg26
              }
            }
          };
        }).filter(Boolean) as ErfRecord[]);
        parsed = [...tier2Records, ...parsed];
      }

      // 3. Query CCT live open data parcel endpoint
      try {
        const liveData = await searchCCTParcels(searchTerm);
        if (liveData && liveData.features) {
          // P0 TRUST: the connector stamps the provenance of whatever it actually
          // returned. `tier2-fixture` means the live registry did not answer and a
          // demo parcel is standing in; `none` means a genuine registry no-match.
          const cctSource = (liveData as { __source?: string }).__source ?? 'none';
          const cctLiveStatus = (liveData as { __liveStatus?: string }).__liveStatus ?? null;
          // P0 TRUST (ambiguity): surface the AUTHORITATIVE registry total so the
          // UI can block a definitive pick and ask the user to disambiguate, instead
          // of silently treating the first of 48 live '1029' matches as the answer.
          // A failed count probe sets matchedCountKnown=false — the total is then
          // UNKNOWN and must be reported as such, never as 0 or as the page length.
          const cctMatchedCount = (liveData as { __matchedCount?: number | null }).__matchedCount ?? null;
          const cctMatchedCountKnown = (liveData as { __matchedCountKnown?: boolean }).__matchedCountKnown === true;
          setAmbiguity({
            ambiguous: cctMatchedCountKnown ? cctMatchedCount > 1 : (liveData as { __truncated?: boolean }).__truncated === true,
            matchedCount: cctMatchedCountKnown ? cctMatchedCount : null,
            matchedCountKnown: cctMatchedCountKnown,
          });
          const cctParsed = (liveData.features.map((f: any) => {
            const props = f.properties;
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
              // ADR_NO_SFX is blank-padded as a single space in the live register
              // and only holds a real value for letter suffixes (e.g. "22A"). Trim
              // it, or every address renders with a doubled space.
              const sfx = String(props.ADR_NO_SFX ?? '').trim();
              const num = props.ADR_NO ? `${props.ADR_NO}${sfx} ` : '';
              const type = props.LU_STR_NAME_TYPE ? ` ${props.LU_STR_NAME_TYPE}` : '';
              const suburb = props.OFC_SBRB_NAME ? `, ${props.OFC_SBRB_NAME}` : '';
              formattedAddress = `${num}${props.STR_NAME}${type}${suburb}`.trim();
            }

            // OBJECTID is a database row id, NOT an erf number. The previous
            // `fallbackErf` silently presented it as one.
            const erfNumber = props.PRTY_NMBR ?? props.erf_number ?? erfQueryMatch?.erfNum ?? null;
            const suburbName = props.OFC_SBRB_NAME || props.ADRS_SBRB || props.Town_name || props.ALLOTMENT_AREA || 'Cape Town';

            // P0 TRUST: SG26_CODE is a statutory cadastral join key. A fabricated
            // one cannot join to the Zoning layer and risks colliding with a real
            // parcel key, so pass through only a genuine 26-char SG26 code.
            const rawSg26 = props.SG26_CODE;
            const cctSg26 = typeof rawSg26 === 'string' && rawSg26.length === 26 ? rawSg26 : undefined;

            const shapeArea = Number(props.Shape__Area);
            const hasArea = Number.isFinite(shapeArea) && shapeArea > 0;

            return {
              id: `cct-${props.OBJECTID}`,
              erfNumber,
              // Area is the Shape__Area measure field only; Town_name/OFC_SBRB_NAME
              // are suburb names, not areas.
              allotmentArea: hasArea ? `${Math.round(shapeArea).toLocaleString('en-ZA')} m²` : 'Area not available',
              ...(hasArea ? { areaSqm: shapeArea } : {}),
              suburb: suburbName,
              address: formattedAddress,
              center: valid,
              // Respect the connector's provenance stamp. A tier2-fixture or
              // unreachable-registry row must never read as 'live'.
              status: cctSource === 'coc-live' ? 'live' : 'demo',
              liveStatus: cctLiveStatus,
              zoning: props.ZONING || props.zoning || 'Not available from source',
              ...(cctSg26 ? { sg26Code: cctSg26 } : {}),
              properties: props,
              geometry: f.geometry,
              parcelFeature: f
            };
          }).filter(Boolean) as ErfRecord[]);
          parsed = [...parsed, ...cctParsed];
        }
      } catch (cctErr) {
        console.warn("CCT live search fallback", cctErr);
      }

      // If no local parcel results or few results, try geocoding (EPSG:4326 guarded)
      if (parsed.length < 3) {
        try {
          const { geocodeAddress } = await import('@/services/geocodingService');
          const geocodeResults = await geocodeAddress(searchTerm);
          
          if (geocodeResults && geocodeResults.length > 0) {
            const geocodeErfRecords = (geocodeResults.map((r, i) => {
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
            }).filter(Boolean) as ErfRecord[]);
            
            // Append geocoded results
            parsed = [...parsed, ...geocodeErfRecords];
          }
        } catch (geocodeErr) {
          console.warn("Geocoding failed during search suggestions", geocodeErr);
        }
      }
      // Final EPSG guard: remove any remaining Null Island / out-of-range entries
      parsed = parsed.filter(r => {
        if (!r.center) return false;
        return isValidLngLat([r.center.lng, r.center.lat] as LngLatTuple);
      });

      // Deduplicate by ID and Erf number preserving highest priority hits
      const seenIds = new Set<string>();
      const seenErfs = new Set<string>();
      parsed = parsed.filter(r => {
        if (!r.id || seenIds.has(r.id)) return false;
        if (r.erfNumber && seenErfs.has(r.erfNumber.toLowerCase())) return false;
        seenIds.add(r.id);
        if (r.erfNumber) seenErfs.add(r.erfNumber.toLowerCase());
        return true;
      });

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

      if (activeCenter) {
        parsed.sort((a, b) => {
          const aInstant = (a as any)._isInstantCadastre ? 1 : 0;
          const bInstant = (b as any)._isInstantCadastre ? 1 : 0;
          if (aInstant !== bInstant) return bInstant - aInstant;
          // Preserve relative score ranking for instant cadastre records
          if (aInstant === 1 && bInstant === 1) return 0;
          const da = (a.center.lat - activeCenter.lat) ** 2 + (a.center.lng - activeCenter.lng) ** 2;
          const db = (b.center.lat - activeCenter.lat) ** 2 + (b.center.lng - activeCenter.lng) ** 2;
          return da - db;
        });
      }

      setResults(parsed);
    } catch (err: any) {
      console.error("Suggestions failed:", err);
    } finally {
      setIsSearching(false);
    }
  }, []);

  const clearResults = useCallback(() => {
    setResults([]);
    setAmbiguity({ ambiguous: false, matchedCount: null, matchedCountKnown: false });
  }, []);

  return {
    results,
    isSearching,
    error,
    searchByErfNumber,
    searchSuggestions,
    clearResults,
    fetchErfDetails,
    // Authoritative ambiguity metadata for the last live CoCT query. Consumers
    // MUST gate a definitive single-parcel selection on `ambiguous === false`.
    ambiguity,
  };
}
