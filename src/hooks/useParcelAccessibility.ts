/**
 * ============================================================
 * FILE: src/hooks/useParcelAccessibility.ts
 * PURPOSE:
 *   Shared React hook for fetching network-backed 15-minute accessibility
 *   scorecards via POST /api/accessibility/scorecard with cross-surface
 *   in-flight deduplication, bounded available-only caching, abort on
 *   unmount, and synchronized retry across subscribed map and drawer views.
 *
 * RESPONSIBILITIES:
 *   - Validate parcel identifier and EPSG:4326 non-Null-Island coordinates
 *   - Deduplicate concurrent in-flight scorecard requests per parcel key
 *   - Cache only `status === 'available'` scorecards with bounded LRU and TTL
 *   - Never cache `unavailable`, `timeout`, or HTTP/network errors
 *   - Abort in-flight fetch when the last subscriber for a key unmounts
 *   - Broadcast loading, success, error, and retry() state to every mounted
 *     subscriber sharing the same parcel key
 *
 * ARCHITECTURE ROLE:
 *   Shared client accessibility hook consumed by PropertyTab (RightDetailDrawer)
 *   and usePlanningOverlays (MapPage isochrone overlay).
 *
 * KEY ELEMENTS:
 *   - useParcelAccessibility
 *   - UseParcelAccessibilityOptions
 *   - UseParcelAccessibilityResult
 *   - buildClientAccessibilityKey
 *   - resetParcelAccessibilityCacheForTest
 *
 * DEPENDENCIES:
 *   - react (useCallback, useEffect, useState)
 *   - @/lib/firebase (auth)
 *   - @/utils/apiConfig (isAbortError)
 *   - @/types/accessibilityScorecard (type-only)
 *   - @/types/spatial (type-only)
 *
 * DATA FLOW:
 *   Input: parcelSg26, EPSG:4326 [lng, lat] origin, enabled flag, optional test overrides.
 *   Output: { scorecard, isLoading, error, retry }.
 *
 * CHANGE NOTES:
 *   - Created 2026-12-30 to unify map overlay and property drawer scorecard
 *     fetching behind one deduplicated hook with a working retry() action.
 *
 * AI AGENT NOTES:
 *   - Keep imports lightweight (no Turf or server modules) to preserve
 *     MapPage lazy-chunk boundaries.
 *   - Never cache unavailable/timeout/error responses.
 * ============================================================
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { auth } from '@/lib/firebase';
import { isAbortError } from '@/utils/apiConfig';
import type { AccessibilityScorecard } from '@/types/accessibilityScorecard';
import type { Wgs84Coord } from '@/types/spatial';

const CLIENT_CACHE_MAX_ENTRIES = 100;
const CLIENT_CACHE_TTL_MS = 5 * 60 * 1000;
const COORD_DECIMALS = 5;
const NULL_ISLAND_EPSILON = 1e-4;

export interface UseParcelAccessibilityOptions {
  parcelSg26: string | null | undefined;
  origin: Wgs84Coord | null | undefined;
  enabled?: boolean;
  fetchImpl?: typeof fetch;
  getIdToken?: () => Promise<string | null>;
}

export interface UseParcelAccessibilityResult {
  scorecard: AccessibilityScorecard | null;
  isLoading: boolean;
  error: string | null;
  retry: () => void;
}

interface SnapshotState {
  scorecard: AccessibilityScorecard | null;
  isLoading: boolean;
  error: string | null;
}

interface CachedScorecardEntry {
  scorecard: AccessibilityScorecard;
  expiresAt: number;
}

interface InFlightRecord {
  controller: AbortController;
  promise: Promise<void>;
  requestId: number;
}

type Listener = (state: SnapshotState) => void;

const availableCache = new Map<string, CachedScorecardEntry>();
const latestStateByKey = new Map<string, SnapshotState>();
const inFlightByKey = new Map<string, InFlightRecord>();
const listenersByKey = new Map<string, Set<Listener>>();
let requestCounter = 0;

async function defaultGetIdToken(): Promise<string | null> {
  const user = auth?.currentUser;
  if (!user || typeof user.getIdToken !== 'function') return null;
  try {
    return await user.getIdToken();
  } catch {
    return null;
  }
}

function isValidAccessibilityOrigin(origin: Wgs84Coord | null | undefined): origin is Wgs84Coord {
  if (!Array.isArray(origin) || origin.length !== 2) return false;
  const [lng, lat] = origin;
  if (typeof lng !== 'number' || typeof lat !== 'number') return false;
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return false;
  if (lng < -180 || lng > 180 || lat < -90 || lat > 90) return false;
  if (Math.abs(lng) < NULL_ISLAND_EPSILON && Math.abs(lat) < NULL_ISLAND_EPSILON) return false;
  return true;
}

export function buildClientAccessibilityKey(
  parcelSg26: string | null | undefined,
  origin: Wgs84Coord | null | undefined
): string | null {
  if (!parcelSg26 || typeof parcelSg26 !== 'string') return null;
  const normalizedParcel = parcelSg26.trim().toUpperCase();
  if (!normalizedParcel || !isValidAccessibilityOrigin(origin)) return null;
  return `${normalizedParcel}|${origin[0].toFixed(COORD_DECIMALS)},${origin[1].toFixed(COORD_DECIMALS)}`;
}

function getCachedAvailableScorecard(key: string): AccessibilityScorecard | null {
  const entry = availableCache.get(key);
  if (!entry) return null;
  if (Date.now() >= entry.expiresAt) {
    availableCache.delete(key);
    return null;
  }
  // Promote to MRU
  availableCache.delete(key);
  availableCache.set(key, entry);
  return entry.scorecard;
}

function setCachedAvailableScorecard(key: string, scorecard: AccessibilityScorecard): void {
  if (scorecard.status !== 'available') return;
  if (availableCache.has(key)) {
    availableCache.delete(key);
  } else if (availableCache.size >= CLIENT_CACHE_MAX_ENTRIES) {
    const oldest = availableCache.keys().next().value;
    if (oldest !== undefined) {
      availableCache.delete(oldest);
    }
  }
  availableCache.set(key, {
    scorecard,
    expiresAt: Date.now() + CLIENT_CACHE_TTL_MS
  });
}

function emitState(key: string, nextState: SnapshotState): void {
  latestStateByKey.set(key, nextState);
  const listeners = listenersByKey.get(key);
  if (!listeners) return;
  for (const listener of listeners) {
    listener(nextState);
  }
}

function startScorecardRequest(
  key: string,
  parcelSg26: string,
  origin: Wgs84Coord,
  options: {
    forceRefresh: boolean;
    fetchImpl: typeof fetch;
    getIdToken: () => Promise<string | null>;
  }
): void {
  const { forceRefresh, fetchImpl, getIdToken } = options;

  if (forceRefresh) {
    availableCache.delete(key);
    const existing = inFlightByKey.get(key);
    if (existing) {
      existing.controller.abort();
      inFlightByKey.delete(key);
    }
  } else {
    const cached = getCachedAvailableScorecard(key);
    if (cached) {
      emitState(key, { scorecard: cached, isLoading: false, error: null });
      return;
    }
    if (inFlightByKey.has(key)) {
      emitState(key, { scorecard: null, isLoading: true, error: null });
      return;
    }
  }

  const controller = new AbortController();
  const requestId = ++requestCounter;

  emitState(key, { scorecard: null, isLoading: true, error: null });

  const promise = (async () => {
    try {
      const token = await getIdToken();
      if (controller.signal.aborted) return;

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: 'application/json'
      };
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }

      const response = await fetchImpl('/api/accessibility/scorecard', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          parcelSg26,
          origin
        }),
        signal: controller.signal
      });

      if (controller.signal.aborted) return;

      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as {
          message?: string;
          error?: string;
        };
        throw new Error(
          payload.message ||
            payload.error ||
            `Accessibility scorecard request failed (HTTP ${response.status}).`
        );
      }

      const scorecard = (await response.json()) as AccessibilityScorecard;
      if (controller.signal.aborted) return;

      if (scorecard.status === 'available') {
        setCachedAvailableScorecard(key, scorecard);
        emitState(key, { scorecard, isLoading: false, error: null });
      } else {
        // Never cache unavailable or timeout responses
        availableCache.delete(key);
        emitState(key, {
          scorecard,
          isLoading: false,
          error:
            scorecard.unavailableReason ||
            'Pedestrian street-network routing is currently unavailable for this parcel.'
        });
      }
    } catch (err: unknown) {
      if (controller.signal.aborted || isAbortError(err)) {
        return;
      }
      availableCache.delete(key);
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'Failed to compute walking contours.';
      emitState(key, {
        scorecard: null,
        isLoading: false,
        error: message
      });
    } finally {
      const current = inFlightByKey.get(key);
      if (current && current.requestId === requestId) {
        inFlightByKey.delete(key);
      }
    }
  })();

  inFlightByKey.set(key, { controller, promise, requestId });
}

export function resetParcelAccessibilityCacheForTest(): void {
  for (const record of inFlightByKey.values()) {
    record.controller.abort();
  }
  inFlightByKey.clear();
  availableCache.clear();
  latestStateByKey.clear();
  listenersByKey.clear();
}

const IDLE_STATE: SnapshotState = {
  scorecard: null,
  isLoading: false,
  error: null
};

export function useParcelAccessibility({
  parcelSg26,
  origin,
  enabled = true,
  fetchImpl = fetch,
  getIdToken = defaultGetIdToken
}: UseParcelAccessibilityOptions): UseParcelAccessibilityResult {
  const key = enabled ? buildClientAccessibilityKey(parcelSg26, origin) : null;
  const originLng = Array.isArray(origin) ? origin[0] : null;
  const originLat = Array.isArray(origin) ? origin[1] : null;

  const fetchImplRef = useRef(fetchImpl);
  const getIdTokenRef = useRef(getIdToken);
  fetchImplRef.current = fetchImpl;
  getIdTokenRef.current = getIdToken;

  const [state, setState] = useState<SnapshotState>(() => {
    if (!key) return IDLE_STATE;
    const cached = getCachedAvailableScorecard(key);
    if (cached) {
      return { scorecard: cached, isLoading: false, error: null };
    }
    return latestStateByKey.get(key) ?? IDLE_STATE;
  });

  useEffect(() => {
    if (!key || !parcelSg26 || originLng === null || originLat === null) {
      setState(IDLE_STATE);
      return;
    }

    let listeners = listenersByKey.get(key);
    if (!listeners) {
      listeners = new Set<Listener>();
      listenersByKey.set(key, listeners);
    }
    const listener: Listener = (next) => {
      setState(next);
    };
    listeners.add(listener);

    const cached = getCachedAvailableScorecard(key);
    if (cached) {
      setState({ scorecard: cached, isLoading: false, error: null });
    } else {
      startScorecardRequest(key, parcelSg26.trim(), [originLng, originLat], {
        forceRefresh: false,
        fetchImpl: fetchImplRef.current,
        getIdToken: getIdTokenRef.current
      });
    }

    return () => {
      const currentListeners = listenersByKey.get(key);
      if (currentListeners) {
        currentListeners.delete(listener);
        if (currentListeners.size === 0) {
          listenersByKey.delete(key);
          const inFlight = inFlightByKey.get(key);
          if (inFlight) {
            inFlight.controller.abort();
            inFlightByKey.delete(key);
          }
          // Clear non-cached error/unavailable state when no subscribers remain
          if (!getCachedAvailableScorecard(key)) {
            latestStateByKey.delete(key);
          }
        }
      }
    };
  }, [key, parcelSg26, originLng, originLat]);

  const retry = useCallback(() => {
    if (!key || !parcelSg26 || originLng === null || originLat === null) {
      return;
    }
    startScorecardRequest(key, parcelSg26.trim(), [originLng, originLat], {
      forceRefresh: true,
      fetchImpl: fetchImplRef.current,
      getIdToken: getIdTokenRef.current
    });
  }, [key, parcelSg26, originLng, originLat]);

  return {
    scorecard: state.scorecard,
    isLoading: state.isLoading,
    error: state.error,
    retry
  };
}
