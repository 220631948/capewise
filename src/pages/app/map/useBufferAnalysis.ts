/**
 * ============================================================
 * FILE: src/pages/app/map/useBufferAnalysis.ts
 * PURPOSE:
 *   Owns the parametric-buffer + proximity-analysis state cluster
 *   extracted from MapPage.tsx (Slice 1, Stage 1). Behaviour-preserving
 *   move — values, setters and initial values are identical to the inline
 *   declarations this replaces, so every consumer sees the same contract.
 *
 * RESPONSIBILITIES:
 *   - Hold bufferFeature, bufferResults, isAnalyzingBuffer,
 *     isSavingBuffer, proximityAlert, isBufferPicking, each with its setter
 *   - Delegate showBuffer, isBufferPanelOpen to the canonical Zustand
 *     overlayRegistryStore (Slice 2 store inversion — single writer).
 *   - Keep all handlers, effects and consumers in MapPage (the host):
 *     this hook returns state + setters only, matching the pattern proven
 *     by the five extractions before it
 *
 * ARCHITECTURE ROLE:
 *   React hook consumed by MapPage (src/pages/app/MapPage.tsx). No inputs;
 *   returns exactly the eight state slots MapPage consumed inline.
 *
 * KEY ELEMENTS:
 *   - useBufferAnalysis()
 *
 * DEPENDENCIES:
 *   - react (useState)
 *   - zustand store: useOverlayRegistry for showBuffer/isBufferPanelOpen
 *   - type SpatialQueryResult from @/services/spatialAnalysisBus
 *
 * DATA FLOW:
 *   Input: none.
 *   Output: the eight state slots + setters MapPage consumed inline.
 *
 * CHANGE NOTES:
 *   - 2026-11-30: Extracted from MapPage.tsx (Slice 1, Stage 1 commit 7).
 *     Defaults preserved: buffer hidden, no feature/results, not analyzing,
 *     not saving, no proximity alert, not picking, panel closed.
 *   - 2026-12-13: Reconciled dual-state defect (§12.3 finding 1) —
 *     showBuffer and isBufferPanelOpen now read from the canonical
 *     overlayRegistryStore; DockedHUDToolbar writes the store, this hook
 *     reads it. Single writer, single source of truth.
 *   - 2026-12-24: Scoped useOverlayRegistry subscriptions to atomic selectors
 *     so unrelated overlay mutations do not re-render MapPage consumers.
 *
 * AI AGENT NOTES:
 *   - The dual-state defect (design doc §12.3 finding 1) is FIXED:
 *     showBuffer/isBufferPanelOpen are now sourced from the Zustand
 *     overlayRegistryStore, which is the canonical writer. This hook
 *     provides passthrough getters/setters for backward compatibility
 *     with MapPage consumers.
 * ============================================================
 */

/* eslint-disable @typescript-eslint/no-explicit-any -- bufferFeature carries the raw ArcGIS/Turf feature under analysis, preserved verbatim from MapPage */
import { useState, useMemo } from 'react';
import { useOverlayRegistry } from '@/store/overlayRegistryStore';
import type { SpatialQueryResult } from '@/services/spatialAnalysisBus';

export function useBufferAnalysis() {
  const showBuffer = useOverlayRegistry((s) => s.showBuffer);
  const setShowBuffer = useOverlayRegistry((s) => s.setShowBuffer);
  const isBufferPanelOpen = useOverlayRegistry((s) => s.isBufferPanelOpen);
  const setBufferPanelOpen = useOverlayRegistry((s) => s.setBufferPanelOpen);

  const [bufferFeature, setBufferFeature] = useState<any>(null);
  const [bufferResults, setBufferResults] = useState<SpatialQueryResult[]>([]);
  const [isAnalyzingBuffer, setIsAnalyzingBuffer] = useState(false);
  // Proximity Alert state for user drawing vs critical utility POIs
  const [proximityAlert, setProximityAlert] = useState<{
    poiName: string;
    distance: number;
    type: string;
  } | null>(null);
  const [isBufferPicking, setIsBufferPicking] = useState(false);
  const [isSavingBuffer, setIsSavingBuffer] = useState(false);

  // Memoize the return object to preserve setter identity across renders
  // (MapPage effects depend on setter identity stability)
  const value = useMemo(
    () => ({
      showBuffer,
      setShowBuffer,
      bufferFeature,
      setBufferFeature,
      bufferResults,
      setBufferResults,
      isAnalyzingBuffer,
      setIsAnalyzingBuffer,
      proximityAlert,
      setProximityAlert,
      isBufferPicking,
      setIsBufferPicking,
      isBufferPanelOpen,
      setBufferPanelOpen,
      setIsBufferPanelOpen: setBufferPanelOpen,
      isSavingBuffer,
      setIsSavingBuffer,
    }),
    [
      showBuffer,
      setShowBuffer,
      bufferFeature,
      bufferResults,
      isAnalyzingBuffer,
      proximityAlert,
      isBufferPicking,
      isBufferPanelOpen,
      setBufferPanelOpen,
      isSavingBuffer,
    ]
  );

  return value;
}
