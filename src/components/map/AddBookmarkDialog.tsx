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
 *   - 2026-12-26: Scoped helper banners to accurately describe viewport-only
 *     bookmarks (with optional feature links) and added an informational notice
 *     guiding analysts with active layers to use Save Map View.
 *   - 2026-11-29 (unslop pass 7): label and notes placeholders reworded to sentence
 *     case with ellipses dropped (C7).
 *   - Requires an active project to attach the bookmark.
 *   - Source type is inferred from the currently focused feature.
 *   - 2026-09-09: Added keyboard Escape key dismissal and 44px accessible close button.
 *
 * AI AGENT NOTES:
 *   - Keep field validation consistent with the bookmark schema.
 * ============================================================
 */
import React, { useState, useEffect } from 'react';
import { Bookmark, X, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/Dialog';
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

  // Prefill project if available
  useEffect(() => {
    if (activeProject && !projectId) {
      setProjectId(activeProject.id);
    }
  }, [activeProject, projectId]);

  // Derive source info if feature is selected
  const targetSource = currentFeatureId ? ALL_SOURCES.find(s => 
    String(currentFeatureId).startsWith(s.id) || (s.id === 'erf_boundaries' && String(currentFeatureId).startsWith('cct-'))
  ) : null;

  if (!isOpen) return null;

  const handleSave = async (e: React.SubmitEvent<HTMLFormElement>) => {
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
    <Dialog open={isOpen} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent
        size="md"
        hideCloseButton
        className="bg-surface-50 rounded-xl shadow-xl p-0 gap-0 overflow-hidden border-surface-200"
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-surface-200 shrink-0">
          <DialogTitle id="save-bookmark-dialog-title" className="text-lg font-semibold text-surface-900 flex items-center gap-2">
             <Bookmark className="h-5 w-5 text-state-error" />
             Save Bookmark
          </DialogTitle>
          <DialogDescription className="sr-only">
            Save the current map view or selected feature as a named bookmark.
          </DialogDescription>
          <Button
            variant="ghost"
            size="icon"
            onClick={onClose}
            aria-label="Close Save Bookmark Dialog"
            className="rounded-full min-h-[44px] min-w-[44px] text-surface-400 hover:text-surface-900 -mr-2"
          >
            <X className="h-5 w-5" />
          </Button>
        </div>

        <form onSubmit={handleSave} className="p-6 space-y-5">
          
          {/* Honest messaging derived from source or viewport-only bookmark scope */}
          {targetSource && (
            <DataStatusBanner
              sourceId={targetSource.id}
              className="mb-2"
            />
          )}

          {activeLayers.length > 0 ? (
            <DataStatusBanner
              variant="info"
              title="Active layers are not saved in bookmarks"
              description="Bookmarks save the current map viewport and optional feature link, not active layers. Use Save Map View to keep active layers and parcel filters."
            />
          ) : !targetSource ? (
            <DataStatusBanner
              variant="info"
              title="Viewport Location Bookmark"
              description="Saves the current map viewport and optional feature link without preserving active layers."
            />
          ) : null}

          {currentFeatureId && (
             <div className="bg-state-success-bg border border-state-success-border text-state-success rounded-lg p-3 text-xs leading-relaxed flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 shrink-0 px-0" />
                <span>Linking to {targetSource?.label || "feature"} <strong>{currentFeatureId}</strong>.</span>
             </div>
          )}

          <div className="space-y-1.5">
            <label className="text-sm font-medium text-surface-900">Bookmark Label <span className="text-state-error">*</span></label>
            <input
              type="text"
              required
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="e.g. Interesting parcel, central business district"
              className="w-full px-3 py-2 border border-surface-200 rounded-md text-sm focus:outline-none focus:ring-1 focus:ring-state-error bg-surface-50"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-sm font-medium text-surface-900">Notes (Optional)</label>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Add your analysis or context"
              rows={3}
              className="w-full px-3 py-2 border border-surface-200 rounded-md text-sm focus:outline-none focus:ring-1 focus:ring-state-error bg-surface-50 resize-none"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-sm font-medium text-surface-900">Add to Project (Optional)</label>
            <select
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
              className="w-full px-3 py-2 border border-surface-200 rounded-md text-sm focus:outline-none focus:ring-1 focus:ring-state-error bg-surface-50"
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
      </DialogContent>
    </Dialog>
  );
};
