/**
 * ============================================================
 * FILE: src/components/map/useSlotBeforeId.ts
 * PURPOSE:
 *   React hook that resolves a guarded MapLibre `beforeId` for a
 *   permanent CapeWise slot anchor via react-map-gl's `useMap()`.
 *
 * RESPONSIBILITIES:
 *   - Resolve `slotId` against the active MapLibre style via resolveSlotBeforeId
 *   - Subscribe to `styledata` events and re-render only when target slot anchor
 *     presence transitions (missing <-> present), avoiding unnecessary renders
 *
 * ARCHITECTURE ROLE:
 *   Consumed by lazy map layer components (SourceManager, ActiveVectorLayer,
 *   ParametricBufferLayers, SelectionHighlightLayers, AgentScratchpadLayers,
 *   SuburbBoundaryLayer, AddressPointLayer, SectionalUnitsLayer, SuburbScanLayer,
 *   ProjectPulseLayer, NeighborhoodMapLayers). Never imported by MapPage.tsx
 *   directly so vendor-gis stays out of the MapPage entry chunk.
 *
 * KEY ELEMENTS:
 *   - useSlotBeforeId(slotId)
 *
 * DEPENDENCIES:
 *   - react (useEffect, useState)
 *   - react-map-gl/maplibre (useMap)
 *   - ./mapLayerSlots (MapSlotId, resolveSlotBeforeId)
 *
 * DATA FLOW:
 *   Input: target MapSlotId (or undefined)
 *   Output: MapSlotId when anchor exists on active style, else undefined
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Initial creation for guarded MapLibre slot anchor bindings.
 *
 * AI AGENT NOTES:
 *   - Always call this hook unconditionally above any early return in a
 *     component to preserve React hook ordering.
 * ============================================================
 */
import { useEffect, useState } from 'react';
import { useMap } from 'react-map-gl/maplibre';
import { resolveSlotBeforeId, type MapSlotId } from './mapLayerSlots';

export function useSlotBeforeId(slotId: MapSlotId | undefined): MapSlotId | undefined {
  const { current: mapRef } = useMap();
  const [, setAnchorVersion] = useState(0);

  useEffect(() => {
    if (!slotId) return;
    const map = mapRef?.getMap?.();
    if (!map || typeof map.on !== 'function') return;

    let hadAnchor = Boolean(resolveSlotBeforeId(map, slotId));
    const syncAnchorPresence = () => {
      const hasAnchor = Boolean(resolveSlotBeforeId(map, slotId));
      if (hasAnchor !== hadAnchor) {
        hadAnchor = hasAnchor;
        setAnchorVersion((v) => v + 1);
      }
    };

    map.on('styledata', syncAnchorPresence);
    syncAnchorPresence();
    return () => {
      map.off?.('styledata', syncAnchorPresence);
    };
  }, [mapRef, slotId]);

  return resolveSlotBeforeId(mapRef, slotId);
}
