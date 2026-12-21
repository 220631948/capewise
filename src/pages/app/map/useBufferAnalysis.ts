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
 *   - Hold showBuffer, bufferFeature, bufferResults, isAnalyzingBuffer,
 *     isSavingBuffer, proximityAlert, isBufferPicking and
 *     isBufferPanelOpen, each with its setter
 *   - Keep all handlers, effects and consumers in MapPage (the host): this
 *     hook returns state + setters only, matching the pattern proven by
 *     the five extractions before it
 *
 * ARCHITECTURE ROLE:
 *   React hook consumed by MapPage (src/pages/app/MapPage.tsx). No inputs;
 *   returns exactly the eight state slots MapPage declared inline.
 *
 * KEY ELEMENTS:
 *   - useBufferAnalysis()
 *
 * DEPENDENCIES:
 *   - react (useState)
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
 *
 * AI AGENT NOTES:
 *   - KNOWN DUAL-STATE DEFECT (design doc §12.3 finding 1): showBuffer and
 *     isBufferPanelOpen ALSO exist as fields in the Zustand overlay registry
 *     (`overlayRegistryStore`), and DockedHUDToolbar writes THOSE while this
 *     hook's copies are what the map renders from. Stage 1 deliberately
 *     preserves the split (pure move); the reconciliation slice must make
 *     the store the single writer with a test proving the toolbar → map
 *     path. Do not "fix" it inside this hook.
 * ============================================================
 */

/* eslint-disable @typescript-eslint/no-explicit-any -- bufferFeature carries the raw ArcGIS/Turf feature under analysis, preserved verbatim from MapPage */
import { useState } from 'react';
import type { SpatialQueryResult } from '@/services/spatialAnalysisBus';

export function useBufferAnalysis() {
  const [showBuffer, setShowBuffer] = useState(false);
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
  const [isBufferPanelOpen, setIsBufferPanelOpen] = useState(false);
  const [isSavingBuffer, setIsSavingBuffer] = useState(false);

  return {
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
    setIsBufferPanelOpen,
    isSavingBuffer,
    setIsSavingBuffer,
  };
}
