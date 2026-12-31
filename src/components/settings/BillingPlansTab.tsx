/**
 * ============================================================
 * FILE: src/components/settings/BillingPlansTab.tsx
 * PURPOSE:
 *   Self-serve Billing and Plans tab for TenantSettingsPage. Displays
 *   live subscription status, renewal date, seat usage, monthly export
 *   quota, transparent ZAR monthly plan comparison with PayFast checkout,
 *   auto-renewal cancellation, and VAT-ready invoice receipts.
 *
 * RESPONSIBILITIES:
 *   - Fetch live subscription & seat usage from GET /api/billing/subscription
 *   - Fetch tenant-scoped VAT invoices from GET /api/billing/invoices
 *   - Initiate signed PayFast recurring checkout via POST /api/billing/create-checkout-session
 *   - Schedule period-end cancellation via POST /api/billing/subscription/cancel
 *   - Download server-generated SARS PDF tax invoices from GET /api/billing/invoices/:invoiceId/pdf
 *   - Gate all controls behind the manage_billing permission
 *
 * ARCHITECTURE ROLE:
 *   Feature panel mounted inside src/pages/app/TenantSettingsPage.tsx when
 *   activeTab === 'billing' and the user holds manage_billing.
 *
 * KEY ELEMENTS:
 *   - BillingPlansTab (exported component)
 *   - SubscriptionSnapshot, InvoiceRecord interfaces
 *   - downloadVatReceipt helper
 *
 * DEPENDENCIES:
 *   - @/lib/firebase (auth)
 *   - @/services/billing/planCatalog (listPublicPlans, SubscriptionPlanDefinition, PaidPlanTier)
 *   - @/components/ui/Button, @/components/ui/ConfirmDialog, @/components/ui/CollectionStateView, @/components/ui/useToast
 *   - lucide-react icons
 *
 * DATA FLOW:
 *   Input: tenantId, tenantName, canManageBilling, billingReturnStatus
 *   Output: Live billing API calls, PayFast redirect, VAT receipt download
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Added upgradeContextErf and upgradeContextSource props to render a
 *     compact parcel & feature upgrade context banner with a one-click Return to parcel link.
 *   - 2026-12-28: Replaced broken Resume Auto-Renewal action with Resubscribe checkout flow,
 *     added period-end grace status banner, and clarified cancel confirmation copy.
 *   - 2026-12-24: Tracked invoice fetch errors separately from subscription errors and
 *     rendered payment history through CollectionStateView with an invoice retry handler.
 *   - 2026-12-21: Initial self-serve Billing & Plans tab with PayFast recurring checkout,
 *     live quota meters, VAT-ready invoices, and period-end cancellation.
 * ============================================================
 */

import React, { useState, useEffect, useCallback } from 'react';
import { Link, useInRouterContext } from 'react-router';
import {
  CreditCard,
  Check,
  AlertTriangle,
  RefreshCw,
  Receipt,
  Download,
  Users,
  FileText,
  Calendar,
  ShieldAlert,
  ArrowUpRight,
  ArrowDownRight,
  RotateCcw,
  XCircle,
  MapPin,
  ArrowLeft,
} from 'lucide-react';
import { auth } from '@/lib/firebase';
import { Button } from '@/components/ui/Button';
import { downloadBlob } from '@/utils/blobDownload';
import { CollectionStateView } from '@/components/ui/CollectionStateView';
import { Table, TableHead } from '@/components/ui/Table';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { useToast } from '@/components/ui/useToast';
import {
  listPublicPlans,
  type PaidPlanTier,
  type SubscriptionPlanDefinition,
} from '@/services/billing/planCatalog';
import type { PlanTier } from '@/services/billing/types';
import { formatZar } from '@/utils/formatters';
import { resolveUpgradeSourceMeta } from '@/utils/returnPath';

const BILLING_ZAR_OPTIONS = {
  spaceAfterSymbol: false,
  maximumFractionDigits: 2,
  omitWholeDecimals: true,
} as const;

export interface SubscriptionSnapshot {
  tenantId: string;
  planId: PlanTier;
  status: 'active' | 'past_due' | 'canceled' | 'incomplete';
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  exportQuota: number;
  exportsUsed: number;
  maxUsers: number;
  monthlyPriceZar: number;
  cancelAtPeriodEnd: boolean;
  canceledAt?: string | null;
  updatedAt?: string | null;
}

export interface InvoiceRecord {
  id: string;
  gatewayPaymentId: string;
  tenantId: string;
  amountZar: number;
  subtotalZar: number;
  vatZar: number;
  currency: string;
  status: 'succeeded' | 'failed' | 'pending';
  gatewayId: string;
  planId?: PlanTier;
  invoiceNumber: string;
  description: string;
  createdAt: string;
}

export interface BillingPlansTabProps {
  tenantId: string;
  tenantName?: string;
  canManageBilling: boolean;
  billingReturnStatus?: 'success' | 'cancelled' | null;
  highlightedPlanId?: PaidPlanTier | null;
  upgradeContextErf?: string | null;
  upgradeContextSource?: string | null;
  onSubscriptionChanged?: () => void;
  getIdTokenOverride?: () => Promise<string>;
  onCheckoutRedirect?: (checkoutUrl: string) => void;
}

function formatDate(iso?: string | null): string {
  if (!iso) return '—';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleDateString('en-ZA', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export function buildCancelConfirmationDescription(
  planName: string,
  currentPeriodEnd?: string | null
): string {
  return `Recurring PayFast billing will stop immediately so you will not be billed again. Your ${planName} paid access continues until ${formatDate(currentPeriodEnd)}. Reactivating your subscription later requires starting a new PayFast checkout.`;
}

export const BillingPlansTab: React.FC<BillingPlansTabProps> = ({
  tenantId,
  canManageBilling,
  billingReturnStatus,
  highlightedPlanId = null,
  upgradeContextErf = null,
  upgradeContextSource = null,
  onSubscriptionChanged,
  getIdTokenOverride,
  onCheckoutRedirect,
}) => {
  const { toast } = useToast();
  const inRouterContext = useInRouterContext();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [invoicesLoading, setInvoicesLoading] = useState(true);
  const [invoicesError, setInvoicesError] = useState<string | null>(null);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [checkoutErrorCode, setCheckoutErrorCode] = useState<string | null>(null);
  const [subscription, setSubscription] = useState<SubscriptionSnapshot | null>(null);
  const [seatUsage, setSeatUsage] = useState<{ currentUsers: number; maxUsers: number }>({
    currentUsers: 1,
    maxUsers: 2,
  });
  const [plans, setPlans] = useState<SubscriptionPlanDefinition[]>(() => listPublicPlans());
  const [invoices, setInvoices] = useState<InvoiceRecord[]>([]);
  const [pspConfigured, setPspConfigured] = useState(true);
  const [upgradingPlan, setUpgradingPlan] = useState<PaidPlanTier | null>(null);
  const [pendingPlanChange, setPendingPlanChange] = useState<SubscriptionPlanDefinition | null>(null);
  const [canceling, setCanceling] = useState(false);
  const [resubscribing, setResubscribing] = useState(false);
  const [showCancelConfirm, setShowCancelConfirm] = useState(false);
  const [downloadingInvoiceId, setDownloadingInvoiceId] = useState<string | null>(null);

  const resolveAuthHeaders = useCallback(async () => {
    if (getIdTokenOverride) {
      const token = await getIdTokenOverride();
      return { Authorization: `Bearer ${token}` };
    }
    const currentUser = auth.currentUser;
    if (!currentUser) {
      throw new Error('Authentication required to view billing details.');
    }
    const idToken = await currentUser.getIdToken();
    return { Authorization: `Bearer ${idToken}` };
  }, [getIdTokenOverride]);

  const loadInvoices = useCallback(async (prefetchedHeaders?: Record<string, string>) => {
    if (!canManageBilling || !tenantId) {
      setInvoicesLoading(false);
      return;
    }

    setInvoicesLoading(true);
    setInvoicesError(null);
    try {
      const headers = prefetchedHeaders ?? (await resolveAuthHeaders());
      const invRes = await fetch('/api/billing/invoices', { headers });
      const invPayload = await invRes.json().catch(() => ({}));
      if (!invRes.ok) {
        throw new Error(invPayload?.error || `Failed to load payment history (HTTP ${invRes.status}).`);
      }
      setInvoices(Array.isArray(invPayload.invoices) ? invPayload.invoices : []);
    } catch (err: any) {
      setInvoicesError(err?.message || 'Unable to load payment history.');
    } finally {
      setInvoicesLoading(false);
    }
  }, [canManageBilling, tenantId, resolveAuthHeaders]);

  const loadBillingData = useCallback(async () => {
    if (!tenantId) {
      setLoading(false);
      setInvoicesLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    setInvoicesLoading(true);
    setInvoicesError(null);
    try {
      const headers = await resolveAuthHeaders();

      const subRes = await fetch('/api/billing/subscription', { headers });
      const subPayload = await subRes.json().catch(() => ({}));
      if (!subRes.ok) {
        throw new Error(subPayload?.error || 'Failed to load workspace subscription.');
      }

      if (subPayload.subscription) {
        setSubscription(subPayload.subscription);
      }
      if (subPayload.seatUsage) {
        setSeatUsage(subPayload.seatUsage);
      }
      if (Array.isArray(subPayload.plans) && subPayload.plans.length > 0) {
        setPlans(subPayload.plans);
      }
      if (typeof subPayload.pspConfigured === 'boolean') {
        setPspConfigured(subPayload.pspConfigured);
      }

      if (canManageBilling) {
        const invRes = await fetch('/api/billing/invoices', { headers });
        if (invRes.ok) {
          const invPayload = await invRes.json().catch(() => ({}));
          setInvoices(Array.isArray(invPayload.invoices) ? invPayload.invoices : []);
        }
      } else {
        setInvoices([]);
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to retrieve billing information.');
    } finally {
      setLoading(false);
      setInvoicesLoading(false);
    }
  }, [canManageBilling, tenantId, resolveAuthHeaders]);

  useEffect(() => {
    loadBillingData();
  }, [loadBillingData]);

  const handleDownloadInvoicePdf = useCallback(
    async (invoice: InvoiceRecord) => {
      setDownloadingInvoiceId(invoice.id);
      try {
        const authHeaders = await resolveAuthHeaders();
        const response = await fetch(
          `/api/billing/invoices/${encodeURIComponent(invoice.id)}/pdf`,
          {
            method: 'GET',
            headers: {
              ...authHeaders,
              Accept: 'application/pdf, application/json',
            },
          }
        );

        if (!response.ok) {
          const payload = await response.json().catch(() => ({}));
          throw new Error(
            payload?.error || `Failed to download tax invoice PDF (HTTP ${response.status}).`
          );
        }

        const blob = await response.blob();
        downloadBlob(blob, `${invoice.invoiceNumber}.pdf`);
      } catch (err: unknown) {
        const message =
          err instanceof Error ? err.message : 'Unable to download PDF tax invoice.';
        toast({
          title: 'Tax invoice download failed',
          description: message,
          variant: 'destructive',
        });
      } finally {
        setDownloadingInvoiceId(null);
      }
    },
    [resolveAuthHeaders, toast]
  );

  const handleConfirmPlanChange = async () => {
    if (!pendingPlanChange) return;
    const planId = pendingPlanChange.id as PaidPlanTier;
    const isPaidToPaid = Boolean(
      subscription &&
        subscription.planId !== 'free' &&
        subscription.status === 'active' &&
        !subscription.cancelAtPeriodEnd
    );
    setPendingPlanChange(null);
    setCheckoutError(null);
    setCheckoutErrorCode(null);
    setUpgradingPlan(planId);
    try {
      const authHeaders = await resolveAuthHeaders();
      const origin = window.location.origin;

      const endpoint = isPaidToPaid
        ? '/api/billing/subscription/change-plan'
        : '/api/billing/create-checkout-session';

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders,
        },
        body: JSON.stringify({
          planId,
          returnUrl: `${origin}/app/settings?tab=billing&billing=success`,
          cancelUrl: `${origin}/app/settings?tab=billing&billing=cancelled`,
        }),
      });

      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (payload?.code === 'PSP_NOT_CONFIGURED') {
          setCheckoutErrorCode('PSP_NOT_CONFIGURED');
          setCheckoutError(
            'PayFast merchant credentials are not configured on this server yet. Contact your platform administrator to enable live checkout.'
          );
          return;
        }
        throw new Error(payload?.error || 'Unable to update subscription plan.');
      }

      if (payload?.mode === 'in_place' && payload?.subscription) {
        setSubscription(payload.subscription);
        setSeatUsage((prev) => ({
          ...prev,
          maxUsers: payload.subscription.maxUsers ?? prev.maxUsers,
        }));
        toast({
          title: payload.direction === 'downgrade' ? 'Plan Downgraded' : 'Plan Upgraded',
          description: payload.message || 'Your workspace subscription has been updated.',
          variant: 'success',
        });
        onSubscriptionChanged?.();
        return;
      }

      if (payload?.checkoutUrl) {
        if (onCheckoutRedirect) {
          onCheckoutRedirect(payload.checkoutUrl);
        } else {
          window.location.assign(payload.checkoutUrl);
        }
      } else {
        throw new Error('Checkout session did not return a redirect URL.');
      }
    } catch (err: any) {
      setCheckoutError(err?.message || 'Failed to update subscription plan.');
    } finally {
      setUpgradingPlan(null);
    }
  };

  const handleResubscribe = async () => {
    const planId = subscription?.planId;
    if (!planId || planId === 'free') return;

    setResubscribing(true);
    setCheckoutError(null);
    setCheckoutErrorCode(null);
    try {
      const authHeaders = await resolveAuthHeaders();
      const origin = window.location.origin;
      const res = await fetch('/api/billing/create-checkout-session', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders,
        },
        body: JSON.stringify({
          planId,
          returnUrl: `${origin}/app/settings?tab=billing&billing=success`,
          cancelUrl: `${origin}/app/settings?tab=billing&billing=cancelled`,
        }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (payload?.code === 'PSP_NOT_CONFIGURED') {
          setCheckoutError(
            'PayFast merchant credentials are not configured on this server yet. Contact your platform administrator to enable live checkout.'
          );
          return;
        }
        throw new Error(payload?.error || 'Unable to start a new checkout session.');
      }

      if (payload?.checkoutUrl) {
        if (onCheckoutRedirect) {
          onCheckoutRedirect(payload.checkoutUrl);
        } else {
          window.location.assign(payload.checkoutUrl);
        }
      } else {
        throw new Error('Checkout session did not return a redirect URL.');
      }
    } catch (err: any) {
      setCheckoutError(err?.message || 'Unable to start a new checkout session.');
    } finally {
      setResubscribing(false);
    }
  };

  const handleConfirmCancel = async () => {
    setCanceling(true);
    setCheckoutError(null);
    setCheckoutErrorCode(null);
    try {
      const currentUser = auth.currentUser;
      if (!currentUser) {
        throw new Error('Authentication required to cancel subscription.');
      }
      const idToken = await currentUser.getIdToken();
      const res = await fetch('/api/billing/subscription/cancel', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(payload?.error || 'Failed to cancel auto-renewal.');
      }

      if (payload.subscription) {
        setSubscription(payload.subscription);
      }
      toast({
        title: 'Auto-Renewal Canceled',
        description: payload.message || 'Your plan will remain active until the end of the current period.',
        variant: 'info',
      });
      onSubscriptionChanged?.();
    } catch (err: any) {
      setCheckoutError(err?.message || 'Unable to cancel auto-renewal.');
    } finally {
      setCanceling(false);
      setShowCancelConfirm(false);
    }
  };

  if (loading) {
    return (
      <div className="py-12 flex flex-col items-center justify-center space-y-3" data-testid="billing-loading">
        <div className="animate-spin rounded-full h-7 w-7 border-b-2 border-primary-600" />
        <p className="text-xs text-surface-500">Loading workspace subscription and billing ledger...</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-6 rounded-2xl border border-state-error-border bg-state-error-bg text-state-error space-y-4" data-testid="billing-error">
        <div className="flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-state-error shrink-0 mt-0.5" />
          <div>
            <h3 className="text-sm font-bold">Could not load billing details</h3>
            <p className="text-xs mt-1">{error}</p>
          </div>
        </div>
        <Button type="button" size="sm" variant="outline" onClick={loadBillingData}>
          <RefreshCw className="w-3.5 h-3.5 mr-1.5" />
          Retry
        </Button>
      </div>
    );
  }

  const activePlanId: PlanTier = subscription?.planId || 'free';
  const activePlan = plans.find((p) => p.id === activePlanId) || plans[0];
  const exportQuota = subscription?.exportQuota ?? activePlan.exportQuota;
  const exportsUsed = subscription?.exportsUsed ?? 0;
  const exportPct = exportQuota > 0 ? Math.min(100, Math.round((exportsUsed / exportQuota) * 100)) : 0;
  const seatPct = seatUsage.maxUsers > 0 ? Math.min(100, Math.round((seatUsage.currentUsers / seatUsage.maxUsers) * 100)) : 0;
  const isPaidPlan = activePlanId !== 'free';
  const isPaidActive = isPaidPlan && subscription?.status === 'active';
  const isCanceled = Boolean(
    isPaidPlan && (subscription?.status === 'canceled' || subscription?.cancelAtPeriodEnd)
  );
  const periodEndMs = subscription?.currentPeriodEnd
    ? Date.parse(subscription.currentPeriodEnd)
    : Number.NaN;
  const hasUnexpiredGracePeriod = Boolean(
    isCanceled && Number.isFinite(periodEndMs) && periodEndMs > Date.now()
  );

  const trimmedUpgradeErf = upgradeContextErf?.trim() || null;
  const upgradeSourceMeta = resolveUpgradeSourceMeta(upgradeContextSource);
  const returnToParcelHref = trimmedUpgradeErf
    ? `/app/map?erf=${encodeURIComponent(trimmedUpgradeErf)}`
    : null;

  return (
    <div className="space-y-8" data-testid="billing-plans-tab">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-surface-900 flex items-center gap-2">
            <CreditCard className="w-5 h-5 text-primary-600" />
            Billing &amp; Subscription Plans
          </h2>
          <p className="text-xs text-surface-500 mt-1">
            {canManageBilling
              ? 'Compare transparent ZAR monthly tiers, track workspace seat & export quotas, and download VAT-ready receipts.'
              : 'View your workspace subscription plan, active seat usage, and remaining monthly export quota.'}
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={loadBillingData}
          aria-label="Refresh billing status"
        >
          <RefreshCw className="w-3.5 h-3.5 mr-1.5" />
          Refresh
        </Button>
      </div>

      {/* Parcel & feature upgrade context banner */}
      {trimmedUpgradeErf && returnToParcelHref && (
        <div
          data-testid="billing-upgrade-context-banner"
          className="p-4 rounded-xl border border-primary-tint bg-primary-tint flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
        >
          <div className="flex items-start gap-3 min-w-0">
            <MapPin className="w-4 h-4 text-fg-primary-tint shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-0.5 min-w-0">
              <span className="font-bold text-fg-primary block">
                {upgradeSourceMeta
                  ? `Upgrade context: ${upgradeSourceMeta.label}`
                  : 'Parcel upgrade context'}
              </span>
              <p className="text-fg-secondary leading-relaxed">
                Selected parcel: <strong className="text-fg-primary">Erf {trimmedUpgradeErf}</strong>
                {highlightedPlanId
                  ? ` · Recommended plan highlighted below.`
                  : ' · Choose a plan below to continue.'}
              </p>
            </div>
          </div>
          {inRouterContext ? (
            <Link
              to={returnToParcelHref}
              data-testid="billing-return-to-parcel-link"
              className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-lg border border-border-default bg-elevated px-3.5 py-2 text-xs font-semibold text-primary-600 hover:bg-muted transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              Return to parcel
            </Link>
          ) : (
            <a
              href={returnToParcelHref}
              data-testid="billing-return-to-parcel-link"
              className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-lg border border-border-default bg-elevated px-3.5 py-2 text-xs font-semibold text-primary-600 hover:bg-muted transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              Return to parcel
            </a>
          )}
        </div>
      )}

      {/* Read-only member notice */}
      {!canManageBilling && (
        <div
          className="p-4 rounded-xl border border-surface-200 bg-surface-100 text-surface-700 flex items-start gap-3 text-xs"
          data-testid="billing-readonly-banner"
        >
          <ShieldAlert className="w-4 h-4 text-primary-600 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <span className="font-bold text-surface-900 block">Read-only workspace plan summary</span>
            <p className="text-surface-600 leading-relaxed">
              You can view your workspace&apos;s active plan, seat capacity, and remaining monthly export quota. Contact a workspace owner or administrator to change plans, manage billing, or download invoices.
            </p>
          </div>
        </div>
      )}

      {/* PayFast return banners */}
      {canManageBilling && billingReturnStatus === 'success' && (
        <div className="p-4 rounded-xl bg-state-success-bg border border-state-success-border text-state-success flex items-center gap-3 text-xs font-medium">
          <Check className="w-4 h-4 text-state-success shrink-0" />
          <span>
            Payment submitted via PayFast. Your subscription tier, seat limit, and monthly export quota update automatically once the ITN confirmation settles.
          </span>
        </div>
      )}

      {canManageBilling && billingReturnStatus === 'cancelled' && (
        <div className="p-4 rounded-xl bg-state-warning-bg border border-state-warning-border text-state-warning flex items-center gap-3 text-xs font-medium">
          <AlertTriangle className="w-4 h-4 text-state-warning shrink-0" />
          <span>PayFast checkout was canceled. Your current workspace plan has not been changed.</span>
        </div>
      )}

      {canManageBilling && !pspConfigured && (
        <div className="p-4 rounded-xl bg-state-warning-bg border border-state-warning-border text-state-warning flex items-start gap-3 text-xs">
          <AlertTriangle className="w-4 h-4 text-state-warning shrink-0 mt-0.5" />
          <div className="space-y-2">
            <span className="block">
              PayFast checkout is currently in fail-closed mode because merchant credentials are not configured on this server. Plan upgrades require active PayFast credentials.
            </span>
            <a
              href="/pilot?intent=team_workspace&source=billing_plans"
              data-testid="billing-psp-banner-pilot-link"
              className="inline-flex items-center min-h-[44px] px-3 rounded-lg border border-state-warning-border bg-surface-50 text-xs font-semibold text-primary-600 hover:bg-surface-100 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Request workspace plan via pilot form
            </a>
          </div>
        </div>
      )}

      {checkoutError && (
        <InlineAlert variant="error" className="p-4 rounded-xl gap-3 font-medium">
          <div className="space-y-2">
            <span className="block">{checkoutError}</span>
            {checkoutErrorCode === 'PSP_NOT_CONFIGURED' && (
              <a
                href="/pilot?intent=team_workspace&source=billing_plans"
                data-testid="billing-psp-pilot-link"
                className="inline-flex items-center min-h-[44px] px-3 rounded-lg border border-surface-300 bg-surface-50 text-xs font-semibold text-primary-600 hover:bg-surface-100 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                Request workspace plan via pilot form
              </a>
            )}
          </div>
        </InlineAlert>
      )}

      {/* Current Subscription & Quota Overview */}
      <div className="rounded-2xl border border-surface-200 bg-surface-100/60 p-5 space-y-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-surface-200 pb-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-surface-500">Current Plan</span>
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider bg-primary-tint-strong text-fg-primary-tint border border-primary-tint">
                {activePlan.name}
              </span>
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                  isCanceled
                    ? 'bg-state-warning-bg text-state-warning border border-state-warning-border'
                    : 'bg-state-success-bg text-state-success border border-state-success-border'
                }`}
              >
                {isCanceled
                  ? hasUnexpiredGracePeriod
                    ? 'Cancels at period end'
                    : 'Canceled'
                  : subscription?.status || 'active'}
              </span>
            </div>
            <p className="text-sm font-bold text-surface-900">
              {activePlan.monthlyPriceZar === 0
                ? 'R0 / month'
                : `${formatZar(activePlan.monthlyPriceZar, BILLING_ZAR_OPTIONS)} / month (incl. 15% VAT)`}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2 text-xs text-surface-600 bg-surface-50 px-3 py-2 rounded-xl border border-surface-200">
              <Calendar className="w-4 h-4 text-primary-600 shrink-0" />
              <span data-testid="billing-period-date">
                {subscription?.currentPeriodEnd
                  ? isCanceled
                    ? hasUnexpiredGracePeriod
                      ? `Active until ${formatDate(subscription.currentPeriodEnd)}`
                      : `Ended ${formatDate(subscription.currentPeriodEnd)}`
                    : `Renews ${formatDate(subscription.currentPeriodEnd)}`
                  : 'No recurring renewal scheduled'}
              </span>
            </div>

            {canManageBilling && isPaidActive && !subscription?.cancelAtPeriodEnd && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setShowCancelConfirm(true)}
                disabled={canceling}
                data-testid="cancel-auto-renewal-btn"
                className="text-xs text-state-error border-state-error-border hover:bg-state-error/15"
              >
                <XCircle className="w-3.5 h-3.5 mr-1.5" />
                Cancel Auto-Renewal
              </Button>
            )}

            {canManageBilling && isCanceled && (
              <Button
                type="button"
                size="sm"
                variant="primary"
                onClick={handleResubscribe}
                disabled={resubscribing}
                data-testid="resubscribe-btn"
                className="text-xs font-semibold"
              >
                <RotateCcw className={`w-3.5 h-3.5 mr-1.5 ${resubscribing ? 'animate-spin' : ''}`} />
                {resubscribing ? 'Starting checkout...' : 'Resubscribe'}
              </Button>
            )}
          </div>
        </div>

        {isCanceled && (
          <div
            className="p-3.5 rounded-xl bg-state-warning-bg border border-state-warning-border text-state-warning flex items-start gap-3 text-xs"
            data-testid="billing-canceled-banner"
          >
            <AlertTriangle className="w-4 h-4 text-state-warning shrink-0 mt-0.5" />
            <p className="leading-relaxed">
              {hasUnexpiredGracePeriod
                ? `Auto-renewal is canceled. Your ${activePlan.name} paid access and monthly export quota continue until ${formatDate(subscription?.currentPeriodEnd)}. Reactivating your subscription requires starting a new PayFast checkout via Resubscribe.`
                : subscription?.currentPeriodEnd
                  ? `Your ${activePlan.name} subscription ended on ${formatDate(subscription.currentPeriodEnd)}. Start a new PayFast checkout via Resubscribe to restore paid access.`
                  : `Your ${activePlan.name} subscription is canceled. Start a new PayFast checkout via Resubscribe to restore paid access.`}
            </p>
          </div>
        )}

        {/* Live Seat & Export Quota Meters */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="p-4 rounded-xl bg-surface-50 border border-surface-200 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-surface-700 flex items-center gap-1.5">
                <Users className="w-4 h-4 text-primary-600" />
                Workspace Seats
              </span>
              <span className="font-mono font-bold text-surface-900" data-testid="billing-seat-usage">
                {seatUsage.currentUsers} / {seatUsage.maxUsers}
              </span>
            </div>
            <div className="h-2 w-full bg-surface-200 rounded-full overflow-hidden">
              <div
                className={`h-full transition-all duration-300 ${
                  seatPct >= 90 ? 'bg-state-error' : 'bg-state-success'
                }`}
                style={{ width: `${seatPct}%` }}
              />
            </div>
            <p className="text-[11px] text-surface-500">
              {seatUsage.currentUsers >= seatUsage.maxUsers
                ? 'Seat limit reached. Upgrade your plan below to invite more teammates.'
                : `${Math.max(0, seatUsage.maxUsers - seatUsage.currentUsers)} seat(s) available for invitations.`}
            </p>
          </div>

          <div className="p-4 rounded-xl bg-surface-50 border border-surface-200 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-surface-700 flex items-center gap-1.5">
                <FileText className="w-4 h-4 text-primary-600" />
                Monthly Export Quota
              </span>
              <span className="font-mono font-bold text-surface-900" data-testid="billing-export-quota">
                {exportsUsed} / {exportQuota}
              </span>
            </div>
            <div className="h-2 w-full bg-surface-200 rounded-full overflow-hidden">
              <div
                className={`h-full transition-all duration-300 ${
                  exportPct >= 90 ? 'bg-state-warning' : 'bg-primary-500'
                }`}
                style={{ width: `${exportPct}%` }}
              />
            </div>
            <p className="text-[11px] text-surface-500">
              {Math.max(0, exportQuota - exportsUsed)} dossier &amp; CSV exports remaining this billing cycle.
            </p>
          </div>
        </div>
      </div>

      {/* ZAR Monthly Plan Comparison */}
      <div className="space-y-4">
        <div>
          <h3 className="text-sm font-bold text-surface-900">Monthly ZAR Subscription Tiers</h3>
          <p className="text-xs text-surface-500 mt-0.5">
            All prices are billed monthly in South African Rand (ZAR, VAT inclusive) via PayFast recurring subscriptions.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
          {plans.map((plan) => {
            const isCurrent = plan.id === activePlanId;
            const isHighlighted = Boolean(
              canManageBilling && highlightedPlanId && plan.id === highlightedPlanId
            );
            const isPaid = plan.id !== 'free';
            const isLoadingThis = upgradingPlan === plan.id;

            return (
              <div
                key={plan.id}
                data-testid={`plan-card-${plan.id}`}
                data-highlighted={isHighlighted ? 'true' : undefined}
                className={`rounded-2xl border p-5 flex flex-col justify-between space-y-5 transition ${
                  isCurrent
                    ? 'border-primary-500 bg-primary-tint ring-1 ring-primary-500'
                    : isHighlighted
                      ? 'border-primary-500 bg-primary-tint ring-2 ring-primary-500 shadow-md'
                      : plan.popular
                        ? 'border-primary-300 bg-surface-50 shadow-sm'
                        : 'border-surface-200 bg-surface-50'
                }`}
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-sm font-bold text-surface-900">{plan.name}</h4>
                    {isHighlighted && !isCurrent && (
                      <span
                        data-testid={`plan-highlighted-badge-${plan.id}`}
                        className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-primary-600 text-surface-50"
                      >
                        Selected
                      </span>
                    )}
                    {plan.popular && !isCurrent && !isHighlighted && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-primary-tint-strong text-fg-primary-tint">
                        Popular
                      </span>
                    )}
                    {isCurrent && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-state-success-bg text-state-success">
                        Active
                      </span>
                    )}
                  </div>

                  <div>
                    <span className="text-2xl font-extrabold font-mono text-surface-900">
                      {formatZar(plan.monthlyPriceZar, BILLING_ZAR_OPTIONS)}
                    </span>
                    <span className="text-xs text-surface-500"> / mo</span>
                  </div>

                  <p className="text-xs text-surface-600 leading-relaxed">{plan.tagline}</p>

                  <ul className="space-y-2 pt-2 border-t border-surface-200">
                    {plan.features.map((feature) => (
                      <li key={feature} className="flex items-start gap-2 text-xs text-surface-700">
                        <Check className="w-3.5 h-3.5 text-state-success shrink-0 mt-0.5" />
                        <span>{feature}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                {canManageBilling && (
                  <div className="pt-2">
                    {isCurrent ? (
                      <Button type="button" size="sm" variant="outline" className="w-full text-xs" disabled>
                        Current Plan
                      </Button>
                    ) : isPaid ? (() => {
                      const isDowngrade = plan.monthlyPriceZar < activePlan.monthlyPriceZar;
                      const exceedsSeats = seatUsage.currentUsers > plan.maxUsers;
                      const seatsToFree = Math.max(0, seatUsage.currentUsers - plan.maxUsers);

                      return (
                        <div className="space-y-1.5">
                          <Button
                            type="button"
                            size="sm"
                            variant={isDowngrade ? 'outline' : 'primary'}
                            className="w-full text-xs font-semibold"
                            disabled={Boolean(upgradingPlan) || exceedsSeats}
                            data-testid={`plan-action-${plan.id}`}
                            onClick={() => setPendingPlanChange(plan)}
                          >
                            {isLoadingThis ? (
                              <>
                                <RefreshCw className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                                Updating...
                              </>
                            ) : isDowngrade ? (
                              <>
                                Downgrade to {plan.name}
                                <ArrowDownRight className="w-3.5 h-3.5 ml-1" />
                              </>
                            ) : (
                              <>
                                Upgrade to {plan.name}
                                <ArrowUpRight className="w-3.5 h-3.5 ml-1" />
                              </>
                            )}
                          </Button>
                          {exceedsSeats && (
                            <p className="text-[10px] text-state-error leading-snug" data-testid={`plan-seat-warning-${plan.id}`}>
                              Free at least {seatsToFree} workspace seat{seatsToFree === 1 ? '' : 's'} to downgrade ({seatUsage.currentUsers} active / {plan.maxUsers} max).
                            </p>
                          )}
                        </div>
                      );
                    })() : (
                      <Button type="button" size="sm" variant="outline" className="w-full text-xs" disabled>
                        Included Free Tier
                      </Button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* VAT-Ready Invoices & Payment Ledger (Admin / Owner only) */}
      {canManageBilling && (
      <div className="space-y-3 pt-4 border-t border-surface-200" data-testid="billing-invoices-section">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-surface-900 flex items-center gap-2">
              <Receipt className="w-4 h-4 text-primary-600" />
              Payment History &amp; VAT Receipts
            </h3>
            <p className="text-xs text-surface-500 mt-0.5">
              Immutable receipts recorded from verified PayFast subscription payments (15% SA VAT inclusive).
            </p>
          </div>
        </div>

        <CollectionStateView
          isLoading={invoicesLoading}
          error={invoicesError}
          isEmpty={invoices.length === 0}
          onRetry={() => {
            void loadInvoices();
          }}
          errorTitle="Failed to load payment history"
          emptyFallback={
            <div className="p-6 rounded-2xl border border-dashed border-surface-300 text-center space-y-1">
              <p className="text-xs font-semibold text-surface-700">No invoices yet</p>
              <p className="text-xs text-surface-500">
                Completed PayFast subscription receipts will appear here for immediate download.
              </p>
            </div>
          }
        >
          <Table
            caption="Billing invoice history"
            wrapperClassName="rounded-2xl border border-surface-200"
            className="w-full text-left text-xs"
          >
            <thead className="bg-surface-100 text-surface-600 uppercase text-[10px] tracking-wider">
              <tr>
                <TableHead className="h-auto px-4 py-3 font-bold text-inherit">Invoice</TableHead>
                <TableHead className="h-auto px-4 py-3 font-bold text-inherit">Date</TableHead>
                <TableHead className="h-auto px-4 py-3 font-bold text-inherit">Description</TableHead>
                <TableHead className="h-auto px-4 py-3 font-bold text-inherit text-right">VAT (15%)</TableHead>
                <TableHead className="h-auto px-4 py-3 font-bold text-inherit text-right">Total</TableHead>
                <TableHead className="h-auto px-4 py-3 font-bold text-inherit">Status</TableHead>
                <TableHead className="h-auto px-4 py-3 font-bold text-inherit text-right">Receipt</TableHead>
              </tr>
            </thead>
              <tbody className="divide-y divide-surface-200 bg-surface-50">
                {invoices.map((inv) => (
                  <tr key={inv.id} className="hover:bg-surface-100/60 transition-colors">
                    <td className="px-4 py-3 font-mono font-semibold text-surface-900">{inv.invoiceNumber}</td>
                    <td className="px-4 py-3 text-surface-600">{formatDate(inv.createdAt)}</td>
                    <td className="px-4 py-3 text-surface-800">{inv.description}</td>
                    <td className="px-4 py-3 text-right font-mono text-surface-600">{formatZar(inv.vatZar, BILLING_ZAR_OPTIONS)}</td>
                    <td className="px-4 py-3 text-right font-mono font-bold text-surface-900">
                      {formatZar(inv.amountZar, BILLING_ZAR_OPTIONS)}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                          inv.status === 'succeeded'
                            ? 'bg-state-success-bg text-state-success'
                            : inv.status === 'pending'
                              ? 'bg-state-warning-bg text-state-warning'
                              : 'bg-state-error-bg text-state-error'
                        }`}
                      >
                        {inv.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={downloadingInvoiceId === inv.id}
                        onClick={() => void handleDownloadInvoicePdf(inv)}
                        aria-label={`Download tax invoice PDF ${inv.invoiceNumber}`}
                      >
                        <Download className="w-3.5 h-3.5 mr-1" />
                        {downloadingInvoiceId === inv.id ? 'Downloading…' : 'Download PDF'}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
        </CollectionStateView>
      </div>
      )}

      <ConfirmDialog
        open={Boolean(pendingPlanChange)}
        onOpenChange={(open) => {
          if (!open) setPendingPlanChange(null);
        }}
        onConfirm={handleConfirmPlanChange}
        title={
          pendingPlanChange
            ? `${pendingPlanChange.monthlyPriceZar < activePlan.monthlyPriceZar ? 'Downgrade' : 'Upgrade'} to ${pendingPlanChange.name}`
            : 'Change Subscription Plan'
        }
        description={
          pendingPlanChange
            ? `Switch from ${activePlan.name} (${formatZar(activePlan.monthlyPriceZar, BILLING_ZAR_OPTIONS)}/mo) to ${pendingPlanChange.name} (${formatZar(pendingPlanChange.monthlyPriceZar, BILLING_ZAR_OPTIONS)}/mo). Workspace seats will change from ${activePlan.maxUsers} to ${pendingPlanChange.maxUsers} and monthly dossier export quota will change from ${activePlan.exportQuota.toLocaleString()} to ${pendingPlanChange.exportQuota.toLocaleString()}.`
            : ''
        }
        confirmText={
          pendingPlanChange && pendingPlanChange.monthlyPriceZar < activePlan.monthlyPriceZar
            ? `Confirm Downgrade to ${pendingPlanChange.name}`
            : pendingPlanChange
              ? `Confirm Upgrade to ${pendingPlanChange.name}`
              : 'Confirm'
        }
      />

      <ConfirmDialog
        open={showCancelConfirm}
        onOpenChange={setShowCancelConfirm}
        onConfirm={handleConfirmCancel}
        title="Cancel Recurring Auto-Renewal"
        description={buildCancelConfirmationDescription(activePlan.name, subscription?.currentPeriodEnd)}
        confirmText="Cancel Renewal"
        variant="destructive"
      />
    </div>
  );
};
