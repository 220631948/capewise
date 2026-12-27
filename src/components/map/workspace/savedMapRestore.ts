/**
 * ============================================================
 * FILE: src/components/map/workspace/savedMapRestore.ts
 * PURPOSE:
 *   Shared saved-map restoration helpers used by MapPage for both the
 *   in-map Saved Views rail and `/app/maps` navigation handoffs.
 *
 * RESPONSIBILITIES:
 *   - Resolve saved `selectedParcelId` by Firestore document ID first,
 *     falling back to `erfNumber` query and local cadastre store lookup
 *   - Apply viewport, layers, style extras, parcel filters, compare tray
 *     items, selected parcel, and parcel drawer state with cancellation guards
 *
 * ARCHITECTURE ROLE:
 *   Pure/injectable workspace restore helper consumed by MapPage.tsx and
 *   unit-tested in isolation without live Firestore or DOM dependencies.
 *
 * KEY ELEMENTS:
 *   - resolveSavedMapParcel(selectedParcelId, deps)
 *   - applySavedMapRestore(savedMap, deps, options)
 *
 * DEPENDENCIES:
 *   - @/hooks/useSavedMaps (SavedMap)
 *   - @/components/map/workspace/saveViewPayload
 *
 * DATA FLOW:
 *   Input: SavedMap record, injected state setters, parcel lookup callbacks
 *   Output: Restored map viewport, layers, filters, compare tray, and parcel drawer
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created to unify `/app/maps` and in-map rail restore paths,
 *     fix Firestore `erfs` document ID lookup, and open the parcel drawer.
 *
 * AI AGENT NOTES:
 *   - Always check `isCancelled()` after async parcel lookup before mutating
 *     `selectedErf` or opening the drawer.
 * ============================================================
 */

import type { SavedMap } from '@/hooks/useSavedMaps';
import {
  extractSaveViewExtras,
  extractSaveViewFilters,
  isLegacyCameraOnlySave,
  legacySaveReason,
  type SavedParcelFilters,
} from '@/components/map/workspace/saveViewPayload';

export interface SavedMapParcelLookupDeps<TParcel> {
  getDocById: (parcelId: string) => Promise<TParcel | null>;
  queryByErfNumber: (erfNumber: string) => Promise<TParcel | null>;
  findLocalParcel: (parcelId: string) => TParcel | null;
}

/**
 * Resolves a saved parcel identifier using the canonical lookup order:
 * 1. Firestore document ID (`doc(db, 'erfs', id)`)
 * 2. Legacy Firestore `erfNumber` query (`where('erfNumber', '==', id)`)
 * 3. Local demo cadastre store (`id` or `erfNumber`)
 */
export async function resolveSavedMapParcel<TParcel>(
  selectedParcelId: string,
  deps: SavedMapParcelLookupDeps<TParcel>,
): Promise<TParcel | null> {
  const trimmedId = selectedParcelId.trim();
  if (!trimmedId) return null;

  try {
    const byDocId = await deps.getDocById(trimmedId);
    if (byDocId) return byDocId;
  } catch {
    // Fall through to erfNumber query and local cadastre store
  }

  try {
    const byErfNumber = await deps.queryByErfNumber(trimmedId);
    if (byErfNumber) return byErfNumber;
  } catch {
    // Fall through to local cadastre store
  }

  return deps.findLocalParcel(trimmedId);
}

export interface ApplySavedMapRestoreDeps<TParcel> {
  setViewState: (next: {
    longitude: number;
    latitude: number;
    zoom: number;
    pitch: number;
    bearing: number;
  }) => void;
  flyTo?: (options: {
    center: [number, number];
    zoom: number;
    pitch: number;
    bearing: number;
    duration: number;
    essential: boolean;
  }) => void;
  setActiveLayers: (layers: string[]) => void;
  setBaseMap: (baseMap: string) => void;
  setMapTheme: (theme: string) => void;
  setLayerOpacities: (updater: (prev: Record<string, number>) => Record<string, number>) => void;
  replaceMapFilters: (filters: SavedParcelFilters) => void;
  resolveParcel: (parcelId: string) => Promise<TParcel | null>;
  setSelectedErf: (parcel: TParcel) => void;
  setDrawerOpen: (open: boolean) => void;
  hasCompareItem: (id: string) => boolean;
  addToCompare: (item: {
    id: string;
    type: 'parcel';
    title: string;
    projectId: string | null;
  }) => void;
  maxCompareItems: number;
  announceRestore?: (title: string) => void;
  logLegacy?: (message: string) => void;
}

export interface ApplySavedMapRestoreOptions {
  isCancelled?: () => boolean;
  announce?: boolean;
}

/**
 * Applies a SavedMap snapshot to the map workspace and returns a promise
 * that resolves once any asynchronous parcel lookup settles.
 */
export function applySavedMapRestore<TParcel>(
  sm: SavedMap,
  deps: ApplySavedMapRestoreDeps<TParcel>,
  options?: ApplySavedMapRestoreOptions,
): Promise<void> {
  const pitch = sm.viewport.pitch || 0;
  const bearing = sm.viewport.bearing || 0;
  const logLegacy = deps.logLegacy ?? ((msg: string) => console.info(msg));

  deps.setViewState({
    longitude: sm.viewport.longitude,
    latitude: sm.viewport.latitude,
    zoom: sm.viewport.zoom,
    pitch,
    bearing,
  });

  deps.flyTo?.({
    center: [sm.viewport.longitude, sm.viewport.latitude],
    zoom: sm.viewport.zoom,
    pitch,
    bearing,
    duration: 1200,
    essential: true,
  });

  if (sm.visibleLayers && sm.visibleLayers.length > 0) {
    deps.setActiveLayers(sm.visibleLayers);
  } else {
    logLegacy(`[SavedView] ${legacySaveReason(sm)}`);
  }

  try {
    const extras = extractSaveViewExtras(
      sm as unknown as { viewport?: Record<string, unknown>; activeFilters?: Record<string, unknown> },
    );
    if (extras.baseMap) deps.setBaseMap(extras.baseMap);
    if (extras.mapTheme) deps.setMapTheme(extras.mapTheme);
    if (extras.layerOpacities) {
      deps.setLayerOpacities((prev) => ({ ...prev, ...extras.layerOpacities }));
    }
    const savedFilters = extractSaveViewFilters(
      sm as unknown as { activeFilters?: Record<string, unknown> },
    );
    if (savedFilters) {
      deps.replaceMapFilters(savedFilters);
    }
    if (isLegacyCameraOnlySave(sm as unknown as { visibleLayers?: unknown })) {
      logLegacy(`[SavedView] ${legacySaveReason(sm as unknown as { visibleLayers?: unknown })}`);
    }
  } catch (err) {
    void err;
  }

  if (sm.compareTrayIds && sm.compareTrayIds.length > 0) {
    sm.compareTrayIds.slice(0, deps.maxCompareItems).forEach((cid) => {
      if (!deps.hasCompareItem(cid)) {
        deps.addToCompare({
          id: cid,
          type: 'parcel',
          title: cid,
          projectId: sm.projectId ?? null,
        });
      }
    });
  }

  if (options?.announce) {
    deps.announceRestore?.(sm.title);
  }

  if (!sm.selectedParcelId) {
    return Promise.resolve();
  }

  return deps
    .resolveParcel(sm.selectedParcelId)
    .then((parcel) => {
      if (options?.isCancelled?.()) return;
      if (parcel) {
        deps.setSelectedErf(parcel);
        deps.setDrawerOpen(true);
      }
    })
    .catch(() => {
      // ignore lookup errors
    });
}
