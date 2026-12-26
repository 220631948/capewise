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
 *   - Compare list is capped at 4 items.
 *   - Persisted under versioned key `capewise_compare_items_v1` with schema validation
 *     and logout cleanup via `clearPersistedCompareItems()`.
 *   - Keeps geometry-field stripping local (zero non-React imports) so global
 *     mounting never pulls Turf/SpatialComputationService into eager landing chunks.
 *
 * AI AGENT NOTES:
 *   - Storage reads/writes are guarded for SSR, private mode, and quota errors.
 * ============================================================
 */
import React, { createContext, useContext, useEffect, useRef, useState, useCallback, useMemo, ReactNode } from 'react';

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

export interface CompareItem {
  id: string;
  type: CompareItemType;
  title: string;
  subtitle?: string;
  projectId: string | null;
  data?: any; // Full property/parcel data for dual-pane compare
}

interface CompareContextType {
  compareItems: CompareItem[];
  addToCompare: (item: CompareItem) => void;
  updateCompareItemData: (
    id: string,
    data: Record<string, unknown>,
    metadata?: Partial<Pick<CompareItem, 'title' | 'subtitle'>>
  ) => void;
  removeFromCompare: (id: string) => void;
  clearCompare: () => void;
  isComparing: (id: string) => boolean;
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
 * Persists compare items to localStorage. Removes the key when empty so sign-out
 * and clear-all leave no stale storage behind. If a quota error occurs (for example
 * when items carry large geometry payloads), retries storing slim metadata only.
 */
export function persistCompareItems(items: CompareItem[]): void {
  if (typeof window === 'undefined') return;
  const normalized = normalizeCompareItems(items);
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
export const CompareProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [compareItems, setCompareItems] = useState<CompareItem[]>(loadPersistedCompareItems);
  const isFirstRender = useRef(true);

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
      setCompareItems([]);
    };
    window.addEventListener(COMPARE_CLEAR_EVENT, handleClear);
    return () => {
      window.removeEventListener(COMPARE_CLEAR_EVENT, handleClear);
    };
  }, []);

  const addToCompare = useCallback((item: CompareItem) => {
    setCompareItems((prev) => {
      if (prev.find((i) => i.id === item.id)) return prev; // Avoid duplicates
      if (prev.length >= MAX_COMPARE_ITEMS) return prev; // Max items
      const sanitizedData =
        item.data !== undefined
          ? (stripLargeGeometryFields(item.data) ?? item.data)
          : undefined;
      return [
        ...prev,
        sanitizedData !== undefined ? { ...item, data: sanitizedData } : item,
      ];
    });
  }, []);

  const updateCompareItemData = useCallback(
    (
      id: string,
      data: Record<string, unknown>,
      metadata?: Partial<Pick<CompareItem, 'title' | 'subtitle'>>
    ) => {
      const sanitizedData = stripLargeGeometryFields(data) ?? data;
      setCompareItems((prev) => {
        const index = prev.findIndex((item) => item.id === id);
        if (index === -1) return prev;
        const existing = prev[index];
        const nextTitle =
          metadata?.title && metadata.title.trim().length > 0
            ? metadata.title.trim()
            : existing.title;
        const nextSubtitle =
          metadata?.subtitle !== undefined ? metadata.subtitle : existing.subtitle;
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

  const removeFromCompare = useCallback((id: string) => {
    setCompareItems((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const clearCompare = useCallback(() => {
    setCompareItems([]);
  }, []);

  const isComparing = useCallback(
    (id: string) => {
      return compareItems.some((item) => item.id === id);
    },
    [compareItems]
  );

  const value = useMemo<CompareContextType>(
    () => ({
      compareItems,
      addToCompare,
      updateCompareItemData,
      removeFromCompare,
      clearCompare,
      isComparing,
    }),
    [compareItems, addToCompare, updateCompareItemData, removeFromCompare, clearCompare, isComparing]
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