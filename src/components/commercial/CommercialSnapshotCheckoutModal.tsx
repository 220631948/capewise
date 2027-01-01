/**
 * ============================================================
 * FILE: src/components/commercial/CommercialSnapshotCheckoutModal.tsx
 * PURPOSE:
 *   Commercial checkout modal for PBI-032/PBI-039 Dual-Profile Dossier
 *   pay-per-export checkout engine. Enables users to select a dossier
 *   profile (Profile A R199 Factual Snapshot or Profile B R450 Full
 *   Feasibility), create a payment session, and receive a sealed dossier
 *   with a 24-hour entitlement token for download.
 *
 * RESPONSIBILITIES:
 *   - Render profile selector (Profile A vs Profile B) with pricing
 *   - Handle pre-payment erf disambiguation (409 ambiguity → suburb selector)
 *   - Create checkout session via POST /api/commercial/checkout/snapshot
 *   - Poll/handle payment completion via webhook entitlement token
 *   - Provide download link via GET /api/commercial/artifacts/:sealId/download
 *   - Display all 10 core UI states (Loading, Success, Empty, Error, etc.)
 *   - Enforce accessibility: keyboard nav, focus rings, semantic HTML, ARIA
 *   - Use design tokens from src/index.css only (primary-*, surface-*, state-*)
 *
 * ARCHITECTURE ROLE:
 *   UI component consumed by FeasibilityDossierExportModal.tsx for the
 *   "Purchase Dossier" call-to-action. Part of the PBI-032 commercial
 *   checkout surface (FEAT-COMM-002).
 *
 * KEY ELEMENTS:
 *   - CommercialSnapshotCheckoutModal (main exported React component)
 *   - CommercialSnapshotCheckoutModalProps
 *   - Checkout state machine: idle → lookup → session → paid → downloaded
 *
 * DEPENDENCIES:
 *   - React (useState, useEffect, useCallback)
 *   - @/components/ui/Button
 *   - @/components/commercial/DossierTierComparisonTable (DOSSIER_TIERS, DossierTierComparisonTable, DossierProfile)
 *   - lucide-react icons
 *   - @/utils/apiConfig (resolveApiUrl)
 *
 * DATA FLOW:
 *   Input: erfNumber, suburb, initialProfile
 *   Output: entitlementToken, sealId, downloadUrl (via onComplete callback)
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Delegated /api/commercial/lookup/erf execution and 409/404 response
 *     parsing to shared commercialErfLookupClient while preserving checkout state machine.
 *   - 2026-12-28: Added CoctAddressAutocompleteInput when parcel is not locked so guests can
 *     search by Cape Town street address to auto-fill erfNumber and suburb.
 *   - 2026-12-26: Kept checkout form inputs visible and editable during error states,
 *     rendered error alerts whenever error is non-null (including INVALID_BUYER_EMAIL),
 *     reserved Try again for transient/session/download failures, replaced copy-pasted
 *     UDZ tax disclaimer with profile-specific advisory copy, and added profile to cancelQuery.
 *   - 2026-11-28 (C10): Previously sent `buyerEmail: ''` on
 *     POST /api/commercial/checkout/snapshot. server.ts rejects a falsy
 *     buyerEmail with 400 MISSING_CHECKOUT_FIELDS, so every checkout POST
 *     failed before the payment session was ever created. Now collects a
 *     real buyer email (prefilled from the signed-in account when present,
 *     editable for guests) and validates it before enabling the CTA. The
 *     server-side guard is deliberate and was NOT relaxed.
 *   - 2026-11-11 (D9): Added required acknowledgement checkbox (zone polygons indicative,
 *     not tax advice); the checkout CTA stays disabled until it is ticked.
 *   - 2026-11-11 (Priority 1A / PBI-NEXT-1): Replaced duplicated inline tier buttons with shared
 *     DossierTierComparisonTable (variant="full"), wired DOSSIER_TIERS catalog, synced
 *     initialProfile/suburb on modal reopen via useEffect, and enlarged dialog to scrollable max-w-2xl.
 *   - 2026-10-28: Created as part of PBI-032 Tasks 4-5 implementation.
 *     Implements commercial checkout modal with profile selection,
 *     erf disambiguation, session creation, and download integration.
 *   - 2026-10-29: Backdrop raised from arbitrary z-[60] to the z-modal token so it sits at the
 *     same tier as every other dialog in the app (AGENTS.md §7 z-ladder).
 *   - AI AGENT NOTES:
 *     - Never hardcode pricing; prices come from PaymentGatewayService
 *       (Profile A: R199, Profile B: R450, upgrade: R251 delta).
 *     - All API calls use relative /api/* paths; the fetch interceptor
 *       in src/utils/apiConfig.ts handles cross-origin routing.
 *     - Do not log buyer email, payment tokens, or seal IDs to console.
 */

import React, { useState, useEffect, useCallback } from 'react';
import { Button } from '@/components/ui/Button';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/Dialog';
import { resolveApiUrl } from '@/utils/apiConfig';
import { lookupCommercialErf } from '@/services/commercial/commercialErfLookupClient';
import { downloadBlob } from '@/utils/blobDownload';
import {
  DOSSIER_TIERS,
  DOSSIER_PRIVACY_MODES,
  DEFAULT_DOSSIER_PRIVACY_MODE,
  DossierTierComparisonTable,
  type DossierProfile,
  type DossierPrivacyMode,
} from '@/components/commercial/DossierTierComparisonTable';
import { CoctAddressAutocompleteInput } from '@/components/commercial/CoctAddressAutocompleteInput';
import { LIQUOR_STATUTORY_DISCLAIMER } from '@/services/permitwise/liquorStatutoryDisclaimer';
import {
  X,
  Check,
  AlertCircle,
  ShieldCheck,
  Download,
  RefreshCw,
  CreditCard,
  Clock,
  Building2,
} from 'lucide-react';

export type { DossierProfile };

export interface CommercialSnapshotCheckoutModalProps {
  isOpen: boolean;
  onClose: () => void;
  erfNumber: string;
  suburb: string;
  /** Optional sectional title scheme number (e.g. "SS 124/2018") for unit-level dossier checkout. */
  schemeNumber?: string;
  /** Optional sectional title section number (e.g. "12") for unit-level dossier checkout. */
  sectionNumber?: string;
  /** Optional canonical 26-char Surveyor-General parcel code when already known. */
  sg26?: string;
  /** Signed-in account email, when one exists. Optional: guests supply their own. */
  user?: { email?: string | null } | null;
  initialProfile?: DossierProfile;
  /** Display-only prior Tier 1 credit in ZAR (e.g. 199 -> R251 Tier 2 upgrade). Server re-verifies independently. */
  upgradeCreditZar?: number;
  initialPrivacyMode?: DossierPrivacyMode;
  portalContainer?: HTMLElement | null;
  /** Optional workflow metadata forwarded to the checkout session endpoint. */
  metadata?: Record<string, unknown>;
  onComplete?: (result: {
    sealId: string;
    shortCode: string;
    entitlementToken: string;
    downloadUrl: string;
    buyerEmail?: string;
  }) => void;
}

type CheckoutState =
  | 'idle'
  | 'lookup'
  | 'ambiguous'
  | 'session'
  | 'paid'
  | 'downloading'
  | 'success'
  | 'error';

interface CheckoutError {
  message: string;
  code: string;
  retryable: boolean;
}

const INPUT_EDITABLE_ERROR_CODES = new Set([
  'ERF_NOT_FOUND',
  'ERF_NOT_FOUND_IN_SUBURB',
  'INVALID_BUYER_EMAIL',
]);

export function buildPilotFallbackHref(
  erfNumber: string,
  suburb?: string,
  schemeNumber?: string,
  sectionNumber?: string
): string {
  const params = new URLSearchParams({
    intent: 'single_dossier',
  });
  const trimmedErf = erfNumber.trim();
  if (trimmedErf) {
    params.set('erf', trimmedErf);
  }
  const trimmedSuburb = suburb?.trim() ?? '';
  if (trimmedSuburb) {
    params.set('suburb', trimmedSuburb);
  }
  const trimmedScheme = schemeNumber?.trim() ?? '';
  if (trimmedScheme) {
    params.set('scheme', trimmedScheme);
  }
  const trimmedSection = sectionNumber?.trim() ?? '';
  if (trimmedSection) {
    params.set('section', trimmedSection);
  }
  params.set('source', 'commercial_checkout');
  return `/pilot?${params.toString()}`;
}

export function getDossierAcknowledgementCopy(profile: DossierProfile): string {
  const tier = DOSSIER_TIERS[profile];
  if (profile === 'TIER_3_LIQUOR_SITING') {
    return `I acknowledge that ${tier.title} (${tier.shortLabel}) is indicative regulatory intelligence only and does not replace an official City of Cape Town zoning certificate, a South African Police Service Designated Liquor Officer (DLO) report, or formal adjudication by the Western Cape Liquor Authority (WCLA) Liquor Licensing Tribunal.`;
  }
  if (profile === 'TIER_2_FEASIBILITY') {
    return `I acknowledge that ${tier.title} (${tier.shortLabel}) is a mathematical pre-feasibility screening based on indicative municipal data and requires independent verification by a registered town planner, architect, or conveyancer before relying on it for development or investment decisions.`;
  }
  return `I acknowledge that ${tier.title} (${tier.shortLabel}) is an indicative cadastral and municipal valuation record compiled from public City of Cape Town data and should be verified against the official Deeds Office and Surveyor-General records.`;
}

export const CommercialSnapshotCheckoutModal: React.FC<CommercialSnapshotCheckoutModalProps> = ({
  isOpen,
  onClose,
  user,
  erfNumber: initialErfNumber,
  suburb,
  schemeNumber: initialSchemeNumber = '',
  sectionNumber: initialSectionNumber = '',
  sg26: initialSg26,
  initialProfile = 'TIER_1_FACTUAL',
  upgradeCreditZar = 0,
  initialPrivacyMode = DEFAULT_DOSSIER_PRIVACY_MODE,
  portalContainer,
  metadata,
  onComplete,
}) => {
  const [parcelUnlockedOnError, setParcelUnlockedOnError] = useState(false);
  const isParcelLocked = initialErfNumber.trim().length > 0 && !parcelUnlockedOnError;
  const hasUnitScopeContext =
    initialSchemeNumber.trim().length > 0 || initialSectionNumber.trim().length > 0;
  const [state, setState] = useState<CheckoutState>('idle');
  const [erfNumber, setErfNumber] = useState<string>(initialErfNumber);
  const [schemeNumber, setSchemeNumber] = useState<string>(initialSchemeNumber);
  const [sectionNumber, setSectionNumber] = useState<string>(initialSectionNumber);
  const [buyerEmail, setBuyerEmail] = useState<string>('');
  const [selectedProfile, setSelectedProfile] = useState<DossierProfile>(initialProfile);
  const [privacyMode, setPrivacyMode] = useState<DossierPrivacyMode>(initialPrivacyMode);
  const [selectedSuburb, setSelectedSuburb] = useState<string>(suburb);
  const unitScopeRef = React.useRef({ schemeNumber, sectionNumber });
  unitScopeRef.current = { schemeNumber, sectionNumber };
  const [ambiguousSuburbs, setAmbiguousSuburbs] = useState<string[]>([]);
  const [session, setSession] = useState<{
    sessionId: string;
    checkoutUrl: string;
    amountZar: number;
    profile: DossierProfile;
  } | null>(null);
  const [entitlement, setEntitlement] = useState<{
    sealId: string;
    shortCode: string;
    entitlementToken: string;
    downloadUrl: string;
  } | null>(null);
  const [error, setError] = useState<CheckoutError | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const buyerEmailInputRef = React.useRef<HTMLInputElement>(null);
  const alertRef = React.useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (error && alertRef.current && typeof alertRef.current.scrollIntoView === 'function') {
      alertRef.current.scrollIntoView({ block: 'nearest' });
    }
  }, [error]);

  useEffect(() => {
    setErfNumber(initialErfNumber);
    setSchemeNumber(initialSchemeNumber);
    setSectionNumber(initialSectionNumber);
    setSelectedProfile(initialProfile);
    setPrivacyMode(initialPrivacyMode);
    setSelectedSuburb(suburb);
    setParcelUnlockedOnError(false);
  }, [initialErfNumber, initialSchemeNumber, initialSectionNumber, initialProfile, initialPrivacyMode, suburb, isOpen]);

  // Prefill the buyer email from the signed-in account when the modal opens.
  // Guests see an empty field and must supply one; it is required server-side.
  const buyerEmailRef = React.useRef(buyerEmail);
  buyerEmailRef.current = buyerEmail;
  const initialSg26Ref = React.useRef(initialSg26);
  initialSg26Ref.current = initialSg26;
  const privacyModeRef = React.useRef(privacyMode);
  privacyModeRef.current = privacyMode;
  const metadataRef = React.useRef(metadata);
  metadataRef.current = metadata;
  useEffect(() => {
    if (!isOpen || !user?.email || buyerEmailRef.current) return;
    setBuyerEmail(user.email);
  }, [isOpen, user?.email]);

  // Buyer email is required by the server (server.ts MISSING_CHECKOUT_FIELDS guard).
  // Prefill from the signed-in account when one exists; guests type their own.
  // A valid email is also required by the PSP session, so validate before enabling the CTA.
  const buyerEmailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(buyerEmail.trim());
  const erfNumberValid = erfNumber.trim().length > 0;
  const clearError = useCallback(() => {
    setError(null);
    setState((prev) => (prev === 'error' ? 'idle' : prev));
  }, []);

  const handleClose = useCallback(() => {
    setState('idle');
    setSelectedProfile(initialProfile);
    setPrivacyMode(initialPrivacyMode);
    setBuyerEmail('');
    setParcelUnlockedOnError(false);
    setIsLoading(false);
    setSession(null);
    setEntitlement(null);
    setError(null);
    onClose();
  }, [initialProfile, initialPrivacyMode, onClose]);

  // Step 2: Create checkout session (defined before handleLookup so dependency closure stays fresh)
  const handleCreateSession = useCallback(
    async (lookupResult?: any, suburbOverride?: string) => {
      const targetSuburb = suburbOverride || lookupResult?.suburb || selectedSuburb;
      const resolvedErf = lookupResult?.erfNumber || erfNumber.trim();
      setState('session');
      setIsLoading(true);

      try {
        const trimmedScheme = unitScopeRef.current.schemeNumber.trim();
        const trimmedSection = unitScopeRef.current.sectionNumber.trim();
        const cancelQuery = new URLSearchParams({
          erfNumber: resolvedErf,
          profile: selectedProfile,
          ...(targetSuburb ? { suburb: targetSuburb } : {}),
          ...(trimmedScheme ? { schemeNumber: trimmedScheme } : {}),
          ...(trimmedSection ? { sectionNumber: trimmedSection } : {}),
        }).toString();

        const response = await fetch(resolveApiUrl('/api/commercial/checkout/snapshot'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            profile: selectedProfile,
            privacyMode: privacyModeRef.current,
            erfNumber: resolvedErf,
            suburb: targetSuburb,
            sg26: lookupResult?.sg26Code || initialSg26Ref.current,
            ...(trimmedScheme ? { schemeNumber: trimmedScheme } : {}),
            ...(trimmedSection ? { sectionNumber: trimmedSection } : {}),
            buyerEmail: buyerEmail.trim(),
            returnUrl: window.location.origin + '/commercial/success',
            cancelUrl: window.location.origin + `/commercial/cancel?${cancelQuery}`,
            ...(metadataRef.current ? { metadata: metadataRef.current } : {}),
          }),
        });

        if (!response.ok) {
          const errorData = await response.json().catch(() => ({}));
          const errorCode =
            typeof errorData.code === 'string' && errorData.code.trim().length > 0
              ? errorData.code.trim()
              : 'CHECKOUT_FAILED';
          const isPspNotConfigured = errorCode === 'PSP_NOT_CONFIGURED';
          setState('error');
          setError({
            message: isPspNotConfigured
              ? 'Online checkout is not active yet. Request this dossier and we will confirm your request by email before any payment is arranged.'
              : errorData.error || `Checkout failed: ${response.status}`,
            code: errorCode,
            retryable: !isPspNotConfigured,
          });
          setIsLoading(false);
          return;
        }

        const data = await response.json();
        setSession({
          sessionId: data.sessionId,
          checkoutUrl: data.checkoutUrl,
          amountZar: data.amountZar,
          profile: data.profile,
        });

        // Open checkout URL in same tab (payment provider flow)
        window.location.href = data.checkoutUrl;
      } catch (err: any) {
        setState('error');
        setError({
          message: err.message || 'Checkout session creation failed. Please try again.',
          code: 'CHECKOUT_FAILED',
          retryable: true,
        });
        setIsLoading(false);
      }
    },
    [selectedProfile, erfNumber, selectedSuburb, buyerEmail]
  );

  // Step 1: Lookup erf to disambiguate before checkout
  const handleLookup = useCallback(
    async (suburbOverride?: string) => {
      const targetSuburb = suburbOverride ?? selectedSuburb;
      setState('lookup');
      setIsLoading(true);
      setError(null);

      try {
        const result = await lookupCommercialErf({
          erfNumber,
          suburb: targetSuburb,
          useResolvedApiUrl: true,
        });

        if (result.kind === 'ambiguous') {
          setState('ambiguous');
          setAmbiguousSuburbs(result.suburbs);
          setIsLoading(false);
          return;
        }

        if (result.kind === 'not_found') {
          const lookupCode =
            result.errorCode === 'ERF_NOT_FOUND_IN_SUBURB'
              ? 'ERF_NOT_FOUND_IN_SUBURB'
              : 'ERF_NOT_FOUND';
          const lookupMessage =
            lookupCode === 'ERF_NOT_FOUND_IN_SUBURB'
              ? `Erf ${erfNumber.trim()} was not found in ${targetSuburb.trim()}. Clear the suburb or check the spelling.`
              : `Erf ${erfNumber.trim()} was not found in the City of Cape Town cadastre. Check the erf number and try again.`;
          setParcelUnlockedOnError(true);
          setState('idle');
          setIsLoading(false);
          setError({
            message: lookupMessage,
            code: lookupCode,
            retryable: false,
          });
          return;
        }

        if (result.kind === 'unavailable') {
          throw new Error(result.errorMessage || `Lookup failed: ${result.status}`);
        }

        if (result.kind === 'network_error') {
          throw result.error instanceof Error
            ? result.error
            : new Error('Lookup failed. Please try again.');
        }

        if (result.kind === 'fetch_unavailable') {
          throw new Error('Lookup failed. Please try again.');
        }

        const data = result.payload;
        const resolvedSuburb = typeof data.suburb === 'string' ? data.suburb : '';
        if (resolvedSuburb && !targetSuburb) {
          setSelectedSuburb(resolvedSuburb);
        }
        // Fail closed before creating a session: the server rejects a falsy
        // buyerEmail with 400, so never spend a request on an invalid address.
        if (!buyerEmailValid) {
          setState('idle');
          setIsLoading(false);
          setError({
            message: 'Enter a valid email address so we can send your receipt and download link.',
            code: 'INVALID_BUYER_EMAIL',
            retryable: false,
          });
          buyerEmailInputRef.current?.focus();
          return;
        }
        // Lookup succeeded — proceed to checkout session
        await handleCreateSession(data, resolvedSuburb || targetSuburb);
      } catch (err: any) {
        setState('error');
        setError({
          message: err.message || 'Lookup failed. Please try again.',
          code: 'LOOKUP_FAILED',
          retryable: true,
        });
        setIsLoading(false);
      }
    },
    [erfNumber, selectedSuburb, buyerEmailValid, handleCreateSession]
  );

  // Step 3: Handle payment completion (called after return from payment provider)
  const handlePaymentComplete = useCallback((token: string, sealId: string, shortCode: string) => {
    setState('paid');
    setEntitlement({
      sealId,
      shortCode,
      entitlementToken: token,
      downloadUrl: `/api/commercial/artifacts/${sealId}/download?token=${encodeURIComponent(token)}`,
    });
    setIsLoading(false);

    onComplete?.({
      sealId,
      shortCode,
      entitlementToken: token,
      downloadUrl: `/api/commercial/artifacts/${sealId}/download?token=${encodeURIComponent(token)}`,
      buyerEmail: buyerEmailRef.current.trim() || undefined,
    });
  }, [onComplete]);

  // Step 4: Download the sealed dossier
  const handleDownload = useCallback(async () => {
    if (!entitlement) return;
    setState('downloading');
    setIsLoading(true);

    try {
      const response = await fetch(entitlement.downloadUrl);

      if (response.status === 401 || response.status === 403) {
        const errorData = await response.json().catch(() => ({}));
        setState('error');
        setError({
          message:
            errorData.code === 'TOKEN_EXPIRED'
              ? 'Your 24-hour download link has expired. Use Report Recovery to request a fresh link.'
              : 'Entitlement token expired or invalid. Please complete payment again or recover your report.',
          code: errorData.code || 'TOKEN_INVALID_OR_EXPIRED',
          retryable: true,
        });
        setIsLoading(false);
        return;
      }

      if (!response.ok) {
        throw new Error(`Download failed: ${response.status}`);
      }

      const blob = await response.blob();
      downloadBlob(blob, `capewise-dossier-${entitlement.shortCode}.pdf`);

      setState('success');
      setIsLoading(false);
    } catch (err: any) {
      setState('error');
      setError({
        message: err.message || 'Download failed. Please try again.',
        code: 'DOWNLOAD_FAILED',
        retryable: true,
      });
      setIsLoading(false);
    }
  }, [entitlement]);

  // Handle URL query params for payment completion (return from payment provider)
  useEffect(() => {
    if (!isOpen) return;
    const params = new URLSearchParams(window.location.search);
    const token = params.get('token');
    const sealId = params.get('sealId');
    const shortCode = params.get('shortCode');
    if (token && sealId && shortCode) {
      // Clean the URL
      window.history.replaceState({}, document.title, window.location.pathname);
      handlePaymentComplete(token, sealId, shortCode);
    }
  }, [isOpen, handlePaymentComplete]);

  if (!isOpen) return null;

  const selectedTier = DOSSIER_TIERS[selectedProfile];
  const effectiveUpgradeCredit =
    upgradeCreditZar > 0 && selectedProfile === 'TIER_2_FEASIBILITY'
      ? Math.min(DOSSIER_TIERS.TIER_1_FACTUAL.priceZar, upgradeCreditZar)
      : 0;
  const isTier2Upgrade = effectiveUpgradeCredit > 0;
  const displayPriceZar = isTier2Upgrade
    ? Math.max(0, selectedTier.priceZar - effectiveUpgradeCredit)
    : selectedTier.priceZar;
  const acknowledgementCopy = getDossierAcknowledgementCopy(selectedProfile);
  const isPspNotConfigured = error?.code === 'PSP_NOT_CONFIGURED';
  const pilotFallbackHref = buildPilotFallbackHref(
    erfNumber,
    selectedSuburb,
    schemeNumber,
    sectionNumber
  );
  const showTryAgainButton =
    Boolean(error?.retryable) &&
    !isPspNotConfigured &&
    Boolean(error && !INPUT_EDITABLE_ERROR_CODES.has(error.code));
  const showCheckoutForm =
    !entitlement &&
    (state === 'idle' || state === 'lookup' || state === 'session' || state === 'error');

  const modalContent = (
    <Dialog open={isOpen} onOpenChange={(open) => { if (!open) handleClose(); }}>
      <DialogContent
        size="2xl"
        hideCloseButton
        portalContainer={portalContainer}
        aria-label="Commercial Checkout"
        className="max-h-[90vh] flex flex-col overflow-hidden bg-elevated border-border-default text-fg-primary rounded-xl shadow-elevation-3 p-0 sm:p-0 gap-0"
      >
        {/* Header */}
        <div className="shrink-0 flex items-center justify-between p-4 border-b border-border-default">
          <DialogTitle className="text-lg font-semibold text-fg-primary">
            Commercial Checkout
          </DialogTitle>
          <DialogDescription className="sr-only">
            Select a feasibility dossier tier and complete secure checkout.
          </DialogDescription>
          <Button
            variant="outline"
            size="sm"
            onClick={handleClose}
            aria-label="Close checkout modal"
            className="min-h-[44px] min-w-[44px]"
          >
            <X className="w-4 h-4" />
          </Button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* State: Error alert (rendered for any non-null error, including inline validation) */}
          {error && (
            <div
              ref={alertRef}
              className={`rounded-lg p-4 border ${
                isPspNotConfigured
                  ? 'bg-state-warning-bg border-state-warning-border'
                  : 'bg-state-error/10 border-state-error/30'
              }`}
              role="alert"
            >
              <div className="flex items-start space-x-3">
                <AlertCircle
                  className={`w-5 h-5 shrink-0 ${
                    isPspNotConfigured ? 'text-state-warning' : 'text-state-error'
                  }`}
                />
                <div>
                  <h3
                    className={`text-sm font-semibold ${
                      isPspNotConfigured ? 'text-state-warning' : 'text-state-error'
                    }`}
                  >
                    {error.message}
                  </h3>
                  {isPspNotConfigured ? (
                    <a
                      href={pilotFallbackHref}
                      data-testid="checkout-psp-pilot-link"
                      className="inline-flex items-center justify-center min-h-[44px] mt-3 px-4 rounded-lg bg-primary-600 hover:bg-primary-700 text-xs font-semibold text-surface-50 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                    >
                      Request dossier on pilot form
                    </a>
                  ) : error.code === 'TOKEN_EXPIRED' || error.code === 'TOKEN_INVALID_OR_EXPIRED' ? (
                    <a
                      href={`/support/report-recovery${entitlement?.sealId ? `?sealId=${encodeURIComponent(entitlement.sealId)}&reason=TOKEN_EXPIRED` : '?reason=TOKEN_EXPIRED'}`}
                      className="inline-flex items-center min-h-[44px] mt-2 px-3 rounded-lg border border-border-control bg-muted text-xs font-semibold text-primary-600 dark:text-primary-400 hover:bg-muted/80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                    >
                      Recover expired report link
                    </a>
                  ) : showTryAgainButton ? (
                    <Button
                      variant="outline"
                      size="sm"
                      className="min-h-[44px] mt-2"
                      onClick={() => {
                        clearError();
                        if (entitlement) {
                          void handleDownload();
                        } else {
                          void handleLookup();
                        }
                      }}
                    >
                      Try again
                    </Button>
                  ) : null}
                </div>
              </div>
            </div>
          )}

          {/* State: Ambiguous erf (multiple suburbs) */}
          {state === 'ambiguous' && ambiguousSuburbs.length > 0 && (
            <div className="space-y-4">
              <p className="text-sm text-fg-primary">
                Multiple suburbs match erf <strong>{erfNumber}</strong>. Please select one:
              </p>
              <div className="flex flex-wrap gap-2">
                {ambiguousSuburbs.map((s) => (
                  <Button
                    key={s}
                    variant="outline"
                    size="sm"
                    className="min-h-[44px]"
                    onClick={() => {
                      setSelectedSuburb(s);
                      setAmbiguousSuburbs([]);
                      void handleLookup(s);
                    }}
                  >
                    {s}
                  </Button>
                ))}
              </div>
              <Button variant="outline" size="sm" className="min-h-[44px]" onClick={handleClose}>
                Cancel
              </Button>
            </div>
          )}

          {/* State: Idle / Lookup / Session / Editable Error */}
          {showCheckoutForm && (
            <div className="space-y-4">
              {/* Erf info — locked when launched from a selected map parcel, editable for guest self-serve */}
              {isParcelLocked ? (
                <div className="flex flex-wrap items-center justify-between gap-3 p-3 bg-muted rounded-lg border border-border-default">
                  <div className="flex items-center space-x-3">
                    <Building2 className="w-5 h-5 text-fg-primary shrink-0" />
                    <div>
                      <p className="text-xs text-fg-secondary">ERF Number</p>
                      <p className="text-sm font-medium text-fg-primary">{erfNumber}</p>
                    </div>
                    <p className="text-xs text-fg-secondary">{selectedSuburb}</p>
                  </div>
                  {(schemeNumber.trim() || sectionNumber.trim()) && (
                    <div
                      data-testid="checkout-unit-scope-badge"
                      className="flex flex-wrap items-center gap-2 text-xs font-mono text-fg-primary"
                    >
                      {schemeNumber.trim() && (
                        <span className="px-2 py-0.5 rounded bg-elevated border border-border-default">
                          Scheme: {schemeNumber.trim()}
                        </span>
                      )}
                      {sectionNumber.trim() && (
                        <span className="px-2 py-0.5 rounded bg-elevated border border-border-default">
                          Section: {sectionNumber.trim()}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-3 p-3 bg-muted rounded-lg border border-border-default">
                  <CoctAddressAutocompleteInput
                    id="checkout-street-address"
                    label="Search by Cape Town street address (optional)"
                    suburbHint={selectedSuburb}
                    onSelectMatch={(match) => {
                      setErfNumber(match.erfNumber);
                      setSelectedSuburb(match.suburb);
                      if (error) clearError();
                    }}
                  />
                  <div className="grid grid-cols-1 sm:grid-cols-2 items-end gap-3">
                    <div className="space-y-1">
                      <label
                        htmlFor="checkout-erf-number"
                        className="block text-xs font-medium text-fg-secondary"
                      >
                        City of Cape Town Erf Number
                      </label>
                      <input
                        type="text"
                        id="checkout-erf-number"
                        value={erfNumber}
                        onChange={(e) => {
                          setErfNumber(e.target.value);
                          if (error) clearError();
                        }}
                        required
                        aria-required="true"
                        placeholder="e.g. 1029 or 55443"
                        className="w-full min-h-[44px] px-3 rounded-lg border border-border-control bg-elevated text-fg-primary placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:outline-none"
                      />
                    </div>
                    <div className="space-y-1">
                      <label
                        htmlFor="checkout-suburb"
                        className="block text-xs font-medium text-fg-secondary"
                      >
                        Suburb (optional — prompted if multiple match)
                      </label>
                      <input
                        type="text"
                        id="checkout-suburb"
                        value={selectedSuburb}
                        onChange={(e) => {
                          setSelectedSuburb(e.target.value);
                          if (error) clearError();
                        }}
                        placeholder="e.g. Claremont or Camps Bay"
                        className="w-full min-h-[44px] px-3 rounded-lg border border-border-control bg-elevated text-fg-primary placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:outline-none"
                      />
                    </div>
                  </div>
                  {(hasUnitScopeContext || schemeNumber.trim() || sectionNumber.trim()) && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 items-end gap-3 pt-1 border-t border-border-default">
                      <div className="space-y-1">
                        <label
                          htmlFor="checkout-scheme-number"
                          className="block text-xs font-medium text-fg-secondary"
                        >
                          Sectional Scheme Number (optional)
                        </label>
                        <input
                          type="text"
                          id="checkout-scheme-number"
                          value={schemeNumber}
                          onChange={(e) => {
                            setSchemeNumber(e.target.value);
                            if (error) clearError();
                          }}
                          placeholder="e.g. SS 124/2018"
                          className="w-full min-h-[44px] px-3 rounded-lg border border-border-control bg-elevated text-fg-primary placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:outline-none"
                        />
                      </div>
                      <div className="space-y-1">
                        <label
                          htmlFor="checkout-section-number"
                          className="block text-xs font-medium text-fg-secondary"
                        >
                          Section Number (optional)
                        </label>
                        <input
                          type="text"
                          id="checkout-section-number"
                          value={sectionNumber}
                          onChange={(e) => {
                            setSectionNumber(e.target.value);
                            if (error) clearError();
                          }}
                          placeholder="e.g. 12"
                          className="w-full min-h-[44px] px-3 rounded-lg border border-border-control bg-elevated text-fg-primary placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:outline-none"
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Prior Tier 1 credit notice when upgrading an eligible parcel */}
              {isTier2Upgrade && (
                <div
                  data-testid="checkout-upgrade-credit-badge"
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-state-success/30 bg-state-success/10 px-3.5 py-2.5 text-xs"
                >
                  <div className="flex items-center gap-2 text-state-success font-semibold">
                    <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>Prior Tier 1 purchase credit applied (-R{effectiveUpgradeCredit})</span>
                  </div>
                  <span className="font-mono font-bold text-fg-primary">
                    Upgrade delta: R{displayPriceZar}{' '}
                    <span className="font-normal text-fg-secondary line-through">
                      R{selectedTier.priceZar}
                    </span>
                  </span>
                </div>
              )}

              {/* Interactive tier comparison matrix + selector */}
              <DossierTierComparisonTable
                variant="full"
                selectedProfile={selectedProfile}
                upgradeCreditZar={upgradeCreditZar}
                onSelectTier={(profile) => {
                  setSelectedProfile(profile);
                  if (error) clearError();
                }}
                privacyMode={privacyMode}
                onSelectPrivacyMode={(mode) => {
                  setPrivacyMode(mode);
                  if (error) clearError();
                }}
              />

              {/* WCLA Statutory Disclaimer when Tier 3 Liquor Siting Dossier is selected */}
              {selectedProfile === 'TIER_3_LIQUOR_SITING' && (
                <div
                  role="note"
                  data-testid="checkout-wcla-disclaimer"
                  className="p-3 rounded-lg border border-state-warning-border bg-state-warning-bg text-xs text-fg-primary leading-relaxed"
                >
                  <p className="font-semibold text-state-warning mb-1">WCLA Statutory Advisory Notice</p>
                  <p className="text-fg-secondary">{LIQUOR_STATUTORY_DISCLAIMER}</p>
                </div>
              )}

              {/* Acknowledgement gate: profile-specific dossier scope & verification notice */}
              <div className="flex items-start gap-3 p-3 rounded-lg border border-border-default bg-muted/60">
                <input
                  type="checkbox"
                  id="checkout-acknowledge"
                  checked={acknowledged}
                  onChange={(e) => setAcknowledged(e.target.checked)}
                  className="mt-1 min-h-[44px] min-w-[44px] text-primary-600 border-border-control rounded focus-visible:ring-2 focus-visible:ring-primary-500"
                  aria-label={acknowledgementCopy}
                />
                <label
                  htmlFor="checkout-acknowledge"
                  className="text-xs leading-relaxed text-fg-secondary cursor-pointer"
                >
                  {acknowledgementCopy}
                </label>
              </div>

              {/* Buyer email — required server-side (server.ts MISSING_CHECKOUT_FIELDS).
                  Without a real address every checkout POST 400'd before a
                  payment session was ever created. */}
              <div className="space-y-1.5">
                <label
                  htmlFor="checkout-buyer-email"
                  className="block text-xs font-medium text-fg-secondary"
                >
                  Email for your receipt and download link
                </label>
                <input
                  ref={buyerEmailInputRef}
                  type="email"
                  id="checkout-buyer-email"
                  value={buyerEmail}
                  onChange={(e) => {
                    setBuyerEmail(e.target.value);
                    if (error) clearError();
                  }}
                  autoComplete="email"
                  inputMode="email"
                  required
                  aria-required="true"
                  aria-invalid={
                    error?.code === 'INVALID_BUYER_EMAIL' || (buyerEmail.length > 0 && !buyerEmailValid)
                      ? true
                      : undefined
                  }
                  aria-describedby="checkout-buyer-email-help"
                  placeholder="you@example.com"
                  className={`w-full min-h-[44px] px-3 rounded-lg border ${
                    error?.code === 'INVALID_BUYER_EMAIL'
                      ? 'border-state-error'
                      : 'border-border-control'
                  } bg-muted text-fg-primary placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:outline-none`}
                />
                <p id="checkout-buyer-email-help" className="text-[11px] leading-relaxed text-fg-secondary">
                  The payment provider sends your receipt here, and your download link is valid for 24 hours.
                  {buyerEmail.length > 0 && !buyerEmailValid && (
                    <span className="block font-medium text-state-error">Enter a valid email address.</span>
                  )}
                </p>
              </div>

              {session && (
                <div className="p-3 bg-muted rounded-lg border border-border-default">
                  <p className="text-xs text-fg-secondary">Checkout Session</p>
                  <p className="text-sm font-medium text-fg-primary">
                    {session.sessionId} • R{session.amountZar}
                  </p>
                  <p className="text-xs text-fg-secondary">
                    Redirecting to payment provider for {DOSSIER_TIERS[session.profile].shortLabel}…
                  </p>
                </div>
              )}
            </div>
          )}

          {/* State: Paid (entitlement received) */}
          {state === 'paid' && entitlement && (
            <div className="space-y-4">
              <div className="flex items-center space-x-3 p-4 bg-state-success/10 border border-state-success/30 rounded-lg">
                <Check className="w-5 h-5 text-state-success shrink-0" />
                <div>
                  <h3 className="text-sm font-semibold text-state-success">Payment Complete</h3>
                  <p className="text-xs text-fg-secondary">
                    Your sealed dossier is ready for download.
                  </p>
                </div>
              </div>

              <div className="space-y-2">
                <p className="text-xs text-fg-secondary">Seal ID</p>
                <p className="text-sm font-mono text-fg-primary break-all">
                  {entitlement.sealId}
                </p>
                <p className="text-xs text-fg-secondary">Short Code</p>
                <p className="text-sm font-mono text-primary-600 dark:text-primary-400 font-bold break-all">
                  {entitlement.shortCode}
                </p>
              </div>

              <Button
                onClick={handleDownload}
                disabled={isLoading}
                className="w-full min-h-[44px] bg-state-success-solid hover:bg-state-success-solid/90 text-state-success-on-solid disabled:opacity-50"
              >
                {isLoading ? (
                  <Download className="w-4 h-4 mr-2 animate-spin" />
                ) : (
                  <Download className="w-4 h-4 mr-2" />
                )}
                Download Sealed Dossier PDF
              </Button>

              <p className="text-xs text-fg-secondary">
                Entitlement token valid for 24 hours. Share this seal code to verify:
                <span className="font-mono"> {entitlement.shortCode}</span>
              </p>
            </div>
          )}

          {/* State: Downloading */}
          {state === 'downloading' && (
            <div className="flex flex-col items-center justify-center py-8">
              <RefreshCw className="w-8 h-8 text-primary-600 dark:text-primary-400 animate-spin" />
              <p className="mt-2 text-sm text-fg-secondary">Preparing your dossier…</p>
            </div>
          )}

          {/* State: Success */}
          {state === 'success' && (
            <div className="flex flex-col items-center justify-center py-8 text-center">
              <ShieldCheck className="w-10 h-10 text-state-success" />
              <h3 className="mt-2 text-sm font-semibold text-fg-primary">
                Dossier Downloaded
              </h3>
              <p className="text-xs text-fg-secondary">
                Your sealed feasibility dossier has been saved to your downloads.
              </p>
              <Button variant="outline" onClick={handleClose} className="mt-4">
                Close
              </Button>
            </div>
          )}
        </div>

        {/* Sticky Footer */}
        <div
          data-testid="checkout-sticky-footer"
          className="shrink-0 p-4 border-t border-border-default bg-muted space-y-3"
        >
          {showCheckoutForm && (
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs text-fg-secondary">
                  {isTier2Upgrade ? 'Tier 2 upgrade delta' : 'Selected dossier'}
                </p>
                <p
                  data-testid="checkout-selected-tier-price"
                  className="text-sm font-semibold text-fg-primary flex flex-wrap items-center gap-2"
                >
                  {isTier2Upgrade ? (
                    <>
                      <span>Tier 2 Upgrade (R{displayPriceZar})</span>
                      <span className="text-xs font-mono font-normal text-fg-secondary line-through">
                        R{selectedTier.priceZar}
                      </span>
                      <span className="rounded-full bg-state-success/15 px-2 py-0.5 text-[11px] font-semibold text-state-success">
                        -R{effectiveUpgradeCredit} Tier 1 credit
                      </span>
                      <span className="text-xs font-normal text-fg-secondary">
                        • {DOSSIER_PRIVACY_MODES[privacyMode].shortLabel}
                      </span>
                    </>
                  ) : (
                    <>
                      {selectedTier.shortLabel} • {DOSSIER_PRIVACY_MODES[privacyMode].shortLabel}
                    </>
                  )}
                </p>
              </div>
              <Button
                onClick={() => {
                  void handleLookup();
                }}
                disabled={isLoading || !acknowledged || !buyerEmailValid || !erfNumberValid}
                className="w-full sm:w-auto min-h-[44px] disabled:opacity-50"
              >
                {isLoading ? (
                  <Clock className="w-4 h-4 mr-2 animate-spin" />
                ) : (
                  <CreditCard className="w-4 h-4 mr-2" />
                )}
                {state === 'session' ? 'Redirecting to payment…' : 'Create Checkout Session'}
              </Button>
            </div>
          )}
          <p className="text-xs text-fg-secondary">
            Payments processed through secure gateway. Entitlement tokens expire after 24 hours.
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );

  return modalContent;
};
