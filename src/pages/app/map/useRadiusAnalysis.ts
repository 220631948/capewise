/**
 * ============================================================
 * FILE: src/pages/app/map/useRadiusAnalysis.ts
 * PURPOSE:
 *   Owns the radius/nearby-analysis state cluster extracted from MapPage.tsx
 *   as modularization slice M2: radius results, analysis radius/center, the
 *   analyzing flag and the rendered buffer GeoJSON. The handlers that mutate
 *   these values stay in MapPage (they depend on broad component state) and
 *   consume the returned setters, so behavior is unchanged.
 *
 * RESPONSIBILITIES:
 *   - Hold radiusResults, analysisRadius, analysisCenter, isAnalyzing,
 *     radiusBuffer state
 *   - Return both values and setters for MapPage call sites
 *
 * ARCHITECTURE ROLE:
 *   React hook for MapPage. No inputs; returns exactly the state slots MapPage
 *   previously declared inline. No prop plumbing or JSX contract change.
 *
 * KEY ELEMENTS:
 *   - useRadiusAnalysis()
 *
 * DEPENDENCIES:
 *   - react (useState), @/services/spatialAnalysisBus (SpatialQueryResult type)
 *
 * DATA FLOW:
 *   Input: none.
 *   Output: { radiusResults, analysisRadius, analysisCenter, isAnalyzing,
 *   radiusBuffer } and their setters.
 *
 * CHANGE NOTES:
 *   - 2026-11-17: Extracted from MapPage.tsx (M2). Default values preserved:
 *     radius 500m, null center/buffer, empty results, isAnalyzing false.
 *
 * AI AGENT NOTES:
 *   - Keep the [lng, lat] center form; the GIS boundary is EPSG:4326.
 *   - Null-Island [0,0] rejection still happens in the MapPage handlers.
 * ============================================================
 */

import { useState } from 'react';
import type { SpatialQueryResult } from '@/services/spatialAnalysisBus';

export function useRadiusAnalysis() {
  const [radiusResults, setRadiusResults] = useState<SpatialQueryResult[]>([]);
  const [analysisRadius, setAnalysisRadius] = useState(500);
  const [analysisCenter, setAnalysisCenter] = useState<[number, number] | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [radiusBuffer, setRadiusBuffer] = useState<any>(null);

  return {
    radiusResults,
    setRadiusResults,
    analysisRadius,
    setAnalysisRadius,
    analysisCenter,
    setAnalysisCenter,
    isAnalyzing,
    setIsAnalyzing,
    radiusBuffer,
    setRadiusBuffer,
  };
}
