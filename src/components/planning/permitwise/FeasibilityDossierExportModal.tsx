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
 *       * Profile A (TIER_1_FACTUAL): Factual snapshot, base rights, GV valuation, §41 safe harbor.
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
 *   - 2026-12-27: Scoped guest commercial entitlements to (sg26, profile) with expiry
 *     tracking and optional sessionStorage persistence, preserved matching guest seal
 *     metadata across dossier recompiles, and routed guest PDF downloads directly to
 *     GET /api/commercial/artifacts/:sealId/download with TOKEN_EXPIRED and
 *     ARTIFACT_STORAGE_UNAVAILABLE recovery guidance.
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

import React, { lazy, Suspense, useState, useEffect, useRef } from 'react';
import { ErfRecord } from '@/types/spatial';
import type {
  FeasibilityDossierPayload,
  DossierProfile,
} from '@/services/permitwise/FeasibilityDossierService';
import { useDossierEntitlement } from '@/hooks/useDossierEntitlement';
import { auth } from '@/lib/firebase';
import { downloadBlob } from '@/utils/blobDownload';
import { fetchActiveTenantBranding } from '@/services/branding/clientBranding';
import { buildBrandedFilename } from '@/services/branding/pdfBrandingAdapter';
import { resolveApiUrl } from '@/utils/apiConfig';
import { Button } from '@/components/ui/Button';
import { ErrorState } from '@/components/ui/ErrorState';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/Dialog';
import { cn } from '@/lib/utils';
import {
  DOSSIER_TIERS,
  SAMPLE_SEA_POINT_PDF_HREF,
} from '@/components/commercial/DossierTierComparisonTable';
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
  Lock,
  CheckCircle2,
} from 'lucide-react';

const CommercialSnapshotCheckoutModal = lazy(() =>
  import('@/components/commercial/CommercialSnapshotCheckoutModal').then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  }))
);

export interface GuestEntitlementRecord {
  sg26: string;
  profile: DossierProfile;
  sealId: string;
  shortCode: string;
  entitlementToken: string;
  downloadUrl: string;
  expiresAt: number;
}

const GUEST_ENTITLEMENT_STORAGE_KEY = 'capewise.guestDossierEntitlements.v1';
const DEFAULT_GUEST_ENTITLEMENT_TTL_MS = 24 * 60 * 60 * 1000;

export function buildGuestEntitlementKey(sg26: string, profile: DossierProfile): string {
  return `${sg26.trim()}::${profile}`;
}

export function isGuestEntitlementActive(
  record: GuestEntitlementRecord | null | undefined,
  now = Date.now()
): boolean {
  return Boolean(record && Number.isFinite(record.expiresAt) && now < record.expiresAt);
}

export function parseEntitlementTokenMetadata(token: string): {
  expiresAt?: number;
  sg26?: string;
  profile?: DossierProfile;
} {
  if (!token || typeof token !== 'string') return {};
  const [encodedPayload] = token.split('.');
  if (!encodedPayload) return {};
  try {
    const normalized = encodedPayload.replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
    const decoded =
      typeof atob === 'function'
        ? atob(padded)
        : Buffer.from(padded, 'base64').toString('utf8');
    const parsed = JSON.parse(decoded) as Record<string, unknown>;
    const expiresAt =
      typeof parsed.expiresAt === 'number' && Number.isFinite(parsed.expiresAt)
        ? parsed.expiresAt
        : undefined;
    const sg26 =
      typeof parsed.sg26 === 'string' && parsed.sg26.trim()
        ? parsed.sg26.trim()
        : undefined;
    const profile: DossierProfile | undefined =
      parsed.profile === 'TIER_1_FACTUAL' || parsed.profile === 'TIER_2_FEASIBILITY'
        ? parsed.profile
        : undefined;
    return { expiresAt, sg26, profile };
  } catch {
    return {};
  }
}

export function buildGuestArtifactDownloadUrl(record: GuestEntitlementRecord): string {
  const rawUrl = record.downloadUrl?.trim();
  if (rawUrl) {
    const hasTokenParam = /[?&]token=/.test(rawUrl);
    const withToken = hasTokenParam
      ? rawUrl
      : `${rawUrl}${rawUrl.includes('?') ? '&' : '?'}token=${encodeURIComponent(record.entitlementToken)}`;
    return resolveApiUrl(withToken);
  }
  return resolveApiUrl(
    `/api/commercial/artifacts/${encodeURIComponent(record.sealId)}/download?token=${encodeURIComponent(record.entitlementToken)}`
  );
}

function readStoredGuestEntitlements(): Record<string, GuestEntitlementRecord> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.sessionStorage?.getItem(GUEST_ENTITLEMENT_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return {};
    const now = Date.now();
    const active: Record<string, GuestEntitlementRecord> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (!value || typeof value !== 'object') continue;
      const candidate = value as Partial<GuestEntitlementRecord>;
      if (
        typeof candidate.sg26 === 'string' &&
        (candidate.profile === 'TIER_1_FACTUAL' || candidate.profile === 'TIER_2_FEASIBILITY') &&
        typeof candidate.sealId === 'string' &&
        typeof candidate.shortCode === 'string' &&
        typeof candidate.entitlementToken === 'string' &&
        typeof candidate.downloadUrl === 'string' &&
        typeof candidate.expiresAt === 'number' &&
        Number.isFinite(candidate.expiresAt) &&
        now < candidate.expiresAt
      ) {
        active[key] = candidate as GuestEntitlementRecord;
      }
    }
    return active;
  } catch {
    return {};
  }
}

function writeStoredGuestEntitlements(records: Record<string, GuestEntitlementRecord>): void {
  if (typeof window === 'undefined') return;
  try {
    if (Object.keys(records).length === 0) {
      window.sessionStorage?.removeItem(GUEST_ENTITLEMENT_STORAGE_KEY);
    } else {
      window.sessionStorage?.setItem(GUEST_ENTITLEMENT_STORAGE_KEY, JSON.stringify(records));
    }
  } catch {
    // Ignore storage quota or private-mode restrictions
  }
}

export interface FeasibilityDossierExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  feature: ErfRecord;
  opportunityScore?: number;
  departuresCount?: number;
  hardBlockers?: string[];
  initialProfile?: DossierProfile;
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
  const [dossier, setDossier] = useState<FeasibilityDossierPayload | null>(null);
  const [isGenerating, setIsGenerating] = useState(true);
  const [generationError, setGenerationError] = useState<string | null>(null);
  const [compileAttempt, setCompileAttempt] = useState(0);
  const [isDownloadingPdf, setIsDownloadingPdf] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [pdfRecoveryPath, setPdfRecoveryPath] = useState<string | null>(null);
  const [copiedSeal, setCopiedSeal] = useState(false);
  const [sealState, setSealState] = useState<'idle' | 'registering' | 'registered' | 'error'>('idle');
  const [sealInfo, setSealInfo] = useState<{ shortCode: string; verificationPath: string } | null>(null);
  const [sealError, setSealError] = useState<string | null>(null);
  const [isCommercialCheckoutOpen, setIsCommercialCheckoutOpen] = useState(false);
  const [guestEntitlements, setGuestEntitlements] = useState<Record<string, GuestEntitlementRecord>>(
    () => readStoredGuestEntitlements()
  );
  const guestEntitlementsRef = useRef(guestEntitlements);
  guestEntitlementsRef.current = guestEntitlements;

  const isAuthenticated = Boolean(auth.currentUser);
  const sg26Code = (
    feature.propertyId ||
    (feature as unknown as { sg26Code?: string }).sg26Code ||
    dossier?.property?.sg26Code ||
    ''
  ).trim();
  const activeParcelKey = (
    sg26Code ||
    feature.id ||
    (feature.erfNumber ? `ERF-${feature.erfNumber}` : '')
  ).trim();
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
    isLoading: isEntitlementLoading,
    isCheckingOut,
    checkoutError,
    startCheckout,
  } = useDossierEntitlement({
    sg26: sg26Code,
    profile: selectedProfile,
    erfNumber: erfLabel,
    suburb: suburbLabel,
  });

  const activeGuestKey = activeParcelKey
    ? buildGuestEntitlementKey(activeParcelKey, selectedProfile)
    : null;
  const rawGuestEntitlement = activeGuestKey ? guestEntitlements[activeGuestKey] ?? null : null;
  const isGuestEntitlementExpired =
    rawGuestEntitlement !== null && !isGuestEntitlementActive(rawGuestEntitlement);
  const activeGuestEntitlement =
    rawGuestEntitlement && isGuestEntitlementActive(rawGuestEntitlement)
      ? rawGuestEntitlement
      : null;

  const effectiveIsEntitled = isEntitled || Boolean(activeGuestEntitlement);
  const effectiveToken = entitlementToken || activeGuestEntitlement?.entitlementToken || null;
  const isSubscriptionEntitled = isEntitled && entitlementSource === 'subscription';
  const remainingSubscriptionExports =
    subscriptionExportQuota !== null && subscriptionExportsUsed !== null
      ? Math.max(0, subscriptionExportQuota - subscriptionExportsUsed)
      : null;
  const formattedPlanLabel = subscriptionPlanId
    ? subscriptionPlanId.charAt(0).toUpperCase() + subscriptionPlanId.slice(1)
    : 'Workspace';

  useEffect(() => {
    setSelectedProfile(initialProfile);
  }, [initialProfile, isOpen]);

  // Prune expired guest entitlement for the active (sg26, profile) and clear stale seal state
  useEffect(() => {
    if (!activeGuestKey || !isGuestEntitlementExpired) return;
    setGuestEntitlements((prev) => {
      if (!(activeGuestKey in prev)) return prev;
      const next = { ...prev };
      delete next[activeGuestKey];
      writeStoredGuestEntitlements(next);
      return next;
    });
    if (!isAuthenticated) {
      setSealState('idle');
      setSealInfo(null);
    }
  }, [activeGuestKey, isGuestEntitlementExpired, isAuthenticated]);

  // Keep guest seal metadata synchronized with the active (sg26, profile) entitlement
  useEffect(() => {
    if (isAuthenticated) return;
    if (activeGuestEntitlement) {
      setSealState('registered');
      setSealInfo({
        shortCode: activeGuestEntitlement.shortCode,
        verificationPath: `/verify/${activeGuestEntitlement.sealId}`,
      });
      setSealError(null);
    } else {
      setSealState('idle');
      setSealInfo(null);
    }
  }, [isAuthenticated, activeGuestEntitlement]);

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

    const matchingGuest = !auth.currentUser
      ? guestEntitlementsRef.current[buildGuestEntitlementKey(compileParcelId, selectedProfile)]
      : undefined;

    setDossier(null);
    setGenerationError(null);
    setIsGenerating(true);
    if (matchingGuest && isGuestEntitlementActive(matchingGuest)) {
      setSealState('registered');
      setSealInfo({
        shortCode: matchingGuest.shortCode,
        verificationPath: `/verify/${matchingGuest.sealId}`,
      });
    } else {
      setSealState('idle');
      setSealInfo(null);
    }
    setSealError(null);
    setPdfError(null);
    setPdfRecoveryPath(null);

    const compileDossier = async () => {
      try {
        const resp = await fetch(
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
  }, [isOpen, feature, selectedProfile, opportunityScore, departuresCount, hardBlockers, compileAttempt]);

  if (!isOpen) return null;

  const handlePrint = () => {
    window.print();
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
      const verificationPath = String(json.verificationPath || `/api/reports/verify/${shortCode}`);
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

  // Real Vector PDF download:
  // - Guest buyers stream the already server-sealed PDF via GET /api/commercial/artifacts/:sealId/download
  //   using their scoped entitlementToken (bypassing Firebase-gated seal registration).
  // - Signed-in and workspace subscription users register the seal via POST /api/permitwise/parcels/:sg26/dossier
  //   and generate the branded vector PDF via pdf-lib (buildDossierPdfFromPayload).
  const handleDownloadVectorPdf = async () => {
    if (!dossier) return;

    const clearGuestRecord = (key: string | null) => {
      if (!key) return;
      setGuestEntitlements((prev) => {
        if (!(key in prev)) return prev;
        const next = { ...prev };
        delete next[key];
        writeStoredGuestEntitlements(next);
        return next;
      });
      setSealState('idle');
      setSealInfo(null);
    };

    if (!auth.currentUser) {
      if (!activeGuestEntitlement) {
        if (rawGuestEntitlement && isGuestEntitlementExpired) {
          clearGuestRecord(activeGuestKey);
          setPdfError(
            'Your 24-hour download link has expired. Use Report Recovery to request a fresh link or unlock this dossier again.'
          );
          setPdfRecoveryPath(
            `/support/report-recovery?reason=TOKEN_EXPIRED&sealId=${encodeURIComponent(rawGuestEntitlement.sealId)}`
          );
          return;
        }
        setIsCommercialCheckoutOpen(true);
        return;
      }

      if (!isGuestEntitlementActive(activeGuestEntitlement)) {
        clearGuestRecord(activeGuestKey);
        setPdfError(
          'Your 24-hour download link has expired. Use Report Recovery to request a fresh link or unlock this dossier again.'
        );
        setPdfRecoveryPath(
          `/support/report-recovery?reason=TOKEN_EXPIRED&sealId=${encodeURIComponent(activeGuestEntitlement.sealId)}`
        );
        return;
      }

      setIsDownloadingPdf(true);
      setPdfError(null);
      setPdfRecoveryPath(null);

      try {
        const artifactUrl = buildGuestArtifactDownloadUrl(activeGuestEntitlement);
        const resp = await fetch(artifactUrl, {
          headers: { Accept: 'application/pdf, application/json' },
        });

        if (!resp.ok) {
          const body = await resp.json().catch(() => ({} as Record<string, unknown>));
          const code = typeof body.code === 'string' ? body.code : '';
          const serverError =
            typeof body.error === 'string' && body.error.trim() ? body.error.trim() : '';
          const defaultRecoveryPath = `/support/report-recovery?sealId=${encodeURIComponent(activeGuestEntitlement.sealId)}`;
          const recoveryPath =
            typeof body.recoveryPath === 'string' && body.recoveryPath.trim()
              ? body.recoveryPath.trim()
              : defaultRecoveryPath;

          if (
            (resp.status === 403 && code === 'TOKEN_EXPIRED') ||
            (resp.status === 401 && (code === 'TOKEN_INVALID_OR_EXPIRED' || code === 'TOKEN_REQUIRED'))
          ) {
            clearGuestRecord(activeGuestKey);
            setPdfError(
              serverError ||
                'Your 24-hour download link has expired. Use Report Recovery to request a fresh link or unlock this dossier again.'
            );
            setPdfRecoveryPath(
              recoveryPath.includes('reason=')
                ? recoveryPath
                : `/support/report-recovery?reason=TOKEN_EXPIRED&sealId=${encodeURIComponent(activeGuestEntitlement.sealId)}`
            );
            return;
          }

          if (
            resp.status === 503 &&
            (code === 'ARTIFACT_STORAGE_UNAVAILABLE' ||
              code === 'SEAL_STORE_UNAVAILABLE' ||
              code === 'PSP_NOT_CONFIGURED')
          ) {
            setPdfError(
              serverError ||
                'Sealed PDF storage is temporarily unavailable. Please retry shortly or use Report Recovery to request your dossier.'
            );
            setPdfRecoveryPath(recoveryPath);
            return;
          }

          setPdfError(
            serverError ||
              `Unable to download sealed PDF (HTTP ${resp.status}). Please retry or use Report Recovery.`
          );
          setPdfRecoveryPath(recoveryPath);
          return;
        }

        const blob = await resp.blob();
        downloadBlob(blob, `capewise-dossier-${activeGuestEntitlement.shortCode}.pdf`);
      } catch (err) {
        setPdfError(
          err instanceof Error && err.message.trim()
            ? err.message
            : 'Unable to download sealed PDF. Please retry or use Report Recovery.'
        );
        setPdfRecoveryPath(
          `/support/report-recovery?sealId=${encodeURIComponent(activeGuestEntitlement.sealId)}`
        );
      } finally {
        setIsDownloadingPdf(false);
      }
      return;
    }

    if (!effectiveIsEntitled) {
      const unlocked = await startCheckout();
      if (!unlocked) return;
    }

    setIsDownloadingPdf(true);
    setPdfError(null);
    setPdfRecoveryPath(null);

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
    } catch (err) {
      console.error('Failed to generate vector PDF:', err);
      setPdfError(err instanceof Error ? err.message : 'Vector PDF generation failed.');
    } finally {
      setIsDownloadingPdf(false);
    }
  };

  return (
    <>
    <Dialog open={true} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent
        size="2xl"
        hideCloseButton
        className="bg-surface-50 dark:bg-surface-900 border-surface-200 dark:border-surface-800 rounded-2xl max-h-[90vh] flex flex-col shadow-2xl overflow-hidden p-0 gap-0"
      >
        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-surface-200 dark:border-surface-800 flex items-center justify-between bg-surface-100 dark:bg-surface-800/80">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-primary-600 text-white flex items-center justify-center shadow-sm">
              <FileText className="w-4 h-4" />
            </div>
            <div>
              <DialogTitle className="text-sm font-bold text-surface-900 dark:text-surface-100">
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
        <div className="flex-1 overflow-y-auto p-6 space-y-5 text-xs text-surface-700 dark:text-surface-300">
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
              {/* Print Watermark Style (ADVISORY PREVIEW when unentitled) */}
              <style>{`
                @media print {
                  ${!effectiveIsEntitled ? `
                    body::before {
                      content: "ADVISORY PREVIEW - NOT CERTIFIED";
                      position: fixed;
                      top: 50%;
                      left: 50%;
                      transform: translate(-50%, -50%) rotate(-45deg);
                      font-size: 42px;
                      font-weight: 900;
                      color: rgba(0, 0, 0, 0.08);
                      pointer-events: none;
                      z-index: 9999;
                      white-space: nowrap;
                    }
                  ` : ''}
                }
              `}</style>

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
                <div className="p-3 rounded-xl bg-state-success/10 border border-state-success/20 text-state-success flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2.5">
                    <CheckCircle2 className="w-4 h-4 text-state-success shrink-0" />
                    <div>
                      <span className="font-bold">24-Hour Parcel Access Active</span>
                      <span className="text-[10px] block text-state-success/80">
                        Unlimited institutional vector PDF re-downloads for Erf {erfLabel} ({DOSSIER_TIERS[selectedProfile].shortLabel})
                      </span>
                    </div>
                  </div>
                  <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-state-success-bg border border-state-success-border text-state-success shadow-xs">
                    UNLOCKED
                  </span>
                </div>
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
                      <div className="w-8 h-8 rounded-lg bg-state-success-bg border border-state-success-border text-state-success flex items-center justify-center shrink-0 shadow-xs">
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
                      <span className="text-[9px] text-surface-500 block font-mono">one-time</span>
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
                <div className="flex items-center justify-between border-b border-surface-200 dark:border-surface-800 pb-1">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-surface-900 dark:text-surface-100 flex items-center gap-1.5">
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
                    <div className="p-2.5 rounded-lg bg-surface-100/50 dark:bg-surface-800/40 border border-surface-200 dark:border-surface-800">
                      <span className="text-[10px] text-surface-400 block">Permissible Height</span>
                      <span className="font-bold text-surface-900 dark:text-surface-100">
                        {dossier.statutoryEnvelope.permissibleHeightM}m
                      </span>
                    </div>
                    <div className="p-2.5 rounded-lg bg-surface-100/50 dark:bg-surface-800/40 border border-surface-200 dark:border-surface-800">
                      <span className="text-[10px] text-surface-400 block">Floor Factor</span>
                      <span className="font-bold text-surface-900 dark:text-surface-100">
                        {dossier.statutoryEnvelope.floorFactor}
                      </span>
                    </div>
                    <div className="p-2.5 rounded-lg bg-surface-100/50 dark:bg-surface-800/40 border border-surface-200 dark:border-surface-800">
                      <span className="text-[10px] text-surface-400 block">Max Permissible GFA</span>
                      <span className="font-bold text-surface-900 dark:text-surface-100">
                        {dossier.statutoryEnvelope.permissibleGfaM2.toLocaleString()} m²
                      </span>
                    </div>
                    <div className="p-2.5 rounded-lg bg-surface-100/50 dark:bg-surface-800/40 border border-surface-200 dark:border-surface-800">
                      <span className="text-[10px] text-surface-400 block">Max Coverage Footprint</span>
                      <span className="font-bold text-surface-900 dark:text-surface-100">
                        {dossier.statutoryEnvelope.maxCoverageFootprintM2.toLocaleString()} m²
                      </span>
                    </div>
                  </div>
                ) : (
                  /* Profile A: Factual Safe-Harbor Display */
                  <div className="p-3 rounded-lg bg-surface-100/60 dark:bg-surface-800/40 border border-surface-200 dark:border-surface-800">
                    <p className="text-[11px] text-surface-700 dark:text-surface-300">
                      <span className="font-semibold text-surface-900 dark:text-surface-100">Zoning Designation:</span>{' '}
                      {dossier.zoning.code} ({dossier.zoning.category} • {dossier.zoning.schemeName})
                    </p>
                    <p className="text-[10px] text-surface-500 mt-1">
                      Dimensional envelope parameters and massing models are excluded in Profile A (Factual Snapshot)
                      to preserve complete statutory safe harbor under Section 41 of the Planning Profession Act (Act 36 of 2002).
                    </p>
                  </div>
                )}

                <div className="pt-2 space-y-1.5">
                  <div>
                    <span className="text-[11px] font-semibold text-surface-800 dark:text-surface-200">
                      Primary Permitted Uses:{' '}
                    </span>
                    <span className="text-[11px] text-surface-600 dark:text-surface-400">
                      {dossier.zoning.primaryRights.length > 0 ? dossier.zoning.primaryRights.join(', ') : 'None listed'}
                    </span>
                  </div>
                  <div>
                    <span className="text-[11px] font-semibold text-surface-800 dark:text-surface-200">
                      Consent Uses (Application Required):{' '}
                    </span>
                    <span className="text-[11px] text-surface-600 dark:text-surface-400">
                      {dossier.zoning.consentUses.length > 0 ? dossier.zoning.consentUses.join(', ') : 'None listed'}
                    </span>
                  </div>
                </div>
              </div>

              {/* 2. Municipal Rates & Dual-Model Judicial Notice */}
              <div className="space-y-2">
                <div className="flex items-center justify-between border-b border-surface-200 dark:border-surface-800 pb-1">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-surface-900 dark:text-surface-100 flex items-center gap-1.5">
                    <Scale className="w-3.5 h-3.5 text-primary-600" />
                    2. Municipal Rates Assessment & Judicial Notice
                  </h4>
                  <span className="text-[10px] font-mono text-surface-500">
                    Valuation: {dossier.municipalRates.valuationZar ? `R${dossier.municipalRates.valuationZar.toLocaleString()}` : 'Unvalued'}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div className="p-2.5 rounded-lg bg-surface-100/50 dark:bg-surface-800/40 border border-surface-200 dark:border-surface-800">
                    <span className="text-[10px] text-surface-500 font-semibold block">
                      Promulgated Tariff (coctFY2025)
                    </span>
                    <span className="text-xs font-bold text-surface-900 dark:text-surface-100">
                      {dossier.municipalRates.promulgatedModel.monthlyRatesZar != null
                        ? `R${dossier.municipalRates.promulgatedModel.monthlyRatesZar.toLocaleString()} / mo`
                        : 'Tariff Unavailable'}
                    </span>
                    <span className="text-[9px] text-surface-400 block mt-0.5">
                      {dossier.municipalRates.promulgatedModel.description}
                    </span>
                  </div>

                  <div className="p-2.5 rounded-lg bg-surface-100/50 dark:bg-surface-800/40 border border-surface-200 dark:border-surface-800">
                    <span className="text-[10px] text-surface-500 font-semibold block">
                      City Amended 2026/27 Rate
                    </span>
                    <span className="text-xs font-bold text-surface-900 dark:text-surface-100">
                      {dossier.municipalRates.interimUniformModel.monthlyRatesZar != null
                        ? `R${dossier.municipalRates.interimUniformModel.monthlyRatesZar.toLocaleString()} / mo`
                        : 'Tariff Unavailable'}
                    </span>
                    <span className="text-[9px] text-surface-400 block mt-0.5">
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
                  <h4 className="text-xs font-bold uppercase tracking-wider text-surface-900 dark:text-surface-100 border-b border-surface-200 dark:border-surface-800 pb-1">
                    3. Section 42 Departure Variance Assessment
                  </h4>
                  <div className="p-3 rounded-lg bg-surface-100/50 dark:bg-surface-800/40 border border-surface-200 dark:border-surface-800 flex items-center justify-between">
                    <div>
                      <span className="font-semibold block text-surface-900 dark:text-surface-100">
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
              <div className="p-3.5 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-100 dark:bg-surface-800/50 space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-state-success">
                    <ShieldCheck className="w-4 h-4" />
                    <span className="text-xs font-bold">Cryptographic Integrity Seal</span>
                  </div>
                  <button
                    type="button"
                    onClick={handleCopySeal}
                    className="text-[10px] font-mono text-surface-500 hover:text-surface-700 dark:hover:text-surface-300 flex items-center gap-1 cursor-pointer"
                  >
                    {copiedSeal ? <Check className="w-3 h-3 text-state-success" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedSeal ? 'Copied' : 'Copy Seal'}</span>
                  </button>
                </div>

                <div className="font-mono text-[10px] bg-surface-200/60 dark:bg-surface-900 px-2 py-1.5 rounded border border-surface-300 dark:border-surface-700 break-all select-all">
                  SHA256: {dossier.legalAndProvenance.cryptographicSealSha256}
                </div>

                {/* Ledger Registration Surface */}
                <div className="pt-1 border-t border-surface-200 dark:border-surface-800 space-y-1.5">
                  {sealState === 'registered' && sealInfo ? (
                    <div className="flex items-center justify-between bg-state-success/10 border border-state-success/20 px-2.5 py-1.5 rounded-lg">
                      <p className="text-[10px] text-state-success font-mono">
                        Ledger-registered: <span className="font-bold">{sealInfo.shortCode}</span> · {sealInfo.verificationPath}
                      </p>
                      <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-state-success-bg border border-state-success-border text-state-success">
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
                            className="w-3 h-3 border-2 border-white border-t-transparent rounded-full animate-spin"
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
                    <div className="p-2 rounded-lg bg-surface-200/50 dark:bg-surface-800/80 border border-surface-300 dark:border-surface-700 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-[10px] text-surface-600 dark:text-surface-400">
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
                        className="text-[10px] font-bold text-primary-600 hover:text-primary-700 cursor-pointer"
                      >
                        Retry
                      </button>
                    </div>
                  )}
                </div>

                <p className="text-[10px] text-surface-500 leading-tight">
                  {dossier.legalAndProvenance.statutoryDisclaimer}
                </p>
                <p className="text-[9px] text-surface-400 font-mono">
                  {dossier.legalAndProvenance.dataLicenseAttribution}
                </p>
                <div className="pt-2 border-t border-surface-200 dark:border-surface-800 text-[9px] text-surface-400 leading-tight">
                  <span className="font-semibold text-surface-500 uppercase tracking-wider block mb-0.5">
                    Statutory Environmental Flood & Coastal Setback Screening Notice (National Water Act & Integrated Coastal Management Act):
                  </span>
                  Promulgated 1:50/1:100yr floodlines and 25/100yr coastal setback risk lines evaluated against City of Cape Town / WCG datasets. Mapped lines do not certify properties flood-free; unmapped micro-catchments, stormwater ponding, or extreme storm surges may apply. Site-specific engineering determination required prior to building plan submission.
                </div>
              </div>

              {pdfError && (
                <InlineAlert variant="error" className="p-2.5 text-[11px] items-start gap-2">
                  <div className="space-y-1.5">
                    <span className="block">{pdfError}</span>
                    {pdfRecoveryPath && (
                      <a
                        href={pdfRecoveryPath}
                        className="inline-flex items-center min-h-[36px] px-2.5 py-1 rounded-lg border border-surface-300 bg-surface-50 text-[11px] font-semibold text-primary-600 hover:bg-surface-200 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                      >
                        Recover report download link
                      </a>
                    )}
                  </div>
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
              onClick={handlePrint}
              disabled={isGenerating || Boolean(generationError) || !dossier}
              className="min-h-[44px] text-xs flex items-center gap-1.5"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print Dossier</span>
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
                className="min-h-[44px] text-xs flex items-center gap-1.5 font-bold cursor-pointer"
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
                    <span>Download Official PDF</span>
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
            suburb={String(dossier.property.suburb || (feature as any).suburb || 'Cape Town')}
            initialProfile={selectedProfile}
            onComplete={async (result) => {
              setIsCommercialCheckoutOpen(false);
              const tokenMeta = parseEntitlementTokenMetadata(result.entitlementToken);
              const purchasedProfile: DossierProfile =
                result.profile || tokenMeta.profile || selectedProfile;
              const purchasedSg26 = (tokenMeta.sg26 || activeParcelKey).trim();
              const expiresAt =
                tokenMeta.expiresAt ?? Date.now() + DEFAULT_GUEST_ENTITLEMENT_TTL_MS;
              const record: GuestEntitlementRecord = {
                sg26: purchasedSg26,
                profile: purchasedProfile,
                sealId: result.sealId,
                shortCode: result.shortCode,
                entitlementToken: result.entitlementToken,
                downloadUrl:
                  result.downloadUrl ||
                  `/api/commercial/artifacts/${encodeURIComponent(result.sealId)}/download?token=${encodeURIComponent(result.entitlementToken)}`,
                expiresAt,
              };
              const recordKey = buildGuestEntitlementKey(purchasedSg26, purchasedProfile);
              setGuestEntitlements((prev) => {
                const next = { ...prev, [recordKey]: record };
                writeStoredGuestEntitlements(next);
                return next;
              });
              if (purchasedSg26 === activeParcelKey && purchasedProfile === selectedProfile) {
                setSealState('registered');
                setSealInfo({
                  shortCode: result.shortCode,
                  verificationPath: `/verify/${result.sealId}`,
                });
                setPdfError(null);
                setPdfRecoveryPath(null);
              }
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
