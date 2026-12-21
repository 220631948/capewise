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

import React, { createContext, useContext, useMemo, ReactNode } from 'react';
import { useOverlayRegistry as useOverlayStore } from '@/store/overlayRegistryStore';

export type OverlayId =
  'detail_drawer' | 'agent_studio' | 'similar_parcels' | 'time_series' | 'legend' | 'draw_tools';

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
  const activeMajor = useOverlayStore((s) => s.activeMajorOverlay);
  const setActiveMajor = useOverlayStore((s) => s.setActiveMajorOverlay);
  const activeTool = useOverlayStore((s) => s.activePrimaryTool);
  const setActiveTool = useOverlayStore((s) => s.setActivePrimaryTool);
  const isLegendExpanded = useOverlayStore((s) => s.isLegendExpanded);
  const setLegendExpanded = useOverlayStore((s) => s.setLegendExpanded);

  // Map Zustand store state to Context OverlayId
  const activeOverlayId: OverlayId | null = useMemo(() => {
    if (activeMajor === 'right-drawer') return 'detail_drawer';
    if (activeMajor === 'gis-agent') return 'agent_studio';
    if (activeMajor === 'similar-parcels') return 'similar_parcels';
    if (activeTool === 'draw') return 'draw_tools';
    if (isLegendExpanded) return 'legend';
    return null;
  }, [activeMajor, activeTool, isLegendExpanded]);

  const openOverlay = React.useCallback(
    (id: OverlayId) => {
      switch (id) {
        case 'detail_drawer':
          setActiveMajor('right-drawer');
          break;
        case 'agent_studio':
          setActiveMajor('gis-agent');
          break;
        case 'similar_parcels':
          setActiveMajor('similar-parcels');
          break;
        case 'draw_tools':
          setActiveTool('draw');
          break;
        case 'legend':
          setLegendExpanded(true);
          break;
      }
    },
    [setActiveMajor, setActiveTool, setLegendExpanded]
  );

  const closeOverlay = React.useCallback(
    (id?: OverlayId) => {
      if (!id || activeOverlayId === id) {
        if (id === 'draw_tools') {
          setActiveTool('none');
        } else if (id === 'legend') {
          setLegendExpanded(false);
        } else {
          setActiveMajor('none');
        }
      }
    },
    [activeOverlayId, setActiveMajor, setActiveTool, setLegendExpanded]
  );

  const toggleOverlay = React.useCallback(
    (id: OverlayId) => {
      if (activeOverlayId === id) {
        closeOverlay(id);
      } else {
        openOverlay(id);
      }
    },
    [activeOverlayId, closeOverlay, openOverlay]
  );

  const isOverlayActive = React.useCallback(
    (id: OverlayId) => {
      return activeOverlayId === id;
    },
    [activeOverlayId]
  );

  const hasLargeOverlayOpen = useMemo(() => {
    return (
      activeMajor === 'right-drawer' ||
      activeMajor === 'gis-agent' ||
      activeMajor === 'similar-parcels'
    );
  }, [activeMajor]);

  const value = useMemo(
    () => ({
      activeOverlayId,
      openOverlay,
      closeOverlay,
      toggleOverlay,
      isOverlayActive,
      hasLargeOverlayOpen,
    }),
    [
      activeOverlayId,
      openOverlay,
      closeOverlay,
      toggleOverlay,
      isOverlayActive,
      hasLargeOverlayOpen,
    ]
  );

  return (
    <OverlayRegistryContext.Provider value={value}>{children}</OverlayRegistryContext.Provider>
  );
};

export const useOverlayRegistry = (): OverlayRegistryContextType => {
  const context = useContext(OverlayRegistryContext);
  if (!context) {
    throw new Error('useOverlayRegistry must be used within an OverlayRegistryProvider');
  }
  return context;
};
