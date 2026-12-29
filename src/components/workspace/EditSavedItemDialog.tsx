/**
 * ============================================================
 * FILE: src/components/workspace/EditSavedItemDialog.tsx
 * PURPOSE:
 *   Shared modal dialog for editing saved workspace items (bookmarks and saved
 *   maps), including primary text field, optional notes/description textarea,
 *   and tenant project assignment with unlisted-project fallback handling.
 *
 * RESPONSIBILITIES:
 *   - Manage controlled form state for primary text, secondary notes/description,
 *     and projectId, resetting whenever the edited item changes
 *   - Render a fallback "Current project (<id>)" option when an item references
 *     a project absent from the loaded tenant projects list
 *   - Trim values on submit, normalize empty project selection to null, lock
 *     submission/dismissal while saving, and keep the dialog open on error
 *
 * ARCHITECTURE ROLE:
 *   Reusable workspace modal shared by BookmarksPage and SavedMapsPage.
 *
 * KEY ELEMENTS:
 *   - EditSavedItemFieldConfig interface
 *   - EditSavedItemValues interface
 *   - EditSavedItemDialogProps interface
 *   - EditSavedItemDialog component (named export)
 *
 * DEPENDENCIES:
 *   - react
 *   - @/hooks/useProjects
 *   - @/components/ui (Button, Dialog, DialogContent, DialogHeader, DialogTitle,
 *     DialogDescription, DialogFooter, Label, Input, Textarea)
 *
 * DATA FLOW:
 *   Input:
 *     itemId, initial field values, field metadata, dialog copy, projectsHook
 *   Output:
 *     Trimmed EditSavedItemValues payload passed to onSave(itemId, updates)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Extracted from duplicated inline dialogs in BookmarksPage and SavedMapsPage.
 *
 * AI AGENT NOTES:
 *   - Preserve DOM IDs, name attributes, unlisted-project fallback, and error-retry semantics.
 * ============================================================
 */
import React, { useState, useEffect } from 'react';
import type { useProjects } from '@/hooks/useProjects';
import {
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
} from '@/components/ui';

export interface EditSavedItemFieldConfig {
  id: string;
  name: string;
  label: string;
  placeholder: string;
}

export interface EditSavedItemValues {
  primary: string;
  secondary: string;
  projectId: string | null;
}

export interface EditSavedItemDialogProps {
  itemId: string;
  dialogTitle: string;
  dialogDescription: string;
  primaryField: EditSavedItemFieldConfig;
  secondaryField: EditSavedItemFieldConfig;
  projectFieldId: string;
  initialPrimaryValue: string;
  initialSecondaryValue: string;
  initialProjectId?: string | null;
  projectsHook: typeof useProjects;
  onClose: () => void;
  onSave: (id: string, updates: EditSavedItemValues) => Promise<void>;
}

export const EditSavedItemDialog = ({
  itemId,
  dialogTitle,
  dialogDescription,
  primaryField,
  secondaryField,
  projectFieldId,
  initialPrimaryValue,
  initialSecondaryValue,
  initialProjectId,
  projectsHook,
  onClose,
  onSave,
}: EditSavedItemDialogProps) => {
  const { projects } = projectsHook();
  const [primaryValue, setPrimaryValue] = useState(initialPrimaryValue);
  const [secondaryValue, setSecondaryValue] = useState(initialSecondaryValue);
  const [projectId, setProjectId] = useState(initialProjectId ?? '');
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    setPrimaryValue(initialPrimaryValue);
    setSecondaryValue(initialSecondaryValue);
    setProjectId(initialProjectId ?? '');
  }, [itemId, initialPrimaryValue, initialSecondaryValue, initialProjectId]);

  const hasUnlistedProject = Boolean(projectId) && !projects.some((p) => p.id === projectId);

  const handleSubmit = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    const trimmedPrimary = primaryValue.trim();
    if (!trimmedPrimary || isSubmitting) return;
    setIsSubmitting(true);
    try {
      await onSave(itemId, {
        primary: trimmedPrimary,
        secondary: secondaryValue.trim(),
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
          <DialogTitle>{dialogTitle}</DialogTitle>
          <DialogDescription>{dialogDescription}</DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor={primaryField.id}>{primaryField.label}</Label>
            <Input
              id={primaryField.id}
              name={primaryField.name}
              type="text"
              required
              value={primaryValue}
              onChange={(e) => setPrimaryValue(e.target.value)}
              placeholder={primaryField.placeholder}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor={secondaryField.id}>{secondaryField.label}</Label>
            <Textarea
              id={secondaryField.id}
              name={secondaryField.name}
              rows={3}
              value={secondaryValue}
              onChange={(e) => setSecondaryValue(e.target.value)}
              placeholder={secondaryField.placeholder}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor={projectFieldId}>Project</Label>
            <select
              id={projectFieldId}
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
            <Button type="submit" disabled={!primaryValue.trim() || isSubmitting}>
              {isSubmitting ? 'Saving...' : 'Save Changes'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
