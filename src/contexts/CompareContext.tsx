/**
 * ============================================================
 * FILE: src/contexts/CompareContext.tsx
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's contexts layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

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
 *
 * AI AGENT NOTES:
 *   - Data is held in memory only; not persisted.
 * ============================================================
 */
import React, { createContext, useContext, useState, ReactNode } from 'react';

export type CompareItemType = 'parcel' | 'area' | 'saved-map' | 'bookmark';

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

  const addToCompare = (item: CompareItem) => {
    setCompareItems((prev) => {
      if (prev.find((i) => i.id === item.id)) return prev; // Avoid duplicates
      if (prev.length >= 4) return prev; // Max 4 items
      return [...prev, item];
    });
  };

  const removeFromCompare = (id: string) => {
    setCompareItems((prev) => prev.filter((item) => item.id !== id));
  };

  const clearCompare = () => {
    setCompareItems([]);
  };

  const isComparing = (id: string) => {
    return compareItems.some((item) => item.id === id);
  };

  return (
    <CompareContext.Provider
      value={{
        compareItems,
        addToCompare,
        removeFromCompare,
        clearCompare,
        isComparing,
      }}
    >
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
