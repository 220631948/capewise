/**
 * ============================================================
 * FILE: src/components/map/BaseMapToggle.tsx
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's components layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

/**
 * ============================================================
 * FILE: src/components/map/BaseMapToggle.tsx
 * PURPOSE:
 *   Toggle control that switches the map's base style between basemap options
 *   (e.g. satellite, roadmap, hybrid). Sits on top of the map for quick visual
 *   context switching.
 *
 * RESPONSIBILITIES:
 *   - Present available basemap options
 *   - Dispatch the selected base style to the map store/state
 *   - Indicate the currently active basemap
 *
 * ARCHITECTURE ROLE:
 *   Small map chrome control feeding the shared map base-style state.
 *
 * KEY ELEMENTS:
 *   - BaseMapToggle component
 *   - MapBaseStyle values (basemap identifiers)
 *   - Map state/store dispatch for style changes
 *
 * DEPENDENCIES:
 *   - React
 *   - lucide-react icons
 *   - Map state context/store
 *
 * DATA FLOW:
 *   Input:
 *     Current base style from map state.
 *   Output:
 *     Style change event to the map state store.
 *
 * CHANGE NOTES:
 *   - Only changes the base raster style, never vector overlay layers.
 *
 * AI AGENT NOTES:
 *   - Add new basemap entries to the shared MapBaseStyle enum first.
 * ============================================================
 */
import React from 'react';
import { Globe, Map, Layers } from 'lucide-react';
import { cn } from '@/lib/utils';

export type BaseMapType = 'satellite' | 'hybrid' | 'roadmap' | 'esri-dark' | 'esri-topo';

interface BaseMapToggleProps {
  currentBaseMap: BaseMapType;
  onBaseMapChange: (baseMap: BaseMapType) => void;
  className?: string;
}

export const BaseMapToggle: React.FC<BaseMapToggleProps> = ({
  currentBaseMap,
  onBaseMapChange,
  className
}) => {
  const options: { id: BaseMapType; label: string; icon: React.ComponentType<any>; style: string }[] = [
    {
      id: 'roadmap',
      label: 'Street',
      icon: Map,
      style: 'from-blue-200 to-sky-100 text-blue-900 border-blue-300'
    },
    {
      id: 'satellite',
      label: 'Satellite',
      icon: Globe,
      style: 'from-surface-900 to-surface-800 text-white border-surface-700'
    },
    {
      id: 'esri-dark',
      label: 'Esri Dark',
      icon: Layers,
      style: 'from-surface-950 to-surface-900 text-cyan-300 border-cyan-700/60'
    },
    {
      id: 'esri-topo',
      label: 'Esri Topo',
      icon: Layers,
      style: 'from-amber-950 to-stone-900 text-amber-200 border-amber-800'
    },
    {
      id: 'hybrid',
      label: 'Hybrid',
      icon: Layers,
      style: 'from-emerald-900 to-teal-800 text-white border-emerald-700'
    }
  ];

  return (
    <div className={cn("bg-surface-50/95 backdrop-blur-md border border-surface-200 rounded-2xl p-1.5 shadow-xl pointer-events-auto flex items-center gap-1.5", className)}>
      <span className="text-[9px] uppercase font-bold tracking-widest text-surface-500 px-2 select-none hidden md:inline">
        Basemap:
      </span>
      <div className="flex gap-1">
        {options.map((option) => {
          const Icon = option.icon;
          const isActive = currentBaseMap === option.id;
          return (
            <button
              key={option.id}
              onClick={() => onBaseMapChange(option.id)}
              className={cn(
                "px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-all active:scale-95 border cursor-pointer",
                isActive 
                  ? cn("bg-gradient-to-r shadow-md font-bold scale-105", option.style)
                  : "bg-transparent text-surface-600 border-transparent hover:bg-surface-100 hover:text-surface-900"
              )}
              title={`Switch to ${option.label} View`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{option.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
};
