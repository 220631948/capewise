/**
 * ============================================================
 * FILE: src/store/layerSymbologyStore.ts
 * PURPOSE:
 *   Shared Zustand store that carries per-layer symbology configuration
 *   from the LayerPanel editor to the map renderer, so a renderer selected
 *   in the panel actually reaches the MapLibre paint it configures.
 *   Also carries the attribute schema and sample values each layer's
 *   renderer discovers, which is what makes the field selector usable.
 *
 * RESPONSIBILITIES:
 *   - Hold the live LayerSymbologyConfig per layer id (configs)
 *   - Hold the discovered attribute schema per layer id (fields)
 *   - Hold numeric sample values per layer id, for classification preview
 *   - Publish fields/sampleValues from a layer renderer on data load
 *   - Clear a layer's config so the registry default rendering is restored
 *
 * ARCHITECTURE ROLE:
 *   The bridge that closes the symbology loop. LayerPanel writes configs
 *   here; ActiveVectorLayer (via MapPage) reads them and publishes its
 *   discovered schema back. Kept in Zustand rather than lifted through
 *   props because MapWorkspacePanels has a props contract that must not
 *   grow, and because both writer and reader mount in different subtrees.
 *
 * KEY ELEMENTS:
 *   - useLayerSymbologyStore (exported Zustand hook)
 *   - LayerFieldInfo (attribute descriptor)
 *   - setConfig / clearConfig / publishFields
 *
 * DEPENDENCIES:
 *   - zustand
 *   - @/components/map/SymbologyPanel (LayerSymbologyConfig type)
 *
 * DATA FLOW:
 *   Input:
 *     SymbologyPanel edits (LayerPanel) and layer data loads (ActiveVectorLayer)
 *   Output:
 *     Read by MapPage's ActiveVectorLayer render sites and by the panel's
 *     field selector
 *
 * CHANGE NOTES:
 *   - Symbology configs previously lived only in LayerPanel local state, so
 *     no renderer ever received one; the map rendered flat single-colour
 *     symbology only.
 *   - fields/sampleValues are published by the renderer because it is the
 *     only component that holds the loaded GeoJSON; the panel never loads
 *     layer data itself.
 *
 * AI AGENT NOTES:
 *   - Do not add a props pass-through for symbology through
 *     MapWorkspacePanels; its props shape is pinned by a unit test.
 *   - clearConfig restores registry defaults, it does not delete Firestore
 *     persistence — that stays in useLayerSymbology.
 * ============================================================
 */

import { create } from 'zustand';
import type { LayerSymbologyConfig } from '@/components/map/SymbologyPanel';

/** One attribute of a layer's feature properties, as discovered from data. */
export interface LayerFieldInfo {
  name: string;
  type: string;
  alias?: string;
}

interface LayerSymbologyState {
  /** Live symbology config per layer id. */
  configs: Record<string, LayerSymbologyConfig>;
  /** Discovered attribute schema per layer id. */
  fields: Record<string, LayerFieldInfo[]>;
  /** Numeric sample values per layer id, for classification preview. */
  sampleValues: Record<string, number[]>;
  /** Set (or replace) one layer's symbology config. */
  setConfig: (layerId: string, config: LayerSymbologyConfig) => void;
  /** Drop one layer's config so the registry default rendering applies. */
  clearConfig: (layerId: string) => void;
  /** Publish a layer's discovered schema and numeric sample values. */
  publishFields: (layerId: string, fields: LayerFieldInfo[], sampleValues: number[]) => void;
}

export const useLayerSymbologyStore = create<LayerSymbologyState>((set) => ({
  configs: {},
  fields: {},
  sampleValues: {},
  setConfig: (layerId, config) =>
    set((state) => ({ configs: { ...state.configs, [layerId]: config } })),
  clearConfig: (layerId) =>
    set((state) => {
      const next = { ...state.configs };
      delete next[layerId];
      return { configs: next };
    }),
  publishFields: (layerId, fields, sampleValues) =>
    set((state) => ({
      fields: { ...state.fields, [layerId]: fields },
      sampleValues: { ...state.sampleValues, [layerId]: sampleValues },
    })),
}));

export default useLayerSymbologyStore;
