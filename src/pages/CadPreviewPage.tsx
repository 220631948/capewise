/**
 * ============================================================
 * FILE: src/pages/CadPreviewPage.tsx
 * PURPOSE:
 *   Public route (/cad-preview) under PublicLayout allowing architects,
 *   town planners, and developers to search a Cape Town erf, inspect live
 *   DMS 2015 2D setback schematics, download a free 2D DXF preview without
 *   signing in, and unlock full 4-layer 3D Massing DXF exports via either
 *   a Pro/Team subscription or a one-off R199/R450 Site Pack.
 *
 * RESPONSIBILITIES:
 *   - Hydrate and sync shareable URL query params (erf, suburb, zone, mode, sg26)
 *   - Provide Cape Town street-address autocomplete and direct Erf + Suburb lookup
 *     against GET /api/commercial/lookup/erf (with 409 disambiguation, 404, 503 states)
 *   - Provide indicative Cape Town sample parcel presets for instant 2D preview
 *   - Fetch live 2D setback schematics and free 2D DXF downloads via POST /api/cad/dxf/preview
 *   - Render a prominent 3D Massing DXF upsell panel with Sign In, Pro/Team upgrade,
 *     and R199/R450 Site Pack checkout via lazy-loaded CommercialSnapshotCheckoutModal
 *   - Automatically pass returned Site Pack entitlementToken to POST /api/cad/dxf/massing
 *     and trigger 4-layer 3D DXF download on checkout completion
 *   - Keep canonical non-PLS statutory disclaimer clearly visible
 *   - Use semantic design tokens from src/index.css only (zero legacy surface-* classes)
 *
 * ARCHITECTURE ROLE:
 *   Public lead-generation and CAD screening route ('/cad-preview') under PublicLayout.
 *
 * KEY ELEMENTS:
 *   - CadPreviewPage (exported React.FC)
 *   - SAMPLE_CAD_PARCELS (exported indicative Cape Town sample presets)
 *
 * DEPENDENCIES:
 *   - react, react-router (Link, useSearchParams)
 *   - lucide-react
 *   - @/hooks/useRouteMeta
 *   - @/contexts/AuthContext (useOptionalAuth)
 *   - @/lib/firebase (auth)
 *   - @/components/ui/Button
 *   - @/components/commercial/CoctAddressAutocompleteInput
 *   - @/components/commercial/CommercialSnapshotCheckoutModal (lazy)
 *   - @/components/commercial/DossierTierComparisonTable (DOSSIER_TIERS)
 *   - @/services/billing/planCatalog (PLAN_CATALOG)
 *   - @/services/dossierStatutoryConstants (CAD_DXF_STATUTORY_DISCLAIMER)
 *   - @/utils/cadPreviewUrl
 *   - @/utils/apiConfig (getApiBaseUrl, resolveApiUrl)
 *
 * DATA FLOW:
 *   Input: URL query params (erf, suburb, zone, mode, sg26) + live erf lookup
 *   Output: Live 2D SVG setback schematic, 2D DXF preview download, and dual-gated 3D DXF export
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Consumed verified 24-hour Site Pack entitlements from sessionStorage for
 *     matching parcels, added secondary Redeem Site Pack token form for cross-device /
 *     receipt-email redemption with TOKEN_EXPIRED recovery links, and forwarded parcel/mode
 *     context into CommercialSnapshotCheckoutModal.
 *   - 2026-12-30: Created public /cad-preview page with dual subscription and Site Pack gating.
 * ============================================================
 */

import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  AlertTriangle,
  Box,
  Check,
  CheckCircle2,
  Compass,
  Copy,
  Download,
  KeyRound,
  Layers,
  Link as LinkIcon,
  Loader2,
  Lock,
  LogIn,
  MapPin,
  Search,
  ShoppingBag,
  Sparkles,
  Unlock,
} from 'lucide-react';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { useOptionalAuth } from '@/contexts/AuthContext';
import { auth as firebaseAuth } from '@/lib/firebase';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/utils';
import { getApiBaseUrl, resolveApiUrl } from '@/utils/apiConfig';
import {
  CoctAddressAutocompleteInput,
  type CoctAddressSuggestion,
} from '@/components/commercial/CoctAddressAutocompleteInput';
import {
  DOSSIER_TIERS,
  type DossierProfile,
} from '@/components/commercial/DossierTierComparisonTable';
import { PLAN_CATALOG } from '@/services/billing/planCatalog';
import { CAD_DXF_STATUTORY_DISCLAIMER } from '@/services/dossierStatutoryConstants';
import {
  CAD_PREVIEW_ZONING_OPTIONS,
  buildCadPreviewPath,
  buildCadPreviewSearchParams,
  parseCadPreviewCoordinateMode,
  parseCadPreviewErf,
  parseCadPreviewSg26,
  parseCadPreviewSuburb,
  parseCadPreviewZone,
  type CadPreviewCoordinateMode,
} from '@/utils/cadPreviewUrl';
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

interface CadPreviewPayload {
  dxf: string;
  summary: {
    erfNumber: string | null;
    sg26Code: string | null;
    suburb: string | null;
    zoningCode: string;
    coordinateMode: CadPreviewCoordinateMode;
    epsg: number | null;
    parcelAreaM2: number;
    buildableAreaM2: number;
    maxHeightM: number;
    streetSetbackM: number;
    commonBoundarySetbackM: number;
    rearSetbackM: number;
    setbackDegenerate: boolean;
    layers: string[];
    disclaimer: string;
  };
  previewSvgPaths: {
    boundary: string;
    setback: string | null;
    viewBox: string;
  };
}

interface ActiveCadParcel {
  erfNumber: string;
  suburb: string;
  sg26Code: string | null;
  address: string;
  ring: [number, number][];
  isSample: boolean;
}

export const SAMPLE_CAD_PARCELS: ReadonlyArray<{
  id: string;
  label: string;
  erfNumber: string;
  suburb: string;
  sg26Code: string;
  zoningCode: string;
  address: string;
  ring: [number, number][];
}> = [
  {
    id: 'retreat-sr1',
    label: 'Retreat · SR1 Residential',
    erfNumber: '1029',
    suburb: 'Retreat',
    sg26Code: 'C01600070000102900000',
    zoningCode: 'SR1',
    address: 'Indicative sample parcel — Erf 1029, Retreat',
    ring: [
      [18.4718, -34.0578],
      [18.4721, -34.0578],
      [18.4721, -34.0581],
      [18.4718, -34.0581],
      [18.4718, -34.0578],
    ],
  },
  {
    id: 'sea-point-gr4',
    label: 'Sea Point · GR4 Flats',
    erfNumber: '1422',
    suburb: 'Sea Point',
    sg26Code: 'C01600070000142200000',
    zoningCode: 'GR4',
    address: 'Indicative sample parcel — Erf 1422, Sea Point',
    ring: [
      [18.3872, -33.9168],
      [18.3876, -33.9168],
      [18.3876, -33.9171],
      [18.3872, -33.9171],
      [18.3872, -33.9168],
    ],
  },
  {
    id: 'gardens-mu2',
    label: 'Gardens · MU2 Mixed Use',
    erfNumber: '884',
    suburb: 'Gardens',
    sg26Code: 'C01600070000088400000',
    zoningCode: 'MU2',
    address: 'Indicative sample parcel — Erf 884, Gardens',
    ring: [
      [18.4114, -33.9325],
      [18.4118, -33.9325],
      [18.4118, -33.9329],
      [18.4114, -33.9329],
      [18.4114, -33.9325],
    ],
  },
];

const COORDINATE_MODE_CARDS: ReadonlyArray<{
  id: CadPreviewCoordinateMode;
  label: string;
  caption: string;
}> = [
  { id: 'local_metric', label: 'Local Metric', caption: 'Origin (0,0) · $INSUNITS=6' },
  { id: 'georeferenced_lo19', label: 'Lo19 (EPSG:2048)', caption: 'Hartebeesthoek94' },
  { id: 'utm_34s', label: 'UTM 34S (EPSG:32734)', caption: 'WGS84 South' },
];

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

function buildFallbackRingFromCentroid(
  centroid: [number, number],
  extentM2?: number | null,
): [number, number][] {
  const sideM = Math.max(12, Math.min(80, Math.sqrt(extentM2 && extentM2 > 0 ? extentM2 : 500)));
  const halfLatDeg = (sideM / 2) / 111_320;
  const cosLat = Math.max(0.2, Math.cos((centroid[1] * Math.PI) / 180));
  const halfLngDeg = (sideM / 2) / (111_320 * cosLat);
  const [lng, lat] = centroid;
  return [
    [Number((lng - halfLngDeg).toFixed(6)), Number((lat + halfLatDeg).toFixed(6))],
    [Number((lng + halfLngDeg).toFixed(6)), Number((lat + halfLatDeg).toFixed(6))],
    [Number((lng + halfLngDeg).toFixed(6)), Number((lat - halfLatDeg).toFixed(6))],
    [Number((lng - halfLngDeg).toFixed(6)), Number((lat - halfLatDeg).toFixed(6))],
    [Number((lng - halfLngDeg).toFixed(6)), Number((lat + halfLatDeg).toFixed(6))],
  ];
}

export const CadPreviewPage: React.FC = () => {
  useRouteMeta({
    title: 'Cape Town CAD & DXF Setback Preview — CapeWise GIS',
    description:
      'Search any Cape Town erf, inspect live DMS 2015 2D setback schematics in Local Metric, Lo19 (EPSG:2048), or UTM 34S, download a free 2D DXF preview, or unlock a 4-layer 3D Massing DXF.',
  });

  const authCtx = useOptionalAuth();
  const signedInUser = authCtx?.user ?? null;
  const [searchParams, setSearchParams] = useSearchParams();

  const initialErf = parseCadPreviewErf(searchParams.get('erf'));
  const initialSuburb = parseCadPreviewSuburb(searchParams.get('suburb'));
  const initialZone = parseCadPreviewZone(searchParams.get('zone')) ?? 'SR1';
  const initialMode = parseCadPreviewCoordinateMode(searchParams.get('mode')) ?? 'local_metric';
  const initialSg26 = parseCadPreviewSg26(searchParams.get('sg26'));

  const [erfInput, setErfInput] = useState<string>(initialErf ?? '');
  const [suburbInput, setSuburbInput] = useState<string>(initialSuburb ?? '');
  const [zoningCode, setZoningCode] = useState<string>(initialZone);
  const [coordinateMode, setCoordinateMode] = useState<CadPreviewCoordinateMode>(initialMode);

  const [activeParcel, setActiveParcel] = useState<ActiveCadParcel>(() => ({
    erfNumber: initialErf ?? SAMPLE_CAD_PARCELS[0].erfNumber,
    suburb: initialSuburb ?? SAMPLE_CAD_PARCELS[0].suburb,
    sg26Code: initialSg26 ?? SAMPLE_CAD_PARCELS[0].sg26Code,
    address: initialErf
      ? `Erf ${initialErf}${initialSuburb ? `, ${initialSuburb}` : ', Cape Town'}`
      : SAMPLE_CAD_PARCELS[0].address,
    ring: SAMPLE_CAD_PARCELS[0].ring,
    isSample: !initialErf,
  }));

  const [isLookingUp, setIsLookingUp] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [ambiguousSuburbs, setAmbiguousSuburbs] = useState<string[]>([]);

  const [preview, setPreview] = useState<CadPreviewPayload | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const [massingStatus, setMassingStatus] = useState<
    'idle' | 'loading' | 'auth_required' | 'upgrade_required' | 'error' | 'downloaded'
  >('idle');
  const [massingMessage, setMassingMessage] = useState<string | null>(null);
  const [massingTokenExpired, setMassingTokenExpired] = useState(false);

  const [sessionEntitlementVersion, setSessionEntitlementVersion] = useState(0);
  const [redeemOpen, setRedeemOpen] = useState(false);
  const [redeemTokenInput, setRedeemTokenInput] = useState('');
  const [redeemEmailInput, setRedeemEmailInput] = useState(() => signedInUser?.email ?? '');
  const [redeemValidationError, setRedeemValidationError] = useState<string | null>(null);

  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [checkoutProfile, setCheckoutProfile] = useState<DossierProfile>('TIER_1_FACTUAL');
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied'>('idle');

  const initialLookupRanRef = useRef(false);

  const activeSessionEntitlement: StoredSitePackEntitlement | null = useMemo(
    () =>
      findSitePackEntitlementForParcel({
        sg26: activeParcel.sg26Code,
        erfNumber: activeParcel.erfNumber,
        suburb: activeParcel.suburb,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activeParcel.sg26Code, activeParcel.erfNumber, activeParcel.suburb, sessionEntitlementVersion],
  );

  // Sync URL query params cleanly whenever parcel, zoning, or coordinate mode changes
  useEffect(() => {
    const nextParams = buildCadPreviewSearchParams({
      erf: activeParcel.erfNumber,
      suburb: activeParcel.suburb,
      zone: zoningCode,
      mode: coordinateMode,
      sg26: activeParcel.sg26Code,
    });
    setSearchParams(
      (prev) => (prev.toString() === nextParams.toString() ? prev : nextParams),
      { replace: true },
    );
  }, [activeParcel.erfNumber, activeParcel.suburb, activeParcel.sg26Code, zoningCode, coordinateMode, setSearchParams]);

  // Fetch live 2D setback schematic preview whenever active parcel, zoning, or mode changes
  useEffect(() => {
    const controller = new AbortController();
    const runPreview = async () => {
      setPreviewLoading(true);
      setPreviewError(null);
      try {
        const base = getApiBaseUrl();
        const res = await fetch(`${base}/api/cad/dxf/preview`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ring: activeParcel.ring,
            zoningCode,
            erfNumber: activeParcel.erfNumber,
            sg26Code: activeParcel.sg26Code,
            suburb: activeParcel.suburb,
            coordinateMode,
          }),
          signal: controller.signal,
        });
        const json = (await res.json().catch(() => ({}))) as {
          data?: CadPreviewPayload;
          message?: string;
        };
        if (!res.ok || !json.data) {
          setPreviewError(json.message ?? 'Could not generate 2D CAD setback preview.');
          setPreviewLoading(false);
          return;
        }
        setPreview(json.data);
        setPreviewLoading(false);
      } catch (err: unknown) {
        if ((err as { name?: string })?.name === 'AbortError') return;
        setPreviewError('Network error while generating 2D setback preview. Retry when connected.');
        setPreviewLoading(false);
      }
    };
    void runPreview();
    return () => controller.abort();
  }, [activeParcel, zoningCode, coordinateMode]);

  const lookupParcelByErf = useCallback(async (erf: string, suburb?: string) => {
    const trimmedErf = erf.trim();
    const trimmedSuburb = (suburb ?? '').trim();
    if (!trimmedErf) {
      setLookupError('Enter a Cape Town erf number to search.');
      return;
    }

    setIsLookingUp(true);
    setLookupError(null);
    setAmbiguousSuburbs([]);

    try {
      const url = resolveApiUrl(
        `/api/commercial/lookup/erf?erfNumber=${encodeURIComponent(trimmedErf)}&suburb=${encodeURIComponent(trimmedSuburb)}`,
      );
      const res = await fetch(url);
      if (res.status === 409) {
        const data = (await res.json().catch(() => ({}))) as { suburbs?: string[] };
        setAmbiguousSuburbs(Array.isArray(data.suburbs) ? data.suburbs : []);
        setLookupError(`Erf ${trimmedErf} appears in multiple suburbs. Select the matching suburb below.`);
        setIsLookingUp(false);
        return;
      }

      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
        setLookupError(
          res.status === 404
            ? `Erf ${trimmedErf}${trimmedSuburb ? ` in ${trimmedSuburb}` : ''} was not found in the City of Cape Town cadastre.`
            : data.error || 'City of Cape Town cadastre lookup is temporarily unavailable.',
        );
        setIsLookingUp(false);
        return;
      }

      const data = (await res.json()) as {
        sg26Code?: string;
        erfNumber?: string;
        suburb?: string;
        zoning?: string;
        address?: string;
        extentM2?: number | null;
        coordinates?: [number, number] | null;
        ring?: [number, number][] | null;
      };

      const resolvedRing =
        Array.isArray(data.ring) && data.ring.length >= 3
          ? data.ring
          : Array.isArray(data.coordinates) && data.coordinates.length >= 2
            ? buildFallbackRingFromCentroid(data.coordinates, data.extentM2)
            : SAMPLE_CAD_PARCELS[0].ring;

      const resolvedErf = data.erfNumber || trimmedErf;
      const resolvedSuburb = data.suburb || trimmedSuburb || 'Cape Town';
      setErfInput(resolvedErf);
      setSuburbInput(resolvedSuburb);
      setActiveParcel({
        erfNumber: resolvedErf,
        suburb: resolvedSuburb,
        sg26Code: data.sg26Code ?? null,
        address: data.address || `Erf ${resolvedErf}, ${resolvedSuburb}`,
        ring: resolvedRing,
        isSample: false,
      });

      const parsedZone = parseCadPreviewZone(data.zoning);
      if (parsedZone) {
        setZoningCode(parsedZone);
      }

      setMassingStatus('idle');
      setMassingMessage(null);
      setIsLookingUp(false);
    } catch {
      setLookupError('Network error while contacting the City of Cape Town cadastre.');
      setIsLookingUp(false);
    }
  }, []);

  // Hydrate live parcel automatically when deep-linked with ?erf=...
  useEffect(() => {
    if (initialLookupRanRef.current) return;
    initialLookupRanRef.current = true;
    if (initialErf) {
      void lookupParcelByErf(initialErf, initialSuburb);
    }
  }, [initialErf, initialSuburb, lookupParcelByErf]);

  const handleAddressSelect = useCallback(
    (match: CoctAddressSuggestion) => {
      setErfInput(match.erfNumber);
      setSuburbInput(match.suburb);
      void lookupParcelByErf(match.erfNumber, match.suburb);
    },
    [lookupParcelByErf],
  );

  const handleSearchSubmit = useCallback(
    (e: React.SyntheticEvent) => {
      e.preventDefault();
      void lookupParcelByErf(erfInput, suburbInput);
    },
    [erfInput, suburbInput, lookupParcelByErf],
  );

  const handleSelectSample = useCallback((sample: (typeof SAMPLE_CAD_PARCELS)[number]) => {
    setErfInput(sample.erfNumber);
    setSuburbInput(sample.suburb);
    setZoningCode(sample.zoningCode);
    setLookupError(null);
    setAmbiguousSuburbs([]);
    setMassingStatus('idle');
    setMassingMessage(null);
    setActiveParcel({
      erfNumber: sample.erfNumber,
      suburb: sample.suburb,
      sg26Code: sample.sg26Code,
      address: sample.address,
      ring: sample.ring,
      isSample: true,
    });
  }, []);

  const erfSlug = useMemo(
    () => (activeParcel.erfNumber || activeParcel.sg26Code || 'parcel').replace(/[^a-zA-Z0-9_-]+/g, '-'),
    [activeParcel.erfNumber, activeParcel.sg26Code],
  );

  const handleDownload2D = useCallback(() => {
    if (!preview) return;
    triggerDxfDownload(preview.dxf, `capewise-erf-${erfSlug}-2d-preview.dxf`);
  }, [erfSlug, preview]);

  const executeExport3D = useCallback(
    async (sitePackOverride?: {
      entitlementToken: string;
      buyerEmail?: string;
      persistOnSuccess?: boolean;
    }) => {
      setMassingMessage(null);
      setMassingTokenExpired(false);
      const currentUser = firebaseAuth?.currentUser;
      const storedEntitlement = !sitePackOverride?.entitlementToken
        ? findSitePackEntitlementForParcel({
            sg26: activeParcel.sg26Code,
            erfNumber: activeParcel.erfNumber,
            suburb: activeParcel.suburb,
          })
        : null;
      const effectiveToken =
        sitePackOverride?.entitlementToken?.trim() || storedEntitlement?.entitlementToken || '';
      const effectiveBuyerEmail =
        sitePackOverride?.buyerEmail?.trim() ||
        storedEntitlement?.buyerEmail?.trim() ||
        signedInUser?.email?.trim() ||
        undefined;

      if (!currentUser && !effectiveToken) {
        setMassingStatus('auth_required');
        setMassingMessage(
          'Unlock the 4-layer 3D Massing DXF by purchasing a one-off Site Pack below, redeeming a Site Pack token, or signing in with a Pro or Team subscription.',
        );
        return;
      }

      setMassingStatus('loading');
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
        const res = await fetch(`${base}/api/cad/dxf/massing`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            ring: activeParcel.ring,
            zoningCode,
            erfNumber: activeParcel.erfNumber,
            sg26Code: activeParcel.sg26Code,
            suburb: activeParcel.suburb,
            coordinateMode,
            ...(effectiveBuyerEmail ? { buyerEmail: effectiveBuyerEmail } : {}),
          }),
        });

        if (res.status === 401) {
          const json = (await res.json().catch(() => ({}))) as {
            code?: string;
            error?: string;
            message?: string;
          };
          const expired = json.code === 'TOKEN_EXPIRED';
          if (effectiveToken && (expired || json.code === 'INVALID_ENTITLEMENT_TOKEN')) {
            removeSitePackEntitlement({
              sg26: activeParcel.sg26Code,
              erfNumber: activeParcel.erfNumber,
              suburb: activeParcel.suburb,
              entitlementToken: effectiveToken,
            });
            setSessionEntitlementVersion((v) => v + 1);
          }
          setMassingTokenExpired(expired);
          setMassingStatus('auth_required');
          setMassingMessage(
            json.error ||
              json.message ||
              'Sign in with a Pro or Team plan, or purchase a one-off Site Pack to download the 3D Massing DXF.',
          );
          return;
        }

        if (res.status === 402) {
          const json = (await res.json().catch(() => ({}))) as {
            code?: string;
            error?: string;
            message?: string;
          };
          setMassingStatus('upgrade_required');
          setMassingMessage(
            json.error ||
              json.message ||
              '4-layer 3D Massing DXF exports require a Pro or Team subscription, or a one-off R199/R450 Site Pack.',
          );
          return;
        }

        if (!res.ok) {
          const json = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
          setMassingStatus('error');
          setMassingMessage(json.error || json.message || '3D Massing DXF export failed.');
          return;
        }

        const dxfText = await res.text();
        if (sitePackOverride?.persistOnSuccess && effectiveToken) {
          saveSitePackEntitlement({
            entitlementToken: effectiveToken,
            sg26: activeParcel.sg26Code,
            erfNumber: activeParcel.erfNumber,
            suburb: activeParcel.suburb,
            buyerEmail: effectiveBuyerEmail ?? null,
          });
          setSessionEntitlementVersion((v) => v + 1);
          setRedeemOpen(false);
          setRedeemTokenInput('');
          setRedeemValidationError(null);
        }
        setMassingStatus('downloaded');
        setMassingMessage('4-layer 3D Massing DXF downloaded.');
        triggerDxfDownload(dxfText, `capewise-erf-${erfSlug}-3d-massing.dxf`);
      } catch {
        setMassingStatus('error');
        setMassingMessage('Network error while downloading 3D Massing DXF.');
      }
    },
    [activeParcel, coordinateMode, erfSlug, signedInUser?.email, zoningCode],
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

  const openCheckout = useCallback((profile: DossierProfile) => {
    setCheckoutProfile(profile);
    setCheckoutOpen(true);
  }, []);

  const handleCheckoutComplete = useCallback(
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
        buyerEmail: result.buyerEmail ?? signedInUser?.email ?? undefined,
      });
    },
    [executeExport3D, signedInUser?.email],
  );

  const handleCopyShareLink = useCallback(async () => {
    const sharePath = buildCadPreviewPath({
      erf: activeParcel.erfNumber,
      suburb: activeParcel.suburb,
      zone: zoningCode,
      mode: coordinateMode,
      sg26: activeParcel.sg26Code,
    });
    const fullUrl =
      typeof window !== 'undefined' ? `${window.location.origin}${sharePath}` : sharePath;
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopyStatus('copied');
      setTimeout(() => setCopyStatus('idle'), 2000);
    } catch {
      setCopyStatus('idle');
    }
  }, [activeParcel, coordinateMode, zoningCode]);

  const tier1 = DOSSIER_TIERS.TIER_1_FACTUAL;
  const tier2 = DOSSIER_TIERS.TIER_2_FEASIBILITY;
  const proPlan = PLAN_CATALOG.pro;
  const teamPlan = PLAN_CATALOG.team;

  return (
    <div className="public-editorial min-h-screen bg-canvas text-fg-primary py-10 px-4 sm:px-6 lg:px-8">
      <nav
        aria-label="Breadcrumb"
        className="mb-6 max-w-6xl mx-auto flex items-center gap-2 text-xs font-mono text-fg-secondary uppercase tracking-wider"
      >
        <Link
          to="/"
          className="inline-flex min-h-[44px] items-center gap-1 hover:text-fg-primary transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
        >
          <LinkIcon className="w-3 h-3" aria-hidden="true" /> Home
        </Link>
        <span aria-hidden="true">&rsaquo;</span>
        <span className="text-fg-secondary">CAD &amp; DXF Preview</span>
      </nav>

      <div className="max-w-6xl mx-auto space-y-8">
        {/* Hero Header */}
        <header className="space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-elevated border border-border-default text-primary-400 text-xs font-semibold tracking-wide uppercase">
            <Compass className="w-4 h-4" aria-hidden="true" />
            Free Public CAD Tool · AutoCAD R2000 DXF ($INSUNITS=6)
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-fg-primary">
            Cape Town CAD &amp; DXF Setback Preview
          </h1>
          <p className="text-sm sm:text-base text-fg-secondary leading-relaxed max-w-3xl">
            Search any City of Cape Town erf, preview indicative DMS 2015 setback envelopes in Local
            Metric, Hartebeesthoek94 Lo19 (EPSG:2048), or UTM 34S (EPSG:32734), and download a free
            2D DXF boundary without signing in.
          </p>
        </header>

        {/* Main 2-Column Workspace */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column: Search + Live 2D Schematic Preview */}
          <div className="lg:col-span-7 space-y-6">
            {/* Parcel Search & Parameters */}
            <section
              aria-labelledby="cad-search-heading"
              className="rounded-xl border border-border-default bg-elevated p-5 space-y-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2
                  id="cad-search-heading"
                  className="text-base font-bold text-fg-primary flex items-center gap-2"
                >
                  <MapPin className="w-4 h-4 text-primary-400" aria-hidden="true" />
                  1. Select Cape Town Parcel &amp; Projection
                </h2>
                <button
                  type="button"
                  onClick={handleCopyShareLink}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-border-control bg-muted px-3 text-xs font-semibold text-fg-primary hover:border-primary-500/50 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  {copyStatus === 'copied' ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-state-success" aria-hidden="true" />
                      Link Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                      Copy Share Link
                    </>
                  )}
                </button>
              </div>

              <CoctAddressAutocompleteInput
                id="cad-preview-address"
                variant="editorial"
                label="Search by Cape Town street address"
                placeholder="e.g. 12 Kloof Nek Road, Gardens"
                helperText="Select a matching address to load its open cadastral boundary and zoning."
                suburbHint={suburbInput || undefined}
                onSelectMatch={handleAddressSelect}
              />

              <form onSubmit={handleSearchSubmit} className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                <div className="sm:col-span-5">
                  <label
                    htmlFor="cad-erf-input"
                    className="block text-xs font-semibold text-fg-secondary mb-1.5"
                  >
                    Erf Number
                  </label>
                  <input
                    id="cad-erf-input"
                    type="text"
                    value={erfInput}
                    onChange={(e) => setErfInput(e.target.value)}
                    placeholder="e.g. 1029"
                    className="w-full min-h-[44px] rounded-lg border border-border-control bg-canvas px-3 text-sm text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  />
                </div>
                <div className="sm:col-span-4">
                  <label
                    htmlFor="cad-suburb-input"
                    className="block text-xs font-semibold text-fg-secondary mb-1.5"
                  >
                    Suburb (optional)
                  </label>
                  <input
                    id="cad-suburb-input"
                    type="text"
                    value={suburbInput}
                    onChange={(e) => setSuburbInput(e.target.value)}
                    placeholder="e.g. Sea Point"
                    className="w-full min-h-[44px] rounded-lg border border-border-control bg-canvas px-3 text-sm text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  />
                </div>
                <div className="sm:col-span-3">
                  <Button
                    type="submit"
                    disabled={isLookingUp}
                    className="w-full min-h-[44px] bg-primary-fill text-fg-on-primary hover:bg-primary-fill-hover font-semibold text-xs cursor-pointer"
                  >
                    {isLookingUp ? (
                      <Loader2 className="w-4 h-4 animate-spin mr-1.5" aria-hidden="true" />
                    ) : (
                      <Search className="w-4 h-4 mr-1.5" aria-hidden="true" />
                    )}
                    Load Erf
                  </Button>
                </div>
              </form>

              {lookupError && (
                <div
                  role="alert"
                  className="rounded-lg border border-state-warning-border bg-state-warning-bg p-3 text-xs text-state-warning space-y-2"
                >
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{lookupError}</span>
                  </div>
                  {ambiguousSuburbs.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {ambiguousSuburbs.map((sub) => (
                        <button
                          key={sub}
                          type="button"
                          onClick={() => {
                            setSuburbInput(sub);
                            void lookupParcelByErf(erfInput, sub);
                          }}
                          className="min-h-[36px] rounded-md border border-border-control bg-elevated px-2.5 text-xs font-semibold text-fg-primary hover:border-primary-500 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                        >
                          {sub}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Quick Sample Presets */}
              <div className="space-y-1.5">
                <span className="block text-[11px] font-semibold uppercase tracking-wider text-fg-secondary">
                  Or try an indicative Cape Town sample parcel
                </span>
                <div className="flex flex-wrap gap-2">
                  {SAMPLE_CAD_PARCELS.map((sample) => (
                    <button
                      key={sample.id}
                      type="button"
                      onClick={() => handleSelectSample(sample)}
                      className={cn(
                        'min-h-[36px] rounded-lg border px-3 text-xs font-medium transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]',
                        activeParcel.isSample && activeParcel.sg26Code === sample.sg26Code
                          ? 'border-primary-500 bg-primary-500/10 text-fg-primary'
                          : 'border-border-control bg-canvas text-fg-secondary hover:text-fg-primary',
                      )}
                    >
                      {sample.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Zoning & Coordinate Projection Selectors */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-border-default">
                <div>
                  <label
                    htmlFor="cad-zoning-select"
                    className="block text-xs font-semibold text-fg-secondary mb-1.5"
                  >
                    DMS 2015 Base Zoning
                  </label>
                  <select
                    id="cad-zoning-select"
                    value={zoningCode}
                    onChange={(e) => setZoningCode(e.target.value)}
                    className="w-full min-h-[44px] rounded-lg border border-border-control bg-canvas px-3 text-sm text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    {CAD_PREVIEW_ZONING_OPTIONS.map((opt) => (
                      <option key={opt.code} value={opt.code}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <span className="block text-xs font-semibold text-fg-secondary mb-1.5">
                    Coordinate System
                  </span>
                  <div
                    role="group"
                    aria-label="DXF coordinate projection"
                    className="grid grid-cols-3 gap-1.5 p-1 rounded-lg bg-canvas border border-border-default"
                  >
                    {COORDINATE_MODE_CARDS.map((item) => {
                      const active = coordinateMode === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => setCoordinateMode(item.id)}
                          aria-pressed={active}
                          className={cn(
                            'min-h-[38px] rounded-md px-1.5 text-[11px] font-semibold transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]',
                            active
                              ? 'bg-primary-fill text-fg-on-primary'
                              : 'text-fg-secondary hover:text-fg-primary',
                          )}
                        >
                          {item.label.split(' ')[0]}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </section>

            {/* Live 2D Setback Schematic Preview Card */}
            <section
              aria-labelledby="cad-schematic-heading"
              data-testid="cad-preview-schematic-card"
              className="rounded-xl border border-border-default bg-elevated p-5 space-y-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2
                    id="cad-schematic-heading"
                    className="text-base font-bold text-fg-primary flex items-center gap-2"
                  >
                    <Layers className="w-4 h-4 text-primary-400" aria-hidden="true" />
                    2. Live 2D Setback Schematic
                  </h2>
                  <p className="text-xs text-fg-secondary mt-0.5">
                    {activeParcel.address} · Zoning <strong className="text-fg-primary">{zoningCode}</strong>
                  </p>
                </div>
                <span className="text-[11px] font-mono tabular-nums px-2.5 py-1 rounded-full bg-muted text-fg-secondary border border-border-default">
                  {coordinateMode === 'georeferenced_lo19'
                    ? 'EPSG:2048 · Lo19'
                    : coordinateMode === 'utm_34s'
                      ? 'EPSG:32734 · UTM 34S'
                      : 'Local Metric · $INSUNITS=6'}
                </span>
              </div>

              <div className="rounded-xl border border-border-default bg-canvas p-4">
                {previewLoading ? (
                  <div className="h-48 flex items-center justify-center gap-2 text-sm text-fg-secondary">
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    Computing DMS 2015 setback envelope...
                  </div>
                ) : previewError ? (
                  <div role="alert" className="h-48 flex flex-col items-center justify-center gap-2 text-center p-4">
                    <AlertTriangle className="w-5 h-5 text-state-error" aria-hidden="true" />
                    <p className="text-xs text-state-error">{previewError}</p>
                  </div>
                ) : preview ? (
                  <div className="space-y-4">
                    <svg
                      viewBox={preview.previewSvgPaths.viewBox}
                      className="w-full h-48 block"
                      role="img"
                      aria-label={`2D parcel boundary and DMS 2015 setback schematic for Erf ${activeParcel.erfNumber}`}
                    >
                      <path
                        d={preview.previewSvgPaths.boundary}
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.2"
                        className="text-fg-primary"
                      />
                      {preview.previewSvgPaths.setback && (
                        <path
                          d={preview.previewSvgPaths.setback}
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.6"
                          strokeDasharray="6 3"
                          className="text-primary-400"
                        />
                      )}
                    </svg>

                    <div className="flex flex-wrap items-center gap-4 text-[11px] text-fg-secondary border-t border-border-default pt-3">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="inline-block w-4 h-0.5 bg-fg-primary" aria-hidden="true" />
                        01_ERF_BOUNDARY
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="inline-block w-4 border-t-2 border-dashed border-primary-400" aria-hidden="true" />
                        02_DMS_SETBACKS
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5 text-state-success" aria-hidden="true" />
                        04_CONSTRAINTS_DISCLAIMER
                      </span>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-border-default font-mono tabular-nums">
                      <div className="rounded-lg bg-elevated border border-border-default p-2.5">
                        <span className="block text-[10px] uppercase tracking-wider text-fg-secondary">
                          Erf Area
                        </span>
                        <span className="text-sm font-bold text-fg-primary">
                          {preview.summary.parcelAreaM2.toFixed(0)} m²
                        </span>
                      </div>
                      <div className="rounded-lg bg-elevated border border-border-default p-2.5">
                        <span className="block text-[10px] uppercase tracking-wider text-fg-secondary">
                          Buildable Footprint
                        </span>
                        <span className="text-sm font-bold text-fg-primary">
                          {preview.summary.setbackDegenerate
                            ? 'Narrow Erf'
                            : `${preview.summary.buildableAreaM2.toFixed(0)} m²`}
                        </span>
                      </div>
                      <div className="rounded-lg bg-elevated border border-border-default p-2.5">
                        <span className="block text-[10px] uppercase tracking-wider text-fg-secondary">
                          Max Height
                        </span>
                        <span className="text-sm font-bold text-fg-primary">
                          {preview.summary.maxHeightM.toFixed(1)} m
                        </span>
                      </div>
                      <div className="rounded-lg bg-elevated border border-border-default p-2.5">
                        <span className="block text-[10px] uppercase tracking-wider text-fg-secondary">
                          Street / Common
                        </span>
                        <span className="text-sm font-bold text-fg-primary">
                          {preview.summary.streetSetbackM.toFixed(1)}m / {preview.summary.commonBoundarySetbackM.toFixed(1)}m
                        </span>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="h-48 flex items-center justify-center text-xs text-fg-secondary">
                    Select a Cape Town parcel to generate the live 2D setback schematic.
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-fg-secondary">
                  Free download includes 3 AutoCAD R2000 2D layers in metres — no account required.
                </p>
                <Button
                  type="button"
                  variant="outline"
                  disabled={!preview || previewLoading}
                  onClick={handleDownload2D}
                  className="min-h-[44px] px-4 text-xs font-semibold cursor-pointer"
                >
                  <Download className="w-4 h-4 mr-1.5" aria-hidden="true" />
                  Download Free 2D DXF Preview
                </Button>
              </div>
            </section>
          </div>

          {/* Right Column: Prominent 3D Massing DXF Upsell & Dual-Path Unlock Panel */}
          <aside
            aria-labelledby="cad-3d-upsell-heading"
            data-testid="cad-preview-3d-upsell"
            className="lg:col-span-5 rounded-xl border border-primary-500/40 bg-elevated p-5 space-y-5"
          >
            <div className="space-y-2">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-primary-500/10 border border-primary-500/30 text-primary-400 text-[11px] font-semibold uppercase tracking-wider">
                <Box className="w-3.5 h-3.5" aria-hidden="true" />
                Full 4-Layer Architect Export
              </div>
              <h2 id="cad-3d-upsell-heading" className="text-xl font-bold text-fg-primary">
                3D Massing Envelope DXF
              </h2>
              <p className="text-xs text-fg-secondary leading-relaxed">
                Import a georeferenced 3D statutory building envelope directly into AutoCAD, Revit,
                ArchiCAD, SketchUp, or Rhino with extruded 3DFACE walls and roof slab at DMS 2015
                maximum height.
              </p>
            </div>

            <ul className="space-y-2 text-xs text-fg-secondary">
              <li className="flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-primary-400 shrink-0 mt-0.5" aria-hidden="true" />
                <span>
                  <strong className="text-fg-primary">01_ERF_BOUNDARY</strong> — Closed LWPOLYLINE
                  cadastral boundary in metres ($INSUNITS=6).
                </span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-primary-400 shrink-0 mt-0.5" aria-hidden="true" />
                <span>
                  <strong className="text-fg-primary">02_DMS_SETBACKS</strong> — Inward DMS 2015
                  buildable setback footprint.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-primary-400 shrink-0 mt-0.5" aria-hidden="true" />
                <span>
                  <strong className="text-fg-primary">03_MASSING_ENVELOPE</strong> — 3DFACE
                  extruded building envelope to statutory height ceiling.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-primary-400 shrink-0 mt-0.5" aria-hidden="true" />
                <span>
                  <strong className="text-fg-primary">04_CONSTRAINTS_DISCLAIMER</strong> — Embedded
                  canonical non-PLS statutory advisory text layer.
                </span>
              </li>
            </ul>

            {activeSessionEntitlement && (
              <div
                data-testid="cad-preview-active-entitlement-badge"
                className="rounded-lg border border-state-success-border bg-state-success-bg px-3 py-2 text-xs text-state-success flex items-center gap-2"
              >
                <Unlock className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>
                  Site Pack 24h unlock active for this parcel — switch coordinate projections and
                  download anytime.
                </span>
              </div>
            )}

            <Button
              type="button"
              disabled={massingStatus === 'loading'}
              onClick={() => void executeExport3D()}
              className="w-full min-h-[44px] bg-primary-fill text-fg-on-primary hover:bg-primary-fill-hover font-semibold text-sm cursor-pointer"
            >
              {massingStatus === 'loading' ? (
                <Loader2 className="w-4 h-4 animate-spin mr-2" aria-hidden="true" />
              ) : activeSessionEntitlement ? (
                <Unlock className="w-4 h-4 mr-2" aria-hidden="true" />
              ) : (
                <Lock className="w-4 h-4 mr-2" aria-hidden="true" />
              )}
              Download 3D Massing DXF
            </Button>

            {massingMessage && (
              <div
                role={massingStatus === 'error' ? 'alert' : 'status'}
                className={cn(
                  'rounded-lg border p-3 text-xs leading-relaxed space-y-2',
                  massingStatus === 'downloaded'
                    ? 'border-state-success-border bg-state-success-bg text-state-success'
                    : massingStatus === 'error'
                      ? 'border-state-error-border bg-state-error-bg text-state-error'
                      : 'border-state-warning-border bg-state-warning-bg text-state-warning',
                )}
              >
                <p>{massingMessage}</p>
                {massingTokenExpired && (
                  <Link
                    to="/support/report-recovery?reason=TOKEN_EXPIRED"
                    className="inline-flex min-h-[36px] items-center font-semibold underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    Recover an expired Site Pack link
                  </Link>
                )}
              </div>
            )}

            {/* Secondary: Cross-device / receipt-email token redemption */}
            <div className="rounded-xl border border-border-default bg-canvas p-3.5 space-y-3">
              <button
                type="button"
                onClick={() => {
                  setRedeemOpen((prev) => !prev);
                  setRedeemValidationError(null);
                }}
                aria-expanded={redeemOpen}
                data-testid="cad-preview-redeem-toggle"
                className="w-full min-h-[36px] flex items-center justify-between gap-2 text-xs font-semibold text-fg-primary hover:text-primary-400 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <span className="inline-flex items-center gap-1.5">
                  <KeyRound className="w-3.5 h-3.5 text-primary-400" aria-hidden="true" />
                  Redeem Site Pack token
                </span>
                <span className="text-[11px] font-normal text-fg-secondary">
                  {redeemOpen ? 'Hide' : 'Already purchased?'}
                </span>
              </button>

              {redeemOpen && (
                <form
                  onSubmit={handleRedeemSubmit}
                  data-testid="cad-preview-redeem-form"
                  className="space-y-2.5 pt-1 border-t border-border-default"
                >
                  <p className="text-[11px] text-fg-secondary leading-relaxed">
                    Purchased a Site Pack on another browser or from your receipt email? Enter your
                    24-hour entitlement token and checkout email to unlock this parcel.
                  </p>
                  <div className="space-y-1">
                    <label
                      htmlFor="cad-preview-redeem-token"
                      className="block text-[11px] font-medium text-fg-primary"
                    >
                      Entitlement token
                    </label>
                    <input
                      id="cad-preview-redeem-token"
                      type="text"
                      autoComplete="off"
                      value={redeemTokenInput}
                      onChange={(e) => setRedeemTokenInput(e.target.value)}
                      placeholder="Paste your 24-hour entitlement token"
                      className="w-full min-h-[40px] rounded-lg border border-border-control bg-elevated px-3 py-2 text-xs text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                    />
                  </div>
                  <div className="space-y-1">
                    <label
                      htmlFor="cad-preview-redeem-email"
                      className="block text-[11px] font-medium text-fg-primary"
                    >
                      Buyer email
                    </label>
                    <input
                      id="cad-preview-redeem-email"
                      type="email"
                      autoComplete="email"
                      value={redeemEmailInput}
                      onChange={(e) => setRedeemEmailInput(e.target.value)}
                      placeholder="you@studio.co.za"
                      className="w-full min-h-[40px] rounded-lg border border-border-control bg-elevated px-3 py-2 text-xs text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                    />
                  </div>
                  {redeemValidationError && (
                    <p role="alert" className="text-[11px] text-state-error">
                      {redeemValidationError}
                    </p>
                  )}
                  <Button
                    type="submit"
                    variant="outline"
                    disabled={massingStatus === 'loading'}
                    className="w-full min-h-[40px] text-xs font-semibold cursor-pointer"
                  >
                    {massingStatus === 'loading' ? 'Verifying…' : 'Redeem & Download 3D DXF'}
                  </Button>
                </form>
              )}
            </div>

            {/* Path B: One-Off Site Pack Checkout */}
            <div className="rounded-xl border border-border-default bg-canvas p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-fg-primary">
                  One-Off Site Pack (No Subscription)
                </h3>
                <span className="text-[11px] font-mono text-primary-400">24h Parcel Unlock</span>
              </div>
              <p className="text-xs text-fg-secondary leading-relaxed">
                Need a single project right now? Buy a sealed CapeWise Site Pack for this erf to
                unlock both the PDF dossier and the 4-layer 3D Massing DXF immediately.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => openCheckout('TIER_1_FACTUAL')}
                  className="min-h-[44px] text-xs font-semibold cursor-pointer"
                >
                  <ShoppingBag className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
                  Site Pack · R{tier1.priceZar}
                </Button>
                <Button
                  type="button"
                  variant="default"
                  onClick={() => openCheckout('TIER_2_FEASIBILITY')}
                  className="min-h-[44px] text-xs font-semibold cursor-pointer bg-primary-fill text-fg-on-primary hover:bg-primary-fill-hover"
                >
                  <Sparkles className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
                  Feasibility Pack · R{tier2.priceZar}
                </Button>
              </div>
            </div>

            {/* Path A: Pro / Team Subscription */}
            <div className="rounded-xl border border-border-default bg-canvas p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-fg-primary">
                  Architecture &amp; Planning Firms
                </h3>
                <span className="text-[11px] font-mono text-fg-secondary">
                  From R{proPlan.monthlyPriceZar}/mo
                </span>
              </div>
              <p className="text-xs text-fg-secondary leading-relaxed">
                <strong className="text-fg-primary">Pro (R{proPlan.monthlyPriceZar}/mo)</strong>{' '}
                includes {proPlan.exportQuota} monthly exports and{' '}
                <strong className="text-fg-primary">Team (R{teamPlan.monthlyPriceZar}/mo)</strong>{' '}
                includes {teamPlan.exportQuota} monthly exports across 4-layer 3D Massing DXF and
                sealed dossiers.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button asChild variant="outline" className="min-h-[44px] text-xs font-semibold flex-1">
                  <Link to="/pricing">
                    <Sparkles className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
                    Compare Pro &amp; Team
                  </Link>
                </Button>
                {!signedInUser && (
                  <Button asChild variant="ghost" className="min-h-[44px] text-xs font-semibold">
                    <Link to="/sign-in">
                      <LogIn className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
                      Sign In
                    </Link>
                  </Button>
                )}
              </div>
            </div>
          </aside>
        </div>

        {/* Canonical Statutory Disclaimer & Related Tools Footer */}
        <footer className="rounded-xl border border-border-default bg-elevated p-5 space-y-3 text-xs text-fg-secondary">
          <p className="leading-relaxed">
            <strong className="text-fg-primary">Statutory Advisory Notice:</strong>{' '}
            {CAD_DXF_STATUTORY_DISCLAIMER}
          </p>
          <div className="flex flex-wrap items-center gap-4 pt-2 border-t border-border-default">
            <Link
              to="/second-dwelling"
              className="inline-flex min-h-[44px] items-center text-primary-400 hover:text-primary-300 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Second-Dwelling Screener
            </Link>
            <Link
              to="/str-screener"
              className="inline-flex min-h-[44px] items-center text-primary-400 hover:text-primary-300 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              STR Screener
            </Link>
            <Link
              to="/rates"
              className="inline-flex min-h-[44px] items-center text-primary-400 hover:text-primary-300 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Rates Calculator
            </Link>
            <Link
              to="/terms"
              className="inline-flex min-h-[44px] items-center text-primary-400 hover:text-primary-300 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Terms of Use
            </Link>
            <Link
              to="/privacy"
              className="inline-flex min-h-[44px] items-center text-primary-400 hover:text-primary-300 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Privacy Policy
            </Link>
            <Link
              to="/paia"
              className="inline-flex min-h-[44px] items-center text-primary-400 hover:text-primary-300 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              PAIA Manual
            </Link>
          </div>
        </footer>
      </div>

      {checkoutOpen && (
        <Suspense fallback={null}>
          <CommercialSnapshotCheckoutModal
            isOpen={checkoutOpen}
            onClose={() => setCheckoutOpen(false)}
            erfNumber={activeParcel.erfNumber}
            suburb={activeParcel.suburb}
            sg26={activeParcel.sg26Code}
            zoningCode={zoningCode}
            coordinateMode={coordinateMode}
            originPath="/cad-preview"
            user={signedInUser ? { email: signedInUser.email } : null}
            initialProfile={checkoutProfile}
            onComplete={handleCheckoutComplete}
          />
        </Suspense>
      )}
    </div>
  );
};
