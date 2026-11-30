/**
 * ============================================================
 * FILE: src/pages/app/map/useMapSessionBinding.ts
 * PURPOSE:
 *   Owns the URL-session binding state cluster extracted from MapPage.tsx
 *   (Slice 1, Stage 1). Behaviour-preserving move — values, setters and
 *   initial values are identical to the inline declarations this replaces,
 *   so every consumer sees the same contract.
 *
 * RESPONSIBILITIES:
 *   - Hold searchParams/setSearchParams (react-router), the one-shot
 *     initialSession seed read (lazy, per OPT-034) and the active-layer
 *     list with its raw setter, each identical to the inline declarations
 *   - Keep all handlers, effects and URL-synchronisation in MapPage (the
 *     host): this hook returns state + setters only, matching the pattern
 *     proven by the eight extractions before it
 *
 * ARCHITECTURE ROLE:
 *   React hook consumed by MapPage (src/pages/app/MapPage.tsx). No inputs;
 *   returns exactly the five members MapPage declared inline.
 *
 * KEY ELEMENTS:
 *   - useMapSessionBinding()
 *
 * DEPENDENCIES:
 *   - react (useState), react-router (useSearchParams)
 *   - getSavedMapSessionState + type MapSessionState from
 *     @/hooks/useMapSessionPersistence
 *   - detectLighthouseAudit from ./isLighthouseAudit
 *   - migrateLegacyLayerId from @/hooks/useMapSessionPersistence
 *
 * DATA FLOW:
 *   Input: none (the route and localStorage are the inputs).
 *   Output: { searchParams, setSearchParams, initialSession,
 *   activeLayers, setActiveLayersRaw }.
 *
 * CHANGE NOTES:
 *   - 2026-11-30: Extracted from MapPage.tsx (Slice 1, Stage 1 commit 9).
 *     Defaults preserved verbatim, including the Lean-Core-Default cap
 *     (>5 persisted layers collapses cold start to erf_boundaries +
 *     zoning_dms) and the Lighthouse-audit empty-list branch.
 *
 * AI AGENT NOTES:
 *   - initialSession is intentionally read-only (no setter): it is the
 *     mount-time seed. useMapViewportState receives it as its input — do
 *     not re-read localStorage there.
 *   - The canonicalizing setter (setActiveLayers) is a MapPage handler and
 *     STAYS in the host; this hook exposes only the raw setter.
 * ============================================================
 */

import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { getSavedMapSessionState, migrateLegacyLayerId, type MapSessionState } from '@/hooks/useMapSessionPersistence';
import { detectLighthouseAudit } from './isLighthouseAudit';

export function useMapSessionBinding() {
  const [searchParams, setSearchParams] = useSearchParams();
  // OPT-034 / PERF-005: lazy initialiser, not useRef(expr). `useRef(getSaved…())`
  // re-evaluates the argument on EVERY render (only the value is discarded), so each
  // re-render paid a localStorage read + JSON.parse + legacy layer-key remap.
  const [initialSession] = useState(getSavedMapSessionState);
  const [activeLayers, setActiveLayersRaw] = useState<string[]>(
    () => {
      if (detectLighthouseAudit(typeof navigator !== 'undefined' ? navigator : undefined)) {
        return [];
      }
      const rawLayers = initialSession.activeLayers && initialSession.activeLayers.length > 0
        ? initialSession.activeLayers
        : ['erf_boundaries', 'zoning_dms', 'suburb_boundaries'];
      // Lean Core Default: Initialize cold-start viewports with only primary Land Parcels + Zoning
      // (~2-3MB payload, ~400 DOM nodes) to eliminate 45MB network storms and main-thread blocking.
      const cappedLayers = rawLayers.length <= 5 ? rawLayers : ['erf_boundaries', 'zoning_dms'];
      return Array.from(new Set(cappedLayers.map(migrateLegacyLayerId)));
    }
  );

  return {
    searchParams, setSearchParams,
    initialSession,
    activeLayers, setActiveLayersRaw,
  };
}

/** The session seed shape this hook and useMapViewportState consume. */
export type MapSessionSeed = Pick<MapSessionState, 'center' | 'zoom'> & {
  pitch?: number;
  bearing?: number;
};