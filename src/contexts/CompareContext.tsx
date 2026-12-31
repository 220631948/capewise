/**
 * ============================================================
 * FILE: src/contexts/CompareContext.tsx
 * PURPOSE:
 *   Manages the multi-item comparison tray. Holds up to four
 *   CompareItems (parcels, areas, saved maps, bookmarks) and exposes
 *   add/remove/clear/check operations for dual-pane or side-by-side
 *   comparison views.
 *
 * RESPONSIBILITIES:
 *   - Store the list of compare items (max 4, no duplicates)
 *   - Persist and hydrate compare items via versioned localStorage without bulky polygon geometries
 *   - Provide add/updateCompareItemData/remove/clear/isComparing operations and logout cleanup
 *
 * ARCHITECTURE ROLE:
 *   Lightweight global state provider for the comparison feature
 *   across the workspace.
 *
 * KEY ELEMENTS:
 *   - CompareProvider, useCompareState
 *   - MAX_COMPARE_ITEMS (exported tray cap; the single source of the "4")
 *   - COMPARE_STORAGE_KEY, loadPersistedCompareItems, persistCompareItems, clearPersistedCompareItems
 *   - stripLargeGeometryFields (exported localStorage payload sanitizer)
 *   - CompareItem / CompareItemType types (exported)
 *
 * DEPENDENCIES:
 *   - react (createContext, useContext, useEffect, useRef, useState)
 *
 * DATA FLOW:
 *   Input:
 *     children: ReactNode
 *   Output:
 *     CompareContext value consumed via useCompareState(); persisted to localStorage
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Updated `addToCompare` to return `AddToCompareResult`
 *     (`'added' | 'duplicate' | 'full'`) while keeping `useCallback` reference
 *     identity stable via `compareItemsRef`.
 *   - 2026-12-27: Extended auto-hydration to `type: 'area'` items via
 *     `hydrateComparisonDossierItem` and optional `suburbFetcher` prop while
 *     keeping polygon geometry stripped from localStorage persistence.
 *   - Compare list is capped at 4 items.
 *   - Persisted under versioned key `capewise_compare_items_v1` with schema validation
 *     and logout cleanup via `clearPersistedCompareItems()`.
 *   - Keeps geometry-field stripping local (zero non-React imports) so global
 *     mounting never pulls Turf/SpatialComputationService into eager landing chunks.
 *   - 2026-12-26: Replaced shared auto-hydration AbortController with per-item
 *     controllers (`controllersRef`), targeted abort on remove/force/clear/logout/unmount,
 *     and loading-state cleanup on external abort signals.
 *
 * AI AGENT NOTES:
 *   - Storage reads/writes are guarded for SSR, private mode, and quota errors.
 * ============================================================
 */
import React, { createContext, useContext, useEffect, useRef, useState, useCallback, useMemo, ReactNode } from 'react';
import type {
  ComparisonDossierEntry,
  DossierHydrationStatus,
  LiveErfFetcher,
  LiveSuburbFetcher,
} from '@/services/comparisonDossierService';

const BULKY_GEOMETRY_KEYS = new Set([
  'geometry',
  'parcelFeature',
  'zoningFeature',
  'coordinates',
  'rings',
  'geojson',
  'feature',
]);

/**
 * Removes raw GeoJSON polygon geometries and bulky feature payloads from
 * `item.data` so localStorage only ever stores slim scalar parcel attributes.
 */
export function stripGeometryForStorage(data: unknown): Record<string, unknown> | undefined {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return undefined;
  }
  const source = data as Record<string, unknown>;
  const cleaned: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(source)) {
    if (BULKY_GEOMETRY_KEYS.has(key) || value === undefined) continue;
    if (key === 'liveData' && value && typeof value === 'object' && !Array.isArray(value)) {
      const nested = stripGeometryForStorage(value);
      if (nested && Object.keys(nested).length > 0) {
        cleaned.liveData = nested;
      }
      continue;
    }
    if (key === 'properties' && value && typeof value === 'object' && !Array.isArray(value)) {
      const nestedProps: Record<string, unknown> = {};
      for (const [pKey, pVal] of Object.entries(value as Record<string, unknown>)) {
        if (BULKY_GEOMETRY_KEYS.has(pKey) || pVal === undefined) continue;
        if (typeof pVal === 'string' || typeof pVal === 'number' || typeof pVal === 'boolean' || pVal === null) {
          nestedProps[pKey] = pVal;
        }
      }
      if (Object.keys(nestedProps).length > 0) {
        cleaned.properties = nestedProps;
      }
      continue;
    }
    if (
      value === null ||
      typeof value === 'string' ||
      typeof value === 'number' ||
      typeof value === 'boolean'
    ) {
      cleaned[key] = value;
    } else if (key === 'center' || key === 'provenance' || key === 'dmsRules') {
      cleaned[key] = value;
    }
  }

  return Object.keys(cleaned).length > 0 ? cleaned : undefined;
}

const LARGE_GEOMETRY_KEYS = new Set([
  'geometry',
  'parcelFeature',
  'zoningFeature',
  'geojson',
  'feature',
]);

/**
 * Removes bulky polygon geometry and GeoJSON feature wrappers from a compare
 * item's `data` object before writing to `localStorage`.
 */
export function stripLargeGeometryFields(
  data: unknown
): Record<string, unknown> | undefined {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return undefined;
  }
  const source = data as Record<string, unknown>;
  const cleaned: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(source)) {
    if (LARGE_GEOMETRY_KEYS.has(key)) continue;
    if (key === 'liveData' && val && typeof val === 'object' && !Array.isArray(val)) {
      cleaned[key] = stripLargeGeometryFields(val);
      continue;
    }
    cleaned[key] = val;
  }
  return cleaned;
}

export type CompareItemType = 'parcel' | 'area' | 'saved-map' | 'bookmark';

/** Maximum number of items allowed in the comparison tray. */
export const MAX_COMPARE_ITEMS = 4;

export type AddToCompareResult = 'added' | 'duplicate' | 'full';

export interface CompareItem {
  id: string;
  type: CompareItemType;
  title: string;
  subtitle?: string;
  projectId: string | null;
  notes?: string;
  data?: any; // Slim property/parcel scalar attributes (never raw GeoJSON geometries in storage)
}

interface CompareContextType {
  compareItems: CompareItem[];
  dossierEntries: Record<string, ComparisonDossierEntry>;
  hydrationStatus: Record<string, DossierHydrationStatus>;
  addToCompare: (item: CompareItem) => AddToCompareResult;
  updateCompareItemData: (
    id: string,
    data: Record<string, unknown>,
    metadata?: string | Partial<Pick<CompareItem, 'title' | 'subtitle'>>
  ) => void;
  removeFromCompare: (id: string) => void;
  clearCompare: () => void;
  restoreCompareItems: (items: CompareItem[]) => void;
  isComparing: (id: string) => boolean;
  hydrateItem: (
    id: string,
    options?: { force?: boolean; signal?: AbortSignal }
  ) => Promise<ComparisonDossierEntry | null>;
  hydrateAllItems: (options?: { force?: boolean; signal?: AbortSignal }) => Promise<void>;
}

const CompareContext = createContext<CompareContextType | undefined>(undefined);

export const COMPARE_STORAGE_KEY = 'capewise_compare_items_v1';
const COMPARE_SCHEMA_VERSION = 1;
const COMPARE_CLEAR_EVENT = 'capewise:compare:clear';
const VALID_COMPARE_TYPES = new Set<CompareItemType>(['parcel', 'area', 'saved-map', 'bookmark']);

interface PersistedComparePayload {
  schemaVersion: number;
  items: CompareItem[];
}

function sanitizeCompareItem(raw: unknown): CompareItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Record<string, unknown>;
  const id = typeof candidate.id === 'string' ? candidate.id.trim() : '';
  if (!id) return null;
  if (typeof candidate.type !== 'string' || !VALID_COMPARE_TYPES.has(candidate.type as CompareItemType)) {
    return null;
  }
  const title = typeof candidate.title === 'string' ? candidate.title : '';
  if (!title) return null;
  const subtitle = typeof candidate.subtitle === 'string' ? candidate.subtitle : undefined;
  const notes = typeof candidate.notes === 'string' ? candidate.notes : undefined;
  const projectId: string | null =
    typeof candidate.projectId === 'string' ? candidate.projectId : null;

  const cleanedData =
    candidate.data !== undefined
      ? (stripLargeGeometryFields(candidate.data) ?? candidate.data)
      : undefined;

  return {
    id,
    type: candidate.type as CompareItemType,
    title,
    ...(subtitle !== undefined ? { subtitle } : {}),
    ...(notes !== undefined ? { notes } : {}),
    projectId,
    ...(cleanedData !== undefined ? { data: cleanedData } : {}),
  };
}

function normalizeCompareItems(rawItems: unknown[]): CompareItem[] {
  const seen = new Set<string>();
  const normalized: CompareItem[] = [];
  for (const raw of rawItems) {
    if (normalized.length >= MAX_COMPARE_ITEMS) break;
    const item = sanitizeCompareItem(raw);
    if (!item || seen.has(item.id)) continue;
    seen.add(item.id);
    normalized.push(item);
  }
  return normalized;
}

/**
 * Hydrates persisted compare items from localStorage with schema validation,
 * deduplication, and MAX_COMPARE_ITEMS enforcement. Safe in SSR/private mode.
 */
export function loadPersistedCompareItems(): CompareItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(COMPARE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Partial<PersistedComparePayload> | null;
    if (!parsed || parsed.schemaVersion !== COMPARE_SCHEMA_VERSION || !Array.isArray(parsed.items)) {
      return [];
    }
    return normalizeCompareItems(parsed.items);
  } catch {
    return [];
  }
}

/**
 * Persists compare items to localStorage using slim scalar attributes only
 * (stripping raw GeoJSON polygon geometries before writing). Removes the key
 * when empty so sign-out and clear-all leave no stale storage behind. If a
 * quota error still occurs, retries storing metadata without `data`.
 */
export function persistCompareItems(items: CompareItem[]): void {
  if (typeof window === 'undefined') return;
  const normalized: CompareItem[] = normalizeCompareItems(items).map((item) => {
    if (item.data === undefined) return item;
    const slimData = stripGeometryForStorage(item.data);
    if (slimData !== undefined) return { ...item, data: slimData };
    const { data: _omitted, ...rest } = item;
    return rest;
  });
  if (normalized.length === 0) {
    try {
      window.localStorage.removeItem(COMPARE_STORAGE_KEY);
    } catch {
      // Storage unavailable; keep in-memory state working.
    }
    return;
  }
  const payload: PersistedComparePayload = {
    schemaVersion: COMPARE_SCHEMA_VERSION,
    items: normalized,
  };
  try {
    window.localStorage.setItem(COMPARE_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Retry without bulky `data` payloads if quota was exceeded
    try {
      const slimPayload: PersistedComparePayload = {
        schemaVersion: COMPARE_SCHEMA_VERSION,
        items: normalized.map(({ data: _data, ...rest }) => rest),
      };
      window.localStorage.setItem(COMPARE_STORAGE_KEY, JSON.stringify(slimPayload));
    } catch {
      // Storage unavailable or quota still exceeded; keep in-memory state working.
    }
  }
}

/**
 * Clears persisted compare items from localStorage and notifies any mounted
 * CompareProvider to reset in-memory state (called on logout).
 */
export function clearPersistedCompareItems(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(COMPARE_STORAGE_KEY);
  } catch {
    // Storage unavailable; never fatal on sign-out.
  }
  try {
    window.dispatchEvent(new Event(COMPARE_CLEAR_EVENT));
  } catch {
    // Ignore environments without Event support.
  }
}

export interface CompareProviderProps {
  children?: ReactNode;
  /** Optional custom parcel fetcher (primarily for unit tests). */
  fetcher?: LiveErfFetcher;
  /** Optional custom suburb fetcher (primarily for unit tests). */
  suburbFetcher?: LiveSuburbFetcher;
  /** Whether to automatically hydrate parcel and area stubs via ComparisonDossier pipeline (default true). */
  autoHydrate?: boolean;
}

export const CompareProvider: React.FC<CompareProviderProps> = ({
  children,
  fetcher,
  suburbFetcher,
  autoHydrate = true,
}) => {
  const [compareItems, setCompareItems] = useState<CompareItem[]>(loadPersistedCompareItems);
  const [dossierEntries, setDossierEntries] = useState<Record<string, ComparisonDossierEntry>>({});
  const [hydrationStatus, setHydrationStatus] = useState<Record<string, DossierHydrationStatus>>({});
  const isFirstRender = useRef(true);
  const compareItemsRef = useRef(compareItems);
  const dossierEntriesRef = useRef(dossierEntries);
  const inFlightRef = useRef<Map<string, Promise<ComparisonDossierEntry | null>>>(new Map());
  const controllersRef = useRef<Map<string, AbortController>>(new Map());
  const mountedRef = useRef(true);

  compareItemsRef.current = compareItems;
  dossierEntriesRef.current = dossierEntries;

  const abortItemController = useCallback((id: string) => {
    const controller = controllersRef.current.get(id);
    if (controller) {
      controllersRef.current.delete(id);
      controller.abort();
    }
  }, []);

  const abortAllControllers = useCallback(() => {
    for (const controller of controllersRef.current.values()) {
      controller.abort();
    }
    controllersRef.current.clear();
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    const inFlight = inFlightRef.current;
    return () => {
      mountedRef.current = false;
      abortAllControllers();
      inFlight.clear();
    };
  }, [abortAllControllers]);

  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }
    persistCompareItems(compareItems);
  }, [compareItems]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleClear = () => {
      abortAllControllers();
      inFlightRef.current.clear();
      compareItemsRef.current = [];
      setCompareItems([]);
      setDossierEntries({});
      setHydrationStatus({});
    };
    window.addEventListener(COMPARE_CLEAR_EVENT, handleClear);
    return () => {
      window.removeEventListener(COMPARE_CLEAR_EVENT, handleClear);
    };
  }, [abortAllControllers]);

  const updateCompareItemData = useCallback(
    (
      id: string,
      data: Record<string, unknown>,
      metadata?: string | Partial<Pick<CompareItem, 'title' | 'subtitle'>>
    ) => {
      const sanitizedData = stripGeometryForStorage(data) ?? stripLargeGeometryFields(data) ?? data;
      const meta = typeof metadata === 'string' ? { title: metadata } : metadata;
      setCompareItems((prev) => {
        const index = prev.findIndex((item) => item.id === id);
        if (index === -1) return prev;
        const existing = prev[index];
        const nextTitle =
          meta?.title && meta.title.trim().length > 0
            ? meta.title.trim()
            : existing.title;
        const nextSubtitle =
          meta?.subtitle !== undefined ? meta.subtitle : existing.subtitle;
        const updated: CompareItem = {
          ...existing,
          title: nextTitle,
          ...(nextSubtitle !== undefined ? { subtitle: nextSubtitle } : {}),
          data: sanitizedData,
        };
        const next = [...prev];
        next[index] = updated;
        return next;
      });
    },
    []
  );

  const hydrateItem = useCallback(
    async (
      id: string,
      options?: { force?: boolean; signal?: AbortSignal }
    ): Promise<ComparisonDossierEntry | null> => {
      const target = compareItemsRef.current.find((item) => item.id === id);
      if (!target) return null;

      const existing = dossierEntriesRef.current[id];
      if (
        !options?.force &&
        existing &&
        (existing.hydrationStatus === 'hydrated' || existing.hydrationStatus === 'partial')
      ) {
        return existing;
      }

      if (options?.signal?.aborted) {
        return null;
      }

      const activePromise = inFlightRef.current.get(id);
      if (activePromise && !options?.force) {
        return activePromise;
      }

      if (options?.force) {
        abortItemController(id);
        inFlightRef.current.delete(id);
      }

      const previousEntry =
        existing && existing.hydrationStatus !== 'loading' ? existing : undefined;
      const controller = new AbortController();
      controllersRef.current.set(id, controller);

      const externalSignal = options?.signal;
      const handleExternalAbort = () => {
        controller.abort();
      };
      if (externalSignal) {
        if (externalSignal.aborted) {
          controller.abort();
        } else {
          externalSignal.addEventListener('abort', handleExternalAbort, { once: true });
        }
      }

      const resetAbortedLoadingState = () => {
        if (!mountedRef.current) return;
        // Only reset if this controller is still the active one for `id`
        // (i.e. not superseded by a newer `force: true` request).
        if (controllersRef.current.get(id) !== controller) return;
        const stillPresent = compareItemsRef.current.some((i) => i.id === id);
        if (!stillPresent) return;

        setHydrationStatus((prev) => {
          if (prev[id] !== 'loading') return prev;
          const next = { ...prev };
          if (previousEntry) {
            next[id] = previousEntry.hydrationStatus;
          } else {
            delete next[id];
          }
          return next;
        });

        setDossierEntries((prev) => {
          const current = prev[id];
          if (!current || current.hydrationStatus !== 'loading') return prev;
          const next = { ...prev };
          if (previousEntry) {
            next[id] = previousEntry;
          } else {
            delete next[id];
          }
          return next;
        });
      };

      if (mountedRef.current) {
        setHydrationStatus((prev) => ({ ...prev, [id]: 'loading' }));
      }

      const task: Promise<ComparisonDossierEntry | null> = (async () => {
        try {
          const {
            buildSlimStorageData,
            hydrateComparisonDossierItem,
            normalizeParcelToDossierEntry,
          } = await import('@/services/comparisonDossierService');
          if (!mountedRef.current || controller.signal.aborted) {
            resetAbortedLoadingState();
            return null;
          }

          setDossierEntries((prev) => ({
            ...prev,
            [id]: prev[id]
              ? { ...prev[id], hydrationStatus: 'loading' }
              : normalizeParcelToDossierEntry(target, null, 'loading', null),
          }));

          const entry = await hydrateComparisonDossierItem(target, {
            fetcher,
            suburbFetcher,
            signal: controller.signal,
          });
          if (!mountedRef.current || controller.signal.aborted) {
            resetAbortedLoadingState();
            return null;
          }

          // Only apply if this request is still active and the item is still in the compare tray
          if (controllersRef.current.get(id) !== controller) return null;
          const stillPresent = compareItemsRef.current.some((i) => i.id === id);
          if (!stillPresent) return null;

          setDossierEntries((prev) => ({ ...prev, [id]: entry }));
          setHydrationStatus((prev) => ({ ...prev, [id]: entry.hydrationStatus }));

          const slimData = buildSlimStorageData(entry);
          setCompareItems((prev) =>
            prev.map((item) =>
              item.id === id
                ? {
                    ...item,
                    title: entry.title || item.title,
                    data: slimData,
                  }
                : item
            )
          );
          return entry;
        } finally {
          externalSignal?.removeEventListener('abort', handleExternalAbort);
          if (controllersRef.current.get(id) === controller) {
            controllersRef.current.delete(id);
            inFlightRef.current.delete(id);
          }
        }
      })();

      inFlightRef.current.set(id, task);
      return task;
    },
    [abortItemController, fetcher, suburbFetcher]
  );

  const hydrateAllItems = useCallback(
    async (options?: { force?: boolean; signal?: AbortSignal }): Promise<void> => {
      const itemsToHydrate = compareItemsRef.current.slice(0, MAX_COMPARE_ITEMS);
      await Promise.all(
        itemsToHydrate.map((item) => hydrateItem(item.id, options))
      );
    },
    [hydrateItem]
  );

  // Automatically hydrate parcel and area stubs that lack a hydrated dossier entry.
  // Per-item controllers are managed in `controllersRef`, so adding a new item
  // never aborts unrelated in-flight hydrations.
  useEffect(() => {
    if (!autoHydrate) return;
    const unhydrated = compareItems.filter((item) => {
      if (item.type !== 'parcel' && item.type !== 'area') return false;
      const existing = dossierEntriesRef.current[item.id];
      const inFlight = inFlightRef.current.has(item.id);
      return !existing && !inFlight;
    });
    if (unhydrated.length === 0) return;

    void Promise.all(unhydrated.map((item) => hydrateItem(item.id)));
  }, [compareItems, autoHydrate, hydrateItem]);

  const addToCompare = useCallback((item: CompareItem): AddToCompareResult => {
    const current = compareItemsRef.current;
    if (current.some((i) => i.id === item.id)) {
      return 'duplicate';
    }
    if (current.length >= MAX_COMPARE_ITEMS) {
      return 'full';
    }
    const sanitizedData =
      item.data !== undefined
        ? (stripLargeGeometryFields(item.data) ?? item.data)
        : undefined;
    const nextItem =
      sanitizedData !== undefined ? { ...item, data: sanitizedData } : item;
    compareItemsRef.current = [...current, nextItem];
    setCompareItems((prev) => {
      if (prev.some((i) => i.id === item.id)) return prev; // Avoid duplicates
      if (prev.length >= MAX_COMPARE_ITEMS) return prev; // Max items
      return [...prev, nextItem];
    });
    return 'added';
  }, []);

  const removeFromCompare = useCallback(
    (id: string) => {
      abortItemController(id);
      inFlightRef.current.delete(id);
      compareItemsRef.current = compareItemsRef.current.filter((item) => item.id !== id);
      setCompareItems((prev) => prev.filter((item) => item.id !== id));
      setDossierEntries((prev) => {
        if (!(id in prev)) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      });
      setHydrationStatus((prev) => {
        if (!(id in prev)) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      });
    },
    [abortItemController]
  );

  const clearCompare = useCallback(() => {
    abortAllControllers();
    inFlightRef.current.clear();
    compareItemsRef.current = [];
    setCompareItems([]);
    setDossierEntries({});
    setHydrationStatus({});
  }, [abortAllControllers]);

  const restoreCompareItems = useCallback(
    (items: CompareItem[]) => {
      abortAllControllers();
      inFlightRef.current.clear();
      const normalized = normalizeCompareItems(items);
      compareItemsRef.current = normalized;
      setCompareItems(normalized);
      setDossierEntries({});
      setHydrationStatus({});
      persistCompareItems(normalized);
    },
    [abortAllControllers]
  );

  const isComparing = useCallback(
    (id: string) => {
      return compareItems.some((item) => item.id === id);
    },
    [compareItems]
  );

  const value = useMemo<CompareContextType>(
    () => ({
      compareItems,
      dossierEntries,
      hydrationStatus,
      addToCompare,
      updateCompareItemData,
      removeFromCompare,
      clearCompare,
      restoreCompareItems,
      isComparing,
      hydrateItem,
      hydrateAllItems,
    }),
    [
      compareItems,
      dossierEntries,
      hydrationStatus,
      addToCompare,
      updateCompareItemData,
      removeFromCompare,
      clearCompare,
      restoreCompareItems,
      isComparing,
      hydrateItem,
      hydrateAllItems,
    ]
  );

  return (
    <CompareContext.Provider value={value}>
      {children}
    </CompareContext.Provider>
  );
};

export const useCompareState = () => {
  const context = useContext(CompareContext);
  if (context === undefined) {
    throw new Error('useCompareState must be used within a CompareProvider');
  }
  return context;
};