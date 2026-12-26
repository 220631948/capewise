/**
 * ============================================================
 * FILE: src/components/suburb/SuburbTermsOfUseModal.tsx
 * PURPOSE:
 *   Inline dismissible provenance and terms-of-use notice banner displayed
 *   above the Suburb Comparison Dashboard on first visit, disclosing City of
 *   Cape Town Open Data Portal source attribution and GV2025 roll terms.
 *
 * RESPONSIBILITIES:
 *   - Render non-blocking inline provenance notice banner using surface-* and primary-* tokens
 *   - Disclose data provenance (CoCT Open Data Portal, GV2025 roll, as-is disclaimer, Terms of Use link)
 *   - Persist and read dismissal state safely under `suburb-terms-acknowledged` in localStorage
 *   - Provide a WCAG AA dismiss button (visible focus ring, accessible label, 44px min touch target)
 *
 * ARCHITECTURE ROLE:
 *   Inline notice banner consumed by SuburbIndexPage.
 *   Replaces the legacy blocking AlertDialog modal gate.
 *
 * KEY ELEMENTS:
 *   - SuburbTermsOfUseBanner component (named & default export)
 *   - SuburbTermsOfUseBannerProps interface
 *   - SUBURB_TERMS_STORAGE_KEY, COCT_OPEN_DATA_PORTAL_URL, COCT_OPEN_DATA_TERMS_URL
 *   - readSuburbTermsAcknowledged, writeSuburbTermsAcknowledged helpers
 *
 * DEPENDENCIES:
 *   - react
 *   - lucide-react (Info, X)
 *
 * CHANGE NOTES:
 *   - 2026-12-25: Replaced blocking AlertDialog modal with an inline dismissible
 *     provenance banner and safe try/catch localStorage helpers under a single key
 *     (`suburb-terms-acknowledged`).
 *   - 2026-11-11: Initial creation per design doc docs/designs/suburb-comparison-dashboard.md
 *
 * AI AGENT NOTES:
 *   - Non-blocking inline notice (never hides SuburbTable)
 *   - Reads/writes `suburb-terms-acknowledged` with try/catch protection
 *   - Uses design tokens (surface-*, primary-*, focus-ring) only
 *   - WCAG AA: visible focus ring, min 44px touch target, accessible button label
 * ============================================================
 */

import * as React from 'react';
import { Info, X } from 'lucide-react';

export const SUBURB_TERMS_STORAGE_KEY = 'suburb-terms-acknowledged';
export const COCT_OPEN_DATA_PORTAL_URL =
  'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Valuations_Suburbs_for_2022_and_2025/FeatureServer';
export const COCT_OPEN_DATA_TERMS_URL =
  'https://www.capetown.gov.za/General/Terms-of-use-open-data';

export function readSuburbTermsAcknowledged(): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    const stored = localStorage.getItem(SUBURB_TERMS_STORAGE_KEY);
    if (!stored) return false;
    const parsed: unknown = JSON.parse(stored);
    return (
      typeof parsed === 'object' &&
      parsed !== null &&
      (parsed as { acknowledged?: unknown }).acknowledged === true
    );
  } catch {
    return false;
  }
}

export function writeSuburbTermsAcknowledged(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(
      SUBURB_TERMS_STORAGE_KEY,
      JSON.stringify({ acknowledged: true, acknowledgedAt: new Date().toISOString() }),
    );
  } catch {
    // Ignore storage quota or restricted-storage errors
  }
}

export interface SuburbTermsOfUseBannerProps {
  isOpen?: boolean;
  onDismiss?: () => void;
  onAcknowledge?: () => void;
}

export const SuburbTermsOfUseBanner: React.FC<SuburbTermsOfUseBannerProps> = ({
  isOpen = true,
  onDismiss,
  onAcknowledge,
}) => {
  if (!isOpen) return null;

  const handleDismiss = () => {
    writeSuburbTermsAcknowledged();
    onDismiss?.();
    onAcknowledge?.();
  };

  return (
    <section
      aria-label="Data Provenance & Terms of Use"
      className="rounded-xl border border-primary-200 dark:border-primary-800 bg-surface-100 dark:bg-surface-900 p-4 sm:p-5 text-sm text-surface-700 dark:text-surface-300 shadow-xs"
    >
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-start gap-3 min-w-0">
          <Info
            className="h-5 w-5 text-primary-600 dark:text-primary-400 shrink-0 mt-0.5"
            aria-hidden="true"
          />
          <div className="space-y-2 min-w-0">
            <h2 className="text-sm font-semibold text-surface-900 dark:text-surface-100">
              Data Provenance &amp; Terms of Use
            </h2>
            <p className="leading-relaxed">
              CapeWise displays property valuation data sourced from the{' '}
              <a
                href={COCT_OPEN_DATA_PORTAL_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="text-primary-600 dark:text-primary-400 underline hover:text-primary-500 dark:hover:text-primary-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-1 rounded"
              >
                City of Cape Town Open Data Portal
              </a>
              . All statistics are derived from the official General Valuation 2025 (GV2025)
              roll published by the City of Cape Town.
            </p>
            <p className="text-xs text-surface-600 dark:text-surface-400 leading-relaxed">
              Data is provided &ldquo;as-is&rdquo; without warranty of any kind. The City of Cape
              Town does not guarantee the accuracy or completeness of the data, and CapeWise is not
              the custodian of official municipal valuation records. Values reflect the published
              roll schedule rather than current market transactions.{' '}
              <a
                href={COCT_OPEN_DATA_TERMS_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="text-primary-600 dark:text-primary-400 underline hover:text-primary-500 dark:hover:text-primary-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-1 rounded whitespace-nowrap"
              >
                City of Cape Town Open Data Terms of Use
              </a>
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={handleDismiss}
          aria-label="Dismiss data provenance and terms notice"
          className="inline-flex items-center justify-center gap-1.5 min-h-[44px] min-w-[44px] px-3 rounded-lg border border-surface-200 dark:border-surface-700 bg-surface-50 dark:bg-surface-800 text-xs font-medium text-surface-700 dark:text-surface-200 hover:bg-surface-200 dark:hover:bg-surface-700 transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2"
        >
          <span>Dismiss</span>
          <X className="h-4 w-4 shrink-0" aria-hidden="true" />
        </button>
      </div>
    </section>
  );
};

export default SuburbTermsOfUseBanner;