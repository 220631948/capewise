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
    <Card className="p-3 shadow-lg w-72 pointer-events-auto border border-surface-200">
      <div className="flex items-center justify-between mb-3 border-b border-surface-100 pb-2">
         <div className="flex items-center gap-2">
            <div className="bg-indigo-100 p-1 rounded-md text-indigo-600">
              <Ruler className="w-4 h-4" />
            </div>
            <span className="text-sm font-bold text-surface-900">Spatial Buffer</span>
         </div>
         <button onClick={onClose} className="text-surface-400 hover:text-surface-600">
            <X className="w-4 h-4" />
         </button>
      </div>

      <div className="flex bg-surface-100 rounded-md p-0.5 mb-4">
         <button 
           onClick={() => setMode('walk')}
           className={cn("flex-1 text-xs font-medium py-1.5 rounded-sm flex items-center justify-center gap-1.5 transition-all", mode === 'walk' ? 'bg-white shadow-sm text-indigo-600' : 'text-surface-500 hover:text-surface-900')}
         >
           <Footprints className="w-3.5 h-3.5" /> Walk
         </button>
         <button 
           onClick={() => setMode('drive')}
           className={cn("flex-1 text-xs font-medium py-1.5 rounded-sm flex items-center justify-center gap-1.5 transition-all", mode === 'drive' ? 'bg-white shadow-sm text-indigo-600' : 'text-surface-500 hover:text-surface-900')}
         >
           <Car className="w-3.5 h-3.5" /> Drive
         </button>
         <button 
           onClick={() => setMode('custom')}
           className={cn("flex-1 text-xs font-medium py-1.5 rounded-sm flex items-center justify-center gap-1.5 transition-all", mode === 'custom' ? 'bg-white shadow-sm text-indigo-600' : 'text-surface-500 hover:text-surface-900')}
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
               className="w-full bg-surface-50 border border-surface-200 rounded-md text-sm px-2 py-1.5 focus:outline-none focus:ring-1 focus:ring-indigo-500"
             />
           </div>
        ) : (
           <div>
             <label className="text-[10px] font-bold text-surface-500 uppercase tracking-widest mb-1.5 block">Time (Minutes)</label>
             <input 
               type="number"
               value={minutes}
               onChange={e => setMinutes(Number(e.target.value))}
               className="w-full bg-surface-50 border border-surface-200 rounded-md text-sm px-2 py-1.5 focus:outline-none focus:ring-1 focus:ring-indigo-500"
             />
           </div>
        )}
      </div>

      <Button onClick={handleGenerate} className="w-full bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm h-8">
         Apply Analysis Buffer
      </Button>
    </Card>
  );
};
