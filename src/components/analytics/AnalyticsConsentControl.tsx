/**
 * ============================================================
 * FILE: src/components/analytics/AnalyticsConsentControl.tsx
 * PURPOSE:
 *   Reusable POPIA-aligned product analytics consent control accessible to
 *   anonymous public visitors (PublicLayout footer, PrivacyPage) and signed-in
 *   standard_user / admin accounts (ProfilePage).
 *
 * RESPONSIBILITIES:
 *   - Reflect current consent state (denied by default) and sync across surfaces
 *     via subscribeAnalyticsConsent().
 *   - Toggle client-side first-party funnel beacons and optional GA4 forwarding
 *     through setAnalyticsConsent().
 *   - Render accurate status messaging distinguishing denied, first-party-only,
 *     and first-party + GA4 forwarding modes.
 *
 * ARCHITECTURE ROLE:
 *   Lightweight, zero-Radix UI control safe to mount inside PublicLayout
 *   without expanding the eager landing bundle. Uses CapeWise semantic tokens
 *   exclusively (surface-*, primary-*, state-*, focus-ring).
 *
 * KEY ELEMENTS:
 *   - AnalyticsConsentControl (exported functional component)
 *   - AnalyticsConsentControlProps
 *
 * DEPENDENCIES:
 *   - react (useEffect, useId, useState)
 *   - @/services/analytics/ga4AnalyticsHelper
 *   - @/types/analytics (AnalyticsConsentState)
 *
 * DATA FLOW:
 *   Input: user toggle click, localStorage consent state
 *   Output: persisted AnalyticsConsentState via setAnalyticsConsent()
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created to expose public and standard_user POPIA consent
 *     controls outside admin-only TenantSettingsPage.
 *
 * AI AGENT NOTES:
 *   - Never use raw color palettes (white, black, slate-*, zinc-*, indigo-*).
 *   - Keep touch targets >= 44px for WCAG 2.2 AA compliance.
 * ============================================================
 */

import React, { useEffect, useId, useState } from 'react';
import {
  getAnalyticsConsent,
  isGa4Configured,
  setAnalyticsConsent,
  subscribeAnalyticsConsent,
} from '@/services/analytics/ga4AnalyticsHelper';
import type { AnalyticsConsentState } from '@/types/analytics';

export interface AnalyticsConsentControlProps {
  /** Compact inline control for footers; card layout for ProfilePage / PrivacyPage. */
  variant?: 'compact' | 'card';
  /** Surface styling context: public dark-editorial shell vs authenticated app shell. */
  surface?: 'public' | 'app';
  className?: string;
}

export function getAnalyticsConsentSummary(
  consent: AnalyticsConsentState,
  ga4Configured: boolean,
): { badge: string; tone: 'success' | 'info' | 'warning'; description: string } {
  if (consent !== 'granted') {
    return {
      badge: 'Off',
      tone: 'warning',
      description:
        'Analytics consent is off by default under POPIA. Client funnel events and optional GA4 reporting stay disabled until you opt in.',
    };
  }
  if (ga4Configured) {
    return {
      badge: 'Enabled',
      tone: 'success',
      description:
        'First-party conversion analytics and optional GA4 reporting are active for this browser. Parcel identifiers are hashed; no personal data is sent.',
    };
  }
  return {
    badge: 'First-party only',
    tone: 'info',
    description:
      'First-party conversion analytics are active for this browser. Optional GA4 reporting is not configured in this environment. No personal data is sent.',
  };
}

export const AnalyticsConsentControl: React.FC<AnalyticsConsentControlProps> = ({
  variant = 'card',
  surface = 'app',
  className = '',
}) => {
  const switchId = useId();
  const labelId = useId();
  const statusId = useId();
  const [consent, setConsent] = useState<AnalyticsConsentState>(() => getAnalyticsConsent());
  const ga4Configured = isGa4Configured();
  const isGranted = consent === 'granted';
  const summary = getAnalyticsConsentSummary(consent, ga4Configured);

  useEffect(() => {
    setConsent(getAnalyticsConsent());
    return subscribeAnalyticsConsent((next) => {
      setConsent(next);
    });
  }, []);

  const handleToggle = () => {
    const nextGranted = !isGranted;
    setAnalyticsConsent(nextGranted);
    setConsent(nextGranted ? 'granted' : 'denied');
  };

  if (variant === 'compact') {
    return (
      <div
        className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border border-surface-800 bg-surface-900/90 px-4 py-2.5 text-xs ${className}`}
        data-testid="public-analytics-consent"
      >
        <div className="flex flex-col gap-0.5">
          <label id={labelId} htmlFor={switchId} className="font-semibold text-surface-100 cursor-pointer">
            Product Analytics (POPIA)
          </label>
          <span className="text-[11px] text-surface-300">
            {isGranted
              ? ga4Configured
                ? 'Opted in: first-party funnel events & GA4 active (no personal data).'
                : 'Opted in: first-party funnel events active (no personal data).'
              : 'Off by default. Opt in to share anonymous product funnel metrics.'}
          </span>
        </div>
        <button
          id={switchId}
          type="button"
          aria-pressed={isGranted}
          aria-labelledby={`${labelId} ${statusId}`}
          onClick={handleToggle}
          className="inline-flex min-h-[44px] min-w-[44px] items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-surface-100 transition-colors hover:bg-surface-800/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface-950"
        >
          <span
            aria-hidden="true"
            className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
              isGranted ? 'bg-primary-600' : 'bg-surface-700'
            }`}
          >
            <span
              className={`inline-block h-4 w-4 rounded-full bg-surface-50 shadow transition-transform ${
                isGranted ? 'translate-x-4' : 'translate-x-0.5'
              }`}
            />
          </span>
          <span id={statusId}>{isGranted ? 'Analytics On' : 'Analytics Off'}</span>
        </button>
      </div>
    );
  }

  const isPublic = surface === 'public';
  const containerClasses = isPublic
    ? 'rounded-xl border border-surface-800 bg-surface-900 p-5 space-y-3'
    : 'rounded-xl border border-surface-200 bg-surface-50 p-5 space-y-3 shadow-sm';
  const headingClasses = isPublic
    ? 'text-sm font-semibold text-surface-50 cursor-pointer'
    : 'text-sm font-semibold text-surface-900 cursor-pointer';
  const bodyClasses = isPublic
    ? 'text-xs text-surface-300 leading-relaxed'
    : 'text-xs text-surface-600 leading-relaxed';
  const toggleButtonClasses = isPublic
    ? 'inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center gap-2.5 rounded-lg border border-surface-700 bg-surface-800/70 px-3 py-2 text-xs font-semibold text-surface-100 transition-colors hover:bg-surface-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface-900'
    : 'inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center gap-2.5 rounded-lg border border-surface-200 bg-surface-100 px-3 py-2 text-xs font-semibold text-surface-900 transition-colors hover:bg-surface-200/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface-50';
  const badgeClasses =
    summary.tone === 'success'
      ? 'border-state-success/30 bg-state-success-bg text-state-success'
      : summary.tone === 'warning'
        ? 'border-state-warning/30 bg-state-warning-bg text-state-warning'
        : 'border-state-info/30 bg-state-info-bg text-state-info';

  return (
    <div className={`${containerClasses} ${className}`} data-testid="analytics-consent-card">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <label id={labelId} htmlFor={switchId} className={headingClasses}>
              Product Analytics Consent (POPIA)
            </label>
            <span
              className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-bold uppercase ${badgeClasses}`}
            >
              {summary.badge}
            </span>
          </div>
          <p className={bodyClasses}>{summary.description}</p>
        </div>

        <button
          id={switchId}
          type="button"
          aria-pressed={isGranted}
          aria-labelledby={`${labelId} ${statusId}`}
          onClick={handleToggle}
          className={toggleButtonClasses}
        >
          <span
            aria-hidden="true"
            className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
              isGranted ? 'bg-primary-600' : isPublic ? 'bg-surface-600' : 'bg-surface-300'
            }`}
          >
            <span
              className={`inline-block h-4 w-4 rounded-full bg-surface-50 shadow transition-transform ${
                isGranted ? 'translate-x-4' : 'translate-x-0.5'
              }`}
            />
          </span>
          <span id={statusId}>{isGranted ? 'Enabled' : 'Disabled'}</span>
        </button>
      </div>
    </div>
  );
};
