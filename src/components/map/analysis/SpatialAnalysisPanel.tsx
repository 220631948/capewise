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
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/Tabs';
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
    <Card className="p-4 shadow-xl w-80 pointer-events-auto border border-surface-200 bg-surface-50">
      <div className="flex items-center justify-between mb-4">
         <h2 className="text-sm font-bold text-surface-900">Geospatial Analysis</h2>
         <button onClick={onClose} aria-label="Close geospatial analysis" className="text-surface-400 hover:text-surface-600">
            <X className="w-4 h-4" />
         </button>
      </div>

      <Tabs
        value={activeTab}
        onValueChange={(value) => setActiveTab(value as 'buffer' | 'measure' | 'query')}
      >
        <TabsList variant="segmented" aria-label="Geospatial analysis tools" className="mb-4 w-full">
          <TabsTrigger variant="segmented" value="buffer">
            Buffer
          </TabsTrigger>
          <TabsTrigger variant="segmented" value="measure">
            Measure
          </TabsTrigger>
          <TabsTrigger variant="segmented" value="query">
            Query
          </TabsTrigger>
        </TabsList>

        <div className="min-h-[150px]">
          <TabsContent value="buffer" className="mt-0">
             <BufferAnalysisTool 
               center={mapRef?.current?.getCenter() ? [mapRef.current.getCenter().lng, mapRef.current.getCenter().lat] : null}
               onBufferGenerated={onAnalysisResult}
               onClose={() => {}}
             />
          </TabsContent>
          <TabsContent value="measure" className="mt-0 text-center py-10 text-sm text-surface-500">
              <Ruler aria-hidden="true" className="w-8 h-8 mx-auto mb-2 opacity-50" />
              Click on the map to start measuring distances.
          </TabsContent>
          <TabsContent value="query" className="mt-0 text-center py-10 text-sm text-surface-500">
               <MapPin aria-hidden="true" className="w-8 h-8 mx-auto mb-2 opacity-50" />
               Select a region to run point-in-polygon queries on visible data.
          </TabsContent>
        </div>
      </Tabs>
    </Card>
  );
};
