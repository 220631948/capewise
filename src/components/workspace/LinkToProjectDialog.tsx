/**
 * ============================================================
 * FILE: src/components/workspace/LinkToProjectDialog.tsx
 * PURPOSE:
 *   Shared WCAG 2.2 AA modal dialog for linking a parcel or area to an
 *   existing tenant project or creating a new project and attaching the
 *   record as a project-scoped bookmark.
 *
 * RESPONSIBILITIES:
 *   - List tenant projects from useProjects() with loading/empty/error states
 *   - Persist parcel/area links as project-scoped bookmarks via useBookmarks()
 *   - Support inline new project creation via useProjects().createProject()
 *   - Optionally navigate to /app/projects/:projectId after creation
 *   - Enforce Escape dismissal, ARIA dialog semantics, and 44px touch targets
 *
 * ARCHITECTURE ROLE:
 *   Reusable workspace modal invoked from ParcelDetailPage and AreaDetailPage.
 *
 * KEY ELEMENTS:
 *   - LinkToProjectDialog component (named export)
 *   - LinkToProjectDialogProps interface
 *
 * DEPENDENCIES:
 *   - React, react-router (useNavigate)
 *   - @/hooks/useProjects, @/hooks/useBookmarks
 *   - @/components/ui/Button, @/components/ui/useToast
 *   - lucide-react icons
 *
 * DATA FLOW:
 *   Input:
 *     Entity metadata (id, label, type, optional defaultProjectTitle, initialMode)
 *   Output:
 *     Writes to Firestore `saved_projects` and `bookmarks` collections, confirmation toast
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Initial creation to wire "Link to Project" and "Create Project from ERF"
 *     actions across ParcelDetailPage and AreaDetailPage.
 *
 * AI AGENT NOTES:
 *   - Uses existing Firestore collections (`saved_projects` and `bookmarks`) only.
 *   - Conforms to canonical design tokens (surface-50..900, primary-*, state-*).
 * ============================================================
 */

import React, { useState, useEffect, useRef, useId } from 'react';
import { useNavigate } from 'react-router';
import { FolderPlus, FolderKanban, X, Check, Loader2, AlertCircle } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useToast } from '@/components/ui/useToast';
import { useProjects } from '@/hooks/useProjects';
import { useBookmarks } from '@/hooks/useBookmarks';
import { ALL_SOURCES } from '@/sources';
import { cn } from '@/lib/utils';

export type LinkProjectMode = 'existing' | 'create';

export interface LinkToProjectDialogProps {
  isOpen: boolean;
  onClose: () => void;
  entityId: string;
  entityLabel: string;
  entityType: 'feature' | 'area';
  entitySuburb?: string;
  entityAddress?: string;
  defaultProjectTitle?: string;
  initialMode?: LinkProjectMode;
  navigateOnCreate?: boolean;
  onLinked?: (projectId: string, projectTitle: string) => void;
}

export const LinkToProjectDialog: React.FC<LinkToProjectDialogProps> = ({
  isOpen,
  onClose,
  entityId,
  entityLabel,
  entityType,
  entitySuburb,
  entityAddress,
  defaultProjectTitle = '',
  initialMode = 'existing',
  navigateOnCreate = false,
  onLinked,
}) => {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { projects, isLoading: isLoadingProjects, error: projectsError, createProject } = useProjects();
  const { bookmarks, createBookmark } = useBookmarks();

  const [mode, setMode] = useState<LinkProjectMode>(initialMode);
  const [selectedProjectId, setSelectedProjectId] = useState('');
  const [newProjectTitle, setNewProjectTitle] = useState(defaultProjectTitle);
  const [notes, setNotes] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const titleId = useId();
  const projectSelectId = useId();
  const newProjectInputId = useId();
  const notesInputId = useId();

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // Reset modal state whenever it opens
  useEffect(() => {
    if (!isOpen) return;
    setMode(initialMode);
    setNewProjectTitle(defaultProjectTitle);
    setNotes('');
    setSelectedProjectId((prev) => {
      if (prev && projects.some((p) => p.id === prev)) return prev;
      return projects[0]?.id || '';
    });
  }, [isOpen, initialMode, defaultProjectTitle, projects]);

  // Select first available project once loaded if none chosen yet
  useEffect(() => {
    if (isOpen && !selectedProjectId && projects.length > 0) {
      setSelectedProjectId(projects[0].id);
    }
  }, [isOpen, selectedProjectId, projects]);

  // WCAG 2.2 AA: Escape key dismisses open dialog
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSubmitting) {
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isSubmitting]);

  if (!isOpen) return null;

  const targetSource = entityId
    ? ALL_SOURCES.find(
        (s) =>
          String(entityId).startsWith(s.id) ||
          (s.id === 'erf_boundaries' &&
            (String(entityId).startsWith('cct-') || String(entityId).startsWith('wcgp-')))
      )
    : null;

  const linkedProjectIds = new Set(
    bookmarks
      .filter((b) => b.projectId && b.featureRef?.id === entityId)
      .map((b) => b.projectId as string)
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting || !entityId) return;

    setIsSubmitting(true);
    try {
      let targetProjectId = selectedProjectId;
      let targetProjectTitle = projects.find((p) => p.id === selectedProjectId)?.title || '';

      if (mode === 'create') {
        const trimmedTitle = newProjectTitle.trim();
        if (!trimmedTitle) {
          setIsSubmitting(false);
          return;
        }
        const description = entitySuburb
          ? `Due diligence workspace for ${entityLabel} (${entitySuburb}).`
          : `Due diligence workspace for ${entityLabel}.`;
        targetProjectId = await createProject(trimmedTitle, description);
        targetProjectTitle = trimmedTitle;
      } else if (!targetProjectId) {
        setIsSubmitting(false);
        return;
      }

      await createBookmark({
        label: entityLabel,
        type: entityType,
        projectId: targetProjectId,
        notes: notes.trim() || undefined,
        sourceRefs: targetSource ? [targetSource.id] : [],
        featureRef: {
          id: entityId,
          label: entityLabel,
          ...(entitySuburb ? { suburb: entitySuburb } : {}),
          ...(entityAddress ? { address: entityAddress } : {}),
        },
      });

      toast({
        title: mode === 'create' ? 'Project Created & Linked' : 'Linked to Project',
        description: `${entityLabel} has been linked to "${targetProjectTitle}".`,
      });

      onLinked?.(targetProjectId, targetProjectTitle);
      onClose();

      if (mode === 'create' && navigateOnCreate) {
        navigate(`/app/projects/${targetProjectId}`);
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Unable to link record to project.';
      toast({
        title: 'Project Link Failed',
        description: message,
        variant: 'destructive',
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const canSubmit =
    !isSubmitting &&
    Boolean(entityId) &&
    (mode === 'existing' ? Boolean(selectedProjectId) : Boolean(newProjectTitle.trim()));

  return (
    <div className="fixed inset-0 z-[var(--z-dialog,100)] flex items-center justify-center p-4">
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-surface-900/40 backdrop-blur-sm"
        onClick={() => {
          if (!isSubmitting) onClose();
        }}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="bg-surface-50 border border-surface-200 rounded-xl shadow-xl w-full max-w-md overflow-hidden relative z-[var(--z-status,10)] animate-in fade-in zoom-in-95 duration-200"
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-surface-200 shrink-0">
          <h2 id={titleId} className="text-lg font-semibold text-surface-900 flex items-center gap-2">
            <FolderPlus className="h-5 w-5 text-primary-600" aria-hidden="true" />
            {mode === 'create' ? 'Create Project & Link' : 'Link to Project'}
          </h2>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={onClose}
            disabled={isSubmitting}
            aria-label="Close Link to Project Dialog"
            className="rounded-full min-h-[44px] min-w-[44px] text-surface-500 hover:text-surface-900 -mr-2"
          >
            <X className="h-5 w-5" />
          </Button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5">
          {/* Mode switcher */}
          <div
            role="tablist"
            aria-label="Project linking mode"
            className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-surface-100 border border-surface-200"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'existing'}
              onClick={() => setMode('existing')}
              className={cn(
                'min-h-[44px] px-3 py-2 rounded-md text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                mode === 'existing'
                  ? 'bg-surface-50 text-surface-900 shadow-sm border border-surface-200'
                  : 'text-surface-600 hover:text-surface-900'
              )}
            >
              <FolderKanban className="h-3.5 w-3.5" aria-hidden="true" />
              Existing Project
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'create'}
              onClick={() => setMode('create')}
              className={cn(
                'min-h-[44px] px-3 py-2 rounded-md text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                mode === 'create'
                  ? 'bg-surface-50 text-surface-900 shadow-sm border border-surface-200'
                  : 'text-surface-600 hover:text-surface-900'
              )}
            >
              <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
              New Project
            </button>
          </div>

          <div className="rounded-lg bg-surface-100 border border-surface-200 px-3 py-2.5 text-xs text-surface-700">
            <span className="font-semibold text-surface-900">{entityLabel}</span>
            {entitySuburb && <span className="text-surface-600"> — {entitySuburb}</span>}
          </div>

          {mode === 'existing' ? (
            <div className="space-y-2">
              <label htmlFor={projectSelectId} className="text-sm font-medium text-surface-900 block">
                Select Project <span className="text-state-error">*</span>
              </label>

              {isLoadingProjects ? (
                <div className="flex items-center gap-2 py-3 text-xs text-surface-600">
                  <Loader2 className="h-4 w-4 animate-spin text-primary-600" aria-hidden="true" />
                  Loading workspace projects...
                </div>
              ) : projectsError ? (
                <div className="rounded-lg bg-state-error-bg border border-state-error-border text-state-error p-3 text-xs flex items-start gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{projectsError}</span>
                </div>
              ) : projects.length === 0 ? (
                <div className="rounded-lg bg-surface-100 border border-dashed border-surface-300 p-4 text-center space-y-2">
                  <p className="text-xs text-surface-600">No projects in your workspace yet.</p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="min-h-[44px]"
                    onClick={() => setMode('create')}
                  >
                    <FolderPlus className="h-4 w-4 mr-1.5" />
                    Create Your First Project
                  </Button>
                </div>
              ) : (
                <>
                  <select
                    id={projectSelectId}
                    value={selectedProjectId}
                    onChange={(e) => setSelectedProjectId(e.target.value)}
                    className="w-full min-h-[44px] px-3 py-2 border border-surface-200 rounded-md text-sm bg-surface-50 text-surface-900 focus:outline-none focus:ring-2 focus:ring-focus-ring"
                  >
                    {projects.map((project) => (
                      <option key={project.id} value={project.id}>
                        {project.title}
                        {linkedProjectIds.has(project.id) ? ' (Already linked)' : ''}
                      </option>
                    ))}
                  </select>
                  {selectedProjectId && linkedProjectIds.has(selectedProjectId) && (
                    <p className="text-xs text-state-success flex items-center gap-1.5">
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      This record is already linked to the selected project. Submitting adds an updated entry.
                    </p>
                  )}
                </>
              )}
            </div>
          ) : (
            <div className="space-y-1.5">
              <label htmlFor={newProjectInputId} className="text-sm font-medium text-surface-900 block">
                New Project Name <span className="text-state-error">*</span>
              </label>
              <input
                id={newProjectInputId}
                type="text"
                required
                value={newProjectTitle}
                onChange={(e) => setNewProjectTitle(e.target.value)}
                placeholder="e.g. ERF 1029 Feasibility Study"
                className="w-full min-h-[44px] px-3 py-2 border border-surface-200 rounded-md text-sm bg-surface-50 text-surface-900 focus:outline-none focus:ring-2 focus:ring-focus-ring"
              />
            </div>
          )}

          <div className="space-y-1.5">
            <label htmlFor={notesInputId} className="text-sm font-medium text-surface-900 block">
              Notes (Optional)
            </label>
            <textarea
              id={notesInputId}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Add due diligence context or review notes"
              rows={2}
              className="w-full px-3 py-2 border border-surface-200 rounded-md text-sm bg-surface-50 text-surface-900 focus:outline-none focus:ring-2 focus:ring-focus-ring resize-none"
            />
          </div>

          <div className="pt-2 flex gap-3 justify-end">
            <Button
              type="button"
              variant="ghost"
              onClick={onClose}
              disabled={isSubmitting}
              className="min-h-[44px]"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={!canSubmit}
              className="min-h-[44px] bg-primary-600 text-surface-50 hover:bg-primary-700"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" aria-hidden="true" />
                  {mode === 'create' ? 'Creating...' : 'Linking...'}
                </>
              ) : mode === 'create' ? (
                'Create & Link'
              ) : (
                'Link to Project'
              )}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
};
