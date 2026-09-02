/**
 * ============================================================
 * FILE: src/components/map/EnvironmentalLegend.tsx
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
 * FILE: src/components/map/EnvironmentalLegend.tsx
 * PURPOSE:
 *   Legend component for environmental raster layers (e.g. solar potential,
 *   elevation). Explains color scales and values for active environmental
 *   overlays on the map.
 *
 * RESPONSIBILITIES:
 *   - Render color/scale legends for environmental layers
 *   - Indicate which environmental layer the legend describes
 *
 * ARCHITECTURE ROLE:
 *   Map legend entry scoped to environmental intelligence layers.
 *
 * KEY ELEMENTS:
 *   - EnvironmentalLegend component
 *   - Environmental layer scale/color metadata
 *
 * DEPENDENCIES:
 *   - React
 *   - lucide-react icons
 *   - EnvironmentalContext / layer metadata
 *
 * DATA FLOW:
 *   Input:
 *     Active environmental layer id.
 *   Output:
 *     Legend UI describing the layer scale.
 *
 * CHANGE NOTES:
 *   - Legend colors must match the raster styling used on the map.
 *
 * AI AGENT NOTES:
 *   - Reuse legend primitives from the shared map legend.
 * ============================================================
 */
import React from 'react';
import { useEnvironmentalContext } from '@/contexts/EnvironmentalContext';
import { Layers } from 'lucide-react';

export const EnvironmentalLegend: React.FC = () => {
  const { activeLayers } = useEnvironmentalContext();

  if (activeLayers.length === 0) return null;

  return (
    <div className="border-t border-surface-200 bg-surface-50 p-3 shrink-0 flex flex-col gap-2 relative z-10 shadow-[0_-4px_6px_-1px_rgba(0,0,0,0.05)]">
       <h4 className="text-[10px] font-bold uppercase tracking-wider text-surface-500 flex items-center gap-1.5">
          <Layers className="h-3 w-3" />
          EE Legend
       </h4>
       
       <div className="space-y-2">
         {activeLayers.includes('ee_ndvi') && (
           <div>
             <div className="flex justify-between text-[9px] text-surface-500 mb-1">
                <span>Low Veg</span>
                <span>High Veg</span>
             </div>
             <div className="h-1.5 w-full bg-gradient-to-r from-stone-300 via-emerald-400 to-emerald-800 rounded" />
           </div>
         )}
         {activeLayers.includes('ee_lst') && (
           <div>
             <div className="flex justify-between text-[9px] text-surface-500 mb-1">
                <span>Cool</span>
                <span>Hot</span>
             </div>
             <div className="h-1.5 w-full bg-gradient-to-r from-blue-400 via-amber-300 to-rose-700 rounded" />
           </div>
         )}
         {activeLayers.includes('ee_water') && (
           <div>
             <div className="flex items-center gap-2 mb-1">
                <div className="h-2 w-3 bg-blue-500 rounded-sm" />
                <span className="text-[10px] text-surface-600">Surface Water Found</span>
             </div>
           </div>
         )}
         {(!activeLayers.includes('ee_ndvi') && !activeLayers.includes('ee_lst') && !activeLayers.includes('ee_water')) && (
           <p className="text-[10px] text-surface-500 italic">No visual legend required for active analytical layers.</p>
         )}
       </div>
    </div>
  );
};
