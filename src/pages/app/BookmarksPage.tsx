/**
 * ============================================================
 * FILE: src/pages/app/BookmarksPage.tsx
 * PURPOSE:
 *   List and manage user bookmarks (saved map views and properties). Cards
 *   show label, notes, project association, and offer live-parcel upgrade
 *   against the CoCT open data client, compare support, and navigation.
 *
 * RESPONSIBILITIES:
 *   - Render bookmark cards with search filtering
 *   - Auto-upgrade eligible bookmarks to live parcel records via getLiveErfRecord
 *   - Edit bookmark label, notes, and project assignment via modal dialog
 *   - Copy shareable parcel or map-state URLs to the clipboard
 *   - Support adding/removing bookmarks to the compare tray
 *   - Navigate to parcel detail or map workspace (preserving viewport and activeLayers) from each bookmark
 *
 * ARCHITECTURE ROLE:
 *   /app workspace management page; UI layer over useBookmarks, useProjects,
 *   and the CCT open data live-lookup connector.
 *
 * KEY ELEMENTS:
 *   - BookmarksPage component (named export)
 *   - LiveBookmarkItem internal card component (live-data upgrade, edit, share, and handoff logic)
 *   - EditBookmarkDialog internal modal for updating label, notes, and projectId
 *   - handleCompareClick compare integration
 *
 * DEPENDENCIES:
 *   - @/hooks/useBookmarks
 *   - @/hooks/useProjects
 *   - @/source_connectors/cctOpenDataClient (getLiveErfRecord)
 *   - @/contexts/CompareContext (useCompareState)
 *   - @/pages/app/map/useMapSessionBinding (buildMapShareUrl)
 *   - @/lib/mapNavigationState (buildCameraHandoff, extractValidLngLat)
 *   - @/components/ui (CollectionStateView, Skeleton, Button, Dialog, Input, Textarea, Label, useToast)
 *
 * DATA FLOW:
 *   Input:
 *     Firestore bookmarks via useBookmarks; tenant projects via useProjects; compare state
 *   Output:
 *     Bookmark cards UI; metadata/project updates; clipboard share links; live parcel lookups; compare updates; navigation
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Gated LiveBookmarkItem live Erf lookups with IntersectionObserver, bounded concurrency queue (max 4), primitive effect dependencies, and AbortController cleanup.
 *   - 2026-12-27: Added edit/project-assignment Dialog, Copy Link action, and activeLayers + query-param Open Map handoff.
 *   - 2026-12-27: Typed LiveBookmarkItem props with Bookmark interface and passed full bookmark object to onDelete.
 *   - 2026-12-24: Migrated collection state rendering to CollectionStateView wired to fetchBookmarks.
 *
 * AI AGENT NOTES:
 *   - Bookmark id and featureRef shape must match useBookmarks document schema
 * ============================================================
 */
import React, { useState, useEffect, useRef, useMemo } from 'react';
import { Bookmark as BookmarkIcon, Search, FolderKanban, ShieldCheck, Layers, RefreshCw, Trash2, Pencil, Link2 } from 'lucide-react';
import { useBookmarks, type Bookmark } from '@/hooks/useBookmarks';
import { useProjects } from '@/hooks/useProjects';
import {
   ActionItemContext,
   CollectionStateView,
   Button,
   ErrorState,
   Skeleton,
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
import { Link } from 'react-router';
import { useCompareState, MAX_COMPARE_ITEMS } from '@/contexts/CompareContext';
import { useDestructiveAction } from '@/contexts/DestructiveActionContext';
import { getLiveErfRecord } from '@/source_connectors/cctOpenDataClient';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { useItemActionIds } from '@/hooks/useActionLabelIds';
import { buildCameraHandoff, extractValidLngLat } from '@/lib/mapNavigationState';
import { buildMapShareUrl } from '@/pages/app/map/useMapSessionBinding';

function extractBookmarkActiveLayers(mapState: Bookmark['mapState']): string[] {
   if (!mapState || typeof mapState !== 'object' || !Array.isArray(mapState.activeLayers)) {
      return [];
   }
   return mapState.activeLayers.filter(
      (layer): layer is string => typeof layer === 'string' && layer.trim().length > 0,
   );
}

interface EditBookmarkDialogProps {
   bookmark: Bookmark;
   projectsHook: typeof useProjects;
   onClose: () => void;
   onSave: (id: string, updates: { label: string; notes: string; projectId: string | null }) => Promise<void>;
}

const EditBookmarkDialog = ({ bookmark, projectsHook, onClose, onSave }: EditBookmarkDialogProps) => {
   const { projects } = projectsHook();
   const [label, setLabel] = useState(bookmark.label ?? '');
   const [notes, setNotes] = useState(bookmark.notes ?? '');
   const [projectId, setProjectId] = useState(bookmark.projectId ?? '');
   const [isSubmitting, setIsSubmitting] = useState(false);

   useEffect(() => {
      setLabel(bookmark.label ?? '');
      setNotes(bookmark.notes ?? '');
      setProjectId(bookmark.projectId ?? '');
   }, [bookmark]);

   const hasUnlistedProject = Boolean(projectId) && !projects.some((p) => p.id === projectId);

   const handleSubmit = async (e: React.SubmitEvent<HTMLFormElement>) => {
      e.preventDefault();
      const trimmedLabel = label.trim();
      if (!trimmedLabel || isSubmitting) return;
      setIsSubmitting(true);
      try {
         await onSave(bookmark.id, {
            label: trimmedLabel,
            notes: notes.trim(),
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
               <DialogTitle>Edit Bookmark</DialogTitle>
               <DialogDescription>
                  Update the label, notes, or project assignment for this bookmark.
               </DialogDescription>
            </DialogHeader>
            <form onSubmit={handleSubmit} className="space-y-4">
               <div className="space-y-1.5">
                  <Label htmlFor="edit-bookmark-label">Label</Label>
                  <Input
                     id="edit-bookmark-label"
                     name="label"
                     type="text"
                     required
                     value={label}
                     onChange={(e) => setLabel(e.target.value)}
                     placeholder="Bookmark name"
                  />
               </div>

               <div className="space-y-1.5">
                  <Label htmlFor="edit-bookmark-notes">Notes</Label>
                  <Textarea
                     id="edit-bookmark-notes"
                     name="notes"
                     rows={3}
                     value={notes}
                     onChange={(e) => setNotes(e.target.value)}
                     placeholder="Add context or analysis notes"
                  />
               </div>

               <div className="space-y-1.5">
                  <Label htmlFor="edit-bookmark-project">Project</Label>
                  <select
                     id="edit-bookmark-project"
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
                  <Button type="submit" disabled={!label.trim() || isSubmitting}>
                     {isSubmitting ? 'Saving...' : 'Save Changes'}
                  </Button>
               </DialogFooter>
            </form>
         </DialogContent>
      </Dialog>
   );
};

const MAX_CONCURRENT_BOOKMARK_LOOKUPS = 4;

interface QueuedLookupTask<T> {
   run: () => Promise<T>;
   signal: AbortSignal;
   resolve: (value: T) => void;
   reject: (reason?: unknown) => void;
   onAbort: () => void;
}

interface LookupQueue {
   enqueue: <T>(run: () => Promise<T>, signal: AbortSignal) => Promise<T>;
}

function createLookupAbortError(signal?: AbortSignal): Error {
   if (signal?.reason instanceof Error) return signal.reason;
   if (typeof DOMException !== 'undefined') {
      return new DOMException('The operation was aborted.', 'AbortError') as unknown as Error;
   }
   return Object.assign(new Error('The operation was aborted.'), { name: 'AbortError' });
}

function createLookupQueue(maxConcurrent: number): LookupQueue {
   let activeCount = 0;
   const pending: Array<QueuedLookupTask<unknown>> = [];

   const pump = () => {
      while (activeCount < maxConcurrent && pending.length > 0) {
         const task = pending.shift()!;
         task.signal.removeEventListener('abort', task.onAbort);
         if (task.signal.aborted) {
            task.reject(createLookupAbortError(task.signal));
            continue;
         }

         activeCount += 1;
         task
            .run()
            .then(
               (value) => task.resolve(value),
               (err) => task.reject(err),
            )
            .finally(() => {
               activeCount = Math.max(0, activeCount - 1);
               pump();
            });
      }
   };

   return {
      enqueue<T>(run: () => Promise<T>, signal: AbortSignal): Promise<T> {
         if (signal.aborted) {
            return Promise.reject(createLookupAbortError(signal));
         }
         return new Promise<T>((resolve, reject) => {
            const task: QueuedLookupTask<T> = {
               run,
               signal,
               resolve,
               reject,
               onAbort: () => {
                  const idx = pending.indexOf(task as QueuedLookupTask<unknown>);
                  if (idx !== -1) {
                     pending.splice(idx, 1);
                     reject(createLookupAbortError(signal));
                  }
               },
            };
            signal.addEventListener('abort', task.onAbort, { once: true });
            pending.push(task as QueuedLookupTask<unknown>);
            pump();
         });
      },
   };
}

interface LiveBookmarkItemProps {
   bookmark: Bookmark;
   lookupQueue: LookupQueue;
   onCompareClick: (bookmark: Bookmark) => void;
   isComparing: (id: string) => boolean;
   onEdit: (bookmark: Bookmark) => void;
   onCopyLink: (bookmark: Bookmark, shareUrl: string) => void;
   onDelete: (bookmark: Bookmark) => void;
}

const LiveBookmarkItem = ({
   bookmark,
   lookupQueue,
   onCompareClick,
   isComparing,
   onEdit,
   onCopyLink,
   onDelete,
}: LiveBookmarkItemProps) => {
   const [liveData, setLiveData] = useState<any>(null);
   const [isUpgrading, setIsUpgrading] = useState(false);
   const [isVisible, setIsVisible] = useState<boolean>(() => typeof IntersectionObserver === 'undefined');
   const cardRef = useRef<HTMLDivElement | null>(null);
   const itemIds = useItemActionIds('bookmark');
   const viewProjectAction = itemIds.action('view-project');
   const compareAction = itemIds.action('compare');
   const openParcelAction = itemIds.action('open-parcel');
   const openMapAction = itemIds.action('open-map');

   const bookmarkType = bookmark.type;
   const featureRefId = bookmark.featureRef?.id;
   const mapLng = bookmark.mapState?.lng;
   const mapLat = bookmark.mapState?.lat;

   useEffect(() => {
      if (isVisible) return;
      if (typeof IntersectionObserver === 'undefined') {
         setIsVisible(true);
         return;
      }
      const el = cardRef.current;
      if (!el) return;

      const observer = new IntersectionObserver((entries) => {
         if (entries.some((entry) => entry.isIntersecting)) {
            setIsVisible(true);
            observer.disconnect();
         }
      });
      observer.observe(el);

      return () => {
         observer.disconnect();
      };
   }, [isVisible]);

   useEffect(() => {
      // Auto-upgrade check logic
      if (bookmarkType === 'feature' && featureRefId?.startsWith('cct-')) {
         setLiveData({ id: featureRefId, status: 'live' }); // Already live
         setIsUpgrading(false);
         return;
      }

      if (
         bookmarkType !== 'map-state' ||
         typeof mapLng !== 'number' ||
         typeof mapLat !== 'number' ||
         !Number.isFinite(mapLng) ||
         !Number.isFinite(mapLat)
      ) {
         setIsUpgrading(false);
         return;
      }

      if (!isVisible) {
         return;
      }

      const controller = new AbortController();
      let active = true;
      setIsUpgrading(true);

      lookupQueue
         .enqueue(
            () => getLiveErfRecord(mapLng, mapLat, undefined, { signal: controller.signal }),
            controller.signal,
         )
         .then((res) => {
            if (!active || controller.signal.aborted) return;
            if (res) setLiveData(res);
         })
         .catch(() => {})
         .finally(() => {
            if (active && !controller.signal.aborted) {
               setIsUpgrading(false);
            }
         });

      return () => {
         active = false;
         controller.abort();
      };
   }, [bookmarkType, featureRefId, mapLng, mapLat, isVisible, lookupQueue]);

   const displayLabel = bookmark.label || 'Untitled Bookmark';
   const cameraCenter = extractValidLngLat(bookmark.mapState);
   const cameraZoom =
      bookmark.mapState && typeof bookmark.mapState === 'object' && typeof bookmark.mapState.zoom === 'number' && Number.isFinite(bookmark.mapState.zoom)
         ? bookmark.mapState.zoom
         : undefined;
   const bookmarkLayers = extractBookmarkActiveLayers(bookmark.mapState);
   const cameraHandoffState = cameraCenter
      ? buildCameraHandoff({
           center: cameraCenter,
           zoom: cameraZoom,
           activateLayers: bookmarkLayers.length > 0 ? bookmarkLayers : undefined,
        })
      : undefined;
   const openMapTo = cameraCenter
      ? buildMapShareUrl('', '/app/map', new URLSearchParams(), {
           lat: cameraCenter[1],
           lng: cameraCenter[0],
           zoom: cameraZoom ?? 16,
           activeLayers: bookmarkLayers,
        })
      : '/app/map';

   const origin = typeof window !== 'undefined' ? window.location.origin : '';
   const shareUrl = liveData?.id
      ? `${origin}/app/parcel/${liveData.id}`
      : cameraCenter
         ? buildMapShareUrl(origin, '/app/map', new URLSearchParams(), {
              lat: cameraCenter[1],
              lng: cameraCenter[0],
              zoom: cameraZoom ?? 16,
              activeLayers: bookmarkLayers,
           })
         : null;

   return (
      <div ref={cardRef} className="group bg-surface-50 rounded-xl border border-surface-200 shadow-sm p-5 hover:shadow-md transition-shadow relative flex flex-col h-full gap-3">
         <div className="flex justify-between items-start">
            <div className="flex items-center gap-2">
               <BookmarkIcon className={`h-4 w-4 shrink-0 ${liveData ? 'text-state-success' : 'text-surface-400'}`} />
               <h2 id={itemIds.headingId} className={`font-semibold transition-colors line-clamp-1 text-base ${liveData ? 'text-state-success' : 'text-surface-900'}`} title={bookmark.label}>{bookmark.label}</h2>
               {isUpgrading && <RefreshCw className="h-3 w-3 text-surface-400 animate-spin" />}
            </div>
            <span className={`text-[10px] uppercase font-bold px-1.5 py-0.5 rounded shrink-0 ${liveData ? 'bg-state-success-bg text-state-success' : 'text-surface-400 bg-surface-100'}`}>
               {liveData ? 'LIVE PARCEL' : bookmark.type}
            </span>
         </div>
         
         <p className="text-sm text-surface-500 line-clamp-2 min-h-[40px]">
            {bookmark.notes || 'No notes.'}
         </p>
         
         <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-medium border-t border-surface-100 pt-3 mt-auto">
            {bookmark.projectId ? (
               <Link to={`/app/projects/${bookmark.projectId}`} aria-labelledby={viewProjectAction.labelledBy} className="flex items-center gap-1.5 text-surface-500 hover:text-surface-900 transition-colors">
                  <FolderKanban className="h-3.5 w-3.5" aria-hidden="true" />
                  <span id={viewProjectAction.labelId}>View Project</span>
                  <ActionItemContext itemName={bookmark.label} />
               </Link>
            ) : (
               <span className="text-surface-400 italic">Unassigned</span>
            )}
            
            <div className="flex flex-wrap items-center gap-1.5">
               <Button 
                 variant={isComparing(bookmark.id) ? "secondary" : "ghost"} 
                 size="sm" 
                 className="h-6 text-[10px] px-2"
                 onClick={() => onCompareClick(bookmark)}
                 aria-labelledby={compareAction.labelledBy}
                 itemContext={bookmark.label}
               >
                 <Layers className="h-3 w-3 mr-1" aria-hidden="true" />
                 <span id={compareAction.labelId}>{isComparing(bookmark.id) ? 'Comparing' : 'Compare'}</span>
               </Button>
               {liveData ? (
                  <Button asChild size="sm" className="h-6 text-[10px] px-2 bg-state-success-solid hover:bg-state-success-solid/90 text-state-success-on-solid" aria-labelledby={openParcelAction.labelledBy} itemContext={bookmark.label}>
                     <Link to={`/app/parcel/${liveData.id}`}><span id={openParcelAction.labelId}>Open Parcel</span></Link>
                  </Button>
               ) : (
                  <Button asChild size="sm" className="h-6 text-[10px] px-2 bg-primary-600 hover:bg-primary-700 text-white" aria-labelledby={openMapAction.labelledBy} itemContext={bookmark.label}>
                     <Link to={openMapTo} state={cameraHandoffState}><span id={openMapAction.labelId}>Open Map</span></Link>
                  </Button>
               )}
               <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 text-surface-500 hover:text-surface-900 hover:bg-surface-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  onClick={() => onEdit(bookmark)}
                  aria-label={`Edit bookmark ${displayLabel}`}
                  title="Edit bookmark"
               >
                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
               </Button>
               <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  disabled={!shareUrl}
                  className="h-7 w-7 text-surface-500 hover:text-surface-900 hover:bg-surface-100 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  onClick={() => {
                     if (shareUrl) {
                        onCopyLink(bookmark, shareUrl);
                     }
                  }}
                  aria-label={`Copy link for bookmark ${displayLabel}`}
                  title={shareUrl ? 'Copy shareable link' : 'No shareable location available'}
               >
                  <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
               </Button>
               <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 text-surface-500 hover:text-state-error hover:bg-state-error/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  onClick={() => onDelete(bookmark)}
                  aria-label={`Delete bookmark ${displayLabel}`}
                  title="Delete bookmark"
               >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
               </Button>
            </div>
         </div>
      </div>
   );
};

export interface BookmarksPageProps {
   bookmarksHook?: typeof useBookmarks;
   useBookmarksHook?: typeof useBookmarks;
   projectsHook?: typeof useProjects;
   useProjectsHook?: typeof useProjects;
}

export const BookmarksPage = ({
   bookmarksHook,
   useBookmarksHook,
   projectsHook,
   useProjectsHook,
}: BookmarksPageProps = {}) => {
   useRouteMeta({ title: 'Bookmarks — CapeWise GIS' });
   const resolvedUseBookmarks = bookmarksHook ?? useBookmarksHook ?? useBookmarks;
   const resolvedUseProjects = projectsHook ?? useProjectsHook ?? useProjects;
   const { bookmarks, isLoading, error, fetchBookmarks, updateBookmark, deleteBookmark } = resolvedUseBookmarks();
   const { deferDelete, isPendingDelete } = useDestructiveAction();
   const { toast } = useToast();
   const [searchQuery, setSearchQuery] = useState('');
   const [editingBookmark, setEditingBookmark] = useState<Bookmark | null>(null);
   const { addToCompare, isComparing, removeFromCompare } = useCompareState();
   const lookupQueue = useMemo(() => createLookupQueue(MAX_CONCURRENT_BOOKMARK_LOOKUPS), []);

   const visibleBookmarks = bookmarks.filter((b) => !isPendingDelete(`bookmark:${b.id}`));
   const filteredBookmarks = visibleBookmarks.filter((b) => (b.label ?? '').toLowerCase().includes(searchQuery.toLowerCase()));

   const handleSaveBookmark = async (
      id: string,
      updates: { label: string; notes: string; projectId: string | null },
   ) => {
      try {
         await updateBookmark(id, updates);
         toast({
            title: 'Bookmark updated',
            description: `"${updates.label}" has been saved.`,
            variant: 'success',
         });
      } catch (err: unknown) {
         const message = err instanceof Error && err.message ? err.message : 'Failed to update bookmark.';
         toast({
            title: 'Failed to update bookmark',
            description: message,
            variant: 'destructive',
         });
         throw err;
      }
   };

   const handleCopyBookmarkLink = async (bookmark: Bookmark, shareUrl: string) => {
      const label = bookmark.label || 'Untitled Bookmark';
      try {
         if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
            throw new Error('Clipboard access is unavailable in this browser.');
         }
         await navigator.clipboard.writeText(shareUrl);
         toast({
            title: 'Bookmark link copied',
            description: `Copied shareable link for "${label}".`,
            variant: 'success',
         });
      } catch {
         toast({
            title: 'Could not copy bookmark link',
            description: shareUrl,
            variant: 'destructive',
         });
      }
   };

   const handleDeleteBookmark = (bookmark: { id: string; label?: string }) => {
      const label = bookmark.label || 'Untitled Bookmark';
      deferDelete({
         key: `bookmark:${bookmark.id}`,
         title: 'Bookmark deleted',
         description: `"${label}" has been removed.`,
         undoAltText: 'Undo bookmark deletion',
         errorTitle: 'Failed to delete bookmark',
         errorDescriptionFallback: 'Failed to delete bookmark.',
         onCommit: () => deleteBookmark(bookmark.id),
      });
   };

   const handleCompareClick = (bookmark: Bookmark) => {
      if (isComparing(bookmark.id)) {
         removeFromCompare(bookmark.id);
      } else {
         const result = addToCompare({
            id: bookmark.id,
            type: 'bookmark',
            title: bookmark.label,
            subtitle: bookmark.notes,
            projectId: bookmark.projectId
         });
         if (result === 'full') {
            toast({
               title: 'Comparison tray is full',
               description: `The tray already holds ${MAX_COMPARE_ITEMS} items. Remove one before adding another bookmark.`,
               variant: 'destructive',
            });
         }
      }
   };

   if (error) {
      return (
         <div className="p-8 max-w-4xl mx-auto flex justify-center">
            <ErrorState
               title="Failed to load bookmarks"
               description={error}
               onRetry={() => void fetchBookmarks()}
            />
         </div>
      );
   }

   const LoadingFallback = () => <Skeleton className="h-96 w-full" />;
   const EmptyFallback = () => (
      <div className="text-center py-12 flex flex-col items-center">
         <h2 className="text-lg font-semibold text-surface-900 mb-2">
            {searchQuery ? 'No bookmarks match your filter' : 'No bookmarks yet'}
         </h2>
         <p className="text-surface-600 text-balance max-w-sm mb-4">
            {searchQuery ? '' : 'Bookmark a map view or verified feature to find it faster later.'}
         </p>
         <Link to="/app/map" className="text-state-error font-medium text-sm hover:underline">
            Go to Map Workspace
         </Link>
      </div>
   );

   return (
      <div className="p-6 md:p-10 max-w-7xl mx-auto flex flex-col gap-8 h-full overflow-y-auto">
         <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
            <div>
               <h1 className="text-2xl font-semibold text-surface-900 tracking-tight">Bookmarks</h1>
               <p className="text-surface-600 text-sm mt-1">Quick links to saved map views and properties.</p>
            </div>
         </div>

         <div className="flex bg-surface-50 p-4 rounded-xl border border-surface-200 shadow-sm relative">
            <label htmlFor="bookmarks-filter-input" className="sr-only">Filter bookmarks</label>
            <Search className="absolute left-7 top-1/2 -translate-y-1/2 h-4 w-4 text-surface-400" />
            <input 
               id="bookmarks-filter-input"
               name="bookmarksFilter"
               type="text" 
               value={searchQuery}
               onChange={(e) => setSearchQuery(e.target.value)}
               placeholder="Filter bookmarks..."
               aria-label="Filter bookmarks"
               className="w-full pl-9 pr-4 py-2 bg-surface-50 border border-border-control rounded-md text-sm focus:outline-none focus:ring-1 focus:ring-surface-400"
            />
         </div>

         <div className="max-w-2xl text-[11px] text-state-success bg-state-success-bg p-3 rounded-lg border border-state-success-border flex items-start gap-2 shadow-sm">
            <ShieldCheck className="h-4 w-4 text-state-success shrink-0" />
            <span><strong>Authoritative Provenance:</strong> Property records are now linked directly to the City of Cape Town and Western Cape Spatial Data Warehouse. Bookmarks automatically synchronize with live source IDs for verified parcels.</span>
         </div>

         <CollectionStateView
            isLoading={isLoading}
            error={error}
            isEmpty={filteredBookmarks.length === 0}
            onRetry={() => {
               void fetchBookmarks();
            }}
            errorTitle="Failed to load bookmarks"
            loadingFallback={<LoadingFallback />}
            emptyFallback={<EmptyFallback />}
         >
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
               {filteredBookmarks.map((bookmark) => (
                  <LiveBookmarkItem 
                    key={bookmark.id} 
                    bookmark={bookmark} 
                    lookupQueue={lookupQueue}
                    onCompareClick={handleCompareClick} 
                    isComparing={isComparing}
                    onEdit={setEditingBookmark}
                    onCopyLink={(target, url) => {
                       void handleCopyBookmarkLink(target, url);
                    }}
                    onDelete={handleDeleteBookmark}
                  />
               ))}
            </div>
         </CollectionStateView>

         {editingBookmark && (
            <EditBookmarkDialog
               bookmark={editingBookmark}
               projectsHook={resolvedUseProjects}
               onClose={() => setEditingBookmark(null)}
               onSave={handleSaveBookmark}
            />
         )}
      </div>
   );
};
