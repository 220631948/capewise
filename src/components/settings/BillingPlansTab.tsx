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
 *   - Fetch live subscription, billing profile & seat usage from GET /api/billing/subscription
 *   - Fetch tenant-scoped VAT invoices from GET /api/billing/invoices
 *   - Initiate signed PayFast recurring checkout via POST /api/billing/create-checkout-session
 *   - Route active paid subscribers through in-place plan changes via POST /api/billing/subscription/change-plan
 *   - Cancel recurring auto-renewal at PayFast via POST /api/billing/subscription/cancel
 *   - Save optional buyer company & VAT details via PUT /api/billing/profile
 *   - Download server-generated A4 PDF tax invoices via GET /api/billing/invoices/:invoiceId/pdf
 *   - Gate all controls behind the manage_billing permission
 *
 * ARCHITECTURE ROLE:
 *   Feature panel mounted inside src/pages/app/TenantSettingsPage.tsx when
 *   activeTab === 'billing' and the user holds manage_billing.
 *
 * KEY ELEMENTS:
 *   - BillingPlansTab (exported component)
 *   - SubscriptionSnapshot, InvoiceRecord interfaces
 *
 * DEPENDENCIES:
 *   - @/lib/firebase (auth)
 *   - @/services/billing/planCatalog (listPublicPlans, SubscriptionPlanDefinition, PaidPlanTier)
 *   - @/components/ui/Button, @/components/ui/ConfirmDialog, @/components/ui/CollectionStateView, @/components/ui/useToast
 *   - lucide-react icons
 *
 * DATA FLOW:
 *   Input: tenantId, tenantName, canManageBilling, billingReturnStatus
 *   Output: Live billing API calls, PayFast redirect or in-place plan update, PDF tax invoice download
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Wired in-place plan-change confirmation flow, buyer VAT billing profile form,
 *     legacy token guidance, server-generated A4 PDF tax invoice downloads, read-only member summary,
 *     resume auto-renewal, and CollectionStateView payment history retry handling.
 *   - 2026-12-21: Initial self-serve Billing & Plans tab with PayFast recurring checkout,
 *     live quota meters, VAT-ready invoices, and period-end cancellation.
 * ============================================================
 */

import React, { useState, useEffect, useCallback } from 'react';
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
  Building2,
  ArrowDownRight,
  RotateCcw,
  XCircle,
} from 'lucide-react';
import { auth } from '@/lib/firebase';
import { Button } from '@/components/ui/Button';
import { CollectionStateView } from '@/components/ui/CollectionStateView';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { useToast } from '@/components/ui/useToast';
import {
  listPublicPlans,
  type PaidPlanTier,
  type SubscriptionPlanDefinition,
} from '@/services/billing/planCatalog';
import type { PlanTier, TenantBillingProfile } from '@/services/billing/types';
import { formatZar } from '@/utils/formatters';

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
  hasGatewayToken?: boolean;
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
  onSubscriptionChanged?: () => void;
  getIdTokenOverride?: () => Promise<string>;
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

export const BillingPlansTab: React.FC<BillingPlansTabProps> = ({
  tenantId,
  tenantName,
  canManageBilling,
  billingReturnStatus,
  onSubscriptionChanged,
  getIdTokenOverride,
}) => {
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [invoicesLoading, setInvoicesLoading] = useState(true);
  const [invoicesError, setInvoicesError] = useState<string | null>(null);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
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
  const [resuming, setResuming] = useState(false);
  const [showCancelConfirm, setShowCancelConfirm] = useState(false);
  const [downloadingInvoiceId, setDownloadingInvoiceId] = useState<string | null>(null);

  // Optional buyer tax invoice profile
  const [companyName, setCompanyName] = useState('');
  const [vatNumber, setVatNumber] = useState('');
  const [billingEmail, setBillingEmail] = useState('');
  const [billingAddress, setBillingAddress] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);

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
      if (subPayload.billingProfile) {
        const bp = subPayload.billingProfile as TenantBillingProfile;
        setCompanyName(bp.companyName || '');
        setVatNumber(bp.vatNumber || '');
        setBillingEmail(bp.billingEmail || '');
        setBillingAddress(bp.billingAddress || '');
      } else if (tenantName) {
        setCompanyName((prev) => prev || tenantName);
      }
      if (Array.isArray(subPayload.plans) && subPayload.plans.length > 0) {
        setPlans(subPayload.plans);
      }
      if (typeof subPayload.pspConfigured === 'boolean') {
        setPspConfigured(subPayload.pspConfigured);
      }

      if (canManageBilling) {
        await loadInvoices(headers);
      } else {
        setInvoices([]);
        setInvoicesLoading(false);
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to retrieve billing information.');
      setInvoicesLoading(false);
    } finally {
      setLoading(false);
    }
  }, [canManageBilling, tenantId, tenantName, resolveAuthHeaders, loadInvoices]);

  useEffect(() => {
    loadBillingData();
  }, [loadBillingData]);

  const handleConfirmPlanChange = async () => {
    if (!pendingPlanChange) return;
    const planId = pendingPlanChange.id as PaidPlanTier;
    const isPaidToPaid = Boolean(
      subscription && subscription.planId !== 'free' && subscription.status === 'active'
    );
    setPendingPlanChange(null);
    setCheckoutError(null);
    setUpgradingPlan(planId);
    try {
      const currentUser = auth.currentUser;
      if (!currentUser) {
        throw new Error('Authentication required to change plans.');
      }
      const idToken = await currentUser.getIdToken();
      const origin = window.location.origin;

      const endpoint = isPaidToPaid
        ? '/api/billing/subscription/change-plan'
        : '/api/billing/create-checkout-session';

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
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
        throw new Error(payload?.error || 'Unable to update subscription plan.');
      }

      if ((payload?.mode === 'in_place' || !payload?.checkoutUrl) && payload?.subscription) {
        setSubscription(payload.subscription);
        if (payload.seatUsage) {
          setSeatUsage(payload.seatUsage);
        } else {
          setSeatUsage((prev) => ({
            ...prev,
            maxUsers: payload.subscription.maxUsers ?? prev.maxUsers,
          }));
        }
        toast({
          title: payload.direction === 'downgrade' ? 'Plan Downgraded' : 'Plan Upgraded',
          description: payload.message || 'Your workspace subscription has been updated.',
          variant: 'success',
        });
        onSubscriptionChanged?.();
        return;
      }

      if (payload?.checkoutUrl) {
        window.location.assign(payload.checkoutUrl);
      } else {
        throw new Error('Checkout session did not return a redirect URL.');
      }
    } catch (err: any) {
      setCheckoutError(err?.message || 'Failed to update subscription plan.');
    } finally {
      setUpgradingPlan(null);
    }
  };

  const handleResumeAutoRenewal = async () => {
    setResuming(true);
    setCheckoutError(null);
    try {
      const headers = await resolveAuthHeaders();
      const res = await fetch('/api/billing/subscription/resume', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...headers,
        },
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(payload?.error || 'Failed to resume auto-renewal.');
      }

      if (payload.subscription) {
        setSubscription(payload.subscription);
      }
      toast({
        title: 'Auto-Renewal Resumed',
        description: payload.message || 'Your workspace plan will renew automatically.',
        variant: 'success',
      });
      onSubscriptionChanged?.();
    } catch (err: any) {
      setCheckoutError(err?.message || 'Unable to resume auto-renewal.');
    } finally {
      setResuming(false);
    }
  };

  const handleConfirmCancel = async () => {
    setCanceling(true);
    setCheckoutError(null);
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
        throw new Error(payload?.error || 'Failed to cancel auto-renewal at PayFast.');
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

  const handleSaveBillingProfile = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    setSavingProfile(true);
    setCheckoutError(null);
    try {
      const headers = await resolveAuthHeaders();
      const res = await fetch('/api/billing/profile', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          ...headers,
        },
        body: JSON.stringify({
          companyName,
          vatNumber,
          billingEmail,
          billingAddress,
        }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(payload?.error || 'Failed to save tax invoice billing details.');
      }
      toast({
        title: 'Billing Details Saved',
        description: 'Future PDF tax invoice downloads will include your updated company and VAT details.',
        variant: 'info',
      });
    } catch (err: any) {
      setCheckoutError(err?.message || 'Unable to save billing details.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleDownloadInvoicePdf = async (invoice: InvoiceRecord) => {
    setDownloadingInvoiceId(invoice.id);
    setCheckoutError(null);
    try {
      const headers = await resolveAuthHeaders();
      const res = await fetch(`/api/billing/invoices/${encodeURIComponent(invoice.id)}/pdf`, {
        method: 'GET',
        headers,
      });
      if (!res.ok) {
        const payload = await res.json().catch(() => ({}));
        throw new Error(payload?.error || 'Failed to generate PDF tax invoice.');
      }

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${invoice.invoiceNumber || invoice.id}.pdf`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } catch (err: any) {
      setCheckoutError(err?.message || 'Unable to download PDF tax invoice.');
    } finally {
      setDownloadingInvoiceId(null);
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
  const isPaidActive = activePlanId !== 'free' && subscription?.status === 'active';
  const canInPlaceManage = isPaidActive && !subscription?.cancelAtPeriodEnd;
  const isLegacyMissingToken = canManageBilling && canInPlaceManage && subscription?.hasGatewayToken === false;

  const handleSelectPaidPlan = (targetPlan: SubscriptionPlanDefinition) => {
    setCheckoutError(null);
    if (isLegacyMissingToken) {
      setCheckoutError(
        'This legacy subscription is missing a PayFast subscription token and cannot be switched automatically. Please contact support so we can update or cancel your recurring schedule without double-billing.'
      );
      return;
    }
    setPendingPlanChange(targetPlan);
  };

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
              ? 'Compare transparent ZAR monthly tiers, manage PayFast auto-renewal, and download formal PDF tax invoices.'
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
          <span>
            PayFast checkout is currently in fail-closed mode because merchant credentials are not configured on this server. Plan upgrades require active PayFast credentials.
          </span>
        </div>
      )}

      {isLegacyMissingToken && (
        <div
          className="p-4 rounded-xl bg-state-warning-bg border border-state-warning-border text-state-warning flex items-start gap-3 text-xs"
          data-testid="legacy-token-warning"
        >
          <AlertTriangle className="w-4 h-4 text-state-warning shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-semibold">Legacy subscription requires support assistance</p>
            <p>
              This paid workspace record does not have a linked PayFast subscription token. Self-serve cancellation and in-place plan changes are disabled to prevent duplicate or missed billing.{' '}
              <a href="/support" className="underline font-semibold focus-ring rounded">
                Contact support
              </a>{' '}
              to migrate or cancel safely.
            </p>
          </div>
        </div>
      )}

      {checkoutError && (
        <InlineAlert variant="error" className="p-4 rounded-xl gap-3 font-medium">
          <span>{checkoutError}</span>
        </InlineAlert>
      )}

      {/* Current Subscription & Quota Overview */}
      <div className="rounded-2xl border border-surface-200 bg-surface-100/60 p-5 space-y-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-surface-200 pb-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-surface-500">Current Plan</span>
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider bg-primary-100 text-primary-700 border border-primary-200">
                {activePlan.name}
              </span>
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                  subscription?.cancelAtPeriodEnd
                    ? 'bg-state-warning-bg text-state-warning border border-state-warning-border'
                    : 'bg-state-success-bg text-state-success border border-state-success-border'
                }`}
              >
                {subscription?.cancelAtPeriodEnd ? 'Cancels at period end' : subscription?.status || 'active'}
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
              <span>
                {subscription?.currentPeriodEnd
                  ? subscription.cancelAtPeriodEnd
                    ? `Active until ${formatDate(subscription.currentPeriodEnd)}`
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

            {canManageBilling && isPaidActive && subscription?.cancelAtPeriodEnd && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={handleResumeAutoRenewal}
                disabled={resuming}
                data-testid="resume-auto-renewal-btn"
                className="text-xs text-primary-700 border-primary-300 hover:bg-primary-50"
              >
                <RotateCcw className={`w-3.5 h-3.5 mr-1.5 ${resuming ? 'animate-spin' : ''}`} />
                {resuming ? 'Resuming...' : 'Resume Auto-Renewal'}
              </Button>
            )}
          </div>
        </div>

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
            const isPaid = plan.id !== 'free';
            const isLoadingThis = upgradingPlan === plan.id;

            return (
              <div
                key={plan.id}
                data-testid={`plan-card-${plan.id}`}
                className={`rounded-2xl border p-5 flex flex-col justify-between space-y-5 transition ${
                  isCurrent
                    ? 'border-primary-500 bg-primary-50/40 ring-1 ring-primary-500'
                    : plan.popular
                      ? 'border-primary-300 bg-surface-50 shadow-sm'
                      : 'border-surface-200 bg-surface-50'
                }`}
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-sm font-bold text-surface-900">{plan.name}</h4>
                    {plan.popular && !isCurrent && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-primary-100 text-primary-700">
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
                            onClick={() => handleSelectPaidPlan(plan)}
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

      {/* Optional Buyer Company & VAT Details for PDF Tax Invoices (Admin / Owner only) */}
      {canManageBilling && (
        <form
          onSubmit={handleSaveBillingProfile}
          className="rounded-2xl border border-surface-200 bg-surface-100/60 p-5 space-y-4"
          data-testid="billing-vat-profile-form"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-surface-900 flex items-center gap-2">
                <Building2 className="w-4 h-4 text-primary-600" />
                Tax Invoice Billing Details (Optional)
              </h3>
              <p className="text-xs text-surface-500 mt-0.5">
                Saved company and VAT registration details appear in the &ldquo;Bill To&rdquo; section of every downloaded PDF tax invoice.
              </p>
            </div>
            <Button type="submit" size="sm" variant="outline" disabled={savingProfile}>
              {savingProfile ? 'Saving...' : 'Save Billing Details'}
            </Button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label htmlFor="billing-company-name" className="block text-xs font-semibold text-surface-700">
                Company / Legal Name
              </label>
              <input
                id="billing-company-name"
                type="text"
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                placeholder="e.g. Table Bay Valuations (Pty) Ltd"
                maxLength={120}
                className="w-full rounded-lg border border-surface-300 bg-surface-50 px-3 py-2 text-xs text-surface-900 focus-ring"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="billing-vat-number" className="block text-xs font-semibold text-surface-700">
                Buyer VAT Registration Number
              </label>
              <input
                id="billing-vat-number"
                type="text"
                value={vatNumber}
                onChange={(e) => setVatNumber(e.target.value)}
                placeholder="e.g. 4123456789"
                maxLength={32}
                className="w-full rounded-lg border border-surface-300 bg-surface-50 px-3 py-2 text-xs font-mono text-surface-900 focus-ring"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="billing-email" className="block text-xs font-semibold text-surface-700">
                Accounts / Billing Email
              </label>
              <input
                id="billing-email"
                type="email"
                value={billingEmail}
                onChange={(e) => setBillingEmail(e.target.value)}
                placeholder="accounts@company.co.za"
                maxLength={120}
                className="w-full rounded-lg border border-surface-300 bg-surface-50 px-3 py-2 text-xs text-surface-900 focus-ring"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="billing-address" className="block text-xs font-semibold text-surface-700">
                Billing Address
              </label>
              <input
                id="billing-address"
                type="text"
                value={billingAddress}
                onChange={(e) => setBillingAddress(e.target.value)}
                placeholder="12 Riebeek Street, Cape Town, 8001"
                maxLength={240}
                className="w-full rounded-lg border border-surface-300 bg-surface-50 px-3 py-2 text-xs text-surface-900 focus-ring"
              />
            </div>
          </div>
        </form>
      )}

      {/* VAT-Ready PDF Tax Invoices & Payment Ledger (Admin / Owner only) */}
      {canManageBilling && (
      <div className="space-y-3 pt-4 border-t border-surface-200" data-testid="billing-invoices-section">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-surface-900 flex items-center gap-2">
              <Receipt className="w-4 h-4 text-primary-600" />
              Payment History &amp; PDF Tax Invoices
            </h3>
            <p className="text-xs text-surface-500 mt-0.5">
              Formal A4 PDF tax invoices recorded from verified PayFast subscription payments (15% SA VAT inclusive).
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
                Completed PayFast subscription tax invoices will appear here for immediate PDF download.
              </p>
            </div>
          }
        >
          <div className="overflow-x-auto rounded-2xl border border-surface-200">
            <table className="w-full text-left text-xs">
              <thead className="bg-surface-100 text-surface-600 uppercase text-[10px] tracking-wider">
                <tr>
                  <th className="px-4 py-3 font-bold">Invoice</th>
                  <th className="px-4 py-3 font-bold">Date</th>
                  <th className="px-4 py-3 font-bold">Description</th>
                  <th className="px-4 py-3 font-bold text-right">VAT (15%)</th>
                  <th className="px-4 py-3 font-bold text-right">Total</th>
                  <th className="px-4 py-3 font-bold">Status</th>
                  <th className="px-4 py-3 font-bold text-right">Tax Invoice</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-200 bg-surface-50">
                {invoices.map((inv) => {
                  const isDownloading = downloadingInvoiceId === inv.id;
                  return (
                    <tr key={inv.id} className="hover:bg-surface-100/60 transition-colors">
                      <td className="px-4 py-3 font-mono font-semibold text-surface-900">{inv.invoiceNumber}</td>
                      <td className="px-4 py-3 text-surface-600">{formatDate(inv.createdAt)}</td>
                      <td className="px-4 py-3 text-surface-800">{inv.description}</td>
                      <td className="px-4 py-3 text-right font-mono text-surface-600">
                        {formatZar(inv.vatZar, BILLING_ZAR_OPTIONS)}
                      </td>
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
                          disabled={isDownloading}
                          onClick={() => void handleDownloadInvoicePdf(inv)}
                          aria-label={`Download PDF tax invoice ${inv.invoiceNumber}`}
                        >
                          {isDownloading ? (
                            <RefreshCw className="w-3.5 h-3.5 mr-1 animate-spin" />
                          ) : (
                            <Download className="w-3.5 h-3.5 mr-1" />
                          )}
                          {isDownloading ? 'Generating...' : 'Download PDF'}
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </CollectionStateView>
      </div>
      )}

      <ConfirmDialog
        open={Boolean(pendingPlanChange)}
        onOpenChange={(open) => {
          if (!open) setPendingPlanChange(null);
        }}
        onConfirm={handleConfirmPlanChange}
        isLoading={Boolean(upgradingPlan)}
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
        isLoading={canceling}
        title="Cancel Recurring Auto-Renewal"
        description={`We will cancel your recurring PayFast subscription immediately. Your ${activePlan.name} workspace will remain active until ${formatDate(subscription?.currentPeriodEnd)}, and you will not be billed again after the current period ends.`}
        confirmText="Cancel Renewal"
        variant="destructive"
      />
    </div>
  );
};
