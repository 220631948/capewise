/**
 * ============================================================
 * FILE: src/components/analytics/AnalyticsConsentControl.tsx
 * PURPOSE:
 *   Lightweight, POPIA-compliant analytics consent banner and
 *   preference controls accessible on both public and authenticated
 *   routes (for anonymous visitors, standard_user accounts, and admins)
 *   without requiring /app/settings.
 *
 * RESPONSIBILITIES:
 *   - Keep analytics denied by default until explicit user opt-in.
 *   - Render a non-blocking POPIA consent banner when consent is 'unknown'.
 *   - Provide an accessible preference trigger + dialog so any visitor
 *     can inspect live analytics status and grant or revoke consent at any time.
 *   - Synchronize state across all mounted surfaces via subscribeAnalyticsConsent().
 *
 * ARCHITECTURE ROLE:
 *   Shared analytics privacy UI mounted in App.tsx (banner), PublicLayout.tsx
 *   (footer control), AppLayout.tsx (account menu), and ProfilePage.tsx.
 *
 * KEY ELEMENTS:
 *   - useAnalyticsConsentState()
 *   - resolveAnalyticsStatusSummary()
 *   - AnalyticsConsentBanner
 *   - AnalyticsPreferencesTrigger
 *
 * DEPENDENCIES:
 *   - react, react-router (Link)
 *   - @/services/analytics/ga4AnalyticsHelper
 *   - @/types/analytics
 *
 * DATA FLOW:
 *   Input: live consent & configuration state from ga4AnalyticsHelper
 *   Output: user consent choice persisted via setAnalyticsConsent(boolean)
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created to give anonymous visitors and standard_user
 *     accounts POPIA-compliant opt-in/opt-out without admin /app/settings.
 *
 * AI AGENT NOTES:
 *   - Keep dependencies minimal (no Radix/heavy imports) so the eager
 *     landing bundle stays lean and passes qa:lazy-chunks.
 *   - Use design tokens only (surface-*, primary-*, state-*, focus-ring).
 * ============================================================
 */

import React, { lazy, Suspense, useSyncExternalStore, useState } from 'react';
import { Link } from 'react-router';
import {
  getAnalyticsConsent,
  isAnalyticsConfigured,
  isAnalyticsEnabled,
  setAnalyticsConsent,
  subscribeAnalyticsConsent,
} from '@/services/analytics/ga4AnalyticsHelper';
import type { AnalyticsConsentState } from '@/types/analytics';

const AnalyticsPreferencesDialog = lazy(() =>
  import('./AnalyticsPreferencesDialog').then((m) => ({
    default: m.AnalyticsPreferencesDialog,
  })),
);

export interface AnalyticsStatusSummary {
  label: string;
  tone: 'success' | 'warning' | 'info';
  description: string;
}

/**
 * Compute an honest, live status badge and description reflecting both
 * GA4 measurement configuration and the visitor's current consent state.
 */
export function resolveAnalyticsStatusSummary(
  consent: AnalyticsConsentState,
  configured: boolean = isAnalyticsConfigured(),
  enabled: boolean = isAnalyticsEnabled(),
): AnalyticsStatusSummary {
  if (!configured) {
    return {
      label: 'Not configured',
      tone: 'info',
      description:
        consent === 'granted'
          ? 'Consent is granted on this browser, but no GA4 measurement ID is configured in this environment so no events are sent.'
          : 'No GA4 measurement ID is configured in this environment, and analytics consent is off by default.',
    };
  }

  if (enabled && consent === 'granted') {
    return {
      label: 'Enabled',
      tone: 'success',
      description:
        'Consent is granted and GA4 measurement is active for this browser. Only scrubbed funnel events and quarterly hashed parcel references are sent.',
    };
  }

  if (consent === 'denied') {
    return {
      label: 'Disabled',
      tone: 'warning',
      description:
        'Consent is denied. Analytics stay off until you explicitly opt in.',
    };
  }

  return {
    label: 'Disabled',
    tone: 'warning',
    description:
      'Consent has not been granted yet (denied by default under POPIA). Analytics stay off until you opt in.',
  };
}

/** React hook subscribed to module-level analytics consent updates. */
export function useAnalyticsConsentState(): AnalyticsConsentState {
  return useSyncExternalStore(
    subscribeAnalyticsConsent,
    getAnalyticsConsent,
    () => 'unknown' as AnalyticsConsentState,
  );
}

/**
 * Non-blocking POPIA analytics consent banner shown only while consent
 * is 'unknown' (denied by default until the visitor makes a choice).
 */
export const AnalyticsConsentBanner: React.FC = () => {
  const consent = useAnalyticsConsentState();

  if (consent !== 'unknown') {
    return null;
  }

  return (
    <div
      role="region"
      aria-label="Analytics consent"
      data-testid="analytics-consent-banner"
      className="fixed bottom-4 left-4 right-4 sm:right-auto sm:max-w-md z-40 rounded-xl border border-surface-300 bg-surface-50 p-4 text-surface-900 shadow-2xl"
    >
      <div className="space-y-3">
        <div className="space-y-1">
          <p className="text-xs font-semibold uppercase tracking-wider font-mono text-primary-600 dark:text-primary-400">
            Privacy &amp; Analytics (POPIA)
          </p>
          <p className="text-xs leading-relaxed text-surface-700">
            CapeWise keeps usage analytics off by default. Allow optional, privacy-scrubbed
            analytics to help us improve property lookup and dossier checkout. No erf numbers,
            addresses, emails, or coordinates are ever sent.{' '}
            <Link
              to="/privacy"
              className="font-semibold text-primary-600 dark:text-primary-400 underline underline-offset-2 hover:text-primary-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] rounded-xs"
            >
              Privacy policy
            </Link>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setAnalyticsConsent(true)}
            className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-primary-fill px-4 py-2 text-xs font-semibold text-fg-on-primary hover:bg-primary-fill-hover transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            Allow analytics
          </button>
          <button
            type="button"
            onClick={() => setAnalyticsConsent(false)}
            className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-surface-300 bg-surface-100 px-4 py-2 text-xs font-semibold text-surface-800 hover:bg-surface-200 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            Decline
          </button>
        </div>
      </div>
    </div>
  );
};

export interface AnalyticsPreferencesTriggerProps {
  /** Visual variant to match public footer links or authenticated cards. */
  variant?: 'footer-link' | 'button';
  className?: string;
}

/**
 * Accessible trigger + lightweight modal dialog allowing any visitor
 * (anonymous guest, standard_user, or admin) to review and toggle
 * analytics consent at any time.
 */
export const AnalyticsPreferencesTrigger: React.FC<AnalyticsPreferencesTriggerProps> = ({
  variant = 'footer-link',
  className,
}) => {
  const [open, setOpen] = useState(false);

  const triggerClasses =
    variant === 'footer-link'
      ? 'inline-flex min-h-[36px] py-1.5 px-2.5 items-center rounded text-xs font-bold text-surface-200 uppercase tracking-wider font-mono hover:text-surface-50 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]'
      : 'inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-surface-300 bg-surface-100 px-4 py-2 text-sm font-medium text-surface-900 hover:bg-surface-200 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring';

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-expanded={open}
        data-testid="analytics-preferences-trigger"
        className={className ? `${triggerClasses} ${className}` : triggerClasses}
      >
        Analytics Preferences
      </button>

      {open && (
        <Suspense fallback={null}>
          <AnalyticsPreferencesDialog open={open} onOpenChange={setOpen} />
        </Suspense>
      )}
    </>
  );
};
