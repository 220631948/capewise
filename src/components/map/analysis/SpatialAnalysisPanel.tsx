/**
 * ============================================================
 * FILE: src/components/map/analysis/SpatialAnalysisPanel.tsx
 * PURPOSE:
 *   DEPRECATED (hidden from all user-visible menus; kept, not deleted).
 *   Legacy top-level geospatial analysis panel that tabbed between Buffer,
 *   Measure, and Query modes. Canonical buffer entry is ParametricBufferPanel
 *   (src/components/map/buffer/ParametricBufferPanel.tsx). Measure and Query
 *   tabs were visual placeholders only. This file remains for audit history.
 *
 * RESPONSIBILITIES:
 *   - Provide a tabbed container for spatial analysis tools
 *   - Mount BufferAnalysisTool using the map viewport center
 *   - Forward analysis results to onAnalysisResult callback
 *
 * ARCHITECTURE ROLE:
 *   Orchestrating surface for the analysis feature set; owns tool
 *   selection state and forwards results up to the map page.
 *
 * KEY ELEMENTS:
 *   - SpatialAnalysisPanel component (props: onClose, onAnalysisResult, mapRef)
 *   - activeTab state: 'buffer' | 'measure' | 'query'
 *
 * DEPENDENCIES:
 *   - BufferAnalysisTool (./BufferAnalysisTool)
 *   - lucide-react icons, Card, cn utility
 *
 * DATA FLOW:
 *   Input:
 *     mapRef.current.getCenter() to derive the buffer origin
 *   Output:
 *     onAnalysisResult(result) with generated buffer GeoJSON
 *
 * CHANGE NOTES:
 *   - DEPRECATED: hidden from menus/drawers; route entry through
 *     ParametricBufferPanel. Kept (not deleted) per preserve + add-only.
 *   - Measure and Query tabs are visual placeholders only
 *
 * AI AGENT NOTES:
 *   - Do NOT mount this in any menu/drawer; render logs a deprecation
 *     warning. All buffer entry goes through ParametricBufferPanel.
 * ============================================================
 */
import React, { useState } from 'react';
import { Ruler, X, MapPin } from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { cn } from '@/lib/utils';
import { BufferAnalysisTool } from './BufferAnalysisTool';

interface SpatialAnalysisPanelProps {
  onClose: () => void;
  onAnalysisResult: (result: any) => void;
  mapRef: any;
}

export const SpatialAnalysisPanel: React.FC<SpatialAnalysisPanelProps> = ({ 
  onClose,
  onAnalysisResult,
  mapRef
}) => {
  const [activeTab, setActiveTab] = useState<'buffer' | 'measure' | 'query'>('buffer');

  // DEPRECATED hide-not-delete: hidden from menus; warns when rendered.
  React.useEffect(() => {
    console.warn('[DEPRECATED] SpatialAnalysisPanel is hidden; use ParametricBufferPanel.');
  }, []);

  return (
    <Card className="p-4 shadow-xl w-80 pointer-events-auto border border-surface-200 dark:border-surface-700 bg-surface-50 dark:bg-surface-900">
      <div className="flex items-center justify-between mb-4">
         <h2 className="text-sm font-bold text-surface-900 dark:text-surface-50">Geospatial Analysis</h2>
         <button onClick={onClose} aria-label="Close geospatial analysis" className="text-surface-400 hover:text-surface-600 dark:hover:text-surface-300">
            <X className="w-4 h-4" />
         </button>
      </div>

      <div className="flex bg-surface-100 dark:bg-surface-800 rounded-md p-1 mb-4">
         <button 
           onClick={() => setActiveTab('buffer')}
           className={cn("flex-1 text-xs font-medium py-1.5 rounded-sm transition-[color,background-color,border-color,opacity,transform]", activeTab === 'buffer' ? 'bg-surface-50 dark:bg-surface-900 shadow-sm text-primary-600' : 'text-surface-500 hover:text-surface-900 dark:hover:text-surface-50')}
         >
           Buffer
         </button>
         <button 
           onClick={() => setActiveTab('measure')}
           className={cn("flex-1 text-xs font-medium py-1.5 rounded-sm transition-[color,background-color,border-color,opacity,transform]", activeTab === 'measure' ? 'bg-surface-50 dark:bg-surface-900 shadow-sm text-primary-600' : 'text-surface-500 hover:text-surface-900 dark:hover:text-surface-50')}
         >
           Measure
         </button>
         <button 
           onClick={() => setActiveTab('query')}
           className={cn("flex-1 text-xs font-medium py-1.5 rounded-sm transition-[color,background-color,border-color,opacity,transform]", activeTab === 'query' ? 'bg-surface-50 dark:bg-surface-900 shadow-sm text-primary-600' : 'text-surface-500 hover:text-surface-900 dark:hover:text-surface-50')}
         >
           Query
         </button>
      </div>

      <div className="min-h-[150px]">
        {activeTab === 'buffer' && (
           <BufferAnalysisTool 
             center={mapRef?.current?.getCenter() ? [mapRef.current.getCenter().lng, mapRef.current.getCenter().lat] : null}
             onBufferGenerated={onAnalysisResult}
             onClose={() => {}}
           />
        )}
        {activeTab === 'measure' && (
            <div className="text-center py-10 text-sm text-surface-500">
                <Ruler className="w-8 h-8 mx-auto mb-2 opacity-50" />
                Click on the map to start measuring distances.
            </div>
        )}
        {activeTab === 'query' && (
             <div className="text-center py-10 text-sm text-surface-500">
                 <MapPin className="w-8 h-8 mx-auto mb-2 opacity-50" />
                 Select a region to run point-in-polygon queries on visible data.
             </div>
        )}
      </div>
    </Card>
  );
};
