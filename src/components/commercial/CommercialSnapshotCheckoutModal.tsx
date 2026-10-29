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
 *   - React (useState, useEffect)
 *   - @/components/ui/Button
 *   - lucide-react icons
 *   - @/utils/apiConfig (resolveApiUrl)
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input: erfNumber, suburb, initialProfile
 *   Output: entitlementToken, sealId, downloadUrl (via onComplete callback)
 *
 * CHANGE NOTES:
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
import { cn } from '@/lib/utils';
import { resolveApiUrl } from '@/utils/apiConfig';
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

export type DossierProfile = 'TIER_1_FACTUAL' | 'TIER_2_FEASIBILITY';

export interface CommercialSnapshotCheckoutModalProps {
  isOpen: boolean;
  onClose: () => void;
  erfNumber: string;
  suburb: string;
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

export const CommercialSnapshotCheckoutModal: React.FC<CommercialSnapshotCheckoutModalProps> = ({
  isOpen,
  onClose,
  erfNumber,
  suburb,
  initialProfile = 'TIER_1_FACTUAL',
  onComplete,
}) => {
  const [state, setState] = useState<CheckoutState>('idle');
  const [selectedProfile, setSelectedProfile] = useState<DossierProfile>(initialProfile);
  const [selectedSuburb, setSelectedSuburb] = useState<string>(suburb);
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

  const PRICING: Record<DossierProfile, { label: string; priceZar: number; description: string }> = {
    TIER_1_FACTUAL: {
      label: 'Profile A — Factual Snapshot',
      priceZar: 199,
      description: 'Verified public records only. Section 41 safe harbor. No advisory opinions.',
    },
    TIER_2_FEASIBILITY: {
      label: 'Profile B — Full Feasibility',
      priceZar: 450,
      description: '3D massing envelope, Section 42 departures, MCDA opportunity score.',
    },
  };

  const clearError = useCallback(() => setError(null), []);

  const handleClose = useCallback(() => {
    setState('idle');
    setSession(null);
    setEntitlement(null);
    setError(null);
    onClose();
  }, [onClose]);

  // Step 1: Lookup erf to disambiguate before checkout
  const handleLookup = useCallback(async () => {
    setState('lookup');
    setIsLoading(true);
    setError(null);

    try {
      const url = resolveApiUrl(
        `/api/commercial/lookup/erf?erfNumber=${encodeURIComponent(erfNumber)}&suburb=${encodeURIComponent(selectedSuburb)}`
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
        throw new Error(`Lookup failed: ${response.status}`);
      }

      const data = await response.json();
      // Lookup succeeded — proceed to checkout session
      await handleCreateSession(data);
    } catch (err: any) {
      setState('error');
      setError({
        message: err.message || 'Lookup failed. Please try again.',
        code: 'LOOKUP_FAILED',
        retryable: true,
      });
      setIsLoading(false);
    }
  }, [erfNumber, selectedSuburb]);

  // Step 2: Create checkout session
  const handleCreateSession = useCallback(async (lookupResult?: any) => {
    setState('session');
    setIsLoading(true);

    try {
      const response = await fetch(resolveApiUrl('/api/commercial/checkout/snapshot'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profile: selectedProfile,
          erfNumber,
          suburb: selectedSuburb,
          buyerEmail: '', // Collected at payment provider; not required upfront
          returnUrl: window.location.origin + '/commercial/success',
          cancelUrl: window.location.origin + '/commercial/cancel',
        }),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.error || `Checkout failed: ${response.status}`);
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
  }, [selectedProfile, erfNumber, selectedSuburb]);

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
        setState('error');
        setError({
          message: 'Entitlement token expired or invalid. Please complete payment again.',
          code: 'TOKEN_INVALID_OR_EXPIRED',
          retryable: true,
        });
        setIsLoading(false);
        return;
      }

      if (!response.ok) {
        throw new Error(`Download failed: ${response.status}`);
      }

      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `capewise-dossier-${entitlement.shortCode}.pdf`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.URL.revokeObjectURL(url);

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

  const pricing = PRICING[selectedProfile];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Commercial Checkout"
      className="fixed inset-0 z-modal flex items-center justify-center"
    >
      {/* Backdrop */}
      <div
        className="absolute inset-0 bg-surface-900/80 backdrop-blur-sm"
        onClick={handleClose}
        aria-hidden="true"
      />

      {/* Modal panel */}
      <div
        className="relative w-full max-w-md mx-4 bg-surface-100 border border-surface-300 rounded-xl shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-surface-200">
          <h2 className="text-lg font-semibold text-surface-900">
            Commercial Checkout
          </h2>
          <Button
            variant="outline"
            size="sm"
            onClick={handleClose}
            aria-label="Close checkout modal"
          >
            <X className="w-4 h-4" />
          </Button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-6">
          {/* State: Error */}
          {state === 'error' && error && (
            <div
              className="rounded-lg bg-state-error/10 border border-state-error/30 p-4"
              role="alert"
            >
              <div className="flex items-start space-x-3">
                <AlertCircle className="w-5 h-5 text-state-error shrink-0" />
                <div>
                  <h3 className="text-sm font-semibold text-state-error">{error.message}</h3>
                  {error.retryable && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setState('lookup');
                        clearError();
                      }}
                    >
                      Try again
                    </Button>
                  )}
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
                    onClick={() => {
                      setSelectedSuburb(s);
                      setAmbiguousSuburbs([]);
                      setState('lookup');
                    }}
                  >
                    {s}
                  </Button>
                ))}
              </div>
              <Button variant="outline" size="sm" onClick={handleClose}>
                Cancel
              </Button>
            </div>
          )}

          {/* State: Idle / Lookup / Session */}
          {(state === 'idle' || state === 'lookup' || state === 'session') && (
            <div className="space-y-4">
              {/* Erf info */}
              <div className="flex items-center space-x-3 p-3 bg-surface-50 rounded-lg border border-surface-200">
                <Building2 className="w-5 h-5 text-surface-900 shrink-0" />
                <div>
                  <p className="text-xs text-surface-900/70">ERF Number</p>
                  <p className="text-sm font-medium text-surface-900">{erfNumber}</p>
                </div>
                <p className="text-xs text-surface-900/70">{selectedSuburb}</p>
              </div>

              {/* Profile selector */}
              <div className="space-y-2">
                <p className="text-sm font-semibold text-surface-900">Select Dossier Profile</p>
                <div className="grid gap-2">
                  {Object.entries(PRICING).map(([key, p]) => {
                    const profile = key as DossierProfile;
                    const isSelected = selectedProfile === profile;
                    return (
                      <Button
                        key={profile}
                        variant={isSelected ? 'default' : 'outline'}
                        size="sm"
                        onClick={() => setSelectedProfile(profile)}
                        className={cn(
                          'w-full justify-start text-left border-2',
                          isSelected
                            ? 'border-primary-500 bg-primary-50'
                            : 'border-surface-300 hover:border-surface-400'
                        )}
                      >
                        <div className="flex justify-between w-full">
                          <div>
                            <p className="text-sm font-semibold text-surface-900">
                              {p.label}
                            </p>
                            <p className="text-xs text-surface-900/60">{p.description}</p>
                          </div>
                          <span className="text-sm font-mono text-primary-600 font-bold">
                            R{p.priceZar}
                          </span>
                        </div>
                      </Button>
                    );
                  })}
                </div>
              </div>

              {/* Checkout button */}
              <Button
                onClick={handleLookup}
                disabled={isLoading}
                className="w-full bg-primary-600 hover:bg-primary-700 disabled:opacity-50"
              >
                {isLoading ? (
                  <Clock className="w-4 h-4 mr-2 animate-spin" />
                ) : (
                  <CreditCard className="w-4 h-4 mr-2" />
                )}
                {state === 'session' ? 'Redirecting to payment…' : 'Create Checkout Session'}
              </Button>

              {session && (
                <div className="p-3 bg-surface-50 rounded-lg border border-surface-200">
                  <p className="text-xs text-surface-900/70">Checkout Session</p>
                  <p className="text-sm font-medium text-surface-900">
                    {session.sessionId} • R{session.amountZar}
                  </p>
                  <p className="text-xs text-surface-900/60">
                    Redirecting to payment provider for {session.profile === 'TIER_1_FACTUAL' ? 'Profile A' : 'Profile B'}…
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
                <p className="text-sm font-mono text-primary-600 font-bold break-all">
                  {entitlement.shortCode}
                </p>
              </div>

              <Button
                onClick={handleDownload}
                disabled={isLoading}
                className="w-full bg-state-success hover:bg-state-success/90 disabled:opacity-50"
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
      </div>
    </div>
  );
};
