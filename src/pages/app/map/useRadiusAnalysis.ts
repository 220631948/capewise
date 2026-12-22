/**
 * ============================================================
 * FILE: src/pages/app/map/useRadiusAnalysis.ts
 * PURPOSE:
 *   Owns the radius-analysis state cluster extracted from MapPage.tsx.
 *   Behaviour-preserving extraction — values, setters and initial values
 *   are identical to the inline declarations this replaces, so every
 *   consumer sees the same contract.
 *
 * RESPONSIBILITIES:
 *   - Hold radiusResults, analysisRadius, analysisCenter, isAnalyzing,
 *     radiusBuffer, each with its setter
 *   - Keep all handlers, effects and consumers in MapPage (the host):
 *     this hook returns state + setters only
 *
 * ARCHITECTURE ROLE:
 *   React hook consumed by MapPage (src/pages/app/MapPage.tsx). No inputs;
 *   returns exactly the six state slots MapPage consumed inline.
 *
 * DEPENDENCIES:
 *   - react (useState)
 *   - type SpatialQueryResult from @/services/spatialAnalysisBus
 *
 * DATA FLOW:
 *   Input: none.
 *   Output: the six state slots + setters MapPage consumed inline.
 * ============================================================
 */

/* eslint-disable @typescript-eslint/no-explicit-any -- radiusBuffer carries the raw Turf GeoJSON buffer, preserved verbatim from MapPage */
import { useState } from 'react';
import type { SpatialQueryResult } from '@/services/spatialAnalysisBus';

export function useRadiusAnalysis() {
  const [radiusResults, setRadiusResults] = useState<SpatialQueryResult[]>([]);
  const [analysisRadius, setAnalysisRadius] = useState<number>(500);
  const [analysisCenter, setAnalysisCenter] = useState<[number, number] | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [radiusBuffer, setRadiusBuffer] = useState<any>(null);

  return {
    radiusResults, setRadiusResults,
    analysisRadius, setAnalysisRadius,
    analysisCenter, setAnalysisCenter,
    isAnalyzing, setIsAnalyzing,
    radiusBuffer, setRadiusBuffer,
  };
}
