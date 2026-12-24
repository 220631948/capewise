/**
 * ============================================================
 * FILE: src/pages/app/DrawingsPage.tsx
 * PURPOSE:
 *   List and manage the user's custom spatial drawings. Provides search,
 *   in-place editing via EditDrawingDialog, drag-and-drop reordering through
 *   dnd-kit, deletion, and navigation to view a drawing on the map.
 *
 * RESPONSIBILITIES:
 *   - Render sortable drawing cards with project attribution
 *   - Optimistic reorder via local state and reorderDrawings
 *   - Edit drawing metadata (title, style, project, image)
 *   - Navigate to /app/map with a focused drawing
 *
 * ARCHITECTURE ROLE:
 *   /app workspace management page; UI layer over the useDrawings hook.
 *
 * KEY ELEMENTS:
 *   - DrawingsPage component (named export)
 *   - SortableDrawingCard / EditDrawingDialog components
 *   - dnd-kit DndContext sortable grid configuration
 *
 * DEPENDENCIES:
 *   - @/hooks/useDrawings, @/hooks/useProjects
 *   - @dnd-kit/core, @dnd-kit/sortable
 *   - @/components/drawings/EditDrawingDialog, SortableDrawingCard
 *   - @/components/ui (EmptyState, Skeleton, Button)
 *
 * DATA FLOW:
 *   Input:
 *     Firestore drawings via useDrawings; drag interactions
 *   Output:
 *     Drawing update/delete/reorder Firestore writes; map navigation
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Guarded drawing deletion with destructive ConfirmDialog and
 *     5-second deferred soft-delete backed by an Undo ToastAction; flushes
 *     uncancelled pending deletes on unmount.
 *   - Local drawings state mirrors the hook for optimistic reorder feedback
 *
 * AI AGENT NOTES:
 *   - Keep DrawingStyle and geometryType aligned with useDrawings schema
 * ============================================================
 */
import React, { useState, useEffect, useRef } from 'react';
import { useDrawings, Drawing, DrawingStyle } from '@/hooks/useDrawings';
import { useProjects } from '@/hooks/useProjects';
import { EditDrawingDialog } from '@/components/drawings/EditDrawingDialog';
import { SortableDrawingCard } from '@/components/drawings/SortableDrawingCard';
import { EmptyState, Skeleton, Button, CollectionStateView, ConfirmDialog } from '@/components/ui';
import { ToastAction } from '@/components/ui/Toast';
import { useToast } from '@/components/ui/useToast';
import { Pencil, Search, Map as MapIcon } from 'lucide-react';
import { useNavigate } from 'react-router';
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  rectSortingStrategy,
} from '@dnd-kit/sortable';
import { useRouteMeta } from '@/hooks/useRouteMeta';

const UNDO_DELETE_DELAY_MS = 5000;

interface PendingDrawingDeleteEntry {
  timer: ReturnType<typeof setTimeout>;
  item: { id: string; title: string };
  dismissToast: () => void;
}

export interface DrawingsPageProps {
  drawingsHook?: typeof useDrawings;
  projectsHook?: typeof useProjects;
  deleteDelayMs?: number;
}

export const DrawingsPage = ({
  drawingsHook = useDrawings,
  projectsHook = useProjects,
  deleteDelayMs = UNDO_DELETE_DELAY_MS,
}: DrawingsPageProps = {}) => {
  useRouteMeta({ title: 'My Drawings — CapeWise GIS' });
  const navigate = useNavigate();
  const { drawings, isLoading, error, fetchDrawings, updateDrawing, deleteDrawing, reorderDrawings } = drawingsHook();
  const { projects } = projectsHook();
  const { toast } = useToast();
  const [searchQuery, setSearchQuery] = useState('');
  
  const [editingDrawing, setEditingDrawing] = useState<Drawing | null>(null);
  const [pendingDelete, setPendingDelete] = useState<{ id: string; title: string } | null>(null);
  const [pendingDeleteIds, setPendingDeleteIds] = useState<Set<string>>(() => new Set());
  const pendingTimersRef = useRef<Map<string, PendingDrawingDeleteEntry>>(new Map());
  const deleteDrawingRef = useRef(deleteDrawing);
  const isMountedRef = useRef(true);
  
  // Local state for optimistic UI updates during drag
  const [localDrawings, setLocalDrawings] = useState<Drawing[]>([]);

  deleteDrawingRef.current = deleteDrawing;

  useEffect(() => {
    setLocalDrawings(drawings);
  }, [drawings]);

  const commitDelete = async (drawing: { id: string; title: string }) => {
    try {
      await deleteDrawingRef.current(drawing.id);
      if (isMountedRef.current) {
        setLocalDrawings((prev) => prev.filter((d) => d.id !== drawing.id));
        setPendingDeleteIds((prev) => {
          if (!prev.has(drawing.id)) return prev;
          const next = new Set(prev);
          next.delete(drawing.id);
          return next;
        });
      }
    } catch (err: unknown) {
      if (isMountedRef.current) {
        setPendingDeleteIds((prev) => {
          if (!prev.has(drawing.id)) return prev;
          const next = new Set(prev);
          next.delete(drawing.id);
          return next;
        });
      }
      const msg = err instanceof Error ? err.message : 'Failed to delete drawing.';
      toast({ title: 'Failed to delete drawing', description: msg, variant: 'destructive' });
    }
  };

  useEffect(() => {
    isMountedRef.current = true;
    const timers = pendingTimersRef.current;
    return () => {
      isMountedRef.current = false;
      timers.forEach((entry, id) => {
        clearTimeout(entry.timer);
        timers.delete(id);
        entry.dismissToast();
        void deleteDrawingRef.current(id).catch((err: unknown) => {
          const msg = err instanceof Error ? err.message : 'Failed to delete drawing.';
          toast({ title: 'Failed to delete drawing', description: msg, variant: 'destructive' });
        });
      });
    };
  }, [toast]);

  const visibleDrawings = localDrawings.filter((d) => !pendingDeleteIds.has(d.id));

  const filteredDrawings = visibleDrawings.filter(d => 
    d.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
    d.geometryType.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const handleRequestDelete = (id: string) => {
    const target = localDrawings.find((d) => d.id === id);
    if (!target) return;
    setPendingDelete({ id: target.id, title: target.title || 'Untitled Drawing' });
  };

  const handleUndoDelete = (id: string) => {
    const entry = pendingTimersRef.current.get(id);
    if (!entry) return;
    clearTimeout(entry.timer);
    pendingTimersRef.current.delete(id);
    setPendingDeleteIds((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    entry.dismissToast();
  };

  const handleConfirmDelete = (drawing: { id: string; title: string }) => {
    const existing = pendingTimersRef.current.get(drawing.id);
    if (existing) {
      clearTimeout(existing.timer);
      existing.dismissToast();
      pendingTimersRef.current.delete(drawing.id);
    }

    setPendingDeleteIds((prev) => {
      const next = new Set(prev);
      next.add(drawing.id);
      return next;
    });

    const toastHandle = toast({
      title: 'Drawing deleted',
      description: `"${drawing.title}" has been removed.`,
      duration: deleteDelayMs,
      action: (
        <ToastAction altText="Undo drawing deletion" onClick={() => handleUndoDelete(drawing.id)}>
          Undo
        </ToastAction>
      ),
    });

    const timer = setTimeout(() => {
      pendingTimersRef.current.delete(drawing.id);
      void commitDelete(drawing);
    }, deleteDelayMs);

    pendingTimersRef.current.set(drawing.id, {
      timer,
      item: drawing,
      dismissToast: toastHandle.dismiss,
    });
  };

  const getProjectName = (projectId?: string) => {
    if (!projectId) return undefined;
    return projects.find(p => p.id === projectId)?.title;
  };

  const handleViewOnMap = (drawing: Drawing) => {
    navigate('/app/map', { state: { focusDrawing: drawing } });
  };

  const handleEditDrawingSave = async (id: string, title: string, style: DrawingStyle, projectId: string | null, imageUrl: string | null) => {
    await updateDrawing(id, { title, style, projectId, imageUrl });
    setEditingDrawing(null);
  };

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    
    if (over && active.id !== over.id) {
      setLocalDrawings((items) => {
        const oldIndex = items.findIndex(i => i.id === active.id);
        const newIndex = items.findIndex(i => i.id === over.id);
        
        const newItems = arrayMove(items, oldIndex, newIndex);
        reorderDrawings(newItems.map((item: any) => item.id));
        return newItems;
      });
    }
  };

  const handleMoveDrawing = (drawingId: string, direction: -1 | 1) => {
    const filteredIds = filteredDrawings.map((d) => d.id);
    const filteredIdx = filteredIds.indexOf(drawingId);
    const targetFilteredIdx = filteredIdx + direction;
    if (filteredIdx === -1 || targetFilteredIdx < 0 || targetFilteredIdx >= filteredIds.length) return;
    const targetId = filteredIds[targetFilteredIdx];

    setLocalDrawings((items) => {
      const oldIndex = items.findIndex((i) => i.id === drawingId);
      const newIndex = items.findIndex((i) => i.id === targetId);
      if (oldIndex === -1 || newIndex === -1) return items;
      const newItems = arrayMove(items, oldIndex, newIndex);
      reorderDrawings(newItems.map((item) => item.id));
      return newItems;
    });
  };

  const loadingFallback = (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6" role="status" aria-label="Loading drawings">
      {[1, 2, 3, 4].map(i => <Skeleton key={i} className="h-64 w-full" />)}
    </div>
  );

  return (
    <div className="p-6 md:p-8 max-w-7xl mx-auto w-full flex flex-col min-h-full">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-8">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-surface-900 mb-1 flex items-center gap-2">
            <Pencil className="h-6 w-6 text-surface-400" />
            My Drawings
          </h1>
          <p className="text-surface-600">Manage your custom spatial shapes, boundaries, and annotations.</p>
        </div>
        <Button onClick={() => navigate('/app/map')} className="bg-surface-900 border-surface-900 text-white hover:bg-surface-800 h-10 px-6 font-semibold">
           <MapIcon className="h-4 w-4 mr-2" /> Open Map Workspace
        </Button>
      </div>

      <div className="bg-surface-50 p-4 rounded-xl border border-surface-200 shadow-sm relative mb-8">
        <label htmlFor="drawings-search-input" className="sr-only">Search drawings by title or type</label>
        <Search className="absolute left-7 top-1/2 -translate-y-1/2 h-4 w-4 text-surface-400" />
        <input 
           id="drawings-search-input"
           name="drawingsSearch"
           type="text" 
           value={searchQuery}
           onChange={(e) => setSearchQuery(e.target.value)}
           placeholder="Search drawings by title or type..."
           aria-label="Search drawings by title or type"
           className="w-full pl-10 pr-4 py-2.5 bg-surface-50 border border-surface-200 rounded-lg text-sm focus:outline-none focus:ring-1 focus:ring-surface-400 transition-all"
        />
      </div>

      <CollectionStateView
        isLoading={isLoading}
        error={error}
        isEmpty={visibleDrawings.length === 0}
        onRetry={fetchDrawings}
        errorTitle="Failed to load drawings"
        loadingFallback={loadingFallback}
        emptyFallback={
          <EmptyState
            icon={Pencil}
            title="No drawings yet"
            description="Create a point, line, or polygon in the map workspace to save your first drawing."
            action={{
              label: "Go to Map",
              onClick: () => navigate('/app/map')
            }}
          />
        }
      >
        {filteredDrawings.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-center">
             <div className="h-16 w-16 bg-surface-50 rounded-full flex items-center justify-center mb-4 border border-surface-100">
                <Search className="h-8 w-8 text-surface-300" />
             </div>
             <h2 className="text-lg font-semibold text-surface-900">No matching drawings</h2>
             <p className="text-surface-600 max-w-xs mt-1">Try refining your search terms or filters.</p>
          </div>
        ) : (
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
            <SortableContext items={filteredDrawings.map((d) => d.id)} strategy={rectSortingStrategy}>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
                {filteredDrawings.map((drawing, idx) => (
                  <SortableDrawingCard 
                    key={drawing.id} 
                    drawing={drawing} 
                    onView={handleViewOnMap}
                    onEdit={setEditingDrawing}
                    onDelete={handleRequestDelete}
                    projectName={getProjectName(drawing.projectId)}
                    position={idx + 1}
                    total={filteredDrawings.length}
                    canMovePrev={idx > 0}
                    canMoveNext={idx < filteredDrawings.length - 1}
                    onMovePrev={() => handleMoveDrawing(drawing.id, -1)}
                    onMoveNext={() => handleMoveDrawing(drawing.id, 1)}
                  />
                ))}
              </div>
            </SortableContext>
          </DndContext>
        )}
      </CollectionStateView>

      <EditDrawingDialog 
         drawing={editingDrawing}
         isOpen={!!editingDrawing}
         onClose={() => setEditingDrawing(null)}
         onSave={handleEditDrawingSave}
      />

      <ConfirmDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null);
        }}
        title="Delete Drawing"
        description={
          pendingDelete
            ? `Are you sure you want to delete "${pendingDelete.title}"? You will have 5 seconds to undo.`
            : 'Are you sure you want to delete this drawing? This action cannot be undone.'
        }
        confirmText="Delete"
        cancelText="Cancel"
        variant="destructive"
        onConfirm={() => {
          if (pendingDelete) {
            handleConfirmDelete(pendingDelete);
          }
        }}
      />
    </div>
  );
};
