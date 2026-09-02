/**
 * ============================================================
 * FILE: src/components/map/analysis/BufferAnalysisTool.tsx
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
 * FILE: src/components/map/analysis/BufferAnalysisTool.tsx
 * PURPOSE:
 *   Floating panel that lets the analyst generate a spatial buffer
 *   polygon around the current map center. Converts walk/drive time
 *   or a custom radius into a geodesic buffer using Turf.js and
 *   emits the resulting GeoJSON back to the map.
 *
 * RESPONSIBILITIES:
 *   - Provide walk / drive / custom radius buffer modes with inputs
 *   - Compute a buffer radius (meters) and generate a Turf polygon
 *   - Emit the generated GeoJSON feature via onBufferGenerated
 *
 * ARCHITECTURE ROLE:
 *   UI controller inside the geospatial analysis toolkit; bridges
 *   simple time/distance inputs to Turf.js spatial computation, then
 *   hands the GeoJSON result to the map render layer.
 *
 * KEY ELEMENTS:
 *   - BufferAnalysisTool component (props: center, onBufferGenerated, onClose)
 *   - handleGenerate: builds turf.point + turf.buffer and calls back
 *   - mode state: 'walk' | 'drive' | 'custom'
 *
 * DEPENDENCIES:
 *   - @turf/turf (point, buffer)
 *   - lucide-react icons
 *   - UI components: Card, Button, cn utility
 *
 * DATA FLOW:
 *   Input:
 *     center ([lng, lat] or null), mode, minutes, customMeters
 *   Output:
 *     onBufferGenerated(geojson) callback with the buffer polygon
 *
 * CHANGE NOTES:
 *   - Uses coarse approximations (walk ~80 m/min, drive ~500 m/min)
 *   - Buffer radius capped by inputs only; no zone constraints applied
 * ============================================================
 */
import React, { useState } from 'react';
import { Settings, Ruler, Footprints, Car, X } from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/utils';
import * as turf from '@turf/turf';

interface BufferAnalysisToolProps {
  center: [number, number] | null;
  onBufferGenerated: (geojson: any) => void;
  onClose: () => void;
}

export const BufferAnalysisTool: React.FC<BufferAnalysisToolProps> = ({ 
  center, 
  onBufferGenerated,
  onClose 
}) => {
  const [mode, setMode] = useState<'walk' | 'drive' | 'custom'>('walk');
  const [minutes, setMinutes] = useState(15);
  const [customMeters, setCustomMeters] = useState(500);

  const handleGenerate = () => {
    if (!center) return;
    
    // Simple approximations
    // Walk: ~80 meters per minute (4.8 km/h)
    // Drive: ~500 meters per minute (30 km/h in city)
    
    let radius = customMeters;
    if (mode === 'walk') radius = minutes * 80;
    if (mode === 'drive') radius = minutes * 500;
    
    try {
      const point = turf.point([center[0], center[1]]);
      const buffer = turf.buffer(point, radius / 1000, { units: 'kilometers', steps: 64 });
      onBufferGenerated(buffer);
    } catch (e) {
      console.error("Failed to generate buffer with Turf", e);
    }
  };

  return (
    <Card className="p-3 shadow-lg w-72 pointer-events-auto border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900">
      <div className="flex items-center justify-between mb-3 border-b border-surface-100 dark:border-surface-800 pb-2">
         <div className="flex items-center gap-2">
            <div className="bg-primary-500/10 p-1 rounded-md text-primary-500">
              <Ruler className="w-4 h-4" />
            </div>
            <span className="text-sm font-bold text-surface-900 dark:text-surface-100">Spatial Buffer</span>
         </div>
         <button onClick={onClose} className="text-surface-400 hover:text-surface-600 dark:hover:text-surface-200">
            <X className="w-4 h-4" />
         </button>
      </div>

      <div className="flex bg-surface-100 dark:bg-surface-800 rounded-md p-0.5 mb-4">
         <button 
           onClick={() => setMode('walk')}
           className={cn("flex-1 text-xs font-medium py-1.5 rounded-sm flex items-center justify-center gap-1.5 transition-all", mode === 'walk' ? 'bg-surface-50 dark:bg-surface-900 shadow-sm text-primary-500' : 'text-surface-500 hover:text-surface-900 dark:hover:text-surface-200')}
         >
           <Footprints className="w-3.5 h-3.5" /> Walk
         </button>
         <button 
           onClick={() => setMode('drive')}
           className={cn("flex-1 text-xs font-medium py-1.5 rounded-sm flex items-center justify-center gap-1.5 transition-all", mode === 'drive' ? 'bg-surface-50 dark:bg-surface-900 shadow-sm text-primary-500' : 'text-surface-500 hover:text-surface-900 dark:hover:text-surface-200')}
         >
           <Car className="w-3.5 h-3.5" /> Drive
         </button>
         <button 
           onClick={() => setMode('custom')}
           className={cn("flex-1 text-xs font-medium py-1.5 rounded-sm flex items-center justify-center gap-1.5 transition-all", mode === 'custom' ? 'bg-surface-50 dark:bg-surface-900 shadow-sm text-primary-500' : 'text-surface-500 hover:text-surface-900 dark:hover:text-surface-200')}
         >
           <Settings className="w-3.5 h-3.5" /> Custom
         </button>
      </div>

      <div className="mb-4">
        {mode === 'custom' ? (
           <div>
             <label className="text-[10px] font-bold text-surface-500 uppercase tracking-widest mb-1.5 block">Radius (Meters)</label>
             <input 
               type="number"
               value={customMeters}
               onChange={e => setCustomMeters(Number(e.target.value))}
               className="w-full bg-surface-50 dark:bg-surface-950 border border-surface-200 dark:border-surface-800 rounded-md text-sm px-2 py-1.5 text-surface-900 dark:text-surface-100 focus:outline-none focus:ring-1 focus:ring-primary-500"
             />
           </div>
        ) : (
           <div>
             <label className="text-[10px] font-bold text-surface-500 uppercase tracking-widest mb-1.5 block">Time (Minutes)</label>
             <input 
               type="number"
               value={minutes}
               onChange={e => setMinutes(Number(e.target.value))}
               className="w-full bg-surface-50 dark:bg-surface-950 border border-surface-200 dark:border-surface-800 rounded-md text-sm px-2 py-1.5 text-surface-900 dark:text-surface-100 focus:outline-none focus:ring-1 focus:ring-primary-500"
             />
           </div>
        )}
      </div>

      <Button onClick={handleGenerate} className="w-full bg-primary-600 hover:bg-primary-700 text-white shadow-sm h-8">
         Apply Analysis Buffer
      </Button>
    </Card>
  );
};
