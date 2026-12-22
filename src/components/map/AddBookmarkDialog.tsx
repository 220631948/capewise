/**
 * ============================================================
 * FILE: src/components/map/AddBookmarkDialog.tsx
 * PURPOSE:
 *   Provides a modal dialog that lets the user save the current map view as a
 *   named bookmark within an active project. Captures view state and assigns the
 *   bookmark to the relevant feature/source context.
 *
 * RESPONSIBILITIES:
 *   - Collect bookmark name, description, and project/workspace selection
 *   - Detect the source/feature context of the current view
 *   - Persist bookmarks through the bookmarks data hook
 *
 * ARCHITECTURE ROLE:
 *   UI entry point for bookmark creation, wired into project/workspace context
 *   and the bookmarks persistence layer.
 *
 * KEY ELEMENTS:
 *   - AddBookmarkDialog component
 *   - useBookmarks hook (persistence)
 *   - Project / workspace context selectors
 *   - ALL_SOURCES (feature source detection)
 *
 * DEPENDENCIES:
 *   - React
 *   - UI primitives (Dialog, Input, Button)
 *   - useBookmarks hook
 *   - useProjects / workspace context
 *
 * DATA FLOW:
 *   Input:
 *     Open state, current map view (center, zoom), active project.
 *   Output:
 *     Firestore bookmark document write on submit.
 *
 * CHANGE NOTES:
 *    - 2026-11-29 (unslop pass 7): label and notes placeholders reworded to sentence
 *     case with ellipses dropped (C7).
 *   - Requires an active project to attach the bookmark.
 *   - Source type is inferred from the currently focused feature.
 *   - 2026-09-09: Added keyboard Escape key dismissal and 44px accessible close button.
 *
 * AI AGENT NOTES:
 *   - Keep field validation consistent with the bookmark schema.
 * ============================================================
 */
import React, { useState, useEffect, useRef } from 'react';
import { Bookmark, X, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useBookmarks } from '@/hooks/useBookmarks';
import { useProjects } from '@/hooks/useProjects';
import { DataStatusBanner } from '@/components/ui/DataStatusBanner';
import { useEnvironmentalContext } from '@/contexts/EnvironmentalContext';
import { ALL_SOURCES } from '@/sources';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { useToast } from '@/components/ui/useToast';

interface AddBookmarkDialogProps {
  isOpen: boolean;
  onClose: () => void;
  // context info
  currentFeatureId?: string | null;
  mapState?: { zoom: number; lat: number; lng: number };
}

export const AddBookmarkDialog: React.FC<AddBookmarkDialogProps> = ({ isOpen, onClose, currentFeatureId, mapState }) => {
  const { activeProject } = useWorkspace();
  const [label, setLabel] = useState('');
  const [notes, setNotes] = useState('');
  const [projectId, setProjectId] = useState<string>(activeProject?.id || '');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const { createBookmark } = useBookmarks();
  const { projects } = useProjects();
  const { activeLayers } = useEnvironmentalContext();
  const { toast } = useToast();

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // Prefill project if available
  useEffect(() => {
    if (activeProject && !projectId) {
      setProjectId(activeProject.id);
    }
  }, [activeProject, projectId]);

  // Keyboard accessibility: Escape key dismisses open dialog
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen]);

  // Derive source info if feature is selected
  const targetSource = currentFeatureId ? ALL_SOURCES.find(s => 
    String(currentFeatureId).startsWith(s.id) || (s.id === 'erf_boundaries' && String(currentFeatureId).startsWith('cct-'))
  ) : null;

  if (!isOpen) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!label.trim()) return;

    setIsSubmitting(true);
    try {
      await createBookmark({
        label: label.trim(),
        type: currentFeatureId ? 'feature' : 'map-state',
        projectId: projectId || undefined,
        notes: notes.trim() || undefined,
        sourceRefs: targetSource ? [targetSource.id] : [], 
        featureRef: currentFeatureId ? { id: currentFeatureId } : undefined,
        mapState, // Save viewport state if provided
      });
      onClose();
      // Reset form
      setLabel('');
      setNotes('');
      setProjectId('');
    } catch (err) {
      toast({ title: "Bookmark Failed", description: "Failed to save bookmark.", variant: "destructive" });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[var(--z-dialog,100)] flex items-center justify-center p-4">
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-surface-900/40 backdrop-blur-sm"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="save-bookmark-dialog-title"
        className="bg-surface-50 dark:bg-surface-900 rounded-xl shadow-xl w-full max-w-md overflow-hidden relative z-[var(--z-status,10)] animate-in fade-in zoom-in-95 duration-200"
      >
        
        <div className="flex items-center justify-between px-6 py-4 border-b border-surface-200 dark:border-surface-700 shrink-0">
          <h2 id="save-bookmark-dialog-title" className="text-lg font-semibold text-surface-900 dark:text-surface-50 flex items-center gap-2">
             <Bookmark className="h-5 w-5 text-state-error" />
             Save Bookmark
          </h2>
          <Button
            variant="ghost"
            size="icon"
            onClick={onClose}
            aria-label="Close Save Bookmark Dialog"
            className="rounded-full min-h-[44px] min-w-[44px] text-surface-400 hover:text-surface-900 dark:hover:text-surface-50 -mr-2"
          >
            <X className="h-5 w-5" />
          </Button>
        </div>

        <form onSubmit={handleSave} className="p-6 space-y-5">
          
          {/* Honest Messaging derived from source or environment */}
          {targetSource ? (
            <DataStatusBanner 
               sourceId={targetSource.id}
               className="mb-2"
            />
          ) : activeLayers.length > 0 ? (
            <div className="bg-state-warning-bg border border-state-warning-border text-state-warning rounded-lg p-3 text-xs leading-relaxed font-medium">
               Environmental context active. Dynamic layer states will be preserved in this bookmark.
            </div>
          ) : (
            <DataStatusBanner 
               variant="info" 
               title="Map State Bookmark"
               description="Saving the current viewport and active layers. Does not link to a specific cadastral record."
            />
          )}

          {currentFeatureId && (
             <div className="bg-state-success-bg border border-state-success-border text-state-success rounded-lg p-3 text-xs leading-relaxed flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 shrink-0 px-0" />
                <span>Linking to {targetSource?.label || "feature"} <strong>{currentFeatureId}</strong>.</span>
             </div>
          )}

          <div className="space-y-1.5">
            <label className="text-sm font-medium text-surface-900 dark:text-surface-50">Bookmark Label <span className="text-state-error">*</span></label>
            <input
              type="text"
              required
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="e.g. Interesting parcel, central business district"
              className="w-full px-3 py-2 border border-surface-200 dark:border-surface-700 rounded-md text-sm focus:outline-none focus:ring-1 focus:ring-state-error bg-surface-50 dark:bg-surface-900"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-sm font-medium text-surface-900 dark:text-surface-50">Notes (Optional)</label>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Add your analysis or context"
              rows={3}
              className="w-full px-3 py-2 border border-surface-200 dark:border-surface-700 rounded-md text-sm focus:outline-none focus:ring-1 focus:ring-state-error bg-surface-50 dark:bg-surface-900 resize-none"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-sm font-medium text-surface-900 dark:text-surface-50">Add to Project (Optional)</label>
            <select
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
              className="w-full px-3 py-2 border border-surface-200 dark:border-surface-700 rounded-md text-sm focus:outline-none focus:ring-1 focus:ring-state-error bg-surface-50 dark:bg-surface-900"
            >
              <option value="">-- No Project --</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </select>
          </div>

          <div className="pt-2 flex gap-3 justify-end">
            <Button type="button" variant="ghost" onClick={onClose} disabled={isSubmitting}>Cancel</Button>
            <Button type="submit" disabled={!label.trim() || isSubmitting} className="bg-surface-900 text-white hover:bg-surface-800">
               {isSubmitting ? 'Saving...' : 'Save Bookmark'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
};
