/**
 * ============================================================
 * FILE: src/components/map/BaseMapToggle.tsx
 * PURPOSE:
 *   Toggle control that switches the map's UnifiedBaseStyle between
 *   canonical basemap options (roadmap, satellite, hybrid, terrain,
 *   dark, streets) shared across LayerPanel and MapController (FloatingMapFAB retired).
 *   Sits on top of the map for quick visual context.
 *
 * RESPONSIBILITIES:
 *   - Present canonical basemap options from BASE_STYLES (registry)
 *   - Dispatch the selected UnifiedBaseStyle to the map store/state
 *   - Indicate the currently active basemap with surface/primary tokens
 *
 * ARCHITECTURE ROLE:
 *   Small map chrome control feeding the shared UnifiedBaseStyle state.
 *   Single source for basemap options per AGENTS.md §2 (no duplicate unions).
 *
 * KEY ELEMENTS:
 *   - BaseMapToggle component
 *   - BASEMAP_META canonical label/icon/style map
 *   - UnifiedBaseStyle (sole basemap union)
 *
 * DEPENDENCIES:
 *   - React, lucide-react icons, @/lib/utils cn
 *   - @/types/spatial UnifiedBaseStyle
 *   - @/registry/mapLayerRegistry BASE_STYLES
 *
 * DATA FLOW:
 *   Input:
 *     Current UnifiedBaseStyle from map state.
 *   Output:
 *     UnifiedBaseStyle change event to the map state store.
 *
 * CHANGE NOTES:
 *   - 2026-11-07: Applied Refined Spatial Studio aesthetic (adaptive glassmorphism shell rounded-xl, 44px min touch targets, eliminated dark:bg-surface-100 inversion, cleaned prohibited text-white tokens).
 *   - 2026-09: Now canonical — options derived from BASE_STYLES with
 *     surface/primary tokens only; handles light/dark surfaces correctly.
 *     Only changes the base raster style, never vector overlay layers.
 *   - 2026-10-28 (B3): reverted the neutral-* pin to auto-flipping surface-* chrome
 *     (neutral has no @theme entry and cannot flip; surface-50/100 are the light end).
 *   - 2026-10-26: Normalized dark and esri-dark thumbnail styles to neutral-900 to neutral-800 to prevent dark-mode white gradient inversion.
 *
 * AI AGENT NOTES:
 *   - Add new basemaps to UnifiedBaseStyle + BASE_STYLES + BASEMAP_META;
 *     do not re-declare inline unions in components.
 * ============================================================
 */
import React from 'react';
import { Globe, Map, Layers } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { UnifiedBaseStyle } from '@/types/spatial';
import { BASE_STYLES } from '@/registry/mapLayerRegistry';

export type BaseMapType = UnifiedBaseStyle;
/** @deprecated Use UnifiedBaseStyle from '@/types/spatial' */
export type BaseMapTypeLegacy = BaseMapType;

interface BaseMapToggleProps {
  currentBaseMap: BaseMapType;
  onBaseMapChange: (baseMap: BaseMapType) => void;
  className?: string;
}

const BASEMAP_META: Record<UnifiedBaseStyle, { label: string; icon: React.ComponentType<any>; style: string }> = {
  satellite: { label: 'Satellite', icon: Globe, style: 'bg-surface-900 text-surface-100 border-surface-700' },
  hybrid: { label: 'Hybrid', icon: Layers, style: 'bg-primary-900 text-surface-100 border-primary-700' },
  roadmap: { label: 'Street', icon: Map, style: 'bg-surface-100 dark:bg-surface-800 text-surface-900 dark:text-surface-50 border-surface-200 dark:border-surface-700' },
  terrain: { label: 'Terrain', icon: Layers, style: 'bg-surface-100 dark:bg-surface-800 text-surface-700 dark:text-surface-200 border-surface-300 dark:border-surface-600' },
  dark: { label: 'Dark', icon: Layers, style: 'bg-surface-800 text-surface-100 border-surface-700' },
  streets: { label: 'Streets', icon: Map, style: 'bg-surface-100 dark:bg-surface-800 text-surface-900 dark:text-surface-50 border-surface-200 dark:border-surface-700' },
  light: { label: 'Light', icon: Map, style: 'bg-surface-50 dark:bg-surface-900 text-surface-900 dark:text-surface-50 border-surface-200 dark:border-surface-700' },
  topo: { label: 'Topo', icon: Layers, style: 'bg-surface-100 dark:bg-surface-800 text-surface-800 dark:text-surface-100 border-surface-300 dark:border-surface-600' },
  'esri-dark': { label: 'Esri Dark', icon: Layers, style: 'bg-surface-800 text-primary-300 border-primary-700/60' },
  'esri-topo': { label: 'Esri Topo', icon: Layers, style: 'bg-surface-100 dark:bg-surface-800 text-surface-800 dark:text-surface-100 border-surface-300 dark:border-surface-600' },
  'esri-imagery': { label: 'Esri Imagery', icon: Globe, style: 'bg-surface-900 text-surface-100 border-surface-700' },
};

export const BaseMapToggle: React.FC<BaseMapToggleProps> = ({
  currentBaseMap,
  onBaseMapChange,
  className
}) => {
  const canonicalOrder: UnifiedBaseStyle[] = ['roadmap', 'satellite', 'hybrid', 'terrain', 'dark', 'streets'];
  const options = canonicalOrder
    .filter(id => (BASE_STYLES as string[]).includes(id))
    .map(id => ({ id, ...BASEMAP_META[id] }));

  return (
    <div className={cn("bg-surface-50/85 dark:bg-surface-900/85 backdrop-blur-md border border-surface-200/70 dark:border-surface-700/60 rounded-xl p-1.5 shadow-xl pointer-events-auto flex items-center gap-1.5", className)}>
      <span className="text-[10px] uppercase font-bold tracking-wider text-surface-500 px-2 select-none hidden md:inline font-mono">
        Basemap:
      </span>
      <div className="flex gap-1 flex-wrap">
        {options.map((option) => {
          const Icon = option.icon;
          const isActive = currentBaseMap === option.id;
          return (
            <button
              key={option.id}
              type="button"
              onClick={() => onBaseMapChange(option.id)}
              className={cn(
                "inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition-[color,background-color,border-color,opacity,transform] active:scale-95 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-1",
                isActive
                  ? cn("shadow-sm", option.style)
                  : "bg-transparent text-surface-600 dark:text-surface-400 border-transparent hover:bg-surface-100 dark:hover:bg-surface-800 hover:text-surface-900 dark:hover:text-surface-100"
              )}
              title={`Switch to ${option.label} View`}
              aria-label={`Switch basemap to ${option.label}`}
              aria-pressed={isActive}
            >
              <Icon className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{option.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
};
