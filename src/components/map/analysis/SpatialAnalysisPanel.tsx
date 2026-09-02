/**
 * ============================================================
 * FILE: src/components/map/analysis/SpatialAnalysisPanel.tsx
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
 * FILE: src/components/map/analysis/SpatialAnalysisPanel.tsx
 * PURPOSE:
 *   Top-level geospatial analysis panel that tabs between Buffer,
 *   Measure, and Query modes. Currently hosts the BufferAnalysisTool
 *   and provides placeholder states for measurement and point-in-
 *   polygon queries.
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
 *   - Measure and Query tabs are visual placeholders only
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

  return (
    <Card className="p-4 shadow-xl w-80 pointer-events-auto border border-surface-200 bg-surface-50">
      <div className="flex items-center justify-between mb-4">
         <h2 className="text-sm font-bold text-surface-900">Geospatial Analysis</h2>
         <button onClick={onClose} className="text-surface-400 hover:text-surface-600">
            <X className="w-4 h-4" />
         </button>
      </div>

      <div className="flex bg-surface-100 rounded-md p-1 mb-4">
         <button 
           onClick={() => setActiveTab('buffer')}
           className={cn("flex-1 text-xs font-medium py-1.5 rounded-sm transition-all", activeTab === 'buffer' ? 'bg-surface-50 shadow-sm text-primary-600' : 'text-surface-500 hover:text-surface-900')}
         >
           Buffer
         </button>
         <button 
           onClick={() => setActiveTab('measure')}
           className={cn("flex-1 text-xs font-medium py-1.5 rounded-sm transition-all", activeTab === 'measure' ? 'bg-surface-50 shadow-sm text-primary-600' : 'text-surface-500 hover:text-surface-900')}
         >
           Measure
         </button>
         <button 
           onClick={() => setActiveTab('query')}
           className={cn("flex-1 text-xs font-medium py-1.5 rounded-sm transition-all", activeTab === 'query' ? 'bg-surface-50 shadow-sm text-primary-600' : 'text-surface-500 hover:text-surface-900')}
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
