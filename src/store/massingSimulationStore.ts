/**
 * ============================================================
 * FILE: src/store/massingSimulationStore.ts
 * PURPOSE:
 *   Dedicated client-side Zustand store synchronizing interactive 3D
 *   massing parameters (height, coverage, directional setbacks, street
 *   frontage edge, and solstice/equinox solar state) between
 *   MassingSimulator, Planning3DMassingView, and MapPage's live MapLibre
 *   fill-extrusion and ground-plane shadow layers.
 *
 * RESPONSIBILITIES:
 *   - Hold live simulation overrides without prop-drilling through MapPage
 *   - Sync baseline DMS 2015 defaults cleanly whenever the active parcel changes
 *   - Support solstice/equinox presets (June 21, Dec 21, Mar 20, Sep 22)
 *     and continuous time-of-day scrubbing
 *   - Provide instant, un-debounced state updates so sliders update both
 *     simulated GFA metrics and MapLibre 3D layers within one frame
 *
 * ARCHITECTURE ROLE:
 *   Shared client state store consumed by MassingSimulator.tsx and MapPage.tsx.
 *   Mirrors the dedicated-store pattern of src/store/mapHoverStore.ts.
 *
 * KEY ELEMENTS:
 *   - MassingSimulationDefaults interface
 *   - MassingSimulationState interface
 *   - useMassingSimulationStore
 *
 * DEPENDENCIES:
 *   - zustand (create)
 *   - @/services/SolarShadowService (SOLAR_DATE_PRESETS, SolarDatePresetId)
 *
 * DATA FLOW:
 *   Input: Slider/preset actions from MassingSimulator & parcel changes
 *   Output: Live override state read by MapPage 3D extrusion & shadow memos
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to synchronize MassingSimulator controls with
 *     MapPage multi-tier 3D massing and solstice shadow layers.
 *
 * AI AGENT NOTES:
 *   - Ephemeral client simulation state only; never persist Firestore docs here.
 *   - Do not debounce slider setters — instant-feedback inputs must update live.
 * ============================================================
 */

import { create } from 'zustand';
import {
  SOLAR_DATE_PRESETS,
  type SolarDatePresetId,
} from '@/services/SolarShadowService';

export interface MassingSimulationDefaults {
  height: number;
  coverage: number;
  streetSetback: number;
  commonSetback: number;
}

export interface MassingSimulationState {
  parcelKey: string | null;
  simHeight: number | null;
  simCoverage: number | null;
  streetSetback: number | null;
  commonSetback: number | null;
  streetEdgeIndex: number;
  hasCustomOverrides: boolean;
  solarPreset: SolarDatePresetId;
  solarMonth: number;
  solarDay: number;
  solarHour: number;
  showShadows: boolean;

  // Actions
  syncParcelDefaults: (parcelKey: string, defaults: MassingSimulationDefaults) => void;
  setSimHeight: (height: number) => void;
  setSimCoverage: (coverage: number) => void;
  setStreetSetback: (meters: number) => void;
  setCommonSetback: (meters: number) => void;
  setStreetEdgeIndex: (index: number) => void;
  setSolarPreset: (preset: SolarDatePresetId) => void;
  setSolarDate: (month: number, day: number) => void;
  setSolarHour: (hour: number) => void;
  setShowShadows: (show: boolean) => void;
  resetToBaseline: (defaults: MassingSimulationDefaults) => void;
}

export const useMassingSimulationStore = create<MassingSimulationState>((set) => ({
  parcelKey: null,
  simHeight: null,
  simCoverage: null,
  streetSetback: null,
  commonSetback: null,
  streetEdgeIndex: 0,
  hasCustomOverrides: false,
  solarPreset: 'winter-solstice',
  solarMonth: 6,
  solarDay: 21,
  solarHour: 12,
  showShadows: true,

  syncParcelDefaults: (parcelKey, defaults) =>
    set((state) => {
      if (state.parcelKey === parcelKey && state.simHeight !== null) {
        return state;
      }
      return {
        parcelKey,
        simHeight: defaults.height,
        simCoverage: defaults.coverage,
        streetSetback: defaults.streetSetback,
        commonSetback: defaults.commonSetback,
        streetEdgeIndex: 0,
        hasCustomOverrides: false,
      };
    }),

  setSimHeight: (height) =>
    set({
      simHeight: height,
      hasCustomOverrides: true,
    }),

  setSimCoverage: (coverage) =>
    set({
      simCoverage: coverage,
      hasCustomOverrides: true,
    }),

  setStreetSetback: (meters) =>
    set({
      streetSetback: Math.max(0, meters),
      hasCustomOverrides: true,
    }),

  setCommonSetback: (meters) =>
    set({
      commonSetback: Math.max(0, meters),
      hasCustomOverrides: true,
    }),

  setStreetEdgeIndex: (index) =>
    set({
      streetEdgeIndex: Math.max(0, Math.floor(index)),
      hasCustomOverrides: true,
    }),

  setSolarPreset: (preset) =>
    set(() => {
      const matched = SOLAR_DATE_PRESETS.find((p) => p.id === preset);
      if (!matched) {
        return { solarPreset: 'custom' };
      }
      return {
        solarPreset: matched.id,
        solarMonth: matched.month,
        solarDay: matched.day,
      };
    }),

  setSolarDate: (month, day) =>
    set({
      solarPreset: 'custom',
      solarMonth: Math.max(1, Math.min(12, Math.floor(month))),
      solarDay: Math.max(1, Math.min(31, Math.floor(day))),
    }),

  setSolarHour: (hour) =>
    set({
      solarHour: Math.max(6, Math.min(18, hour)),
    }),

  setShowShadows: (show) =>
    set({
      showShadows: show,
    }),

  resetToBaseline: (defaults) =>
    set({
      simHeight: defaults.height,
      simCoverage: defaults.coverage,
      streetSetback: defaults.streetSetback,
      commonSetback: defaults.commonSetback,
      streetEdgeIndex: 0,
      hasCustomOverrides: false,
      solarPreset: 'winter-solstice',
      solarMonth: 6,
      solarDay: 21,
      solarHour: 12,
      showShadows: true,
    }),
}));
