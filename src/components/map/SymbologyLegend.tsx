/**
 * ============================================================
 * FILE: src/components/map/SymbologyLegend.tsx
 * PURPOSE:
 *   Renders legend entries for layers the user has configured in the
 *   SymbologyPanel, derived from the same config the renderer consumes so
 *   the swatches shown cannot drift from the paint applied. Complements the
 *   registry-driven legend with per-field, per-class truth.
 *
 * RESPONSIBILITIES:
 *   - Read live symbology configs from the shared store
 *   - Build graduated-colour, graduated-symbol and unique-value descriptors
 *     through legendService from the class boundaries actually written to
 *     the config
 *   - Render swatches with value ranges and units, in design tokens only
 *   - Stay silent for layers with no config so the registry legend stands
 *
 * ARCHITECTURE ROLE:
 *   Mounted inside MapLegend's entry list. This is the half of the symbology
 *   loop that makes the result legible: MapPage passes the config to
 *   ActiveVectorLayer for paint, and this component passes the same config to
 *   legendService for the key.
 *
 * KEY ELEMENTS:
 *   - SymbologyLegend component
 *   - buildDescriptors (config -> LegendDescriptor[])
 *   - LegendSwatch (one swatch row)
 *
 * DEPENDENCIES:
 *   - @/store/layerSymbologyStore (useLayerSymbologyStore)
 *   - @/services/legendService (LegendService)
 *   - @/services/colourSchemeService (getSchemeColours)
 *   - @/components/map/SymbologyPanel (LayerSymbologyConfig type)
 *
 * DATA FLOW:
 *   Input:
 *     activeLayers (ids on the canvas) + symbology configs from the store
 *   Output:
 *     A list of legend groups, one per configured active layer
 *
 * CHANGE NOTES:
 *   - Class boundaries are read from the config, never recomputed here:
 *     recomputing would let the key disagree with the paint whenever the
 *     panel and this component sampled different rows.
 *   - Legend colour is fetched from colourSchemeService with the same
 *     classCount and reverse flag the renderer uses, so swatch order matches.
 *
 * AI AGENT NOTES:
 *   - surface/primary/state tokens only; no raw hex in the rendered output.
 *   - A config whose renderer is single_symbol or heatmap produces no entry
 *     yet; extend buildDescriptors rather than guessing a swatch.
 * ============================================================
 */

import React, { useMemo } from 'react';
import { useLayerSymbologyStore } from '@/store/layerSymbologyStore';
import { LegendService, type LegendDescriptor } from '@/services/legendService';
import { getSchemeColours } from '@/services/colourSchemeService';
import type { LayerSymbologyConfig } from './SymbologyPanel';

interface SymbologyLegendProps {
  /** Layer ids currently rendered on the canvas. */
  activeLayers: string[];
  /** Human label per layer id; falls back to the raw id. */
  layerLabels?: Record<string, string>;
}

const legendService = new LegendService({ decimals: 2, maxItems: 20 });

/**
 * Turn a layer's symbology config into legend descriptors.
 *
 * Returns an empty array when the config cannot describe itself truthfully —
 * no class boundaries for a graduated renderer, or no hand-entered
 * categories for unique values — because a guessed key is worse than none.
 */
export function buildDescriptors(config: LayerSymbologyConfig | undefined): LegendDescriptor[] {
  if (!config) return [];

  switch (config.rendererType) {
    case 'graduated_colours': {
      const gc = config.graduatedColoursConfig;
      if (!gc) return [];
      const breaks = gc.breaks?.length ? gc.breaks : gc.manualBreaks;
      if (!breaks || breaks.length < 2) return [];
      const colours = getSchemeColours(gc.colourScheme, gc.classCount, {
        reversed: gc.reverseColours,
      });
      return [
        legendService.buildGraduatedColoursLegend(
          {
            breaks,
            method: gc.method,
            classCount: gc.classCount,
            min: Math.min(...breaks),
            max: Math.max(...breaks),
          },
          colours,
          { unitLabel: gc.unitLabel, fieldLabel: gc.field }
        ),
      ];
    }
    case 'graduated_symbols': {
      const gs = config.graduatedSymbolsConfig;
      if (!gs) return [];
      const breaks = gs.breaks;
      if (!breaks || breaks.length < 2) return [];
      // Same ramp the renderer applies: baseSize grows to maxSize across the
      // class count. Symbol sizes are per class, one per break.
      const ramp = (classCount: number) =>
        Array.from({ length: classCount }, (_, i) =>
          Math.round(gs.baseSize + ((gs.maxSize - gs.baseSize) * i) / Math.max(1, classCount - 1))
        );
      return [
        legendService.buildGraduatedSymbolsLegend(
          {
            breaks,
            method: gs.method,
            classCount: gs.classCount,
            min: Math.min(...breaks),
            max: Math.max(...breaks),
          },
          ramp(gs.classCount),
          '#0e98d9',
          { unitLabel: gs.field }
        ),
      ];
    }
    case 'unique_values': {
      const uv = config.uniqueValueConfig;
      if (!uv || !uv.categories.length) return [];
      return [
        legendService.buildUniqueValuesLegend(uv.categories, { fieldLabel: uv.field }),
      ];
    }
    default:
      // single_symbol, heatmap, dot_density: no per-class key to draw.
      return [];
  }
}

export const SymbologyLegend: React.FC<SymbologyLegendProps> = ({ activeLayers, layerLabels = {} }) => {
  const configs = useLayerSymbologyStore((state) => state.configs);

  const groups = useMemo(() => {
    const out: Array<{ layerId: string; label: string; descriptors: LegendDescriptor[] }> = [];
    for (const layerId of activeLayers) {
      const descriptors = buildDescriptors(configs[layerId]);
      if (descriptors.length === 0) continue;
      out.push({
        layerId,
        label: layerLabels[layerId] ?? layerId,
        descriptors,
      });
    }
    return out;
  }, [activeLayers, configs, layerLabels]);

  if (groups.length === 0) return null;

  return (
    <div className="space-y-3" data-overlay-id="symbology-legend">
      {groups.map((group) => (
        <div key={group.layerId} className="space-y-1.5">
          <p className="text-[11px] font-semibold text-surface-700 dark:text-surface-300 truncate">
            {group.label}
          </p>
          {group.descriptors.map((descriptor) => (
            <div key={descriptor.id} className="space-y-1">
              {descriptor.items.map((item) => (
                <div key={`${descriptor.id}-${item.index}`} className="flex items-center gap-2">
                  <span
                    aria-hidden="true"
                    className="inline-block h-3 w-3 shrink-0 rounded-sm border border-surface-300/60 dark:border-surface-600/60"
                    style={{ backgroundColor: item.colour }}
                  />
                  <span className="text-[10px] font-mono text-surface-600 dark:text-surface-400 truncate">
                    {item.label}
                  </span>
                </div>
              ))}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
};

export default SymbologyLegend;