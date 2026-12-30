/**
 * ============================================================
 * FILE: src/components/map/rail/RailProjectsPanel.tsx
 * PURPOSE:
 *   Inline Project Drawings & Annotations panel rendered inside the
 *   LeftDiscoveryRail `projectsContent` slot on /app/map.
 *   Lets spatial analysts browse, search, focus on the map, and delete
 *   project drawings and annotations without leaving the map viewport.
 *
 * RESPONSIBILITIES:
 *   - Filter active project drawings and annotations by title, body, or type
 *   - Trigger one-click map focus on drawing and annotation geometries
 *   - Provide accessible delete actions for drawings and annotations
 *   - Surface loading, error (with retry), and empty states clearly
 *
 * ARCHITECTURE ROLE:
 *   Presentational + local filter panel mounted inside LeftDiscoveryRail
 *   by MapPage.tsx; all data subscriptions and mutations remain scoped
 *   through useDrawings and useAnnotations.
 *
 * KEY ELEMENTS:
 *   - RailProjectsPanel (exported functional component)
 *   - RailProjectsPanelProps interface
 *
 * DEPENDENCIES:
 *   - react, lucide-react
 *   - @/hooks/useDrawings (Drawing type)
 *   - @/hooks/useAnnotations (Annotation type)
 *
 * DATA FLOW:
 *   Input:
 *     drawings, annotations, loading/error states, and focus/delete callbacks
 *   Output:
 *     Map camera focus triggers and drawing/annotation delete mutations
 *
 * CHANGE NOTES:
 *   - Enforces >=44px touch targets and focus-visible rings on all controls
 *   - Uses only canonical surface-*, primary-*, state-*, and focus-ring tokens
 *
 * AI AGENT NOTES:
 *   - Keep mutations delegated to MapPage hook callbacks to preserve tenant isolation
 * ============================================================
 */

import React, { useMemo, useRef, useState } from 'react';
import {
  Compass,
  Crosshair,
  FolderKanban,
  MessageSquare,
  Pencil,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import type { Drawing } from '@/hooks/useDrawings';
import type { Annotation } from '@/hooks/useAnnotations';
import { useListDeletionFocus } from '@/hooks/useListDeletionFocus';

export interface RailProjectsPanelProps {
  drawings: Drawing[];
  annotations: Annotation[];
  isLoadingDrawings?: boolean;
  isLoadingAnnotations?: boolean;
  drawingsError?: string | null;
  annotationsError?: string | null;
  onFocusDrawing: (drawing: Drawing) => void;
  onDeleteDrawing: (id: string) => Promise<void> | void;
  onFocusAnnotation: (annotation: Annotation) => void;
  onDeleteAnnotation: (id: string) => Promise<void> | void;
  onRetryDrawings?: () => void;
  onRetryAnnotations?: () => void;
  selectedDrawingId?: string | null;
  drawingAnnotations?: Annotation[];
  editingNote?: Annotation | null;
  onEditAnnotation?: (annotation: Annotation) => void;
  onOpenAnnotationEditor?: () => void;
}

export const RailProjectsPanel: React.FC<RailProjectsPanelProps> = ({
  drawings,
  annotations,
  isLoadingDrawings = false,
  isLoadingAnnotations = false,
  drawingsError = null,
  annotationsError = null,
  onFocusDrawing,
  onDeleteDrawing,
  onFocusAnnotation,
  onDeleteAnnotation,
  onRetryDrawings,
  onRetryAnnotations,
  selectedDrawingId = null,
  drawingAnnotations = [],
  editingNote = null,
  onEditAnnotation,
  onOpenAnnotationEditor,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredDrawings = useMemo(() => {
    if (!normalizedQuery) return drawings;
    return drawings.filter((d) => {
      const title = (d.title || '').toLowerCase();
      const geomType = (d.geometryType || '').toLowerCase();
      return title.includes(normalizedQuery) || geomType.includes(normalizedQuery);
    });
  }, [drawings, normalizedQuery]);

  const filteredAnnotations = useMemo(() => {
    if (!normalizedQuery) return annotations;
    return annotations.filter((a) => {
      const title = (a.title || '').toLowerCase();
      const body = (a.body || '').toLowerCase();
      const targetType = (a.targetType || '').toLowerCase();
      return (
        title.includes(normalizedQuery) ||
        body.includes(normalizedQuery) ||
        targetType.includes(normalizedQuery)
      );
    });
  }, [annotations, normalizedQuery]);

  const filteredDrawingIds = useMemo(
    () => filteredDrawings.map((d) => d.id),
    [filteredDrawings],
  );
  const filteredAnnotationIds = useMemo(
    () => filteredAnnotations.map((a) => a.id),
    [filteredAnnotations],
  );
  const {
    registerItemRef: registerDrawingRef,
    focusAfterDelete: focusAfterDrawingDelete,
  } = useListDeletionFocus<HTMLButtonElement>({
    itemKeys: filteredDrawingIds,
    fallbackRef: searchInputRef,
  });
  const {
    registerItemRef: registerAnnotationRef,
    focusAfterDelete: focusAfterAnnotationDelete,
  } = useListDeletionFocus<HTMLButtonElement>({
    itemKeys: filteredAnnotationIds,
    fallbackRef: searchInputRef,
  });

  const handleDelete = async (kind: 'drawing' | 'annotation', id: string) => {
    const key = `${kind}:${id}`;
    setBusyKey(key);
    try {
      if (kind === 'drawing') {
        await onDeleteDrawing(id);
        focusAfterDrawingDelete(id);
      } else {
        await onDeleteAnnotation(id);
        focusAfterAnnotationDelete(id);
      }
    } finally {
      setBusyKey(null);
    }
  };

  const isLoading = isLoadingDrawings || isLoadingAnnotations;
  const hasAnyItems = drawings.length > 0 || annotations.length > 0;
  const hasFilteredItems = filteredDrawings.length > 0 || filteredAnnotations.length > 0;

  return (
    <div className="p-3 bg-surface-50 space-y-4">
      {/* Search filter */}
      <div className="relative">
        <label htmlFor="rail-projects-search" className="sr-only">
          Filter project drawings and annotations
        </label>
        <Search
          className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-surface-500"
          aria-hidden="true"
        />
        <input
          ref={searchInputRef}
          id="rail-projects-search"
          name="railProjectsSearch"
          type="search"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Filter drawings & notes..."
          aria-label="Filter project drawings and annotations"
          className="w-full min-h-[44px] pl-9 pr-3 py-2 rounded-lg border border-border-control bg-surface-100 text-xs text-surface-900 placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring transition-colors"
        />
      </div>

      {/* Error banner */}
      {(drawingsError || annotationsError) && (
        <div
          role="alert"
          className="rounded-lg border border-state-error/30 bg-state-error/10 p-3 space-y-2 text-xs text-surface-900"
        >
          <p className="font-semibold text-state-error">
            {drawingsError || annotationsError}
          </p>
          {(onRetryDrawings || onRetryAnnotations) && (
            <button
              type="button"
              onClick={() => {
                if (drawingsError && onRetryDrawings) onRetryDrawings();
                if (annotationsError && onRetryAnnotations) onRetryAnnotations();
              }}
              className="inline-flex min-h-[44px] items-center gap-1.5 px-3 py-1.5 rounded-md border border-surface-200 bg-surface-50 text-xs font-medium text-surface-900 hover:bg-surface-100 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring transition-colors"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Retry
            </button>
          )}
        </div>
      )}

      {/* Loading skeleton */}
      {isLoading && !hasAnyItems && (
        <div role="status" aria-label="Loading project drawings and annotations" className="space-y-2">
          <div className="h-12 rounded-lg bg-surface-100 animate-pulse border border-surface-200" />
          <div className="h-12 rounded-lg bg-surface-100 animate-pulse border border-surface-200" />
          <div className="h-12 rounded-lg bg-surface-100 animate-pulse border border-surface-200" />
        </div>
      )}

      {/* Empty state */}
      {!isLoading && !hasFilteredItems && (
        <div className="rounded-xl border border-dashed border-surface-300 bg-surface-100/60 p-4 text-center space-y-1.5">
          <FolderKanban className="h-5 w-5 mx-auto text-surface-500" aria-hidden="true" />
          <p className="text-xs font-semibold text-surface-900">
            {normalizedQuery ? 'No matching drawings or notes' : 'No project drawings or notes yet'}
          </p>
          <p className="text-[11px] text-surface-600">
            {normalizedQuery
              ? 'Try a different keyword or clear your search filter.'
              : 'Use the Draw tools on the map toolbar to create parcels, buffers, and annotations for your projects.'}
          </p>
        </div>
      )}

      {/* Linked notes for the currently selected drawing */}
      {selectedDrawingId && (editingNote || drawingAnnotations.length > 0) && (
        <section
          aria-labelledby="rail-linked-notes-heading"
          className="rounded-xl border border-primary-500/30 bg-primary-500/5 p-3 space-y-2"
        >
          <div className="flex items-center justify-between gap-2">
            <h3
              id="rail-linked-notes-heading"
              className="text-[11px] font-semibold uppercase tracking-wider text-surface-700 flex items-center gap-1.5"
            >
              <MessageSquare className="h-3.5 w-3.5 text-primary-600 dark:text-primary-400" aria-hidden="true" />
              Linked notes ({drawingAnnotations.length})
            </h3>
            {editingNote && onOpenAnnotationEditor && (
              <button
                type="button"
                onClick={onOpenAnnotationEditor}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-surface-200 bg-surface-50 px-2.5 py-1 text-xs font-medium text-surface-800 hover:bg-surface-100 hover:text-primary-600 dark:hover:text-primary-400 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                <Compass className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Edit Annotation</span>
              </button>
            )}
          </div>
          {drawingAnnotations.length > 0 && (
            <ul className="space-y-1.5" role="list">
              {drawingAnnotations.map((anno) => (
                <li key={anno.id}>
                  <button
                    type="button"
                    onClick={() => {
                      if (onEditAnnotation) {
                        onEditAnnotation(anno);
                      } else {
                        onFocusAnnotation(anno);
                      }
                    }}
                    className="w-full text-left py-2 px-3 min-h-[44px] flex items-center rounded-lg text-xs text-surface-800 bg-surface-50 border border-surface-200 hover:bg-surface-100 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  >
                    <span className="truncate">{anno.title || 'Untitled note'}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* Drawings section */}
      {filteredDrawings.length > 0 && (
        <section aria-labelledby="rail-drawings-heading" className="space-y-2">
          <div className="flex items-center justify-between px-0.5">
            <h3
              id="rail-drawings-heading"
              className="text-[11px] font-semibold uppercase tracking-wider text-surface-600 flex items-center gap-1.5"
            >
              <Pencil className="h-3.5 w-3.5 text-primary-600 dark:text-primary-400" aria-hidden="true" />
              Drawings
            </h3>
            <span className="text-[11px] font-mono text-surface-600 bg-surface-100 border border-surface-200 rounded-full px-2 py-0.5">
              {filteredDrawings.length}
            </span>
          </div>

          <ul className="space-y-1.5" role="list">
            {filteredDrawings.map((drawing) => {
              const isBusy = busyKey === `drawing:${drawing.id}`;
              const label = drawing.title || 'Untitled drawing';

              return (
                <li
                  key={drawing.id}
                  className="rounded-lg border border-surface-200 bg-surface-50 hover:border-surface-300 transition-colors"
                >
                  <div className="flex items-center gap-0.5 p-1">
                    <button
                      type="button"
                      onClick={() => onFocusDrawing(drawing)}
                      disabled={isBusy}
                      className="flex-1 min-w-0 min-h-[44px] px-2 py-1.5 text-left rounded-md hover:bg-surface-100 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring transition-colors"
                      title={`Center map on ${label}`}
                    >
                      <div className="flex items-center gap-1.5">
                        <Crosshair className="h-3.5 w-3.5 text-primary-600 dark:text-primary-400 shrink-0" aria-hidden="true" />
                        <span className="text-xs font-medium text-surface-900 truncate">
                          {label}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 mt-0.5 pl-5">
                        <span className="text-[10px] font-mono uppercase text-surface-600 bg-surface-100 border border-surface-200 rounded px-1.5 py-0.5">
                          {drawing.geometryType}
                        </span>
                      </div>
                    </button>

                    <button
                      ref={registerDrawingRef(drawing.id)}
                      type="button"
                      onClick={() => void handleDelete('drawing', drawing.id)}
                      disabled={isBusy}
                      aria-label={`Delete drawing ${label}`}
                      title="Delete drawing"
                      className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md text-surface-600 hover:text-state-error hover:bg-state-error/10 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring transition-colors shrink-0"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* Annotations section */}
      {filteredAnnotations.length > 0 && (
        <section aria-labelledby="rail-annotations-heading" className="space-y-2">
          <div className="flex items-center justify-between px-0.5">
            <h3
              id="rail-annotations-heading"
              className="text-[11px] font-semibold uppercase tracking-wider text-surface-600 flex items-center gap-1.5"
            >
              <MessageSquare className="h-3.5 w-3.5 text-primary-600 dark:text-primary-400" aria-hidden="true" />
              Annotations
            </h3>
            <span className="text-[11px] font-mono text-surface-600 bg-surface-100 border border-surface-200 rounded-full px-2 py-0.5">
              {filteredAnnotations.length}
            </span>
          </div>

          <ul className="space-y-1.5" role="list">
            {filteredAnnotations.map((annotation) => {
              const isBusy = busyKey === `annotation:${annotation.id}`;
              const label = annotation.title || 'Untitled annotation';

              return (
                <li
                  key={annotation.id}
                  className="rounded-lg border border-surface-200 bg-surface-50 hover:border-surface-300 transition-colors"
                >
                  <div className="flex items-center gap-0.5 p-1">
                    <button
                      type="button"
                      onClick={() => onFocusAnnotation(annotation)}
                      disabled={isBusy}
                      className="flex-1 min-w-0 min-h-[44px] px-2 py-1.5 text-left rounded-md hover:bg-surface-100 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring transition-colors"
                      title={`Focus annotation ${label}`}
                    >
                      <div className="flex items-center gap-1.5">
                        <MessageSquare className="h-3.5 w-3.5 text-primary-600 dark:text-primary-400 shrink-0" aria-hidden="true" />
                        <span className="text-xs font-medium text-surface-900 truncate">
                          {label}
                        </span>
                      </div>
                      {annotation.body && (
                        <p className="text-[11px] text-surface-600 truncate mt-0.5 pl-5">
                          {annotation.body}
                        </p>
                      )}
                      <div className="flex items-center gap-1.5 mt-0.5 pl-5">
                        <span className="text-[10px] font-mono uppercase text-surface-600 bg-surface-100 border border-surface-200 rounded px-1.5 py-0.5">
                          {annotation.targetType}
                        </span>
                      </div>
                    </button>

                    <button
                      ref={registerAnnotationRef(annotation.id)}
                      type="button"
                      onClick={() => void handleDelete('annotation', annotation.id)}
                      disabled={isBusy}
                      aria-label={`Delete annotation ${label}`}
                      title="Delete annotation"
                      className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md text-surface-600 hover:text-state-error hover:bg-state-error/10 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring transition-colors shrink-0"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
};
