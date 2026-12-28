/**
 * ============================================================
 * FILE: src/pages/CommercialCancelPage.tsx
 * PURPOSE:
 *   Public payment cancellation page mounted at /commercial/cancel under
 *   PublicLayout. Reassures buyers that no payment was taken and offers a
 *   direct retry flow into CommercialSnapshotCheckoutModal.
 *
 * RESPONSIBILITIES:
 *   - Confirm clearly that checkout was cancelled with zero charge.
 *   - Allow immediate retry of self-serve checkout with any erfNumber/suburb
 *     carried in query parameters.
 *   - Provide navigation back to the map and home page (no dead ends).
 *
 * ARCHITECTURE ROLE:
 *   Public commercial cancel return route mounted in src/App.tsx under PublicLayout.
 *
 * KEY ELEMENTS:
 *   - CommercialCancelPage (exported React.FC)
 *
 * DEPENDENCIES:
 *   - react, react-router (Link, useSearchParams)
 *   - @/hooks/useRouteMeta
 *   - @/contexts/AuthContext (useAuth)
 *   - @/components/commercial/CommercialSnapshotCheckoutModal (lazy)
 *   - lucide-react
 *
 * DATA FLOW:
 *   Input: Optional ?erfNumber=&suburb=&profile= query params from PayFast cancel_url
 *   Output: Retry modal launch or navigation back to /app/map or /
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Parsed and validated profile query param (TIER_1_FACTUAL | TIER_2_FEASIBILITY),
 *     displayed selected tier in parcel summary card, and passed initialProfile to retry modal.
 *   - 2026-12-21: Created to mount /commercial/cancel return route.
 *
 * AI AGENT NOTES:
 *   - Use surface-*, primary-*, state-*, and focus-ring tokens only.
 *   - Never include internal governance markers in user-facing JSX copy.
 * ============================================================
 */

import React, { lazy, Suspense, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ArrowRight, CreditCard, RotateCcw, XCircle } from 'lucide-react';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { useAuth } from '@/contexts/AuthContext';
import { resolveApiUrl } from '@/utils/apiConfig';
import {
  DOSSIER_TIERS,
  type DossierProfile,
} from '@/components/commercial/DossierTierComparisonTable';

function parseDossierProfile(raw: string | null): DossierProfile {
  return raw === 'TIER_2_FEASIBILITY' || raw === 'TIER_1_FACTUAL' ? raw : 'TIER_1_FACTUAL';
}

const CommercialSnapshotCheckoutModal = lazy(() =>
  import('@/components/commercial/CommercialSnapshotCheckoutModal').then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  }))
);

export const CommercialCancelPage: React.FC = () => {
  useRouteMeta({
    title: 'Checkout cancelled — CapeWise GIS',
    description:
      'Your PayFast checkout session was cancelled and no charge was made. Retry your single-parcel dossier purchase or return to the Cape Town map.',
  });

  const [searchParams] = useSearchParams();
  const { user } = useAuth();
  const [checkoutOpen, setCheckoutOpen] = useState(false);

  const erfNumber = searchParams.get('erfNumber') || '';
  const suburb = searchParams.get('suburb') || '';
  const rawProfile = searchParams.get('profile');
  const selectedProfile = parseDossierProfile(rawProfile);
  const selectedTier = DOSSIER_TIERS[selectedProfile];
  const leaseRef = searchParams.get('leaseRef') || searchParams.get('ref') || '';

  useEffect(() => {
    if (!leaseRef) return;
    const controller = new AbortController();
    void fetch(resolveApiUrl('/api/commercial/checkout/cancel'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reference: leaseRef }),
      signal: controller.signal,
    }).catch(() => {
      // Best-effort lease release; server also expires leases lazily after 30 minutes
    });
    return () => {
      controller.abort();
    };
  }, [leaseRef]);

  return (
    <div className="public-editorial min-h-screen bg-surface-950 text-surface-100 py-12 px-4 sm:px-6 lg:px-8">
      <nav
        aria-label="Breadcrumb"
        className="mb-8 max-w-2xl mx-auto flex items-center gap-2 text-xs font-mono text-surface-200 uppercase tracking-wider"
      >
        <Link
          to="/"
          className="inline-flex min-h-[44px] items-center gap-1 hover:text-surface-50 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
        >
          <ArrowRight className="w-3 h-3 rotate-180" aria-hidden="true" /> Home
        </Link>
        <span aria-hidden="true">&rsaquo;</span>
        <span className="text-surface-200">Checkout Cancelled</span>
      </nav>

      <div className="max-w-2xl mx-auto space-y-8">
        <header className="space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-surface-900 border border-surface-700 text-state-warning text-xs font-semibold tracking-wide uppercase">
            <XCircle className="w-4 h-4" aria-hidden="true" />
            Payment Cancelled
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-surface-50">
            Your checkout was cancelled
          </h1>
          <p className="text-sm sm:text-base text-surface-300 leading-relaxed">
            No payment has been charged to your account. You can retry checkout for your City of
            Cape Town feasibility dossier whenever you are ready, or return to the interactive map.
          </p>
        </header>

        <section className="rounded-2xl border border-surface-800 bg-surface-900 p-6 sm:p-8 space-y-5">
          {(erfNumber || rawProfile) && (
            <div className="rounded-xl border border-surface-800 bg-surface-950/60 p-4 text-sm text-surface-200 space-y-1">
              {erfNumber && (
                <div>
                  <span className="text-surface-400">Selected parcel: </span>
                  <strong className="text-surface-50">Erf {erfNumber}</strong>
                  {suburb ? <span className="text-surface-300"> · {suburb}</span> : null}
                </div>
              )}
              <div>
                <span className="text-surface-400">Selected tier: </span>
                <strong className="text-surface-50">{selectedTier.shortLabel}</strong>
                <span className="text-surface-300"> · {selectedTier.title}</span>
              </div>
            </div>
          )}

          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => setCheckoutOpen(true)}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-primary-600 px-6 py-3 text-sm font-bold text-surface-50 hover:bg-primary-500 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <RotateCcw className="w-4 h-4" aria-hidden="true" />
              Retry checkout
            </button>

            <Link
              to="/app/map"
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-surface-700 bg-surface-800 px-5 py-3 text-sm font-semibold text-surface-100 hover:bg-surface-700 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <CreditCard className="w-4 h-4 text-primary-400" aria-hidden="true" />
              Return to Map
            </Link>

            <Link
              to="/"
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-surface-800 bg-surface-950 px-5 py-3 text-sm font-semibold text-surface-200 hover:bg-surface-800 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Back to Home
            </Link>
          </div>
        </section>
      </div>

      {checkoutOpen && (
        <Suspense fallback={null}>
          <CommercialSnapshotCheckoutModal
            isOpen={checkoutOpen}
            onClose={() => setCheckoutOpen(false)}
            user={user}
            erfNumber={erfNumber}
            suburb={suburb}
            initialProfile={selectedProfile}
          />
        </Suspense>
      )}
    </div>
  );
};
