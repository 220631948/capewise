/**
 * ============================================================
 * FILE: src/hooks/useOmniSearchController.ts
 * PURPOSE:
 *   Unified async search controller hook for OmniSearchPalette. Coordinates
 *   Algolia (+ /api/search proxy + Tier 2 cadastre fallback), Google Places
 *   autocomplete, and supplemental ERF lookups under a single monotonic
 *   generation counter and per-generation AbortController lifecycle.
 *
 * RESPONSIBILITIES:
 *   - Abort active search requests whenever isOpen, query, filterMode, or
 *     tenantId changes, or when the host component unmounts.
 *   - Enforce monotonic generation checks before every state write or loading
 *     indicator update so stale provider responses never overwrite newer ones.
 *   - Maintain a composite-keyed in-memory LRU cache and in-flight deduplication
 *     tracker (`${filterMode}:${tenantId || 'global'}:${cleanQuery}`) cleared on
 *     palette close, empty query, mode change, or error.
 *   - Run Google Places autocomplete only when `filterMode === 'places'` and
 *     `cleanQuery.length >= 3` using the active AbortSignal, without depending
 *     on Algolia `results.length`.
 *   - Trigger supplemental ERF lookups via `useErfSearch.searchSuggestions`
 *     with the active generation AbortSignal and clear ERF state on close,
 *     empty query, or mode switch.
 *   - Suppress error callbacks and console logs for expected AbortError rejections.
 *
 * ARCHITECTURE ROLE:
 *   Sole async provider orchestration seam for OmniSearchPalette. Replaces three
 *   independent debounced effects and mismatched deduplication refs inline in
 *   `src/components/search/OmniSearchPalette.tsx`.
 *
 * KEY ELEMENTS:
 *   - useOmniSearchController (exported hook)
 *   - isAbortError (exported helper)
 *   - OmniSearchFilterMode, UseOmniSearchControllerOptions, UseOmniSearchControllerResult
 *
 * DEPENDENCIES:
 *   - react (useEffect, useRef, useState)
 *   - @/lib/algolia (searchClient, PROPERTIES_INDEX, buildAlgoliaFilters, buildAuthHeaders)
 *   - @/source_connectors/cctOpenDataClient (CADASTRE_PARCELS_STORE)
 *   - @/utils/apiConfig (fetchWithAuthRetry)
 *   - @/hooks/useErfSearch (useErfSearch, ParcelRecord)
 *
 * DATA FLOW:
 *   Input:
 *     isOpen, query, filterMode, tenantId, sessionToken, biasCenter,
 *     normalizeAndGuard, onSearchError
 *   Output:
 *     results, googleResults, erfResults, erfAuthNotice, isSearching, isGoogleSearching
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Extracted unified async search lifecycle from OmniSearchPalette
 *     with shared AbortController, monotonic generation guard, composite LRU/dedup
 *     keying, and AbortError suppression.
 *
 * AI AGENT NOTES:
 *   - Never reintroduce `results.length` into the Google Places effect or trigger.
 *   - Keep cache/in-flight keys scoped by `${filterMode}:${tenantId || 'global'}:${cleanQuery}`.
 *   - Never cache failed provider responses so retries after errors always execute.
 * ============================================================
 */

import { useEffect, useRef, useState } from 'react';
import {
  searchClient as defaultSearchClient,
  PROPERTIES_INDEX,
  buildAlgoliaFilters,
  buildAuthHeaders,
} from '@/lib/algolia';
import { CADASTRE_PARCELS_STORE } from '@/source_connectors/cctOpenDataClient';
import { fetchWithAuthRetry } from '@/utils/apiConfig';
import { useErfSearch, type ParcelRecord } from '@/hooks/useErfSearch';
import { useAuth } from '@/contexts/AuthContext';

export const PLACES_AUTH_REQUIRED_NOTICE =
  'Google Places search requires sign-in. Sign in to search landmarks and businesses by name.';
export const PLACES_RATE_LIMIT_NOTICE =
  'Places search rate limit reached. Please wait a moment and try again.';

export type OmniSearchFilterMode = 'all' | 'pages' | 'address' | 'places' | 'ai' | 'layers';

export interface OmniSearchBiasCenter {
  latitude: number;
  longitude: number;
}

export interface OmniSearchHit {
  objectID?: string;
  id?: string;
  name?: string;
  formattedAddress?: string;
  address?: string;
  erfNumber?: string;
  suburb?: string;
  allotmentArea?: string;
  municipality?: string;
  zoning?: string;
  zoningDescription?: string;
  lastValuation?: number;
  valuationZar?: number;
  extentM2?: number;
  extentSqm?: number;
  areaSqm?: number;
  sg26Code?: string;
  center?: { lng: number; lat: number };
  lng?: number;
  lat?: number;
  _geoloc?: { lng: number; lat: number };
  geometry?: unknown;
  properties?: unknown;
  _isGooglePlace?: boolean;
  _placePrediction?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface OmniSearchControllerTestOverrides {
  searchClient?: {
    search: (params: unknown) => Promise<{ results?: Array<{ hits?: unknown[] }> }>;
  };
  fetchProxy?: (url: string, init: RequestInit) => Promise<Response>;
  fetchPlaces?: (url: string, init: RequestInit) => Promise<Response>;
  erfSearch?: {
    results: ParcelRecord[];
    authNotice: string | null;
    rateLimitNotice?: string | null;
    searchSuggestions: (
      searchTerm: string,
      mapCenter?: { lat: number; lng: number },
      signal?: AbortSignal,
    ) => Promise<void>;
    clearResults: () => void;
  };
  algoliaDebounceMs?: number;
  googleDebounceMs?: number;
  erfDebounceMs?: number;
}

export interface UseOmniSearchControllerOptions {
  isOpen: boolean;
  query: string;
  filterMode: OmniSearchFilterMode;
  tenantId: string | null;
  sessionToken: string;
  biasCenter: OmniSearchBiasCenter;
  normalizeAndGuard: (hit: OmniSearchHit) => OmniSearchHit | null;
  onSearchError?: (err: unknown) => void;
  /** Optional explicit auth override; defaults to useAuth().user presence. */
  isAuthenticated?: boolean;
  /** Optional provider/timing overrides for deterministic unit testing. */
  _testOverrides?: OmniSearchControllerTestOverrides;
}

export interface UseOmniSearchControllerResult {
  results: OmniSearchHit[];
  googleResults: OmniSearchHit[];
  erfResults: ParcelRecord[];
  erfAuthNotice: string | null;
  erfRateLimitNotice: string | null;
  placesAuthNotice: string | null;
  placesRateLimitNotice: string | null;
  isSearching: boolean;
  isGoogleSearching: boolean;
}

const MAX_CACHE_ENTRIES = 100;
const DEFAULT_ALGOLIA_DEBOUNCE_MS = 250;
const DEFAULT_GOOGLE_DEBOUNCE_MS = 300;
const DEFAULT_ERF_DEBOUNCE_MS = 250;

export function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = (err as { name?: unknown }).name;
  return (
    name === 'AbortError' ||
    (typeof DOMException !== 'undefined' && err instanceof DOMException && err.name === 'AbortError')
  );
}

function buildCompositeKey(
  filterMode: OmniSearchFilterMode,
  tenantId: string | null,
  cleanQuery: string,
): string {
  return `${filterMode}:${tenantId || 'global'}:${cleanQuery}`;
}

export function useOmniSearchController({
  isOpen,
  query,
  filterMode,
  tenantId,
  sessionToken,
  biasCenter,
  normalizeAndGuard,
  onSearchError,
  isAuthenticated,
  _testOverrides,
}: UseOmniSearchControllerOptions): UseOmniSearchControllerResult {
  const { user: authUser } = useAuth();
  const effectiveIsAuthenticated = isAuthenticated ?? Boolean(authUser);

  const [results, setResults] = useState<OmniSearchHit[]>([]);
  const [googleResults, setGoogleResults] = useState<OmniSearchHit[]>([]);
  const [placesAuthNotice, setPlacesAuthNotice] = useState<string | null>(null);
  const [placesRateLimitNotice, setPlacesRateLimitNotice] = useState<string | null>(null);
  const [isSearching, setIsSearching] = useState(false);
  const [isGoogleSearching, setIsGoogleSearching] = useState(false);

  // Always call useErfSearch unconditionally to preserve hook call order.
  const defaultErf = useErfSearch();
  const activeErf = _testOverrides?.erfSearch ?? defaultErf;

  // Shared async lifecycle refs
  const generationRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const inFlightKeyRef = useRef<string | null>(null);
  const searchCacheRef = useRef<Map<string, OmniSearchHit[]>>(new Map());
  const algoliaTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const googleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const erfTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Stable refs for callbacks, non-lifecycle parameters, and test overrides
  const biasCenterRef = useRef(biasCenter);
  biasCenterRef.current = biasCenter;
  const sessionTokenRef = useRef(sessionToken);
  sessionTokenRef.current = sessionToken;
  const normalizeAndGuardRef = useRef(normalizeAndGuard);
  normalizeAndGuardRef.current = normalizeAndGuard;
  const onSearchErrorRef = useRef(onSearchError);
  onSearchErrorRef.current = onSearchError;
  const overridesRef = useRef(_testOverrides);
  overridesRef.current = _testOverrides;
  const erfSearchRef = useRef(activeErf.searchSuggestions);
  erfSearchRef.current = activeErf.searchSuggestions;
  const erfClearRef = useRef(activeErf.clearResults);
  erfClearRef.current = activeErf.clearResults;

  useEffect(() => {
    const clearAllTimers = () => {
      if (algoliaTimerRef.current !== null) {
        clearTimeout(algoliaTimerRef.current);
        algoliaTimerRef.current = null;
      }
      if (googleTimerRef.current !== null) {
        clearTimeout(googleTimerRef.current);
        googleTimerRef.current = null;
      }
      if (erfTimerRef.current !== null) {
        clearTimeout(erfTimerRef.current);
        erfTimerRef.current = null;
      }
    };

    // Abort any previous generation immediately
    clearAllTimers();
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }

    const generation = ++generationRef.current;
    const controller = new AbortController();
    abortControllerRef.current = controller;
    const { signal } = controller;

    const isStale = () => signal.aborted || generation !== generationRef.current;

    const trimmedQuery = query.trim();
    const cleanQuery = trimmedQuery.toLowerCase();

    // Always clear previous in-flight marker when lifecycle inputs change
    inFlightKeyRef.current = null;

    if (!isOpen) {
      setResults((prev) => (prev.length === 0 ? prev : []));
      setGoogleResults((prev) => (prev.length === 0 ? prev : []));
      setPlacesAuthNotice((prev) => (prev === null ? prev : null));
      setPlacesRateLimitNotice((prev) => (prev === null ? prev : null));
      setIsSearching((prev) => (prev === false ? prev : false));
      setIsGoogleSearching((prev) => (prev === false ? prev : false));
      erfClearRef.current();
      return () => {
        clearAllTimers();
        inFlightKeyRef.current = null;
        controller.abort();
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }
        generationRef.current += 1;
      };
    }

    // ── Mode: Google Places ────────────────────────────────────────────────
    if (filterMode === 'places') {
      setResults((prev) => (prev.length === 0 ? prev : []));
      setIsSearching((prev) => (prev === false ? prev : false));
      erfClearRef.current();

      if (!effectiveIsAuthenticated) {
        setGoogleResults((prev) => (prev.length === 0 ? prev : []));
        setIsGoogleSearching((prev) => (prev === false ? prev : false));
        setPlacesRateLimitNotice((prev) => (prev === null ? prev : null));
        setPlacesAuthNotice(PLACES_AUTH_REQUIRED_NOTICE);
      } else if (cleanQuery.length < 3) {
        setGoogleResults((prev) => (prev.length === 0 ? prev : []));
        setIsGoogleSearching((prev) => (prev === false ? prev : false));
        setPlacesAuthNotice((prev) => (prev === null ? prev : null));
        setPlacesRateLimitNotice((prev) => (prev === null ? prev : null));
      } else {
        setIsGoogleSearching((prev) => (prev === false ? prev : false));
        setPlacesAuthNotice((prev) => (prev === null ? prev : null));
        setPlacesRateLimitNotice((prev) => (prev === null ? prev : null));
        const googleDebounceMs = overridesRef.current?.googleDebounceMs ?? DEFAULT_GOOGLE_DEBOUNCE_MS;
        googleTimerRef.current = setTimeout(async () => {
          googleTimerRef.current = null;
          if (isStale()) return;

          setIsGoogleSearching(true);
          try {
            const placesFetcher = overridesRef.current?.fetchPlaces ?? fetchWithAuthRetry;
            const center = biasCenterRef.current;
            const response = await placesFetcher('/api/maps/autocomplete', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              signal,
              body: JSON.stringify({
                input: trimmedQuery,
                sessionToken: sessionTokenRef.current,
                locationBias: {
                  circle: {
                    center: { latitude: center.latitude, longitude: center.longitude },
                    radius: 50000.0,
                  },
                },
              }),
            });

            if (isStale()) return;

            if (!response.ok) {
              setGoogleResults([]);
              if (response.status === 401) {
                setPlacesAuthNotice(PLACES_AUTH_REQUIRED_NOTICE);
                setPlacesRateLimitNotice(null);
              } else if (response.status === 429) {
                setPlacesRateLimitNotice(PLACES_RATE_LIMIT_NOTICE);
                setPlacesAuthNotice(null);
              }
              return;
            }

            setPlacesAuthNotice(null);
            setPlacesRateLimitNotice(null);

            const data = (await response.json()) as {
              suggestions?: Array<{
                placePrediction?: {
                  placeId?: string;
                  structuredFormat?: {
                    mainText?: { text?: string };
                    secondaryText?: { text?: string };
                  };
                  text?: { text?: string };
                  [key: string]: unknown;
                };
              }>;
            };

            if (isStale()) return;

            const suggestions = Array.isArray(data?.suggestions) ? data.suggestions : [];
            const mapped: OmniSearchHit[] = suggestions
              .filter((s) => Boolean(s?.placePrediction))
              .slice(0, 6)
              .map((s) => {
                const pred = s.placePrediction!;
                return {
                  objectID: pred.placeId,
                  id: pred.placeId,
                  name: pred.structuredFormat?.mainText?.text || pred.text?.text || trimmedQuery,
                  formattedAddress: pred.text?.text || '',
                  suburb: pred.structuredFormat?.secondaryText?.text || 'Cape Town',
                  _isGooglePlace: true,
                  _placePrediction: pred as Record<string, unknown>,
                };
              });

            setGoogleResults(mapped);
          } catch (err) {
            if (isAbortError(err) || isStale()) return;
            console.warn('Google autocomplete failed:', err);
            setGoogleResults([]);
          } finally {
            if (!isStale()) {
              setIsGoogleSearching(false);
            }
          }
        }, googleDebounceMs);
      }

      return () => {
        clearAllTimers();
        inFlightKeyRef.current = null;
        controller.abort();
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }
        generationRef.current += 1;
      };
    }

    // Non-parcel modes: clear all provider states
    if (filterMode === 'ai' || filterMode === 'layers' || filterMode === 'pages') {
      setResults((prev) => (prev.length === 0 ? prev : []));
      setGoogleResults((prev) => (prev.length === 0 ? prev : []));
      setPlacesAuthNotice((prev) => (prev === null ? prev : null));
      setPlacesRateLimitNotice((prev) => (prev === null ? prev : null));
      setIsSearching((prev) => (prev === false ? prev : false));
      setIsGoogleSearching((prev) => (prev === false ? prev : false));
      erfClearRef.current();
      return () => {
        clearAllTimers();
        inFlightKeyRef.current = null;
        controller.abort();
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }
        generationRef.current += 1;
      };
    }

    // ── Modes: 'all' | 'address' ───────────────────────────────────────────
    setGoogleResults((prev) => (prev.length === 0 ? prev : []));
    setPlacesAuthNotice((prev) => (prev === null ? prev : null));
    setPlacesRateLimitNotice((prev) => (prev === null ? prev : null));
    setIsGoogleSearching((prev) => (prev === false ? prev : false));

    if (!cleanQuery) {
      setResults((prev) => (prev.length === 0 ? prev : []));
      setIsSearching((prev) => (prev === false ? prev : false));
      erfClearRef.current();
      return () => {
        clearAllTimers();
        inFlightKeyRef.current = null;
        controller.abort();
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }
        generationRef.current += 1;
      };
    }

    const requestKey = buildCompositeKey(filterMode, tenantId, cleanQuery);

    const scheduleErfSupplement = () => {
      if (cleanQuery.length < 2) {
        erfClearRef.current();
        return;
      }
      const erfDebounceMs = overridesRef.current?.erfDebounceMs ?? DEFAULT_ERF_DEBOUNCE_MS;
      erfTimerRef.current = setTimeout(async () => {
        erfTimerRef.current = null;
        if (isStale()) return;
        const center = biasCenterRef.current;
        try {
          await erfSearchRef.current(
            trimmedQuery,
            { lat: center.latitude, lng: center.longitude },
            signal,
          );
        } catch (err) {
          if (isAbortError(err) || isStale()) return;
          // Silent — ERF supplement is best-effort
        }
      }, erfDebounceMs);
    };

    // Check composite-keyed in-memory LRU cache
    if (searchCacheRef.current.has(requestKey)) {
      const cachedHits = searchCacheRef.current.get(requestKey) ?? [];
      // Refresh LRU position
      searchCacheRef.current.delete(requestKey);
      searchCacheRef.current.set(requestKey, cachedHits);
      setResults(cachedHits);
      setIsSearching(false);

      if (cachedHits.length < 3 && cleanQuery.length >= 2) {
        scheduleErfSupplement();
      } else {
        erfClearRef.current();
      }

      return () => {
        clearAllTimers();
        inFlightKeyRef.current = null;
        controller.abort();
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }
        generationRef.current += 1;
      };
    }

    // Reset loading flag while waiting on debounce so an aborted prior request never leaves it stuck
    setIsSearching((prev) => (prev === false ? prev : false));

    const algoliaDebounceMs = overridesRef.current?.algoliaDebounceMs ?? DEFAULT_ALGOLIA_DEBOUNCE_MS;
    algoliaTimerRef.current = setTimeout(async () => {
      algoliaTimerRef.current = null;
      if (isStale()) return;
      if (inFlightKeyRef.current === requestKey) return;

      inFlightKeyRef.current = requestKey;
      setIsSearching(true);

      try {
        let hits: OmniSearchHit[] = [];
        let providerFailed = false;
        let lastError: unknown = null;
        const guard = normalizeAndGuardRef.current;

        try {
          const filters = buildAlgoliaFilters(tenantId);
          const client = overridesRef.current?.searchClient ?? defaultSearchClient;
          const { results: searchResults } = await client.search({
            requests: [
              {
                indexName: PROPERTIES_INDEX,
                query: trimmedQuery,
                hitsPerPage: 6,
                ...(filters ? { filters, params: { filters } } : {}),
              },
            ],
          });

          if (isStale()) return;

          const firstResult = Array.isArray(searchResults) ? searchResults[0] : undefined;
          const rawHits =
            firstResult && 'hits' in firstResult && firstResult.hits != null
              ? firstResult.hits
              : [];
          hits = (rawHits as unknown[])
            .map((h) => guard(h as OmniSearchHit))
            .filter((h): h is OmniSearchHit => Boolean(h));
        } catch (algoliaErr) {
          if (isAbortError(algoliaErr) || isStale()) return;

          // Fallback to backend /api/search proxy with tenantId and AbortSignal
          try {
            const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost';
            const url = new URL('/api/search', origin);
            url.searchParams.set('q', trimmedQuery);
            if (tenantId) url.searchParams.set('tenantId', tenantId);

            const headers = await buildAuthHeaders();
            if (isStale()) return;

            const proxyFetcher = overridesRef.current?.fetchProxy ?? fetch;
            const res = await proxyFetcher(url.toString(), { headers, signal });

            if (isStale()) return;

            if (res.ok) {
              const data = (await res.json()) as { hits?: unknown[] };
              if (isStale()) return;
              hits = (data.hits || [])
                .map((h) => guard(h as OmniSearchHit))
                .filter((h): h is OmniSearchHit => Boolean(h));
            } else {
              providerFailed = true;
              lastError = new Error(`Search proxy returned HTTP ${res.status}`);
            }
          } catch (proxyErr) {
            if (isAbortError(proxyErr) || isStale()) return;
            providerFailed = true;
            lastError = proxyErr;
          }
        }

        if (isStale()) return;

        // Direct Tier 2 cadastre match if Algolia/Proxy returned 0 results
        if (hits.length === 0) {
          const matchedParcels = CADASTRE_PARCELS_STORE.filter(
            (p) =>
              p.address.toLowerCase().includes(cleanQuery) ||
              p.erfNumber.toLowerCase().includes(cleanQuery) ||
              p.suburb.toLowerCase().includes(cleanQuery) ||
              p.allotmentArea.toLowerCase().includes(cleanQuery),
          );
          if (matchedParcels.length > 0) {
            hits = matchedParcels
              .map((p) => {
                const record = p as unknown as Record<string, unknown>;
                const extent = (record.extentM2 ?? record.extentSqm ?? record.areaSqm) as number | undefined;
                return guard({
                  objectID: p.id,
                  id: p.id,
                  name: p.address,
                  formattedAddress: p.address,
                  erfNumber: p.erfNumber,
                  suburb: p.suburb,
                  municipality: p.municipality,
                  zoning: p.zoningCode,
                  zoningDescription: p.zoningDescription,
                  lastValuation: p.valuationZar,
                  valuationZar: p.valuationZar,
                  extentM2: record.extentM2 as number | undefined,
                  extentSqm: extent,
                  areaSqm: extent,
                  center: p.center,
                  lng: p.center.lng,
                  lat: p.center.lat,
                  geometry: { type: 'Polygon', coordinates: p.coordinates },
                });
              })
              .filter((h): h is OmniSearchHit => Boolean(h));
          }
        }

        if (isStale()) return;

        if (providerFailed && hits.length === 0) {
          // Do not cache failed responses and clear in-flight tracker so retries execute cleanly
          if (inFlightKeyRef.current === requestKey) {
            inFlightKeyRef.current = null;
          }
          setResults([]);
          onSearchErrorRef.current?.(lastError);
          return;
        }

        // Only cache successful provider lookups (not degraded error fallbacks)
        if (!providerFailed) {
          searchCacheRef.current.delete(requestKey);
          searchCacheRef.current.set(requestKey, hits);
          if (searchCacheRef.current.size > MAX_CACHE_ENTRIES) {
            const oldestKey = searchCacheRef.current.keys().next().value;
            if (oldestKey) searchCacheRef.current.delete(oldestKey);
          }
        }

        setResults(hits);
      } catch (err) {
        if (isAbortError(err) || isStale()) return;
        console.warn('Search fallback error:', err);
        if (inFlightKeyRef.current === requestKey) {
          inFlightKeyRef.current = null;
        }
        setResults([]);
        onSearchErrorRef.current?.(err);
      } finally {
        if (!isStale()) {
          if (inFlightKeyRef.current === requestKey) {
            inFlightKeyRef.current = null;
          }
          setIsSearching(false);
        }
      }
    }, algoliaDebounceMs);

    // Schedule supplemental ERF lookup under the same generation & AbortSignal
    scheduleErfSupplement();

    return () => {
      clearAllTimers();
      inFlightKeyRef.current = null;
      controller.abort();
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      generationRef.current += 1;
    };
  }, [isOpen, query, filterMode, tenantId, effectiveIsAuthenticated]);

  return {
    results,
    googleResults,
    erfResults: activeErf.results,
    erfAuthNotice: activeErf.authNotice,
    erfRateLimitNotice: activeErf.rateLimitNotice ?? null,
    placesAuthNotice,
    placesRateLimitNotice,
    isSearching,
    isGoogleSearching,
  };
}
