/**
 * ============================================================
 * FILE: src/pages/app/map/useGisAgentShell.ts
 * PURPOSE:
 *   Owns the GIS-agent / spatial-builder shell state cluster extracted
 *   from MapPage.tsx (Slice 1, Stage 1). Behaviour-preserving move —
 *   values, setters and initial values are identical to the inline
 *   declarations this replaces, so every consumer sees the same contract.
 *
 * RESPONSIBILITIES:
 *   - Hold pendingGisAgentQuery (the 1-click parcel → agent bridge seed),
 *     showSpatialBuilder, showGisAgent, rightRailTab and gisAgentState,
 *     each with its setter
 *   - Keep all handlers, effects and consumers in MapPage (the host): this
 *     hook returns state + setters only, matching the pattern proven by
 *     the six extractions before it
 *
 * ARCHITECTURE ROLE:
 *   React hook consumed by MapPage (src/pages/app/MapPage.tsx). No inputs;
 *   returns exactly the five state slots MapPage declared inline.
 *
 * KEY ELEMENTS:
 *   - useGisAgentShell()
 *
 * DEPENDENCIES:
 *   - react (useState)
 *   - type RightRailTab from @/components/map/rail/MapRightRail
 *
 * DATA FLOW:
 *   Input: none.
 *   Output: the five state slots + setters MapPage consumed inline.
 *
 * CHANGE NOTES:
 *   - 2026-11-30: Extracted from MapPage.tsx (Slice 1, Stage 1 commit 8).
 *     Defaults preserved: no pending query, builder hidden, agent hidden,
 *     rail tab 'agent', no agent state.
 *
 * AI AGENT NOTES:
 *   - KNOWN DUAL-STATE DEFECT (design doc §12.3 finding 1): showSpatialBuilder
 *     ALSO exists as a Zustand overlay-registry field and DockedHUDToolbar
 *     writes that copy (setSpatialBuilderOpen) while this hook's copy drives
 *     the builder render. Preserved deliberately in Stage 1 (pure move);
 *     the reconciliation slice owns the fix. Do not merge them here.
 * ============================================================
 */

/* eslint-disable @typescript-eslint/no-explicit-any -- gisAgentState carries the agent-core engine snapshot, preserved verbatim from MapPage */
import { useState } from 'react';
import type { RightRailTab } from '@/components/map/rail/MapRightRail';

export function useGisAgentShell() {
  const [pendingGisAgentQuery, setPendingGisAgentQuery] = useState<string | null>(null);
  const [showSpatialBuilder, setShowSpatialBuilder] = useState(false);
  const [showGisAgent, setShowGisAgent] = useState(false);
  const [rightRailTab, setRightRailTab] = useState<RightRailTab>('agent');
  const [gisAgentState, setGisAgentState] = useState<any>(null);

  return {
    pendingGisAgentQuery,
    setPendingGisAgentQuery,
    showSpatialBuilder,
    setShowSpatialBuilder,
    showGisAgent,
    setShowGisAgent,
    rightRailTab,
    setRightRailTab,
    gisAgentState,
    setGisAgentState,
  };
}
