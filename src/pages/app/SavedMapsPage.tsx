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
 *   - 2026-12-24: Migrated collection state rendering to CollectionStateView wired to fetchSavedMaps.
 *   - Uses ConfirmDialog instead of window.confirm for delete
 *   - 2026-09-04 UI/UX: Compare/Delete/Open actions meet 44px, text-xs.
 *
 * AI AGENT NOTES:
 *   - Each saved map card references map.viewport (zoom etc.)
 * ============================================================
 */

import React, { useState } from 'react';
import { LayoutDashboard, Search, FolderKanban, Layers, Map as MapIcon } from 'lucide-react';
import { ActionItemContext, EmptyState, CollectionStateView, CollectionPaginationFooter, Skeleton, Button } from '@/components/ui';
import { DataStatusBanner } from '@/components/ui/DataStatusBanner';
import { useDestructiveAction } from '@/contexts/DestructiveActionContext';
import { useSavedMaps } from '@/hooks/useSavedMaps';
import { Link, useNavigate } from 'react-router';
import { useCompareState } from '@/contexts/CompareContext';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { useActionLabelIds } from '@/hooks/useActionLabelIds';

export interface SavedMapsPageProps {
  savedMapsHook?: typeof useSavedMaps;
  useSavedMapsHook?: typeof useSavedMaps;
}

export const SavedMapsPage = ({
  savedMapsHook,
  useSavedMapsHook,
}: SavedMapsPageProps = {}) => {
  useRouteMeta({ title: 'Saved Maps — CapeWise GIS' });
  const resolvedUseSavedMaps = savedMapsHook ?? useSavedMapsHook ?? useSavedMaps;
  const {
    savedMaps,
    isLoading,
    isLoadingMore,
    hasMore,
    error,
    deleteSavedMap,
    fetchSavedMaps,
    loadMore,
  } = resolvedUseSavedMaps();
  const { deferDelete, isPendingDelete } = useDestructiveAction();
  const [searchQuery, setSearchQuery] = useState('');
  const { addToCompare, isComparing, removeFromCompare } = useCompareState();
  const navigate = useNavigate();
  const savedMapIds = useActionLabelIds('saved-map');

  const visibleMaps = savedMaps.filter((m) => !isPendingDelete(`saved-map:${m.id}`));
  const filteredMaps = visibleMaps.filter((m) => m.title.toLowerCase().includes(searchQuery.toLowerCase()));

  const handleDeleteSavedMap = (map: { id: string; title?: string }) => {
    const title = map.title || 'Untitled Map';
    deferDelete({
      key: `saved-map:${map.id}`,
      title: 'Saved map deleted',
      description: `"${title}" has been removed.`,
      undoAltText: 'Undo saved map deletion',
      errorTitle: 'Failed to delete saved map',
      errorDescriptionFallback: 'Failed to delete saved map.',
      onCommit: () => deleteSavedMap(map.id),
    });
  };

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
            className="w-full pl-9 pr-4 py-2 bg-surface-50 border border-border-control rounded-md text-sm focus:outline-none focus:ring-1 focus:ring-surface-400"
         />
      </div>

      <CollectionStateView
         isLoading={isLoading}
         error={error}
         isEmpty={filteredMaps.length === 0}
         onRetry={() => {
            void fetchSavedMaps();
         }}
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
            {filteredMaps.map((map) => {
               const itemIds = savedMapIds.forItem(map.id);
               const viewProjectAction = itemIds.action('view-project');
               const compareAction = itemIds.action('compare');
               const openMapAction = itemIds.action('open-map');
               return (
               <div key={map.id} className="group bg-surface-50 rounded-xl border border-surface-200 shadow-sm p-5 hover:shadow-md transition-shadow relative flex flex-col h-full gap-3">
                  <div className="flex justify-between items-start">
                     <div className="flex items-center gap-2">
                        <LayoutDashboard className="h-4 w-4 text-surface-400 shrink-0" />
                        <h2 id={itemIds.headingId} className="font-semibold text-surface-900 group-hover:text-primary-600 transition-colors line-clamp-1 text-base" title={map.title}>{map.title}</h2>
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
                        <Link to={`/app/projects/${map.projectId}`} aria-labelledby={viewProjectAction.labelledBy} className="flex items-center gap-1.5 text-surface-500 hover:text-surface-900 transition-colors">
                           <FolderKanban className="h-3.5 w-3.5" aria-hidden="true" />
                           <span id={viewProjectAction.labelId}>View Project</span>
                           <ActionItemContext itemName={map.title} />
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
                          aria-labelledby={compareAction.labelledBy}
                          itemContext={map.title}
                        >
                           <Layers className="h-3 w-3 mr-1" aria-hidden="true" />
                           <span id={compareAction.labelId}>{isComparing(map.id) ? 'Comparing' : 'Compare'}</span>
                        </Button>
                        <Button 
                           variant="ghost" 
                           size="sm" 
                           className="min-h-[44px] text-xs px-2 text-state-error hover:text-state-error hover:bg-state-error/15"
                           onClick={() => handleDeleteSavedMap(map)}
                           aria-label={`Delete saved map ${map.title}`}
                        >
                           Delete
                        </Button>
                        <Button asChild size="sm" className="min-h-[44px] text-xs px-4 bg-primary-600 hover:bg-primary-700 text-white" aria-labelledby={openMapAction.labelledBy} itemContext={map.title}>
                           <Link to={`/app/map`} state={{ savedMapId: map.id }}><span id={openMapAction.labelId}>Open Map</span></Link>
                        </Button>
                     </div>
                  </div>
               </div>
               );
            })}
         </div>
      </CollectionStateView>
      <CollectionPaginationFooter
         loadedCount={visibleMaps.length}
         itemLabel="saved maps"
         hasMore={hasMore}
         isLoadingMore={isLoadingMore}
         onLoadMore={loadMore}
         hasActiveFilter={searchQuery.trim().length > 0}
         filteredCount={filteredMaps.length}
      />
    </div>
  );
};
