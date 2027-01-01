/**
 * ============================================================
 * FILE: src/components/map/SpatialSuitabilityStudioDrawer.tsx
 * PURPOSE:
 *   Interactive floating studio drawer for CapeWise WebGIS providing
 *   real-time Multi-Criteria Decision Analysis (MCDA) parcel suitability
 *   scoring and server-side Cryptographic Due Diligence Dossier generation.
 *   Enables urban analysts to configure 8 spatial criteria weights, inspect
 *   development yields, and synthesize tamper-proof SHA-256 attested PDFs.
 *
 * RESPONSIBILITIES:
 *   - Render an interactive, animated drawer floating above the MapLibre viewport
 *   - Provide real-time sliders for 8 MCDA suitability criteria weights
 *   - Calculate composite feasibility index (0-100), tier rating, and housing yields
 *   - Request cryptographic SHA-256 due diligence dossier generation from Express backend
 *   - Render immutable cryptographic seal with click-to-copy hash functionality
 *   - Trigger certified PDF download and provide public hash verification search
 *   - Maintain EPSG:4326 coordinate invariants and reject Null-Island [0,0]
 *
 * ARCHITECTURE ROLE:
 *   High-level spatial analysis studio component mounted in MapPage.tsx and
 *   triggered from ContextualSpatialActionBar and RightDetailDrawer.
 *
 * KEY ELEMENTS:
 *   - SpatialSuitabilityStudioDrawer component
 *   - MCDA weight sliders (Zoning, Transit, Extent, Public Land, Social, Slope, Climate, Transformation)
 *   - Composite score gauge with tier badges (High Priority, Moderate, Constrained, Unsuitable)
 *   - Projected yield calculator (dwellings / units / floor area)
 *   - Cryptographic SHA-256 Attestation Card and Verification Tool
 *
 * DEPENDENCIES:
 *   - React, motion/react (AnimatePresence, motion)
 *   - lucide-react icons (Sliders, ShieldCheck, FileCheck2, Download, Copy, Check, Info, X, RefreshCw)
 *   - @/components/ui/Button, @/components/ui/Card, @/components/ui/Badge
 *   - @/components/ui/useToast (useToast)
 *   - @/services/suitabilityDossierService (SuitabilityDossierService)
 *   - @/types/planning (HousingSuitabilityWeights, HousingSuitabilityScore)
 *   - @/types/dossier (DossierGenerationResponse, CryptographicVerificationCertificate)
 *
 * DATA FLOW:
 *   Input:
 *     selectedParcel ({ erfNumber, suburb, zoningCode, extentM2, valuationZar }), coordinates [lng, lat], tenantId
 *   Output:
 *     Live score updates, server-rendered PDF blobs, cryptographic verification status
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Debounced parcel override inputs and MCDA weights by 300ms via
 *     useDebouncedValue while keeping controls bound to immediate state; added
 *     AbortController + monotonic request-sequence guards to cancel stale evaluations
 *     on new input, parcel switch, drawer close, and unmount; wired useOptionalAuth,
 *     useAuthRedirect, and ProgressiveAuthGateCard for guest/401 dossier gates plus
 *     an inline billing entitlement recovery panel for HTTP 402 responses.
 *   - 2026-12-31: Enforced real parcel selection with empty state when no parcel is
 *     selected; removed hardcoded Erf 1042, GB1, 1250 m2, R4.2M, and capewise-demo-tenant
 *     fallbacks; added inline editable override inputs with per-field provenance
 *     (cadastral | user_override) and assumption warnings in attestation/verify cards.
 *   - 2026-12-30: Adopted responsive inset-x-3 mobile positioning (sm:left-auto sm:right-6 sm:w-full max-w-xl)
 *     and 44x44px touch targets on recalculate/close header buttons to eliminate narrow-viewport left clipping.
 *   - 2026-12-28: Wired shared useFocusRestoration hook ('suitability-studio')
 *     for synchronous keyboard focus restoration on close and Escape dismissal.
 *   - Initialized 2026-09-04 for CapeWise Suitability Studio & Cryptographic Dossier wave.
 *   - Replaced invalid dark:bg-surface-850 shades with canonical dark:bg-surface-800 tokens.
 *   - Strictly adheres to index.css design tokens (surface-*, primary-*, state-*).
 *   - Incorporates zero raw alert() calls; all notifications dispatched via useToast.
 *   - 2026-10-28: Enhanced accessibility with ARIA tablist/tab/tabpanel keyboard navigation (ArrowLeft/ArrowRight) and focus-visible rings.
 *   - 2026-10-29: Listens for capewise:hud:exclusive-expand (gis-agent/market-chat) and closes itself,
 *     so it never stacks over the bottom-right MapRightRail.
 *   - 2026-11-29 (unslop pass 8): M15 replaced the decorative Sparkles glyph on the
 *     dossier button with FileCheck2 (the in-flight spin is retained as the loading
 *     spinner); M12-class decorative animate-pulse removed from the dossier-ready dot
 *     (a static state, not live data); L17 narrowed the tab-button transition-all to
 *     transition-colors; off-system emerald/amber/rose palette classes migrated onto
 *     the state-success / state-warning / state-error tokens so dark mode flips.
 *
 *   - 2026-12-28: Migrated to shared NonModalDrawer (@radix-ui/react-dialog, modal={false},
 *     portal={false}, showOverlay={false}) with NonModalDrawerTitle for WCAG 2.2
 *     SC 2.4.3 focus restoration and SC 2.1.1 Escape dismissal.
 *
 * AI AGENT NOTES:
 *   - Coordinates must remain [longitude, latitude] in EPSG:4326 standard
 *   - Sliders recalculate instantaneously via SuitabilityDossierService
 * ============================================================
 */

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { Link, useInRouterContext } from 'react-router';
import { motion, AnimatePresence } from 'motion/react';
import { useFocusRestoration } from '@/hooks/useFocusRestoration';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import {
  saveCurrentWindowReturnContext,
  useAuthRedirect,
} from '@/hooks/useAuthRedirect';
import { buildAuthEntryPath } from '@/utils/returnPath';
import { useOptionalAuth } from '@/contexts/AuthContext';
import { ProgressiveAuthGateCard } from '@/components/auth/ProgressiveAuthGateCard';
import { NonModalDrawer, NonModalDrawerTitle } from '@/components/ui/Sheet';
import { 
  Sliders, 
  ShieldCheck, 
  FileCheck2, 
  Download, 
  Copy, 
  Check,
  X, 
  RefreshCw,
  Building2,
  TreePine,
  Bus,
  MapPin,
  FileText,
  Search,
  AlertTriangle,
  CreditCard,
  ArrowUpRight
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useToast } from '@/components/ui/useToast';
import {
  DossierGenerationError,
  SuitabilityDossierService,
  isAbortError,
} from '@/services/suitabilityDossierService';
import { SpatialComputationService } from '@/services/SpatialComputationService';
import { DEFAULT_HOUSING_WEIGHTS } from '@/services/planning/HousingSuitabilityService';
import {
  EXTENT_M2_MAX,
  EXTENT_M2_MIN,
  VALUATION_ZAR_MAX,
  VALUATION_ZAR_MIN,
  extractValidatedCoordinates,
} from '@/services/planning/parcelInputValidation';
import type { HousingSuitabilityWeights, HousingSuitabilityScore } from '@/types/planning';
import type {
  DossierFieldProvenanceMap,
  DossierGenerationResponse,
  DossierOverridableField,
  CryptographicVerificationCertificate,
} from '@/types/dossier';
import { useHudExclusiveExpandSubscription } from '@/store/overlayRegistryStore';

interface SpatialSuitabilityStudioDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  selectedParcel: {
    erfNumber: string;
    suburb: string;
    zoningCode?: string;
    extentM2?: number;
    valuationZar?: number;
    address?: string;
  } | null;
  coordinates: [number, number] | null; // [lng, lat] EPSG:4326
  tenantId?: string;
}

const OVERRIDE_FIELD_LABELS: Record<DossierOverridableField, string> = {
  zoningCode: 'Zoning Code',
  extentM2: 'Parcel Extent (m²)',
  valuationZar: 'Municipal Valuation (ZAR)',
};

const EVALUATION_DEBOUNCE_MS = 300;
const DEFAULT_BILLING_UPGRADE_URL = '/app/settings?tab=billing';

type DossierRecoveryState =
  | {
      kind: 'auth_required';
      message?: string;
    }
  | {
      kind: 'entitlement_required';
      code: string;
      title: string;
      message: string;
      upgradeUrl: string;
      exportsUsed?: number;
      exportQuota?: number;
    };

function normalizeUpgradeUrl(rawUrl?: string): string {
  if (typeof rawUrl === 'string') {
    const trimmed = rawUrl.trim();
    if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
      return trimmed;
    }
  }
  return DEFAULT_BILLING_UPGRADE_URL;
}

function buildEntitlementRecoveryState(err: DossierGenerationError): DossierRecoveryState {
  const code = err.code || 'SUBSCRIPTION_REQUIRED';
  const upgradeUrl = normalizeUpgradeUrl(err.upgradeUrl);

  let title = 'Workspace Plan Required';
  let fallbackMessage =
    'Certified SHA-256 due diligence dossiers require an active workspace subscription. Review your plan in Billing & Plans to continue.';

  if (code === 'QUOTA_EXHAUSTED') {
    title = 'Monthly Dossier Quota Reached';
    fallbackMessage =
      'Your workspace has reached its monthly certified dossier export limit. Upgrade your plan in Billing & Plans to continue exporting.';
  } else if (code === 'SUBSCRIPTION_INACTIVE') {
    title = 'Workspace Subscription Inactive';
    fallbackMessage =
      'Your workspace subscription is currently inactive. Reactivate your plan in Billing & Plans to export certified dossiers.';
  }

  return {
    kind: 'entitlement_required',
    code,
    title,
    message: err.message && !err.message.trim().startsWith('{') ? err.message : fallbackMessage,
    upgradeUrl,
    ...(typeof err.exportsUsed === 'number' ? { exportsUsed: err.exportsUsed } : {}),
    ...(typeof err.exportQuota === 'number' ? { exportQuota: err.exportQuota } : {}),
  };
}

interface StudioAuthGateProps {
  parcelLabel: string | null;
  customMessage?: string;
  scoreSummary: { score: number; tier: string } | null;
}

const RouterStudioAuthGate: React.FC<StudioAuthGateProps> = ({
  parcelLabel,
  customMessage,
  scoreSummary,
}) => {
  const { redirectToSignIn, redirectToSignUp } = useAuthRedirect();
  const description =
    customMessage ||
    (parcelLabel
      ? `Sign in or create a free account to generate a certified SHA-256 due diligence dossier for ${parcelLabel}. You will return directly to this parcel on the map.`
      : 'Sign in or create a free account to generate a certified SHA-256 due diligence dossier. Your current map context will be preserved.');

  return (
    <ProgressiveAuthGateCard
      title="Certified Dossier Sign-In Required"
      description={description}
      teaserMetrics={
        scoreSummary
          ? [
              {
                label: 'Suitability Index',
                value: `${scoreSummary.score}/100`,
                tone:
                  scoreSummary.score >= 75
                    ? 'success'
                    : scoreSummary.score >= 55
                      ? 'warning'
                      : 'neutral',
              },
              {
                label: 'Rating Tier',
                value: scoreSummary.tier,
                tone: 'info',
              },
            ]
          : undefined
      }
      onSignIn={() => redirectToSignIn()}
      onSignUp={() => redirectToSignUp()}
      testId="suitability-dossier-auth-gate"
    />
  );
};

const StandaloneStudioAuthGate: React.FC<StudioAuthGateProps> = ({
  parcelLabel,
  customMessage,
  scoreSummary,
}) => {
  const description =
    customMessage ||
    (parcelLabel
      ? `Sign in or create a free account to generate a certified SHA-256 due diligence dossier for ${parcelLabel}. You will return directly to this parcel on the map.`
      : 'Sign in or create a free account to generate a certified SHA-256 due diligence dossier. Your current map context will be preserved.');

  const navigateWithReturn = (target: '/sign-in' | '/sign-up') => {
    saveCurrentWindowReturnContext();
    const loc =
      typeof window !== 'undefined' && window.location
        ? {
            pathname: window.location.pathname,
            search: window.location.search,
            hash: window.location.hash,
          }
        : null;
    const url = buildAuthEntryPath(target, loc);
    if (typeof window !== 'undefined' && window.location) {
      window.location.assign(url);
    }
  };

  return (
    <ProgressiveAuthGateCard
      title="Certified Dossier Sign-In Required"
      description={description}
      teaserMetrics={
        scoreSummary
          ? [
              {
                label: 'Suitability Index',
                value: `${scoreSummary.score}/100`,
                tone:
                  scoreSummary.score >= 75
                    ? 'success'
                    : scoreSummary.score >= 55
                      ? 'warning'
                      : 'neutral',
              },
              {
                label: 'Rating Tier',
                value: scoreSummary.tier,
                tone: 'info',
              },
            ]
          : undefined
      }
      onSignIn={() => navigateWithReturn('/sign-in')}
      onSignUp={() => navigateWithReturn('/sign-up')}
      testId="suitability-dossier-auth-gate"
    />
  );
};

export const SpatialSuitabilityStudioDrawer: React.FC<SpatialSuitabilityStudioDrawerProps> = ({
  isOpen,
  onClose,
  selectedParcel,
  coordinates,
  tenantId,
}) => {
  const { toast } = useToast();
  const inRouter = useInRouterContext();
  const authContext = useOptionalAuth();
  const isGuest = !authContext?.user;

  const [activeTab, setActiveTab] = useState<'mcda' | 'dossier' | 'verify'>('mcda');
  const [weights, setWeights] = useState<HousingSuitabilityWeights>(DEFAULT_HOUSING_WEIGHTS);
  const [isEvaluating, setIsEvaluating] = useState<boolean>(false);
  const [isGeneratingDossier, setIsGeneratingDossier] = useState<boolean>(false);
  const [scoreData, setScoreData] = useState<HousingSuitabilityScore | null>(null);
  const [dossierResponse, setDossierResponse] = useState<DossierGenerationResponse | null>(null);
  const [dossierRecovery, setDossierRecovery] = useState<DossierRecoveryState | null>(null);
  const [copiedHash, setCopiedHash] = useState<boolean>(false);

  const evalAbortControllerRef = useRef<AbortController | null>(null);
  const evalRequestSeqRef = useRef<number>(0);

  // Explicit user override inputs for missing cadastral attributes only
  const [zoningOverride, setZoningOverride] = useState<string>('');
  const [extentOverride, setExtentOverride] = useState<string>('');
  const [valuationOverride, setValuationOverride] = useState<string>('');

  // Hash verification state
  const [verifyInput, setVerifyInput] = useState<string>('');
  const [isVerifying, setIsVerifying] = useState<boolean>(false);
  const [verifyResult, setVerifyResult] = useState<CryptographicVerificationCertificate | null>(null);

  // Validate real cadastral anchor (erfNumber, suburb, non-zero WGS84 coordinates)
  const validatedCoords = useMemo<[number, number] | null>(() => {
    const res = extractValidatedCoordinates(coordinates);
    return res.ok ? res.coordinates : null;
  }, [coordinates]);

  const anchorErfNumber = useMemo(
    () => (selectedParcel?.erfNumber || '').replace(/^erf\s*/i, '').trim(),
    [selectedParcel]
  );
  const anchorSuburb = useMemo(
    () => (selectedParcel?.suburb || '').trim(),
    [selectedParcel]
  );

  const hasValidParcelAnchor = Boolean(
    selectedParcel && anchorErfNumber.length > 0 && anchorSuburb.length > 0 && validatedCoords
  );

  const abortPendingEvaluation = useCallback((resetLoading: boolean) => {
    evalRequestSeqRef.current += 1;
    if (evalAbortControllerRef.current) {
      evalAbortControllerRef.current.abort();
      evalAbortControllerRef.current = null;
    }
    if (resetLoading) {
      setIsEvaluating(false);
    }
  }, []);

  // Abort any in-flight evaluation on unmount without triggering state updates
  useEffect(() => {
    return () => {
      evalRequestSeqRef.current += 1;
      if (evalAbortControllerRef.current) {
        evalAbortControllerRef.current.abort();
        evalAbortControllerRef.current = null;
      }
    };
  }, []);

  // Clear auth recovery gate when transitioning from guest to signed-in
  const prevIsGuestRef = useRef<boolean>(isGuest);
  useEffect(() => {
    if (prevIsGuestRef.current && !isGuest && dossierRecovery?.kind === 'auth_required') {
      setDossierRecovery(null);
    }
    prevIsGuestRef.current = isGuest;
  }, [isGuest, dossierRecovery]);

  // Reset overrides, prior results, and abort in-flight evaluations when the selected parcel changes
  const parcelSelectionKey = hasValidParcelAnchor
    ? `${anchorErfNumber}|${anchorSuburb}|${validatedCoords![0]}|${validatedCoords![1]}`
    : 'none';
  useEffect(() => {
    abortPendingEvaluation(true);
    setZoningOverride('');
    setExtentOverride('');
    setValuationOverride('');
    setScoreData(null);
    setDossierResponse(null);
    setDossierRecovery(null);
  }, [parcelSelectionKey, abortPendingEvaluation]);

  // Cadastral field presence checks (no synthetic defaults)
  const cadastralZoning = useMemo(() => {
    const raw = (selectedParcel?.zoningCode || '').trim().toUpperCase();
    return raw.length > 0 ? raw : null;
  }, [selectedParcel]);

  const cadastralExtentM2 = useMemo(() => {
    const raw = selectedParcel?.extentM2;
    if (typeof raw === 'number' && Number.isFinite(raw) && raw >= EXTENT_M2_MIN && raw <= EXTENT_M2_MAX) {
      return Math.floor(raw);
    }
    return null;
  }, [selectedParcel]);

  const cadastralValuationZar = useMemo(() => {
    const raw = selectedParcel?.valuationZar;
    if (typeof raw === 'number' && Number.isFinite(raw) && raw >= VALUATION_ZAR_MIN && raw <= VALUATION_ZAR_MAX) {
      return Math.floor(raw);
    }
    return null;
  }, [selectedParcel]);

  const missingCadastralFields = useMemo<DossierOverridableField[]>(() => {
    if (!hasValidParcelAnchor) return [];
    const missing: DossierOverridableField[] = [];
    if (!cadastralZoning) missing.push('zoningCode');
    if (cadastralExtentM2 === null) missing.push('extentM2');
    if (cadastralValuationZar === null) missing.push('valuationZar');
    return missing;
  }, [hasValidParcelAnchor, cadastralZoning, cadastralExtentM2, cadastralValuationZar]);

  // Effective values combining verified cadastral data with explicit user overrides
  const effectiveZoningCode = useMemo(() => {
    if (cadastralZoning) return cadastralZoning;
    const trimmed = zoningOverride.trim().toUpperCase();
    return trimmed.length > 0 ? trimmed : null;
  }, [cadastralZoning, zoningOverride]);

  const effectiveExtentM2 = useMemo(() => {
    if (cadastralExtentM2 !== null) return cadastralExtentM2;
    if (!extentOverride.trim()) return null;
    const parsed = Number(extentOverride);
    if (!Number.isFinite(parsed)) return null;
    const rounded = Math.floor(parsed);
    return rounded >= EXTENT_M2_MIN && rounded <= EXTENT_M2_MAX ? rounded : null;
  }, [cadastralExtentM2, extentOverride]);

  const effectiveValuationZar = useMemo(() => {
    if (cadastralValuationZar !== null) return cadastralValuationZar;
    if (!valuationOverride.trim()) return null;
    const parsed = Number(valuationOverride);
    if (!Number.isFinite(parsed)) return null;
    const rounded = Math.floor(parsed);
    return rounded >= VALUATION_ZAR_MIN && rounded <= VALUATION_ZAR_MAX ? rounded : null;
  }, [cadastralValuationZar, valuationOverride]);

  const provenance = useMemo<DossierFieldProvenanceMap>(() => ({
    erfNumber: 'cadastral',
    suburb: 'cadastral',
    coordinates: 'cadastral',
    zoningCode: cadastralZoning ? 'cadastral' : 'user_override',
    extentM2: cadastralExtentM2 !== null ? 'cadastral' : 'user_override',
    valuationZar: cadastralValuationZar !== null ? 'cadastral' : 'user_override',
  }), [cadastralZoning, cadastralExtentM2, cadastralValuationZar]);

  const overriddenFields = useMemo<DossierOverridableField[]>(() => {
    const list: DossierOverridableField[] = [];
    if (!cadastralZoning && effectiveZoningCode) list.push('zoningCode');
    if (cadastralExtentM2 === null && effectiveExtentM2 !== null) list.push('extentM2');
    if (cadastralValuationZar === null && effectiveValuationZar !== null) list.push('valuationZar');
    return list;
  }, [
    cadastralZoning,
    cadastralExtentM2,
    cadastralValuationZar,
    effectiveZoningCode,
    effectiveExtentM2,
    effectiveValuationZar,
  ]);

  const hasUserOverrides = overriddenFields.length > 0;

  const canEvaluate = Boolean(
    hasValidParcelAnchor &&
    effectiveZoningCode &&
    effectiveExtentM2 !== null &&
    effectiveValuationZar !== null
  );

  // Debounce user-entered overrides and MCDA weights by 300ms while keeping controls bound to immediate local state
  const debouncedOverrideInput = useDebouncedValue(
    {
      parcelSelectionKey,
      zoningOverride,
      extentOverride,
      valuationOverride,
    },
    EVALUATION_DEBOUNCE_MS
  );
  const debouncedWeights = useDebouncedValue(weights, EVALUATION_DEBOUNCE_MS);

  const debouncedEffectiveZoningCode = useMemo(() => {
    if (cadastralZoning) return cadastralZoning;
    if (debouncedOverrideInput.parcelSelectionKey !== parcelSelectionKey) return null;
    const trimmed = debouncedOverrideInput.zoningOverride.trim().toUpperCase();
    return trimmed.length > 0 ? trimmed : null;
  }, [cadastralZoning, debouncedOverrideInput, parcelSelectionKey]);

  const debouncedEffectiveExtentM2 = useMemo(() => {
    if (cadastralExtentM2 !== null) return cadastralExtentM2;
    if (debouncedOverrideInput.parcelSelectionKey !== parcelSelectionKey) return null;
    if (!debouncedOverrideInput.extentOverride.trim()) return null;
    const parsed = Number(debouncedOverrideInput.extentOverride);
    if (!Number.isFinite(parsed)) return null;
    const rounded = Math.floor(parsed);
    return rounded >= EXTENT_M2_MIN && rounded <= EXTENT_M2_MAX ? rounded : null;
  }, [cadastralExtentM2, debouncedOverrideInput, parcelSelectionKey]);

  const debouncedEffectiveValuationZar = useMemo(() => {
    if (cadastralValuationZar !== null) return cadastralValuationZar;
    if (debouncedOverrideInput.parcelSelectionKey !== parcelSelectionKey) return null;
    if (!debouncedOverrideInput.valuationOverride.trim()) return null;
    const parsed = Number(debouncedOverrideInput.valuationOverride);
    if (!Number.isFinite(parsed)) return null;
    const rounded = Math.floor(parsed);
    return rounded >= VALUATION_ZAR_MIN && rounded <= VALUATION_ZAR_MAX ? rounded : null;
  }, [cadastralValuationZar, debouncedOverrideInput, parcelSelectionKey]);

  const debouncedCanEvaluate = Boolean(
    hasValidParcelAnchor &&
    debouncedEffectiveZoningCode &&
    debouncedEffectiveExtentM2 !== null &&
    debouncedEffectiveValuationZar !== null
  );

  // Execute a single suitability evaluation with AbortController + monotonic request-sequence guard
  const executeEvaluation = useCallback(
    async (params: {
      zoningCode: string | null;
      extentM2: number | null;
      valuationZar: number | null;
      evalWeights: HousingSuitabilityWeights;
    }) => {
      if (
        !hasValidParcelAnchor ||
        !validatedCoords ||
        !params.zoningCode ||
        params.extentM2 === null ||
        params.valuationZar === null
      ) {
        abortPendingEvaluation(true);
        setScoreData(null);
        return;
      }

      if (evalAbortControllerRef.current) {
        evalAbortControllerRef.current.abort();
      }
      const controller = new AbortController();
      evalAbortControllerRef.current = controller;
      const requestSeq = ++evalRequestSeqRef.current;

      setIsEvaluating(true);
      try {
        const res = await SuitabilityDossierService.evaluateSuitability(
          {
            parcelId: `erf-${anchorErfNumber}`,
            erfNumber: anchorErfNumber,
            suburb: anchorSuburb,
            zoningCode: params.zoningCode,
            extentM2: params.extentM2,
            valuationZar: params.valuationZar,
            coordinates: validatedCoords,
            provenance,
            weights: params.evalWeights,
            ...(tenantId ? { tenantId } : {}),
          },
          { signal: controller.signal }
        );
        if (requestSeq !== evalRequestSeqRef.current || controller.signal.aborted) {
          return;
        }
        setScoreData(res.score);
      } catch (err) {
        if (
          requestSeq !== evalRequestSeqRef.current ||
          controller.signal.aborted ||
          isAbortError(err, controller.signal)
        ) {
          return;
        }
        console.error('[SpatialSuitabilityStudioDrawer] Evaluation error:', err);
        setScoreData(null);
        toast({
          title: 'Suitability Evaluation Unavailable',
          description:
            err instanceof Error
              ? err.message
              : 'Provide all required parcel attributes to evaluate suitability.',
          variant: 'warning',
        });
      } finally {
        if (requestSeq === evalRequestSeqRef.current) {
          if (evalAbortControllerRef.current === controller) {
            evalAbortControllerRef.current = null;
          }
          setIsEvaluating(false);
        }
      }
    },
    [
      hasValidParcelAnchor,
      validatedCoords,
      anchorErfNumber,
      anchorSuburb,
      provenance,
      tenantId,
      toast,
      abortPendingEvaluation,
    ]
  );

  // Manual recalculate button uses immediate local inputs
  const runEvaluation = useCallback(() => {
    void executeEvaluation({
      zoningCode: effectiveZoningCode,
      extentM2: effectiveExtentM2,
      valuationZar: effectiveValuationZar,
      evalWeights: weights,
    });
  }, [executeEvaluation, effectiveZoningCode, effectiveExtentM2, effectiveValuationZar, weights]);

  // Automatically evaluate after 300ms debounce; abort when closed or missing required attributes
  useEffect(() => {
    if (!isOpen) {
      abortPendingEvaluation(true);
      return;
    }
    if (!canEvaluate) {
      abortPendingEvaluation(true);
      setScoreData(null);
      return;
    }
    if (debouncedCanEvaluate) {
      void executeEvaluation({
        zoningCode: debouncedEffectiveZoningCode,
        extentM2: debouncedEffectiveExtentM2,
        valuationZar: debouncedEffectiveValuationZar,
        evalWeights: debouncedWeights,
      });
    }
  }, [
    isOpen,
    canEvaluate,
    debouncedCanEvaluate,
    debouncedEffectiveZoningCode,
    debouncedEffectiveExtentM2,
    debouncedEffectiveValuationZar,
    debouncedWeights,
    executeEvaluation,
    abortPendingEvaluation,
  ]);

  // Bottom-right corner exclusivity (mirror of MapRightRail): when the user opens the GIS agent or
  // market chat rail, that floating rail would cover this fixed drawer — close the drawer instead.
  useHudExclusiveExpandSubscription((source) => {
    if (isOpen && (source === 'gis-agent' || source === 'market-chat')) {
      onClose();
    }
  });

  // Update a single criteria weight
  const handleWeightChange = (key: keyof HousingSuitabilityWeights, val: number) => {
    setWeights((prev) => ({
      ...prev,
      [key]: val,
    }));
  };

  // Reset weights to default
  const handleResetWeights = () => {
    setWeights(DEFAULT_HOUSING_WEIGHTS);
  };

  // Generate Cryptographic Due Diligence Dossier
  const handleGenerateDossier = async () => {
    if (isGuest) {
      setDossierRecovery({ kind: 'auth_required' });
      setActiveTab('dossier');
      return;
    }

    if (!canEvaluate || !validatedCoords || !effectiveZoningCode || effectiveExtentM2 === null || effectiveValuationZar === null) {
      toast({
        title: 'Parcel Attributes Required',
        description: 'Select a parcel on the map and supply all missing attributes before generating a dossier.',
        variant: 'warning',
      });
      return;
    }

    setDossierRecovery(null);
    setIsGeneratingDossier(true);
    try {
      const res = await SuitabilityDossierService.generateCryptographicDossier({
        parcelId: `erf-${anchorErfNumber}`,
        erfNumber: anchorErfNumber,
        suburb: anchorSuburb,
        zoningCode: effectiveZoningCode,
        extentM2: effectiveExtentM2,
        valuationZar: effectiveValuationZar,
        coordinates: validatedCoords,
        provenance,
        weights,
        ...(tenantId ? { tenantId } : {}),
      });

      setDossierResponse(res);
      setDossierRecovery(null);
      setActiveTab('dossier');
      toast({
        title: hasUserOverrides ? 'Watermarked Dossier Generated' : 'Cryptographic Dossier Generated',
        description: hasUserOverrides
          ? `SHA-256 seal registered with assumption watermark: ${res.sha256Digest.slice(0, 12)}...`
          : `SHA-256 seal registered: ${res.sha256Digest.slice(0, 12)}...`,
        variant: 'success',
      });
    } catch (err: unknown) {
      if (err instanceof DossierGenerationError && err.status === 401) {
        setDossierRecovery({
          kind: 'auth_required',
          ...(err.message ? { message: err.message } : {}),
        });
        setActiveTab('dossier');
        return;
      }

      if (err instanceof DossierGenerationError && err.status === 402) {
        setDossierRecovery(buildEntitlementRecoveryState(err));
        setActiveTab('dossier');
        return;
      }

      console.error('[SpatialSuitabilityStudioDrawer] Dossier generation error:', err);
      const safeDescription =
        err instanceof DossierGenerationError
          ? err.message
          : err instanceof Error && err.message.trim().length > 0 && !err.message.trim().startsWith('{')
            ? err.message
            : 'Unable to generate the cryptographic dossier right now. Please try again.';
      toast({
        title: 'Generation Failed',
        description: safeDescription,
        variant: 'destructive',
      });
    } finally {
      setIsGeneratingDossier(false);
    }
  };

  // Download PDF
  const handleDownloadPdf = () => {
    if (!dossierResponse?.pdfBase64) {
      toast({
        title: 'Download Unavailable',
        description: 'Generate a dossier first before downloading.',
        variant: 'warning',
      });
      return;
    }
    SuitabilityDossierService.downloadDossierPdf(
      dossierResponse.pdfBase64,
      dossierResponse.filename
    );
    toast({
      title: 'Dossier Downloaded',
      description: `Saved ${dossierResponse.filename}`,
      variant: 'success',
    });
  };

  // Copy SHA-256 Hash
  const handleCopyHash = () => {
    if (!dossierResponse?.sha256Digest) return;
    navigator.clipboard.writeText(dossierResponse.sha256Digest);
    setCopiedHash(true);
    setTimeout(() => setCopiedHash(false), 2000);
    toast({
      title: 'Digest Copied',
      description: 'SHA-256 hash copied to clipboard for cryptographic verification.',
      variant: 'info',
    });
  };

  // Verify hash
  const handleVerifyHash = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!verifyInput.trim()) return;

    setIsVerifying(true);
    try {
      const res = await SuitabilityDossierService.verifyDossierHash(verifyInput.trim());
      setVerifyResult(res);
    } catch (err: unknown) {
      toast({
        title: 'Verification Error',
        description: err instanceof Error ? err.message : 'Failed to reach verification endpoint',
        variant: 'destructive',
      });
    } finally {
      setIsVerifying(false);
    }
  };

  const containerRef = useRef<HTMLDivElement | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);

  const { restoreFocus } = useFocusRestoration({
    isOpen,
    overlayId: 'suitability-studio',
    containerRef,
    initialFocusRef: headingRef,
    focusOnOpen: 'when-unanchored',
  });

  const handleClose = useCallback(() => {
    abortPendingEvaluation(true);
    restoreFocus();
    onClose();
  }, [abortPendingEvaluation, restoreFocus, onClose]);

  const parcelSummaryLabel = hasValidParcelAnchor ? `Erf ${anchorErfNumber} (${anchorSuburb})` : null;
  const authGateScoreSummary = scoreData
    ? { score: scoreData.compositeScore, tier: scoreData.tier }
    : null;

  return (
    <NonModalDrawer
      ref={containerRef}
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) handleClose();
      }}
      portal={false}
      showOverlay={false}
      fixedBottomBar
      className="fixed z-[var(--z-drawer,50)] bottom-6 inset-x-3 sm:left-auto sm:right-6 sm:w-full max-w-xl max-h-[85vh] flex flex-col"
    >
      <AnimatePresence>
        <motion.div
          initial={{ opacity: 0, y: 20, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 20, scale: 0.98 }}
          transition={{ duration: 0.2, ease: 'easeOut' }}
          className="w-full max-h-[85vh] flex flex-col rounded-2xl border border-surface-200/80 bg-surface-50/95 shadow-2xl backdrop-blur-md overflow-hidden"
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-2 px-4 sm:px-5 py-4 border-b border-surface-200 bg-surface-100/60">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 shrink-0 rounded-xl bg-primary-500/15 border border-primary-500/30 flex items-center justify-center text-primary-500">
                <Sliders className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <NonModalDrawerTitle asChild>
                    <h2
                      ref={headingRef}
                      tabIndex={-1}
                      className="text-sm font-bold text-surface-900 outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded"
                    >
                      Spatial Suitability Studio
                    </h2>
                  </NonModalDrawerTitle>
                <span className="text-[10px] uppercase font-semibold px-2 py-0.5 rounded-full bg-primary-500/15 text-primary-600 dark:text-primary-400 border border-primary-500/30 shrink-0">
                  MCDA + SHA-256
                </span>
              </div>
              <p className="text-xs text-fg-secondary flex flex-wrap items-center gap-1.5 mt-0.5">
                <MapPin className="w-3.5 h-3.5 shrink-0 text-primary-500" />
                {hasValidParcelAnchor && validatedCoords ? (
                  <>
                    <span>Erf {anchorErfNumber} · {anchorSuburb}</span>
                    <span className="font-mono text-[10px] text-fg-secondary">
                      [{validatedCoords[0].toFixed(3)}, {validatedCoords[1].toFixed(3)}]
                    </span>
                  </>
                ) : (
                  <span>No parcel selected — click a parcel on the map</span>
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={runEvaluation}
              disabled={isEvaluating || !canEvaluate}
              className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] p-2 rounded-lg text-fg-secondary hover:text-surface-700 hover:bg-surface-200/50 transition-colors disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              title="Recalculate suitability"
              aria-label="Recalculate suitability"
            >
              <RefreshCw className={`w-4 h-4 ${isEvaluating ? 'animate-spin text-primary-500' : ''}`} />
            </button>
            <button
              type="button"
              onClick={handleClose}
              className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] p-2 rounded-lg text-fg-secondary hover:text-surface-700 hover:bg-surface-200/50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              aria-label="Close suitability drawer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Tab Navigation */}
        <div role="tablist" aria-label="Suitability studio sections" className="flex border-b border-surface-200 px-5 pt-2 bg-surface-50">
          {([
            { id: 'mcda', label: 'MCDA Studio' },
            { id: 'dossier', label: 'Cryptographic Dossier' },
            { id: 'verify', label: 'Verify Digest' },
          ] as const).map((tab) => (
            <button
              key={tab.id}
              role="tab"
              id={`suit-tab-${tab.id}`}
              aria-controls="suit-tabpanel"
              aria-selected={activeTab === tab.id}
              tabIndex={activeTab === tab.id ? 0 : -1}
              onClick={() => setActiveTab(tab.id)}
              onKeyDown={(event) => {
                if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
                event.preventDefault();
                const order = ['mcda', 'dossier', 'verify'] as const;
                const step = event.key === 'ArrowRight' ? 1 : -1;
                const next = order[(order.indexOf(activeTab) + step + order.length) % order.length];
                setActiveTab(next);
                document.getElementById(`suit-tab-${next}`)?.focus();
              }}
              className={`flex items-center gap-2 px-3 py-2 text-xs font-semibold border-b-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring ${
                activeTab === tab.id
                  ? 'border-primary-500 text-primary-600 dark:text-primary-400'
                  : 'border-transparent text-surface-500 hover:text-surface-700'
              }`}
            >
              {tab.id === 'mcda' && <Sliders className="w-3.5 h-3.5" />}
              {tab.id === 'dossier' && <ShieldCheck className="w-3.5 h-3.5" />}
              {tab.id === 'verify' && <Search className="w-3.5 h-3.5" />}
              <span>{tab.label}</span>
              {tab.id === 'dossier' && dossierResponse && (
                <span className="w-2 h-2 rounded-full bg-state-success" />
              )}
            </button>
          ))}
        </div>

        {/* Scrollable Content Body */}
        <div
          role="tabpanel"
          id="suit-tabpanel"
          aria-labelledby={`suit-tab-${activeTab}`}
          tabIndex={0}
          className="flex-1 overflow-y-auto p-5 space-y-5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus-ring"
        >
          {/* TAB 1: MCDA STUDIO */}
          {activeTab === 'mcda' && (
            !hasValidParcelAnchor ? (
              <div
                data-testid="suitability-empty-parcel-state"
                className="text-center py-10 px-4 space-y-3 rounded-xl border border-surface-200 bg-surface-100/50"
              >
                <MapPin className="w-10 h-10 text-primary-500 mx-auto" />
                <h3 className="text-sm font-bold text-surface-900">
                  Select a Parcel on the Map
                </h3>
                <p className="text-xs text-fg-secondary max-w-sm mx-auto">
                  Click any cadastral erf on the map to anchor this suitability study to a verified parcel number, suburb, and geographic coordinate before scoring or sealing a SHA-256 dossier.
                </p>
                <div className="pt-2 flex items-center justify-center gap-3">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleClose}
                    className="text-xs"
                  >
                    Back to Map
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    disabled
                    className="text-xs flex items-center gap-2"
                  >
                    <FileCheck2 className="w-3.5 h-3.5" />
                    <span>Generate Certified Dossier (SHA-256)</span>
                  </Button>
                </div>
              </div>
            ) : (
            <>
              {/* Missing Cadastral Attributes — Inline Override Panel */}
              {missingCadastralFields.length > 0 && (
                <div
                  data-testid="suitability-missing-fields-panel"
                  className="p-4 rounded-xl border border-state-warning/40 bg-state-warning/10 space-y-3"
                >
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle className="w-4 h-4 text-state-warning shrink-0 mt-0.5" />
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <h3 className="text-xs font-bold text-surface-900">
                          Incomplete Municipal Record — Explicit Assumptions Required
                        </h3>
                        {missingCadastralFields.map((field) => (
                          <span
                            key={field}
                            className="text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded bg-state-warning/20 text-surface-900 border border-state-warning/40"
                          >
                            Missing: {OVERRIDE_FIELD_LABELS[field]}
                          </span>
                        ))}
                      </div>
                      <p className="text-[11px] text-fg-secondary">
                        Erf {anchorErfNumber} ({anchorSuburb}) is missing municipal fields. Enter explicit assumptions below to score this parcel; any user-supplied values will be badged and watermarked in the sealed PDF.
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    {!cadastralZoning && (
                      <div className="space-y-1">
                        <label
                          htmlFor="suitability-override-zoning"
                          className="block text-[11px] font-semibold text-surface-900"
                        >
                          Zoning Code
                        </label>
                        <input
                          id="suitability-override-zoning"
                          type="text"
                          autoComplete="off"
                          value={zoningOverride}
                          onChange={(e) => setZoningOverride(e.target.value.toUpperCase())}
                          placeholder="e.g. SR1, GR2, GB1"
                          className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-border-control bg-surface-50 text-surface-900 focus:outline-none focus:ring-2 focus:ring-focus-ring"
                        />
                      </div>
                    )}

                    {cadastralExtentM2 === null && (
                      <div className="space-y-1">
                        <label
                          htmlFor="suitability-override-extent"
                          className="block text-[11px] font-semibold text-surface-900"
                        >
                          Parcel Extent (m²)
                        </label>
                        <input
                          id="suitability-override-extent"
                          type="number"
                          autoComplete="off"
                          min={EXTENT_M2_MIN}
                          max={EXTENT_M2_MAX}
                          value={extentOverride}
                          onChange={(e) => setExtentOverride(e.target.value)}
                          placeholder="e.g. 650"
                          className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-border-control bg-surface-50 text-surface-900 focus:outline-none focus:ring-2 focus:ring-focus-ring"
                        />
                      </div>
                    )}

                    {cadastralValuationZar === null && (
                      <div className="space-y-1">
                        <label
                          htmlFor="suitability-override-valuation"
                          className="block text-[11px] font-semibold text-surface-900"
                        >
                          Valuation (ZAR)
                        </label>
                        <input
                          id="suitability-override-valuation"
                          type="number"
                          autoComplete="off"
                          min={VALUATION_ZAR_MIN}
                          max={VALUATION_ZAR_MAX}
                          value={valuationOverride}
                          onChange={(e) => setValuationOverride(e.target.value)}
                          placeholder="e.g. 3200000"
                          className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-border-control bg-surface-50 text-surface-900 focus:outline-none focus:ring-2 focus:ring-focus-ring"
                        />
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Scorecard Hero Banner */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 p-4 rounded-xl border border-surface-200 bg-surface-100/50">
                {/* Composite Score */}
                <div className="flex flex-col items-center justify-center p-3 rounded-lg bg-surface-50 border border-surface-200/60 text-center">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-fg-secondary">
                    Suitability Index
                  </span>
                  <div className="flex items-baseline gap-1 my-1">
                    <span className="text-3xl font-extrabold text-primary-600 dark:text-primary-400">
                      {scoreData?.compositeScore ?? '—'}
                    </span>
                    <span className="text-xs font-medium text-fg-secondary">/100</span>
                  </div>
                  <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                    !canEvaluate
                      ? 'bg-surface-200 text-surface-700 border-surface-300'
                      : (scoreData?.compositeScore ?? 0) >= 75
                      ? 'bg-state-success/15 text-state-success dark:text-state-success border-state-success/30'
                      : (scoreData?.compositeScore ?? 0) >= 55
                      ? 'bg-state-warning/15 text-state-warning dark:text-state-warning border-state-warning/30'
                      : 'bg-state-error/15 text-state-error dark:text-state-error border-state-error/30'
                  }`}>
                    {!canEvaluate ? 'Awaiting Inputs' : (scoreData?.tier ?? 'Calculating')}
                  </span>
                </div>

                {/* Projected Housing Yield */}
                <div className="flex flex-col items-center justify-center p-3 rounded-lg bg-surface-50 border border-surface-200/60 text-center">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-fg-secondary">
                    Projected Yield
                  </span>
                  <div className="flex items-baseline gap-1 my-1">
                    <span className="text-3xl font-extrabold text-surface-900">
                      {scoreData?.estimatedHousingYieldUnits ?? '—'}
                    </span>
                    <span className="text-xs font-medium text-fg-secondary">units</span>
                  </div>
                  <span className="text-[10px] text-fg-secondary flex items-center gap-1">
                    <span>Extent: {effectiveExtentM2 !== null ? `${effectiveExtentM2.toLocaleString()} m²` : 'Missing'}</span>
                    {!cadastralExtentM2 && effectiveExtentM2 !== null && (
                      <span className="px-1 py-0.2 rounded bg-state-warning/20 text-surface-900 font-semibold uppercase text-caption">
                        Override
                      </span>
                    )}
                  </span>
                </div>

                {/* Zoning & Statutory Tax */}
                <div className="flex flex-col justify-center p-3 rounded-lg bg-surface-50 border border-surface-200/60 text-left">
                  <div className="flex items-center justify-between text-xs mb-1 gap-1">
                    <span className="text-fg-secondary">Zoning</span>
                    <span className="font-bold text-surface-900 uppercase flex items-center gap-1">
                      <span>{effectiveZoningCode ?? 'Missing'}</span>
                      {!cadastralZoning && effectiveZoningCode && (
                        <span className="px-1 py-0.2 rounded bg-state-warning/20 text-surface-900 font-semibold text-caption">
                          Override
                        </span>
                      )}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-xs mb-1 gap-1">
                    <span className="text-fg-secondary">Valuation</span>
                    <span className="font-bold text-surface-900 flex items-center gap-1">
                      <span>
                        {effectiveValuationZar !== null
                          ? `R ${(effectiveValuationZar / 1000000).toFixed(2)}M`
                          : 'Missing'}
                      </span>
                      {cadastralValuationZar === null && effectiveValuationZar !== null && (
                        <span className="px-1 py-0.2 rounded bg-state-warning/20 text-surface-900 font-semibold text-caption">
                          Override
                        </span>
                      )}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-fg-secondary">Est. Rates</span>
                    <span className="font-bold text-state-success dark:text-state-success">
                      {effectiveValuationZar !== null && effectiveZoningCode
                        ? `R ${SpatialComputationService.coctFY2025(
                            effectiveValuationZar,
                            effectiveZoningCode,
                          ).monthlyPropertyRatesZar.toLocaleString()}/mo`
                        : '—'}
                    </span>
                  </div>
                </div>
              </div>

              {/* Criteria Weight Sliders */}
              <div>
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-surface-900 flex items-center gap-1.5">
                    <Sliders className="w-3.5 h-3.5 text-primary-500" />
                    <span>MCDA Criteria Importance Weights</span>
                  </h3>
                  <button
                    onClick={handleResetWeights}
                    className="min-h-6 text-[11px] text-primary-600 dark:text-primary-400 hover:underline"
                  >
                    Reset Defaults
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {/* Transit Proximity */}
                  <div className="p-2.5 rounded-lg border border-surface-200 bg-surface-50">
                    <div className="flex items-center justify-between text-xs font-medium mb-1.5">
                      <span className="text-surface-700 flex items-center gap-1.5">
                        <Bus className="w-3.5 h-3.5 text-primary-500" />
                        Transit Proximity
                      </span>
                      <span className="font-bold font-mono text-primary-600 dark:text-primary-400">
                        {weights.transportProximity}/10
                      </span>
                    </div>
                    <input
                      type="range"
                      min="0"
                      max="10"
                      value={weights.transportProximity}
                      onChange={(e) => handleWeightChange('transportProximity', Number(e.target.value))}
                      className="w-full h-1.5 bg-surface-200 rounded-lg appearance-none cursor-pointer accent-primary-500"
                    />
                  </div>

                  {/* Zoning Compatibility */}
                  <div className="p-2.5 rounded-lg border border-surface-200 bg-surface-50">
                    <div className="flex items-center justify-between text-xs font-medium mb-1.5">
                      <span className="text-surface-700 flex items-center gap-1.5">
                        <Building2 className="w-3.5 h-3.5 text-primary-500" />
                        Zoning Compatibility
                      </span>
                      <span className="font-bold font-mono text-primary-600 dark:text-primary-400">
                        {weights.zoningCompatibility}/10
                      </span>
                    </div>
                    <input
                      type="range"
                      min="0"
                      max="10"
                      value={weights.zoningCompatibility}
                      onChange={(e) => handleWeightChange('zoningCompatibility', Number(e.target.value))}
                      className="w-full h-1.5 bg-surface-200 rounded-lg appearance-none cursor-pointer accent-primary-500"
                    />
                  </div>

                  {/* Environmental & Slope */}
                  <div className="p-2.5 rounded-lg border border-surface-200 bg-surface-50">
                    <div className="flex items-center justify-between text-xs font-medium mb-1.5">
                      <span className="text-surface-700 flex items-center gap-1.5">
                        <TreePine className="w-3.5 h-3.5 text-primary-500" />
                        Slope & Topography
                      </span>
                      <span className="font-bold font-mono text-primary-600 dark:text-primary-400">
                        {weights.environmentalSlopeSafety}/10
                      </span>
                    </div>
                    <input
                      type="range"
                      min="0"
                      max="10"
                      value={weights.environmentalSlopeSafety}
                      onChange={(e) => handleWeightChange('environmentalSlopeSafety', Number(e.target.value))}
                      className="w-full h-1.5 bg-surface-200 rounded-lg appearance-none cursor-pointer accent-primary-500"
                    />
                  </div>

                  {/* Climate Hazard Risk */}
                  <div className="p-2.5 rounded-lg border border-surface-200 bg-surface-50">
                    <div className="flex items-center justify-between text-xs font-medium mb-1.5">
                      <span className="text-surface-700 flex items-center gap-1.5">
                        <ShieldCheck className="w-3.5 h-3.5 text-primary-500" />
                        Climate Risk Buffer
                      </span>
                      <span className="font-bold font-mono text-primary-600 dark:text-primary-400">
                        {weights.climateRiskBuffer}/10
                      </span>
                    </div>
                    <input
                      type="range"
                      min="0"
                      max="10"
                      value={weights.climateRiskBuffer}
                      onChange={(e) => handleWeightChange('climateRiskBuffer', Number(e.target.value))}
                      className="w-full h-1.5 bg-surface-200 rounded-lg appearance-none cursor-pointer accent-primary-500"
                    />
                  </div>
                </div>
              </div>

              {/* Criteria Contribution Table */}
              {scoreData?.breakdown && (
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-surface-900 mb-2">
                    Criteria Breakdown & Notes
                  </h3>
                  <div className="space-y-2">
                    {scoreData.breakdown.map((item, i) => (
                      <div
                        key={i}
                        className="flex items-center justify-between p-2.5 rounded-lg border border-surface-200/70 bg-surface-100/40 text-xs"
                      >
                        <div className="flex-1 pr-3">
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-surface-900">
                              {item.criterion.replace(/([A-Z])/g, ' $1').trim()}
                            </span>
                            <span className={`text-[10px] px-1.5 py-0.2 rounded font-semibold uppercase ${
                              item.status === 'favourable'
                                ? 'bg-state-success/15 text-state-success dark:text-state-success'
                                : item.status === 'neutral'
                                ? 'bg-surface-200 text-surface-600'
                                : 'bg-state-error/15 text-state-error dark:text-state-error'
                            }`}>
                              {item.status}
                            </span>
                          </div>
                          <p className="text-[11px] text-fg-secondary mt-0.5">
                            {item.contributionNote}
                          </p>
                        </div>
                        <div className="text-right">
                          <span className="font-bold text-surface-900 font-mono">
                            {item.rawScore}
                          </span>
                          <span className="text-[10px] text-fg-secondary">/100</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Bottom Actions */}
              <div className="pt-2 border-t border-surface-200 flex items-center justify-between gap-3">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleClose}
                  className="text-xs"
                >
                  Close
                </Button>

                <Button
                  variant="primary"
                  size="sm"
                  onClick={handleGenerateDossier}
                  disabled={isGeneratingDossier || !canEvaluate}
                  className="text-xs flex items-center gap-2"
                >
                  <FileCheck2 className={`w-3.5 h-3.5 ${isGeneratingDossier ? 'animate-spin' : ''}`} />
                  <span>
                    {isGeneratingDossier
                      ? 'Synthesizing...'
                      : hasUserOverrides
                      ? 'Generate Watermarked Dossier (SHA-256)'
                      : 'Generate Certified Dossier (SHA-256)'}
                  </span>
                </Button>
              </div>
            </>
            )
          )}

          {/* TAB 2: CRYPTOGRAPHIC DOSSIER */}
          {activeTab === 'dossier' && (
            <div className="space-y-4">
              {dossierResponse ? (
                <>
                  {/* Attestation Certificate Card */}
                  <div className="p-4 rounded-xl border border-state-success/30 bg-state-success/5 dark:bg-state-success/10 space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <FileCheck2 className="w-5 h-5 text-state-success" />
                        <h3 className="text-sm font-bold text-surface-900">
                          Due Diligence Attestation Certificate
                        </h3>
                      </div>
                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                        dossierResponse.certificate.hasUserOverrides || dossierResponse.metadata?.hasUserOverrides
                          ? 'bg-state-warning/15 text-surface-900 border-state-warning/40'
                          : 'bg-state-success/15 text-state-success dark:text-state-success border-state-success/30'
                      }`}>
                        {dossierResponse.certificate.hasUserOverrides || dossierResponse.metadata?.hasUserOverrides
                          ? 'USER-SUPPLIED ASSUMPTIONS'
                          : 'VERIFIED IMMUTABLE'}
                      </span>
                    </div>

                    {(dossierResponse.certificate.hasUserOverrides || dossierResponse.metadata?.hasUserOverrides) && (
                      <div className="p-2.5 rounded-lg border border-state-warning/40 bg-state-warning/10 text-xs text-surface-900 flex items-start gap-2">
                        <AlertTriangle className="w-4 h-4 text-state-warning shrink-0 mt-0.5" />
                        <div>
                          <p className="font-semibold">Assumption Watermark Applied</p>
                          <p className="text-[11px] text-fg-secondary">
                            User-supplied overrides: {(dossierResponse.certificate.overriddenFields || dossierResponse.metadata?.overriddenFields || []).join(', ')}.
                          </p>
                        </div>
                      </div>
                    )}

                    <p className="text-xs text-surface-600">
                      {dossierResponse.certificate.attestationText}
                    </p>

                    {/* SHA-256 Hash Box */}
                    <div className="p-3 rounded-lg bg-surface-100 border border-surface-200">
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-surface-500">
                          SHA-256 Digest
                        </span>
                        <button
                          onClick={handleCopyHash}
                          className="min-h-6 flex items-center gap-1 text-[11px] text-primary-600 dark:text-primary-400 hover:underline"
                        >
                          {copiedHash ? <Check className="w-3 h-3 text-state-success" /> : <Copy className="w-3 h-3" />}
                          <span>{copiedHash ? 'Copied' : 'Copy Hash'}</span>
                        </button>
                      </div>
                      <p className="font-mono text-[11px] text-surface-900 break-all select-all">
                        {dossierResponse.sha256Digest}
                      </p>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-[11px] text-fg-secondary pt-1">
                      <div>
                        <span>Dossier ID: </span>
                        <strong className="text-surface-900 font-mono">
                          {dossierResponse.dossierId}
                        </strong>
                      </div>
                      <div>
                        <span>Timestamp: </span>
                        <strong className="text-surface-900">
                          {new Date(dossierResponse.certificate.verifiedAt).toLocaleTimeString()}
                        </strong>
                      </div>
                    </div>
                  </div>

                  {/* PDF Download Trigger */}
                  <div className="flex items-center justify-between p-4 rounded-xl border border-surface-200 bg-surface-100/50">
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-lg bg-primary-500/15 text-primary-500 flex items-center justify-center">
                        <FileText className="w-5 h-5" />
                      </div>
                      <div>
                        <h4 className="text-xs font-bold text-surface-900">
                          {dossierResponse.filename}
                        </h4>
                        <p className="text-[11px] text-surface-500">
                          A4 Certified Dossier with CoCT Municipal Rates & MCDA Matrix
                        </p>
                      </div>
                    </div>

                    <Button
                      variant="primary"
                      size="sm"
                      onClick={handleDownloadPdf}
                      className="text-xs flex items-center gap-1.5"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download PDF</span>
                    </Button>
                  </div>
                </>
              ) : isGuest || dossierRecovery?.kind === 'auth_required' ? (
                inRouter ? (
                  <RouterStudioAuthGate
                    parcelLabel={parcelSummaryLabel}
                    customMessage={
                      dossierRecovery?.kind === 'auth_required' ? dossierRecovery.message : undefined
                    }
                    scoreSummary={authGateScoreSummary}
                  />
                ) : (
                  <StandaloneStudioAuthGate
                    parcelLabel={parcelSummaryLabel}
                    customMessage={
                      dossierRecovery?.kind === 'auth_required' ? dossierRecovery.message : undefined
                    }
                    scoreSummary={authGateScoreSummary}
                  />
                )
              ) : dossierRecovery?.kind === 'entitlement_required' ? (
                <div
                  role="region"
                  aria-label={dossierRecovery.title}
                  data-testid="suitability-dossier-entitlement-gate"
                  className="p-4 rounded-xl border border-state-warning/40 bg-state-warning/10 space-y-3"
                >
                  <div className="flex items-start gap-3">
                    <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-state-warning/40 bg-surface-50 text-state-warning">
                      <CreditCard className="w-4 h-4" aria-hidden="true" />
                    </div>
                    <div className="min-w-0 space-y-1">
                      <h3 className="text-sm font-bold text-surface-900">
                        {dossierRecovery.title}
                      </h3>
                      <p className="text-xs text-fg-secondary leading-relaxed">
                        {dossierRecovery.message}
                      </p>
                      {typeof dossierRecovery.exportsUsed === 'number' &&
                        typeof dossierRecovery.exportQuota === 'number' && (
                          <p className="text-[11px] font-semibold font-mono text-surface-900 pt-0.5">
                            Usage: {dossierRecovery.exportsUsed} / {dossierRecovery.exportQuota} monthly exports
                          </p>
                        )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {inRouter ? (
                      <Button
                        asChild
                        variant="primary"
                        size="sm"
                        className="min-h-[44px] text-xs font-semibold"
                      >
                        <Link
                          to={dossierRecovery.upgradeUrl}
                          data-testid="suitability-dossier-upgrade-link"
                        >
                          <span>Manage Billing &amp; Plans</span>
                          <ArrowUpRight className="w-3.5 h-3.5 ml-1.5" aria-hidden="true" />
                        </Link>
                      </Button>
                    ) : (
                      <Button
                        asChild
                        variant="primary"
                        size="sm"
                        className="min-h-[44px] text-xs font-semibold"
                      >
                        <a
                          href={dossierRecovery.upgradeUrl}
                          data-testid="suitability-dossier-upgrade-link"
                        >
                          <span>Manage Billing &amp; Plans</span>
                          <ArrowUpRight className="w-3.5 h-3.5 ml-1.5" aria-hidden="true" />
                        </a>
                      </Button>
                    )}

                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setActiveTab('mcda')}
                      className="min-h-[44px] text-xs font-semibold"
                    >
                      Back to MCDA Studio
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="text-center py-10 space-y-3">
                  <ShieldCheck className="w-12 h-12 text-surface-300 dark:text-surface-600 mx-auto" />
                  <h3 className="text-sm font-bold text-surface-900">
                    {hasValidParcelAnchor ? 'No Dossier Generated Yet' : 'Select a Parcel First'}
                  </h3>
                  <p className="text-xs text-surface-500 max-w-sm mx-auto">
                    {hasValidParcelAnchor
                      ? `Return to the MCDA Studio tab or click the button below to generate a cryptographic due diligence report for Erf ${anchorErfNumber}.`
                      : 'Select a real parcel on the map before generating a cryptographic due diligence dossier.'}
                  </p>
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={handleGenerateDossier}
                    disabled={isGeneratingDossier || !canEvaluate}
                    className="text-xs"
                  >
                    Generate Dossier Now
                  </Button>
                </div>
              )}
            </div>
          )}

          {/* TAB 3: VERIFY DIGEST */}
          {activeTab === 'verify' && (
            <div className="space-y-4">
              <p className="text-xs text-surface-600">
                Verify any CapeWise SHA-256 cryptographic digest against our server-side audit ledger to confirm authenticity and detect document tampering.
              </p>

              <form onSubmit={handleVerifyHash} className="space-y-3">
                <div className="relative">
                  <input
                    type="text"
                    value={verifyInput}
                    onChange={(e) => setVerifyInput(e.target.value)}
                    placeholder="Enter SHA-256 hash or dossier ID"
                    className="w-full px-3.5 py-2.5 text-xs font-mono rounded-lg border border-border-control bg-surface-50 text-surface-900 focus:outline-none focus:ring-2 focus:ring-primary-500"
                  />
                </div>

                <div className="flex items-center justify-between">
                  <Button
                    type="submit"
                    variant="primary"
                    size="sm"
                    disabled={isVerifying || !verifyInput.trim()}
                    className="text-xs flex items-center gap-1.5"
                  >
                    <Search className="w-3.5 h-3.5" />
                    <span>{isVerifying ? 'Verifying...' : 'Verify Hash Integrity'}</span>
                  </Button>

                  {dossierResponse?.sha256Digest && (
                    <button
                      type="button"
                      onClick={() => setVerifyInput(dossierResponse.sha256Digest)}
                      className="min-h-6 text-xs text-primary-600 dark:text-primary-400 hover:underline"
                    >
                      Use Active Dossier Hash
                    </button>
                  )}
                </div>
              </form>

              {/* Verification Result Display */}
              {verifyResult && (
                <div className={`p-4 rounded-xl border ${
                  verifyResult.status === 'valid'
                    ? 'border-state-success/30 bg-state-success/5 dark:bg-state-success/10'
                    : 'border-state-error/30 bg-state-error/10 dark:bg-state-error/10'
                }`}>
                  <div className="flex items-center justify-between mb-2">
                    <div className="flex items-center gap-2">
                      {verifyResult.status === 'valid' ? (
                        <Check className="w-4 h-4 text-state-success" />
                      ) : (
                        <X className="w-4 h-4 text-state-error" />
                      )}
                      <span className="text-xs font-bold uppercase tracking-wider text-surface-900">
                        {verifyResult.status === 'valid' ? 'Authentic Record Verified' : 'Hash Unregistered / Tampered'}
                      </span>
                    </div>
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                      verifyResult.status === 'valid'
                        ? 'bg-state-success/15 text-state-success dark:text-state-success'
                        : 'bg-state-error/15 text-state-error dark:text-state-error'
                    }`}>
                      {verifyResult.status.toUpperCase()}
                    </span>
                  </div>

                  <p className="text-xs text-surface-600">
                    {verifyResult.attestationText}
                  </p>

                  {(verifyResult.hasUserOverrides || verifyResult.metadata?.hasUserOverrides) && (
                    <div className="mt-2 p-2.5 rounded-lg border border-state-warning/40 bg-state-warning/10 text-[11px] text-surface-900">
                      <strong>Assumption Watermark:</strong> Contains user-supplied overrides (
                      {(verifyResult.overriddenFields || verifyResult.metadata?.overriddenFields || []).join(', ')}
                      ).
                    </div>
                  )}

                  {verifyResult.metadata && (
                    <div className="mt-3 pt-3 border-t border-surface-200/60 grid grid-cols-2 gap-2 text-[11px]">
                      <div>
                        <span className="text-surface-500">Erf: </span>
                        <strong className="text-surface-900">
                          {verifyResult.metadata.erfNumber}
                        </strong>
                      </div>
                      <div>
                        <span className="text-surface-500">Valuation: </span>
                        <strong className="text-surface-900">
                          R {verifyResult.metadata.valuationZar?.toLocaleString()}
                        </strong>
                      </div>
                      <div>
                        <span className="text-surface-500">Suitability: </span>
                        <strong className="text-state-success dark:text-state-success">
                          {verifyResult.metadata.suitabilityScore}/100 ({verifyResult.metadata.suitabilityTier})
                        </strong>
                      </div>
                      <div>
                        <span className="text-surface-500">Tenant: </span>
                        <strong className="text-surface-900">
                          {verifyResult.metadata.tenantId}
                        </strong>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </motion.div>
    </AnimatePresence>
    </NonModalDrawer>
  );
};
