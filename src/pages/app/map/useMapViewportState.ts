/**
 * ============================================================
 * FILE: src/pages/app/map/useMapViewportState.ts
 * PURPOSE:
 *   Owns the viewport + map-preference state cluster extracted from
 *   MapPage.tsx (Slice 1, Stage 1). Behaviour-preserving move — values,
 *   setters and initial values are identical to the inline declarations
 *   this replaces, so every consumer sees the same contract.
 *
 * RESPONSIBILITIES:
 *   - Own INITIAL_VIEW_STATE (moved verbatim from MapPage — single
 *     definition, imported back by the host for its initialViewStateRef)
 *   - Hold viewState, viewportBBox, mapTheme, layerOpacities,
 *     showHillshade, projectMaskGeoJson, historicalYear, the time-series
 *     trio, layerPanelOpen, selectedLayerId and filterPanelOpen, each with
 *     its setter
 *   - Take the session seed as its ONLY input (initialSession) — the hook
 *     never re-reads localStorage; useMapSessionBinding is the single
 *     reader
 *   - Keep all handlers, effects and consumers in MapPage (the host)
 *
 * ARCHITECTURE ROLE:
 *   React hook consumed by MapPage (src/pages/app/MapPage.tsx). One input
 *   (the session seed); returns exactly the thirteen state slots MapPage
 *   declared inline.
 *
 * KEY ELEMENTS:
 *   - INITIAL_VIEW_STATE (moved from MapPage)
 *   - useMapViewportState(initialSession)
 *
 * DEPENDENCIES:
 *   - react (useState)
 *   - type MapSessionSeed from ./useMapSessionBinding
 *   - type TimeSeriesTargetMode / TimeSeriesFilterStrategy from
 *     @/components/map/TimeSeriesSliderHUD
 *
 * DATA FLOW:
 *   Input: initialSession (the mount-time session seed).
 *   Output: the thirteen state slots + setters MapPage consumed inline.
 *
 * CHANGE NOTES:
 *   - 2026-11-30: Extracted from MapPage.tsx (Slice 1, Stage 1 commit 10).
 *     Defaults preserved: camera seeded from the session (Cape Town centre
 *     fallback), no bbox, 'analyst-neutral' theme, no opacities, hillshade
 *     off, no mask, no historical year, time-series closed/all/exact, layer
 *     panel closed, no selected layer, filter panel closed.
 *
 * AI AGENT NOTES:
 *   - The session-seed parameter is the one deviation from the no-input
 *     pattern of hooks 1–9: re-reading localStorage here would create a
 *     second live copy of the session read (the OPT-034 hazard). Recorded
 *     in design doc §12.3.
 *   - INITIAL_VIEW_STATE must stay the single definition — MapPage imports
 *     it back for initialViewStateRef. Never re-declare it in the host.
 * ============================================================
 */

/* eslint-disable @typescript-eslint/no-explicit-any -- projectMaskGeoJson holds a user project's mask geometry, preserved verbatim from MapPage */
import { useState } from 'react';
import type { MapSessionSeed } from './useMapSessionBinding';
import type {
  TimeSeriesTargetMode,
  TimeSeriesFilterStrategy,
} from '@/components/map/TimeSeriesSliderHUD';

export const INITIAL_VIEW_STATE = {
  longitude: 18.4241, // City of Cape Town center (City Bowl / Table Bay)
  latitude: -33.9249,
  zoom: 14,
  pitch: 0,
  bearing: 0,
};

export function useMapViewportState(initialSession: MapSessionSeed) {
  const [viewState, setViewState] = useState(() => ({
    longitude: initialSession.center.lng ?? INITIAL_VIEW_STATE.longitude,
    latitude: initialSession.center.lat ?? INITIAL_VIEW_STATE.latitude,
    zoom: initialSession.zoom ?? INITIAL_VIEW_STATE.zoom,
    pitch: initialSession.pitch ?? INITIAL_VIEW_STATE.pitch,
    bearing: initialSession.bearing ?? INITIAL_VIEW_STATE.bearing,
  }));
  // 2. Viewport Spatial BBOX Optimization State
  const [viewportBBox, setViewportBBox] = useState<[number, number, number, number] | null>(null);
  const [mapTheme, setMapTheme] = useState<string>('analyst-neutral');
  const [layerOpacities, setLayerOpacities] = useState<Record<string, number>>({});
  const [showHillshade, setShowHillshade] = useState(false);
  const [projectMaskGeoJson, setProjectMaskGeoJson] = useState<any>(null);
  const [historicalYear, setHistoricalYear] = useState<number | null>(null);
  const [isTimeSeriesOpen, setIsTimeSeriesOpen] = useState(false);
  const [timeSeriesMode, setTimeSeriesMode] = useState<TimeSeriesTargetMode>('all');
  const [timeSeriesFilterStrategy, setTimeSeriesFilterStrategy] =
    useState<TimeSeriesFilterStrategy>('exact');
  const [layerPanelOpen, setLayerPanelOpen] = useState(false);
  const [selectedLayerId, setSelectedLayerId] = useState<string | null>(null);
  const [filterPanelOpen, setFilterPanelOpen] = useState(false);

  return {
    viewState,
    setViewState,
    viewportBBox,
    setViewportBBox,
    mapTheme,
    setMapTheme,
    layerOpacities,
    setLayerOpacities,
    showHillshade,
    setShowHillshade,
    projectMaskGeoJson,
    setProjectMaskGeoJson,
    historicalYear,
    setHistoricalYear,
    isTimeSeriesOpen,
    setIsTimeSeriesOpen,
    timeSeriesMode,
    setTimeSeriesMode,
    timeSeriesFilterStrategy,
    setTimeSeriesFilterStrategy,
    layerPanelOpen,
    setLayerPanelOpen,
    selectedLayerId,
    setSelectedLayerId,
    filterPanelOpen,
    setFilterPanelOpen,
  };
}
