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
 *     showGisAgent, rightRailTab and gisAgentState, each with its setter
 *   - Delegate showSpatialBuilder to the canonical Zustand overlayRegistryStore
 *     (Slice 2 store inversion — single writer).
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
 *   - react (useState, useMemo)
 *   - zustand store: useOverlayRegistry for showSpatialBuilder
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
 *   - 2026-12-13: Reconciled dual-state defect (§12.3 finding 1) —
 *     showSpatialBuilder now reads from the canonical overlayRegistryStore;
 *     DockedHUDToolbar writes the store (setSpatialBuilderOpen), this hook
 *     reads it. Single writer, single source of truth.
 *   - 2026-12-24: Scoped useOverlayRegistry subscriptions to atomic selectors
 *     so unrelated overlay mutations do not re-render MapPage consumers.
 *
 * AI AGENT NOTES:
 *   - The dual-state defect (design doc §12.3 finding 1) is FIXED:
 *     showSpatialBuilder is now sourced from the Zustand
 *     overlayRegistryStore, which is the canonical writer. This hook
 *     provides passthrough getters/setters for backward compatibility
 *     with MapPage consumers.
 * ============================================================
 */

/* eslint-disable @typescript-eslint/no-explicit-any -- gisAgentState carries the agent-core engine snapshot, preserved verbatim from MapPage */
import { useState, useMemo } from 'react';
import { useOverlayRegistry } from '@/store/overlayRegistryStore';
import type { RightRailTab } from '@/components/map/rail/MapRightRail';
import type { PendingGisAgentQueryPayload } from '@/components/agent/agentContextTypes';

export function useGisAgentShell() {
  const showSpatialBuilder = useOverlayRegistry((s) => s.showSpatialBuilder);
  const setSpatialBuilderOpen = useOverlayRegistry((s) => s.setSpatialBuilderOpen);

  const [pendingGisAgentQuery, setPendingGisAgentQuery] = useState<string | null>(null);
  const [pendingGisAgentPayload, setPendingGisAgentPayload] = useState<PendingGisAgentQueryPayload | null>(null);
  const [showGisAgent, setShowGisAgent] = useState(false);
  const [rightRailTab, setRightRailTab] = useState<RightRailTab>('agent');
  const [gisAgentState, setGisAgentState] = useState<any>(null);

  // Memoize the return object to preserve setter identity across renders
  // (MapPage effects depend on setter identity stability)
  const value = useMemo(
    () => ({
      pendingGisAgentQuery,
      setPendingGisAgentQuery,
      pendingGisAgentPayload,
      setPendingGisAgentPayload,
      showSpatialBuilder,
      setSpatialBuilderOpen: setSpatialBuilderOpen as (open: boolean) => void,
      setShowSpatialBuilder: setSpatialBuilderOpen as (open: boolean) => void,
      showGisAgent,
      setShowGisAgent,
      rightRailTab,
      setRightRailTab,
      gisAgentState,
      setGisAgentState,
    }),
    [
      pendingGisAgentQuery,
      pendingGisAgentPayload,
      showSpatialBuilder,
      setSpatialBuilderOpen,
      showGisAgent,
      rightRailTab,
      gisAgentState,
    ]
  );

  return value;
}