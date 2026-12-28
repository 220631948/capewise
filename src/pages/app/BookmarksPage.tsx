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
 *   - Support adding/removing bookmarks to the compare tray
 *   - Navigate to parcel detail or map workspace from each bookmark
 *
 * ARCHITECTURE ROLE:
 *   /app workspace management page; UI layer over useBookmarks plus the
 *   CCT open data live-lookup connector.
 *
 * KEY ELEMENTS:
 *   - BookmarksPage component (named export)
 *   - LiveBookmarkItem internal card component (live-data upgrade logic)
 *   - handleCompareClick compare integration
 *
 * DEPENDENCIES:
 *   - @/hooks/useBookmarks
 *   - @/source_connectors/cctOpenDataClient (getLiveErfRecord)
 *   - @/contexts/CompareContext (useCompareState)
 *   - @/components/ui (CollectionStateView, Skeleton, Button)
 *
 * DATA FLOW:
 *   Input:
 *     Firestore bookmarks via useBookmarks; compare state
 *   Output:
 *     Bookmark cards UI; live parcel lookups; compare updates; navigation
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Typed LiveBookmarkItem props with Bookmark interface and passed full bookmark object to onDelete.
 *   - 2026-12-24: Migrated collection state rendering to CollectionStateView wired to fetchBookmarks.
 *
 * AI AGENT NOTES:
 *   - Bookmark id and featureRef shape must match useBookmarks document schema
 * ============================================================
 */
import React, { useState, useEffect } from 'react';
import { Bookmark as BookmarkIcon, Search, FolderKanban, ShieldCheck, Layers, RefreshCw, Trash2 } from 'lucide-react';
import { useBookmarks, type Bookmark } from '@/hooks/useBookmarks';
import { ActionItemContext, CollectionStateView, CollectionPaginationFooter, Button, ErrorState, Skeleton } from '@/components/ui';
import { Link } from 'react-router';
import { useCompareState } from '@/contexts/CompareContext';
import { useDestructiveAction } from '@/contexts/DestructiveActionContext';
import { getLiveErfRecord } from '@/source_connectors/cctOpenDataClient';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { useItemActionIds } from '@/hooks/useActionLabelIds';
import { buildCameraHandoff, extractValidLngLat } from '@/lib/mapNavigationState';

const buildBookmarkMapLinkState = (mapState: any): { targetCoordinates: [number, number]; targetZoom: number } | undefined => {
   if (!mapState || typeof mapState !== 'object') return undefined;
   const lng = Number(mapState.lng ?? mapState.longitude);
   const lat = Number(mapState.lat ?? mapState.latitude);
   if (!Number.isFinite(lng) || !Number.isFinite(lat) || (lng === 0 && lat === 0)) {
      return undefined;
   }
   return {
      targetCoordinates: [lng, lat],
      targetZoom: mapState.zoom ?? 16,
   };
};

interface LiveBookmarkItemProps {
   bookmark: Bookmark;
   onCompareClick: (bookmark: Bookmark) => void;
   isComparing: (id: string) => boolean;
   onDelete: (bookmark: Bookmark) => void;
}

const LiveBookmarkItem = ({ bookmark, onCompareClick, isComparing, onDelete }: LiveBookmarkItemProps) => {
   const [liveData, setLiveData] = useState<any>(null);
   const [isUpgrading, setIsUpgrading] = useState(false);
   const itemIds = useItemActionIds('bookmark');
   const viewProjectAction = itemIds.action('view-project');
   const compareAction = itemIds.action('compare');
   const openParcelAction = itemIds.action('open-parcel');
   const openMapAction = itemIds.action('open-map');

   useEffect(() => {
      // Auto-upgrade check logic
      if (bookmark.type === 'feature' && bookmark.featureRef?.id?.startsWith('cct-')) {
         setLiveData({ id: bookmark.featureRef.id, status: 'live' }); // Already live
      } else if (bookmark.type === 'map-state' && bookmark.mapState) {
         // Auto upgrade attempt
         setIsUpgrading(true);
         getLiveErfRecord(bookmark.mapState.lng, bookmark.mapState.lat)
            .then(res => {
               if (res) setLiveData(res);
            })
            .catch(() => {})
            .finally(() => setIsUpgrading(false));
      }
   }, [bookmark]);

   const cameraCenter = extractValidLngLat(bookmark.mapState);
   const cameraZoom =
      bookmark.mapState && typeof bookmark.mapState === 'object' && typeof bookmark.mapState.zoom === 'number'
         ? bookmark.mapState.zoom
         : undefined;
   const cameraHandoffState = cameraCenter
      ? buildCameraHandoff({ center: cameraCenter, zoom: cameraZoom })
      : undefined;

   return (
      <div className="group bg-surface-50 rounded-xl border border-surface-200 shadow-sm p-5 hover:shadow-md transition-shadow relative flex flex-col h-full gap-3">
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
         
         <div className="flex items-center justify-between text-xs font-medium border-t border-surface-100 pt-3 mt-auto">
            {bookmark.projectId ? (
               <Link to={`/app/projects/${bookmark.projectId}`} aria-labelledby={viewProjectAction.labelledBy} className="flex items-center gap-1.5 text-surface-500 hover:text-surface-900 transition-colors">
                  <FolderKanban className="h-3.5 w-3.5" aria-hidden="true" />
                  <span id={viewProjectAction.labelId}>View Project</span>
                  <ActionItemContext itemName={bookmark.label} />
               </Link>
            ) : (
               <span className="text-surface-400 italic">Unassigned</span>
            )}
            
            <div className="flex items-center gap-2">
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
                     <Link to={`/app/map`} state={buildBookmarkMapLinkState(bookmark.mapState)}><span id={openMapAction.labelId}>Open Map</span></Link>
                  </Button>
               )}
               <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 text-surface-500 hover:text-state-error hover:bg-state-error/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  onClick={() => onDelete(bookmark)}
                  aria-label={`Delete bookmark ${bookmark.label || 'Untitled Bookmark'}`}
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
}

export const BookmarksPage = ({
   bookmarksHook,
   useBookmarksHook,
}: BookmarksPageProps = {}) => {
   useRouteMeta({ title: 'Bookmarks — CapeWise GIS' });
   const resolvedUseBookmarks = bookmarksHook ?? useBookmarksHook ?? useBookmarks;
   const {
      bookmarks,
      isLoading,
      isLoadingMore,
      hasMore,
      error,
      fetchBookmarks,
      loadMore,
      deleteBookmark,
   } = resolvedUseBookmarks();
   const { deferDelete, isPendingDelete } = useDestructiveAction();
   const [searchQuery, setSearchQuery] = useState('');
   const { addToCompare, isComparing, removeFromCompare } = useCompareState();

   const visibleBookmarks = bookmarks.filter((b) => !isPendingDelete(`bookmark:${b.id}`));
   const filteredBookmarks = visibleBookmarks.filter((b) => (b.label ?? '').toLowerCase().includes(searchQuery.toLowerCase()));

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
         addToCompare({
            id: bookmark.id,
            type: 'bookmark',
            title: bookmark.label,
            subtitle: bookmark.notes,
            projectId: bookmark.projectId
         });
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
                    onCompareClick={handleCompareClick} 
                    isComparing={isComparing}
                    onDelete={handleDeleteBookmark}
                  />
               ))}
            </div>
         </CollectionStateView>
         <CollectionPaginationFooter
            loadedCount={visibleBookmarks.length}
            itemLabel="bookmarks"
            hasMore={hasMore}
            isLoadingMore={isLoadingMore}
            onLoadMore={loadMore}
            hasActiveFilter={searchQuery.trim().length > 0}
            filteredCount={filteredBookmarks.length}
         />
      </div>
   );
};
