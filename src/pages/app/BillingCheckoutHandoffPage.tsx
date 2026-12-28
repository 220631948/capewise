/**
 * ============================================================
 * FILE: src/pages/app/BillingCheckoutHandoffPage.tsx
 * PURPOSE:
 *   Dedicated, distraction-free post-auth checkout handoff page
 *   mounted at /app/billing/checkout. Presents the chosen paid
 *   workspace tier, seat and export quotas, and 15% SA VAT breakdown
 *   before the billing administrator explicitly launches PayFast
 *   checkout (or skips to /app/map).
 *
 * RESPONSIBILITIES:
 *   - Gate checkout actions behind canManageBilling + manage_billing permission
 *   - Validate requested plan ID strictly via isPaidPlanTier + getPlanDefinition
 *   - Fetch live subscription and seat usage from GET /api/billing/subscription
 *   - Display canonical monthly ZAR pricing and 15% SA VAT breakdown via calculateVatBreakdownZar
 *   - Launch POST /api/billing/create-checkout-session (or /api/billing/subscription/change-plan
 *     for active paid plans) only on explicit user click, clearing stored plan intent
 *   - Handle PSP_NOT_CONFIGURED errors consistently with BillingPlansTab.tsx
 *   - Clear stored plan intent when skipping to /app/map, visiting billing settings,
 *     encountering an already-active tier, or lacking billing permissions
 *
 * ARCHITECTURE ROLE:
 *   Protected workspace subroute (/app/billing/checkout) complementing
 *   TenantSettingsPage (/app/settings?tab=billing), which remains the canonical
 *   surface for invoices, VAT receipts, cancellation, and ongoing management.
 *
 * KEY ELEMENTS:
 *   - BillingCheckoutHandoffPage (exported React.FC)
 *   - BillingCheckoutHandoffPageProps
 *
 * DEPENDENCIES:
 *   - react, react-router (Link, useNavigate, useSearchParams)
 *   - lucide-react
 *   - @/hooks/useRouteMeta (useRouteMeta)
 *   - @/contexts/AuthContext (useOptionalAuth)
 *   - @/lib/firebase (auth)
 *   - @/lib/roles (canManageBilling)
 *   - @/services/billing/planCatalog (calculateVatBreakdownZar, getPlanDefinition, PaidPlanTier)
 *   - @/utils/planIntent (clearPendingPlanIntent, resolvePendingPlanIntent)
 *   - @/utils/formatters (formatZar)
 *   - @/components/ui/Button, @/components/ui/InlineAlert, @/components/ui/useToast
 *
 * DATA FLOW:
 *   Input: URL ?plan=<tier> or sessionStorage plan intent + GET /api/billing/subscription
 *   Output: Explicit PayFast redirect, in-place plan change, or skip to /app/map
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Added useRouteMeta({ title: 'Billing Checkout — CapeWise GIS' }) for WCAG 2.2 SC 2.4.2 coverage.
 *   - 2026-12-28: Initial implementation for dedicated post-auth checkout handoff.
 *
 * AI AGENT NOTES:
 *   - Never auto-redirect to PayFast without an explicit user click.
 *   - Never trust client-supplied prices or quotas; always read from PLAN_CATALOG.
 *   - Authenticated /app/* surface: never use surface-950, raw hex, or banned color families.
 * ============================================================
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  CreditCard,
  FileText,
  Map,
  RefreshCw,
  Settings,
  ShieldAlert,
  Users,
} from 'lucide-react';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { useOptionalAuth } from '@/contexts/AuthContext';
import { auth } from '@/lib/firebase';
import { canManageBilling } from '@/lib/roles';
import {
  calculateVatBreakdownZar,
  getPlanDefinition,
  type PaidPlanTier,
} from '@/services/billing/planCatalog';
import type { SubscriptionSnapshot } from '@/components/settings/BillingPlansTab';
import {
  clearPendingPlanIntent,
  resolvePendingPlanIntent,
} from '@/utils/planIntent';
import { formatZar } from '@/utils/formatters';
import { Button } from '@/components/ui/Button';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { useToast } from '@/components/ui/useToast';

const ZAR_EXACT_OPTIONS = {
  spaceAfterSymbol: false,
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
} as const;

const ZAR_WHOLE_OPTIONS = {
  spaceAfterSymbol: false,
  maximumFractionDigits: 2,
  omitWholeDecimals: true,
} as const;

const PSP_NOT_CONFIGURED_MESSAGE =
  'PayFast merchant credentials are not configured on this server yet. Contact your platform administrator to enable live checkout.';

export interface BillingCheckoutHandoffPageProps {
  /** Optional auth override for isolated unit testing. */
  authOverride?: {
    user: { uid: string; email?: string | null } | null;
    role: string | null;
    hasPermission?: (permission: string) => boolean;
  };
  /** Optional ID token resolver override for unit testing. */
  getIdTokenOverride?: () => Promise<string>;
  /** Optional external redirect override for unit testing (defaults to window.location.assign). */
  redirectToCheckoutOverride?: (url: string) => void;
}

export const BillingCheckoutHandoffPage: React.FC<BillingCheckoutHandoffPageProps> = ({
  authOverride,
  getIdTokenOverride,
  redirectToCheckoutOverride,
}) => {
  useRouteMeta({ title: 'Billing Checkout — CapeWise GIS' });

  const authContext = useOptionalAuth();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { toast } = useToast();

  const user = authOverride ? authOverride.user : (authContext?.user ?? null);
  const role = authOverride
    ? authOverride.role
    : ((authContext?.claims?.role as string | undefined) ?? authContext?.role ?? null);
  const hasPermission = authOverride ? authOverride.hasPermission : authContext?.hasPermission;

  const hasBillingAccess = Boolean(
    user &&
      canManageBilling(role) &&
      typeof hasPermission === 'function' &&
      hasPermission('manage_billing'),
  );

  const requestedPlanId: PaidPlanTier | null = useMemo(
    () => resolvePendingPlanIntent(searchParams, { persistUrlIntent: false }),
    [searchParams],
  );
  const selectedPlan = useMemo(
    () => (requestedPlanId ? getPlanDefinition(requestedPlanId) : null),
    [requestedPlanId],
  );

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [subscription, setSubscription] = useState<SubscriptionSnapshot | null>(null);
  const [seatUsage, setSeatUsage] = useState<{ currentUsers: number; maxUsers: number }>({
    currentUsers: 1,
    maxUsers: 2,
  });
  const [pspConfigured, setPspConfigured] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [completedMessage, setCompletedMessage] = useState<string | null>(null);

  const resolveAuthHeaders = useCallback(async () => {
    if (getIdTokenOverride) {
      const token = await getIdTokenOverride();
      return { Authorization: `Bearer ${token}` };
    }
    const currentUser = auth.currentUser;
    if (!currentUser) {
      throw new Error('Authentication required to load workspace billing details.');
    }
    const idToken = await currentUser.getIdToken();
    return { Authorization: `Bearer ${idToken}` };
  }, [getIdTokenOverride]);

  const loadSubscription = useCallback(async () => {
    if (!hasBillingAccess || !selectedPlan) {
      setLoading(false);
      return;
    }

    setLoading(true);
    setLoadError(null);
    try {
      const headers = await resolveAuthHeaders();
      const res = await fetch('/api/billing/subscription', { headers });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(payload?.error || 'Failed to load workspace subscription.');
      }

      if (payload.subscription) {
        setSubscription(payload.subscription);
      }
      if (payload.seatUsage) {
        setSeatUsage(payload.seatUsage);
      }
      if (typeof payload.pspConfigured === 'boolean') {
        setPspConfigured(payload.pspConfigured);
      }
    } catch (err: unknown) {
      setLoadError(
        err instanceof Error && err.message
          ? err.message
          : 'Unable to retrieve workspace subscription details.',
      );
    } finally {
      setLoading(false);
    }
  }, [hasBillingAccess, selectedPlan, resolveAuthHeaders]);

  useEffect(() => {
    void loadSubscription();
  }, [loadSubscription]);

  const isAlreadyActiveTier = Boolean(
    selectedPlan &&
      subscription &&
      subscription.planId === selectedPlan.id &&
      subscription.status === 'active',
  );

  // Clear stored plan intent automatically when the user lacks billing access,
  // has no valid paid plan selected, or is already active on the requested tier.
  useEffect(() => {
    if (!hasBillingAccess || !selectedPlan || isAlreadyActiveTier) {
      clearPendingPlanIntent();
    }
  }, [hasBillingAccess, selectedPlan, isAlreadyActiveTier]);

  const handleSkipToMap = () => {
    clearPendingPlanIntent();
    navigate('/app/map');
  };

  const handleOpenBillingSettings = () => {
    clearPendingPlanIntent();
    navigate('/app/settings?tab=billing');
  };

  const handleLaunchCheckout = async () => {
    if (!selectedPlan || !requestedPlanId || !hasBillingAccess) return;

    const isPaidToPaid = Boolean(
      subscription && subscription.planId !== 'free' && subscription.status === 'active',
    );

    clearPendingPlanIntent();
    setCheckoutError(null);
    setSubmitting(true);

    try {
      const headers = await resolveAuthHeaders();
      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      const endpoint = isPaidToPaid
        ? '/api/billing/subscription/change-plan'
        : '/api/billing/create-checkout-session';

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...headers,
        },
        body: JSON.stringify({
          planId: requestedPlanId,
          returnUrl: `${origin}/app/settings?tab=billing&billing=success`,
          cancelUrl: `${origin}/app/settings?tab=billing&billing=cancelled`,
        }),
      });

      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (payload?.code === 'PSP_NOT_CONFIGURED') {
          setCheckoutError(PSP_NOT_CONFIGURED_MESSAGE);
          return;
        }
        throw new Error(payload?.error || 'Unable to start PayFast checkout.');
      }

      if (payload?.mode === 'in_place' && payload?.subscription) {
        setSubscription(payload.subscription);
        const msg = payload.message || `Your workspace is now on the ${selectedPlan.name} plan.`;
        setCompletedMessage(msg);
        toast({
          title: payload.direction === 'downgrade' ? 'Plan Downgraded' : 'Plan Upgraded',
          description: msg,
          variant: 'success',
        });
        return;
      }

      if (payload?.checkoutUrl) {
        if (redirectToCheckoutOverride) {
          redirectToCheckoutOverride(payload.checkoutUrl);
        } else {
          window.location.assign(payload.checkoutUrl);
        }
      } else {
        throw new Error('Checkout session did not return a redirect URL.');
      }
    } catch (err: unknown) {
      setCheckoutError(
        err instanceof Error && err.message
          ? err.message
          : 'Failed to launch PayFast checkout.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  // 1. Non-admin permission notice
  if (!hasBillingAccess) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-10 sm:px-6">
        <section
          data-testid="checkout-permission-denied"
          role="alert"
          className="rounded-2xl border border-surface-200 bg-surface-50 p-6 sm:p-8 shadow-sm space-y-5"
        >
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-state-warning/15 text-state-warning">
              <ShieldAlert className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="space-y-1">
              <h1 className="font-display text-xl font-bold text-surface-900">
                Billing administrator access required
              </h1>
              <p className="text-sm leading-relaxed text-surface-600">
                Only workspace administrators with billing permissions can activate or modify a
                paid CapeWise subscription. Ask your workspace administrator to complete this
                upgrade in Settings &gt; Billing.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <Button type="button" onClick={handleSkipToMap} className="min-h-[44px]">
              <Map className="mr-2 h-4 w-4" aria-hidden="true" />
              Continue to Live Map
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={handleOpenBillingSettings}
              className="min-h-[44px]"
            >
              <Settings className="mr-2 h-4 w-4" aria-hidden="true" />
              Open Billing Settings
            </Button>
          </div>
        </section>
      </div>
    );
  }

  // 2. Missing or invalid paid plan tier
  if (!selectedPlan || !requestedPlanId) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-10 sm:px-6">
        <section
          data-testid="checkout-invalid-plan"
          className="rounded-2xl border border-surface-200 bg-surface-50 p-6 sm:p-8 shadow-sm space-y-5"
        >
          <div className="space-y-2">
            <h1 className="font-display text-xl font-bold text-surface-900">
              Select a workspace plan to continue
            </h1>
            <p className="text-sm leading-relaxed text-surface-600">
              No valid paid subscription tier was selected for checkout. Compare transparent
              monthly ZAR plans on the pricing page or manage your current workspace subscription
              in Settings &gt; Billing.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button asChild className="min-h-[44px]">
              <Link to="/pricing" onClick={() => clearPendingPlanIntent()}>
                Compare Plans
                <ArrowRight className="ml-2 h-4 w-4" aria-hidden="true" />
              </Link>
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={handleOpenBillingSettings}
              className="min-h-[44px]"
            >
              Open Billing Settings
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={handleSkipToMap}
              className="min-h-[44px]"
            >
              Continue to Live Map
            </Button>
          </div>
        </section>
      </div>
    );
  }

  // 3. Loading state
  if (loading) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-14 sm:px-6">
        <div
          role="status"
          aria-live="polite"
          data-testid="checkout-loading"
          className="flex flex-col items-center justify-center rounded-2xl border border-surface-200 bg-surface-50 p-10 text-center space-y-3"
        >
          <div className="h-8 w-8 animate-spin rounded-full border-b-2 border-primary-600" />
          <p className="text-sm font-medium text-surface-700">
            Preparing your {selectedPlan.name} plan summary...
          </p>
        </div>
      </div>
    );
  }

  // 4. Error loading subscription
  if (loadError) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-10 sm:px-6">
        <section
          data-testid="checkout-load-error"
          role="alert"
          className="rounded-2xl border border-state-error/30 bg-state-error/10 p-6 sm:p-8 space-y-4"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-state-error" aria-hidden="true" />
            <div className="space-y-1">
              <h1 className="font-display text-lg font-bold text-surface-900">
                Could not load workspace subscription
              </h1>
              <p className="text-sm text-surface-700">{loadError}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" onClick={() => void loadSubscription()} className="min-h-[44px]">
              <RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" />
              Retry
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={handleSkipToMap}
              className="min-h-[44px]"
            >
              Continue on free pilot in Live Map
            </Button>
          </div>
        </section>
      </div>
    );
  }

  // 5. Already active on requested tier (or just completed in-place switch)
  if (isAlreadyActiveTier || completedMessage) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-10 sm:px-6">
        <section
          data-testid="checkout-already-active"
          className="rounded-2xl border border-state-success/30 bg-surface-50 p-6 sm:p-8 shadow-sm space-y-5"
        >
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-state-success/15 text-state-success">
              <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="space-y-1">
              <h1 className="font-display text-xl font-bold text-surface-900">
                {completedMessage
                  ? `${selectedPlan.name} plan activated`
                  : `${selectedPlan.name} plan is already active`}
              </h1>
              <p className="text-sm leading-relaxed text-surface-600">
                {completedMessage ??
                  `Your workspace is already subscribed to the ${selectedPlan.name} tier (${formatZar(selectedPlan.monthlyPriceZar, ZAR_WHOLE_OPTIONS)}/mo incl. 15% VAT). Manage invoices, VAT receipts, or renewal preferences in Settings > Billing.`}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3 pt-2">
            <Button type="button" onClick={handleOpenBillingSettings} className="min-h-[44px]">
              <Settings className="mr-2 h-4 w-4" aria-hidden="true" />
              Manage in Settings &gt; Billing
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={handleSkipToMap}
              className="min-h-[44px]"
            >
              <Map className="mr-2 h-4 w-4" aria-hidden="true" />
              Open Live Map
            </Button>
          </div>
        </section>
      </div>
    );
  }

  // 6. Ready for checkout confirmation
  const vat = calculateVatBreakdownZar(selectedPlan.monthlyPriceZar);
  const isPaidToPaid = Boolean(
    subscription && subscription.planId !== 'free' && subscription.status === 'active',
  );
  const seatsExceedTarget = seatUsage.currentUsers > selectedPlan.maxUsers;
  const seatsToFree = Math.max(0, seatUsage.currentUsers - selectedPlan.maxUsers);
  const primaryActionDisabled = submitting || seatsExceedTarget || (!pspConfigured && !isPaidToPaid);

  return (
    <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6 sm:py-10 space-y-6">
      <div className="space-y-2">
        <span className="inline-flex items-center gap-1.5 rounded-full border border-primary-500/30 bg-primary-500/10 px-3 py-1 font-mono text-xs font-semibold uppercase tracking-wider text-primary-700 dark:text-primary-300">
          <CreditCard className="h-3.5 w-3.5" aria-hidden="true" />
          Workspace Checkout Handoff
        </span>
        <h1 className="font-display text-2xl font-bold tracking-tight text-surface-900 sm:text-3xl">
          Confirm your {selectedPlan.name} plan
        </h1>
        <p className="text-sm text-surface-600">
          Review your workspace quotas and South African 15% VAT breakdown below before launching
          secure PayFast billing.
        </p>
      </div>

      {!pspConfigured && !isPaidToPaid && (
        <InlineAlert
          variant="warning"
          title="PayFast checkout not configured"
          data-testid="checkout-psp-warning"
        >
          {PSP_NOT_CONFIGURED_MESSAGE}
        </InlineAlert>
      )}

      {checkoutError && (
        <InlineAlert
          variant="error"
          title="Checkout could not be started"
          data-testid="checkout-error-alert"
        >
          {checkoutError}
        </InlineAlert>
      )}

      {seatsExceedTarget && (
        <InlineAlert
          variant="warning"
          title="Seat limit exceeded for this tier"
          data-testid="checkout-seat-warning"
        >
          Your workspace currently uses {seatUsage.currentUsers} seats, which exceeds the{' '}
          {selectedPlan.name} limit of {selectedPlan.maxUsers} seats. Free at least {seatsToFree}{' '}
          workspace seat{seatsToFree === 1 ? '' : 's'} before switching to this tier.
        </InlineAlert>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Plan summary & quotas */}
        <section
          aria-labelledby="checkout-plan-summary-heading"
          className="lg:col-span-7 rounded-2xl border border-surface-200 bg-surface-50 p-6 shadow-sm space-y-5"
        >
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-surface-200 pb-4">
            <div>
              <h2
                id="checkout-plan-summary-heading"
                className="font-display text-xl font-bold text-surface-900"
              >
                {selectedPlan.name} Plan
              </h2>
              <p className="mt-1 text-sm text-surface-600">{selectedPlan.tagline}</p>
            </div>
            <div className="text-right">
              <div className="font-display text-2xl font-bold text-surface-900">
                {formatZar(selectedPlan.monthlyPriceZar, ZAR_WHOLE_OPTIONS)}
                <span className="ml-1 font-mono text-xs font-normal text-surface-600">/mo</span>
              </div>
              <p className="font-mono text-xs text-surface-500">ZAR · incl. 15% VAT</p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div
              data-testid="checkout-seat-quota"
              className="rounded-xl border border-surface-200 bg-surface-100/70 p-3.5"
            >
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-surface-600">
                <Users className="h-4 w-4 text-primary-600 dark:text-primary-400" aria-hidden="true" />
                Seat Limit
              </div>
              <p className="mt-1 text-base font-bold text-surface-900">
                Up to {selectedPlan.maxUsers} workspace seats
              </p>
            </div>
            <div
              data-testid="checkout-export-quota"
              className="rounded-xl border border-surface-200 bg-surface-100/70 p-3.5"
            >
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-surface-600">
                <FileText className="h-4 w-4 text-primary-600 dark:text-primary-400" aria-hidden="true" />
                Monthly Exports
              </div>
              <p className="mt-1 text-base font-bold text-surface-900">
                {selectedPlan.exportQuota.toLocaleString('en-ZA')} dossier exports / mo
              </p>
            </div>
          </div>

          <div className="space-y-2.5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-surface-600">
              Included in {selectedPlan.name}
            </h3>
            <ul className="space-y-2">
              {selectedPlan.features.map((feature, idx) => (
                <li key={idx} className="flex items-start gap-2 text-sm text-surface-700">
                  <Check
                    className="mt-0.5 h-4 w-4 shrink-0 text-primary-600 dark:text-primary-400"
                    aria-hidden="true"
                  />
                  <span>{feature}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* 15% SA VAT Breakdown & Actions */}
        <section
          aria-labelledby="checkout-vat-heading"
          data-testid="checkout-vat-summary"
          className="lg:col-span-5 flex flex-col justify-between rounded-2xl border border-surface-200 bg-surface-50 p-6 shadow-sm space-y-6"
        >
          <div className="space-y-4">
            <h2
              id="checkout-vat-heading"
              className="font-display text-lg font-bold text-surface-900"
            >
              15% SA VAT Breakdown
            </h2>

            <dl className="space-y-3 text-sm">
              <div className="flex items-center justify-between text-surface-700">
                <dt>Subtotal (excl. VAT)</dt>
                <dd data-testid="vat-subtotal" className="font-mono font-medium text-surface-900">
                  {formatZar(vat.subtotalZar, ZAR_EXACT_OPTIONS)}
                </dd>
              </div>
              <div className="flex items-center justify-between text-surface-700">
                <dt>VAT (15% SA VAT)</dt>
                <dd data-testid="vat-amount" className="font-mono font-medium text-surface-900">
                  {formatZar(vat.vatZar, ZAR_EXACT_OPTIONS)}
                </dd>
              </div>
              <div className="flex items-center justify-between border-t border-surface-200 pt-3 text-base font-bold text-surface-900">
                <dt>Total monthly (ZAR)</dt>
                <dd data-testid="vat-total" className="font-mono">
                  {formatZar(vat.grossZar, ZAR_EXACT_OPTIONS)}
                </dd>
              </div>
            </dl>

            <p className="text-xs leading-relaxed text-surface-600">
              Billed monthly in South African Rand (ZAR). Downloadable VAT-ready receipts and
              cancellation controls are always available in Settings &gt; Billing.
            </p>
          </div>

          <div className="space-y-3">
            <Button
              type="button"
              data-testid="launch-payfast-checkout-btn"
              onClick={() => void handleLaunchCheckout()}
              disabled={primaryActionDisabled}
              className="w-full min-h-[44px] font-bold"
            >
              {submitting
                ? 'Connecting to PayFast...'
                : isPaidToPaid
                  ? `Switch to ${selectedPlan.name} (${formatZar(selectedPlan.monthlyPriceZar, ZAR_WHOLE_OPTIONS)}/mo)`
                  : `Continue to PayFast (${formatZar(selectedPlan.monthlyPriceZar, ZAR_WHOLE_OPTIONS)}/mo)`}
              <ArrowRight className="ml-2 h-4 w-4" aria-hidden="true" />
            </Button>

            <Button
              type="button"
              variant="outline"
              data-testid="skip-to-map-btn"
              onClick={handleSkipToMap}
              className="w-full min-h-[44px]"
            >
              <Map className="mr-2 h-4 w-4" aria-hidden="true" />
              Continue on free pilot in Live Map
            </Button>

            <Button
              type="button"
              variant="ghost"
              data-testid="open-billing-settings-btn"
              onClick={handleOpenBillingSettings}
              className="w-full min-h-[44px] text-surface-700"
            >
              <Settings className="mr-2 h-4 w-4" aria-hidden="true" />
              Manage billing in Settings
            </Button>
          </div>
        </section>
      </div>
    </div>
  );
};
