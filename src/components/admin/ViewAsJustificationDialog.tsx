/**
 * ============================================================
 * FILE: src/components/admin/ViewAsJustificationDialog.tsx
 * PURPOSE:
 *   Accessible modal dialog prompting an administrator to supply a
 *   mandatory ticket reference or support justification before starting
 *   a 30-minute read-only View-As session.
 *
 * RESPONSIBILITIES:
 *   - Capture and validate a non-empty justification (max 500 chars)
 *   - Display the target user identifier and read-only session terms
 *   - Prevent submission while blank or while a start request is in flight
 *
 * ARCHITECTURE ROLE:
 *   Shared admin dialog consumed by SuperAdminUsersPage, TenantDashboard,
 *   and TenantUsersPage before calling impersonateUser(targetUid, justification).
 *
 * KEY ELEMENTS:
 *   - ViewAsJustificationDialog, ViewAsJustificationDialogProps
 *
 * DEPENDENCIES:
 *   - @/components/ui/AlertDialog
 *   - lucide-react (Eye, Loader2, Lock)
 *
 * DATA FLOW:
 *   Input: open, targetLabel, isSubmitting, onConfirm(justification), onOpenChange
 *   Output: Trimmed non-empty justification passed to onConfirm
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Migrated justification field to FormField for required,
 *     aria-required, aria-invalid, and aria-describedby error linkage.
 *   - 2026-12-28: Created to enforce mandatory justification for read-only
 *     View-As sessions across all admin user directories.
 *
 * AI AGENT NOTES:
 *   - Uses sanctioned design tokens only (surface-*, primary-*, state-*, fg-*).
 * ============================================================
 */

import React, { useEffect, useId, useState } from 'react';
import { Eye, Loader2, Lock } from 'lucide-react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/AlertDialog';
import { FormField } from '@/components/ui/FormField';

export interface ViewAsJustificationDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  targetLabel: string;
  isSubmitting?: boolean;
  onConfirm: (justification: string) => void | Promise<void>;
}

export const ViewAsJustificationDialog: React.FC<ViewAsJustificationDialogProps> = ({
  open,
  onOpenChange,
  targetLabel,
  isSubmitting = false,
  onConfirm,
}) => {
  const inputId = useId();
  const [justification, setJustification] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setJustification('');
      setValidationError(null);
    }
  }, [open]);

  const handleSubmit = async (e: React.MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    if (isSubmitting) return;
    const trimmed = justification.trim();
    if (!trimmed) {
      setValidationError('Enter a support ticket ID or brief justification to continue.');
      return;
    }
    setValidationError(null);
    await onConfirm(trimmed);
  };

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent aria-busy={isSubmitting} className="max-w-md">
        <AlertDialogHeader>
          <AlertDialogTitle className="flex items-center gap-2 text-fg-primary">
            <Eye className="h-4 w-4 text-primary-500 shrink-0" aria-hidden="true" />
            <span>Start Read-Only View-As Session</span>
          </AlertDialogTitle>
          <AlertDialogDescription className="text-fg-secondary text-xs leading-relaxed">
            You are about to inspect <span className="font-semibold text-fg-primary">{targetLabel}</span> in
            read-only mode for up to 30 minutes. Your own administrator identity remains active and all
            requests are audit logged.
          </AlertDialogDescription>
        </AlertDialogHeader>

        <div className="space-y-3 py-2">
          <div className="flex items-center gap-2 rounded-lg border border-state-warning-border bg-state-warning-bg px-3 py-2 text-xs text-state-warning">
            <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Mutating actions are blocked server-side while View-As mode is active.</span>
          </div>

          <FormField
            id={inputId}
            label="Ticket ID or Support Justification"
            required
            error={validationError}
            labelClassName="block text-xs font-semibold text-fg-primary"
            errorClassName="text-xs font-medium text-state-error"
          >
            <textarea
              rows={3}
              maxLength={500}
              value={justification}
              disabled={isSubmitting}
              onChange={(e) => {
                setJustification(e.target.value);
                if (validationError && e.target.value.trim()) {
                  setValidationError(null);
                }
              }}
              placeholder="e.g. SUP-4821: Verify tenant workspace dashboard counts"
              className="w-full rounded-lg border border-border-control bg-elevated px-3 py-2 text-xs text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring disabled:opacity-50"
            />
          </FormField>
        </div>

        <AlertDialogFooter>
          <AlertDialogCancel
            disabled={isSubmitting}
            onClick={() => {
              if (!isSubmitting) onOpenChange(false);
            }}
          >
            Cancel
          </AlertDialogCancel>
          <AlertDialogAction
            disabled={isSubmitting || !justification.trim()}
            onClick={handleSubmit}
          >
            {isSubmitting && (
              <Loader2 className="mr-2 h-4 w-4 animate-spin shrink-0" aria-hidden="true" />
            )}
            <span>{isSubmitting ? 'Starting...' : 'Start View-As'}</span>
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};
