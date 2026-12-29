/**
 * ============================================================
 * FILE: src/pages/CommercialSuccessPage.tsx
 * PURPOSE:
 *   Public post-payment success page mounted at /commercial/success under
 *   PublicLayout. Receives PayFast return parameters (or direct entitlement
 *   query parameters), confirms order fulfillment, and lets the buyer
 *   download their cryptographically sealed PDF dossier immediately.
 *
 * RESPONSIBILITIES:
 *   - Parse direct entitlement params (?token=&sealId=&shortCode=) or order
 *     reference params (?ref=&session_id=&m_payment_id=) from the URL.
 *   - Poll GET /api/commercial/orders/:reference/status until PAID when
 *     returning asynchronously from PayFast checkout.
 *   - Hydrate purchased dossier profile and display tier metadata via DOSSIER_TIERS.
 *   - Trigger sealed PDF download via GET /api/commercial/artifacts/:sealId/download.
 *   - Direct expired entitlement tokens to /support/report-recovery.
 *   - Provide public verification link (/verify/:sealId), contextual map return
 *     (/app/map?erf=...), guest /sign-up handoff with return state, and one-click
 *     R251 Tier 2 upgrade checkout for eligible Tier 1 orders.
 *
 * ARCHITECTURE ROLE:
 *   Public commercial return route mounted in src/App.tsx under PublicLayout.
 *
 * KEY ELEMENTS:
 *   - CommercialSuccessPage (exported React.FC)
 *
 * DEPENDENCIES:
 *   - react, react-router (Link, useSearchParams)
 *   - @/hooks/useRouteMeta
 *   - @/contexts/AuthContext (useAuth)
 *   - @/components/commercial/DossierTierComparisonTable (DOSSIER_TIERS, DossierProfile)
 *   - @/utils/apiConfig (resolveApiUrl)
 *   - @/utils/blobDownload (downloadBlob)
 *   - lucide-react
 *
 * DATA FLOW:
 *   Input: URL query parameters from PayFast return or direct link
 *   Output: Verified sealed PDF download, verification links, map/sign-up handoffs, and Tier 2 upgrade checkout
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Hydrated order profile, integrated useAuth, added post-purchase hub with
 *     contextual /app/map?erf= link, guest /sign-up handoff preserving return state, and
 *     one-click R251 Tier 1 -> Tier 2 upgrade checkout.
 *   - 2026-12-28: Forwarded orderRef query parameter into /support/report-recovery links on
 *     timeout and error states so fallback recovery pre-fills automatically.
 *   - 2026-12-26: Bounded PENDING order polling to 20 attempts (60s at 3s intervals),
 *     handled explicit FAILED/CANCELLED statuses immediately, and added delayed-confirmation
 *     recovery UI with manual Check again, /support/report-recovery, and /support links.
 *   - 2026-12-25: Prioritized high-entropy `session_id` query parameter ahead of
 *     `ref` and `m_payment_id` when polling GET /api/commercial/orders/:reference/status.
 *   - 2026-12-21: Created to mount /commercial/success return route.
 *
 * AI AGENT NOTES:
 *   - Use surface-*, primary-*, state-*, and focus-ring tokens only.
 *   - Never include internal governance markers in user-facing JSX copy.
 * ============================================================
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  ArrowRight,
  CheckCircle2,
  Download,
  MapPin,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  UserPlus,
  AlertCircle,
  Clock,
} from 'lucide-react';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { useAuth } from '@/contexts/AuthContext';
import {
  DOSSIER_TIERS,
  type DossierProfile,
} from '@/components/commercial/DossierTierComparisonTable';
import { resolveApiUrl } from '@/utils/apiConfig';
import { downloadBlob } from '@/utils/blobDownload';

interface OrderEntitlement {
  sealId: string;
  shortCode: string;
  entitlementToken: string;
  downloadUrl: string;
  erfNumber?: string;
  suburb?: string;
  profile?: DossierProfile;
}

export interface CommercialSuccessPageProps {
  onRedirect?: (url: string) => void;
}

function parseDossierProfile(raw: unknown): DossierProfile | undefined {
  return raw === 'TIER_2_FEASIBILITY' || raw === 'TIER_1_FACTUAL' ? raw : undefined;
}

const TIER_2_UPGRADE_DELTA_ZAR =
  DOSSIER_TIERS.TIER_2_FEASIBILITY.priceZar - DOSSIER_TIERS.TIER_1_FACTUAL.priceZar;

export const POLL_INTERVAL_MS = 3000;
export const MAX_POLL_ATTEMPTS = 20;

type PageStatus =
  | 'loading'
  | 'pending'
  | 'timed_out'
  | 'ready'
  | 'downloading'
  | 'downloaded'
  | 'error';

export const CommercialSuccessPage: React.FC<CommercialSuccessPageProps> = ({ onRedirect }) => {
  useRouteMeta({
    title: 'Payment complete — CapeWise GIS',
    description:
      'Your single-parcel feasibility dossier payment is complete. Download your cryptographically sealed PDF report immediately.',
  });

  const [searchParams] = useSearchParams();
  const { user } = useAuth();
  const [status, setStatus] = useState<PageStatus>('loading');
  const [entitlement, setEntitlement] = useState<OrderEntitlement | null>(null);
  const [errorMessage, setErrorMessage] = useState<string>('');
  const [isExpired, setIsExpired] = useState(false);
  const [upgradeLoading, setUpgradeLoading] = useState(false);
  const [upgradeError, setUpgradeError] = useState<string>('');
  const pollAttemptsRef = useRef(0);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const directToken = searchParams.get('token');
  const directSealId = searchParams.get('sealId');
  const directShortCode = searchParams.get('shortCode');
  const directProfile = parseDossierProfile(searchParams.get('profile'));
  const orderRef =
    searchParams.get('session_id') ||
    searchParams.get('ref') ||
    searchParams.get('m_payment_id') ||
    '';
  const recoveryPath = orderRef
    ? `/support/report-recovery?orderRef=${encodeURIComponent(orderRef)}`
    : '/support/report-recovery';
  const expiredRecoveryPath = entitlement?.sealId
    ? `/support/report-recovery?sealId=${encodeURIComponent(entitlement.sealId)}&reason=TOKEN_EXPIRED`
    : orderRef
      ? `/support/report-recovery?orderRef=${encodeURIComponent(orderRef)}&reason=TOKEN_EXPIRED`
      : '/support/report-recovery?reason=TOKEN_EXPIRED';

  const checkOrderStatus = useCallback(async (ref: string) => {
    if (!ref) {
      setStatus('ready');
      return;
    }

    try {
      const res = await fetch(resolveApiUrl(`/api/commercial/orders/${encodeURIComponent(ref)}/status`));
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.error || 'Could not confirm your order status yet.');
      }
      const data = await res.json();
      if (!isMountedRef.current) return;
      if (data?.status === 'PAID' && data?.sealId && data?.entitlementToken) {
        pollAttemptsRef.current = 0;
        const parsedProfile = parseDossierProfile(data.profile);
        setEntitlement({
          sealId: data.sealId,
          shortCode: data.shortCode || `CW-${String(data.sealId).slice(0, 8).toUpperCase()}`,
          entitlementToken: data.entitlementToken,
          downloadUrl:
            data.downloadUrl ||
            `/api/commercial/artifacts/${encodeURIComponent(data.sealId)}/download?token=${encodeURIComponent(data.entitlementToken)}`,
          erfNumber: data.erfNumber,
          suburb: data.suburb,
          ...(parsedProfile ? { profile: parsedProfile } : {}),
        });
        setStatus('ready');
      } else if (data?.status === 'FAILED' || data?.status === 'CANCELLED') {
        pollAttemptsRef.current = 0;
        setStatus('error');
        setErrorMessage(
          data.status === 'CANCELLED'
            ? 'This payment was cancelled and no dossier was issued. You can start a new checkout or contact support.'
            : 'This payment could not be completed and no dossier was issued. Please retry checkout or contact support.'
        );
      } else {
        pollAttemptsRef.current += 1;
        if (pollAttemptsRef.current >= MAX_POLL_ATTEMPTS) {
          setStatus('timed_out');
        } else {
          setStatus('pending');
        }
      }
    } catch (err: unknown) {
      if (!isMountedRef.current) return;
      setStatus('error');
      setErrorMessage(
        err instanceof Error && err.message
          ? err.message
          : 'Unable to verify payment status right now. Please retry.'
      );
    }
  }, []);

  const handleManualRecheck = useCallback(() => {
    pollAttemptsRef.current = 0;
    setErrorMessage('');
    void checkOrderStatus(orderRef);
  }, [checkOrderStatus, orderRef]);

  useEffect(() => {
    pollAttemptsRef.current = 0;
    if (directToken && directSealId) {
      setEntitlement({
        sealId: directSealId,
        shortCode: directShortCode || `CW-${directSealId.slice(0, 8).toUpperCase()}`,
        entitlementToken: directToken,
        downloadUrl: `/api/commercial/artifacts/${encodeURIComponent(directSealId)}/download?token=${encodeURIComponent(directToken)}`,
        ...(directProfile ? { profile: directProfile } : {}),
      });
      setStatus('ready');
      return;
    }

    if (orderRef) {
      void checkOrderStatus(orderRef);
    } else {
      setStatus('ready');
    }
  }, [directToken, directSealId, directShortCode, directProfile, orderRef, checkOrderStatus]);

  useEffect(() => {
    if (status !== 'pending' || !orderRef) return;
    const timer = window.setInterval(() => {
      void checkOrderStatus(orderRef);
    }, POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [status, orderRef, checkOrderStatus]);

  const handleDownload = async () => {
    if (!entitlement) return;
    setStatus('downloading');
    setErrorMessage('');
    setIsExpired(false);

    try {
      const response = await fetch(resolveApiUrl(entitlement.downloadUrl), {
        headers: { Accept: 'application/pdf, application/json' },
      });

      if (response.status === 403 || response.status === 401) {
        const body = await response.json().catch(() => ({}));
        setIsExpired(body?.code === 'TOKEN_EXPIRED' || body?.reason === 'TOKEN_EXPIRED');
        setStatus('error');
        setErrorMessage(
          body?.code === 'TOKEN_EXPIRED'
            ? 'Your 24-hour download link has expired. Request a fresh link on the Report Recovery page.'
            : body?.error || 'Your download token is invalid or expired.'
        );
        return;
      }

      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body?.error || `Download failed (${response.status})`);
      }

      const blob = await response.blob();
      downloadBlob(blob, `capewise-dossier-${entitlement.shortCode}.pdf`);
      setStatus('downloaded');
    } catch (err: unknown) {
      setStatus('error');
      setErrorMessage(
        err instanceof Error && err.message
          ? err.message
          : 'Unable to download your PDF dossier. Please try again.'
      );
    }
  };

  const trimmedErfNumber = entitlement?.erfNumber?.trim() || '';
  const mapReturnPath = trimmedErfNumber
    ? `/app/map?erf=${encodeURIComponent(trimmedErfNumber)}`
    : '/app/map';
  const purchasedTier = entitlement?.profile ? DOSSIER_TIERS[entitlement.profile] : null;
  const canUpgradeToTier2 = Boolean(
    entitlement && entitlement.profile === 'TIER_1_FACTUAL' && orderRef
  );

  const handleTier2Upgrade = async () => {
    if (!entitlement || !orderRef || upgradeLoading) return;
    setUpgradeLoading(true);
    setUpgradeError('');

    try {
      const cancelParams = new URLSearchParams();
      if (entitlement.erfNumber) cancelParams.set('erfNumber', entitlement.erfNumber);
      if (entitlement.suburb) cancelParams.set('suburb', entitlement.suburb);
      cancelParams.set('profile', 'TIER_2_FEASIBILITY');

      const payload: Record<string, string> = {
        profile: 'TIER_2_FEASIBILITY',
        erfNumber: entitlement.erfNumber || '',
        suburb: entitlement.suburb || '',
        priorOrderReference: orderRef,
        priorEntitlementToken: entitlement.entitlementToken,
        returnUrl: `${window.location.origin}/commercial/success`,
        cancelUrl: `${window.location.origin}/commercial/cancel?${cancelParams.toString()}`,
      };
      if (user?.email) {
        payload.buyerEmail = user.email;
      }

      const response = await fetch(resolveApiUrl('/api/commercial/checkout/snapshot'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(
          body?.error || `Could not start Tier 2 upgrade checkout (${response.status}).`
        );
      }

      const data = await response.json();
      if (!data?.checkoutUrl || typeof data.checkoutUrl !== 'string') {
        throw new Error('Upgrade checkout link was not returned. Please try again.');
      }

      if (onRedirect) {
        onRedirect(data.checkoutUrl);
      } else {
        window.location.assign(data.checkoutUrl);
      }
    } catch (err: unknown) {
      if (!isMountedRef.current) return;
      setUpgradeError(
        err instanceof Error && err.message
          ? err.message
          : 'Unable to start Tier 2 upgrade checkout right now. Please try again.'
      );
      setUpgradeLoading(false);
    }
  };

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
        <span className="text-surface-200">Payment Complete</span>
      </nav>

      <div className="max-w-2xl mx-auto space-y-8">
        <header className="space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-surface-900 border border-surface-700 text-state-success text-xs font-semibold tracking-wide uppercase">
            <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
            Order Confirmation
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-surface-50">
            Thank you for your purchase
          </h1>
          <p className="text-sm sm:text-base text-surface-300 leading-relaxed">
            Your City of Cape Town feasibility dossier is cryptographically sealed with a SHA-256
            fingerprint. Your download link remains active for 24 hours.
          </p>
        </header>

        {status === 'loading' && (
          <div
            role="status"
            aria-live="polite"
            className="rounded-xl border border-surface-800 bg-surface-900 p-6 flex items-center gap-3"
          >
            <RefreshCw className="w-5 h-5 text-primary-400 animate-spin shrink-0" aria-hidden="true" />
            <p className="text-sm text-surface-200">Checking your payment confirmation…</p>
          </div>
        )}

        {status === 'pending' && (
          <div
            role="status"
            aria-live="polite"
            className="rounded-xl border border-surface-700 bg-surface-900 p-6 space-y-4"
          >
            <div className="flex items-start gap-3">
              <Clock className="w-5 h-5 text-primary-400 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-surface-50">
                  Finalising your sealed PDF dossier
                </h2>
                <p className="text-sm text-surface-300">
                  We are waiting for PayFast payment confirmation to complete. This usually takes a
                  few seconds and refreshes automatically.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleManualRecheck}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-surface-700 bg-surface-800 px-4 text-sm font-semibold text-surface-100 hover:bg-surface-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <RefreshCw className="w-4 h-4" aria-hidden="true" />
              Check again
            </button>
          </div>
        )}

        {status === 'timed_out' && (
          <div
            role="status"
            aria-live="polite"
            className="rounded-xl border border-state-warning/40 bg-surface-900 p-6 space-y-4"
          >
            <div className="flex items-start gap-3">
              <Clock className="w-5 h-5 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-surface-50">
                  Payment confirmation is taking longer than expected
                </h2>
                <p className="text-sm text-surface-300 leading-relaxed">
                  Automatic checks paused after 60 seconds while we wait for payment confirmation.
                  If your payment succeeded, you can check again now or request a fresh download
                  link from Report Recovery.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={handleManualRecheck}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-primary-600 px-4 text-sm font-semibold text-surface-50 hover:bg-primary-500 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <RefreshCw className="w-4 h-4" aria-hidden="true" />
                Check again
              </button>
              <Link
                to={recoveryPath}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-surface-700 bg-surface-800 px-4 text-sm font-semibold text-surface-100 hover:bg-surface-700 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                Report Recovery
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </Link>
              <Link
                to="/support"
                className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-surface-800 bg-surface-950 px-4 text-sm font-semibold text-surface-200 hover:bg-surface-800 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                Contact Support
              </Link>
            </div>
          </div>
        )}

        {status === 'error' && (
          <div
            role="alert"
            className="rounded-xl border border-state-error/40 bg-state-error/10 p-6 space-y-4"
          >
            <div className="flex items-start gap-3">
              <AlertCircle className="w-5 h-5 text-state-error shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-surface-50">
                  {entitlement ? 'Download unavailable' : 'Payment confirmation unavailable'}
                </h2>
                <p className="text-sm text-surface-200">{errorMessage}</p>
              </div>
            </div>
            <div className="flex flex-wrap gap-3">
              {isExpired ? (
                <Link
                  to={expiredRecoveryPath}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-primary-600 px-4 text-sm font-semibold text-surface-50 hover:bg-primary-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  Go to Report Recovery
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </Link>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => (entitlement ? void handleDownload() : handleManualRecheck())}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-surface-700 bg-surface-800 px-4 text-sm font-semibold text-surface-100 hover:bg-surface-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    <RefreshCw className="w-4 h-4" aria-hidden="true" />
                    Try again
                  </button>
                  <Link
                    to={recoveryPath}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-surface-700 bg-surface-800 px-4 text-sm font-semibold text-surface-100 hover:bg-surface-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    Report Recovery
                  </Link>
                  <Link
                    to="/support"
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-surface-800 bg-surface-950 px-4 text-sm font-semibold text-surface-200 hover:bg-surface-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    Contact Support
                  </Link>
                </>
              )}
            </div>
          </div>
        )}

        {entitlement && (status === 'ready' || status === 'downloading' || status === 'downloaded') && (
          <>
            <section
              aria-label="Sealed dossier download"
              className="rounded-2xl border border-surface-700 bg-surface-900 p-6 sm:p-8 space-y-6"
            >
              <div className="flex items-start justify-between gap-4 flex-wrap">
                <div className="flex items-center gap-3 text-state-success">
                  <ShieldCheck className="w-6 h-6 shrink-0" aria-hidden="true" />
                  <div>
                    <h2 className="text-lg font-bold text-surface-50">
                      {status === 'downloaded' ? 'Dossier downloaded' : 'Your sealed PDF is ready'}
                    </h2>
                    {entitlement.erfNumber && (
                      <p className="text-xs text-surface-300">
                        Erf {entitlement.erfNumber}
                        {entitlement.suburb ? ` · ${entitlement.suburb}` : ''}
                      </p>
                    )}
                  </div>
                </div>
                {purchasedTier && (
                  <div className="inline-flex items-center rounded-full border border-surface-700 bg-surface-950 px-3 py-1 text-xs font-semibold text-primary-300">
                    {purchasedTier.shortLabel}
                  </div>
                )}
              </div>

              {purchasedTier && (
                <div className="rounded-xl border border-surface-800 bg-surface-950/60 px-4 py-3 text-xs text-surface-200">
                  <span className="text-surface-400">Purchased tier: </span>
                  <strong className="text-surface-50">{purchasedTier.title}</strong>
                </div>
              )}

              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 rounded-xl border border-surface-800 bg-surface-950/60 p-4 text-xs">
                <div>
                  <dt className="text-surface-400 uppercase font-mono">Verification Short Code</dt>
                  <dd className="mt-1 font-mono text-sm font-bold text-primary-400">
                    {entitlement.shortCode}
                  </dd>
                </div>
                <div>
                  <dt className="text-surface-400 uppercase font-mono">Seal ID (SHA-256)</dt>
                  <dd className="mt-1 font-mono text-xs text-surface-200 break-all">
                    {entitlement.sealId}
                  </dd>
                </div>
              </dl>

              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => void handleDownload()}
                  disabled={status === 'downloading'}
                  className="inline-flex min-h-[44px] flex-1 sm:flex-none items-center justify-center gap-2 rounded-xl bg-primary-600 px-6 py-3 text-sm font-bold text-surface-50 hover:bg-primary-500 disabled:opacity-50 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  {status === 'downloading' ? (
                    <RefreshCw className="w-4 h-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Download className="w-4 h-4" aria-hidden="true" />
                  )}
                  {status === 'downloading' ? 'Downloading PDF…' : 'Download Sealed PDF Dossier'}
                </button>

                <Link
                  to={`/verify/${encodeURIComponent(entitlement.sealId)}`}
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-surface-700 bg-surface-800 px-5 py-3 text-sm font-semibold text-surface-100 hover:bg-surface-700 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <ShieldCheck className="w-4 h-4 text-primary-400" aria-hidden="true" />
                  Verify seal publicly
                </Link>
              </div>
            </section>

            <section aria-label="Next steps" className="space-y-4">
              <h2 className="text-sm font-mono uppercase tracking-wider text-surface-300">
                What would you like to do next?
              </h2>

              {canUpgradeToTier2 && (
                <div className="rounded-2xl border border-primary-500/40 bg-surface-900 p-6 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
                    <div className="flex items-start gap-3 flex-1 min-w-0">
                      <Sparkles className="w-5 h-5 text-primary-400 shrink-0 mt-0.5" aria-hidden="true" />
                      <div className="space-y-1 min-w-0">
                        <h3 className="text-base font-bold text-surface-50">
                          Upgrade to {DOSSIER_TIERS.TIER_2_FEASIBILITY.title}
                        </h3>
                        <p className="text-sm text-surface-300 leading-relaxed">
                          {DOSSIER_TIERS.TIER_2_FEASIBILITY.summary}
                        </p>
                      </div>
                    </div>
                    <div className="sm:text-right shrink-0">
                      <div className="font-mono text-2xl font-extrabold text-primary-400">
                        R{TIER_2_UPGRADE_DELTA_ZAR}
                      </div>
                      <div className="text-xs text-surface-400">
                        R{DOSSIER_TIERS.TIER_2_FEASIBILITY.priceZar} minus R
                        {DOSSIER_TIERS.TIER_1_FACTUAL.priceZar} paid
                      </div>
                    </div>
                  </div>

                  {upgradeError && (
                    <div
                      role="alert"
                      className="rounded-xl border border-state-error/40 bg-state-error/10 px-4 py-3 text-sm text-surface-100 flex items-start gap-2"
                    >
                      <AlertCircle className="w-4 h-4 text-state-error shrink-0 mt-0.5" aria-hidden="true" />
                      <span>{upgradeError}</span>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={() => void handleTier2Upgrade()}
                      disabled={upgradeLoading}
                      className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-primary-600 px-5 py-3 text-sm font-bold text-surface-50 hover:bg-primary-500 disabled:opacity-50 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                    >
                      {upgradeLoading ? (
                        <RefreshCw className="w-4 h-4 animate-spin" aria-hidden="true" />
                      ) : (
                        <Sparkles className="w-4 h-4" aria-hidden="true" />
                      )}
                      {upgradeLoading
                        ? 'Starting Tier 2 checkout…'
                        : `Upgrade to Tier 2 for R${TIER_2_UPGRADE_DELTA_ZAR}`}
                    </button>
                    <span className="text-xs text-surface-400">
                      Same parcel · R{DOSSIER_TIERS.TIER_1_FACTUAL.priceZar} credit verified automatically
                    </span>
                  </div>
                </div>
              )}

              <div className={`grid grid-cols-1 ${!user ? 'sm:grid-cols-2' : ''} gap-4`}>
                <div className="rounded-2xl border border-surface-800 bg-surface-900 p-5 flex flex-col justify-between gap-4">
                  <div className="space-y-1.5">
                    <div className="inline-flex items-center gap-2 text-primary-400 text-xs font-semibold uppercase tracking-wide">
                      <MapPin className="w-4 h-4" aria-hidden="true" />
                      Interactive Map
                    </div>
                    <h3 className="text-base font-bold text-surface-50">
                      {trimmedErfNumber
                        ? `Inspect Erf ${trimmedErfNumber} on the map`
                        : 'Continue on the Cape Town Map'}
                    </h3>
                    <p className="text-sm text-surface-300 leading-relaxed">
                      Explore zoning overlays, neighbouring parcels, and municipal valuation bands
                      directly on the interactive map.
                    </p>
                  </div>
                  <div>
                    <Link
                      to={mapReturnPath}
                      className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-surface-700 bg-surface-800 px-4 py-2.5 text-sm font-semibold text-surface-100 hover:bg-surface-700 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                    >
                      {trimmedErfNumber ? `Open Erf ${trimmedErfNumber} on Map` : 'Open Cape Town Map'}
                      <ArrowRight className="w-4 h-4" aria-hidden="true" />
                    </Link>
                  </div>
                </div>

                {!user && (
                  <div className="rounded-2xl border border-surface-800 bg-surface-900 p-5 flex flex-col justify-between gap-4">
                    <div className="space-y-1.5">
                      <div className="inline-flex items-center gap-2 text-primary-400 text-xs font-semibold uppercase tracking-wide">
                        <UserPlus className="w-4 h-4" aria-hidden="true" />
                        Free Workspace Account
                      </div>
                      <h3 className="text-base font-bold text-surface-50">
                        Save parcels and build watchlists
                      </h3>
                      <p className="text-sm text-surface-300 leading-relaxed">
                        Create a free CapeWise account to bookmark properties, compare erven, and
                        return straight to this parcel on the map.
                      </p>
                    </div>
                    <div>
                      <Link
                        to="/sign-up"
                        state={{ from: mapReturnPath }}
                        className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-primary-600 px-4 py-2.5 text-sm font-bold text-surface-50 hover:bg-primary-500 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                      >
                        Create Free Account
                        <ArrowRight className="w-4 h-4" aria-hidden="true" />
                      </Link>
                    </div>
                  </div>
                )}
              </div>
            </section>
          </>
        )}

        {!entitlement && status === 'ready' && (
          <section className="rounded-2xl border border-surface-800 bg-surface-900 p-6 space-y-4">
            <h2 className="text-lg font-bold text-surface-50">
              Need to access a previously purchased dossier?
            </h2>
            <p className="text-sm text-surface-300 leading-relaxed">
              Your receipt email includes your seal code and direct download link. If your 24-hour
              download window has expired, you can request a fresh link at any time.
            </p>
            <div className="flex flex-wrap gap-3">
              <Link
                to="/support/report-recovery"
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-primary-600 px-5 py-2.5 text-sm font-bold text-surface-50 hover:bg-primary-500 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                Recover a report link
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </Link>
              <Link
                to="/app/map"
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-surface-700 bg-surface-800 px-5 py-2.5 text-sm font-semibold text-surface-100 hover:bg-surface-700 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                Open Cape Town Map
              </Link>
            </div>
          </section>
        )}
      </div>
    </div>
  );
};
