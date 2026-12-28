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
 *   - Generate downloadable VAT-ready text receipts from TransactionLedger records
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
 *   - 2026-12-28: Added Monthly/Annual billing toggle, prepaid dossier credit pack selector,
 *     tenant credit balance meter, server-validated promo/referral code input, and workspace
 *     referral code card.
 *   - 2026-12-24: Tracked invoice fetch errors separately from subscription errors and
 *     rendered payment history through CollectionStateView with an invoice retry handler.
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
  ArrowDownRight,
  RotateCcw,
  XCircle,
  Layers,
  Tag,
  Gift,
  Copy,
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
  listCreditPacks,
  listPublicPlans,
  type DossierCreditPackDefinition,
  type PaidPlanTier,
  type SubscriptionPlanDefinition,
} from '@/services/billing/planCatalog';
import type { BillingInterval, CreditPackId, PlanTier } from '@/services/billing/types';
import { formatZar } from '@/utils/formatters';

const BILLING_ZAR_OPTIONS = {
  spaceAfterSymbol: false,
  maximumFractionDigits: 2,
  omitWholeDecimals: true,
} as const;

export interface SubscriptionSnapshot {
  tenantId: string;
  planId: PlanTier;
  billingInterval?: BillingInterval;
  status: 'active' | 'past_due' | 'canceled' | 'incomplete';
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  exportQuota: number;
  exportsUsed: number;
  maxUsers: number;
  monthlyPriceZar: number;
  annualPriceZar?: number;
  cancelAtPeriodEnd: boolean;
  canceledAt?: string | null;
  updatedAt?: string | null;
}

export interface CreditBalanceSnapshot {
  availableCredits: number;
  lifetimeCredited: number;
  lifetimeDebited: number;
}

export interface ReferralSummarySnapshot {
  code: string;
  totalReferrals: number;
  earnedCredits: number;
  discountZar: number;
  rewardCredits: number;
}

interface AppliedCodeState {
  codeType: 'promo' | 'referral';
  code: string;
  label: string;
  discountZar: number;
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

function downloadVatReceipt(invoice: InvoiceRecord, tenantName: string): void {
  const lines = [
    'CAPEWISE URBAN PROPERTY INTELLIGENCE — TAX INVOICE / PAYMENT RECEIPT',
    '====================================================================',
    `Invoice Number : ${invoice.invoiceNumber}`,
    `Date           : ${formatDate(invoice.createdAt)}`,
    `Workspace      : ${tenantName || invoice.tenantId}`,
    `Tenant ID      : ${invoice.tenantId}`,
    `Payment Ref    : ${invoice.gatewayPaymentId}`,
    `Gateway        : ${invoice.gatewayId.toUpperCase()}`,
    `Status         : ${invoice.status.toUpperCase()}`,
    '--------------------------------------------------------------------',
    `Description    : ${invoice.description}`,
    `Subtotal (Excl): ${formatZar(invoice.subtotalZar, BILLING_ZAR_OPTIONS)}`,
    `VAT (15%)      : ${formatZar(invoice.vatZar, BILLING_ZAR_OPTIONS)}`,
    `Total (ZAR)    : ${formatZar(invoice.amountZar, BILLING_ZAR_OPTIONS)}`,
    '====================================================================',
    'Thank you for subscribing to CapeWise.',
  ].join('\n');

  const blob = new Blob([lines], { type: 'text/plain;charset=utf-8' });
  downloadBlob(blob, `${invoice.invoiceNumber}.txt`);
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
  const [creditPacks, setCreditPacks] = useState<DossierCreditPackDefinition[]>(() => listCreditPacks());
  const [creditBalance, setCreditBalance] = useState<CreditBalanceSnapshot>({
    availableCredits: 0,
    lifetimeCredited: 0,
    lifetimeDebited: 0,
  });
  const [referral, setReferral] = useState<ReferralSummarySnapshot | null>(null);
  const [billingInterval, setBillingInterval] = useState<BillingInterval>('monthly');
  const [codeInput, setCodeInput] = useState('');
  const [codeTypeSelection, setCodeTypeSelection] = useState<'promo' | 'referral'>('promo');
  const [validatingCode, setValidatingCode] = useState(false);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [appliedCode, setAppliedCode] = useState<AppliedCodeState | null>(null);
  const [purchasingPack, setPurchasingPack] = useState<CreditPackId | null>(null);
  const [invoices, setInvoices] = useState<InvoiceRecord[]>([]);
  const [pspConfigured, setPspConfigured] = useState(true);
  const [upgradingPlan, setUpgradingPlan] = useState<PaidPlanTier | null>(null);
  const [pendingPlanChange, setPendingPlanChange] = useState<SubscriptionPlanDefinition | null>(null);
  const [canceling, setCanceling] = useState(false);
  const [resuming, setResuming] = useState(false);
  const [showCancelConfirm, setShowCancelConfirm] = useState(false);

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
        if (subPayload.subscription.billingInterval === 'annual') {
          setBillingInterval('annual');
        }
      }
      if (subPayload.seatUsage) {
        setSeatUsage(subPayload.seatUsage);
      }
      if (subPayload.creditBalance) {
        setCreditBalance({
          availableCredits: Number(subPayload.creditBalance.availableCredits || 0),
          lifetimeCredited: Number(subPayload.creditBalance.lifetimeCredited || 0),
          lifetimeDebited: Number(subPayload.creditBalance.lifetimeDebited || 0),
        });
      }
      if (Array.isArray(subPayload.creditPacks) && subPayload.creditPacks.length > 0) {
        setCreditPacks(subPayload.creditPacks);
      }
      if (subPayload.referral) {
        setReferral(subPayload.referral);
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
          billingInterval,
          ...(appliedCode?.codeType === 'promo' ? { promoCode: appliedCode.code } : {}),
          ...(appliedCode?.codeType === 'referral' ? { referralCode: appliedCode.code } : {}),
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

  const handleValidateCode = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    const trimmed = codeInput.trim().toUpperCase();
    if (!trimmed) {
      setCodeError('Enter a promo or referral code to validate.');
      return;
    }
    setValidatingCode(true);
    setCodeError(null);
    try {
      const headers = await resolveAuthHeaders();
      const previewPlanId: PaidPlanTier =
        subscription?.planId && subscription.planId !== 'free' ? subscription.planId : 'pro';
      const bodyPayload =
        codeTypeSelection === 'promo'
          ? { promoCode: trimmed, planId: previewPlanId, billingInterval }
          : { referralCode: trimmed, planId: previewPlanId, billingInterval };
      const res = await fetch('/api/billing/validate-code', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...headers,
        },
        body: JSON.stringify(bodyPayload),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok || !payload.valid) {
        setAppliedCode(null);
        setCodeError(payload?.error || 'Code could not be validated.');
        return;
      }
      setAppliedCode({
        codeType: payload.codeType === 'referral' ? 'referral' : 'promo',
        code: payload.code || trimmed,
        label: payload.label || trimmed,
        discountZar: Number(payload.discountZar || 0),
      });
      toast({
        title: 'Discount Code Applied',
        description: `${payload.label || trimmed} will be applied at checkout.`,
        variant: 'success',
      });
    } catch (err: any) {
      setAppliedCode(null);
      setCodeError(err?.message || 'Unable to validate code.');
    } finally {
      setValidatingCode(false);
    }
  };

  const handleBuyCreditPack = async (packId: CreditPackId) => {
    setCheckoutError(null);
    setPurchasingPack(packId);
    try {
      const headers = await resolveAuthHeaders();
      const origin = window.location.origin;
      const res = await fetch('/api/billing/create-checkout-session', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...headers,
        },
        body: JSON.stringify({
          creditPackId: packId,
          ...(appliedCode?.codeType === 'promo' ? { promoCode: appliedCode.code } : {}),
          ...(appliedCode?.codeType === 'referral' ? { referralCode: appliedCode.code } : {}),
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
        throw new Error(payload?.error || 'Unable to start credit pack checkout.');
      }
      if (payload?.checkoutUrl) {
        window.location.assign(payload.checkoutUrl);
      } else {
        throw new Error('Checkout session did not return a redirect URL.');
      }
    } catch (err: any) {
      setCheckoutError(err?.message || 'Failed to start credit pack checkout.');
    } finally {
      setPurchasingPack(null);
    }
  };

  const handleCopyReferralCode = async () => {
    if (!referral?.code) return;
    try {
      await navigator.clipboard?.writeText(referral.code);
      toast({
        title: 'Referral Code Copied',
        description: `Share ${referral.code} to give R50 off and earn 1 free Tier 1 dossier credit.`,
        variant: 'success',
      });
    } catch {
      toast({
        title: 'Referral Code Ready',
        description: `Share ${referral.code} with a colleague.`,
        variant: 'info',
      });
    }
  };

  const handleResumeAutoRenewal = async () => {
    setResuming(true);
    setCheckoutError(null);
    try {
      const currentUser = auth.currentUser;
      if (!currentUser) {
        throw new Error('Authentication required to resume subscription.');
      }
      const idToken = await currentUser.getIdToken();
      const res = await fetch('/api/billing/subscription/resume', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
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
  const isPaidActive = activePlanId !== 'free' && subscription?.status === 'active';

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
                : subscription?.billingInterval === 'annual'
                  ? `${formatZar(activePlan.annualPriceZar, BILLING_ZAR_OPTIONS)} / year (incl. 15% VAT · 2 months free)`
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

        {/* Live Seat, Export Quota & Prepaid Credit Balance Meters */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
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

          <div className="p-4 rounded-xl bg-surface-50 border border-surface-200 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-surface-700 flex items-center gap-1.5">
                <Layers className="w-4 h-4 text-primary-600" />
                Prepaid Dossier Credits
              </span>
              <span className="font-mono font-bold text-surface-900" data-testid="billing-credit-balance">
                {creditBalance.availableCredits} available
              </span>
            </div>
            <div className="h-2 w-full bg-surface-200 rounded-full overflow-hidden">
              <div
                className="h-full transition-all duration-300 bg-primary-600"
                style={{
                  width: `${
                    creditBalance.lifetimeCredited > 0
                      ? Math.min(100, Math.round((creditBalance.availableCredits / creditBalance.lifetimeCredited) * 100))
                      : creditBalance.availableCredits > 0
                        ? 100
                        : 0
                  }%`,
                }}
              />
            </div>
            <p className="text-[11px] text-surface-500">
              {creditBalance.availableCredits > 0
                ? `${creditBalance.availableCredits} prepaid or referral dossier credit${creditBalance.availableCredits === 1 ? '' : 's'} ready for instant export.`
                : 'Buy a prepaid dossier credit pack below or refer a colleague to earn credits.'}
            </p>
          </div>
        </div>
      </div>

      {/* ZAR Monthly / Annual Plan Comparison */}
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-surface-900">
              {billingInterval === 'annual' ? 'Annual ZAR Subscription Tiers' : 'Monthly ZAR Subscription Tiers'}
            </h3>
            <p className="text-xs text-surface-500 mt-0.5">
              {billingInterval === 'annual'
                ? 'Billed annually in South African Rand (ZAR, incl. 15% VAT) with 2 months free via PayFast.'
                : 'All prices are billed in South African Rand (ZAR, VAT inclusive) via PayFast recurring subscriptions.'}
            </p>
          </div>

          <div
            role="group"
            aria-label="Subscription billing interval"
            data-testid="billing-interval-toggle"
            className="inline-flex items-center rounded-xl border border-surface-200 bg-surface-100 p-1 self-start"
          >
            <button
              type="button"
              aria-pressed={billingInterval === 'monthly'}
              data-testid="billing-toggle-monthly"
              onClick={() => setBillingInterval('monthly')}
              className={`min-h-[44px] px-4 py-2 rounded-lg text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] cursor-pointer ${
                billingInterval === 'monthly'
                  ? 'bg-primary-600 text-surface-50 shadow-sm'
                  : 'text-surface-700 hover:text-surface-900'
              }`}
            >
              Monthly
            </button>
            <button
              type="button"
              aria-pressed={billingInterval === 'annual'}
              data-testid="billing-toggle-annual"
              onClick={() => setBillingInterval('annual')}
              className={`inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2 rounded-lg text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] cursor-pointer ${
                billingInterval === 'annual'
                  ? 'bg-primary-600 text-surface-50 shadow-sm'
                  : 'text-surface-700 hover:text-surface-900'
              }`}
            >
              <span>Annual</span>
              <span className="px-1.5 py-0.5 rounded-full text-[10px] font-mono bg-state-success-bg text-state-success border border-state-success-border">
                2 mo free
              </span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
          {plans.map((plan) => {
            const isPaid = plan.id !== 'free';
            const currentInterval: BillingInterval = subscription?.billingInterval || 'monthly';
            const isCurrent =
              plan.id === activePlanId && (!isPaid || currentInterval === billingInterval);
            const isLoadingThis = upgradingPlan === plan.id;
            const showAnnual = billingInterval === 'annual' && isPaid;
            const displayedPrice = showAnnual ? plan.annualPriceZar : plan.monthlyPriceZar;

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
                      {formatZar(displayedPrice, BILLING_ZAR_OPTIONS)}
                    </span>
                    <span className="text-xs text-surface-500">
                      {showAnnual ? ' / yr' : ' / mo'}
                    </span>
                    {showAnnual && (
                      <p className="text-[11px] font-mono text-state-success mt-1">
                        Save {formatZar(plan.annualSavingsZar, BILLING_ZAR_OPTIONS)}/yr ({plan.annualSavingsPercent}% off · 2 months free)
                      </p>
                    )}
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
                      <Button type="button" size="sm" variant="outline" className="w-full text-xs min-h-[44px]" disabled>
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
                            className="w-full text-xs font-semibold min-h-[44px]"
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
                            ) : plan.id === activePlanId && currentInterval !== billingInterval ? (
                              <>
                                Switch to {billingInterval === 'annual' ? 'Annual' : 'Monthly'}
                                <ArrowUpRight className="w-3.5 h-3.5 ml-1" />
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
                      <Button type="button" size="sm" variant="outline" className="w-full text-xs min-h-[44px]" disabled>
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

      {/* Promo & Referral Code Input + Workspace Referral Share Card (Admin / Owner only) */}
      {canManageBilling && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-2">
          <div
            className="rounded-2xl border border-surface-200 bg-surface-50 p-5 space-y-3"
            data-testid="billing-promo-referral-section"
          >
            <div className="flex items-center gap-2">
              <Tag className="w-4 h-4 text-primary-600" />
              <h3 className="text-sm font-bold text-surface-900">Promo or Referral Code</h3>
            </div>
            <p className="text-xs text-surface-500">
              Apply a partner promo code or colleague&apos;s referral code (R50 off qualifying first order). Codes cannot be stacked.
            </p>
            <form onSubmit={handleValidateCode} className="space-y-3">
              <div className="flex items-center gap-2" role="group" aria-label="Discount code type">
                <button
                  type="button"
                  aria-pressed={codeTypeSelection === 'promo'}
                  onClick={() => setCodeTypeSelection('promo')}
                  className={`min-h-[44px] px-3 py-1.5 rounded-lg text-xs font-semibold border transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${
                    codeTypeSelection === 'promo'
                      ? 'border-primary-500 bg-primary-50 text-primary-700'
                      : 'border-surface-200 bg-surface-100 text-surface-600'
                  }`}
                >
                  Promo Code
                </button>
                <button
                  type="button"
                  aria-pressed={codeTypeSelection === 'referral'}
                  onClick={() => setCodeTypeSelection('referral')}
                  className={`min-h-[44px] px-3 py-1.5 rounded-lg text-xs font-semibold border transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${
                    codeTypeSelection === 'referral'
                      ? 'border-primary-500 bg-primary-50 text-primary-700'
                      : 'border-surface-200 bg-surface-100 text-surface-600'
                  }`}
                >
                  Referral Code
                </button>
              </div>
              <div className="flex flex-col sm:flex-row gap-2">
                <label htmlFor="billing-discount-code" className="sr-only">
                  Enter promo or referral code
                </label>
                <input
                  id="billing-discount-code"
                  data-testid="billing-code-input"
                  type="text"
                  value={codeInput}
                  onChange={(e) => setCodeInput(e.target.value)}
                  placeholder={codeTypeSelection === 'promo' ? 'e.g. PARTNER10' : 'e.g. CW-REF-123456'}
                  className="flex-1 min-h-[44px] rounded-xl border border-border-control bg-surface-50 px-3 py-2 text-xs font-mono text-surface-900 placeholder:text-fg-placeholder focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                />
                <Button
                  type="submit"
                  size="sm"
                  variant="outline"
                  disabled={validatingCode}
                  data-testid="billing-code-apply-btn"
                  className="min-h-[44px] text-xs font-semibold"
                >
                  {validatingCode ? 'Checking...' : 'Apply Code'}
                </Button>
              </div>
            </form>
            {codeError && (
              <p className="text-xs text-state-error font-medium" data-testid="billing-code-error">
                {codeError}
              </p>
            )}
            {appliedCode && (
              <div
                className="flex items-center justify-between gap-2 rounded-xl border border-state-success-border bg-state-success-bg px-3 py-2 text-xs text-state-success"
                data-testid="billing-code-applied"
              >
                <span>
                  <strong>{appliedCode.code}</strong> applied — {appliedCode.label} (saves{' '}
                  {formatZar(appliedCode.discountZar, BILLING_ZAR_OPTIONS)})
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setAppliedCode(null);
                    setCodeInput('');
                  }}
                  className="underline font-semibold cursor-pointer"
                >
                  Remove
                </button>
              </div>
            )}
          </div>

          <div
            className="rounded-2xl border border-surface-200 bg-surface-50 p-5 space-y-3"
            data-testid="billing-referral-card"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Gift className="w-4 h-4 text-primary-600" />
                <h3 className="text-sm font-bold text-surface-900">Give R50, Get 1 Free Dossier Credit</h3>
              </div>
              {referral && (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-primary-100 text-primary-700 font-mono">
                  {referral.earnedCredits} earned
                </span>
              )}
            </div>
            <p className="text-xs text-surface-600 leading-relaxed">
              Share your workspace referral code with colleagues. They get R50 off their first qualifying order, and you receive 1 free Tier 1 dossier credit once payment settles.
            </p>
            <div className="flex items-center gap-2">
              <div
                className="flex-1 min-h-[44px] flex items-center rounded-xl border border-surface-200 bg-surface-100 px-3 font-mono text-xs font-bold text-surface-900"
                data-testid="billing-referral-code-value"
              >
                {referral?.code || 'Generated on first billing load'}
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={handleCopyReferralCode}
                disabled={!referral?.code}
                className="min-h-[44px] text-xs"
              >
                <Copy className="w-3.5 h-3.5 mr-1.5" />
                Copy
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Prepaid Dossier Credit Packs */}
      <div className="space-y-4 pt-2 border-t border-surface-200" data-testid="billing-credit-packs-section">
        <div>
          <h3 className="text-sm font-bold text-surface-900 flex items-center gap-2">
            <Layers className="w-4 h-4 text-primary-600" />
            Prepaid Dossier Credit Packs
          </h3>
          <p className="text-xs text-surface-500 mt-0.5">
            One-time PayFast bundles for Tier 1 parcel dossiers (incl. 15% SA VAT). Credits never require repeated card checkouts and deduct automatically on export.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {creditPacks.map((pack) => {
            const isBuying = purchasingPack === pack.id;
            return (
              <div
                key={pack.id}
                data-testid={`credit-pack-card-${pack.id}`}
                className={`rounded-2xl border p-5 flex flex-col justify-between space-y-4 ${
                  pack.popular
                    ? 'border-primary-300 bg-surface-50 shadow-sm'
                    : 'border-surface-200 bg-surface-50'
                }`}
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-sm font-bold text-surface-900">{pack.name}</h4>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-state-success-bg text-state-success">
                      Save {pack.savingsPercent}%
                    </span>
                  </div>
                  <div>
                    <span className="text-2xl font-extrabold font-mono text-surface-900">
                      {formatZar(pack.priceZar, BILLING_ZAR_OPTIONS)}
                    </span>
                    <span className="text-xs text-surface-500 ml-1">
                      ({formatZar(pack.pricePerCreditZar, BILLING_ZAR_OPTIONS)} / credit)
                    </span>
                  </div>
                  <p className="text-[11px] font-mono text-surface-500">
                    {pack.credits} Tier 1 credits · VAT {formatZar(pack.vatBreakdown.vatZar, BILLING_ZAR_OPTIONS)} incl.
                  </p>
                  <p className="text-xs text-surface-600 leading-relaxed">{pack.tagline}</p>
                </div>

                {canManageBilling && (
                  <Button
                    type="button"
                    size="sm"
                    variant={pack.popular ? 'primary' : 'outline'}
                    disabled={Boolean(purchasingPack)}
                    data-testid={`buy-pack-${pack.id}`}
                    onClick={() => handleBuyCreditPack(pack.id)}
                    className="w-full min-h-[44px] text-xs font-semibold"
                  >
                    {isBuying ? (
                      <>
                        <RefreshCw className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                        Redirecting...
                      </>
                    ) : (
                      <>
                        Buy {pack.credits} Credits
                        <ArrowUpRight className="w-3.5 h-3.5 ml-1" />
                      </>
                    )}
                  </Button>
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
                        onClick={() => downloadVatReceipt(inv, tenantName || tenantId)}
                        aria-label={`Download receipt ${inv.invoiceNumber}`}
                      >
                        <Download className="w-3.5 h-3.5 mr-1" />
                        Download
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
            ? `${pendingPlanChange.monthlyPriceZar < activePlan.monthlyPriceZar ? 'Downgrade' : 'Upgrade'} to ${pendingPlanChange.name} (${billingInterval === 'annual' ? 'Annual' : 'Monthly'})`
            : 'Change Subscription Plan'
        }
        description={
          pendingPlanChange
            ? `Switch from ${activePlan.name} (${formatZar(
                subscription?.billingInterval === 'annual' ? activePlan.annualPriceZar : activePlan.monthlyPriceZar,
                BILLING_ZAR_OPTIONS
              )}${subscription?.billingInterval === 'annual' ? '/yr' : '/mo'}) to ${pendingPlanChange.name} (${formatZar(
                billingInterval === 'annual' ? pendingPlanChange.annualPriceZar : pendingPlanChange.monthlyPriceZar,
                BILLING_ZAR_OPTIONS
              )}${billingInterval === 'annual' ? '/yr' : '/mo'}). Workspace seats will change from ${activePlan.maxUsers} to ${pendingPlanChange.maxUsers} and monthly dossier export quota will change from ${activePlan.exportQuota.toLocaleString()} to ${pendingPlanChange.exportQuota.toLocaleString()}.`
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
        description={`Your ${activePlan.name} subscription will remain active until ${formatDate(subscription?.currentPeriodEnd)}. You will not be billed again after the current period ends.`}
        confirmText="Cancel Renewal"
        variant="destructive"
      />
    </div>
  );
};
