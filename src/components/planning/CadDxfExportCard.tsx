/**
 * ============================================================
 * FILE: src/components/planning/CadDxfExportCard.tsx
 * PURPOSE:
 *   Quiet, semantic-token Architect CAD / DXF export card mounted in the
 *   Planning drawer. Renders a live inline SVG 2D setback schematic preview,
 *   coordinate-system selector (Local Metric / Lo19 EPSG:2048 / UTM 34S),
 *   separate 2D DXF download from cached preview, and authenticated 3D Massing DXF download.
 *
 * RESPONSIBILITIES:
 *   - Extract a valid EPSG:4326 polygon ring from ErfRecord.
 *   - Fetch POST /api/cad/dxf/preview to render schematic preview without unsolicited downloads.
 *   - Download cached 2D DXF or authenticated 3D Massing DXF with coordinate projection slug in filename.
 *   - Reset stale preview state and abort/ignore late responses on projection, geometry, or height changes.
 *   - Gate 3D massing DXF download behind paid subscription or parcel-bound Site Pack token.
 *   - Handle HTTP 401 (auth_required) and HTTP 402 (TIER_UPGRADE_REQUIRED, QUOTA_EXHAUSTED,
 *     SUBSCRIPTION_REQUIRED) with actionable sign-in, Pro/Team upgrade, and R199/R450 Site Pack
 *     checkout actions via lazy-loaded CommercialSnapshotCheckoutModal.
 *   - Automatically trigger the 4-layer 3D DXF download after Site Pack checkout completes.
 *   - Validate DMS 2015 zoning via resolveExactDmsZoningParams (no silent SR1 fallback).
 *   - Display canonical non-Professional Land Surveyor statutory disclaimer.
 *   - Strictly use semantic design tokens (zero legacy surface-* classes).
 *
 * ARCHITECTURE ROLE:
 *   Presentational + fetch card consumed by Planning3DMassingView.tsx.
 *
 * DEPENDENCIES:
 *   - react, react-router, lucide-react
 *   - @/types/spatial (ErfRecord)
 *   - @/services/ZoningEnvelopeMassingService (DMS_ZONING_DATABASE, resolveExactDmsZoningParams)
 *   - @/services/dossierStatutoryConstants (CAD_DXF_STATUTORY_DISCLAIMER)
 *   - @/components/auth/ProgressiveAuthGateCard
 *   - @/components/ui/Button
 *   - @/components/commercial/CommercialSnapshotCheckoutModal (lazy)
 *   - @/components/commercial/DossierTierComparisonTable (DOSSIER_TIERS, DossierProfile)
 *   - @/utils/apiConfig (getApiBaseUrl)
 *   - @/lib/utils (cn)
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Consumed verified 24-hour Site Pack entitlements from sessionStorage for
 *     matching parcels, added secondary Redeem Site Pack token form with TOKEN_EXPIRED
 *     recovery links, and forwarded parcel/mode context to CommercialSnapshotCheckoutModal.
 *   - 2026-12-30: Replaced silent SR1 zoning fallback with fail-closed validation
 *     state and imported canonical CAD_DXF_STATUTORY_DISCLAIMER.
 *   - 2026-12-30: Replaced static auth_required warning with actionable Sign In, Pro/Team upgrade,
 *     and R199/R450 Site Pack checkout CTAs with automatic 3D DXF download on completion.
 *   - 2026-12-30: Created for Beyond Limits v4 Pillar 2A.
 *   - 2026-12-31: Split pure 2D preview from 2D DXF download, add projection slug to
 *     filenames, reset stale preview state with request abort/guard on mode/Lo19/geometry/
 *     height/zoning changes, add Lo19 axis orientation selector, and enforce strict DMS zoning.
 *   - 2026-12-31: Fixed stale `zoningCode` reference in progressive auth gate
 *     teaser metrics to use `resolvedZoningCode`.
 * ============================================================
 */

import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import {
  Download,
  Eye,
  KeyRound,
  Lock,
  Compass,
  AlertTriangle,
  Sparkles,
  LogIn,
  ShoppingBag,
  Loader2,
  Unlock,
} from 'lucide-react';
import type { ErfRecord } from '@/types/spatial';
import { CAD_DXF_STATUTORY_DISCLAIMER } from '@/services/dossierStatutoryConstants';
import {
  ProgressiveAuthGateCard,
  type ProgressiveAuthGateMetric,
} from '@/components/auth/ProgressiveAuthGateCard';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/utils';
import { getApiBaseUrl } from '@/utils/apiConfig';
import { auth } from '@/lib/firebase';
import {
  DOSSIER_TIERS,
  type DossierProfile,
} from '@/components/commercial/DossierTierComparisonTable';
import {
  DMS_ZONING_DATABASE,
  resolveExactDmsZoningParams,
} from '@/services/ZoningEnvelopeMassingService';
import {
  findSitePackEntitlementForParcel,
  removeSitePackEntitlement,
  saveSitePackEntitlement,
  type StoredSitePackEntitlement,
} from '@/utils/sitePackSessionHandoff';

const CommercialSnapshotCheckoutModal = lazy(() =>
  import('@/components/commercial/CommercialSnapshotCheckoutModal').then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  })),
);

type CoordinateMode = 'local_metric' | 'georeferenced_lo19' | 'utm_34s';
type Lo19AxisOrientation = 'south_oriented' | 'cad_right_handed';

type MassingGateReason =
  | 'AUTH_REQUIRED'
  | 'TIER_UPGRADE_REQUIRED'
  | 'QUOTA_EXHAUSTED'
  | 'SUBSCRIPTION_REQUIRED'
  | 'SUBSCRIPTION_INACTIVE';

interface MassingGateState {
  reason: MassingGateReason;
  message: string;
  exportsUsed?: number;
  exportQuota?: number;
}

interface PreviewPayload {
  dxf: string;
  summary: {
    parcelAreaM2: number;
    buildableAreaM2: number;
    maxHeightM: number;
    streetSetbackM: number;
    commonBoundarySetbackM: number;
    setbackDegenerate: boolean;
    disclaimer: string;
    layers: string[];
    crsConvention?: string;
    lo19AxisOrientation?: Lo19AxisOrientation | null;
  };
  previewSvgPaths: {
    boundary: string;
    setback: string | null;
    viewBox: string;
  };
}

export interface CadDxfExportCardProps {
  feature: ErfRecord;
  proposedHeightM?: number;
  onSignIn?: () => void;
  onSignUp?: () => void;
  onExportDossier?: () => void;
  className?: string;
  getCurrentUser?: () => { getIdToken: () => Promise<string> } | null;
  fetchImpl?: typeof fetch;
}

function extractParcelRing(feature: ErfRecord): {
  ring: [number, number][] | null;
  hasExtraRingsOrParts: boolean;
} {
  const geom = (feature as ErfRecord & { geometry?: { type?: string; coordinates?: unknown } }).geometry;
  if (!geom?.type || !Array.isArray(geom.coordinates)) {
    return { ring: null, hasExtraRingsOrParts: false };
  }
  const hasExtraRingsOrParts =
    geom.type === 'Polygon'
      ? geom.coordinates.length > 1
      : geom.type === 'MultiPolygon'
        ? geom.coordinates.length > 1 ||
          (Array.isArray(geom.coordinates[0]) && geom.coordinates[0].length > 1)
        : false;
  const rawRing =
    geom.type === 'Polygon'
      ? (geom.coordinates[0] as unknown)
      : geom.type === 'MultiPolygon'
        ? ((geom.coordinates[0] as unknown[])?.[0] as unknown)
        : null;
  if (!Array.isArray(rawRing) || rawRing.length < 3) {
    return { ring: null, hasExtraRingsOrParts };
  }
  const cleaned: [number, number][] = [];
  for (const pt of rawRing) {
    if (
      Array.isArray(pt) &&
      typeof pt[0] === 'number' &&
      typeof pt[1] === 'number' &&
      Number.isFinite(pt[0]) &&
      Number.isFinite(pt[1]) &&
      !(Math.abs(pt[0]) < 1e-4 && Math.abs(pt[1]) < 1e-4)
    ) {
      cleaned.push([pt[0], pt[1]]);
    }
  }
  return {
    ring: cleaned.length >= 3 ? cleaned : null,
    hasExtraRingsOrParts,
  };
}

function extractSg26Code(feature: ErfRecord): string | null {
  const props = feature.properties as Record<string, unknown> | undefined;
  const raw =
    (feature as ErfRecord & { sg26Code?: string }).sg26Code ??
    props?.SG26_CODE ??
    props?.sg26Code ??
    props?.sg26;
  return typeof raw === 'string' && raw.trim() ? raw.trim() : null;
}

function triggerDxfDownload(content: string, filename: string): void {
  const blob = new Blob([content], { type: 'application/dxf;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const MODE_LABELS: ReadonlyArray<{ id: CoordinateMode; label: string; slug: string }> = [
  { id: 'local_metric', label: 'Local (m)', slug: 'local-metric' },
  { id: 'georeferenced_lo19', label: 'Lo19', slug: 'lo19' },
  { id: 'utm_34s', label: 'UTM 34S', slug: 'utm-34s' },
];

const LO19_ORIENTATION_LABELS: ReadonlyArray<{ id: Lo19AxisOrientation; label: string }> = [
  { id: 'south_oriented', label: 'EPSG:2048 (+Y/+X)' },
  { id: 'cad_right_handed', label: 'CAD North-Up (-Y/-X)' },
];

export const CadDxfExportCard: React.FC<CadDxfExportCardProps> = ({
  feature,
  proposedHeightM,
  onSignIn,
  onSignUp,
  onExportDossier,
  className,
  getCurrentUser,
  fetchImpl,
}) => {
  const [mode, setMode] = useState<CoordinateMode>('local_metric');
  const [lo19AxisOrientation, setLo19AxisOrientation] =
    useState<Lo19AxisOrientation>('south_oriented');
  const [preview, setPreview] = useState<PreviewPayload | null>(null);
  const [status, setStatus] = useState<
    'idle' | 'loading' | 'error' | 'auth_required' | 'upgrade_required' | 'forbidden'
  >('idle');
  const [activeAction, setActiveAction] = useState<'preview2d' | 'download2d' | '3d' | null>(null);
  const [gateState, setGateState] = useState<MassingGateState | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const previewAbortRef = useRef<AbortController | null>(null);
  const previewRequestIdRef = useRef<number>(0);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [checkoutProfile, setCheckoutProfile] = useState<DossierProfile>('TIER_1_FACTUAL');
  const [sessionEntitlementVersion, setSessionEntitlementVersion] = useState(0);
  const [tokenExpired, setTokenExpired] = useState(false);
  const [redeemOpen, setRedeemOpen] = useState(false);
  const [redeemTokenInput, setRedeemTokenInput] = useState('');
  const [redeemEmailInput, setRedeemEmailInput] = useState(() => auth?.currentUser?.email ?? '');
  const [redeemValidationError, setRedeemValidationError] = useState<string | null>(null);

  const { ring, hasExtraRingsOrParts } = useMemo(() => extractParcelRing(feature), [feature]);
  const ringKey = useMemo(() => (ring ? JSON.stringify(ring) : ''), [ring]);
  const rawZoning = typeof feature.zoning === 'string' ? feature.zoning.trim() : '';
  const resolvedZoningCode = useMemo(() => {
    if (!rawZoning) return null;
    const matched = resolveExactDmsZoningParams(rawZoning);
    if (!matched || !DMS_ZONING_DATABASE[matched.code]) return null;
    return matched.code;
  }, [rawZoning]);
  const sg26Code = useMemo(() => extractSg26Code(feature), [feature]);
  const erfSlug = (feature.erfNumber || feature.id || 'parcel').replace(/[^a-zA-Z0-9_-]+/g, '-');
  const activeSessionEntitlement: StoredSitePackEntitlement | null = useMemo(
    () =>
      findSitePackEntitlementForParcel({
        sg26: sg26Code,
        erfNumber: feature.erfNumber ?? null,
        suburb: feature.suburb ?? null,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sg26Code, feature.erfNumber, feature.suburb, sessionEntitlementVersion],
  );
  const activeMode = useMemo(
    () => MODE_LABELS.find((item) => item.id === mode) ?? MODE_LABELS[0],
    [mode],
  );

  // Reset stale preview state and cancel in-flight preview requests when projection, geometry, height, zoning, or parcel identity changes
  useEffect(() => {
    previewRequestIdRef.current += 1;
    previewAbortRef.current?.abort();
    previewAbortRef.current = null;
    setPreview(null);
    setGateState(null);
    setStatus('idle');
    setErrorMsg(null);
    setActiveAction(null);
  }, [mode, lo19AxisOrientation, ringKey, proposedHeightM, resolvedZoningCode, rawZoning, feature.id, feature.erfNumber]);

  // Abort any in-flight preview request on unmount
  useEffect(() => {
    return () => {
      previewRequestIdRef.current += 1;
      previewAbortRef.current?.abort();
      previewAbortRef.current = null;
    };
  }, []);

  const requestBody = useMemo(
    () => ({
      ring,
      zoningCode: resolvedZoningCode,
      erfNumber: feature.erfNumber ?? null,
      sg26Code,
      suburb: feature.suburb ?? null,
      coordinateMode: mode,
      lo19AxisOrientation,
      proposedHeightM: proposedHeightM ?? null,
    }),
    [feature.erfNumber, feature.suburb, lo19AxisOrientation, mode, proposedHeightM, resolvedZoningCode, ring, sg26Code],
  );

  const fetchPreview2D = useCallback(async (action: 'preview2d' | 'download2d' = 'preview2d'): Promise<PreviewPayload | null> => {
    if (!ring || !resolvedZoningCode) return null;
    previewAbortRef.current?.abort();
    const controller = new AbortController();
    previewAbortRef.current = controller;
    const requestId = ++previewRequestIdRef.current;
    setStatus('loading');
    setActiveAction(action);
    setErrorMsg(null);
    setGateState(null);
    try {
      const base = getApiBaseUrl();
      const doFetch = fetchImpl ?? fetch;
      const res = await doFetch(`${base}/api/cad/dxf/preview`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBody),
        signal: controller.signal,
      });
      const json = (await res.json()) as { data?: PreviewPayload; message?: string };
      if (requestId !== previewRequestIdRef.current || controller.signal.aborted) {
        return null;
      }
      if (!res.ok || !json.data) {
        setStatus('error');
        setActiveAction(null);
        setErrorMsg(json.message ?? 'DXF preview could not be generated.');
        return null;
      }
      setPreview(json.data);
      setStatus('idle');
      setActiveAction(null);
      return json.data;
    } catch (err) {
      if (
        requestId !== previewRequestIdRef.current ||
        controller.signal.aborted ||
        (err instanceof Error && err.name === 'AbortError')
      ) {
        return null;
      }
      setStatus('error');
      setActiveAction(null);
      setErrorMsg('Network error while generating 2D DXF preview.');
      return null;
    }
  }, [fetchImpl, requestBody, resolvedZoningCode, ring]);

  const handlePreview2D = useCallback(async () => {
    await fetchPreview2D('preview2d');
  }, [fetchPreview2D]);

  const handleDownload2D = useCallback(async () => {
    if (!ring || !resolvedZoningCode) return;
    if (preview) {
      triggerDxfDownload(preview.dxf, `capewise-erf-${erfSlug}-${activeMode.slug}-2d-preview.dxf`);
      return;
    }
    const data = await fetchPreview2D('download2d');
    if (data) {
      triggerDxfDownload(data.dxf, `capewise-erf-${erfSlug}-${activeMode.slug}-2d-preview.dxf`);
    }
  }, [activeMode.slug, erfSlug, fetchPreview2D, preview, resolvedZoningCode, ring]);

  const executeExport3D = useCallback(
    async (sitePackOverride?: {
      entitlementToken: string;
      buyerEmail?: string;
      persistOnSuccess?: boolean;
    }) => {
      if (!ring || !resolvedZoningCode) return;
      setErrorMsg(null);
      setGateState(null);
      setTokenExpired(false);

      const currentUser = getCurrentUser ? getCurrentUser() : auth?.currentUser;
      const storedEntitlement = !sitePackOverride?.entitlementToken
        ? findSitePackEntitlementForParcel({
            sg26: sg26Code,
            erfNumber: feature.erfNumber ?? null,
            suburb: feature.suburb ?? null,
          })
        : null;
      const effectiveToken =
        sitePackOverride?.entitlementToken?.trim() || storedEntitlement?.entitlementToken || '';
      const userEmail =
        currentUser && 'email' in currentUser && typeof currentUser.email === 'string'
          ? currentUser.email.trim()
          : undefined;
      const effectiveBuyerEmail =
        sitePackOverride?.buyerEmail?.trim() ||
        storedEntitlement?.buyerEmail?.trim() ||
        userEmail ||
        undefined;

      if (!currentUser && !effectiveToken) {
        setStatus('auth_required');
        setGateState({
          reason: 'AUTH_REQUIRED',
          message:
            'Sign in with a Pro or Team plan, or unlock this parcel with a one-off Site Pack to download the 4-layer 3D Massing DXF.',
        });
        return;
      }

      setStatus('loading');
      setActiveAction('3d');
      try {
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
        };
        if (currentUser) {
          const idToken = await currentUser.getIdToken();
          headers.Authorization = `Bearer ${idToken}`;
        }
        if (effectiveToken) {
          headers['X-Entitlement-Token'] = effectiveToken;
        }
        if (effectiveBuyerEmail) {
          headers['X-Buyer-Email'] = effectiveBuyerEmail;
        }

        const base = getApiBaseUrl();
        const doFetch = fetchImpl ?? fetch;
        const res = await doFetch(`${base}/api/cad/dxf/massing`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            ...requestBody,
            ...(effectiveBuyerEmail ? { buyerEmail: effectiveBuyerEmail } : {}),
          }),
        });

        if (res.status === 401) {
          const json = (await res.json().catch(() => ({}))) as { code?: string; error?: string; message?: string };
          const expired = json.code === 'TOKEN_EXPIRED';
          if (effectiveToken && (expired || json.code === 'INVALID_ENTITLEMENT_TOKEN')) {
            removeSitePackEntitlement({
              sg26: sg26Code,
              erfNumber: feature.erfNumber ?? null,
              suburb: feature.suburb ?? null,
              entitlementToken: effectiveToken,
            });
            setSessionEntitlementVersion((v) => v + 1);
          }
          setTokenExpired(expired);
          setStatus('auth_required');
          setGateState({
            reason: 'AUTH_REQUIRED',
            message:
              json.error ||
              json.message ||
              'Sign in with a Pro or Team plan, or unlock this parcel with a one-off Site Pack.',
          });
          return;
        }

        if (res.status === 402) {
          const json = (await res.json().catch(() => ({}))) as {
            code?: string;
            error?: string;
            message?: string;
            exportsUsed?: number;
            exportQuota?: number;
          };
          const code = json.code;
          const reason: MassingGateReason =
            code === 'QUOTA_EXHAUSTED'
              ? 'QUOTA_EXHAUSTED'
              : code === 'SUBSCRIPTION_REQUIRED'
                ? 'SUBSCRIPTION_REQUIRED'
                : code === 'SUBSCRIPTION_INACTIVE'
                  ? 'SUBSCRIPTION_INACTIVE'
                  : 'TIER_UPGRADE_REQUIRED';
          const defaultMessage =
            reason === 'QUOTA_EXHAUSTED'
              ? `Monthly export quota (${json.exportQuota ?? 0}) reached. Upgrade your plan or unlock this single parcel with a Site Pack.`
              : reason === 'SUBSCRIPTION_REQUIRED' || reason === 'SUBSCRIPTION_INACTIVE'
                ? 'An active Pro or Team plan is required for 4-layer 3D Massing DXF exports, or unlock this parcel with a one-off Site Pack.'
                : 'Your Pilot (Free) plan includes 2D setback previews. Upgrade to Pro or Team, or unlock this parcel with a one-off Site Pack.';
          setStatus('upgrade_required');
          setGateState({
            reason,
            message: json.error || json.message || defaultMessage,
            exportsUsed: json.exportsUsed,
            exportQuota: json.exportQuota,
          });
          return;
        }

        if (res.status === 403) {
          const json = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
          setStatus('forbidden');
          setErrorMsg(
            json.error ||
              json.message ||
              'Your account does not have permission to export the 3D Massing DXF.',
          );
          return;
        }

        if (!res.ok) {
          const json = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
          setStatus('error');
          setErrorMsg(json.error || json.message || '3D massing DXF export failed.');
          return;
        }

        const dxfText = await res.text();
        if (sitePackOverride?.persistOnSuccess && effectiveToken) {
          saveSitePackEntitlement({
            entitlementToken: effectiveToken,
            sg26: sg26Code,
            erfNumber: feature.erfNumber ?? null,
            suburb: feature.suburb ?? null,
            buyerEmail: effectiveBuyerEmail ?? null,
          });
          setSessionEntitlementVersion((v) => v + 1);
          setRedeemOpen(false);
          setRedeemTokenInput('');
          setRedeemValidationError(null);
        }
        setStatus('idle');
        setGateState(null);
        triggerDxfDownload(dxfText, `capewise-erf-${erfSlug}-${activeMode.slug}-3d-massing.dxf`);
      } catch {
        setStatus('error');
        setErrorMsg('Network error while exporting 3D massing DXF.');
      } finally {
        setActiveAction(null);
      }
    },
    [activeMode.slug, erfSlug, feature.erfNumber, feature.suburb, fetchImpl, getCurrentUser, requestBody, resolvedZoningCode, ring, sg26Code],
  );

  const handleRedeemSubmit = useCallback(
    (e: React.SyntheticEvent) => {
      e.preventDefault();
      const trimmedToken = redeemTokenInput.trim();
      const trimmedEmail = redeemEmailInput.trim();
      if (!trimmedToken) {
        setRedeemValidationError('Enter the Site Pack entitlement token from your receipt.');
        return;
      }
      if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
        setRedeemValidationError('Enter the buyer email address used at checkout.');
        return;
      }
      setRedeemValidationError(null);
      void executeExport3D({
        entitlementToken: trimmedToken,
        buyerEmail: trimmedEmail,
        persistOnSuccess: true,
      });
    },
    [executeExport3D, redeemEmailInput, redeemTokenInput],
  );

  const handleExport3D = useCallback(() => {
    void executeExport3D();
  }, [executeExport3D]);

  const openSitePackCheckout = useCallback((profile: DossierProfile) => {
    setCheckoutProfile(profile);
    setCheckoutOpen(true);
  }, []);

  const handleSitePackComplete = useCallback(
    (result: {
      sealId: string;
      shortCode: string;
      entitlementToken: string;
      downloadUrl: string;
      buyerEmail?: string;
    }) => {
      setCheckoutOpen(false);
      void executeExport3D({
        entitlementToken: result.entitlementToken,
        buyerEmail: result.buyerEmail ?? auth?.currentUser?.email ?? undefined,
      });
    },
    [executeExport3D],
  );

  const tier1Price = DOSSIER_TIERS.TIER_1_FACTUAL.priceZar;
  const tier2Price = DOSSIER_TIERS.TIER_2_FEASIBILITY.priceZar;
  const actionsDisabled = !ring || !resolvedZoningCode || status === 'loading';

  return (
    <section
      data-testid="cad-dxf-export-card"
      className={cn(
        'rounded-xl border border-border-default bg-elevated p-4 space-y-3 transition-colors duration-200 ease-[cubic-bezier(0.23,1,0.32,1)]',
        className,
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="h-8 w-8 rounded-lg bg-muted border border-border-default flex items-center justify-center shrink-0 text-fg-primary">
            <Compass className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h5 className="text-xs font-semibold uppercase tracking-wider text-fg-primary">
              CAD / DXF Export
            </h5>
            <p className="text-[11px] text-fg-secondary">
              4-layer AutoCAD R2000 envelope ({resolvedZoningCode ?? 'Zoning required'})
            </p>
          </div>
        </div>
        <span className="text-[10px] font-mono tabular-nums px-2 py-0.5 rounded-full bg-muted text-fg-secondary border border-border-control shrink-0">
          $INSUNITS=6
        </span>
      </div>

      {/* Coordinate System Selector */}
      <div
        className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-muted border border-border-default"
        role="group"
        aria-label="DXF coordinate projection"
      >
        {MODE_LABELS.map((item) => {
          const active = mode === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setMode(item.id);
                setPreview(null);
              }}
              aria-pressed={active}
              className={cn(
                'min-h-[32px] rounded-md text-[11px] font-medium transition-colors duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]',
                active
                  ? 'bg-primary-fill text-fg-on-primary'
                  : 'text-fg-secondary hover:text-fg-primary',
              )}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      {mode === 'georeferenced_lo19' && (
        <div
          className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-muted border border-border-default"
          role="group"
          aria-label="Lo19 axis orientation"
        >
          {LO19_ORIENTATION_LABELS.map((item) => {
            const active = lo19AxisOrientation === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setLo19AxisOrientation(item.id);
                  setPreview(null);
                }}
                aria-pressed={active}
                className={cn(
                  'min-h-[28px] rounded-md text-[10px] font-medium transition-colors duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] cursor-pointer',
                  active
                    ? 'bg-primary-fill text-fg-on-primary'
                    : 'text-fg-secondary hover:text-fg-primary',
                )}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      )}

      {/* Missing or Unrecognized Zoning Guard */}
      {!resolvedZoningCode && (
        <div
          role="alert"
          data-testid="cad-dxf-zoning-warning"
          className="rounded-lg border border-state-warning-border bg-state-warning-bg p-2.5 text-[11px] text-state-warning flex items-center gap-2"
        >
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>
            {rawZoning
              ? `Zoning code "${rawZoning}" is not a recognized DMS 2015 zone. A valid DMS 2015 zoning code is required before exporting DXF.`
              : 'Zoning is missing for this parcel. A valid DMS 2015 zoning code is required before exporting DXF.'}
          </span>
        </div>
      )}

      {/* Inline 2D Setback Schematic Preview */}
      {preview ? (
        <div
          data-testid="cad-dxf-preview-panel"
          className="rounded-lg border border-border-default bg-canvas p-2.5 space-y-2"
        >
          <div className="flex items-center justify-between gap-2 border-b border-border-default pb-1.5">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-fg-secondary">
              2D Setback Schematic
            </span>
            <span
              data-testid="cad-dxf-preview-projection"
              className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-muted text-fg-primary border border-border-control"
            >
              {activeMode.label}
            </span>
          </div>
          <svg
            viewBox={preview.previewSvgPaths.viewBox}
            className="w-full h-32 block"
            role="img"
            aria-label="2D parcel boundary and setback schematic"
          >
            <path
              d={preview.previewSvgPaths.boundary}
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              className="text-fg-primary"
            />
            {preview.previewSvgPaths.setback && (
              <path
                d={preview.previewSvgPaths.setback}
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeDasharray="5 3"
                className="text-primary-600 dark:text-primary-400"
              />
            )}
          </svg>
          <div className="grid grid-cols-3 gap-2 text-[11px] font-mono tabular-nums text-fg-secondary border-t border-border-default pt-2">
            <div>
              <span className="block text-[10px] uppercase tracking-wider">Erf</span>
              <span className="text-fg-primary font-semibold">
                {preview.summary.parcelAreaM2.toFixed(0)} m²
              </span>
            </div>
            <div>
              <span className="block text-[10px] uppercase tracking-wider">Setback</span>
              <span className="text-fg-primary font-semibold">
                {preview.summary.setbackDegenerate
                  ? 'Narrow'
                  : `${preview.summary.buildableAreaM2.toFixed(0)} m²`}
              </span>
            </div>
            <div>
              <span className="block text-[10px] uppercase tracking-wider">Max H</span>
              <span className="text-fg-primary font-semibold">
                {preview.summary.maxHeightM.toFixed(1)} m
              </span>
            </div>
          </div>
        </div>
      ) : !ring ? (
        <div className="rounded-lg border border-border-default bg-muted p-3 text-[11px] text-fg-secondary">
          Valid parcel boundary geometry is required before generating a DXF export.
        </div>
      ) : null}

      {hasExtraRingsOrParts && ring && (
        <div className="rounded-lg border border-state-warning-border bg-state-warning-bg p-2 text-[11px] text-state-warning flex items-center gap-2">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Multi-part or interior-hole parcel detected; preview exports primary exterior ring only.</span>
        </div>
      )}

      {status === 'auth_required' && (onSignIn || onSignUp || onExportDossier) && (
        <ProgressiveAuthGateCard
          compact
          title="3D Massing DXF Export"
          description={
            gateState?.message ??
            'Sign in to download the full 4-layer 3D Massing DXF with parcel boundary, setbacks, and volumetric envelope.'
          }
          teaserMetrics={
            [
              { label: 'Layers', value: '4 CAD layers', tone: 'info' },
              { label: 'Zoning', value: resolvedZoningCode ?? 'Zoning required', tone: 'neutral' },
              ...(preview
                ? [{ label: 'Max H', value: `${preview.summary.maxHeightM.toFixed(1)} m`, tone: 'neutral' as const }]
                : []),
            ] satisfies ProgressiveAuthGateMetric[]
          }
          onSignIn={onSignIn}
          onSignUp={onSignUp}
          onExportDossier={onExportDossier}
          testId="cad-dxf-auth-gate"
        />
      )}

      {((status === 'auth_required' && !(onSignIn || onSignUp || onExportDossier)) ||
        status === 'upgrade_required') &&
        gateState && (
          <div
            role="region"
            aria-label="Unlock 3D Massing DXF"
            data-testid="cad-dxf-gate-panel"
            className="rounded-lg border border-state-warning-border bg-state-warning-bg p-3 space-y-2.5 text-[11px]"
          >
            <div className="flex items-start gap-2 text-state-warning">
              <Lock className="h-3.5 w-3.5 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-1">
                <p className="leading-relaxed">{gateState.message}</p>
                {tokenExpired && (
                  <Link
                    to="/support/report-recovery?reason=TOKEN_EXPIRED"
                    className="inline-flex min-h-[28px] items-center font-semibold underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    Recover an expired Site Pack link
                  </Link>
                )}
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {status === 'auth_required' ? (
                <Button
                  asChild
                  size="sm"
                  variant="outline"
                  className="min-h-[36px] text-[11px] font-semibold"
                >
                  <Link to="/sign-in">
                    <LogIn className="h-3.5 w-3.5 mr-1" aria-hidden="true" />
                    Sign In
                  </Link>
                </Button>
              ) : (
                <Button
                  asChild
                  size="sm"
                  variant="outline"
                  className="min-h-[36px] text-[11px] font-semibold"
                >
                  <Link to="/pricing">
                    <Sparkles className="h-3.5 w-3.5 mr-1" aria-hidden="true" />
                    Upgrade to Pro / Team
                  </Link>
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                variant="default"
                onClick={() => openSitePackCheckout('TIER_1_FACTUAL')}
                className="min-h-[36px] text-[11px] font-semibold cursor-pointer bg-primary-fill text-fg-on-primary hover:bg-primary-fill-hover"
              >
                <ShoppingBag className="h-3.5 w-3.5 mr-1" aria-hidden="true" />
                Site Pack R{tier1Price}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => openSitePackCheckout('TIER_2_FEASIBILITY')}
                className="min-h-[36px] text-[11px] font-semibold cursor-pointer"
              >
                Full Feasibility R{tier2Price}
              </Button>
              {status === 'auth_required' && (
                <Button
                  asChild
                  size="sm"
                  variant="ghost"
                  className="min-h-[36px] text-[11px] font-semibold text-fg-primary"
                >
                  <Link to="/pricing">View Pro &amp; Team Plans</Link>
                </Button>
              )}
            </div>
          </div>
        )}

      {status === 'forbidden' && (
        <div
          data-testid="cad-dxf-export-forbidden"
          className="rounded-lg border border-border-default bg-muted p-2.5 text-[11px] text-fg-secondary flex items-center gap-2"
        >
          <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{errorMsg ?? 'Your account does not have permission to export the 3D Massing DXF.'}</span>
        </div>
      )}

      {status === 'error' && errorMsg && (
        <div
          role="alert"
          className="rounded-lg border border-state-error-border bg-state-error-bg p-2.5 text-[11px] text-state-error flex items-center gap-2"
        >
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{errorMsg}</span>
        </div>
      )}

      {activeSessionEntitlement && (
        <div
          data-testid="cad-dxf-active-entitlement-badge"
          className="rounded-lg border border-state-success-border bg-state-success-bg px-2.5 py-2 text-[11px] text-state-success flex items-center gap-2"
        >
          <Unlock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Site Pack 24h unlock active for this parcel.</span>
        </div>
      )}

      {/* Action Buttons */}
      <div className="grid grid-cols-2 gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={actionsDisabled}
          aria-busy={activeAction === 'preview2d'}
          onClick={handlePreview2D}
          className="min-h-[40px] text-[11px] font-semibold cursor-pointer active:scale-[0.97] transition-[background-color,border-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)]"
        >
          {activeAction === 'preview2d' ? (
            <>
              <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" aria-hidden="true" />
              Generating…
            </>
          ) : (
            <>
              <Eye className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
              Preview 2D
            </>
          )}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={actionsDisabled}
          aria-busy={activeAction === 'download2d'}
          onClick={handleDownload2D}
          className="min-h-[40px] text-[11px] font-semibold cursor-pointer active:scale-[0.97] transition-[background-color,border-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)]"
        >
          {activeAction === 'download2d' ? (
            <>
              <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" aria-hidden="true" />
              Generating…
            </>
          ) : (
            <>
              <Download className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
              Download 2D DXF
            </>
          )}
        </Button>
        <Button
          type="button"
          variant="default"
          size="sm"
          disabled={actionsDisabled}
          aria-busy={activeAction === '3d'}
          onClick={handleExport3D}
          className="col-span-2 min-h-[40px] text-[11px] font-semibold cursor-pointer bg-primary-fill text-fg-on-primary hover:bg-primary-fill-hover active:scale-[0.97] transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)]"
        >
          {activeAction === '3d' ? (
            <>
              <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" aria-hidden="true" />
              Generating…
            </>
          ) : activeSessionEntitlement ? (
            <>
              <Unlock className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
              3D Massing DXF
            </>
          ) : (
            <>
              <Lock className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
              3D Massing DXF
            </>
          )}
        </Button>
      </div>

      {/* Secondary: Cross-device / receipt-email token redemption */}
      <div className="rounded-lg border border-border-default bg-muted/40 px-3 py-2 space-y-2">
        <button
          type="button"
          onClick={() => {
            setRedeemOpen((prev) => !prev);
            setRedeemValidationError(null);
          }}
          aria-expanded={redeemOpen}
          data-testid="cad-dxf-redeem-toggle"
          className="w-full min-h-[32px] flex items-center justify-between gap-2 text-[11px] font-semibold text-fg-primary hover:text-primary-400 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
        >
          <span className="inline-flex items-center gap-1.5">
            <KeyRound className="h-3.5 w-3.5 text-primary-400" aria-hidden="true" />
            Redeem Site Pack token
          </span>
          <span className="text-[10px] font-normal text-fg-secondary">
            {redeemOpen ? 'Hide' : 'Have a token?'}
          </span>
        </button>

        {redeemOpen && (
          <form
            onSubmit={handleRedeemSubmit}
            data-testid="cad-dxf-redeem-form"
            className="space-y-2 pt-1.5 border-t border-border-default"
          >
            <div className="space-y-1">
              <label
                htmlFor="cad-dxf-redeem-token"
                className="block text-[10px] font-medium text-fg-primary"
              >
                Entitlement token
              </label>
              <input
                id="cad-dxf-redeem-token"
                type="text"
                autoComplete="off"
                value={redeemTokenInput}
                onChange={(e) => setRedeemTokenInput(e.target.value)}
                placeholder="Paste 24-hour entitlement token"
                className="w-full min-h-[36px] rounded-md border border-border-control bg-elevated px-2.5 py-1.5 text-[11px] text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              />
            </div>
            <div className="space-y-1">
              <label
                htmlFor="cad-dxf-redeem-email"
                className="block text-[10px] font-medium text-fg-primary"
              >
                Buyer email
              </label>
              <input
                id="cad-dxf-redeem-email"
                type="email"
                autoComplete="email"
                value={redeemEmailInput}
                onChange={(e) => setRedeemEmailInput(e.target.value)}
                placeholder="you@studio.co.za"
                className="w-full min-h-[36px] rounded-md border border-border-control bg-elevated px-2.5 py-1.5 text-[11px] text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              />
            </div>
            {redeemValidationError && (
              <p role="alert" className="text-[10px] text-state-error">
                {redeemValidationError}
              </p>
            )}
            <Button
              type="submit"
              variant="outline"
              size="sm"
              disabled={actionsDisabled}
              className="w-full min-h-[36px] text-[11px] font-semibold cursor-pointer"
            >
              {activeAction === '3d' ? 'Verifying…' : 'Redeem & Download 3D DXF'}
            </Button>
          </form>
        )}
      </div>

      {/* Statutory Advisory Disclaimer */}
      <p className="text-[10px] leading-relaxed text-fg-secondary border-t border-border-default pt-2">
        {CAD_DXF_STATUTORY_DISCLAIMER}
      </p>

      {checkoutOpen && (
        <Suspense fallback={null}>
          <CommercialSnapshotCheckoutModal
            isOpen={checkoutOpen}
            onClose={() => setCheckoutOpen(false)}
            erfNumber={feature.erfNumber ?? ''}
            suburb={feature.suburb ?? ''}
            sg26={sg26Code}
            zoningCode={resolvedZoningCode}
            coordinateMode={mode}
            originPath="/app/map"
            user={auth?.currentUser ? { email: auth.currentUser.email } : null}
            initialProfile={checkoutProfile}
            onComplete={handleSitePackComplete}
          />
        </Suspense>
      )}
    </section>
  );
};
