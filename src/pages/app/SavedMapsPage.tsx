/**
 * ============================================================
 * FILE: src/pages/app/SavedMapsPage.tsx
 * PURPOSE:
 *   Gallery of user-saved map configurations. Displays saved map states with
 *   search, compare toggle, view, and delete (via ConfirmDialog). Each card
 *   shows title, description, timestamp, viewport zoom, and project
 *   association.
 *
 *   Single / multi-select mode lets users select saved maps for bulk
 *   actions such as delete.
 *
 * RESPONSIBILITIES:
 *   - List saved maps with search filtering
 *   - Support adding/removing saved maps to the compare tray
 *   - Delete saved maps via ConfirmDialog confirmation
 *   - Navigate to the map workspace for saved-map views
 *   - Bulk select and delete saved maps
 *
 * ARCHITECTURE ROLE:
 *   Route-level page under /app; UI layer over the useSavedMaps hook.
 *
 * KEY ELEMENTS:
 *   - SavedMapsPage component (named export)
 *   - confirmDialog state driving ConfirmDialog
 *   - handleCompareClick compare integration
 *   - selectMode / selectedMapIds bulk selection
 *
 * DEPENDENCIES:
 *   - @/hooks/useSavedMaps
 *   - @/components/ui (EmptyState, ErrorState, DataStatusBanner, Button, ConfirmDialog)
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
 *   - Uses ConfirmDialog instead of window.confirm for delete
 *   - 2026-09-04 UI/UX: Compare/Delete/Open actions meet 44px, text-xs.
 *   - Single / multi-select mode added for saved maps.
 *
 * AI AGENT NOTES:
 *   - Each saved map card references map.viewport (zoom etc.)
 * ============================================================
 */

import React, { useState } from 'react';
import { LayoutDashboard, Search, FolderKanban, Layers, Map as MapIcon } from 'lucide-react';
import { EmptyState, ErrorState, Button } from '@/components/ui';
import { DataStatusBanner } from '@/components/ui/DataStatusBanner';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { useSavedMaps } from '@/hooks/useSavedMaps';
import { Link, useNavigate } from 'react-router';
import { useCompareState } from '@/contexts/CompareContext';

export const SavedMapsPage = () => {
   const [confirmDialog, setConfirmDialog] = useState<{
      open: boolean;
      title: string;
      description: string;
      onConfirm: () => void;
   }>({ open: false, title: '', description: '', onConfirm: () => {} });
   const { savedMaps, isLoading, error, deleteSavedMap } = useSavedMaps();
   const [searchQuery, setSearchQuery] = useState('');
   const [selectMode, setSelectMode] = useState<'none' | 'single' | 'multi'>('none');
   const [selectedMapIds, setSelectedMapIds] = useState<Set<string>>(new Set());
   const { addToCompare, isComparing, removeFromCompare } = useCompareState();
   const navigate = useNavigate();

   const filteredMaps = savedMaps.filter(m => m.title.toLowerCase().includes(searchQuery.toLowerCase()));

   const isSelected = (id: string) => selectedMapIds.has(id);
   const toggleSelect = (id: string) => {
      setSelectedMapIds(prev => {
         const next = new Set(prev);
         if (next.has(id)) next.delete(id);
         else next.add(id);
         return next;
      });
   };
   const selectAll = () => {
      setSelectedMapIds(new Set(filteredMaps.map(m => m.id)));
   };
   const selectNone = () => setSelectedMapIds(new Set());
   const deleteSelected = async () => {
      if (!window.confirm(`Delete ${selectedMapIds.size} saved map(s)?`)) return;
      for (const id of selectedMapIds) {
         await deleteSavedMap(id);
      }
      setSelectedMapIds(new Set());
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

   if (error) {
      return (
         <div className="p-6 md:p-8 max-w-6xl mx-auto w-full">
            <ErrorState
               title="Couldn't load saved maps"
               description={error}
            />
         </div>
      );
   }

   const emptyMessage = searchQuery
      ? 'Try a different keyword — your saved maps are waiting.'
      : 'Save map views from the interactive map to return to them instantly.';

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

         {selectMode !== 'none' && (
            <div className="flex items-center gap-2">
               <Button
                  variant="outline"
                  size="sm"
                  onClick={selectNone}
                  className="text-xs text-surface-600 hover:bg-surface-100"
               >
                  Select none
               </Button>
               <Button
                  variant="outline"
                  size="sm"
                  onClick={selectAll}
                  className={`text-xs ${selectMode === 'multi' ? 'bg-surface-900 text-white' : 'text-surface-600 hover:bg-surface-100'}`}
               >
                  Select all
               </Button>
               <Button
                  variant="destructive"
                  size="sm"
                  onClick={deleteSelected}
                  disabled={selectedMapIds.size === 0}
                  className={`text-xs ${selectedMapIds.size === 0 ? 'opacity-50 cursor-not-allowed' : ''}`}
               >
                  Delete selected ({selectedMapIds.size})
               </Button>
            </div>
         )}

         {filteredMaps.length === 0 ? (
            <div className="relative">
               {isLoading && (
                  <div className="absolute top-0 inset-x-0 h-0.5 bg-primary-500/20 z-status overflow-hidden">
                     <div className="h-full bg-primary-500 w-1/3 animate-pulse" />
                  </div>
               )}
               <EmptyState
                  icon={MapIcon}
                  title={searchQuery ? "No maps match your search" : "No saved maps yet"}
                  description={emptyMessage}
                  action={!searchQuery ? { label: "Go to Map Workspace", onClick: () => navigate('/app/map') } : undefined}
               />
            </div>
         ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
               {filteredMaps.map((map) => (
                  <div key={map.id} className={`group bg-surface-50 rounded-xl border border-surface-200 shadow-sm p-5 hover:shadow-md transition-shadow relative flex flex-col h-full gap-3 ${isSelected(map.id) ? 'border-primary-500 bg-primary-50/5' : ''}`}>
                     <div className="flex justify-between items-start">
                        <div className="flex items-center gap-2">
                           <input
                              type="checkbox"
                              checked={isSelected(map.id)}
                              onChange={() => toggleSelect(map.id)}
                              aria-label={`Select ${map.title}`}
                              className={`rounded border-surface-300 text-primary-600 focus:ring-primary-500 ${isSelected(map.id) ? 'bg-primary-600 border-primary-600' : 'text-surface-600 hover:ring-2'}`}
                           />
                           <LayoutDashboard className="h-4 w-4 text-surface-400 shrink-0" />
                           <h2 className="font-semibold text-surface-900 group-hover:text-blue-600 transition-colors line-clamp-1 text-base" title={map.title}>{map.title}</h2>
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
                              className="min-h-[44px] text-xs px-2 text-red-500 hover:text-red-700 hover:bg-red-50"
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
                           <Link to={`/app/map`} state={{ savedMapId: map.id }}>
                              <Button size="sm" className="min-h-[44px] text-xs px-4 bg-primary-600 hover:bg-primary-700 text-white">Open Map</Button>
                           </Link>
                        </div>
                     </div>
                  </div>
               ))}
            </div>
         )}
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
