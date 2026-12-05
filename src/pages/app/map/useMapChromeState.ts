/**
 * ============================================================
 * FILE: src/pages/app/map/useMapChromeState.ts
 * PURPOSE:
 *   Owns the map chrome state cluster extracted from MapPage.tsx: left-rail
 *   collapse, workspace panel expansion and width, the tools drawer open flag
 *   and the currently selected left-rail discovery tool. Behaviour-preserving
 *   move — the values and setters are identical to the inline declarations
 *   this replaces, so every consumer sees the same contract.
 *
 * RESPONSIBILITIES:
 *   - Hold sidebarCollapsed, isPanelExpanded, panelWidth, isToolsOpen and
 *     leftDiscoveryTool with their setters
 *   - Isolate the viewport-responsive panel-expansion default in one place
 *
 * ARCHITECTURE ROLE:
 *   React hook consumed by MapPage (src/pages/app/MapPage.tsx). No inputs;
 *   returns exactly the five state slots MapPage declared inline. Callers that
 *   also mutate these values (effects keyed on drawerOpen, mobile-sheet
 *   resizing) stay in MapPage and consume the returned setters.
 *
 * KEY ELEMENTS:
 *   - useMapChromeState()
 *
 * DEPENDENCIES:
 *   - react (useState)
 *   - LeftDiscoveryTool type from @/components/map/rail/LeftDiscoveryRail
 *
 * DATA FLOW:
 *   Input: none.
 *   Output: { sidebarCollapsed, setSidebarCollapsed, isPanelExpanded,
 *   setIsPanelExpanded, panelWidth, setPanelWidth, isToolsOpen,
 *   setIsToolsOpen, leftDiscoveryTool, setLeftDiscoveryTool }.
 *
 * CHANGE NOTES:
 *   - 2026-11-30: Extracted from MapPage.tsx (Slice 1, Stage 1 commit 1).
 *     Defaults preserved: sidebar collapsed false, panel expanded only on
 *     viewports >= 1024px, panel width 320, tools drawer closed, active
 *     left-rail tool 'layers'.
 *
 * AI AGENT NOTES:
 *   - The 1024px breakpoint matches the WorkspacePanelLayout slide-over
 *     threshold; changing it here changes initial map layout on every device.
 *   - isPanelExpanded is read by MapPage effects that resize the mobile sheet,
 *     so the setter identity must stay stable across renders (useState does).
 * ============================================================
 */

import { useState } from 'react';
import type { LeftDiscoveryTool } from '@/components/map/rail/LeftDiscoveryRail';

export function useMapChromeState() {
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  // Panel starts expanded on desktop (>=1024px, the WorkspacePanelLayout
  // slide-over threshold) and collapsed on smaller viewports so the map
  // and toolbar controls are usable on load (app-map QA Gate 1 P2).
  const [isPanelExpanded, setIsPanelExpanded] = useState<boolean>(() =>
    typeof window === 'undefined'
      ? true
      : window.matchMedia('(min-width: 1024px)').matches
  );
  const [panelWidth, setPanelWidth] = useState(320);
  const [isToolsOpen, setIsToolsOpen] = useState(false);
  const [leftDiscoveryTool, setLeftDiscoveryTool] = useState<LeftDiscoveryTool>('layers');

  return {
    sidebarCollapsed,
    setSidebarCollapsed,
    isPanelExpanded,
    setIsPanelExpanded,
    panelWidth,
    setPanelWidth,
    isToolsOpen,
    setIsToolsOpen,
    leftDiscoveryTool,
    setLeftDiscoveryTool,
  };
}