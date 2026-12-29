/**
 * ============================================================
 * FILE: src/components/admin/ImpersonationJustificationDialog.tsx
 * PURPOSE:
 *   Accessible modal dialog requiring administrators to enter a
 *   non-empty justification or support ticket reference before
 *   initiating a read-only user impersonation session.
 *
 * RESPONSIBILITIES:
 *   - Collect and validate a non-empty justification string
 *   - Communicate read-only enforcement, 30-minute TTL, and audit logging
 *   - Invoke caller-supplied onConfirm(justification) callback
 *
 * ARCHITECTURE ROLE:
 *   Shared confirmation gate used by SuperAdminUsersPage, TenantDashboard,
 *   and TenantUsersPage prior to calling ImpersonationContext.impersonateUser.
 *
 * KEY ELEMENTS:
 *   - ImpersonationJustificationDialog (named export)
 *   - ImpersonationTargetInfo interface
 *
 * DEPENDENCIES:
 *   - react
 *   - lucide-react (Lock, ShieldAlert, Loader2)
 *   - @/components/ui/Dialog, @/components/ui/Button, @/components/ui/Label
 *
 * DATA FLOW:
 *   Input: target user metadata, open state, submitting flag
 *   Output: trimmed justification string passed to onConfirm
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to enforce mandatory impersonation justification
 *     across all admin entry points.
 *
 * AI AGENT NOTES:
 *   - Never allow submission with an empty or whitespace-only justification.
 * ============================================================
 */

import React, { useEffect, useState } from 'react';
import { Lock, ShieldAlert, Loader2 } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Label } from '@/components/ui/Label';

export interface ImpersonationTargetInfo {
  uid: string;
  email?: string | null;
  displayName?: string | null;
}

export interface ImpersonationJustificationDialogProps {
  open: boolean;
  target: ImpersonationTargetInfo | null;
  submitting?: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: (justification: string) => void | Promise<void>;
}

export const ImpersonationJustificationDialog: React.FC<ImpersonationJustificationDialogProps> = ({
  open,
  target,
  submitting = false,
  onOpenChange,
  onConfirm,
}) => {
  const [justification, setJustification] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setJustification('');
      setValidationError(null);
    }
  }, [open, target?.uid]);

  const targetLabel = target?.email || target?.displayName || target?.uid || 'selected user';

  const handleSubmit = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    const trimmed = justification.trim();
    if (!trimmed) {
      setValidationError('Please enter a support ticket reference or reason for impersonation.');
      return;
    }
    setValidationError(null);
    await onConfirm(trimmed);
  };

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => !submitting && onOpenChange(nextOpen)}>
      <DialogContent size="md" aria-describedby="impersonation-justification-description">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-fg-primary">
            <ShieldAlert className="w-5 h-5 text-state-warning shrink-0" aria-hidden="true" />
            <span>Start Read-Only Impersonation</span>
          </DialogTitle>
          <DialogDescription id="impersonation-justification-description">
            You are about to view the workspace as <span className="font-semibold text-fg-primary">{targetLabel}</span>.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="rounded-lg border border-state-warning-border bg-state-warning-bg p-3 text-xs text-fg-secondary flex items-start gap-2.5">
            <Lock className="w-4 h-4 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-1">
              <p className="font-semibold text-fg-primary">Server-enforced read-only session (30-minute limit)</p>
              <p>
                All mutating API and database writes are blocked while impersonating. Your justification, IP address, and session duration are recorded in the immutable audit trail.
              </p>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="impersonation-justification-input" className="text-xs font-semibold text-fg-primary">
              Justification / Support Ticket Reference <span className="text-state-error">*</span>
            </Label>
            <textarea
              id="impersonation-justification-input"
              name="impersonationJustification"
              rows={3}
              maxLength={500}
              required
              disabled={submitting}
              value={justification}
              onChange={(e) => {
                setJustification(e.target.value);
                if (validationError) setValidationError(null);
              }}
              placeholder="e.g., TICKET-4821 — Investigate missing parcel layer on tenant map view"
              className="w-full rounded-lg border border-border-control bg-surface-50 px-3 py-2 text-xs text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring disabled:opacity-50"
            />
            <div className="flex items-center justify-between text-[11px] text-surface-500">
              <span>{validationError ? <span className="text-state-error font-medium">{validationError}</span> : 'Required for compliance audit attribution.'}</span>
              <span className="font-mono tabular-nums">{justification.trim().length}/500</span>
            </div>
          </div>

          <DialogFooter className="gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={submitting}
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={submitting || !justification.trim()}
              id="confirm-impersonation-btn"
              className="gap-1.5"
            >
              {submitting ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  <span>Starting Session...</span>
                </>
              ) : (
                <>
                  <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Start Read-Only Session</span>
                </>
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
