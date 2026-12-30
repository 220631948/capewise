/**
 * ============================================================
 * FILE: src/pages/app/AnnotationsPage.tsx
 * PURPOSE:
 *   List and manage the current user's annotations across drawings, saved
 *   maps, and the map workspace. Provides search, type filtering, editing,
 *   deletion, and navigation to the map to view an annotation in context.
 *
 * RESPONSIBILITIES:
 *   - Render annotation cards with project attribution
 *   - Filter annotations by search query and target type (drawing/map/saved-map)
 *   - Edit annotations via AnnotationEditor and delete via useAnnotations
 *   - Deep-link into /app/map with the focused annotation in router state
 *
 * ARCHITECTURE ROLE:
 *   One of the /app workspace management pages; thin UI layer over the
 *   useAnnotations and useProjects hooks.
 *
 * KEY ELEMENTS:
 *   - AnnotationsPage component (named export)
 *   - filteredAnnotations derivation
 *   - AnnotationEditor / AnnotationCard UI components
 *
 * DEPENDENCIES:
 *   - @/hooks/useAnnotations, @/hooks/useProjects
 *   - @/components/annotations/AnnotationCard, AnnotationEditor
 *   - @/components/ui (EmptyState, Skeleton, Button)
 *   - react-router useNavigate
 *
 * DATA FLOW:
 *   Input:
 *     Firestore annotation documents via useAnnotations; project list via useProjects
 *   Output:
 *     Filtered annotation list UI; update/delete Firestore writes; map navigation
 *
 * CHANGE NOTES:
 *   - Editing uses a local editingAnnotation state (any-typed update payload)
 *   - 2026-09-04 UI/UX: editor modal scrim uses surface token (dark-flip safe).
 *
 * AI AGENT NOTES:
 *   - Keep annotation targetType values aligned with what the map layer emits
 * ============================================================
 */
import React, { useState, useRef, useMemo } from 'react';
import { useAnnotations, Annotation } from '@/hooks/useAnnotations';
import { useProjects } from '@/hooks/useProjects';
import { AnnotationCard } from '@/components/annotations/AnnotationCard';
import { AnnotationEditor } from '@/components/annotations/AnnotationEditor';
import { EmptyState, Skeleton, Button, CollectionStateView, Dialog, DialogContent, DialogTitle, DialogDescription, ToggleButton, ToggleGroup } from '@/components/ui';
import { useDestructiveAction } from '@/contexts/DestructiveActionContext';
import { useAsyncAction } from '@/hooks/useAsyncAction';
import { MessageSquare, Search, Map as MapIcon } from 'lucide-react';
import { useNavigate } from 'react-router';
import { cn } from '@/lib/utils';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { useListDeletionFocus } from '@/hooks/useListDeletionFocus';

export const AnnotationsPage = () => {
  useRouteMeta({ title: 'My Annotations — CapeWise GIS' });
  const navigate = useNavigate();
  const { annotations, isLoading, error, fetchAnnotations, deleteAnnotation, updateAnnotation } = useAnnotations();
  const { projects } = useProjects();
  const { deferDelete, isPendingDelete } = useDestructiveAction();
  const [searchQuery, setSearchQuery] = useState('');
  const [filterType, setFilterType] = useState<string>('all');
  const [editingAnnotation, setEditingAnnotation] = useState<Annotation | null>(null);

  const getProjectName = (projectId?: string) => {
    if (!projectId) return undefined;
    return projects.find(p => p.id === projectId)?.title;
  };

  const visibleAnnotations = annotations.filter((a) => !isPendingDelete(`annotation:${a.id}`));
  const annotationsHeadingRef = useRef<HTMLHeadingElement | null>(null);

  // getProjectName must be declared before this filter: it is a `const`, so calling it
  // above its declaration throws a TDZ ReferenceError that unmounts AppLayout whenever
  // the user has at least one annotation (annotations.filter callback runs at render).
  const filteredAnnotations = visibleAnnotations.filter(a => {
    const projName = getProjectName(a.projectId)?.toLowerCase() || '';
    const matchesSearch =
      a.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
      a.body.toLowerCase().includes(searchQuery.toLowerCase()) ||
      a.targetType.toLowerCase().includes(searchQuery.toLowerCase()) ||
      projName.includes(searchQuery.toLowerCase());

    if (filterType !== 'all' && a.targetType !== filterType) return false;

    return matchesSearch;
  });

  const filteredAnnotationIds = useMemo(
    () => filteredAnnotations.map((a) => a.id),
    [filteredAnnotations],
  );
  const { registerItemRef: registerAnnotationRef, focusAfterDelete: focusAfterAnnotationDelete } =
    useListDeletionFocus<HTMLButtonElement>({
      itemKeys: filteredAnnotationIds,
      fallbackRef: annotationsHeadingRef,
    });

  const handleDeleteAnnotation = (id: string) => {
    const target = annotations.find((a) => a.id === id);
    const title = target?.title || 'Untitled Annotation';
    deferDelete({
      key: `annotation:${id}`,
      title: 'Annotation deleted',
      description: `"${title}" has been removed.`,
      undoAltText: 'Undo annotation deletion',
      errorTitle: 'Failed to delete annotation',
      errorDescriptionFallback: 'Failed to delete annotation.',
      onFocusAfterHide: () => focusAfterAnnotationDelete(id),
      onCommit: () => deleteAnnotation(id),
    });
  };

  const { execute: handleUpdate, isPending: isSavingAnnotation } = useAsyncAction(
    async (data: any) => {
      if (!editingAnnotation) return;
      await updateAnnotation(editingAnnotation.id, data);
    },
    {
      onSuccess: () => {
        setEditingAnnotation(null);
      },
      errorTitle: 'Failed to Update Annotation',
    },
  );

  const handleView = (annotation: Annotation) => {
    navigate('/app/map', { state: { focusAnnotation: annotation } });
  };

  const loadingFallback = (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6" role="status" aria-label="Loading annotations">
      {[1, 2, 3].map(i => <Skeleton key={i} className="h-48 w-full" />)}
    </div>
  );

  return (
    <div className="p-6 md:p-8 max-w-7xl mx-auto w-full flex flex-col min-h-full relative">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-8">
        <div>
          <h1
            ref={annotationsHeadingRef}
            tabIndex={-1}
            className="text-2xl font-bold tracking-tight text-surface-900 mb-1 flex items-center gap-2 focus:outline-none"
          >
            <MessageSquare className="h-6 w-6 text-surface-400" />
            My Annotations
          </h1>
          <p className="text-surface-500">Private planning notes and observations linked to your workspace.</p>
        </div>
        <Button onClick={() => navigate('/app/map')} className="bg-primary-fill border-primary-fill text-fg-on-primary hover:bg-primary-fill-hover h-10 px-6 font-semibold">
           <MapIcon className="h-4 w-4 mr-2" /> Open Map Workspace
        </Button>
      </div>

      <div className="flex flex-col sm:flex-row items-center gap-4 mb-8">
        <div className="relative flex-1 w-full">
          <label htmlFor="annotations-search-input" className="sr-only">Search notes by subject, content, or project</label>
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-surface-400" />
          <input 
             id="annotations-search-input"
             name="annotationsSearch"
             type="text" 
             value={searchQuery}
             onChange={(e) => setSearchQuery(e.target.value)}
             placeholder="Search notes by subject, content, or project..."
             aria-label="Search notes by subject, content, or project"
             className="w-full pl-10 pr-4 py-3 bg-surface-50 border border-border-control rounded-xl text-sm focus:outline-none focus:ring-1 focus:ring-surface-400 shadow-sm transition-all"
          />
        </div>
        <ToggleGroup
          label="Filter annotations by type"
          className="flex items-center gap-1.5 p-1 bg-surface-100 rounded-xl border border-surface-200 overflow-x-auto max-w-full scrollbar-none"
        >
          {['all', 'drawing', 'map', 'saved-map'].map((type) => (
            <ToggleButton
              key={type}
              pressed={filterType === type}
              onClick={() => setFilterType(type)}
              className={cn(
                "px-3 py-1.5 rounded-lg text-xs font-bold uppercase tracking-widest transition-all whitespace-nowrap",
                filterType === type 
                  ? "bg-surface-50 text-surface-900 shadow-sm ring-1 ring-surface-200" 
                  : "text-surface-500 hover:text-surface-700"
              )}
            >
              {type.replace('-', ' ')}
            </ToggleButton>
          ))}
        </ToggleGroup>
      </div>

      <CollectionStateView
        isLoading={isLoading}
        error={error}
        isEmpty={visibleAnnotations.length === 0}
        onRetry={fetchAnnotations}
        errorTitle="Failed to load annotations"
        loadingFallback={loadingFallback}
        emptyFallback={
          <EmptyState
            icon={MessageSquare}
            title="No annotations yet"
            description="Add notes to drawings, saved maps, or your current workspace to track your analysis."
            action={{
              label: "Explore Map",
              onClick: () => navigate('/app/map')
            }}
          />
        }
      >
        {filteredAnnotations.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-center">
             <div className="h-16 w-16 bg-surface-50 rounded-full flex items-center justify-center mb-4 border border-surface-100">
                <Search className="h-8 w-8 text-surface-300" />
             </div>
             <h2 className="text-lg font-semibold text-surface-900">No matching notes</h2>
             <p className="text-surface-500 max-w-xs mt-1">Try refining your search terms or clearing filters.</p>
             <Button variant="link" onClick={() => { setSearchQuery(''); setFilterType('all'); }} className="mt-2 text-surface-900 font-bold uppercase tracking-widest text-[10px]">
                Clear all filters
             </Button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {filteredAnnotations.map((annotation) => (
              <AnnotationCard 
                key={annotation.id} 
                annotation={annotation} 
                onEdit={setEditingAnnotation}
                onDelete={handleDeleteAnnotation}
                deleteButtonRef={registerAnnotationRef(annotation.id)}
                onView={handleView}
                projectName={getProjectName(annotation.projectId)}
                headingAs="h2"
              />
            ))}
          </div>
        )}
      </CollectionStateView>

      <Dialog
        open={Boolean(editingAnnotation)}
        onOpenChange={(open) => {
          if (!open && !isSavingAnnotation) setEditingAnnotation(null);
        }}
      >
        <DialogContent
          size="lg"
          hideCloseButton
          className="p-0 gap-0 bg-transparent border-none shadow-none"
        >
          <DialogTitle className="sr-only">Edit Annotation</DialogTitle>
          <DialogDescription className="sr-only">
            Update annotation title, notes, project association, or attached image.
          </DialogDescription>
          {editingAnnotation && (
            <AnnotationEditor
              targetType={editingAnnotation.targetType}
              targetId={editingAnnotation.targetId}
              initialTitle={editingAnnotation.title}
              initialBody={editingAnnotation.body}
              initialImageUrl={editingAnnotation.imageUrl}
              projectId={editingAnnotation.projectId}
              sourceRefs={editingAnnotation.sourceRefs}
              initialGeometry={editingAnnotation.geometry}
              onSave={handleUpdate}
              onClose={() => { if (!isSavingAnnotation) setEditingAnnotation(null); }}
              isSaving={isSavingAnnotation}
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
};
