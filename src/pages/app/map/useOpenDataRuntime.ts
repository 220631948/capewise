/**
 * ============================================================
 * FILE: src/pages/app/map/useOpenDataRuntime.ts
 * PURPOSE:
 *   Owns the open-data + server-health runtime state cluster extracted
 *   from MapPage.tsx (Slice 1, Stage 1). Behaviour-preserving move —
 *   values, setters and initial values are identical to the inline
 *   declarations this replaces, so every consumer sees the same contract.
 *
 * RESPONSIBILITIES:
 *   - Hold isOpenDataModalOpen, basemapMounted, oamHealth, oamErrorMsg
 *     and customSources, each with its setter
 *   - Keep all pollers, effects and consumers in MapPage (the host): this
 *     hook returns state + setters only, matching the pattern proven by
 *     useMapChromeState, useParcelSelection, useMapRuntime and
 *     useSuburbIntelligence
 *
 * ARCHITECTURE ROLE:
 *   React hook consumed by MapPage (src/pages/app/MapPage.tsx). No inputs;
 *   returns exactly the five state slots MapPage declared inline.
 *
 * KEY ELEMENTS:
 *   - useOpenDataRuntime()
 *
 * DEPENDENCIES:
 *   - react (useState)
 *
 * DATA FLOW:
 *   Input: none.
 *   Output: the five state slots + setters MapPage consumed inline.
 *
 * SCOPE NOTE:
 *   The design doc estimated ~7 units for this concern. Verified against
 *   source: the offline flag lives in ConnectionHealthContext and the
 *   injected-ODP-layer list in useImportedGeoJsonLayers — neither is
 *   MapPage state, so this hook is the five units that actually exist.
 *
 * CHANGE NOTES:
 *   - 2026-11-30: Extracted from MapPage.tsx (Slice 1, Stage 1 commit 5).
 *     Defaults preserved: modal closed, basemap unmounted, OAM 'healthy',
 *     no error, no custom sources.
 *
 * AI AGENT NOTES:
 *   - oamHealth feeds the EarthEngineStatusBanner states; its union order
 *     ('healthy' | 'degraded' | 'offline') is part of the contract.
 * ============================================================
 */

/* eslint-disable @typescript-eslint/no-explicit-any -- customSources holds heterogeneous user-imported GeoJSON layer configs, preserved verbatim from MapPage */
import { useState } from 'react';

type OamHealth = 'healthy' | 'degraded' | 'offline';

export function useOpenDataRuntime() {
  const [isOpenDataModalOpen, setIsOpenDataModalOpen] = useState(false);
  const [basemapMounted, setBasemapMounted] = useState(false);
  const [oamHealth, setOamHealth] = useState<OamHealth>('healthy');
  const [oamErrorMsg, setOamErrorMsg] = useState<string | null>(null);
  const [customSources, setCustomSources] = useState<any[]>([]);

  return {
    isOpenDataModalOpen,
    setIsOpenDataModalOpen,
    basemapMounted,
    setBasemapMounted,
    oamHealth,
    setOamHealth,
    oamErrorMsg,
    setOamErrorMsg,
    customSources,
    setCustomSources,
  };
}
