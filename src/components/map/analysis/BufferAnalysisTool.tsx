/**
 * ============================================================
 * FILE: src/components/map/analysis/BufferAnalysisTool.tsx
 * PURPOSE:
 *   DEPRECATED (hidden from all user-visible menus; kept, not deleted).
 *   Legacy floating panel that generated a spatial buffer polygon around
 *   the map center. Canonical buffer entry is ParametricBufferPanel
 *   (src/components/map/buffer/ParametricBufferPanel.tsx) backed by
 *   useParametricBuffer. This file remains only for audit history.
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
 *   - DEPRECATED: hidden from menus/drawers; use ParametricBufferPanel.
 *     Kept (not deleted) per preserve + add-only ownership.
 *   - Walk/drive time inputs are DEMO estimates, not routing: coarse
 *     approximations (walk ~80 m/min, drive ~500 m/min), no network graph.
 *   - Uses coarse approximations (walk ~80 m/min, drive ~500 m/min)
 *   - Buffer radius capped by inputs only; no zone constraints applied
 *   - 2026-10-26: Dropped dark:bg-surface-950 override on inputs to prevent dark-mode white inversion.
 *
 * AI AGENT NOTES:
 *   - Do NOT mount this in any menu/drawer; route entry through
 *     ParametricBufferPanel. Render logs a deprecation warning.
 * ============================================================
 */
import React, { useState } from 'react';
import { Settings, Ruler, Footprints, Car, X } from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { FormField, FormFieldControl } from '@/components/ui/FormField';
import { cn } from '@/lib/utils';
// Modular @turf imports (tree-shaken). Uses point(Feature) + buffer(Feature, km, opts).
import { point } from '@turf/helpers';
import { buffer } from '@turf/buffer';

const turf = {
  point,
  buffer,
};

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
  // DEPRECATED hide-not-delete: hidden from menus; warns when rendered.
  React.useEffect(() => {
    console.warn('[DEPRECATED] BufferAnalysisTool is hidden; use ParametricBufferPanel. Walk/drive values are DEMO estimates, not routing.');
  }, []);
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
         <button onClick={onClose} aria-label="Close buffer analysis" className="text-surface-400 hover:text-surface-600 dark:hover:text-surface-200">
            <X className="w-4 h-4" />
         </button>
      </div>

      <div className="flex bg-surface-100 dark:bg-surface-800 rounded-md p-0.5 mb-4">
         <button 
           onClick={() => setMode('walk')}
           className={cn("flex-1 text-xs font-medium py-1.5 rounded-sm flex items-center justify-center gap-1.5 transition-[color,background-color,border-color,opacity,transform]", mode === 'walk' ? 'bg-surface-50 dark:bg-surface-900 shadow-sm text-primary-500' : 'text-surface-500 hover:text-surface-900 dark:hover:text-surface-200')}
         >
           <Footprints className="w-3.5 h-3.5" /> Walk
         </button>
         <button 
           onClick={() => setMode('drive')}
           className={cn("flex-1 text-xs font-medium py-1.5 rounded-sm flex items-center justify-center gap-1.5 transition-[color,background-color,border-color,opacity,transform]", mode === 'drive' ? 'bg-surface-50 dark:bg-surface-900 shadow-sm text-primary-500' : 'text-surface-500 hover:text-surface-900 dark:hover:text-surface-200')}
         >
           <Car className="w-3.5 h-3.5" /> Drive
         </button>
         <button 
           onClick={() => setMode('custom')}
           className={cn("flex-1 text-xs font-medium py-1.5 rounded-sm flex items-center justify-center gap-1.5 transition-[color,background-color,border-color,opacity,transform]", mode === 'custom' ? 'bg-surface-50 dark:bg-surface-900 shadow-sm text-primary-500' : 'text-surface-500 hover:text-surface-900 dark:hover:text-surface-200')}
         >
           <Settings className="w-3.5 h-3.5" /> Custom
         </button>
       </div>

       <p className="mb-4 rounded-md border border-surface-200 dark:border-surface-800 bg-surface-100 dark:bg-surface-800 px-2 py-1.5 text-[10px] leading-snug text-surface-500 dark:text-surface-400">
         Walk / drive values are labeled DEMO estimates, not routing (no road-network graph).
       </p>

       <div className="mb-4">
        {mode === 'custom' ? (
           <FormField
             label="Radius (Meters)"
             className="space-y-1.5"
             labelClassName="text-[10px] font-bold text-surface-500 uppercase tracking-widest block"
           >
             <FormFieldControl>
               <input
                 type="number"
                 value={customMeters}
                 onChange={e => setCustomMeters(Number(e.target.value))}
                 className="w-full bg-surface-50 dark:bg-surface-100 border border-surface-200 dark:border-surface-800 rounded-md text-sm px-2 py-1.5 text-surface-900 dark:text-surface-100 focus:outline-none focus:ring-1 focus:ring-primary-500"
               />
             </FormFieldControl>
           </FormField>
        ) : (
           <FormField
             label="Time (Minutes)"
             className="space-y-1.5"
             labelClassName="text-[10px] font-bold text-surface-500 uppercase tracking-widest block"
           >
             <FormFieldControl>
               <input
                 type="number"
                 value={minutes}
                 onChange={e => setMinutes(Number(e.target.value))}
                 className="w-full bg-surface-50 dark:bg-surface-100 border border-surface-200 dark:border-surface-800 rounded-md text-sm px-2 py-1.5 text-surface-900 dark:text-surface-100 focus:outline-none focus:ring-1 focus:ring-primary-500"
               />
             </FormFieldControl>
           </FormField>
        )}
      </div>

      <Button onClick={handleGenerate} className="w-full bg-primary-600 hover:bg-primary-700 text-white shadow-sm h-8">
         Apply Analysis Buffer
      </Button>
    </Card>
  );
};
