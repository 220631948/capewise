/**
 * ============================================================
 * FILE: src/pages/app/map/useSuburbIntelligence.ts
 * PURPOSE:
 *   Owns the suburb-intelligence state cluster extracted from MapPage.tsx
 *   (Slice 1, Stage 1). Behaviour-preserving move — values, setters and
 *   initial values are identical to the inline declarations this replaces,
 *   so every consumer sees the same contract.
 *
 * RESPONSIBILITIES:
 *   - Hold the suburb list + loading/error + map metric, the choropleth
 *     cluster (visibility, metric, features, error, loading), market chat,
 *     price heatmap, project pulse, suburb scan, crime category and the
 *     webgl availability flag, each with its setter
 *   - Keep all fetchers, effects and consumers in MapPage (the host): this
 *     hook returns state + setters only, matching the pattern proven by
 *     useMapChromeState, useParcelSelection, useMapRuntime and
 *     useRadiusAnalysis
 *
 * ARCHITECTURE ROLE:
 *   React hook consumed by MapPage (src/pages/app/MapPage.tsx). No inputs;
 *   returns exactly the fifteen state slots MapPage declared inline.
 *
 * KEY ELEMENTS:
 *   - useSuburbIntelligence()
 *
 * DEPENDENCIES:
 *   - react (useState)
 *   - type SuburbListItem from @/types/suburb
 *   - isWebGL2Available from @/utils/webgl
 *
 * DATA FLOW:
 *   Input: none.
 *   Output: the fifteen state slots + setters MapPage consumed inline.
 *
 * CHANGE NOTES:
 *   - 2026-11-30: Extracted from MapPage.tsx (Slice 1, Stage 1 commit 4).
 *     Defaults preserved verbatim, including the two TRUE defaults
 *     (showProjectPulse, showSuburbScan), the choropleth OFF default with
 *     its 374 KB artifact rationale comment, and the webgl probe.
 *
 * AI AGENT NOTES:
 *   - showProjectPulse / showSuburbScan default to true — do not "fix" them
 *     to false; that would change which layers render on cold start.
 *   - webglAvailable's initialiser must stay browser-guarded and
 *     try/catch-safe (isWebGL2Available is); tests render inside jsdom.
 * ============================================================
 */

/* eslint-disable @typescript-eslint/no-explicit-any -- choropleth feature payloads are untyped upstream (generated artifact); typing them is a separate concern */
import { useState } from 'react';
import type { SuburbListItem } from '@/types/suburb';
import { isWebGL2Available } from '@/utils/webgl';

type SuburbMapMetric = 'medianValueZar' | 'zarPerSqm' | 'propertyCount' | 'valueChangePct';
type CrimeCategory = 'burglary' | 'contact' | 'theft';

export function useSuburbIntelligence() {
  const [suburbs, setSuburbs] = useState<SuburbListItem[]>([]);
  const [isSuburbsLoading, setIsSuburbsLoading] = useState(false);
  const [suburbsError, setSuburbsError] = useState<string | null>(null);
  const [suburbMapMetric, setSuburbMapMetric] = useState<SuburbMapMetric>('medianValueZar');
  const [showSuburbChoropleth, setShowSuburbChoropleth] = useState(false);
  const [showPriceHeatmap, setShowPriceHeatmap] = useState(false);
  const [showProjectPulse, setShowProjectPulse] = useState(true);
  const [showSuburbScan, setShowSuburbScan] = useState(true);
  // Suburb valuation choropleth. Off by default: it needs a 374 KB generated
  // artifact (`npm run data:suburbs`) and a valuation-roll fetch, so turning it
  // on by default would cost both on every map load for a layer most sessions
  // never look at.
  const [suburbChoroplethMetric, setSuburbChoroplethMetric] =
    useState<SuburbMapMetric>('medianValueZar');
  const [suburbChoroplethFeatures, setSuburbChoroplethFeatures] = useState<any[]>([]);
  const [suburbChoroplethError, setSuburbChoroplethError] = useState<string | null>(null);
  const [suburbChoroplethLoading, setSuburbChoroplethLoading] = useState(false);
  const [showMarketChat, setShowMarketChat] = useState(false);
  const [webglAvailable, setWebglAvailable] = useState(() =>
    typeof window !== 'undefined' ? isWebGL2Available() : false
  );
  const [crimeCategory, setCrimeCategory] = useState<CrimeCategory>('burglary');

  return {
    suburbs,
    setSuburbs,
    isSuburbsLoading,
    setIsSuburbsLoading,
    suburbsError,
    setSuburbsError,
    suburbMapMetric,
    setSuburbMapMetric,
    showSuburbChoropleth,
    setShowSuburbChoropleth,
    showPriceHeatmap,
    setShowPriceHeatmap,
    showProjectPulse,
    setShowProjectPulse,
    showSuburbScan,
    setShowSuburbScan,
    suburbChoroplethMetric,
    setSuburbChoroplethMetric,
    suburbChoroplethFeatures,
    setSuburbChoroplethFeatures,
    suburbChoroplethError,
    setSuburbChoroplethError,
    suburbChoroplethLoading,
    setSuburbChoroplethLoading,
    showMarketChat,
    setShowMarketChat,
    webglAvailable,
    setWebglAvailable,
    crimeCategory,
    setCrimeCategory,
  };
}
