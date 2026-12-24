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
 *   - Provide add/remove/clear/isComparing operations
 *
 * ARCHITECTURE ROLE:
 *   Lightweight global state provider for the comparison feature
 *   across the workspace.
 *
 * KEY ELEMENTS:
 *   - CompareProvider, useCompareState
 *   - MAX_COMPARE_ITEMS (exported tray cap; the single source of the "4")
 *   - CompareItem / CompareItemType types (exported)
 *
 * DEPENDENCIES:
 *   - react (createContext, useContext, useState)
 *
 * DATA FLOW:
 *   Input:
 *     children: ReactNode
 *   Output:
 *     CompareContext value consumed via useCompareState()
 *
 * CHANGE NOTES:
 *   - Compare list is capped at 4 items.
 *   - 2026-12-24: Memoized compare callbacks and provider value so ancestor
 *     re-renders preserve context reference equality when compareItems is unchanged.
 *
 * AI AGENT NOTES:
 *   - Data is held in memory only; not persisted.
 * ============================================================
 */
import React, { createContext, useCallback, useContext, useMemo, useState, ReactNode } from 'react';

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
  removeFromCompare: (id: string) => void;
  clearCompare: () => void;
  isComparing: (id: string) => boolean;
}

const CompareContext = createContext<CompareContextType | undefined>(undefined);

export const CompareProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [compareItems, setCompareItems] = useState<CompareItem[]>([]);

  const addToCompare = useCallback((item: CompareItem) => {
    setCompareItems((prev) => {
      if (prev.find((i) => i.id === item.id)) return prev; // Avoid duplicates
      if (prev.length >= MAX_COMPARE_ITEMS) return prev; // Max items
      return [...prev, item];
    });
  }, []);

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
      removeFromCompare,
      clearCompare,
      isComparing,
    }),
    [compareItems, addToCompare, removeFromCompare, clearCompare, isComparing]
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