/**
 * ============================================================
 * FILE: src/components/layout/TelemetryConsentBanner.tsx
 * PURPOSE:
 *   Non-blocking, keyboard-accessible public telemetry consent banner
 *   rendered across public and application routes while consent is
 *   unset ('unknown'). Defaults to denied (POPIA posture) and lets
 *   visitors accept or decline optional analytics (GA4) and browser
 *   diagnostics (Sentry) in one click.
 *
 * RESPONSIBILITIES:
 *   - Render only when telemetry consent is 'unknown'
 *   - Sync state bidirectionally with telemetryConsent store
 *   - Never block map interaction or cause layout shift (fixed, no backdrop)
 *   - Provide WCAG 2.2 AA keyboard-accessible Accept / Decline controls
 *     and a link to the Privacy Policy (/privacy)
 *
 * ARCHITECTURE ROLE:
 *   Global non-blocking banner mounted inside BrowserRouter in src/App.tsx.
 *
 * KEY ELEMENTS:
 *   - TelemetryConsentBanner (exported functional component)
 *
 * DEPENDENCIES:
 *   - react, react-router (Link)
 *   - lucide-react (ShieldCheck)
 *   - @/components/ui/Button
 *   - @/services/analytics/telemetryConsent
 *
 * DATA FLOW:
 *   Input: shared telemetryConsent state ('unknown' | 'granted' | 'denied')
 *   Output: setTelemetryConsent(true | false) on user decision
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created public consent banner to gate GA4 and browser
 *     Sentry behind explicit opt-in without blocking map interaction or CLS.
 *
 * AI AGENT NOTES:
 *   - Uses semantic theme tokens (bg-elevated, text-fg-primary, text-fg-secondary,
 *     border-border-default) so contrast holds across light, dark, and .public-editorial.
 *   - Do not add a modal backdrop or focus trap; keep map interaction unblocked.
 * ============================================================
 */

import React, { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import {
  getTelemetryConsent,
  setTelemetryConsent,
  subscribeTelemetryConsent,
} from '@/services/analytics/telemetryConsent';
import type { AnalyticsConsentState } from '@/types/analytics';

export const TelemetryConsentBanner: React.FC = () => {
  const [consent, setConsent] = useState<AnalyticsConsentState>(() =>
    getTelemetryConsent()
  );

  useEffect(() => {
    setConsent(getTelemetryConsent());
    return subscribeTelemetryConsent((next) => {
      setConsent(next);
    });
  }, []);

  if (consent !== 'unknown') {
    return null;
  }

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex justify-center px-4 sm:justify-end sm:px-6">
      <section
        aria-label="Privacy and telemetry preferences"
        data-testid="telemetry-consent-banner"
        className="pointer-events-auto w-full max-w-md rounded-xl border border-border-default bg-elevated p-4 text-fg-primary shadow-elevation-3 backdrop-blur-md"
      >
        <div className="flex items-start gap-3">
          <div
            aria-hidden="true"
            className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-muted text-primary-600 dark:text-primary-400"
          >
            <ShieldCheck className="h-4 w-4" />
          </div>
          <div className="min-w-0 flex-1 space-y-2">
            <h2 className="text-sm font-semibold text-fg-primary">
              Optional analytics &amp; diagnostics
            </h2>
            <p className="text-xs leading-relaxed text-fg-secondary">
              Optional product analytics (GA4) and browser error diagnostics are off by default.
              Accept to help us improve CapeWise, or decline to continue with zero third-party
              telemetry.{' '}
              <Link
                to="/privacy"
                className="inline-prose-link font-medium underline underline-offset-4"
              >
                Privacy Policy
              </Link>
            </p>
            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setTelemetryConsent(false)}
                className="min-h-[44px] px-4 text-xs font-semibold"
              >
                Decline
              </Button>
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={() => setTelemetryConsent(true)}
                className="min-h-[44px] px-4 text-xs font-semibold"
              >
                Accept
              </Button>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};
