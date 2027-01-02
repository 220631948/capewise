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
 *   - Trigger sealed PDF download via GET /api/commercial/artifacts/:sealId/download.
 *   - Direct expired entitlement tokens to /support/report-recovery.
 *   - Provide public verification link (/verify/:sealId) and links back to Home / Map.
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
 *   - @/contexts/AuthContext (useOptionalAuth)
 *   - @/components/commercial/CommercialSnapshotCheckoutModal (lazy)
 *   - @/components/commercial/DossierTierComparisonTable (DOSSIER_TIERS, DossierProfile)
 *   - @/utils/apiConfig (resolveApiUrl)
 *   - lucide-react
 *
 * DATA FLOW:
 *   Input: URL query parameters from PayFast return or direct link
 *   Output: Verified sealed PDF download, verification links, or checkout retry modal
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Added direct 4-layer 3D Massing DXF download with coordinate mode selection
 *     (Local Metric, Lo19, UTM 34S), sessionStorage entitlement persistence, and Return to CAD
 *     Preview / Return to Map handoff links without exposing tokens or emails in URLs.
 *   - 2026-12-31: Drove route title, breadcrumb, badge, icon, and heading from live order status,
 *     separated missing/failed/cancelled states from confirmed and transient error states, and
 *     wired failed/cancelled actions to lazy-loaded CommercialSnapshotCheckoutModal with parcel-preserving
 *     Return to Map links.
 *   - 2026-12-30: Read profile, sg26, and amountZar from order status, added inline
 *     R251 Upgrade to Tier 2 checkout modal trigger for TIER_1_FACTUAL orders, and
 *     linked signed-in buyers to /app/library?tab=dossiers.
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

import React, { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  ArrowRight,
  Box,
  CheckCircle2,
  Compass,
  CreditCard,
  Download,
  FileCheck2,
  FileSearch,
  FileText,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  AlertCircle,
  Clock,
  XCircle,
} from 'lucide-react';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { useOptionalAuth } from '@/contexts/AuthContext';
import {
  DOSSIER_TIERS,
  type DossierProfile,
} from '@/components/commercial/DossierTierComparisonTable';
import { resolveApiUrl } from '@/utils/apiConfig';
import { downloadBlob } from '@/utils/blobDownload';
import { formatZar } from '@/utils/formatters';
import {
  buildCadPreviewPath,
  type CadPreviewCoordinateMode,
} from '@/utils/cadPreviewUrl';
import {
  readSitePackCheckoutContext,
  saveSitePackEntitlement,
  type SitePackCheckoutContext,
} from '@/utils/sitePackSessionHandoff';

const CommercialSnapshotCheckoutModal = lazy(() =>
  import('@/components/commercial/CommercialSnapshotCheckoutModal').then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  }))
);

function parseDossierProfile(raw: unknown): DossierProfile {
  return raw === 'TIER_3_LIQUOR_SITING' || raw === 'TIER_2_FEASIBILITY' || raw === 'TIER_1_FACTUAL'
    ? raw
    : 'TIER_1_FACTUAL';
}

interface OrderEntitlement {
  sealId: string;
  shortCode: string;
  entitlementToken: string;
  downloadUrl: string;
  massingDownloadUrl?: string;
  invoiceDownloadUrl?: string;
  amountZar?: number;
  subtotalZar?: number;
  vatZar?: number;
  erfNumber?: string;
  suburb?: string;
  sg26?: string;
  profile?: DossierProfile;
}

const DXF_COORDINATE_MODE_OPTIONS: ReadonlyArray<{
  id: CadPreviewCoordinateMode;
  label: string;
}> = [
  { id: 'local_metric', label: 'Local Metric' },
  { id: 'georeferenced_lo19', label: 'Lo19 (EPSG:2048)' },
  { id: 'utm_34s', label: 'UTM 34S' },
];

function sanitizeDownloadSlug(raw: string | undefined, fallback: string): string {
  const cleaned = (raw || '').trim().replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  return cleaned || fallback;
}

function appendQueryParams(baseUrl: string, extra: Record<string, string | undefined>): string {
  const [pathPart, queryPart = ''] = baseUrl.split('?');
  const params = new URLSearchParams(queryPart);
  for (const [key, val] of Object.entries(extra)) {
    if (val) params.set(key, val);
  }
  const serialized = params.toString();
  return serialized ? `${pathPart}?${serialized}` : pathPart;
}

interface OrderCheckoutContext {
  erfNumber: string;
  suburb: string;
  profile: DossierProfile;
  hasExplicitProfile: boolean;
}

export const POLL_INTERVAL_MS = 3000;
export const MAX_POLL_ATTEMPTS = 20;

type PageStatus =
  | 'loading'
  | 'pending'
  | 'timed_out'
  | 'ready'
  | 'downloading'
  | 'downloaded'
  | 'failed'
  | 'cancelled'
  | 'missing'
  | 'error';

type HeaderStatusKey =
  | 'loading'
  | 'pending'
  | 'timed_out'
  | 'confirmed'
  | 'failed'
  | 'cancelled'
  | 'missing'
  | 'download_error'
  | 'error';

type HeaderIconKey = 'check' | 'spinner' | 'clock' | 'xcircle' | 'alert' | 'file';

interface StatusHeaderConfig {
  title: string;
  description: string;
  breadcrumb: string;
  badgeLabel: string;
  badgeToneClass: string;
  icon: HeaderIconKey;
  heading: string;
  subtitle: string;
}

const STATUS_HEADER_MAP: Record<HeaderStatusKey, StatusHeaderConfig> = {
  confirmed: {
    title: 'Payment complete — CapeWise GIS',
    description:
      'Your single-parcel feasibility dossier payment is complete. Download your cryptographically sealed PDF report immediately.',
    breadcrumb: 'Payment Complete',
    badgeLabel: 'Order Confirmation',
    badgeToneClass: 'text-state-success',
    icon: 'check',
    heading: 'Thank you for your purchase',
    subtitle:
      'Your City of Cape Town feasibility dossier is cryptographically sealed with a SHA-256 fingerprint. Your download link remains active for 24 hours.',
  },
  loading: {
    title: 'Checking payment status — CapeWise GIS',
    description: 'Verifying your CapeWise feasibility dossier payment confirmation.',
    breadcrumb: 'Checking Order',
    badgeLabel: 'Checking Order',
    badgeToneClass: 'text-primary-400',
    icon: 'spinner',
    heading: 'Checking your payment',
    subtitle:
      'We are verifying your payment confirmation before preparing your sealed PDF dossier.',
  },
  pending: {
    title: 'Confirming payment — CapeWise GIS',
    description:
      'Waiting for PayFast payment confirmation for your CapeWise feasibility dossier.',
    breadcrumb: 'Confirming Payment',
    badgeLabel: 'Payment Pending',
    badgeToneClass: 'text-primary-400',
    icon: 'clock',
    heading: 'Confirming your payment',
    subtitle:
      'We are waiting for PayFast to confirm your payment before releasing your sealed PDF dossier.',
  },
  timed_out: {
    title: 'Payment confirmation delayed — CapeWise GIS',
    description:
      'Payment confirmation is taking longer than expected. Recheck your order status or use Report Recovery.',
    breadcrumb: 'Confirmation Delayed',
    badgeLabel: 'Confirmation Delayed',
    badgeToneClass: 'text-state-warning',
    icon: 'clock',
    heading: 'Payment confirmation delayed',
    subtitle:
      'We have not received final confirmation from PayFast yet. Check again now or recover your report once payment settles.',
  },
  failed: {
    title: 'Payment unsuccessful — CapeWise GIS',
    description:
      'Your single-parcel dossier payment could not be completed. Retry checkout or return to the Cape Town map.',
    breadcrumb: 'Payment Failed',
    badgeLabel: 'Payment Failed',
    badgeToneClass: 'text-state-error',
    icon: 'xcircle',
    heading: 'Your payment could not be completed',
    subtitle:
      'No dossier was issued for this order. You can retry checkout for your parcel or return to the interactive map.',
  },
  cancelled: {
    title: 'Payment cancelled — CapeWise GIS',
    description:
      'Your single-parcel dossier payment was cancelled and no dossier was issued. Retry checkout or return to the Cape Town map.',
    breadcrumb: 'Payment Cancelled',
    badgeLabel: 'Payment Cancelled',
    badgeToneClass: 'text-state-warning',
    icon: 'xcircle',
    heading: 'Your payment was cancelled',
    subtitle:
      'No dossier was issued for this order. You can retry checkout whenever you are ready or return to the interactive map.',
  },
  missing: {
    title: 'Order status — CapeWise GIS',
    description:
      'Access a previously purchased CapeWise feasibility dossier via Report Recovery or return to the Cape Town map.',
    breadcrumb: 'Order Status',
    badgeLabel: 'No Active Order',
    badgeToneClass: 'text-surface-200',
    icon: 'file',
    heading: 'No order reference found',
    subtitle:
      'This page displays your sealed dossier after checkout. Use Report Recovery to retrieve a previous purchase or open the map.',
  },
  download_error: {
    title: 'Download unavailable — CapeWise GIS',
    description:
      'Your sealed PDF dossier could not be downloaded right now. Retry the download or request a fresh link via Report Recovery.',
    breadcrumb: 'Download Issue',
    badgeLabel: 'Download Unavailable',
    badgeToneClass: 'text-state-error',
    icon: 'alert',
    heading: 'Unable to download your dossier',
    subtitle:
      'Your order is confirmed, but the PDF download did not complete. Try downloading again or request a fresh link from Report Recovery.',
  },
  error: {
    title: 'Unable to verify order — CapeWise GIS',
    description:
      'We could not verify your payment status right now. Try checking again or visit Report Recovery.',
    breadcrumb: 'Verification Issue',
    badgeLabel: 'Verification Unavailable',
    badgeToneClass: 'text-state-error',
    icon: 'alert',
    heading: 'Unable to verify payment status',
    subtitle:
      'We encountered a temporary issue checking your order status. Please try again or use Report Recovery if your payment succeeded.',
  },
};

function resolveHeaderKey(status: PageStatus, entitlement: OrderEntitlement | null): HeaderStatusKey {
  if (entitlement && (status === 'ready' || status === 'downloading' || status === 'downloaded')) {
    return 'confirmed';
  }
  if (status === 'error') {
    return entitlement ? 'download_error' : 'error';
  }
  if (status === 'ready' || status === 'downloading' || status === 'downloaded') {
    return 'missing';
  }
  return status;
}

function renderHeaderIcon(icon: HeaderIconKey): React.ReactNode {
  switch (icon) {
    case 'check':
      return <CheckCircle2 className="w-4 h-4" aria-hidden="true" />;
    case 'spinner':
      return <RefreshCw className="w-4 h-4 animate-spin" aria-hidden="true" />;
    case 'clock':
      return <Clock className="w-4 h-4" aria-hidden="true" />;
    case 'xcircle':
      return <XCircle className="w-4 h-4" aria-hidden="true" />;
    case 'file':
      return <FileSearch className="w-4 h-4" aria-hidden="true" />;
    case 'alert':
    default:
      return <AlertCircle className="w-4 h-4" aria-hidden="true" />;
  }
}

export const CommercialSuccessPage: React.FC = () => {
  const [searchParams] = useSearchParams();
  const auth = useOptionalAuth();
  const user = auth?.user ?? null;
  const isSignedIn = Boolean(user);

  const queryErfNumber = (searchParams.get('erfNumber') || '').trim();
  const querySuburb = (searchParams.get('suburb') || '').trim();
  const rawQueryProfile = searchParams.get('profile');

  const [status, setStatus] = useState<PageStatus>('loading');
  const [entitlement, setEntitlement] = useState<OrderEntitlement | null>(null);
  const [checkoutContext, setCheckoutContext] = useState<OrderCheckoutContext>({
    erfNumber: queryErfNumber,
    suburb: querySuburb,
    profile: parseDossierProfile(rawQueryProfile),
    hasExplicitProfile: Boolean(rawQueryProfile),
  });
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string>('');
  const [invoiceError, setInvoiceError] = useState<string>('');
  const [downloadingInvoice, setDownloadingInvoice] = useState(false);
  const [isExpired, setIsExpired] = useState(false);
  const [pendingCheckoutContext] = useState<SitePackCheckoutContext | null>(() =>
    readSitePackCheckoutContext()
  );
  const [dxfCoordinateMode, setDxfCoordinateMode] = useState<CadPreviewCoordinateMode>(
    () => pendingCheckoutContext?.coordinateMode ?? 'local_metric'
  );
  const [dxfStatus, setDxfStatus] = useState<'idle' | 'downloading' | 'downloaded' | 'error'>('idle');
  const [dxfError, setDxfError] = useState<string>('');
  const [dxfExpired, setDxfExpired] = useState(false);
  const [isUpgradeModalOpen, setIsUpgradeModalOpen] = useState(false);
  const pollAttemptsRef = useRef(0);
  const isMountedRef = useRef(true);

  const headerConfig = STATUS_HEADER_MAP[resolveHeaderKey(status, entitlement)];

  useRouteMeta({
    title: headerConfig.title,
    description: headerConfig.description,
  });

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const directToken = searchParams.get('token');
  const directSealId = searchParams.get('sealId');
  const directShortCode = searchParams.get('shortCode');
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

  const trimmedCheckoutErf = checkoutContext.erfNumber.trim();
  const returnToMapHref = trimmedCheckoutErf
    ? `/app/map?erf=${encodeURIComponent(trimmedCheckoutErf)}`
    : '/app/map';
  const selectedTier = DOSSIER_TIERS[checkoutContext.profile];

  const checkOrderStatus = useCallback(
    async (ref: string) => {
      if (!ref) {
        setEntitlement(null);
        setStatus('missing');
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
          setEntitlement({
            sealId: data.sealId,
            shortCode: data.shortCode || `CW-${String(data.sealId).slice(0, 8).toUpperCase()}`,
            entitlementToken: data.entitlementToken,
            downloadUrl:
              data.downloadUrl ||
              `/api/commercial/artifacts/${encodeURIComponent(data.sealId)}/download?token=${encodeURIComponent(data.entitlementToken)}`,
            massingDownloadUrl:
              typeof data.massingDownloadUrl === 'string' && data.massingDownloadUrl
                ? data.massingDownloadUrl
                : `/api/commercial/artifacts/${encodeURIComponent(data.sealId)}/massing.dxf?token=${encodeURIComponent(data.entitlementToken)}`,
            invoiceDownloadUrl:
              typeof data.invoiceDownloadUrl === 'string' && data.invoiceDownloadUrl
                ? data.invoiceDownloadUrl
                : `/api/commercial/orders/${encodeURIComponent(ref)}/invoice.pdf?token=${encodeURIComponent(data.entitlementToken)}`,
            amountZar: typeof data.amountZar === 'number' ? data.amountZar : undefined,
            subtotalZar: typeof data.subtotalZar === 'number' ? data.subtotalZar : undefined,
            vatZar: typeof data.vatZar === 'number' ? data.vatZar : undefined,
            erfNumber: data.erfNumber,
            suburb: data.suburb,
            sg26: typeof data.sg26 === 'string' && data.sg26.trim() ? data.sg26.trim() : undefined,
            profile:
              data.profile === 'TIER_1_FACTUAL' || data.profile === 'TIER_2_FEASIBILITY'
                ? data.profile
                : undefined,
          });
          setStatus('ready');
        } else if (data?.status === 'FAILED' || data?.status === 'CANCELLED') {
          pollAttemptsRef.current = 0;
          const apiErf = data.erfNumber != null ? String(data.erfNumber).trim() : '';
          const apiSuburb = data.suburb != null ? String(data.suburb).trim() : '';
          const rawProfile = data.profile ?? rawQueryProfile;
          setCheckoutContext({
            erfNumber: apiErf || queryErfNumber,
            suburb: apiSuburb || querySuburb,
            profile: parseDossierProfile(rawProfile),
            hasExplicitProfile: Boolean(rawProfile),
          });
          setStatus(data.status === 'CANCELLED' ? 'cancelled' : 'failed');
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
          err instanceof Error
            ? err.message
            : 'Unable to verify payment status right now. Please retry.'
        );
      }
    },
    [queryErfNumber, querySuburb, rawQueryProfile]
  );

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
        massingDownloadUrl: `/api/commercial/artifacts/${encodeURIComponent(directSealId)}/massing.dxf?token=${encodeURIComponent(directToken)}`,
      });
      setStatus('ready');
      return;
    }

    if (orderRef) {
      void checkOrderStatus(orderRef);
    } else {
      setEntitlement(null);
      setStatus('missing');
    }
  }, [directToken, directSealId, directShortCode, orderRef, checkOrderStatus]);

  useEffect(() => {
    if (status !== 'pending' || !orderRef) return;
    const timer = window.setInterval(() => {
      void checkOrderStatus(orderRef);
    }, POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [status, orderRef, checkOrderStatus]);

  useEffect(() => {
    if (!entitlement?.entitlementToken) return;
    const contextMatchesParcel =
      Boolean(pendingCheckoutContext) &&
      ((entitlement.sg26 &&
        pendingCheckoutContext?.sg26 &&
        entitlement.sg26.trim().toUpperCase() === pendingCheckoutContext.sg26.trim().toUpperCase()) ||
        (entitlement.erfNumber &&
          pendingCheckoutContext?.erfNumber &&
          entitlement.erfNumber.trim().toLowerCase() ===
            pendingCheckoutContext.erfNumber.trim().toLowerCase()) ||
        (!entitlement.sg26 && !entitlement.erfNumber));

    saveSitePackEntitlement({
      entitlementToken: entitlement.entitlementToken,
      sealId: entitlement.sealId,
      shortCode: entitlement.shortCode,
      sg26: entitlement.sg26 ?? (contextMatchesParcel ? pendingCheckoutContext?.sg26 : null) ?? null,
      erfNumber:
        entitlement.erfNumber ?? (contextMatchesParcel ? pendingCheckoutContext?.erfNumber : null) ?? null,
      suburb:
        entitlement.suburb ?? (contextMatchesParcel ? pendingCheckoutContext?.suburb : null) ?? null,
      buyerEmail: contextMatchesParcel ? pendingCheckoutContext?.buyerEmail || null : null,
    });
  }, [entitlement, pendingCheckoutContext]);

  const handleDownloadDxf = async () => {
    if (!entitlement) return;
    setDxfStatus('downloading');
    setDxfError('');
    setDxfExpired(false);

    try {
      const baseDxfUrl =
        entitlement.massingDownloadUrl ||
        `/api/commercial/artifacts/${encodeURIComponent(entitlement.sealId)}/massing.dxf?token=${encodeURIComponent(entitlement.entitlementToken)}`;
      const dxfUrl = appendQueryParams(baseDxfUrl, {
        coordinateMode: dxfCoordinateMode,
        mode: dxfCoordinateMode,
        zone: pendingCheckoutContext?.zoningCode ?? undefined,
      });

      const response = await fetch(resolveApiUrl(dxfUrl), {
        headers: { Accept: 'application/dxf, application/json' },
      });

      if (response.status === 403 || response.status === 401) {
        const body = await response.json().catch(() => ({}));
        const expired = body?.code === 'TOKEN_EXPIRED' || body?.reason === 'TOKEN_EXPIRED';
        setDxfExpired(expired);
        setDxfStatus('error');
        setDxfError(
          expired
            ? 'Your 24-hour download link has expired. Request a fresh link on the Report Recovery page.'
            : body?.error || 'Your 3D Massing DXF download token is invalid or expired.'
        );
        return;
      }

      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body?.error || `3D Massing DXF download failed (${response.status})`);
      }

      const blob = await response.blob();
      const slug = sanitizeDownloadSlug(entitlement.erfNumber, entitlement.shortCode);
      downloadBlob(blob, `capewise-erf-${slug}-massing.dxf`);
      setDxfStatus('downloaded');
    } catch (err: unknown) {
      setDxfStatus('error');
      setDxfError(
        err instanceof Error
          ? err.message
          : 'Unable to download your 3D Massing DXF right now. Please try again.'
      );
    }
  };

  const resolvedReturnErf =
    entitlement?.erfNumber?.trim() || pendingCheckoutContext?.erfNumber?.trim() || '';
  const resolvedReturnSuburb =
    entitlement?.suburb?.trim() || pendingCheckoutContext?.suburb?.trim() || '';
  const resolvedReturnSg26 =
    entitlement?.sg26?.trim() || pendingCheckoutContext?.sg26?.trim() || '';
  const resolvedReturnZone = pendingCheckoutContext?.zoningCode?.trim() || '';
  const startedFromCadPreview = Boolean(
    pendingCheckoutContext?.originPath?.startsWith('/cad-preview')
  );
  const startedFromAppMap = Boolean(pendingCheckoutContext?.originPath?.startsWith('/app'));
  const showReturnToCadPreview = startedFromCadPreview || Boolean(resolvedReturnErf);
  const cadPreviewReturnHref = buildCadPreviewPath({
    erf: resolvedReturnErf || undefined,
    suburb: resolvedReturnSuburb || undefined,
    sg26: resolvedReturnSg26 || undefined,
    zone: resolvedReturnZone || undefined,
    mode: dxfCoordinateMode,
  });
  const paidReturnToMapHref = resolvedReturnErf
    ? `/app/map?erf=${encodeURIComponent(resolvedReturnErf)}`
    : '/app/map';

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
        err instanceof Error
          ? err.message
          : 'Unable to download your PDF dossier. Please try again.'
      );
    }
  };

  const handleDownloadInvoice = async () => {
    if (!entitlement?.invoiceDownloadUrl) return;
    setDownloadingInvoice(true);
    setInvoiceError('');

    try {
      const response = await fetch(resolveApiUrl(entitlement.invoiceDownloadUrl), {
        headers: { Accept: 'application/pdf, application/json' },
      });

      if (response.status === 403 || response.status === 401) {
        const body = await response.json().catch(() => ({}));
        setInvoiceError(
          body?.code === 'TOKEN_EXPIRED'
            ? 'Your 24-hour download link has expired. Request a fresh link on the Report Recovery page.'
            : body?.error || 'Your tax invoice download token is invalid or expired.'
        );
        return;
      }

      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body?.error || `Tax invoice download failed (${response.status})`);
      }

      const blob = await response.blob();
      downloadBlob(blob, `capewise-tax-invoice-${entitlement.shortCode}.pdf`);
    } catch (err: unknown) {
      setInvoiceError(
        err instanceof Error
          ? err.message
          : 'Unable to download your PDF tax invoice right now. Please try again.'
      );
    } finally {
      setDownloadingInvoice(false);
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
        <span className="text-surface-200">{headerConfig.breadcrumb}</span>
      </nav>

      <div className="max-w-2xl mx-auto space-y-8">
        <header className="space-y-3">
          <div
            className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-surface-900 border border-surface-700 ${headerConfig.badgeToneClass} text-xs font-semibold tracking-wide uppercase`}
          >
            {renderHeaderIcon(headerConfig.icon)}
            {headerConfig.badgeLabel}
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-surface-50">
            {headerConfig.heading}
          </h1>
          <p className="text-sm sm:text-base text-surface-300 leading-relaxed">
            {headerConfig.subtitle}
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

        {(status === 'failed' || status === 'cancelled') && (
          <div
            role="alert"
            className={
              status === 'failed'
                ? 'rounded-xl border border-state-error/40 bg-state-error/10 p-6 space-y-5'
                : 'rounded-xl border border-state-warning/40 bg-surface-900 p-6 space-y-5'
            }
          >
            <div className="flex items-start gap-3">
              {status === 'failed' ? (
                <AlertCircle className="w-5 h-5 text-state-error shrink-0 mt-0.5" aria-hidden="true" />
              ) : (
                <XCircle className="w-5 h-5 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
              )}
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-surface-50">
                  {status === 'cancelled'
                    ? 'Payment was cancelled'
                    : 'Payment could not be completed'}
                </h2>
                <p className="text-sm text-surface-200">{errorMessage}</p>
              </div>
            </div>

            {(trimmedCheckoutErf || checkoutContext.hasExplicitProfile) && (
              <div className="rounded-xl border border-surface-800 bg-surface-950/60 p-4 text-sm text-surface-200 space-y-1">
                {trimmedCheckoutErf && (
                  <div>
                    <span className="text-surface-400">Selected parcel: </span>
                    <strong className="text-surface-50">Erf {trimmedCheckoutErf}</strong>
                    {checkoutContext.suburb ? (
                      <span className="text-surface-300"> · {checkoutContext.suburb}</span>
                    ) : null}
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
                to={returnToMapHref}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-surface-700 bg-surface-800 px-5 py-3 text-sm font-semibold text-surface-100 hover:bg-surface-700 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <CreditCard className="w-4 h-4 text-primary-400" aria-hidden="true" />
                Return to Map
              </Link>
              <Link
                to="/support"
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-surface-800 bg-surface-950 px-5 py-3 text-sm font-semibold text-surface-200 hover:bg-surface-800 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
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
          <section
            aria-label="Sealed dossier download"
            className="rounded-2xl border border-surface-700 bg-surface-900 p-6 sm:p-8 space-y-6"
          >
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
              {typeof entitlement.amountZar === 'number' && entitlement.amountZar > 0 && (
                <div className="sm:col-span-2 border-t border-border-subtle pt-3 flex flex-wrap gap-x-6 gap-y-1 text-xs">
                  <span>
                    <span className="text-fg-secondary">Subtotal (Excl. VAT): </span>
                    <strong className="font-mono">
                      {formatZar(entitlement.subtotalZar ?? 0, { spaceAfterSymbol: false, maximumFractionDigits: 2 })}
                    </strong>
                  </span>
                  <span>
                    <span className="text-fg-secondary">VAT (15%): </span>
                    <strong className="font-mono">
                      {formatZar(entitlement.vatZar ?? 0, { spaceAfterSymbol: false, maximumFractionDigits: 2 })}
                    </strong>
                  </span>
                  <span>
                    <span className="text-fg-secondary">Total Paid: </span>
                    <strong className="font-mono">
                      {formatZar(entitlement.amountZar, { spaceAfterSymbol: false, maximumFractionDigits: 2 })}
                    </strong>
                  </span>
                </div>
              )}
            </dl>

            {invoiceError && (
              <div
                role="alert"
                className="rounded-xl border border-state-error-border bg-state-error-bg px-4 py-3 text-xs text-state-error flex items-start gap-2.5"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{invoiceError}</span>
              </div>
            )}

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

              {entitlement.invoiceDownloadUrl && (
                <button
                  type="button"
                  onClick={() => void handleDownloadInvoice()}
                  disabled={downloadingInvoice}
                  data-testid="download-tax-invoice-btn"
                  className="inline-flex min-h-[44px] flex-1 sm:flex-none items-center justify-center gap-2 rounded-xl border border-border-control bg-elevated px-5 py-3 text-sm font-semibold text-fg-primary hover:bg-muted disabled:opacity-50 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  {downloadingInvoice ? (
                    <RefreshCw className="w-4 h-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <FileText className="w-4 h-4 text-primary-400" aria-hidden="true" />
                  )}
                  {downloadingInvoice ? 'Downloading Invoice…' : 'Download Tax Invoice (PDF)'}
                </button>
              )}

              <Link
                to={`/verify/${encodeURIComponent(entitlement.sealId)}`}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-border-control bg-muted px-5 py-3 text-sm font-semibold text-fg-primary hover:bg-elevated transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <ShieldCheck className="w-4 h-4 text-primary-400" aria-hidden="true" />
                Verify seal publicly
              </Link>

              {isSignedIn && (
                <Link
                  to="/app/library?tab=dossiers"
                  data-testid="success-library-dossiers-link"
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-border-control bg-muted px-5 py-3 text-sm font-semibold text-fg-primary hover:bg-elevated transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <FileCheck2 className="w-4 h-4 text-primary-400" aria-hidden="true" />
                  View in Purchased Dossiers
                </Link>
              )}
            </div>

            {/* Direct 4-layer 3D Massing DXF delivery & CAD handoff */}
            <div
              data-testid="commercial-success-dxf-section"
              className="rounded-xl border border-surface-800 bg-surface-950/60 p-4 sm:p-5 space-y-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex items-start gap-2.5">
                  <Box className="w-5 h-5 text-primary-400 shrink-0 mt-0.5" aria-hidden="true" />
                  <div>
                    <h3 className="text-sm font-bold text-surface-50">
                      4-Layer 3D Massing DXF (AutoCAD R2000)
                    </h3>
                    <p className="text-xs text-surface-300 mt-0.5">
                      Choose your CAD coordinate projection to download the 3D zoning envelope now,
                      or return to CAD Preview anytime during your 24-hour unlock window.
                    </p>
                  </div>
                </div>
                <span className="inline-flex items-center gap-1 rounded-full border border-surface-700 bg-surface-900 px-2.5 py-1 text-[11px] font-mono text-primary-400">
                  <Compass className="w-3.5 h-3.5" aria-hidden="true" />
                  Included in Pack
                </span>
              </div>

              <div
                className="grid grid-cols-1 sm:grid-cols-3 gap-2"
                role="group"
                aria-label="3D Massing DXF coordinate projection"
              >
                {DXF_COORDINATE_MODE_OPTIONS.map((option) => {
                  const active = dxfCoordinateMode === option.id;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      onClick={() => {
                        setDxfCoordinateMode(option.id);
                        if (dxfStatus === 'downloaded') setDxfStatus('idle');
                      }}
                      aria-pressed={active}
                      className={
                        active
                          ? 'min-h-[40px] rounded-lg border border-primary-500 bg-primary-600/20 px-3 py-2 text-xs font-semibold text-surface-50 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]'
                          : 'min-h-[40px] rounded-lg border border-surface-700 bg-surface-900 px-3 py-2 text-xs font-medium text-surface-300 hover:bg-surface-800 hover:text-surface-100 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]'
                      }
                    >
                      {option.label}
                    </button>
                  );
                })}
              </div>

              {dxfStatus === 'error' && dxfError && (
                <div
                  role="alert"
                  className="rounded-xl border border-state-error/40 bg-state-error/10 p-3.5 space-y-3 text-xs text-surface-100"
                >
                  <div className="flex items-start gap-2">
                    <AlertCircle
                      className="w-4 h-4 text-state-error shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <p className="leading-relaxed">{dxfError}</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {dxfExpired ? (
                      <Link
                        to={expiredRecoveryPath}
                        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-primary-600 px-3.5 py-1.5 text-xs font-semibold text-surface-50 hover:bg-primary-500 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                      >
                        Go to Report Recovery
                        <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                      </Link>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handleDownloadDxf()}
                        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-surface-700 bg-surface-800 px-3.5 py-1.5 text-xs font-semibold text-surface-100 hover:bg-surface-700 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                      >
                        <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                        Retry 3D DXF download
                      </button>
                    )}
                  </div>
                </div>
              )}

              {dxfStatus === 'downloaded' && (
                <div
                  role="status"
                  className="rounded-lg border border-state-success/40 bg-state-success/10 px-3.5 py-2.5 text-xs text-state-success flex items-center gap-2"
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>4-layer 3D Massing DXF downloaded.</span>
                </div>
              )}

              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => void handleDownloadDxf()}
                  disabled={dxfStatus === 'downloading'}
                  data-testid="download-3d-massing-dxf-btn"
                  className="inline-flex min-h-[44px] flex-1 sm:flex-none items-center justify-center gap-2 rounded-xl bg-primary-600 px-5 py-3 text-sm font-bold text-surface-50 hover:bg-primary-500 disabled:opacity-50 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  {dxfStatus === 'downloading' ? (
                    <RefreshCw className="w-4 h-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Download className="w-4 h-4" aria-hidden="true" />
                  )}
                  {dxfStatus === 'downloading'
                    ? 'Downloading 3D DXF…'
                    : dxfStatus === 'downloaded'
                      ? 'Download 3D Massing DXF Again'
                      : 'Download 3D Massing DXF'}
                </button>

                {showReturnToCadPreview && (
                  <Link
                    to={cadPreviewReturnHref}
                    data-testid="return-to-cad-preview-link"
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-surface-700 bg-surface-800 px-5 py-3 text-sm font-semibold text-surface-100 hover:bg-surface-700 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    Return to CAD Preview
                    <ArrowRight className="w-4 h-4 text-primary-400" aria-hidden="true" />
                  </Link>
                )}

                {startedFromAppMap && (
                  <Link
                    to={paidReturnToMapHref}
                    data-testid="return-to-map-link"
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-surface-700 bg-surface-800 px-5 py-3 text-sm font-semibold text-surface-100 hover:bg-surface-700 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    Return to Map
                    <ArrowRight className="w-4 h-4 text-primary-400" aria-hidden="true" />
                  </Link>
                )}
              </div>
            </div>

            {entitlement.profile === 'TIER_1_FACTUAL' && (
              <div
                data-testid="success-tier2-upgrade-card"
                className="rounded-xl border border-primary-500/40 bg-primary-500/10 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4"
              >
                <div className="space-y-1 min-w-0">
                  <p className="text-sm font-bold text-fg-primary flex items-center gap-1.5">
                    <Sparkles className="w-4 h-4 text-primary-400 shrink-0" aria-hidden="true" />
                    Need full buildable envelope &amp; Section 42 departure screening?
                  </p>
                  <p className="text-xs text-fg-secondary leading-relaxed">
                    Your R199 Tier 1 purchase is credited automatically — upgrade this parcel to a
                    sealed Tier 2 Feasibility Dossier for only R251 instead of R450.
                  </p>
                </div>
                <button
                  type="button"
                  data-testid="success-upgrade-tier2-button"
                  onClick={() => setIsUpgradeModalOpen(true)}
                  className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-xl bg-primary-fill px-5 py-2.5 text-sm font-bold text-fg-on-primary hover:bg-primary-fill-hover transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <Sparkles className="w-4 h-4" aria-hidden="true" />
                  Upgrade to Tier 2 (R251)
                </button>
              </div>
            )}
          </section>
        )}

        {status === 'missing' && (
          <section className="rounded-2xl border border-surface-800 bg-surface-900 p-6 space-y-4">
            <h2 className="text-lg font-bold text-surface-50">
              Need to access a previously purchased dossier?
            </h2>
            <p className="text-sm text-surface-300 leading-relaxed">
              Your receipt email includes your seal code and direct download link. If your 24-hour
              download window has expired, you can request a fresh link at any time.
            </p>
            <div className="flex flex-wrap gap-3">
              {isSignedIn && (
                <Link
                  to="/app/library?tab=dossiers"
                  data-testid="success-library-dossiers-link"
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-primary-fill px-5 py-2.5 text-sm font-bold text-fg-on-primary hover:bg-primary-fill-hover transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <FileCheck2 className="w-4 h-4" aria-hidden="true" />
                  Open Purchased Dossiers
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </Link>
              )}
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

      {isUpgradeModalOpen && entitlement && (
        <Suspense fallback={null}>
          <CommercialSnapshotCheckoutModal
            isOpen={isUpgradeModalOpen}
            onClose={() => setIsUpgradeModalOpen(false)}
            erfNumber={entitlement.erfNumber || ''}
            suburb={entitlement.suburb || ''}
            sg26={entitlement.sg26}
            initialProfile="TIER_2_FEASIBILITY"
            upgradeCreditZar={
              entitlement.amountZar && entitlement.amountZar > 0 ? entitlement.amountZar : 199
            }
            user={user}
          />
        </Suspense>
      )}

      {checkoutOpen && (
        <Suspense fallback={null}>
          <CommercialSnapshotCheckoutModal
            isOpen={checkoutOpen}
            onClose={() => setCheckoutOpen(false)}
            user={user}
            erfNumber={checkoutContext.erfNumber}
            suburb={checkoutContext.suburb}
            initialProfile={checkoutContext.profile}
          />
        </Suspense>
      )}
    </div>
  );
};
