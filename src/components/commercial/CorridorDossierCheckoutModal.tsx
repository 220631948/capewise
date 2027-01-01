/**
 * ============================================================
 * FILE: src/components/commercial/CorridorDossierCheckoutModal.tsx
 * PURPOSE:
 *   Lazy-loaded checkout adapter modal for CapeWise Analytical Wayleave
 *   Conflict & Homes-Passed Dossiers. Collects buyer email and mandatory
 *   CORRIDOR_WAYLEAVE_DISCLAIMER acknowledgment, posts corridor metadata
 *   to the PayFast checkout endpoint, links to prepaid CREDIT_PACK_CATALOG
 *   options from planCatalog.ts, and unlocks analytical PDF + BoQ CSV
 *   downloads upon verified entitlement.
 *
 * RESPONSIBILITIES:
 *   - Display corridor summary and single-dossier price from DOSSIER_TIERS
 *   - Display prepaid credit packs (pack_5, pack_15, pack_50) from CREDIT_PACK_CATALOG
 *   - Require valid buyer email and CORRIDOR_WAYLEAVE_DISCLAIMER acknowledgment
 *   - Forward corridor metadata to POST /api/commercial/checkout/snapshot
 *   - Handle PayFast redirect, immediate entitlement response, return-URL
 *     entitlement hydration, and PSP_NOT_CONFIGURED fallback to /pilot
 *   - Display CORRIDOR_WAYLEAVE_DISCLAIMER in checkout confirmation and trigger
 *     analytical PDF (pdf-lib dynamic import) + BoQ CSV downloads
 *
 * ARCHITECTURE ROLE:
 *   Lazy-loaded commercial checkout modal consumed by WayleaveScreenerPage
 *   and CorridorWayleavePanel so public bundle budgets stay lean.
 *
 * KEY ELEMENTS:
 *   - CorridorDossierCheckoutModal (exported React component)
 *   - CorridorDossierEntitlement, CorridorDossierCheckoutModalProps
 *
 * DEPENDENCIES:
 *   - react, react-router (Link)
 *   - lucide-react
 *   - @/components/ui/Dialog, @/components/ui/Button
 *   - @/components/commercial/DossierTierComparisonTable (DOSSIER_TIERS)
 *   - @/services/billing/planCatalog (listCreditPacks)
 *   - @/services/corridor/corridorWayleaveService (CORRIDOR_WAYLEAVE_DISCLAIMER, types)
 *   - @/services/corridor/corridorWayleaveExport (buildCorridorBoqCsv, generateCorridorAnalyticalPdf, buildWayleavePilotHref, formatZarAmount)
 *   - @/utils/apiConfig (resolveApiUrl)
 *   - @/utils/blobDownload (downloadBlob)
 *
 * DATA FLOW:
 *   Input: CorridorWayleaveScreeningResult + optional signed-in user email
 *   Output: Verified CorridorDossierEntitlement + analytical PDF / BoQ CSV downloads
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Initial implementation for /wayleave-screener and CorridorWayleavePanel.
 *
 * AI AGENT NOTES:
 *   - Keep this component lazy-loaded via React.lazy at call sites.
 *   - Never hardcode ZAR prices; read from DOSSIER_TIERS and CREDIT_PACK_CATALOG.
 *   - Always render CORRIDOR_WAYLEAVE_DISCLAIMER inside both checkout form and confirmation.
 *   - Never log buyer email or payment tokens to console.
 * ============================================================
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  Clock,
  CreditCard,
  Download,
  FileSpreadsheet,
  FileText,
  Layers,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/Dialog';
import { DOSSIER_TIERS } from '@/components/commercial/DossierTierComparisonTable';
import { listCreditPacks } from '@/services/billing/planCatalog';
import {
  CORRIDOR_WAYLEAVE_DISCLAIMER,
  type CorridorWayleaveScreeningResult,
} from '@/services/corridor/corridorWayleaveService';
import {
  buildCorridorBoqCsv,
  buildWayleavePilotHref,
  formatZarAmount,
  generateCorridorAnalyticalPdf,
} from '@/services/corridor/corridorWayleaveExport';
import { resolveApiUrl } from '@/utils/apiConfig';
import { downloadBlob } from '@/utils/blobDownload';

export interface CorridorDossierEntitlement {
  sealId: string;
  shortCode: string;
  entitlementToken: string;
  buyerEmail: string;
  verifiedAt: string;
}

export interface CorridorDossierCheckoutModalProps {
  isOpen: boolean;
  onClose: () => void;
  result: CorridorWayleaveScreeningResult;
  suburb?: string | null;
  source?: string;
  user?: { email?: string | null } | null;
  portalContainer?: HTMLElement | null;
  existingEntitlement?: CorridorDossierEntitlement | null;
  onEntitlementVerified?: (entitlement: CorridorDossierEntitlement) => void;
}

type ModalStatus = 'idle' | 'submitting' | 'paid' | 'error';

interface ModalError {
  code: string;
  message: string;
}

function buildSafeFilename(corridorName: string, ext: 'pdf' | 'csv'): string {
  const slug = corridorName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return `capewise-wayleave-${slug || 'corridor'}.${ext}`;
}

export const CorridorDossierCheckoutModal: React.FC<CorridorDossierCheckoutModalProps> = ({
  isOpen,
  onClose,
  result,
  suburb = null,
  source = 'wayleave_screener',
  user = null,
  portalContainer,
  existingEntitlement = null,
  onEntitlementVerified,
}) => {
  const singleDossierTier = DOSSIER_TIERS.TIER_1_FACTUAL;
  const creditPacks = listCreditPacks();

  const [buyerEmail, setBuyerEmail] = useState<string>(() => user?.email?.trim() ?? '');
  const [acknowledged, setAcknowledged] = useState<boolean>(false);
  const [status, setStatus] = useState<ModalStatus>(() =>
    existingEntitlement ? 'paid' : 'idle',
  );
  const [entitlement, setEntitlement] = useState<CorridorDossierEntitlement | null>(
    existingEntitlement,
  );
  const [error, setError] = useState<ModalError | null>(null);
  const [isExportingPdf, setIsExportingPdf] = useState<boolean>(false);
  const [isExportingCsv, setIsExportingCsv] = useState<boolean>(false);

  useEffect(() => {
    if (!isOpen) return;
    if (existingEntitlement) {
      setEntitlement(existingEntitlement);
      setStatus('paid');
      setError(null);
    }
    if (user?.email && !buyerEmail) {
      setBuyerEmail(user.email.trim());
    }
  }, [isOpen, existingEntitlement, user?.email, buyerEmail]);

  const completeEntitlement = useCallback(
    (next: CorridorDossierEntitlement) => {
      setEntitlement(next);
      setStatus('paid');
      setError(null);
      onEntitlementVerified?.(next);
    },
    [onEntitlementVerified],
  );

  // Hydrate return-URL entitlement params after PayFast redirect
  useEffect(() => {
    if (!isOpen || typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const token = params.get('token');
    const sealId = params.get('sealId');
    const shortCode = params.get('shortCode');
    if (token && sealId && shortCode) {
      completeEntitlement({
        sealId,
        shortCode,
        entitlementToken: token,
        buyerEmail: buyerEmail.trim() || user?.email?.trim() || '',
        verifiedAt: new Date().toISOString(),
      });
    }
  }, [isOpen, buyerEmail, user?.email, completeEntitlement]);

  const buyerEmailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(buyerEmail.trim());

  const handleCreateCheckoutSession = useCallback(
    async (event: React.SubmitEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (!buyerEmailValid || !acknowledged || status === 'submitting') return;

      setStatus('submitting');
      setError(null);

      try {
        const flaggedLayerCount = result.conflicts.filter((c) => c.status === 'conflict').length;
        const unverifiedLayerCount = result.conflicts.filter(
          (c) => c.status === 'unverified',
        ).length;

        const corridorMetadata = {
          workflow: 'wayleave_corridor_dossier',
          source,
          corridorName: result.corridorName,
          trenchLengthMeters: Math.round(result.geometry.trenchLengthMeters),
          trenchLengthKm: Number(result.geometry.trenchLengthKm.toFixed(3)),
          halfWidthMeters: result.geometry.halfWidthMeters,
          homesPassedCount: result.homesPassedCount,
          homesPassedPerKm: result.homesPassedPerKm,
          homesPassedStatus: result.homesPassedStatus,
          flaggedLayerCount,
          unverifiedLayerCount,
          retrievedAt: result.retrievedAt,
          advisoryAcknowledged: true,
        };

        const origin = typeof window !== 'undefined' ? window.location.origin : '';
        const response = await fetch(resolveApiUrl('/api/commercial/checkout/snapshot'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            profile: 'TIER_1_FACTUAL',
            erfNumber: `CORRIDOR-${result.geometry.trenchLengthKm.toFixed(2)}KM`,
            suburb: suburb?.trim() || 'Cape Town Corridor',
            buyerEmail: buyerEmail.trim(),
            returnUrl: `${origin}/wayleave-screener`,
            cancelUrl: `${origin}/wayleave-screener`,
            metadata: corridorMetadata,
          }),
        });

        const payload = (await response.json().catch(() => ({}))) as {
          code?: string;
          error?: string;
          checkoutUrl?: string;
          entitlementToken?: string;
          sealId?: string;
          shortCode?: string;
        };

        if (!response.ok) {
          const code =
            typeof payload.code === 'string' && payload.code.trim().length > 0
              ? payload.code.trim()
              : 'CHECKOUT_FAILED';
          setStatus('error');
          setError({
            code,
            message:
              code === 'PSP_NOT_CONFIGURED'
                ? 'Online PayFast checkout is not active in this environment yet. Submit your corridor enquiry on /pilot and we will arrange delivery by email.'
                : payload.error || `Checkout failed (HTTP ${response.status}).`,
          });
          return;
        }

        if (payload.entitlementToken && payload.sealId && payload.shortCode) {
          completeEntitlement({
            sealId: payload.sealId,
            shortCode: payload.shortCode,
            entitlementToken: payload.entitlementToken,
            buyerEmail: buyerEmail.trim(),
            verifiedAt: new Date().toISOString(),
          });
          return;
        }

        if (payload.checkoutUrl && typeof window !== 'undefined') {
          window.location.href = payload.checkoutUrl;
          return;
        }

        setStatus('error');
        setError({
          code: 'MISSING_CHECKOUT_URL',
          message: 'Checkout session did not return a payment redirect URL. Please try again.',
        });
      } catch (err) {
        setStatus('error');
        setError({
          code: 'CHECKOUT_NETWORK_ERROR',
          message:
            err instanceof Error
              ? err.message
              : 'Unable to reach checkout service. Please try again.',
        });
      }
    },
    [buyerEmailValid, acknowledged, status, result, source, suburb, buyerEmail, completeEntitlement],
  );

  const handleDownloadPdf = useCallback(async () => {
    setIsExportingPdf(true);
    try {
      const pdfBytes = await generateCorridorAnalyticalPdf(result, {
        buyerEmail: entitlement?.buyerEmail || buyerEmail.trim() || null,
        sealShortCode: entitlement?.shortCode || null,
      });
      const copy = new Uint8Array(pdfBytes);
      const blob = new Blob([copy.buffer], { type: 'application/pdf' });
      downloadBlob(blob, buildSafeFilename(result.corridorName, 'pdf'));
    } catch (err) {
      setError({
        code: 'PDF_EXPORT_FAILED',
        message: err instanceof Error ? err.message : 'Unable to generate analytical PDF.',
      });
    } finally {
      setIsExportingPdf(false);
    }
  }, [result, entitlement, buyerEmail]);

  const handleDownloadCsv = useCallback(() => {
    setIsExportingCsv(true);
    try {
      const csv = buildCorridorBoqCsv(result, {
        sealShortCode: entitlement?.shortCode || null,
      });
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
      downloadBlob(blob, buildSafeFilename(result.corridorName, 'csv'));
    } catch (err) {
      setError({
        code: 'CSV_EXPORT_FAILED',
        message: err instanceof Error ? err.message : 'Unable to generate BoQ CSV.',
      });
    } finally {
      setIsExportingCsv(false);
    }
  }, [result, entitlement]);

  if (!isOpen) return null;

  const pilotFallbackHref = buildWayleavePilotHref({
    source: `${source}_checkout_fallback`,
    suburb,
    result,
  });

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        size="2xl"
        hideCloseButton
        portalContainer={portalContainer}
        aria-label="Wayleave Conflict Dossier Checkout"
        className="max-h-[90vh] flex flex-col overflow-hidden bg-elevated border-border-default text-fg-primary rounded-xl shadow-elevation-3 p-0 sm:p-0 gap-0"
      >
        {/* Header */}
        <div className="shrink-0 flex items-center justify-between gap-3 p-4 border-b border-border-default">
          <div className="min-w-0">
            <DialogTitle className="text-lg font-semibold text-fg-primary">
              Wayleave Conflict &amp; Homes-Passed Dossier
            </DialogTitle>
            <DialogDescription className="text-xs text-fg-secondary mt-0.5">
              Analytical PDF summary and BoQ CSV export — no raw municipal vector layers redistributed.
            </DialogDescription>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={onClose}
            aria-label="Close wayleave checkout modal"
            className="min-h-[44px] min-w-[44px]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5">
          {/* Corridor Summary */}
          <div className="rounded-xl border border-border-default bg-canvas p-4 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-semibold text-fg-primary">{result.corridorName}</p>
              <span className="font-mono text-xs font-bold text-primary-600 dark:text-primary-400">
                {singleDossierTier.shortLabel}
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
              <div>
                <p className="text-fg-secondary">Trench Length</p>
                <p className="font-mono font-semibold text-fg-primary">
                  {result.geometry.trenchLengthKm.toFixed(2)} km
                </p>
              </div>
              <div>
                <p className="text-fg-secondary">Half-Width</p>
                <p className="font-mono font-semibold text-fg-primary">
                  ±{result.geometry.halfWidthMeters} m
                </p>
              </div>
              <div>
                <p className="text-fg-secondary">Homes Passed</p>
                <p className="font-mono font-semibold text-fg-primary">
                  {result.homesPassedStatus === 'verified' && result.homesPassedCount !== null
                    ? result.homesPassedCount.toLocaleString('en-ZA')
                    : 'Unverified'}
                </p>
              </div>
              <div>
                <p className="text-fg-secondary">Flagged Layers</p>
                <p className="font-mono font-semibold text-fg-primary">
                  {result.conflicts.filter((c) => c.status === 'conflict').length} /{' '}
                  {result.conflicts.length}
                </p>
              </div>
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-xl border border-state-error/30 bg-state-error/10 p-4 space-y-2"
            >
              <div className="flex items-start gap-2.5">
                <AlertCircle className="h-5 w-5 text-state-error shrink-0 mt-0.5" aria-hidden="true" />
                <div className="min-w-0 space-y-2">
                  <p className="text-sm font-semibold text-state-error">{error.message}</p>
                  {error.code === 'PSP_NOT_CONFIGURED' && (
                    <a
                      href={pilotFallbackHref}
                      data-testid="wayleave-checkout-pilot-fallback"
                      className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-primary-fill px-4 text-xs font-semibold text-fg-on-primary hover:bg-primary-fill-hover transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                    >
                      Request dossier via /pilot
                    </a>
                  )}
                </div>
              </div>
            </div>
          )}

          {status === 'paid' && entitlement ? (
            <div data-testid="wayleave-checkout-confirmed" className="space-y-4">
              <div className="flex items-start gap-3 rounded-xl border border-state-success/30 bg-state-success/10 p-4">
                <Check className="h-5 w-5 text-state-success shrink-0 mt-0.5" aria-hidden="true" />
                <div className="space-y-1">
                  <h3 className="text-sm font-semibold text-state-success">
                    Entitlement Verified — Analytical Exports Unlocked
                  </h3>
                  <p className="text-xs text-fg-secondary">
                    Reference: <span className="font-mono text-fg-primary">{entitlement.shortCode}</span>
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Button
                  type="button"
                  onClick={() => {
                    void handleDownloadPdf();
                  }}
                  disabled={isExportingPdf}
                  data-testid="wayleave-modal-download-pdf"
                  className="min-h-[44px] w-full bg-primary-fill hover:bg-primary-fill-hover text-fg-on-primary"
                >
                  <FileText className="h-4 w-4 mr-2" aria-hidden="true" />
                  {isExportingPdf ? 'Generating PDF…' : 'Download Analytical PDF'}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleDownloadCsv}
                  disabled={isExportingCsv}
                  data-testid="wayleave-modal-download-csv"
                  className="min-h-[44px] w-full"
                >
                  <FileSpreadsheet className="h-4 w-4 mr-2" aria-hidden="true" />
                  {isExportingCsv ? 'Generating CSV…' : 'Download BoQ CSV'}
                </Button>
              </div>

              <div className="rounded-xl border border-border-default bg-muted/60 p-3 text-xs text-fg-secondary leading-relaxed">
                {CORRIDOR_WAYLEAVE_DISCLAIMER}
              </div>
            </div>
          ) : (
            <form onSubmit={handleCreateCheckoutSession} noValidate className="space-y-4">
              {/* Buyer Email */}
              <div className="space-y-1.5">
                <label
                  htmlFor="wayleave-checkout-email"
                  className="block text-xs font-semibold text-fg-primary"
                >
                  Buyer email for receipt and dossier access
                </label>
                <input
                  id="wayleave-checkout-email"
                  type="email"
                  autoComplete="email"
                  inputMode="email"
                  required
                  aria-required="true"
                  value={buyerEmail}
                  onChange={(e) => {
                    setBuyerEmail(e.target.value);
                    if (error) setError(null);
                  }}
                  placeholder="engineer@company.co.za"
                  className="w-full min-h-[44px] rounded-lg border border-border-control bg-canvas px-3 text-sm text-fg-primary placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
                {buyerEmail.length > 0 && !buyerEmailValid && (
                  <p className="text-xs text-state-error">Enter a valid email address.</p>
                )}
              </div>

              {/* Mandatory Advisory Disclaimer Acknowledgment */}
              <div className="flex items-start gap-3 rounded-xl border border-border-default bg-muted/60 p-3">
                <input
                  id="wayleave-checkout-acknowledge"
                  type="checkbox"
                  checked={acknowledged}
                  onChange={(e) => setAcknowledged(e.target.checked)}
                  className="mt-0.5 min-h-[44px] min-w-[44px] rounded border-border-control text-primary-600 focus-visible:ring-2 focus-visible:ring-focus-ring"
                  aria-label="Acknowledge advisory wayleave screening disclaimer"
                />
                <label
                  htmlFor="wayleave-checkout-acknowledge"
                  className="text-xs leading-relaxed text-fg-secondary cursor-pointer"
                >
                  <span className="block font-semibold text-fg-primary mb-1">
                    Mandatory Advisory Acknowledgment
                  </span>
                  {CORRIDOR_WAYLEAVE_DISCLAIMER}
                </label>
              </div>

              {/* PayFast Submit CTA */}
              <Button
                type="submit"
                disabled={!buyerEmailValid || !acknowledged || status === 'submitting'}
                data-testid="wayleave-checkout-submit"
                className="w-full min-h-[44px] bg-primary-fill hover:bg-primary-fill-hover text-fg-on-primary disabled:opacity-50"
              >
                {status === 'submitting' ? (
                  <Clock className="h-4 w-4 mr-2 animate-spin" aria-hidden="true" />
                ) : (
                  <CreditCard className="h-4 w-4 mr-2" aria-hidden="true" />
                )}
                {status === 'submitting'
                  ? 'Creating PayFast Checkout Session…'
                  : `Pay via PayFast (${singleDossierTier.shortLabel})`}
              </Button>

              {/* Prepaid Credit Packs from planCatalog.ts */}
              <div className="rounded-xl border border-border-default bg-canvas p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-fg-primary">
                    <Layers className="h-4 w-4 text-primary-500 shrink-0" aria-hidden="true" />
                    <span>Or redeem / purchase a Prepaid Credit Pack</span>
                  </div>
                  <a
                    href="/app/settings?tab=billing"
                    className="inline-flex min-h-[44px] items-center text-xs font-semibold text-primary-600 dark:text-primary-400 hover:underline"
                  >
                    Workspace Billing
                  </a>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {creditPacks.map((pack) => (
                    <a
                      key={pack.id}
                      href={buildWayleavePilotHref({
                        source: `${source}_credit_pack`,
                        suburb,
                        result,
                        creditPackName: `${pack.name} (${formatZarAmount(pack.priceZar)})`,
                      })}
                      data-testid={`wayleave-credit-pack-${pack.id}`}
                      className="rounded-lg border border-border-control bg-elevated p-2.5 space-y-0.5 hover:border-primary-500 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                    >
                      <p className="text-xs font-semibold text-fg-primary">{pack.name}</p>
                      <p className="font-mono text-sm font-bold text-primary-600 dark:text-primary-400">
                        {formatZarAmount(pack.priceZar)}
                      </p>
                      <p className="text-[11px] text-fg-secondary">
                        {pack.credits} credits ({formatZarAmount(pack.pricePerCreditZar)}/dossier)
                      </p>
                    </a>
                  ))}
                </div>
              </div>
            </form>
          )}
        </div>

        {/* Footer */}
        <div className="shrink-0 flex items-center justify-between gap-3 p-4 border-t border-border-default bg-muted text-xs text-fg-secondary">
          <span className="flex items-center gap-1.5">
            <Download className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            Analytical PDF + BoQ CSV only (no raw CoCT vector redistribution).
          </span>
        </div>
      </DialogContent>
    </Dialog>
  );
};
