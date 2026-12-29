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
 *   - Edit saved map title, description, and project assignment via modal dialog
 *   - Copy shareable map URLs (viewport, visible layers, and basemap) to the clipboard
 *   - Support adding/removing saved maps to the compare tray
 *   - Delete saved maps via deferred undo deletion
 *   - Navigate to the map workspace for saved-map views
 *
 * ARCHITECTURE ROLE:
 *   Route-level page under /app; UI layer over useSavedMaps and useProjects.
 *
 * KEY ELEMENTS:
 *   - SavedMapsPage component (named export)
 *   - EditSavedMapDialog internal modal for updating title, description, and projectId
 *   - handleCompareClick compare integration
 *
 * DEPENDENCIES:
 *   - @/hooks/useSavedMaps
 *   - @/hooks/useProjects
 *   - @/pages/app/map/useMapSessionBinding (buildMapShareUrl)
 *   - @/components/map/workspace/saveViewPayload (extractSaveViewExtras)
 *   - @/lib/mapNavigationState (extractValidLngLat)
 *   - @/components/ui (EmptyState, CollectionStateView, Skeleton, DataStatusBanner, Button, Dialog, Input, Textarea, Label, useToast)
 *   - @/contexts/CompareContext
 *   - lucide-react icons; react-router Link/useNavigate
 *
 * DATA FLOW:
 *   Input:
 *     Firestore saved maps via useSavedMaps; tenant projects via useProjects; user search/edit/share/compare/delete actions
 *   Output:
 *     Saved-map cards UI; update/delete writes; clipboard share links; compare updates; navigation
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Added edit/project-assignment Dialog and Copy Link action preserving 44px minimum touch targets and item-scoped labels.
 *   - 2026-12-24: Migrated collection state rendering to CollectionStateView wired to fetchSavedMaps.
 *   - Uses ConfirmDialog instead of window.confirm for delete
 *   - 2026-09-04 UI/UX: Compare/Delete/Open actions meet 44px, text-xs.
 *
 * AI AGENT NOTES:
 *   - Each saved map card references map.viewport (zoom etc.)
 * ============================================================
 */

import React, { useState, useEffect } from 'react';
import { LayoutDashboard, Search, FolderKanban, Layers, Map as MapIcon, Pencil, Link2 } from 'lucide-react';
import {
  ActionItemContext,
  EmptyState,
  CollectionStateView,
  Skeleton,
  Button,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  Label,
  Input,
  Textarea,
  useToast,
} from '@/components/ui';
import { DataStatusBanner } from '@/components/ui/DataStatusBanner';
import { useDestructiveAction } from '@/contexts/DestructiveActionContext';
import { useSavedMaps, type SavedMap } from '@/hooks/useSavedMaps';
import { useProjects } from '@/hooks/useProjects';
import { Link, useNavigate } from 'react-router';
import { useCompareState, MAX_COMPARE_ITEMS } from '@/contexts/CompareContext';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { useActionLabelIds } from '@/hooks/useActionLabelIds';
import { extractSaveViewExtras } from '@/components/map/workspace/saveViewPayload';
import { extractValidLngLat } from '@/lib/mapNavigationState';
import { SnapshotShareDialog } from '@/components/share/SnapshotShareDialog';
import type {
  createSnapshotShareLink,
  listSnapshotShareLinks,
  revokeSnapshotShareLink,
} from '@/services/share/snapshotShareClient';
import type { CreateMapSnapshotInput } from '@/services/share/snapshotShareTypes';

interface EditSavedMapDialogProps {
  savedMap: SavedMap;
  projectsHook: typeof useProjects;
  onClose: () => void;
  onSave: (id: string, updates: { title: string; description: string; projectId: string | null }) => Promise<void>;
}

const EditSavedMapDialog = ({ savedMap, projectsHook, onClose, onSave }: EditSavedMapDialogProps) => {
  const { projects } = projectsHook();
  const [title, setTitle] = useState(savedMap.title ?? '');
  const [description, setDescription] = useState(savedMap.description ?? '');
  const [projectId, setProjectId] = useState(savedMap.projectId ?? '');
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    setTitle(savedMap.title ?? '');
    setDescription(savedMap.description ?? '');
    setProjectId(savedMap.projectId ?? '');
  }, [savedMap]);

  const hasUnlistedProject = Boolean(projectId) && !projects.some((p) => p.id === projectId);

  const handleSubmit = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    const trimmedTitle = title.trim();
    if (!trimmedTitle || isSubmitting) return;
    setIsSubmitting(true);
    try {
      await onSave(savedMap.id, {
        title: trimmedTitle,
        description: description.trim(),
        projectId: projectId || null,
      });
      onClose();
    } catch {
      // Error toast is handled by the parent page so the dialog stays open for retry.
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !isSubmitting) onClose(); }}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>Edit Saved Map</DialogTitle>
          <DialogDescription>
            Update the title, description, or project assignment for this saved map view.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="edit-saved-map-title">Title</Label>
            <Input
              id="edit-saved-map-title"
              name="title"
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Saved map title"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="edit-saved-map-description">Description</Label>
            <Textarea
              id="edit-saved-map-description"
              name="description"
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Describe this map configuration"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="edit-saved-map-project">Project</Label>
            <select
              id="edit-saved-map-project"
              name="projectId"
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
              className="flex min-h-[44px] w-full rounded-lg border border-border-control bg-surface-50 px-3 py-2 text-sm text-surface-900 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-0"
            >
              <option value="">Unassigned (No project)</option>
              {hasUnlistedProject && (
                <option value={projectId}>Current project ({projectId})</option>
              )}
              {projects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.title}
                </option>
              ))}
            </select>
          </div>

          <DialogFooter className="gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={onClose} disabled={isSubmitting}>
              Cancel
            </Button>
            <Button type="submit" disabled={!title.trim() || isSubmitting}>
              {isSubmitting ? 'Saving...' : 'Save Changes'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};

function buildSavedMapSnapshotInput(
  map: SavedMap,
  expiresInHours: number
): CreateMapSnapshotInput | null {
  const center = extractValidLngLat(map.viewport);
  if (!center) return null;
  const zoom =
    typeof map.viewport?.zoom === 'number' && Number.isFinite(map.viewport.zoom)
      ? map.viewport.zoom
      : 12;
  const pitch =
    typeof map.viewport?.pitch === 'number' && Number.isFinite(map.viewport.pitch)
      ? map.viewport.pitch
      : 0;
  const bearing =
    typeof map.viewport?.bearing === 'number' && Number.isFinite(map.viewport.bearing)
      ? map.viewport.bearing
      : 0;
  const extras = extractSaveViewExtras(
    map as unknown as {
      viewport?: Record<string, unknown> | null;
      activeFilters?: Record<string, unknown> | null;
    },
  );
  return {
    kind: 'map',
    title: map.title || 'Untitled Map',
    expiresInHours,
    payload: {
      savedMapId: map.id,
      title: map.title || 'Untitled Map',
      description: map.description || '',
      viewport: {
        longitude: center[0],
        latitude: center[1],
        zoom,
        pitch,
        bearing,
      },
      activeLayers: Array.isArray(map.visibleLayers) ? map.visibleLayers : [],
      baseMap: extras.baseMap || 'hybrid',
    },
  };
}

export interface SavedMapsPageProps {
  savedMapsHook?: typeof useSavedMaps;
  useSavedMapsHook?: typeof useSavedMaps;
  projectsHook?: typeof useProjects;
  useProjectsHook?: typeof useProjects;
  createSnapshotFn?: typeof createSnapshotShareLink;
  listSnapshotsFn?: typeof listSnapshotShareLinks;
  revokeSnapshotFn?: typeof revokeSnapshotShareLink;
}

export const SavedMapsPage = ({
  savedMapsHook,
  useSavedMapsHook,
  projectsHook,
  useProjectsHook,
  createSnapshotFn,
  listSnapshotsFn,
  revokeSnapshotFn,
}: SavedMapsPageProps = {}) => {
  useRouteMeta({ title: 'Saved Maps — CapeWise GIS' });
  const resolvedUseSavedMaps = savedMapsHook ?? useSavedMapsHook ?? useSavedMaps;
  const resolvedUseProjects = projectsHook ?? useProjectsHook ?? useProjects;
  const { savedMaps, isLoading, error, updateSavedMap, deleteSavedMap, fetchSavedMaps } = resolvedUseSavedMaps();
  const { deferDelete, isPendingDelete } = useDestructiveAction();
  const { toast } = useToast();
  const [searchQuery, setSearchQuery] = useState('');
  const [editingMap, setEditingMap] = useState<SavedMap | null>(null);
  const [sharingMap, setSharingMap] = useState<SavedMap | null>(null);
  const { addToCompare, isComparing, removeFromCompare } = useCompareState();
  const navigate = useNavigate();
  const savedMapIds = useActionLabelIds('saved-map');

  const visibleMaps = savedMaps.filter((m) => !isPendingDelete(`saved-map:${m.id}`));
  const filteredMaps = visibleMaps.filter((m) => m.title.toLowerCase().includes(searchQuery.toLowerCase()));

  const handleSaveSavedMap = async (
    id: string,
    updates: { title: string; description: string; projectId: string | null },
  ) => {
    try {
      await updateSavedMap(id, updates);
      toast({
        title: 'Saved map updated',
        description: `"${updates.title}" has been saved.`,
        variant: 'success',
      });
    } catch (err: unknown) {
      const message = err instanceof Error && err.message ? err.message : 'Failed to update saved map.';
      toast({
        title: 'Failed to update saved map',
        description: message,
        variant: 'destructive',
      });
      throw err;
    }
  };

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
      const result = addToCompare({
        id: map.id,
        type: 'saved-map',
        title: map.title,
        projectId: map.projectId
      });
      if (result === 'full') {
        toast({
          title: 'Comparison tray is full',
          description: `The tray already holds ${MAX_COMPARE_ITEMS} items. Remove one before adding another saved map.`,
          variant: 'destructive',
        });
      }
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
               const displayTitle = map.title || 'Untitled Map';
               const canShare = Boolean(extractValidLngLat(map.viewport));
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
                  
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-medium border-t border-surface-100 pt-3 mt-auto">
                     {map.projectId ? (
                        <Link to={`/app/projects/${map.projectId}`} aria-labelledby={viewProjectAction.labelledBy} className="flex items-center gap-1.5 text-surface-500 hover:text-surface-900 transition-colors">
                           <FolderKanban className="h-3.5 w-3.5" aria-hidden="true" />
                           <span id={viewProjectAction.labelId}>View Project</span>
                           <ActionItemContext itemName={map.title} />
                        </Link>
                     ) : (
                        <span className="text-surface-400 italic">Unassigned</span>
                     )}
                     
                     <div className="flex flex-wrap items-center gap-1.5">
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
                           type="button"
                           variant="ghost"
                           size="icon"
                           className="min-h-[44px] min-w-[44px] text-surface-600 hover:text-surface-900 hover:bg-surface-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                           onClick={() => setEditingMap(map)}
                           aria-label={`Edit saved map ${displayTitle}`}
                           title="Edit saved map"
                        >
                           <Pencil className="h-4 w-4" aria-hidden="true" />
                        </Button>
                        <Button
                           type="button"
                           variant="ghost"
                           size="icon"
                           disabled={!canShare}
                           className="min-h-[44px] min-w-[44px] text-surface-600 hover:text-surface-900 hover:bg-surface-100 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                           onClick={() => {
                              if (canShare) {
                                 setSharingMap(map);
                              }
                           }}
                           aria-label={`Share link for saved map ${displayTitle}`}
                           title={canShare ? 'Share read-only map snapshot' : 'No shareable coordinates available'}
                        >
                           <Link2 className="h-4 w-4" aria-hidden="true" />
                        </Button>
                        <Button 
                           variant="ghost" 
                           size="sm" 
                           className="min-h-[44px] text-xs px-2 text-state-error hover:text-state-error hover:bg-state-error/15"
                           onClick={() => handleDeleteSavedMap(map)}
                           aria-label={`Delete saved map ${displayTitle}`}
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

      {editingMap && (
        <EditSavedMapDialog
          savedMap={editingMap}
          projectsHook={resolvedUseProjects}
          onClose={() => setEditingMap(null)}
          onSave={handleSaveSavedMap}
        />
      )}

      {sharingMap && (
        <SnapshotShareDialog
          open
          onClose={() => setSharingMap(null)}
          kind="map"
          heading={`Share "${sharingMap.title || 'Untitled Map'}"`}
          description="Generate a branded, read-only map snapshot link preserving viewport coordinates, active layers, and basemap."
          buildRequest={(expiresInHours) => {
            const req = buildSavedMapSnapshotInput(sharingMap, expiresInHours);
            if (!req) {
              throw new Error('This saved map does not have valid coordinates to share.');
            }
            return req;
          }}
          createSnapshotFn={createSnapshotFn}
          listSnapshotsFn={listSnapshotsFn}
          revokeSnapshotFn={revokeSnapshotFn}
        />
      )}
    </div>
  );
};
