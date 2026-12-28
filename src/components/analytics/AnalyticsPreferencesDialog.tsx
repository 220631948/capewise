/**
 * ============================================================
 * FILE: src/components/analytics/AnalyticsPreferencesDialog.tsx
 * PURPOSE:
 *   Lazy-loaded Radix Dialog for reviewing and toggling POPIA
 *   analytics consent from public footer and authenticated profile
 *   triggers without pulling Radix Dialog into the eager landing chunk.
 *
 * RESPONSIBILITIES:
 *   - Display live GA4 configuration and consent status via resolveAnalyticsStatusSummary().
 *   - Allow any visitor (anonymous guest, standard_user, or admin) to grant or revoke consent.
 *
 * ARCHITECTURE ROLE:
 *   Loaded on demand by AnalyticsPreferencesTrigger in AnalyticsConsentControl.tsx.
 *
 * KEY ELEMENTS:
 *   - AnalyticsPreferencesDialog
 *
 * DEPENDENCIES:
 *   - react
 *   - @/components/ui/Dialog
 *   - @/services/analytics/ga4AnalyticsHelper
 *   - ./AnalyticsConsentControl
 * ============================================================
 */

import React from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/Dialog';
import { setAnalyticsConsent } from '@/services/analytics/ga4AnalyticsHelper';
import {
  resolveAnalyticsStatusSummary,
  useAnalyticsConsentState,
} from './AnalyticsConsentControl';

export interface AnalyticsPreferencesDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export const AnalyticsPreferencesDialog: React.FC<AnalyticsPreferencesDialogProps> = ({
  open,
  onOpenChange,
}) => {
  const consent = useAnalyticsConsentState();
  const status = resolveAnalyticsStatusSummary(consent);
  const isGranted = consent === 'granted';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-testid="analytics-preferences-dialog"
        className="w-full max-w-md rounded-xl border border-surface-300 bg-surface-50 p-5 text-surface-900 shadow-2xl space-y-4"
      >
        <div className="space-y-1 pr-8">
          <DialogTitle className="text-base font-bold text-surface-900">
            Analytics Preferences
          </DialogTitle>
          <DialogDescription className="text-xs leading-relaxed text-surface-600">
            Control optional usage analytics for this browser. Under POPIA, analytics remain
            off by default until you opt in.
          </DialogDescription>
        </div>

        <div className="rounded-lg border border-surface-200 bg-surface-100 p-3.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-surface-900">Current status</span>
            <span
              className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-bold ${
                status.tone === 'success'
                  ? 'border-state-success/30 bg-state-success-bg text-state-success'
                  : status.tone === 'warning'
                    ? 'border-state-warning/30 bg-state-warning-bg text-state-warning'
                    : 'border-state-info/30 bg-state-info-bg text-state-info'
              }`}
            >
              {status.label}
            </span>
          </div>
          <p className="text-xs leading-relaxed text-surface-600">{status.description}</p>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setAnalyticsConsent(true)}
              aria-pressed={isGranted}
              className={`inline-flex min-h-[44px] items-center justify-center rounded-lg px-4 py-2 text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                isGranted
                  ? 'bg-primary-fill text-fg-on-primary'
                  : 'border border-surface-300 bg-surface-100 text-surface-900 hover:bg-surface-200'
              }`}
            >
              Allow analytics
            </button>
            <button
              type="button"
              onClick={() => setAnalyticsConsent(false)}
              aria-pressed={consent === 'denied'}
              className={`inline-flex min-h-[44px] items-center justify-center rounded-lg px-4 py-2 text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                consent === 'denied'
                  ? 'bg-primary-fill text-fg-on-primary'
                  : 'border border-surface-300 bg-surface-100 text-surface-900 hover:bg-surface-200'
              }`}
            >
              Revoke / Keep off
            </button>
          </div>
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            className="inline-flex min-h-[44px] items-center justify-center rounded-lg px-3 py-2 text-xs font-semibold text-surface-700 hover:bg-surface-200 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            Done
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
};
