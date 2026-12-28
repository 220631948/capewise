/**
 * ============================================================
 * FILE: src/store/massingStore.ts
 * PURPOSE:
 *   Dedicated client-side Zustand store synchronizing interactive 3D
 *   massing controls (Parcel3DMassingCard, MassingSimulator) with the
 *   live MapLibre 3D zoning extrusion layer (Parcel3DMassingLayer).
 *   Isolates high-frequency slider updates from the MapPage root tree
 *   so dragging sliders never triggers root workspace re-renders.
 *
 * RESPONSIBILITIES:
 *   - Hold active parcelId, heightMode ('wallPlate' | 'roof'), applySetbacks,
 *     optional height/coverage/setback overrides, solar hour & month, and
 *     solar shadow visibility.
 *   - Auto-activate 3D envelope rendering when a user interacts with massing
 *     controls or sliders.
 *   - Automatically reset all simulation overrides cleanly whenever the
 *     selected parcel ID changes (per drawer/types.ts reset convention) or
 *     when Reset to DMS 2015 Rights is triggered.
 *   - Expose fine-grained selector hooks matching src/store/mapHoverStore.ts.
 *
 * ARCHITECTURE ROLE:
 *   Shared client store written by Parcel3DMassingCard, MassingSimulator,
 *   and imperative MapPage parcel-selection effects (via getState()).
 *   Subscribed reactively by leaf components only (Parcel3DMassingLayer,
 *   Parcel3DMassingCard, MassingSimulator).
 *
 * KEY ELEMENTS:
 *   - MassingHeightMode
 *   - MassingState
 *   - useMassingStore
 *   - Fine-grained selector hooks
 *
 * DEPENDENCIES:
 *   - zustand (create)
 *
 * DATA FLOW:
 *   Input:
 *     User interactions in Parcel3DMassingCard / MassingSimulator and
 *     selected parcel ID transitions from MapPage.
 *   Output:
 *     Reactive 3D massing parameters for Parcel3DMassingLayer and
 *     synchronized UI state across drawer massing cards.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to sync massing sliders, height mode, setbacks,
 *     and Southern Hemisphere solar shadow projections to live MapLibre
 *     3D parcel extrusions without root MapPage re-renders.
 *
 * AI AGENT NOTES:
 *   - Never subscribe to useMassingStore() directly inside MapPage.tsx;
 *     use imperative useMassingStore.getState() in MapPage effects and
 *     subscribe only inside leaf components such as Parcel3DMassingLayer.
 * ============================================================
 */

import { create } from 'zustand';

export type MassingHeightMode = 'wallPlate' | 'roof';

export const DEFAULT_SOLAR_HOUR = 12;
export const DEFAULT_SOLAR_MONTH = 6;

export interface MassingState {
  parcelId: string | null;
  heightMode: MassingHeightMode;
  applySetbacks: boolean;
  isEnvelopeAutoActivated: boolean;
  heightOverrideMeters: number | null;
  coverageOverridePercent: number | null;
  streetSetbackOverrideMeters: number | null;
  commonSetbackOverrideMeters: number | null;
  solarHour: number;
  solarMonth: number;
  solarShadowEnabled: boolean;

  // Actions
  syncParcelId: (parcelId: string | null) => void;
  setHeightMode: (mode: MassingHeightMode) => void;
  setApplySetbacks: (apply: boolean) => void;
  setHeightOverrideMeters: (height: number | null) => void;
  setCoverageOverridePercent: (coverage: number | null) => void;
  setStreetSetbackOverrideMeters: (meters: number | null) => void;
  setCommonSetbackOverrideMeters: (meters: number | null) => void;
  setSolarHour: (hour: number) => void;
  setSolarMonth: (month: number) => void;
  setSolarShadowEnabled: (enabled: boolean) => void;
  resetOverrides: () => void;
  resetAll: (parcelId?: string | null) => void;
}

const DEFAULT_SIMULATION_STATE = {
  heightMode: 'wallPlate' as MassingHeightMode,
  applySetbacks: false,
  heightOverrideMeters: null as number | null,
  coverageOverridePercent: null as number | null,
  streetSetbackOverrideMeters: null as number | null,
  commonSetbackOverrideMeters: null as number | null,
  solarHour: DEFAULT_SOLAR_HOUR,
  solarMonth: DEFAULT_SOLAR_MONTH,
  solarShadowEnabled: false,
};

function normalizeParcelId(parcelId: string | number | null | undefined): string | null {
  if (parcelId === null || parcelId === undefined) return null;
  const trimmed = String(parcelId).trim();
  return trimmed.length > 0 ? trimmed : null;
}

export const useMassingStore = create<MassingState>((set) => ({
  parcelId: null,
  ...DEFAULT_SIMULATION_STATE,
  isEnvelopeAutoActivated: false,

  syncParcelId: (parcelId) =>
    set((state) => {
      const normalized = normalizeParcelId(parcelId);
      if (state.parcelId === normalized) {
        return state;
      }
      return {
        parcelId: normalized,
        ...DEFAULT_SIMULATION_STATE,
        isEnvelopeAutoActivated: false,
      };
    }),

  setHeightMode: (mode) =>
    set((state) => {
      if (
        state.heightMode === mode &&
        state.heightOverrideMeters === null &&
        state.isEnvelopeAutoActivated
      ) {
        return state;
      }
      return {
        heightMode: mode,
        heightOverrideMeters: null,
        isEnvelopeAutoActivated: true,
      };
    }),

  setApplySetbacks: (apply) =>
    set((state) => {
      const nextAutoActivated = apply ? true : state.isEnvelopeAutoActivated;
      if (
        state.applySetbacks === apply &&
        state.isEnvelopeAutoActivated === nextAutoActivated
      ) {
        return state;
      }
      return {
        applySetbacks: apply,
        isEnvelopeAutoActivated: nextAutoActivated,
      };
    }),

  setHeightOverrideMeters: (height) =>
    set((state) => {
      const nextHeight =
        typeof height === 'number' && Number.isFinite(height) ? height : null;
      const nextAutoActivated =
        nextHeight !== null ? true : state.isEnvelopeAutoActivated;
      if (
        state.heightOverrideMeters === nextHeight &&
        state.isEnvelopeAutoActivated === nextAutoActivated
      ) {
        return state;
      }
      return {
        heightOverrideMeters: nextHeight,
        isEnvelopeAutoActivated: nextAutoActivated,
      };
    }),

  setCoverageOverridePercent: (coverage) =>
    set((state) => {
      const nextCoverage =
        typeof coverage === 'number' && Number.isFinite(coverage) ? coverage : null;
      const nextAutoActivated =
        nextCoverage !== null ? true : state.isEnvelopeAutoActivated;
      if (
        state.coverageOverridePercent === nextCoverage &&
        state.isEnvelopeAutoActivated === nextAutoActivated
      ) {
        return state;
      }
      return {
        coverageOverridePercent: nextCoverage,
        isEnvelopeAutoActivated: nextAutoActivated,
      };
    }),

  setStreetSetbackOverrideMeters: (meters) =>
    set((state) => {
      const nextMeters =
        typeof meters === 'number' && Number.isFinite(meters) ? Math.max(0, meters) : null;
      const nextApplySetbacks = nextMeters !== null ? true : state.applySetbacks;
      const nextAutoActivated =
        nextMeters !== null ? true : state.isEnvelopeAutoActivated;
      if (
        state.streetSetbackOverrideMeters === nextMeters &&
        state.applySetbacks === nextApplySetbacks &&
        state.isEnvelopeAutoActivated === nextAutoActivated
      ) {
        return state;
      }
      return {
        streetSetbackOverrideMeters: nextMeters,
        applySetbacks: nextApplySetbacks,
        isEnvelopeAutoActivated: nextAutoActivated,
      };
    }),

  setCommonSetbackOverrideMeters: (meters) =>
    set((state) => {
      const nextMeters =
        typeof meters === 'number' && Number.isFinite(meters) ? Math.max(0, meters) : null;
      const nextApplySetbacks = nextMeters !== null ? true : state.applySetbacks;
      const nextAutoActivated =
        nextMeters !== null ? true : state.isEnvelopeAutoActivated;
      if (
        state.commonSetbackOverrideMeters === nextMeters &&
        state.applySetbacks === nextApplySetbacks &&
        state.isEnvelopeAutoActivated === nextAutoActivated
      ) {
        return state;
      }
      return {
        commonSetbackOverrideMeters: nextMeters,
        applySetbacks: nextApplySetbacks,
        isEnvelopeAutoActivated: nextAutoActivated,
      };
    }),

  setSolarHour: (hour) =>
    set((state) => {
      const clamped = Math.max(6, Math.min(18, Math.round(hour)));
      if (
        state.solarHour === clamped &&
        state.solarShadowEnabled &&
        state.isEnvelopeAutoActivated
      ) {
        return state;
      }
      return {
        solarHour: clamped,
        solarShadowEnabled: true,
        isEnvelopeAutoActivated: true,
      };
    }),

  setSolarMonth: (month) =>
    set((state) => {
      const clamped = Math.max(1, Math.min(12, Math.round(month)));
      if (
        state.solarMonth === clamped &&
        state.solarShadowEnabled &&
        state.isEnvelopeAutoActivated
      ) {
        return state;
      }
      return {
        solarMonth: clamped,
        solarShadowEnabled: true,
        isEnvelopeAutoActivated: true,
      };
    }),

  setSolarShadowEnabled: (enabled) =>
    set((state) => {
      if (state.solarShadowEnabled === enabled) return state;
      return { solarShadowEnabled: enabled };
    }),

  resetOverrides: () =>
    set((state) => ({
      parcelId: state.parcelId,
      ...DEFAULT_SIMULATION_STATE,
    })),

  resetAll: (parcelId = null) =>
    set({
      parcelId: normalizeParcelId(parcelId),
      ...DEFAULT_SIMULATION_STATE,
      isEnvelopeAutoActivated: false,
    }),
}));

// Fine-grained selector hooks to isolate leaf re-renders
export const useMassingHeightMode = () => useMassingStore((s) => s.heightMode);
export const useMassingApplySetbacks = () => useMassingStore((s) => s.applySetbacks);
export const useMassingAutoActivated = () => useMassingStore((s) => s.isEnvelopeAutoActivated);
export const useMassingSolarShadowEnabled = () => useMassingStore((s) => s.solarShadowEnabled);
