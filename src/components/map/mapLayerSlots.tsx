/**
 * ============================================================
 * FILE: src/components/map/mapLayerSlots.tsx
 * PURPOSE:
 *   Canonical MapLibre GL slot anchor definitions, guarded beforeId
 *   resolution, and declarative MapSlotAnchors component. Keeps every
 *   static and dynamic layer in its assigned cartographic band
 *   (raster < overlay < buffer < selection < draw) without sibling
 *   data-layer beforeId chains or runtime flicker.
 *
 * RESPONSIBILITIES:
 *   - Export the four permanent slot anchor IDs in ascending order:
 *     capewise-slot-raster, capewise-slot-overlay, capewise-slot-buffer,
 *     capewise-slot-selection
 *   - Provide an empty, non-interactive GeoJSON FeatureCollection and
 *     zero-opacity paint so slot anchors never intercept pointer events
 *     or queryRenderedFeatures calls
 *   - Guard dynamic beforeId bindings via resolveSlotBeforeId so missing
 *     anchors during basemap or style switches never throw MapLibre errors
 *   - Export MapSlotAnchors accepting injected SourceComponent and
 *     LayerComponent so MapPage never eagerly imports react-map-gl/maplibre
 *
 * ARCHITECTURE ROLE:
 *   Shared zero-maplibre-import contract consumed by MapPage.tsx,
 *   useSlotBeforeId.ts, SuburbChoroplethLayer.tsx, and unit tests.
 *
 * KEY ELEMENTS:
 *   - MAP_SLOT_IDS / MAP_SLOT_ORDER / MapSlotId
 *   - MAP_SLOT_ANCHOR_SOURCE_ID / EMPTY_SLOT_FEATURE_COLLECTION / SLOT_ANCHOR_PAINT
 *   - MAP_SLOT_ANCHOR_LAYERS (for base MapLibre style definitions)
 *   - isSlotAnchorId / resolveSlotBeforeId
 *   - MapSlotAnchors component
 *
 * DEPENDENCIES:
 *   - react (React.memo)
 *   - No maplibre-gl or react-map-gl runtime imports (preserves lazy chunks)
 *
 * DATA FLOW:
 *   Input: MapLibre map instance or ref + target MapSlotId
 *   Output: Guarded beforeId string (when anchor exists) or undefined;
 *     four invisible fill anchor layers mounted on the map style
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Initial creation to replace unanchored dynamic layer
 *     appends with permanent invisible GeoJSON slot anchor layers.
 *
 * AI AGENT NOTES:
 *   - Never add runtime imports of maplibre-gl or react-map-gl/maplibre here.
 *   - Only permanent slot anchor IDs from MAP_SLOT_IDS may be used as beforeId
 *     targets; never chain beforeId against sibling data layers.
 * ============================================================
 */
/* eslint-disable @typescript-eslint/no-explicit-any -- SourceComponent/LayerComponent match MapPage's dynamic mapViewportBundle primitives */
import React from 'react';

export const MAP_SLOT_IDS = {
  RASTER: 'capewise-slot-raster',
  OVERLAY: 'capewise-slot-overlay',
  BUFFER: 'capewise-slot-buffer',
  SELECTION: 'capewise-slot-selection',
} as const;

export type MapSlotId = (typeof MAP_SLOT_IDS)[keyof typeof MAP_SLOT_IDS];

export const MAP_SLOT_ORDER: readonly MapSlotId[] = [
  MAP_SLOT_IDS.RASTER,
  MAP_SLOT_IDS.OVERLAY,
  MAP_SLOT_IDS.BUFFER,
  MAP_SLOT_IDS.SELECTION,
] as const;

export const MAP_SLOT_ANCHOR_SOURCE_ID = 'capewise-slot-anchors' as const;

export const EMPTY_SLOT_FEATURE_COLLECTION: GeoJSON.FeatureCollection = {
  type: 'FeatureCollection',
  features: [],
};

export const SLOT_ANCHOR_PAINT = {
  'fill-opacity': 0,
} as const;

export const MAP_SLOT_ANCHOR_LAYERS = MAP_SLOT_ORDER.map((id) => ({
  id,
  type: 'fill' as const,
  source: MAP_SLOT_ANCHOR_SOURCE_ID,
  paint: {
    'fill-opacity': 0,
  },
}));

const SLOT_ID_SET: ReadonlySet<string> = new Set(MAP_SLOT_ORDER);

export function isSlotAnchorId(id: string | undefined): id is MapSlotId {
  return typeof id === 'string' && SLOT_ID_SET.has(id);
}

export interface SlotAnchorMapLike {
  getLayer?: (id: string) => unknown;
  getMap?: () => SlotAnchorMapLike | null | undefined;
}

export type SlotAnchorMapInput =
  | SlotAnchorMapLike
  | { current: SlotAnchorMapLike | null | undefined }
  | null
  | undefined;

/**
 * Resolves a MapLibre Map-like instance from either a direct Map instance,
 * a react-map-gl MapRef (with .getMap()), or a React RefObject wrapping either.
 */
function unwrapMapInstance(mapOrRef: SlotAnchorMapInput): SlotAnchorMapLike | null {
  if (!mapOrRef) return null;
  const candidate: SlotAnchorMapLike | null | undefined =
    'current' in mapOrRef ? mapOrRef.current : mapOrRef;
  if (!candidate) return null;
  if (typeof candidate.getMap === 'function') {
    return candidate.getMap() ?? null;
  }
  return candidate;
}

/**
 * Guard dynamic `beforeId` values against missing slot anchors during basemap
 * or style switches. Returns `slotId` only when the target anchor layer exists
 * on the active MapLibre style; otherwise returns `undefined`.
 */
export function resolveSlotBeforeId(
  mapOrRef: SlotAnchorMapInput,
  slotId: MapSlotId | undefined
): MapSlotId | undefined {
  if (!slotId || !isSlotAnchorId(slotId)) return undefined;
  const map = unwrapMapInstance(mapOrRef);
  if (!map || typeof map.getLayer !== 'function') return undefined;
  try {
    return map.getLayer(slotId) ? slotId : undefined;
  } catch {
    return undefined;
  }
}

export interface MapSlotAnchorsProps {
  SourceComponent: React.ComponentType<any>;
  LayerComponent: React.ComponentType<any>;
}

/**
 * Declaratively mounts the four permanent, invisible, non-interactive GeoJSON
 * slot anchor layers in ascending cartographic order once the map style loads.
 */
export const MapSlotAnchors: React.FC<MapSlotAnchorsProps> = React.memo(
  ({ SourceComponent, LayerComponent }) => (
    <SourceComponent
      id={MAP_SLOT_ANCHOR_SOURCE_ID}
      type="geojson"
      data={EMPTY_SLOT_FEATURE_COLLECTION}
    >
      {MAP_SLOT_ORDER.map((slotId) => (
        <LayerComponent
          key={slotId}
          id={slotId}
          type="fill"
          paint={SLOT_ANCHOR_PAINT}
        />
      ))}
    </SourceComponent>
  )
);

MapSlotAnchors.displayName = 'MapSlotAnchors';
