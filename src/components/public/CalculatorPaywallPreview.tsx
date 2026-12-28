/**
 * ============================================================
 * FILE: src/components/public/CalculatorPaywallPreview.tsx
 * PURPOSE:
 *   Reusable blurred-preview paywall card and one-click dossier checkout
 *   trigger for CapeWise's public statutory calculators (/zoning, /solar, /udz).
 *
 * RESPONSIBILITIES:
 *   - Render a visually blurred preview of gated statutory outputs
 *   - Expose a Sign-Up CTA (/sign-up) for unlocking the full interactive workspace
 *   - Expose one-click R199 (TIER_1_FACTUAL) and R450 (TIER_2_FEASIBILITY)
 *     triggers opening lazy-loaded CommercialSnapshotCheckoutModal with
 *     prefilled erfNumber and suburb
 *   - Maintain >=44px touch targets, semantic tokens, and keyboard focus rings
 *
 * ARCHITECTURE ROLE:
 *   Shared conversion surface across public statutory calculator pages under
 *   .public-editorial styling.
 *
 * KEY ELEMENTS:
 *   - CalculatorPaywallPreview (exported component)
 *   - CalculatorPaywallPreviewProps (interface)
 *
 * DEPENDENCIES:
 *   - react (lazy, Suspense, useState)
 *   - react-router (Link)
 *   - lucide-react
 *   - @/contexts/AuthContext (useAuth)
 *   - @/components/commercial/CommercialSnapshotCheckoutModal (lazy)
 *
 * DATA FLOW:
 *   Input: Gated preview rows, prefilled erfNumber/suburb, copy labels
 *   Output: Blurred teaser UI + lazy CommercialSnapshotCheckoutModal dialog
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for public statutory calculators suite (/zoning, /solar, /udz).
 *
 * AI AGENT NOTES:
 *   - CommercialSnapshotCheckoutModal MUST remain lazy-loaded so
 *     npm run qa:lazy-chunks preserves its standalone chunk boundary.
 *   - Never use raw hex, text-white, bg-white, slate-*, or zinc-* classes.
 * ============================================================
 */

import React, { lazy, Suspense, useState } from 'react';
import { Link } from 'react-router';
import { Lock, FileText, ArrowRight, ShieldCheck } from 'lucide-react';
import { useOptionalAuth } from '@/contexts/AuthContext';
import type { DossierProfile } from '@/components/commercial/DossierTierComparisonTable';

const CommercialSnapshotCheckoutModal = lazy(() =>
  import('@/components/commercial/CommercialSnapshotCheckoutModal').then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  }))
);

export interface BlurredPreviewRow {
  label: string;
  value: string;
  detail: string;
}

export interface CalculatorPaywallPreviewProps {
  heading: string;
  description: string;
  previewRows: readonly BlurredPreviewRow[];
  erfNumber?: string;
  suburb?: string;
  signUpLabel?: string;
  defaultProfile?: DossierProfile;
}

export const CalculatorPaywallPreview: React.FC<CalculatorPaywallPreviewProps> = ({
  heading,
  description,
  previewRows,
  erfNumber = '',
  suburb = '',
  signUpLabel = 'Create Free Account',
  defaultProfile = 'TIER_2_FEASIBILITY',
}) => {
  const auth = useOptionalAuth();
  const user = auth?.user ?? null;
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [selectedProfile, setSelectedProfile] = useState<DossierProfile>(defaultProfile);

  const openCheckout = (profile: DossierProfile) => {
    setSelectedProfile(profile);
    setCheckoutOpen(true);
  };

  return (
    <section
      aria-labelledby="paywall-preview-heading"
      className="relative overflow-hidden rounded-2xl border border-surface-800 bg-surface-900 p-6 sm:p-8 space-y-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-2 max-w-2xl">
          <div className="inline-flex items-center gap-2 rounded-full border border-primary-500/30 bg-primary-500/10 px-3 py-1 text-xs font-semibold uppercase tracking-wider text-primary-400">
            <Lock className="h-3.5 w-3.5" aria-hidden="true" />
            Full Breakdown Locked
          </div>
          <h2
            id="paywall-preview-heading"
            className="text-xl sm:text-2xl font-bold text-surface-50"
          >
            {heading}
          </h2>
          <p className="text-sm text-surface-300 leading-relaxed">{description}</p>
        </div>
      </div>

      {/* Visually blurred preview rows (decorative only; screen readers use the clear summary above) */}
      <div className="relative rounded-xl border border-surface-800 bg-surface-950/70 p-4 sm:p-5 overflow-hidden">
        <div
          aria-hidden="true"
          data-testid="blurred-paywall-preview"
          className="space-y-3 select-none pointer-events-none blur-sm opacity-65"
        >
          {previewRows.map((row) => (
            <div
              key={row.label}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-surface-800 bg-surface-900/90 px-4 py-3"
            >
              <div>
                <p className="text-sm font-semibold text-surface-100">{row.label}</p>
                <p className="text-xs text-surface-300">{row.detail}</p>
              </div>
              <span className="font-mono text-sm font-bold text-primary-400">{row.value}</span>
            </div>
          ))}
        </div>

        <div className="mt-5 flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-3 pt-4 border-t border-surface-800">
          <Link
            to="/sign-up"
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-primary-600 px-5 py-2.5 text-sm font-bold text-surface-50 hover:bg-primary-700 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            {signUpLabel}
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>

          <button
            type="button"
            onClick={() => openCheckout('TIER_1_FACTUAL')}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-surface-700 bg-surface-800 px-4 py-2.5 text-sm font-semibold text-surface-100 hover:bg-surface-700 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            <FileText className="h-4 w-4 text-primary-400" aria-hidden="true" />
            Order R199 Factual Snapshot
          </button>

          <button
            type="button"
            onClick={() => openCheckout('TIER_2_FEASIBILITY')}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-primary-500/40 bg-primary-500/10 px-4 py-2.5 text-sm font-semibold text-primary-300 hover:bg-primary-500/20 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            <ShieldCheck className="h-4 w-4 text-primary-400" aria-hidden="true" />
            Order R450 Full Feasibility Dossier
          </button>
        </div>

        {(erfNumber || suburb) && (
          <p className="mt-3 text-xs text-surface-300">
            Checkout prefills{' '}
            {erfNumber ? <span className="font-mono font-semibold text-surface-100">Erf {erfNumber}</span> : null}
            {erfNumber && suburb ? ' · ' : null}
            {suburb ? <span className="font-mono font-semibold text-surface-100">{suburb}</span> : null}
            {' '}with instant 24-hour sealed PDF delivery.
          </p>
        )}
      </div>

      {checkoutOpen && (
        <Suspense fallback={null}>
          <CommercialSnapshotCheckoutModal
            isOpen={checkoutOpen}
            onClose={() => setCheckoutOpen(false)}
            erfNumber={erfNumber}
            suburb={suburb}
            user={user}
            initialProfile={selectedProfile}
          />
        </Suspense>
      )}
    </section>
  );
};
