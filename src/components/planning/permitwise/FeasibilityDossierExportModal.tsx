/**
 * ============================================================
 * FILE: src/components/planning/permitwise/FeasibilityDossierExportModal.tsx
 * PURPOSE:
 *   Modal and printable view for the Immutable Feasibility Dossier (FEAT-PERM-004, FEAT-COMM-002).
 *   Renders institutional CapeWise planning report with cryptographic seal,
 *   statutory zoning rights, departure deltas, dual-model rates, and opportunity scores.
 *
 * RESPONSIBILITIES:
 *   - Display complete statutory feasibility dossier in modal supporting Dual Profiles:
 *       * Profile A (TIER_1_FACTUAL): Factual snapshot, base rights, GV valuation, non-reserved factual record boundary.
 *       * Profile B (TIER_2_FEASIBILITY): Full pre-feasibility, 3D envelope, departures, MCDA score.
 *   - Provide real Vector PDF binary generation & download via dossierPdfService (pdf-lib)
 *   - Provide 1-click Browser Print fallback
 *   - Display verifiable cryptographic SHA-256 seal & legal disclaimers (Act 36 of 2002 & SAPOA notice)
 *   - Register the dossier seal in the server ledger (PBI-032) with Bearer token authentication
 *   - Enforce guest-state guards and inline sign-in CTA for official ledger registration
 *
 * ARCHITECTURE ROLE:
 *   UI component consumed by ParcelPlanningTab.tsx and property due diligence workflows.
 *
 * KEY ELEMENTS:
 *   - FeasibilityDossierExportModal (main exported React component)
 *   - FeasibilityDossierExportModalProps
 *
 * DEPENDENCIES:
 *   - @/types/spatial (ErfRecord)
 *   - @/services/permitwise/FeasibilityDossierService (type-only: FeasibilityDossierPayload, DossierProfile)
 *   - @/services/dossierPdfService (buildDossierPdfFromPayload, dynamically imported on PDF download)
 *   - @/lib/firebase (auth)
 *   - @/utils/apiConfig (resolveApiUrl)
 *   - @/components/ui/Button
 *   - @/components/ui/ErrorState
 *   - lucide-react
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Added prepaid credit pack banner with live balance display,
 *     1-credit deduction button label, and post-export checkStatus() refresh.
 *   - 2026-12-30: Sent Bearer auth headers via fetchWithAuthRetry when calling
 *     POST /api/permitwise/parcels/:sg26/dossier/compile.
 *   - 2026-12-29: Added optional "Include STR Hospitality Appendix" toggle for
 *     TIER_2_FEASIBILITY dossiers, forwarded to POST /dossier/compile without adding
 *     any runtime service or PDF engine imports.
 *   - 2026-12-25: Moved dossier compilation to POST /api/permitwise/parcels/:sg26/dossier/compile
 *     with AbortController cancellation, stale-dossier clearing on switch, and ErrorState retry UI.
 *   - 2026-12-24: Deferred dossierPdfService import to handleDownloadVectorPdf and
 *     lazy-loaded CommercialSnapshotCheckoutModal via React.lazy + Suspense.
 *   - 2026-11-11 (Priority 1A): Aligned tier labels/prices with DOSSIER_TIERS from
 *     DossierTierComparisonTable, added wrapped View Sample PDF (Sea Point Example) footer
 *     link via SAMPLE_SEA_POINT_PDF_HREF, and migrated touched controls to surface/state tokens.
 *   - 2026-10-28 (PBI-039 Commercial Wedge): Integrated useDossierEntitlement hook
 *     for R199 (Profile A) and R450 (Profile B) PayFast checkout with 24h parcel access,
 *     instant modal payment polling, advisory print preview watermarking, and entitlement badges.
 *   - 2026-10-28 (PBI-032 Phase 2): Added Dual-Profile selector (Profile A vs Profile B),
 *     null-safe rendering guards preventing TypeError on TIER_1_FACTUAL, Bearer token
 *     injection in handleRegisterSeal, guest sign-in CTA, and institutional vector PDF
 *     binary download via buildDossierPdfFromPayload. Replaced dark:bg-surface-950 with
 *     design-token-compliant surface tokens (AGENTS.md §7).
 *   - 2026-10-25: Initial PBI-032 modal ledger action and seal registration.
 * ============================================================
 */

import React, { lazy, Suspense, useState, useEffect } from 'react';
import { ErfRecord } from '@/types/spatial';
import type {
  FeasibilityDossierPayload,
  DossierProfile,
} from '@/services/permitwise/FeasibilityDossierService';
import { useDossierEntitlement } from '@/hooks/useDossierEntitlement';
import { auth } from '@/lib/firebase';
import { downloadBlob, openPdfBytesForPreview } from '@/utils/blobDownload';
import { fetchActiveTenantBranding } from '@/services/branding/clientBranding';
import { buildBrandedFilename } from '@/services/branding/pdfBrandingAdapter';
import { fetchWithAuthRetry, resolveApiUrl } from '@/utils/apiConfig';
import { Button } from '@/components/ui/Button';
import { Checkbox } from '@/components/ui/Checkbox';
import { ErrorState } from '@/components/ui/ErrorState';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/Dialog';
import { cn } from '@/lib/utils';
import {
  DOSSIER_TIERS,
  DEFAULT_DOSSIER_PRIVACY_MODE,
  DossierPrivacyModeSelector,
  getPopiaWarrantyNotice,
  SAMPLE_SEA_POINT_PDF_HREF,
  type DossierPrivacyMode,
} from '@/components/commercial/DossierTierComparisonTable';
import { PROFILE_A_FACTUAL_SAFE_HARBOR_NOTICE } from '@/services/dossierStatutoryConstants';
import {
  X,
  Printer,
  ShieldCheck,
  Download,
  Copy,
  Check,
  FileText,
  AlertCircle,
  Scale,
  Building2,
  Info,
  CreditCard,
  Coins,
  Lock,
  CheckCircle2,
} from 'lucide-react';

const CommercialSnapshotCheckoutModal = lazy(() =>
  import('@/components/commercial/CommercialSnapshotCheckoutModal').then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  }))
);

export interface FeasibilityDossierExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  feature: ErfRecord;
  opportunityScore?: number;
  departuresCount?: number;
  hardBlockers?: string[];
  initialProfile?: DossierProfile;
}

export function normalizeVerificationPortalPath(rawPath: unknown, shortCode: string): string {
  const fallback = `/verify/${shortCode}`;
  if (typeof rawPath !== 'string') {
    return fallback;
  }
  const trimmed = rawPath.trim();
  if (!trimmed) {
    return fallback;
  }
  if (trimmed.startsWith('/api/reports/verify/')) {
    const suffix = trimmed.slice('/api/reports/verify/'.length);
    return suffix ? `/verify/${suffix}` : fallback;
  }
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return trimmed;
  }
  return fallback;
}

export const FeasibilityDossierExportModal: React.FC<FeasibilityDossierExportModalProps> = ({
  isOpen,
  onClose,
  feature,
  opportunityScore,
  departuresCount,
  hardBlockers,
  initialProfile = 'TIER_2_FEASIBILITY',
}) => {
  const [selectedProfile, setSelectedProfile] = useState<DossierProfile>(initialProfile);
  const [privacyMode, setPrivacyMode] = useState<DossierPrivacyMode>(DEFAULT_DOSSIER_PRIVACY_MODE);
  const [includeStrAppendix, setIncludeStrAppendix] = useState<boolean>(false);
  const [dossier, setDossier] = useState<FeasibilityDossierPayload | null>(null);
  const [isGenerating, setIsGenerating] = useState(true);
  const [generationError, setGenerationError] = useState<string | null>(null);
  const [compileAttempt, setCompileAttempt] = useState(0);
  const [isDownloadingPdf, setIsDownloadingPdf] = useState(false);
  const [isPreparingPreview, setIsPreparingPreview] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [copiedSeal, setCopiedSeal] = useState(false);
  const [sealState, setSealState] = useState<'idle' | 'registering' | 'registered' | 'error'>('idle');
  const [sealInfo, setSealInfo] = useState<{ shortCode: string; verificationPath: string } | null>(null);
  const [sealError, setSealError] = useState<string | null>(null);
  const [isCommercialCheckoutOpen, setIsCommercialCheckoutOpen] = useState(false);
  const [guestEntitledToken, setGuestEntitledToken] = useState<string | null>(null);

  const sg26Code = feature.propertyId || dossier?.property?.sg26Code || '';
  const erfLabel = dossier?.property?.erfNumber || feature.erfNumber || 'Parcel';
  const suburbLabel = dossier?.property?.suburb || feature.suburb || 'Cape Town';

  const {
    isEntitled,
    entitlementSource,
    entitlementToken,
    expiresAt: entitlementExpiresAt,
    planId: subscriptionPlanId,
    exportsUsed: subscriptionExportsUsed,
    exportQuota: subscriptionExportQuota,
    quotaExhausted: subscriptionQuotaExhausted,
    creditBalance,
    isLoading: isEntitlementLoading,
    isCheckingOut,
    checkoutError,
    checkStatus,
    startCheckout,
  } = useDossierEntitlement({
    sg26: sg26Code,
    profile: selectedProfile,
    erfNumber: erfLabel,
    suburb: suburbLabel,
  });

  const effectiveIsEntitled = isEntitled || Boolean(guestEntitledToken);
  const effectiveToken = entitlementToken || guestEntitledToken;
  const isSubscriptionEntitled = isEntitled && entitlementSource === 'subscription';
  const isCreditPackEntitled =
    isEntitled && entitlementSource === 'credit_pack' && creditBalance !== null && creditBalance > 0;
  const remainingSubscriptionExports =
    subscriptionExportQuota !== null && subscriptionExportsUsed !== null
      ? Math.max(0, subscriptionExportQuota - subscriptionExportsUsed)
      : null;
  const formattedPlanLabel = subscriptionPlanId
    ? subscriptionPlanId === 'free'
      ? 'Free Pilot'
      : subscriptionPlanId.charAt(0).toUpperCase() + subscriptionPlanId.slice(1)
    : 'Workspace';

  useEffect(() => {
    setSelectedProfile(initialProfile);
  }, [initialProfile, isOpen]);

  // Compile / refresh dossier server-side when parcel, profile, or retry changes
  useEffect(() => {
    if (!isOpen) return;

    const controller = new AbortController();
    const compileParcelId = (
      feature.propertyId ||
      (feature as unknown as { sg26Code?: string }).sg26Code ||
      feature.id ||
      (feature.erfNumber ? `ERF-${feature.erfNumber}` : 'parcel')
    ).trim();

    setDossier(null);
    setGenerationError(null);
    setIsGenerating(true);
    setSealState('idle');
    setSealInfo(null);
    setSealError(null);
    setPdfError(null);

    const compileDossier = async () => {
      try {
        const resp = await fetchWithAuthRetry(
          resolveApiUrl(`/api/permitwise/parcels/${encodeURIComponent(compileParcelId)}/dossier/compile`),
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: controller.signal,
            body: JSON.stringify({
              feature,
              profile: selectedProfile,
              opportunityScore,
              departuresCount,
              hardBlockers,
              ...(selectedProfile === 'TIER_2_FEASIBILITY' && includeStrAppendix
                ? { strHospitality: { enabled: true } }
                : {}),
            }),
          }
        );

        const body = await resp.json().catch(() => null as Record<string, unknown> | null);

        if (!resp.ok) {
          const message =
            (body && typeof body.error === 'string' && body.error.trim()) ||
            `Failed to compile feasibility dossier (HTTP ${resp.status}).`;
          throw new Error(message);
        }

        if (
          !body ||
          typeof body !== 'object' ||
          !('property' in body) ||
          !('legalAndProvenance' in body)
        ) {
          throw new Error('Server returned an invalid feasibility dossier payload.');
        }

        if (controller.signal.aborted) return;
        setDossier(body as unknown as FeasibilityDossierPayload);
        setIsGenerating(false);
      } catch (err) {
        if (controller.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
          return;
        }
        console.error('Failed to compile feasibility dossier:', err);
        const message =
          err instanceof Error && err.message.trim()
            ? err.message
            : 'Unable to compile feasibility dossier. Please check your connection and try again.';
        setGenerationError(message);
        setIsGenerating(false);
      }
    };

    void compileDossier();

    return () => {
      controller.abort();
    };
  }, [isOpen, feature, selectedProfile, includeStrAppendix, opportunityScore, departuresCount, hardBlockers, compileAttempt]);

  if (!isOpen) return null;

  const handlePrint = async () => {
    if (!dossier || isPreparingPreview) return;
    setIsPreparingPreview(true);
    setPdfError(null);

    try {
      const brandingPromise = fetchActiveTenantBranding();
      const { buildDossierPdfFromPayload } = await import('@/services/dossierPdfService');
      const resolvedBranding = await brandingPromise;
      const pdfBytes = await buildDossierPdfFromPayload(dossier, {
        branding: resolvedBranding,
        advisoryWatermark: !effectiveIsEntitled,
      });

      const erf = dossier.property.erfNumber || 'Parcel';
      const suburb = dossier.property.suburb.replace(/\s+/g, '-') || 'CapeTown';
      const suffix = effectiveIsEntitled
        ? `Dossier-${suburb}-Erf${erf}-${dossier.dossierProfile}.pdf`
        : `Dossier-${suburb}-Erf${erf}-${dossier.dossierProfile}-Preview.pdf`;
      const filename = buildBrandedFilename(resolvedBranding, suffix, {
        defaultFilename: `CapeWise-${suffix}`,
      });
      openPdfBytesForPreview(pdfBytes, filename);
    } catch (err) {
      console.error('Failed to prepare vector PDF preview:', err);
      setPdfError(err instanceof Error ? err.message : 'Unable to prepare printable PDF preview.');
    } finally {
      setIsPreparingPreview(false);
    }
  };

  const handleCopySeal = () => {
    if (!dossier) return;
    navigator.clipboard.writeText(dossier.legalAndProvenance.cryptographicSealSha256);
    setCopiedSeal(true);
    setTimeout(() => setCopiedSeal(false), 2000);
  };

  // PBI-032: register the computed dossier in the server seal ledger so the
  // public /api/reports/verify endpoint can resolve the short code.
  // Injects Bearer token from Firebase Auth.
  const handleRegisterSeal = async (): Promise<string | null> => {
    if (!dossier || !feature.center) {
      setSealError('Missing dossier or parcel center — cannot anchor the seal.');
      setSealState('error');
      return null;
    }

    const idToken = await auth.currentUser?.getIdToken().catch(() => null);
    if (!idToken) {
      setSealError('Sign in required to register official cryptographic seal on server ledger.');
      setSealState('error');
      return null;
    }

    setSealState('registering');
    setSealError(null);
    try {
      const resp = await fetch(
        resolveApiUrl(`/api/permitwise/parcels/${encodeURIComponent(dossier.property.sg26Code)}/dossier`),
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            dossierPayload: dossier,
            coordinates: [feature.center.lng, feature.center.lat],
          }),
        }
      );
      const json = await resp.json().catch(() => ({} as Record<string, unknown>));
      if (!resp.ok) {
        if (resp.status === 401) {
          throw new Error('Sign-in required to register official cryptographic seal.');
        }
        throw new Error(String(json?.error || `Registration failed (HTTP ${resp.status})`));
      }

      const shortCode = String(json.shortCode || dossier.legalAndProvenance.shortCode);
      const verificationPath = normalizeVerificationPortalPath(json.verificationPath, shortCode);
      setSealInfo({ shortCode, verificationPath });
      setSealState('registered');
      dossier.legalAndProvenance.shortCode = shortCode;
      return shortCode;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Seal registration failed.';
      setSealError(msg);
      setSealState('error');
      return null;
    }
  };

  // Real Vector PDF download using pdf-lib (buildDossierPdfFromPayload)
  const handleDownloadVectorPdf = async () => {
    if (!dossier) return;

    if (!auth.currentUser && !effectiveToken) {
      setIsCommercialCheckoutOpen(true);
      return;
    }

    if (!effectiveIsEntitled) {
      if (!auth.currentUser) {
        setIsCommercialCheckoutOpen(true);
        return;
      }
      const unlocked = await startCheckout();
      if (!unlocked) return;
    }

    setIsDownloadingPdf(true);
    setPdfError(null);

    try {
      // Auto-register seal if not yet registered. Block the download until
      // registration succeeds (QDR-130: extend until fulfilled — do not ship an
      // unregistered/unsealed paid artifact).
      if (sealState !== 'registered') {
        const registered = await handleRegisterSeal();
        if (!registered) {
          setPdfError('Seal registration failed — download blocked until the seal is registered. Please retry.');
          return;
        }
      }

      // Generate institutional vector PDF binary (dynamically imported to defer pdf-lib)
      const brandingPromise = fetchActiveTenantBranding();
      const { buildDossierPdfFromPayload } = await import('@/services/dossierPdfService');
      const resolvedBranding = await brandingPromise;
      const pdfBytes = await buildDossierPdfFromPayload(dossier, { branding: resolvedBranding });

      // Trigger browser download
      const blob = new Blob([pdfBytes], { type: 'application/pdf' });
      const erf = dossier.property.erfNumber || 'Parcel';
      const suburb = dossier.property.suburb.replace(/\s+/g, '-') || 'CapeTown';
      const filename = buildBrandedFilename(
        resolvedBranding,
        `Dossier-${suburb}-Erf${erf}-${dossier.dossierProfile}.pdf`,
        {
          defaultFilename: `CapeWise-Dossier-${suburb}-Erf${erf}-${dossier.dossierProfile}.pdf`,
        }
      );
      downloadBlob(blob, filename);
      if (auth.currentUser) {
        await checkStatus();
      }
    } catch (err) {
      console.error('Failed to generate vector PDF:', err);
      setPdfError(err instanceof Error ? err.message : 'Vector PDF generation failed.');
    } finally {
      setIsDownloadingPdf(false);
    }
  };

  const isAuthenticated = Boolean(auth.currentUser);

  return (
    <>
    <Dialog open={true} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent
        size="2xl"
        hideCloseButton
        className="bg-elevated border-border-default rounded-2xl max-h-[90vh] flex flex-col shadow-2xl overflow-hidden p-0 gap-0"
      >
        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-border-default flex items-center justify-between bg-muted/80">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-primary-600 text-white flex items-center justify-center shadow-sm">
              <FileText className="w-4 h-4" />
            </div>
            <div>
              <DialogTitle className="text-sm font-bold text-fg-primary">
                Statutory Feasibility Dossier
              </DialogTitle>
              <DialogDescription className="text-[11px] text-surface-500 font-mono">
                {dossier
                  ? dossier.dossierId
                  : generationError
                  ? 'Compilation failed — retry required'
                  : 'Generating report snapshot…'}
              </DialogDescription>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close export modal"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-surface-500 hover:text-surface-700 hover:bg-surface-200 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5 text-xs text-fg-secondary">
          {/* Dual-Profile Segmented Selector */}
          <div className="flex rounded-xl bg-surface-200/60 p-1 border border-surface-200">
            <button
              type="button"
              onClick={() => setSelectedProfile('TIER_1_FACTUAL')}
              className={cn(
                'flex-1 min-h-[44px] py-1.5 px-3 rounded-lg text-xs font-semibold transition-all cursor-pointer text-left',
                selectedProfile === 'TIER_1_FACTUAL'
                  ? 'bg-surface-50 text-surface-900 shadow-sm border border-surface-200'
                  : 'text-surface-600 hover:text-surface-900'
              )}
            >
              <span className="block font-bold">{DOSSIER_TIERS.TIER_1_FACTUAL.title}</span>
              <span className="text-[10px] text-surface-600 font-normal">
                {DOSSIER_TIERS.TIER_1_FACTUAL.shortLabel} · Public Records & Rates (Act 36 of 2002 Safe Harbor)
              </span>
            </button>
            <button
              type="button"
              onClick={() => setSelectedProfile('TIER_2_FEASIBILITY')}
              className={cn(
                'flex-1 min-h-[44px] py-1.5 px-3 rounded-lg text-xs font-semibold transition-all cursor-pointer text-left',
                selectedProfile === 'TIER_2_FEASIBILITY'
                  ? 'bg-surface-50 text-primary-600 dark:text-primary-400 shadow-sm border border-surface-200'
                  : 'text-surface-600 hover:text-surface-900'
              )}
            >
              <span className="block font-bold">{DOSSIER_TIERS.TIER_2_FEASIBILITY.title}</span>
              <span className="text-[10px] text-surface-600 font-normal">
                {DOSSIER_TIERS.TIER_2_FEASIBILITY.shortLabel} · 3D Massing, Departures & Scoring
              </span>
            </button>
          </div>

          {selectedProfile === 'TIER_2_FEASIBILITY' && (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-surface-200 bg-surface-100/70 px-3.5 py-2.5 min-h-[44px]">
              <label
                htmlFor="include-str-appendix-checkbox"
                className="flex-1 cursor-pointer"
              >
                <span className="block text-xs font-semibold text-surface-900">
                  Include Short-Term Rental (STR) Compliance &amp; Rates Appendix
                </span>
                <span className="block text-[11px] text-surface-600">
                  Appends DMS 2015 hospitality screening, Item 137 parking, and FY2026/27 residential-to-commercial rates delta.
                </span>
              </label>
              <Checkbox
                id="include-str-appendix-checkbox"
                checked={includeStrAppendix}
                onCheckedChange={(checked) => setIncludeStrAppendix(checked === true)}
              />
            </div>
          )}

          {isGenerating ? (
            <div className="py-12 text-center space-y-3" role="status" aria-busy="true">
              <div className="w-8 h-8 border-2 border-primary-500 border-t-transparent rounded-full animate-spin mx-auto" />
              <p className="text-xs text-surface-600">
                Compiling {DOSSIER_TIERS[selectedProfile].shortLabel} records…
              </p>
            </div>
          ) : generationError || !dossier ? (
            <ErrorState
              title="Unable to compile feasibility dossier"
              error={generationError || 'The feasibility dossier could not be compiled. Please try again.'}
              onRetry={() => setCompileAttempt((attempt) => attempt + 1)}
            />
          ) : (
            <>
              {/* Commercial Entitlement Status Banner */}
              {isEntitlementLoading && !effectiveIsEntitled ? (
                <div
                  className="p-3 rounded-xl bg-surface-100 border border-surface-200 text-surface-600 flex items-center gap-2.5 text-xs"
                  role="status"
                  aria-busy="true"
                >
                  <span
                    className="w-3.5 h-3.5 border-2 border-primary-500 border-t-transparent rounded-full animate-spin shrink-0"
                    aria-hidden="true"
                  />
                  <span>Checking 24-hour parcel access status…</span>
                </div>
              ) : effectiveIsEntitled ? (
                isSubscriptionEntitled && subscriptionPlanId === 'free' ? (
                  <div
                    className="p-3 rounded-xl bg-state-success-bg border border-state-success-border text-state-success flex items-center justify-between text-xs"
                    data-testid="free-pilot-entitlement-banner"
                  >
                    <div className="flex items-center gap-2.5">
                      <CheckCircle2 className="w-4 h-4 text-state-success shrink-0" />
                      <div>
                        <span className="font-bold">Free Pilot Export Quota Active</span>
                        <span className="text-[10px] block text-state-success">
                          {remainingSubscriptionExports !== null && subscriptionExportQuota !== null
                            ? `${remainingSubscriptionExports} of ${subscriptionExportQuota} Free Pilot exports remaining this monthly cycle`
                            : 'Free Pilot monthly dossier export quota active'}
                        </span>
                      </div>
                    </div>
                    <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-state-success-solid text-state-success-on-solid shadow-xs">
                      FREE PILOT
                    </span>
                  </div>
                ) : isSubscriptionEntitled ? (
                  <div
                    className="p-3 rounded-xl bg-state-success-bg border border-state-success-border text-state-success flex items-center justify-between text-xs"
                    data-testid="subscription-entitlement-banner"
                  >
                    <div className="flex items-center gap-2.5">
                      <CheckCircle2 className="w-4 h-4 text-state-success shrink-0" />
                      <div>
                        <span className="font-bold">{formattedPlanLabel} Workspace Subscription Active</span>
                        <span className="text-[10px] block text-state-success">
                          {remainingSubscriptionExports !== null && subscriptionExportQuota !== null
                            ? `${remainingSubscriptionExports} of ${subscriptionExportQuota} monthly workspace exports remaining`
                            : `Included with your ${formattedPlanLabel} workspace plan`}
                        </span>
                      </div>
                    </div>
                    <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-state-success-solid text-state-success-on-solid shadow-xs">
                      UNLOCKED
                    </span>
                  </div>
                ) : isCreditPackEntitled ? (
                  <div
                    className="p-3 rounded-xl bg-state-success-bg border border-state-success-border text-state-success flex items-center justify-between text-xs"
                    data-testid="credit-pack-entitlement-banner"
                  >
                    <div className="flex items-center gap-2.5">
                      <Coins className="w-4 h-4 text-state-success shrink-0" aria-hidden="true" />
                      <div>
                        <span className="font-bold">
                          Prepaid Credits Active ({creditBalance} {creditBalance === 1 ? 'credit' : 'credits'} remaining)
                        </span>
                        <span className="text-[10px] block text-state-success">
                          Exporting this official sealed PDF uses 1 prepaid workspace credit.
                        </span>
                      </div>
                    </div>
                    <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-state-success-solid text-state-success-on-solid shadow-xs">
                      PREPAID CREDITS
                    </span>
                  </div>
                ) : (
                  <div className="p-3 rounded-xl bg-state-success-bg border border-state-success-border text-state-success flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2.5">
                      <CheckCircle2 className="w-4 h-4 text-state-success shrink-0" />
                      <div>
                        <span className="font-bold">24-Hour Parcel Access Active</span>
                        <span className="text-[10px] block text-state-success">
                          Unlimited institutional vector PDF re-downloads for Erf {erfLabel} ({DOSSIER_TIERS[selectedProfile].shortLabel})
                        </span>
                      </div>
                    </div>
                    <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-state-success-solid text-state-success-on-solid shadow-xs">
                      UNLOCKED
                    </span>
                  </div>
                )
              ) : subscriptionQuotaExhausted ? (
                <div
                  className="p-3.5 rounded-xl bg-state-warning-bg border border-state-warning-border text-state-warning space-y-2"
                  data-testid="subscription-quota-exhausted-banner"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <AlertCircle className="w-4 h-4 text-state-warning shrink-0" />
                      <div>
                        <span className="text-xs font-bold block">
                          Monthly Workspace Export Quota Exhausted ({subscriptionExportsUsed ?? 0} / {subscriptionExportQuota ?? 0})
                        </span>
                        <p className="text-[10px] leading-relaxed">
                          Your {formattedPlanLabel} plan has reached its monthly dossier export limit. Upgrade your workspace plan in Billing &amp; Plans or unlock this parcel individually below.
                        </p>
                      </div>
                    </div>
                    <a
                      href="/app/settings?tab=billing"
                      data-testid="quota-exhausted-billing-link"
                      className="inline-flex items-center gap-1 rounded-lg border border-state-warning-border bg-surface-50 px-2.5 py-1.5 text-[11px] font-bold text-surface-900 hover:bg-surface-100 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring shrink-0"
                    >
                      Manage Billing &amp; Plans
                    </a>
                  </div>
                  {checkoutError && (
                    <div className="p-2 rounded-lg bg-state-error/10 border border-state-error/20 text-state-error text-[10px] flex items-center gap-1.5" role="alert">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>{checkoutError}</span>
                    </div>
                  )}
                </div>
              ) : (
                <div className="p-3.5 rounded-xl bg-surface-100 border border-surface-200 space-y-2">
                  <div className="flex items-start justify-between">
                    <div className="flex items-center gap-2.5">
                      <div className="w-8 h-8 rounded-lg bg-state-success-solid text-state-success-on-solid flex items-center justify-center shrink-0 shadow-xs">
                        <Lock className="w-4 h-4" />
                      </div>
                      <div>
                        <span className="text-xs font-bold text-surface-900">
                          {DOSSIER_TIERS[selectedProfile].title}
                        </span>
                        <p className="text-[10px] text-surface-600">
                          {DOSSIER_TIERS[selectedProfile].summary} Includes 24h access.
                        </p>
                      </div>
                    </div>
                    <div className="text-right">
                      <span className="text-sm font-black text-state-success">
                        R{DOSSIER_TIERS[selectedProfile].priceZar}
                      </span>
                      <span className="text-caption text-surface-500 block font-mono">one-time</span>
                    </div>
                  </div>
                  {checkoutError && (
                    <div className="p-2 rounded-lg bg-state-error/10 border border-state-error/20 text-state-error text-[10px] flex items-center gap-1.5" role="alert">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>{checkoutError}</span>
                    </div>
                  )}
                </div>
              )}

              {/* Dossier Header Card */}
              <div className="p-4 rounded-xl border border-surface-200 bg-surface-100 space-y-2">
                <div className="flex justify-between items-start">
                  <div>
                    <span className="text-[10px] font-bold uppercase tracking-wider text-primary-600">
                      CapeWise Property Intelligence
                    </span>
                    <h2 className="text-lg font-black text-surface-900 mt-0.5">
                      ERF {dossier.property.erfNumber} • {dossier.property.suburb}
                    </h2>
                    <p className="text-[11px] text-surface-600 font-mono">
                      SG26: {dossier.property.sg26Code} · Extent: {dossier.property.extentM2.toLocaleString()} m²
                    </p>
                    <p className="text-[10px] text-surface-500 font-mono mt-0.5">
                      Owner: {dossier.property.registeredOwner}
                    </p>
                  </div>

                  {/* Profile Badge / Opportunity Score */}
                  <div className="text-right">
                    {dossier.dossierProfile === 'TIER_2_FEASIBILITY' && dossier.opportunityScoring ? (
                      <>
                        <span className="px-2.5 py-1 rounded-full text-xs font-extrabold font-mono bg-primary-500/10 text-primary-600 border border-primary-500/20">
                          Score: {dossier.opportunityScoring.score}/100
                        </span>
                        <span className="text-[10px] text-surface-500 block mt-1">
                          {dossier.opportunityScoring.tier}
                        </span>
                      </>
                    ) : (
                      <>
                        <span className="px-2.5 py-1 rounded-full text-xs font-bold font-mono bg-state-success/10 text-state-success border border-state-success/20">
                          Tier 1 (R199)
                        </span>
                        <span className="text-[10px] text-surface-500 block mt-1">
                          Statutory Safe Harbor
                        </span>
                      </>
                    )}
                  </div>
                </div>
              </div>

              {/* 1. Cadastral & Zoning Schedule */}
              <div className="space-y-2">
                <div className="flex items-center justify-between border-b border-border-default pb-1">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-fg-primary flex items-center gap-1.5">
                    <Building2 className="w-3.5 h-3.5 text-primary-600" />
                    1. Statutory Zoning Schedule (DMS 2015)
                  </h4>
                  <span className="text-[10px] font-mono text-surface-500 font-bold">
                    Zone: {dossier.zoning.code}
                  </span>
                </div>

                {/* Profile B: Dimensional Envelope Parameters */}
                {dossier.dossierProfile === 'TIER_2_FEASIBILITY' && dossier.statutoryEnvelope ? (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <div className="p-2.5 rounded-lg bg-muted/50 border border-border-default">
                      <span className="text-[10px] text-fg-secondary block">Permissible Height</span>
                      <span className="font-bold text-fg-primary">
                        {dossier.statutoryEnvelope.permissibleHeightM}m
                      </span>
                    </div>
                    <div className="p-2.5 rounded-lg bg-muted/50 border border-border-default">
                      <span className="text-[10px] text-fg-secondary block">Floor Factor</span>
                      <span className="font-bold text-fg-primary">
                        {dossier.statutoryEnvelope.floorFactor}
                      </span>
                    </div>
                    <div className="p-2.5 rounded-lg bg-muted/50 border border-border-default">
                      <span className="text-[10px] text-fg-secondary block">Max Permissible GFA</span>
                      <span className="font-bold text-fg-primary">
                        {dossier.statutoryEnvelope.permissibleGfaM2.toLocaleString()} m²
                      </span>
                    </div>
                    <div className="p-2.5 rounded-lg bg-muted/50 border border-border-default">
                      <span className="text-[10px] text-fg-secondary block">Max Coverage Footprint</span>
                      <span className="font-bold text-fg-primary">
                        {dossier.statutoryEnvelope.maxCoverageFootprintM2.toLocaleString()} m²
                      </span>
                    </div>
                  </div>
                ) : (
                  /* Profile A: Factual Safe-Harbor Display */
                  <div className="p-3 rounded-lg bg-muted/60 border border-border-default">
                    <p className="text-[11px] text-fg-secondary">
                      <span className="font-semibold text-fg-primary">Zoning Designation:</span>{' '}
                      {dossier.zoning.code} ({dossier.zoning.category} • {dossier.zoning.schemeName})
                    </p>
                    <p className="text-[10px] text-surface-500 mt-1">
                      {PROFILE_A_FACTUAL_SAFE_HARBOR_NOTICE}
                    </p>
                  </div>
                )}

                <div className="pt-2 space-y-1.5">
                  <div>
                    <span className="text-[11px] font-semibold text-fg-primary">
                      Primary Permitted Uses:{' '}
                    </span>
                    <span className="text-[11px] text-fg-secondary">
                      {dossier.zoning.primaryRights.length > 0 ? dossier.zoning.primaryRights.join(', ') : 'None listed'}
                    </span>
                  </div>
                  <div>
                    <span className="text-[11px] font-semibold text-fg-primary">
                      Consent Uses (Application Required):{' '}
                    </span>
                    <span className="text-[11px] text-fg-secondary">
                      {dossier.zoning.consentUses.length > 0 ? dossier.zoning.consentUses.join(', ') : 'None listed'}
                    </span>
                  </div>
                </div>
              </div>

              {/* 2. Municipal Rates & Dual-Model Judicial Notice */}
              <div className="space-y-2">
                <div className="flex items-center justify-between border-b border-border-default pb-1">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-fg-primary flex items-center gap-1.5">
                    <Scale className="w-3.5 h-3.5 text-primary-600" />
                    2. Municipal Rates Assessment & Judicial Notice
                  </h4>
                  <span className="text-[10px] font-mono text-surface-500">
                    Valuation: {dossier.municipalRates.valuationZar ? `R${dossier.municipalRates.valuationZar.toLocaleString()}` : 'Unvalued'}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div className="p-2.5 rounded-lg bg-muted/50 border border-border-default">
                    <span className="text-[10px] text-surface-500 font-semibold block">
                      Promulgated Tariff (coctFY2025)
                    </span>
                    <span className="text-xs font-bold text-fg-primary">
                      {dossier.municipalRates.promulgatedModel.monthlyRatesZar != null
                        ? `R${dossier.municipalRates.promulgatedModel.monthlyRatesZar.toLocaleString()} / mo`
                        : 'Tariff Unavailable'}
                    </span>
                    <span className="text-caption text-fg-secondary block mt-0.5">
                      {dossier.municipalRates.promulgatedModel.description}
                    </span>
                  </div>

                  <div className="p-2.5 rounded-lg bg-muted/50 border border-border-default">
                    <span className="text-[10px] text-surface-500 font-semibold block">
                      City Amended 2026/27 Rate
                    </span>
                    <span className="text-xs font-bold text-fg-primary">
                      {dossier.municipalRates.interimUniformModel.monthlyRatesZar != null
                        ? `R${dossier.municipalRates.interimUniformModel.monthlyRatesZar.toLocaleString()} / mo`
                        : 'Tariff Unavailable'}
                    </span>
                    <span className="text-caption text-fg-secondary block mt-0.5">
                      {dossier.municipalRates.interimUniformModel.description}
                    </span>
                  </div>
                </div>

                <div className="p-2 rounded-lg bg-state-warning/10 border border-state-warning/20 text-[10px] text-state-warning flex items-start gap-1.5">
                  <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <p className="leading-tight">{dossier.municipalRates.judicialNotice}</p>
                </div>
              </div>

              {/* 3. Section 42 Departure Variance Status (Profile B Only) */}
              {dossier.dossierProfile === 'TIER_2_FEASIBILITY' && dossier.departures ? (
                <div className="space-y-2">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-fg-primary border-b border-border-default pb-1">
                    3. Section 42 Departure Variance Assessment
                  </h4>
                  <div className="p-3 rounded-lg bg-muted/50 border border-border-default flex items-center justify-between">
                    <div>
                      <span className="font-semibold block text-fg-primary">
                        {dossier.departures.hasDepartures
                          ? `${dossier.departures.requiredDeparturesCount} Departure(s) Identified`
                          : '0 Statutory Departures Required (Compliant Envelope)'}
                      </span>
                      <span className="text-[10px] text-surface-500">
                        {dossier.departures.hardBlockersDetected
                          ? 'Hard statutory blockers active: Heritage/Coastal constraint'
                          : 'No fatal statutory blockers detected'}
                      </span>
                    </div>
                    <span
                      className={cn(
                        'px-2 py-0.5 rounded text-[10px] font-bold',
                        dossier.departures.hardBlockersDetected
                          ? 'bg-state-error/10 text-state-error border border-state-error/20'
                          : dossier.departures.hasDepartures
                          ? 'bg-state-warning/10 text-state-warning border border-state-warning/20'
                          : 'bg-state-success/10 text-state-success border border-state-success/20'
                      )}
                    >
                      {dossier.departures.hardBlockersDetected
                        ? 'FATAL BLOCKER'
                        : dossier.departures.hasDepartures
                        ? 'DEPARTURE REQ'
                        : 'COMPLIANT'}
                    </span>
                  </div>
                </div>
              ) : null}

              {/* 4. Cryptographic Provenance & Legal Seal */}
              <div className="p-3.5 rounded-xl border border-border-default bg-muted/50 space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-state-success">
                    <ShieldCheck className="w-4 h-4" />
                    <span className="text-xs font-bold">Cryptographic Integrity Seal</span>
                  </div>
                  <button
                    type="button"
                    onClick={handleCopySeal}
                    className="min-h-6 text-[10px] font-mono text-surface-500 hover:text-fg-secondary flex items-center gap-1 cursor-pointer"
                  >
                    {copiedSeal ? <Check className="w-3 h-3 text-state-success" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedSeal ? 'Copied' : 'Copy Seal'}</span>
                  </button>
                </div>

                <div className="font-mono text-[10px] bg-muted/60 px-2 py-1.5 rounded border border-border-default break-all select-all">
                  SHA256: {dossier.legalAndProvenance.cryptographicSealSha256}
                </div>

                {/* Ledger Registration Surface */}
                <div className="pt-1 border-t border-border-default space-y-1.5">
                  {sealState === 'registered' && sealInfo ? (
                    <div className="flex items-center justify-between gap-2 bg-state-success/10 border border-state-success/20 px-2.5 py-1.5 rounded-lg">
                      <p className="text-[10px] text-state-success font-mono">
                        Ledger-registered: <span className="font-bold">{sealInfo.shortCode}</span> ·{' '}
                        <a
                          href={sealInfo.verificationPath}
                          target="_blank"
                          rel="noopener noreferrer"
                          data-testid="seal-verification-portal-link"
                          className="underline underline-offset-2 hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded-sm"
                        >
                          {sealInfo.verificationPath}
                        </a>
                      </p>
                      <span className="px-1.5 py-0.5 rounded text-caption font-bold bg-state-success-solid text-state-success-on-solid">
                        ACTIVE
                      </span>
                    </div>
                  ) : isAuthenticated ? (
                    <button
                      type="button"
                      onClick={() => handleRegisterSeal()}
                      disabled={sealState === 'registering'}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-primary-600 hover:bg-primary-700 text-white text-[10px] font-bold transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-wait"
                    >
                      {sealState === 'registering' ? (
                        <>
                          <span
                            className="w-3 h-3 border-2 border-current border-t-transparent rounded-full animate-spin"
                            aria-hidden="true"
                          />
                          Registering seal on ledger…
                        </>
                      ) : (
                        <>
                          <ShieldCheck className="w-3 h-3" aria-hidden="true" />
                          Register seal on verification ledger
                        </>
                      )}
                    </button>
                  ) : (
                    <div className="p-2 rounded-lg bg-muted/50 border border-border-default flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-[10px] text-fg-secondary">
                        <AlertCircle className="w-3.5 h-3.5 text-state-warning shrink-0" />
                        <span>Sign in required to anchor seal on server ledger & export institutional PDF.</span>
                      </div>
                    </div>
                  )}

                  {sealState === 'error' && sealError && (
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[10px] text-state-error" role="alert">
                        {sealError}
                      </p>
                      <button
                        type="button"
                        onClick={() => handleRegisterSeal()}
                        className="min-h-6 text-[10px] font-bold text-primary-600 hover:text-primary-700 cursor-pointer"
                      >
                        Retry
                      </button>
                    </div>
                  )}
                </div>

                <p className="text-[10px] text-surface-500 leading-tight">
                  {dossier.legalAndProvenance.statutoryDisclaimer}
                </p>
                <p className="text-caption text-fg-secondary font-mono">
                  {dossier.legalAndProvenance.dataLicenseAttribution}
                </p>
                <div className="pt-2 border-t border-border-default space-y-2">
                  <DossierPrivacyModeSelector
                    value={privacyMode}
                    onChange={setPrivacyMode}
                  />
                  <p className="text-[11px] leading-relaxed text-fg-secondary">
                    {getPopiaWarrantyNotice()}
                  </p>
                </div>

                <div className="pt-2 border-t border-border-default text-caption text-fg-secondary leading-tight">
                  <span className="font-semibold text-surface-500 uppercase tracking-wider block mb-0.5">
                    Statutory Environmental Flood & Coastal Setback Screening Notice (National Water Act & Integrated Coastal Management Act):
                  </span>
                  Promulgated 1:50/1:100yr floodlines and 25/100yr coastal setback risk lines evaluated against City of Cape Town / WCG datasets. Mapped lines do not certify properties flood-free; unmapped micro-catchments, stormwater ponding, or extreme storm surges may apply. Site-specific engineering determination required prior to building plan submission.
                </div>
              </div>

              {pdfError && (
                <InlineAlert variant="error" className="p-2.5 text-[11px] items-center gap-1.5">
                  <span>{pdfError}</span>
                </InlineAlert>
              )}
            </>
          )}
        </div>

        {/* Modal Footer */}
        <div className="px-6 py-3.5 border-t border-surface-200 flex flex-wrap items-center justify-between gap-2 bg-surface-100">
          <Button variant="ghost" size="sm" onClick={onClose} className="min-h-[44px] text-xs">
            Close
          </Button>

          <div className="flex flex-wrap items-center gap-2">
            <a
              href={SAMPLE_SEA_POINT_PDF_HREF}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-surface-300 bg-surface-50 px-3 py-2 text-xs font-semibold text-surface-700 hover:bg-surface-200 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <Download className="w-3.5 h-3.5 text-primary-600 dark:text-primary-400" />
              <span>View Sample PDF (Sea Point Example)</span>
            </a>

            <Button
              variant="outline"
              size="sm"
              onClick={() => void handlePrint()}
              disabled={isGenerating || Boolean(generationError) || !dossier || isPreparingPreview}
              aria-busy={isPreparingPreview}
              className="min-h-[44px] text-xs flex items-center gap-1.5"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>{isPreparingPreview ? 'Preparing PDF…' : 'Print Dossier'}</span>
            </Button>

            {!effectiveIsEntitled ? (
              <Button
                variant="primary"
                size="sm"
                onClick={() => {
                  if (!auth.currentUser) {
                    setIsCommercialCheckoutOpen(true);
                  } else {
                    startCheckout();
                  }
                }}
                disabled={isGenerating || Boolean(generationError) || !dossier || isCheckingOut}
                className="min-h-[44px] text-xs flex items-center gap-1.5 bg-state-success-solid hover:bg-state-success-solid/90 text-state-success-on-solid font-bold cursor-pointer"
              >
                {isCheckingOut ? (
                  <>
                    <span
                      className="w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full animate-spin"
                      aria-hidden="true"
                    />
                    <span>Processing Payment…</span>
                  </>
                ) : (
                  <>
                    <CreditCard className="w-3.5 h-3.5" />
                    <span>
                      Unlock PDF with PayFast (R{DOSSIER_TIERS[selectedProfile].priceZar})
                    </span>
                  </>
                )}
              </Button>
            ) : (
              <Button
                variant="primary"
                size="sm"
                onClick={handleDownloadVectorPdf}
                disabled={isGenerating || Boolean(generationError) || !dossier || isDownloadingPdf}
                className="min-h-[44px] text-xs flex items-center gap-1.5 bg-primary-600 hover:bg-primary-500 text-surface-50 font-bold cursor-pointer"
              >
                {isDownloadingPdf ? (
                  <>
                    <span
                      className="w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full animate-spin"
                      aria-hidden="true"
                    />
                    <span>Generating PDF…</span>
                  </>
                ) : (
                  <>
                    <Download className="w-3.5 h-3.5" />
                    <span>
                      {isCreditPackEntitled ? 'Download Official PDF (Uses 1 Credit)' : 'Download Official PDF'}
                    </span>
                  </>
                )}
              </Button>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>

      {/* Commercial Pay-Per-Dossier Guest Checkout Modal */}
      {isCommercialCheckoutOpen && dossier && (
        <Suspense fallback={null}>
          <CommercialSnapshotCheckoutModal
            isOpen={isCommercialCheckoutOpen}
            onClose={() => setIsCommercialCheckoutOpen(false)}
            user={auth.currentUser}
            erfNumber={String(dossier.property.erfNumber || feature.erfNumber || '')}
            suburb={String(dossier.property.suburb || (feature as { suburb?: string }).suburb || 'Cape Town')}
            initialProfile={selectedProfile}
            initialPrivacyMode={privacyMode}
            onComplete={async (result) => {
              setIsCommercialCheckoutOpen(false);
              setGuestEntitledToken(result.entitlementToken);
              setSealState('registered');
              setSealInfo({ shortCode: result.shortCode, verificationPath: `/verify/${result.sealId}` });
              if (result.downloadUrl) {
                window.open(result.downloadUrl, '_blank');
              }
            }}
          />
        </Suspense>
      )}
    </>
  );
};
