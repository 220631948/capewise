/**
 * ============================================================
 * FILE: src/store/mapHoverStore.ts
 * PURPOSE:
 *   Dedicated client-side Zustand store for high-frequency map pointer
 *   hover state (hoveredFeature and hoveredParcel). Isolates 60fps
 *   pointer tracking from the MapPage root component tree so hovering
 *   across parcels only re-renders subscribed leaf components.
 *
 * RESPONSIBILITIES:
 *   - Hold ephemeral hoveredFeature (GeoJSON/MapLibre feature for the
 *     dashed amber hover highlight) and hoveredParcel (viewport pixel
 *     coordinates + feature properties for ParcelHoverTooltip).
 *   - Guard setHoveredFeature with a feature-ID equality check so
 *     continuous pointer movement within the same parcel does not
 *     notify subscribers.
 *   - Guard setHoveredParcel and clearHover against redundant null or
 *     identical-payload writes.
 *   - Expose fine-grained selector hooks matching src/store/appStore.ts.
 *
 * ARCHITECTURE ROLE:
 *   Written imperatively via useMapHoverStore.getState() from MapPage
 *   pointer handlers (handleMapMouseMove, handleViewportMouseLeave).
 *   Consumed reactively by leaf subscribers ParcelHoverTooltip and
 *   ParcelHoverHighlightLayer only.
 *
 * KEY ELEMENTS:
 *   - HoveredParcelData interface
 *   - MapHoverState interface
 *   - getHoveredFeatureId(feature)
 *   - useMapHoverStore
 *   - useHoveredFeatureSelector, useHoveredParcelSelector
 *
 * DEPENDENCIES:
 *   - zustand (create)
 *
 * DATA FLOW:
 *   Input:
 *     Imperative calls to setHoveredParcel / setHoveredFeature / clearHover
 *     from MapPage pointer event handlers.
 *   Output:
 *     Fine-grained reactive updates to ParcelHoverTooltip and
 *     ParcelHoverHighlightLayer without triggering MapPage re-renders.
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Extracted hoveredFeature and hoveredParcel out of
 *     useParcelSelection (MapPage root) into a dedicated Zustand store
 *     to eliminate 60fps root workspace reconciliation on hover.
 *
 * AI AGENT NOTES:
 *   - Do not store Firestore documents or server records here; this
 *     store holds ephemeral client-side pointer state only.
 *   - Never subscribe to this store from MapPage or other high-level
 *     workspace containers.
 * ============================================================
 */
/* eslint-disable @typescript-eslint/no-explicit-any -- GeoJSON/MapLibre feature payloads are untyped at the event boundary */
import { create } from 'zustand';

export interface HoveredParcelData {
  lngLat: { x: number; y: number };
  properties: any;
}

export interface MapHoverState {
  hoveredFeature: any;
  hoveredParcel: HoveredParcelData | null;

  // Actions
  setHoveredFeature: (feature: any) => void;
  setHoveredParcel: (parcel: HoveredParcelData | null) => void;
  clearHover: () => void;
}

/**
 * Extracts a stable identifier from a MapLibre/GeoJSON feature for
 * equality guarding across pointer-move frames on the same parcel.
 */
export function getHoveredFeatureId(feature: any): string | number | null {
  if (!feature) return null;
  if (feature.id !== undefined && feature.id !== null) {
    return feature.id;
  }
  const props = feature.properties;
  if (!props) return null;
  const candidate =
    props.SL_LAND_PRCL_KEY ??
    props.OBJECTID ??
    props.SG26 ??
    props.sg26Code ??
    props.ERF_NMBR ??
    props.PRTY_NMBR ??
    props.id ??
    props.erfNumber;
  return candidate !== undefined && candidate !== null ? candidate : null;
}

export const useMapHoverStore = create<MapHoverState>((set) => ({
  hoveredFeature: null,
  hoveredParcel: null,

  setHoveredFeature: (feature) =>
    set((state) => {
      if (state.hoveredFeature === feature) return state;
      if (!feature && !state.hoveredFeature) return state;
      if (feature && state.hoveredFeature) {
        const prevId = getHoveredFeatureId(state.hoveredFeature);
        const nextId = getHoveredFeatureId(feature);
        if (prevId !== null && nextId !== null && prevId === nextId) {
          return state;
        }
      }
      return { hoveredFeature: feature };
    }),

  setHoveredParcel: (parcel) =>
    set((state) => {
      if (state.hoveredParcel === parcel) return state;
      if (!parcel && !state.hoveredParcel) return state;
      if (
        parcel &&
        state.hoveredParcel &&
        state.hoveredParcel.lngLat.x === parcel.lngLat.x &&
        state.hoveredParcel.lngLat.y === parcel.lngLat.y &&
        state.hoveredParcel.properties === parcel.properties
      ) {
        return state;
      }
      return { hoveredParcel: parcel };
    }),

  clearHover: () =>
    set((state) => {
      if (state.hoveredFeature === null && state.hoveredParcel === null) {
        return state;
      }
      return { hoveredFeature: null, hoveredParcel: null };
    }),
}));

// Fine-grained selector hooks to isolate leaf re-renders on pointer movement
export const useHoveredFeatureSelector = () => useMapHoverStore((s) => s.hoveredFeature);
export const useHoveredParcelSelector = () => useMapHoverStore((s) => s.hoveredParcel);
