/**
 * ============================================================
 * FILE: src/contexts/OverlayRegistryContext.tsx
 * PURPOSE:
 *   Active Overlay Registry and Docking Coordinator for GeoVerity / CapeWise.
 *   Implements ADR-0007 by coordinating mutually exclusive panel expansions
 *   (e.g. RightDetailDrawer, GisAgentPanel, SimilarParcelsModal, TimeSeriesFilter)
 *   to ensure >=75% map canvas remains unobstructed.
 *
 * RESPONSIBILITIES:
 *   - Maintain single source of truth for open overlay IDs
 *   - Automatically collapse competing HUDs when a full inspector opens
 *   - Provide helper hooks (useOverlayRegistry) for map components
 *
 * ARCHITECTURE ROLE:
 *   Global layout coordinator context under src/contexts/ (Slice 03).
 *
 * KEY ELEMENTS:
 *   - OverlayRegistryProvider component
 *   - useOverlayRegistry custom hook
 *   - OverlayId type ('detail_drawer' | 'agent_studio' | 'similar_parcels' | 'time_series' | 'legend')
 *
 * DEPENDENCIES:
 *   - react (createContext, useContext, useState, useMemo)
 *
 * DATA FLOW:
 *   Input:
 *     openOverlay(id), closeOverlay(id), toggleOverlay(id)
 *   Output:
 *     activeOverlayId, isOverlayActive(id), hasLargeOverlayOpen boolean
 *
 * CHANGE NOTES:
 *   - Initial implementation of the Active Overlay Registry (ADR-0007)
 *   - Unified with CapeWise UI/UX unobtrusive docking guarantees
 *
 * AI AGENT NOTES:
 *   - Lightweight context with zero unnecessary re-renders
 * ============================================================
 */

import React, { createContext, useContext, useState, useMemo, ReactNode } from 'react';

export type OverlayId = 
  | 'detail_drawer' 
  | 'agent_studio' 
  | 'similar_parcels' 
  | 'time_series' 
  | 'legend' 
  | 'draw_tools';

interface OverlayRegistryContextType {
  activeOverlayId: OverlayId | null;
  openOverlay: (id: OverlayId) => void;
  closeOverlay: (id?: OverlayId) => void;
  toggleOverlay: (id: OverlayId) => void;
  isOverlayActive: (id: OverlayId) => boolean;
  hasLargeOverlayOpen: boolean;
}

const OverlayRegistryContext = createContext<OverlayRegistryContextType | undefined>(undefined);

export const OverlayRegistryProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [activeOverlayId, setActiveOverlayId] = useState<OverlayId | null>(null);

  const openOverlay = (id: OverlayId) => {
    setActiveOverlayId(id);
  };

  const closeOverlay = (id?: OverlayId) => {
    if (!id || activeOverlayId === id) {
      setActiveOverlayId(null);
    }
  };

  const toggleOverlay = (id: OverlayId) => {
    setActiveOverlayId(prev => (prev === id ? null : id));
  };

  const isOverlayActive = (id: OverlayId) => {
    return activeOverlayId === id;
  };

  const hasLargeOverlayOpen = useMemo(() => {
    return activeOverlayId === 'detail_drawer' || 
           activeOverlayId === 'agent_studio' || 
           activeOverlayId === 'similar_parcels';
  }, [activeOverlayId]);

  const value = useMemo(() => ({
    activeOverlayId,
    openOverlay,
    closeOverlay,
    toggleOverlay,
    isOverlayActive,
    hasLargeOverlayOpen
  }), [activeOverlayId, hasLargeOverlayOpen]);

  return (
    <OverlayRegistryContext.Provider value={value}>
      {children}
    </OverlayRegistryContext.Provider>
  );
};

export const useOverlayRegistry = (): OverlayRegistryContextType => {
  const context = useContext(OverlayRegistryContext);
  if (!context) {
    throw new Error('useOverlayRegistry must be used within an OverlayRegistryProvider');
  }
  return context;
};
