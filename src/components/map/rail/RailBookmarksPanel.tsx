/**
 * ============================================================
 * FILE: src/components/map/rail/RailBookmarksPanel.tsx
 * PURPOSE:
 *   Inline Bookmarks & Saved Maps panel rendered inside the
 *   LeftDiscoveryRail `bookmarksContent` slot on /app/map.
 *   Enables analysts to search, fly to, restore, rename, delete,
 *   and add bookmarks and saved maps without leaving the active map.
 *
 * RESPONSIBILITIES:
 *   - Filter bookmarks and saved maps by label, title, notes, or description
 *   - Trigger one-click camera fly-to for bookmarks and full state restore for saved maps
 *   - Support accessible inline rename and delete actions on both lists
 *   - Provide an Add New Bookmark trigger and explicit loading/empty/error states
 *
 * ARCHITECTURE ROLE:
 *   Presentational + local UI-state panel mounted inside LeftDiscoveryRail
 *   by MapPage.tsx; all data reads and mutations stay scoped via hooks in MapPage.
 *
 * KEY ELEMENTS:
 *   - RailBookmarksPanel (exported functional component)
 *   - RailBookmarksPanelProps interface
 *
 * DEPENDENCIES:
 *   - react, lucide-react
 *   - @/hooks/useBookmarks (Bookmark type)
 *   - @/hooks/useSavedMaps (SavedMap type)
 *   - @/components/ui/Button
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input:
 *     bookmarks, savedMaps, loading/error states, and CRUD/focus callbacks
 *   Output:
 *     Map fly-to/restore triggers, inline rename/delete invocations, add-bookmark trigger
 *
 * CHANGE NOTES:
 *   - Enforces >=44px touch targets and focus-visible rings on all interactive controls
 *   - Uses only canonical surface-*, primary-*, state-*, and focus-ring tokens
 *
 * AI AGENT NOTES:
 *   - Keep mutations delegated to MapPage hook callbacks to preserve tenant isolation
 * ============================================================
 */

import React, { useMemo, useState } from 'react';
import {
  Bookmark as BookmarkIcon,
  Check,
  Layers,
  Map as MapIcon,
  Navigation,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { Bookmark } from '@/hooks/useBookmarks';
import type { SavedMap } from '@/hooks/useSavedMaps';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/utils';

export interface RailBookmarksPanelProps {
  bookmarks: Bookmark[];
  savedMaps: SavedMap[];
  isLoadingBookmarks?: boolean;
  isLoadingSavedMaps?: boolean;
  bookmarksError?: string | null;
  savedMapsError?: string | null;
  onAddBookmark: () => void;
  onFocusBookmark: (bookmark: Bookmark) => void;
  onRenameBookmark: (id: string, nextLabel: string) => Promise<void>;
  onDeleteBookmark: (id: string) => Promise<void>;
  onRestoreSavedMap: (savedMap: SavedMap) => void;
  onRenameSavedMap: (id: string, nextTitle: string) => Promise<void>;
  onDeleteSavedMap: (id: string) => Promise<void>;
  onRetryBookmarks?: () => void;
  onRetrySavedMaps?: () => void;
}

type EditingTarget = {
  kind: 'bookmark' | 'saved-map';
  id: string;
  value: string;
};

export const RailBookmarksPanel: React.FC<RailBookmarksPanelProps> = ({
  bookmarks,
  savedMaps,
  isLoadingBookmarks = false,
  isLoadingSavedMaps = false,
  bookmarksError = null,
  savedMapsError = null,
  onAddBookmark,
  onFocusBookmark,
  onRenameBookmark,
  onDeleteBookmark,
  onRestoreSavedMap,
  onRenameSavedMap,
  onDeleteSavedMap,
  onRetryBookmarks,
  onRetrySavedMaps,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [editing, setEditing] = useState<EditingTarget | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredBookmarks = useMemo(() => {
    if (!normalizedQuery) return bookmarks;
    return bookmarks.filter((b) => {
      const label = (b.label || '').toLowerCase();
      const notes = (b.notes || '').toLowerCase();
      const type = (b.type || '').toLowerCase();
      return (
        label.includes(normalizedQuery) ||
        notes.includes(normalizedQuery) ||
        type.includes(normalizedQuery)
      );
    });
  }, [bookmarks, normalizedQuery]);

  const filteredSavedMaps = useMemo(() => {
    if (!normalizedQuery) return savedMaps;
    return savedMaps.filter((m) => {
      const title = (m.title || '').toLowerCase();
      const desc = (m.description || '').toLowerCase();
      return title.includes(normalizedQuery) || desc.includes(normalizedQuery);
    });
  }, [savedMaps, normalizedQuery]);

  const handleSaveRename = async () => {
    if (!editing) return;
    const trimmed = editing.value.trim();
    if (!trimmed) {
      setEditing(null);
      return;
    }

    const key = `${editing.kind}:${editing.id}`;
    setBusyKey(key);
    try {
      if (editing.kind === 'bookmark') {
        await onRenameBookmark(editing.id, trimmed);
      } else {
        await onRenameSavedMap(editing.id, trimmed);
      }
      setEditing(null);
    } finally {
      setBusyKey(null);
    }
  };

  const handleDelete = async (kind: 'bookmark' | 'saved-map', id: string) => {
    const key = `${kind}:${id}`;
    setBusyKey(key);
    try {
      if (kind === 'bookmark') {
        await onDeleteBookmark(id);
      } else {
        await onDeleteSavedMap(id);
      }
      if (editing && editing.kind === kind && editing.id === id) {
        setEditing(null);
      }
    } finally {
      setBusyKey(null);
    }
  };

  const isLoading = isLoadingBookmarks || isLoadingSavedMaps;
  const hasAnyItems = bookmarks.length > 0 || savedMaps.length > 0;
  const hasFilteredItems = filteredBookmarks.length > 0 || filteredSavedMaps.length > 0;

  return (
    <div className="p-3 bg-surface-50 dark:bg-surface-900 space-y-4">
      {/* Header action + Search */}
      <div className="space-y-2.5">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onAddBookmark}
          className="w-full min-h-[44px] text-xs font-semibold cursor-pointer border-surface-200 dark:border-surface-700 bg-surface-50 dark:bg-surface-800 text-surface-900 dark:text-surface-50 hover:bg-surface-100 dark:hover:bg-surface-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          <Plus className="w-4 h-4 mr-1.5 text-primary-600 dark:text-primary-400" aria-hidden="true" />
          Add New Bookmark
        </Button>

        <div className="relative">
          <label htmlFor="rail-bookmarks-search" className="sr-only">
            Filter bookmarks and saved maps
          </label>
          <Search
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-surface-500 dark:text-surface-400"
            aria-hidden="true"
          />
          <input
            id="rail-bookmarks-search"
            name="railBookmarksSearch"
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter bookmarks & maps..."
            aria-label="Filter bookmarks and saved maps"
            className="w-full min-h-[44px] pl-9 pr-3 py-2 rounded-lg border border-surface-200 dark:border-surface-700 bg-surface-100 dark:bg-surface-800 text-xs text-surface-900 dark:text-surface-50 placeholder:text-surface-500 dark:placeholder:text-surface-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring transition-colors"
          />
        </div>
      </div>

      {/* Error banners */}
      {(bookmarksError || savedMapsError) && (
        <div
          role="alert"
          className="rounded-lg border border-state-error/30 bg-state-error/10 p-3 space-y-2 text-xs text-surface-900 dark:text-surface-50"
        >
          <p className="font-semibold text-state-error">
            {bookmarksError || savedMapsError}
          </p>
          {(onRetryBookmarks || onRetrySavedMaps) && (
            <button
              type="button"
              onClick={() => {
                if (bookmarksError && onRetryBookmarks) onRetryBookmarks();
                if (savedMapsError && onRetrySavedMaps) onRetrySavedMaps();
              }}
              className="inline-flex min-h-[44px] items-center gap-1.5 px-3 py-1.5 rounded-md border border-surface-200 dark:border-surface-700 bg-surface-50 dark:bg-surface-800 text-xs font-medium text-surface-900 dark:text-surface-50 hover:bg-surface-100 dark:hover:bg-surface-700 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring transition-colors"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Retry
            </button>
          )}
        </div>
      )}

      {/* Loading indicator */}
      {isLoading && !hasAnyItems && (
        <div role="status" aria-label="Loading saved bookmarks and maps" className="space-y-2">
          <div className="h-12 rounded-lg bg-surface-100 dark:bg-surface-800 animate-pulse border border-surface-200 dark:border-surface-700" />
          <div className="h-12 rounded-lg bg-surface-100 dark:bg-surface-800 animate-pulse border border-surface-200 dark:border-surface-700" />
          <div className="h-12 rounded-lg bg-surface-100 dark:bg-surface-800 animate-pulse border border-surface-200 dark:border-surface-700" />
        </div>
      )}

      {/* Empty state */}
      {!isLoading && !hasFilteredItems && (
        <div className="rounded-xl border border-dashed border-surface-300 dark:border-surface-700 bg-surface-100/60 dark:bg-surface-800/60 p-4 text-center space-y-1.5">
          <BookmarkIcon className="h-5 w-5 mx-auto text-surface-500 dark:text-surface-400" aria-hidden="true" />
          <p className="text-xs font-semibold text-surface-900 dark:text-surface-50">
            {normalizedQuery ? 'No matching bookmarks or saved maps' : 'No saved bookmarks or maps yet'}
          </p>
          <p className="text-[11px] text-surface-600 dark:text-surface-400">
            {normalizedQuery
              ? 'Try a different label or clear your search filter.'
              : 'Save current parcel views, extents, and layer configurations to revisit them here.'}
          </p>
        </div>
      )}

      {/* Bookmarks section */}
      {filteredBookmarks.length > 0 && (
        <section aria-labelledby="rail-bookmarks-heading" className="space-y-2">
          <div className="flex items-center justify-between px-0.5">
            <h3
              id="rail-bookmarks-heading"
              className="text-[11px] font-semibold uppercase tracking-wider text-surface-600 dark:text-surface-300 flex items-center gap-1.5"
            >
              <BookmarkIcon className="h-3.5 w-3.5 text-primary-600 dark:text-primary-400" aria-hidden="true" />
              Bookmarks
            </h3>
            <span className="text-[11px] font-mono text-surface-600 dark:text-surface-300 bg-surface-100 dark:bg-surface-800 border border-surface-200 dark:border-surface-700 rounded-full px-2 py-0.5">
              {filteredBookmarks.length}
            </span>
          </div>

          <ul className="space-y-1.5" role="list">
            {filteredBookmarks.map((bookmark) => {
              const isEditingThis = editing?.kind === 'bookmark' && editing.id === bookmark.id;
              const isBusy = busyKey === `bookmark:${bookmark.id}`;

              return (
                <li
                  key={bookmark.id}
                  className="rounded-lg border border-surface-200 dark:border-surface-700 bg-surface-50 dark:bg-surface-800/60 hover:border-surface-300 dark:hover:border-surface-600 transition-colors"
                >
                  {isEditingThis ? (
                    <div className="p-2 flex items-center gap-1">
                      <label htmlFor={`rename-bookmark-${bookmark.id}`} className="sr-only">
                        Rename bookmark
                      </label>
                      <input
                        id={`rename-bookmark-${bookmark.id}`}
                        type="text"
                        value={editing.value}
                        onChange={(e) => setEditing({ ...editing, value: e.target.value })}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void handleSaveRename();
                          } else if (e.key === 'Escape') {
                            setEditing(null);
                          }
                        }}
                        autoFocus
                        disabled={isBusy}
                        className="flex-1 min-w-0 min-h-[44px] px-2.5 py-1.5 rounded-md border border-primary-500 bg-surface-50 dark:bg-surface-900 text-xs text-surface-900 dark:text-surface-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                      />
                      <button
                        type="button"
                        onClick={() => void handleSaveRename()}
                        disabled={isBusy}
                        aria-label={`Save name for ${bookmark.label}`}
                        title="Save"
                        className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md text-primary-600 dark:text-primary-400 hover:bg-primary-500/10 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring transition-colors shrink-0"
                      >
                        <Check className="h-4 w-4" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditing(null)}
                        disabled={isBusy}
                        aria-label="Cancel rename"
                        title="Cancel"
                        className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md text-surface-600 dark:text-surface-300 hover:bg-surface-100 dark:hover:bg-surface-700 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring transition-colors shrink-0"
                      >
                        <X className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-0.5 p-1">
                      <button
                        type="button"
                        onClick={() => onFocusBookmark(bookmark)}
                        disabled={isBusy}
                        className="flex-1 min-w-0 min-h-[44px] px-2 py-1.5 text-left rounded-md hover:bg-surface-100 dark:hover:bg-surface-700/70 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring transition-colors"
                        title={`Fly to ${bookmark.label}`}
                      >
                        <div className="flex items-center gap-1.5">
                          <Navigation className="h-3.5 w-3.5 text-primary-600 dark:text-primary-400 shrink-0" aria-hidden="true" />
                          <span className="text-xs font-medium text-surface-900 dark:text-surface-50 truncate">
                            {bookmark.label}
                          </span>
                        </div>
                        {bookmark.notes && (
                          <p className="text-[11px] text-surface-600 dark:text-surface-400 truncate mt-0.5 pl-5">
                            {bookmark.notes}
                          </p>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          setEditing({ kind: 'bookmark', id: bookmark.id, value: bookmark.label })
                        }
                        disabled={isBusy}
                        aria-label={`Rename bookmark ${bookmark.label}`}
                        title="Rename bookmark"
                        className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md text-surface-600 dark:text-surface-300 hover:text-surface-900 dark:hover:text-surface-50 hover:bg-surface-100 dark:hover:bg-surface-700 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring transition-colors shrink-0"
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleDelete('bookmark', bookmark.id)}
                        disabled={isBusy}
                        aria-label={`Delete bookmark ${bookmark.label}`}
                        title="Delete bookmark"
                        className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md text-surface-600 dark:text-surface-300 hover:text-state-error hover:bg-state-error/10 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring transition-colors shrink-0"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* Saved Maps section */}
      {filteredSavedMaps.length > 0 && (
        <section aria-labelledby="rail-saved-maps-heading" className="space-y-2">
          <div className="flex items-center justify-between px-0.5">
            <h3
              id="rail-saved-maps-heading"
              className="text-[11px] font-semibold uppercase tracking-wider text-surface-600 dark:text-surface-300 flex items-center gap-1.5"
            >
              <MapIcon className="h-3.5 w-3.5 text-primary-600 dark:text-primary-400" aria-hidden="true" />
              Saved Maps
            </h3>
            <span className="text-[11px] font-mono text-surface-600 dark:text-surface-300 bg-surface-100 dark:bg-surface-800 border border-surface-200 dark:border-surface-700 rounded-full px-2 py-0.5">
              {filteredSavedMaps.length}
            </span>
          </div>

          <ul className="space-y-1.5" role="list">
            {filteredSavedMaps.map((savedMap) => {
              const isEditingThis = editing?.kind === 'saved-map' && editing.id === savedMap.id;
              const isBusy = busyKey === `saved-map:${savedMap.id}`;
              const layerCount = Array.isArray(savedMap.visibleLayers) ? savedMap.visibleLayers.length : 0;
              const zoomLabel =
                typeof savedMap.viewport?.zoom === 'number'
                  ? `Z${Math.round(savedMap.viewport.zoom)}`
                  : null;

              return (
                <li
                  key={savedMap.id}
                  className="rounded-lg border border-surface-200 dark:border-surface-700 bg-surface-50 dark:bg-surface-800/60 hover:border-surface-300 dark:hover:border-surface-600 transition-colors"
                >
                  {isEditingThis ? (
                    <div className="p-2 flex items-center gap-1">
                      <label htmlFor={`rename-saved-map-${savedMap.id}`} className="sr-only">
                        Rename saved map
                      </label>
                      <input
                        id={`rename-saved-map-${savedMap.id}`}
                        type="text"
                        value={editing.value}
                        onChange={(e) => setEditing({ ...editing, value: e.target.value })}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void handleSaveRename();
                          } else if (e.key === 'Escape') {
                            setEditing(null);
                          }
                        }}
                        autoFocus
                        disabled={isBusy}
                        className="flex-1 min-w-0 min-h-[44px] px-2.5 py-1.5 rounded-md border border-primary-500 bg-surface-50 dark:bg-surface-900 text-xs text-surface-900 dark:text-surface-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                      />
                      <button
                        type="button"
                        onClick={() => void handleSaveRename()}
                        disabled={isBusy}
                        aria-label={`Save title for ${savedMap.title}`}
                        title="Save"
                        className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md text-primary-600 dark:text-primary-400 hover:bg-primary-500/10 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring transition-colors shrink-0"
                      >
                        <Check className="h-4 w-4" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditing(null)}
                        disabled={isBusy}
                        aria-label="Cancel rename"
                        title="Cancel"
                        className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md text-surface-600 dark:text-surface-300 hover:bg-surface-100 dark:hover:bg-surface-700 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring transition-colors shrink-0"
                      >
                        <X className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-0.5 p-1">
                      <button
                        type="button"
                        onClick={() => onRestoreSavedMap(savedMap)}
                        disabled={isBusy}
                        className={cn(
                          'flex-1 min-w-0 min-h-[44px] px-2 py-1.5 text-left rounded-md hover:bg-surface-100 dark:hover:bg-surface-700/70 cursor-pointer',
                          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring transition-colors',
                        )}
                        title={`Restore saved map ${savedMap.title}`}
                      >
                        <div className="flex items-center gap-1.5">
                          <Layers className="h-3.5 w-3.5 text-primary-600 dark:text-primary-400 shrink-0" aria-hidden="true" />
                          <span className="text-xs font-medium text-surface-900 dark:text-surface-50 truncate">
                            {savedMap.title}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 mt-0.5 pl-5 text-[10px] font-mono text-surface-600 dark:text-surface-400">
                          {zoomLabel && <span>{zoomLabel}</span>}
                          <span>{layerCount} {layerCount === 1 ? 'layer' : 'layers'}</span>
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          setEditing({ kind: 'saved-map', id: savedMap.id, value: savedMap.title })
                        }
                        disabled={isBusy}
                        aria-label={`Rename saved map ${savedMap.title}`}
                        title="Rename saved map"
                        className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md text-surface-600 dark:text-surface-300 hover:text-surface-900 dark:hover:text-surface-50 hover:bg-surface-100 dark:hover:bg-surface-700 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring transition-colors shrink-0"
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleDelete('saved-map', savedMap.id)}
                        disabled={isBusy}
                        aria-label={`Delete saved map ${savedMap.title}`}
                        title="Delete saved map"
                        className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md text-surface-600 dark:text-surface-300 hover:text-state-error hover:bg-state-error/10 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring transition-colors shrink-0"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
};
