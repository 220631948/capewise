/**
 * ============================================================
 * FILE: src/pages/app/SavedMapsPage.tsx
 * PURPOSE:
 *   Gallery of user-saved map configurations. Displays saved map states with
 *   search, compare toggle, view, and delete (via ConfirmDialog). Each card
 *   shows title, description, timestamp, viewport zoom, and project
 *   association.
 *
 * RESPONSIBILITIES:
 *   - List saved maps with search filtering
 *   - Support adding/removing saved maps to the compare tray
 *   - Delete saved maps via ConfirmDialog confirmation
 *   - Navigate to the map workspace for saved-map views
 *
 * ARCHITECTURE ROLE:
 *   Route-level page under /app; UI layer over the useSavedMaps hook.
 *
 * KEY ELEMENTS:
 *   - SavedMapsPage component (named export)
 *   - confirmDialog state driving ConfirmDialog
 *   - handleCompareClick compare integration
 *
 * DEPENDENCIES:
 *   - @/hooks/useSavedMaps
 *   - @/components/ui (EmptyState, CollectionStateView, Skeleton, DataStatusBanner, Button, ConfirmDialog)
 *   - @/contexts/CompareContext
 *   - lucide-react icons; react-router Link/useNavigate
 *
 * DATA FLOW:
 *   Input:
 *     Firestore saved maps via useSavedMaps; user search/compare/delete actions
 *   Output:
 *     Saved-map cards UI; delete write; compare updates; navigation
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Migrated saved maps list rendering to CollectionStateView wired to fetchSavedMaps.
 *   - Uses ConfirmDialog instead of window.confirm for delete
 *   - 2026-09-04 UI/UX: Compare/Delete/Open actions meet 44px, text-xs.
 *
 * AI AGENT NOTES:
 *   - Each saved map card references map.viewport (zoom etc.)
 * ============================================================
 */

import React, { useState } from 'react';
import { LayoutDashboard, Search, FolderKanban, Layers, Map as MapIcon } from 'lucide-react';
import { EmptyState, CollectionStateView, Skeleton, Button } from '@/components/ui';
import { DataStatusBanner } from '@/components/ui/DataStatusBanner';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { useSavedMaps } from '@/hooks/useSavedMaps';
import { Link, useNavigate } from 'react-router';
import { useCompareState } from '@/contexts/CompareContext';
import { useRouteMeta } from '@/hooks/useRouteMeta';

export interface SavedMapsPageProps {
  savedMapsStateOverride?: Partial<ReturnType<typeof useSavedMaps>>;
}

export const SavedMapsPage = ({ savedMapsStateOverride }: SavedMapsPageProps = {}) => {
  useRouteMeta({ title: 'Saved Maps — CapeWise GIS' });
  const [confirmDialog, setConfirmDialog] = useState<{
    open: boolean;
    title: string;
    description: string;
    onConfirm: () => void;
  }>({ open: false, title: '', description: '', onConfirm: () => {} });
  const hookState = useSavedMaps();
  const savedMaps = savedMapsStateOverride?.savedMaps ?? hookState.savedMaps;
  const isLoading = savedMapsStateOverride?.isLoading ?? hookState.isLoading;
  const error = savedMapsStateOverride?.error !== undefined ? savedMapsStateOverride.error : hookState.error;
  const fetchSavedMaps = savedMapsStateOverride?.fetchSavedMaps ?? hookState.fetchSavedMaps;
  const deleteSavedMap = savedMapsStateOverride?.deleteSavedMap ?? hookState.deleteSavedMap;
  const [searchQuery, setSearchQuery] = useState('');
  const { addToCompare, isComparing, removeFromCompare } = useCompareState();
  const navigate = useNavigate();

  const filteredMaps = savedMaps.filter(m => m.title.toLowerCase().includes(searchQuery.toLowerCase()));

  const handleCompareClick = (map: any) => {
    if (isComparing(map.id)) {
      removeFromCompare(map.id);
    } else {
      addToCompare({
        id: map.id,
        type: 'saved-map',
        title: map.title,
        projectId: map.projectId
      });
    }
  };

  const loadingFallback = (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6" role="status" aria-label="Loading saved maps">
      {[1, 2, 3].map((i) => (
        <Skeleton key={i} className="h-44 w-full rounded-xl" />
      ))}
    </div>
  );

  return (
    <div className="p-6 md:p-8 max-w-6xl mx-auto w-full space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-surface-900">Saved Maps</h1>
          <p className="text-surface-600">Your private map views, layer configurations, and Town Planning filters.</p>
        </div>
      </div>

      <DataStatusBanner variant="warning" className="max-w-xl" />

      <div className="flex bg-surface-50 p-4 rounded-xl border border-surface-200 shadow-sm relative max-w-xl">
         <label htmlFor="saved-maps-filter-input" className="sr-only">Filter maps</label>
         <Search className="absolute left-7 top-1/2 -translate-y-1/2 h-4 w-4 text-surface-400" />
         <input 
            id="saved-maps-filter-input"
            name="savedMapsFilter"
            type="text" 
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter maps..."
            aria-label="Filter maps"
            className="w-full pl-9 pr-4 py-2 bg-surface-50 border border-surface-200 rounded-md text-sm focus:outline-none focus:ring-1 focus:ring-surface-400"
         />
      </div>

      <CollectionStateView
         isLoading={isLoading}
         error={error}
         isEmpty={filteredMaps.length === 0}
         onRetry={() => { void fetchSavedMaps(); }}
         errorTitle="Couldn't load saved maps"
         loadingFallback={loadingFallback}
         emptyFallback={
            <EmptyState
               icon={MapIcon}
               title={searchQuery ? "No maps match your search" : "No saved maps yet"}
               description={searchQuery ? "" : "Explore the Cape on the interactive map and save specific views or layer setups to return to them instantly."}
               action={!searchQuery ? { label: "Go to Map Workspace", onClick: () => navigate('/app/map') } : undefined}
            />
         }
      >
         <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {filteredMaps.map((map) => (
               <div key={map.id} className="group bg-surface-50 rounded-xl border border-surface-200 shadow-sm p-5 hover:shadow-md transition-shadow relative flex flex-col h-full gap-3">
                  <div className="flex justify-between items-start">
                     <div className="flex items-center gap-2">
                        <LayoutDashboard className="h-4 w-4 text-surface-400 shrink-0" />
                        <h2 className="font-semibold text-surface-900 group-hover:text-primary-600 transition-colors line-clamp-1 text-base" title={map.title}>{map.title}</h2>
                     </div>
                  </div>
                  
                  <p className="text-sm text-surface-600 line-clamp-2 min-h-[40px]">
                     {map.description || 'No description.'}
                  </p>

                  <div className="text-xs text-surface-500 flex items-center gap-2">
                     <span className="font-mono text-[10px] bg-surface-100 px-1.5 py-0.5 rounded border border-surface-200">
                        Z: {Math.round(map.viewport.zoom)}
                     </span>
                     <span className="font-mono text-[10px] bg-surface-100 px-1.5 py-0.5 rounded border border-surface-200">
                        {map.visibleLayers.length} Layers
                     </span>
                  </div>
                  
                  <div className="flex items-center justify-between text-xs font-medium border-t border-surface-100 pt-3 mt-auto">
                     {map.projectId ? (
                        <Link to={`/app/projects/${map.projectId}`} className="flex items-center gap-1.5 text-surface-500 hover:text-surface-900 transition-colors">
                           <FolderKanban className="h-3.5 w-3.5" />
                           View Project
                        </Link>
                     ) : (
                        <span className="text-surface-400 italic">Unassigned</span>
                     )}
                     
                     <div className="flex items-center gap-2">
                        <Button 
                          variant={isComparing(map.id) ? "secondary" : "ghost"} 
                          size="sm" 
                          className="min-h-[44px] text-xs px-2"
                          onClick={() => handleCompareClick(map)}
                        >
                           <Layers className="h-3 w-3 mr-1" />
                           {isComparing(map.id) ? 'Comparing' : 'Compare'}
                        </Button>
                        <Button 
                           variant="ghost" 
                           size="sm" 
                           className="min-h-[44px] text-xs px-2 text-state-error hover:text-state-error hover:bg-state-error/15"
                           onClick={() => {
                              setConfirmDialog({
                                open: true,
                                title: 'Delete Saved Map',
                                description: 'Are you sure you want to delete this saved map? This action cannot be undone.',
                                onConfirm: async () => { await deleteSavedMap(map.id); },
                              });
                           }}
                        >
                           Delete
                        </Button>
                        <Button asChild size="sm" className="min-h-[44px] text-xs px-4 bg-primary-600 hover:bg-primary-700 text-white">
                           <Link to={`/app/map`} state={{ savedMapId: map.id }}>Open Map</Link>
                        </Button>
                     </div>
                  </div>
               </div>
            ))}
         </div>
      </CollectionStateView>
      <ConfirmDialog
        open={confirmDialog.open}
        onOpenChange={(open) => setConfirmDialog(prev => ({ ...prev, open }))}
        title={confirmDialog.title}
        description={confirmDialog.description}
        confirmText="Delete"
        variant="destructive"
        onConfirm={confirmDialog.onConfirm}
      />
    </div>
  );
};
