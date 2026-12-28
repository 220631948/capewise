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
import { downloadBlob } from '@/utils/blobDownload';
import {
  DOSSIER_TIERS,
  DossierTierComparisonTable,
  type DossierProfile,
} from '@/components/commercial/DossierTierComparisonTable';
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
  /** Optional 26-character SG parcel code when launched from a resolved parcel. */
  sg26?: string;
  /** Signed-in account email, when one exists. Optional: guests supply their own. */
  user?: { email?: string | null } | null;
  initialProfile?: DossierProfile;
  onComplete?: (result: {
    sealId: string;
    shortCode: string;
    entitlementToken: string;
    downloadUrl: string;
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

export function getDossierAcknowledgementCopy(profile: DossierProfile): string {
  const tier = DOSSIER_TIERS[profile];
  if (profile === 'TIER_2_FEASIBILITY') {
    return `I acknowledge that ${tier.title} (${tier.shortLabel}) is a mathematical pre-feasibility screening based on indicative municipal data and requires independent verification by a registered town planner, architect, or conveyancer before relying on it for development or investment decisions.`;
  }
  return `I acknowledge that ${tier.title} (${tier.shortLabel}) is an indicative cadastral and municipal valuation record compiled from public City of Cape Town data and should be verified against the official Deeds Office and Surveyor-General records.`;
}

interface UpgradeQuoteState {
  eligible: boolean;
  amountZar: number;
  priorPaidAmountZar: number;
  upgradeFromOrderId: string | null;
  activeReservation: {
    reference: string;
    checkoutUrl: string | null;
    sessionId: string | null;
    expiresAt: string;
  } | null;
}

export const CommercialSnapshotCheckoutModal: React.FC<CommercialSnapshotCheckoutModalProps> = ({
  isOpen,
  onClose,
  user,
  erfNumber: initialErfNumber,
  suburb,
  sg26,
  initialProfile = 'TIER_1_FACTUAL',
  onComplete,
}) => {
  const [parcelUnlockedOnError, setParcelUnlockedOnError] = useState(false);
  const isParcelLocked = initialErfNumber.trim().length > 0 && !parcelUnlockedOnError;
  const [state, setState] = useState<CheckoutState>('idle');
  const [erfNumber, setErfNumber] = useState<string>(initialErfNumber);
  const [buyerEmail, setBuyerEmail] = useState<string>('');
  const [selectedProfile, setSelectedProfile] = useState<DossierProfile>(initialProfile);
  const [selectedSuburb, setSelectedSuburb] = useState<string>(suburb);
  const [ambiguousSuburbs, setAmbiguousSuburbs] = useState<string[]>([]);
  const [session, setSession] = useState<{
    sessionId: string;
    checkoutUrl: string;
    amountZar: number;
    profile: DossierProfile;
    isUpgrade?: boolean;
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
  const [upgradeQuote, setUpgradeQuote] = useState<UpgradeQuoteState | null>(null);
  const [isCancellingReservation, setIsCancellingReservation] = useState(false);
  const buyerEmailInputRef = React.useRef<HTMLInputElement>(null);

  useEffect(() => {
    setErfNumber(initialErfNumber);
    setSelectedProfile(initialProfile);
    setSelectedSuburb(suburb);
    setParcelUnlockedOnError(false);
  }, [initialErfNumber, initialProfile, suburb, isOpen]);

  // Prefill the buyer email from the signed-in account when the modal opens.
  // Guests see an empty field and must supply one; it is required server-side.
  const buyerEmailRef = React.useRef(buyerEmail);
  buyerEmailRef.current = buyerEmail;
  const sg26Ref = React.useRef(sg26);
  sg26Ref.current = sg26;
  useEffect(() => {
    if (!isOpen || !user?.email || buyerEmailRef.current) return;
    setBuyerEmail(user.email);
  }, [isOpen, user?.email]);

  // Buyer email is required by the server (server.ts MISSING_CHECKOUT_FIELDS guard).
  // Prefill from the signed-in account when one exists; guests type their own.
  // A valid email is also required by the PSP session, so validate before enabling the CTA.
  const buyerEmailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(buyerEmail.trim());
  const erfNumberValid = erfNumber.trim().length > 0;

  // Query server-computed Tier 1 -> Tier 2 upgrade quote & active reservation status
  useEffect(() => {
    if (!isOpen || selectedProfile !== 'TIER_2_FEASIBILITY' || !buyerEmailValid || (!sg26 && !erfNumberValid)) {
      setUpgradeQuote(null);
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const resp = await fetch(resolveApiUrl('/api/commercial/checkout/quote'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            profile: 'TIER_2_FEASIBILITY',
            sg26: sg26 || undefined,
            erfNumber: erfNumber.trim() || undefined,
            suburb: selectedSuburb.trim() || undefined,
            buyerEmail: buyerEmail.trim(),
          }),
        });
        if (!resp.ok) {
          if (!controller.signal.aborted) setUpgradeQuote(null);
          return;
        }
        const data = await resp.json();
        if (controller.signal.aborted) return;
        if (data && typeof data === 'object' && data.eligible) {
          setUpgradeQuote({
            eligible: true,
            amountZar: typeof data.amountZar === 'number' ? data.amountZar : 251,
            priorPaidAmountZar: typeof data.priorPaidAmountZar === 'number' ? data.priorPaidAmountZar : 199,
            upgradeFromOrderId: typeof data.upgradeFromOrderId === 'string' ? data.upgradeFromOrderId : null,
            activeReservation:
              data.activeReservation &&
              typeof data.activeReservation === 'object' &&
              typeof data.activeReservation.reference === 'string'
                ? {
                    reference: data.activeReservation.reference,
                    checkoutUrl:
                      typeof data.activeReservation.checkoutUrl === 'string'
                        ? data.activeReservation.checkoutUrl
                        : null,
                    sessionId:
                      typeof data.activeReservation.sessionId === 'string'
                        ? data.activeReservation.sessionId
                        : null,
                    expiresAt: String(data.activeReservation.expiresAt || ''),
                  }
                : null,
          });
        } else {
          setUpgradeQuote(null);
        }
      } catch {
        if (!controller.signal.aborted) setUpgradeQuote(null);
      }
    }, 300);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [isOpen, selectedProfile, buyerEmailValid, erfNumberValid, sg26, erfNumber, selectedSuburb, buyerEmail]);

  const handleCancelPendingReservation = useCallback(async () => {
    const reference = upgradeQuote?.activeReservation?.reference;
    if (!reference) return;
    setIsCancellingReservation(true);
    setError(null);
    try {
      const resp = await fetch(resolveApiUrl('/api/commercial/checkout/cancel'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reference }),
      });
      if (!resp.ok) {
        const errData = await resp.json().catch(() => ({}));
        throw new Error(errData.error || `Failed to cancel pending session: ${resp.status}`);
      }
      setUpgradeQuote((prev) => (prev ? { ...prev, activeReservation: null } : null));
    } catch (err: unknown) {
      setError({
        message:
          err instanceof Error && err.message
            ? err.message
            : 'Could not cancel the pending checkout session. Please try again.',
        code: 'CANCEL_RESERVATION_FAILED',
        retryable: true,
      });
    } finally {
      setIsCancellingReservation(false);
    }
  }, [upgradeQuote?.activeReservation?.reference]);
  const clearError = useCallback(() => {
    setError(null);
    setState((prev) => (prev === 'error' ? 'idle' : prev));
  }, []);

  const handleClose = useCallback(() => {
    setState('idle');
    setSelectedProfile(initialProfile);
    setBuyerEmail('');
    setParcelUnlockedOnError(false);
    setIsLoading(false);
    setSession(null);
    setEntitlement(null);
    setUpgradeQuote(null);
    setError(null);
    onClose();
  }, [initialProfile, onClose]);

  // Step 2: Create checkout session (defined before handleLookup so dependency closure stays fresh)
  const handleCreateSession = useCallback(
    async (lookupResult?: any, suburbOverride?: string) => {
      const targetSuburb = suburbOverride || lookupResult?.suburb || selectedSuburb;
      const resolvedErf = lookupResult?.erfNumber || erfNumber.trim();
      setState('session');
      setIsLoading(true);

      try {
        const cancelQuery = new URLSearchParams({
          erfNumber: resolvedErf,
          profile: selectedProfile,
          ...(targetSuburb ? { suburb: targetSuburb } : {}),
        }).toString();

        const response = await fetch(resolveApiUrl('/api/commercial/checkout/snapshot'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            profile: selectedProfile,
            erfNumber: resolvedErf,
            suburb: targetSuburb,
            sg26: lookupResult?.sg26Code || sg26Ref.current,
            buyerEmail: buyerEmail.trim(),
            returnUrl: window.location.origin + '/commercial/success',
            cancelUrl: window.location.origin + `/commercial/cancel?${cancelQuery}`,
          }),
        });

        if (!response.ok) {
          const errorData = await response.json().catch(() => ({}));
          if (response.status === 409 && errorData.code === 'UPGRADE_RESERVATION_ACTIVE') {
            setUpgradeQuote((prev) => ({
              eligible: true,
              amountZar: prev?.amountZar ?? 251,
              priorPaidAmountZar: prev?.priorPaidAmountZar ?? 199,
              upgradeFromOrderId: prev?.upgradeFromOrderId ?? null,
              activeReservation: {
                reference: String(errorData.reference || ''),
                checkoutUrl: typeof errorData.checkoutUrl === 'string' ? errorData.checkoutUrl : null,
                sessionId: null,
                expiresAt: String(errorData.reservationExpiresAt || ''),
              },
            }));
            setState('idle');
            setIsLoading(false);
            setError({
              message:
                errorData.error ||
                'An upgrade checkout session is already pending for this parcel. Complete or cancel the open session to continue.',
              code: 'UPGRADE_RESERVATION_ACTIVE',
              retryable: false,
            });
            return;
          }
          throw new Error(errorData.error || `Checkout failed: ${response.status}`);
        }

        const data = await response.json();
        setSession({
          sessionId: data.sessionId,
          checkoutUrl: data.checkoutUrl,
          amountZar: data.amountZar,
          profile: data.profile,
          isUpgrade: Boolean(data.isUpgrade),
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
        const url = resolveApiUrl(
          `/api/commercial/lookup/erf?erfNumber=${encodeURIComponent(erfNumber.trim())}&suburb=${encodeURIComponent(targetSuburb.trim())}`
        );
        const response = await fetch(url);

        if (response.status === 409) {
          const data = await response.json();
          setState('ambiguous');
          setAmbiguousSuburbs(data.suburbs || []);
          setIsLoading(false);
          return;
        }

        if (!response.ok) {
          const errorData = await response.json().catch(() => ({}));
          if (response.status === 404) {
            const lookupCode =
              errorData.code === 'ERF_NOT_FOUND_IN_SUBURB'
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
          throw new Error(errorData.error || `Lookup failed: ${response.status}`);
        }

        const data = await response.json();
        if (data?.suburb && !targetSuburb) {
          setSelectedSuburb(data.suburb);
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
        await handleCreateSession(data, data?.suburb || targetSuburb);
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

  const acknowledgementCopy = getDossierAcknowledgementCopy(selectedProfile);
  const showTryAgainButton =
    Boolean(error?.retryable) &&
    Boolean(error && !INPUT_EDITABLE_ERROR_CODES.has(error.code));
  const showCheckoutForm =
    !entitlement &&
    (state === 'idle' || state === 'lookup' || state === 'session' || state === 'error');

  const modalContent = (
    <Dialog open={isOpen} onOpenChange={(open) => { if (!open) handleClose(); }}>
      <DialogContent
        size="2xl"
        hideCloseButton
        aria-label="Commercial Checkout"
        className="max-h-[90vh] flex flex-col overflow-hidden bg-surface-100 border-surface-300 rounded-xl shadow-2xl p-0 gap-0"
      >
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-surface-200">
          <DialogTitle className="text-lg font-semibold text-surface-900">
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
              className="rounded-lg bg-state-error/10 border border-state-error/30 p-4"
              role="alert"
            >
              <div className="flex items-start space-x-3">
                <AlertCircle className="w-5 h-5 text-state-error shrink-0" />
                <div>
                  <h3 className="text-sm font-semibold text-state-error">{error.message}</h3>
                  {error.code === 'TOKEN_EXPIRED' || error.code === 'TOKEN_INVALID_OR_EXPIRED' ? (
                    <a
                      href={`/support/report-recovery${entitlement?.sealId ? `?sealId=${encodeURIComponent(entitlement.sealId)}&reason=TOKEN_EXPIRED` : '?reason=TOKEN_EXPIRED'}`}
                      className="inline-flex items-center min-h-[44px] mt-2 px-3 rounded-lg border border-surface-300 bg-surface-50 text-xs font-semibold text-primary-600 hover:bg-surface-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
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
              <p className="text-sm text-surface-900">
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
                <div className="flex items-center space-x-3 p-3 bg-surface-50 rounded-lg border border-surface-200">
                  <Building2 className="w-5 h-5 text-surface-900 shrink-0" />
                  <div>
                    <p className="text-xs text-surface-900/70">ERF Number</p>
                    <p className="text-sm font-medium text-surface-900">{erfNumber}</p>
                  </div>
                  <p className="text-xs text-surface-900/70">{selectedSuburb}</p>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 bg-surface-50 rounded-lg border border-surface-200">
                  <div className="space-y-1">
                    <label
                      htmlFor="checkout-erf-number"
                      className="text-xs font-medium text-fg-secondary"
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
                      className="w-full min-h-[44px] px-3 rounded-lg border border-border-control bg-surface-100 text-surface-900 placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label
                      htmlFor="checkout-suburb"
                      className="text-xs font-medium text-fg-secondary"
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
                      className="w-full min-h-[44px] px-3 rounded-lg border border-border-control bg-surface-100 text-surface-900 placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:outline-none"
                    />
                  </div>
                </div>
              )}

              {/* Interactive tier comparison matrix + selector */}
              <DossierTierComparisonTable
                variant="full"
                selectedProfile={selectedProfile}
                tier2PriceOverrideZar={upgradeQuote?.eligible ? upgradeQuote.amountZar : null}
                onSelectTier={(profile) => {
                  setSelectedProfile(profile);
                  if (error) clearError();
                }}
              />

              {/* Tier 1 upgrade credit & active reservation notice */}
              {selectedProfile === 'TIER_2_FEASIBILITY' && upgradeQuote?.eligible && (
                <div
                  className={`rounded-lg border p-3 text-xs space-y-2 ${
                    upgradeQuote.activeReservation
                      ? 'bg-state-warning-bg border-state-warning-border text-state-warning'
                      : 'bg-state-success/10 border-state-success/30 text-state-success'
                  }`}
                  role="status"
                  data-testid="snapshot-upgrade-credit-banner"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="font-bold">
                        {upgradeQuote.activeReservation
                          ? `Pending Tier 2 upgrade session active (R${upgradeQuote.amountZar})`
                          : `Tier 1 credit applied — Upgrade to Tier 2 for R${upgradeQuote.amountZar}`}
                      </p>
                      <p className="text-[11px]">
                        {upgradeQuote.activeReservation
                          ? `Your R${upgradeQuote.priorPaidAmountZar} Tier 1 credit is currently reserved. Resume the open PayFast checkout or cancel it to start a fresh session.`
                          : `Your prior R${upgradeQuote.priorPaidAmountZar} Tier 1 purchase for this parcel reduces Tier 2 from R450 to R${upgradeQuote.amountZar}.`}
                      </p>
                    </div>
                    {upgradeQuote.activeReservation && (
                      <div className="flex items-center gap-2">
                        {upgradeQuote.activeReservation.checkoutUrl && (
                          <Button
                            variant="primary"
                            size="sm"
                            className="min-h-[36px]"
                            onClick={() => {
                              if (upgradeQuote.activeReservation?.checkoutUrl) {
                                window.location.href = upgradeQuote.activeReservation.checkoutUrl;
                              }
                            }}
                          >
                            Resume pending checkout
                          </Button>
                        )}
                        <Button
                          variant="outline"
                          size="sm"
                          className="min-h-[36px]"
                          disabled={isCancellingReservation}
                          onClick={() => {
                            void handleCancelPendingReservation();
                          }}
                        >
                          {isCancellingReservation ? 'Cancelling…' : 'Cancel pending session'}
                        </Button>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Acknowledgement gate: profile-specific dossier scope & verification notice */}
              <div className="flex items-start gap-3 p-3 rounded-lg border border-border-default bg-elevated/50">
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
                  className="text-xs font-medium text-fg-secondary"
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
                  } bg-surface-50 text-surface-900 placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:outline-none`}
                />
                <p id="checkout-buyer-email-help" className="text-[11px] leading-relaxed text-fg-secondary">
                  The payment provider sends your receipt here, and your download link is valid for 24 hours.
                  {buyerEmail.length > 0 && !buyerEmailValid && (
                    <span className="block font-medium text-state-error">Enter a valid email address.</span>
                  )}
                </p>
              </div>

              {/* Checkout button */}
              <Button
                onClick={() => {
                  void handleLookup();
                }}
                disabled={isLoading || !acknowledged || !buyerEmailValid || !erfNumberValid}
                className="w-full min-h-[44px] bg-primary-600 hover:bg-primary-700 disabled:opacity-50"
              >
                {isLoading ? (
                  <Clock className="w-4 h-4 mr-2 animate-spin" />
                ) : (
                  <CreditCard className="w-4 h-4 mr-2" />
                )}
                {state === 'session'
                  ? 'Redirecting to payment…'
                  : selectedProfile === 'TIER_2_FEASIBILITY' && upgradeQuote?.eligible
                    ? `Create Checkout Session (R${upgradeQuote.amountZar} Upgrade)`
                    : 'Create Checkout Session'}
              </Button>

              {session && (
                <div className="p-3 bg-surface-50 rounded-lg border border-surface-200">
                  <p className="text-xs text-surface-900/70">Checkout Session</p>
                  <p className="text-sm font-medium text-surface-900">
                    {session.sessionId} • R{session.amountZar}
                  </p>
                  <p className="text-xs text-surface-900/60">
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
                  <p className="text-xs text-state-success/70">
                    Your sealed dossier is ready for download.
                  </p>
                </div>
              </div>

              <div className="space-y-2">
                <p className="text-xs text-surface-900/70">Seal ID</p>
                <p className="text-sm font-mono text-surface-900 break-all">
                  {entitlement.sealId}
                </p>
                <p className="text-xs text-surface-900/70">Short Code</p>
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

              <p className="text-xs text-surface-900/60">
                Entitlement token valid for 24 hours. Share this seal code to verify:
                <span className="font-mono">{entitlement.shortCode}</span>
              </p>
            </div>
          )}

          {/* State: Downloading */}
          {state === 'downloading' && (
            <div className="flex flex-col items-center justify-center py-8">
              <RefreshCw className="w-8 h-8 text-primary-600 animate-spin" />
              <p className="mt-2 text-sm text-surface-900/70">Preparing your dossier…</p>
            </div>
          )}

          {/* State: Success */}
          {state === 'success' && (
            <div className="flex flex-col items-center justify-center py-8 text-center">
              <ShieldCheck className="w-10 h-10 text-state-success" />
              <h3 className="mt-2 text-sm font-semibold text-surface-900">
                Dossier Downloaded
              </h3>
              <p className="text-xs text-surface-900/60">
                Your sealed feasibility dossier has been saved to your downloads.
              </p>
              <Button variant="outline" onClick={handleClose}>
                Close
              </Button>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-surface-200 bg-surface-50">
          <p className="text-xs text-surface-900/50">
            Payments processed through secure gateway. Entitlement tokens expire after 24 hours.
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );

  return modalContent;
};
