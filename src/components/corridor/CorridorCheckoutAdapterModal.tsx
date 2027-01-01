/**
 * ============================================================
 * FILE: src/components/corridor/CorridorCheckoutAdapterModal.tsx
 * PURPOSE:
 *   Lazy-loaded corridor checkout adapter modal for /wayleave-screener.
 *   Passes corridor screening metadata into CommercialSnapshotCheckoutModal
 *   (PayFast checkout) and exposes prepaid credit pack options read strictly
 *   from CREDIT_PACK_CATALOG (pack_5, pack_15, pack_50) without hardcoding
 *   any ZAR figures.
 *
 * RESPONSIBILITIES:
 *   - Build structured non-geometry corridor metadata for checkout sessions
 *   - Delegate single-corridor PayFast checkout to CommercialSnapshotCheckoutModal
 *   - Render prepaid CREDIT_PACK_CATALOG (pack_5, pack_15, pack_50) options
 *     with dynamic ZAR pricing and workspace/pilot links
 *   - Forward checkout completion callback to unlock paid BoQ/PDF/CSV exports
 *
 * ARCHITECTURE ROLE:
 *   Lazy-loaded modal adapter consumed by WayleaveScreenerPage so Radix Dialog
 *   and checkout bundle stay off the initial public route chunk.
 *
 * KEY ELEMENTS:
 *   - CorridorCheckoutAdapterModal
 *   - buildCorridorCheckoutMetadata
 *
 * DEPENDENCIES:
 *   - react, react-router (Link), lucide-react
 *   - @/components/commercial/CommercialSnapshotCheckoutModal
 *   - @/components/commercial/DossierTierComparisonTable (DOSSIER_TIERS)
 *   - @/components/ui/Dialog
 *   - @/services/billing/planCatalog (CREDIT_PACK_CATALOG)
 *   - @/services/corridor/corridorWayleaveService (CorridorWayleaveScreeningResult)
 *
 * DATA FLOW:
 *   Input: isOpen, corridor screening result, optional user, onComplete callback
 *   Output: Launches CommercialSnapshotCheckoutModal with corridor metadata or
 *           routes to prepaid credit pack purchase/workspace billing
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Initial creation for gated /wayleave-screener checkout.
 * ============================================================
 */

import React, { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { ArrowRight, CreditCard, Layers, Package, X } from 'lucide-react';
import { CommercialSnapshotCheckoutModal } from '@/components/commercial/CommercialSnapshotCheckoutModal';
import { DOSSIER_TIERS } from '@/components/commercial/DossierTierComparisonTable';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/Dialog';
import { CREDIT_PACK_CATALOG } from '@/services/billing/planCatalog';
import type { CorridorWayleaveScreeningResult } from '@/services/corridor/corridorWayleaveService';

export interface CorridorCheckoutAdapterModalProps {
  isOpen: boolean;
  onClose: () => void;
  result: CorridorWayleaveScreeningResult | null;
  suburbHint?: string;
  user?: { email?: string | null } | null;
  portalContainer?: HTMLElement | null;
  onComplete?: (payload: {
    sealId: string;
    shortCode: string;
    entitlementToken: string;
    downloadUrl: string;
    buyerEmail?: string;
  }) => void;
}

export function buildCorridorCheckoutMetadata(
  result: CorridorWayleaveScreeningResult | null,
): Record<string, unknown> {
  if (!result) {
    return { workflow: 'wayleave_screener' };
  }
  return {
    workflow: 'wayleave_screener',
    corridorName: result.corridorName,
    trenchLengthMeters: result.geometry.trenchLengthMeters,
    trenchLengthKm: result.geometry.trenchLengthKm,
    halfWidthMeters: result.geometry.halfWidthMeters,
    homesPassedCount: result.homesPassedCount,
    homesPassedPerKm: result.homesPassedPerKm,
    conflictLayerCount: result.conflicts.filter((c) => c.status === 'conflict').length,
    conflictMarkerCount: result.conflictMarkers.length,
    hasUnverifiedLayers: result.hasUnverifiedLayers,
    retrievedAt: result.retrievedAt,
  };
}

function formatZar(amount: number): string {
  return `R${amount.toLocaleString('en-ZA')}`;
}

export const CorridorCheckoutAdapterModal: React.FC<CorridorCheckoutAdapterModalProps> = ({
  isOpen,
  onClose,
  result,
  suburbHint = '',
  user,
  portalContainer,
  onComplete,
}) => {
  const [step, setStep] = useState<'select' | 'payfast'>('select');

  const corridorMetadata = useMemo(() => buildCorridorCheckoutMetadata(result), [result]);
  const creditPacks = useMemo(
    () => [CREDIT_PACK_CATALOG.pack_5, CREDIT_PACK_CATALOG.pack_15, CREDIT_PACK_CATALOG.pack_50],
    [],
  );

  if (!isOpen) return null;

  const handleCloseAll = () => {
    setStep('select');
    onClose();
  };

  if (step === 'payfast') {
    return (
      <CommercialSnapshotCheckoutModal
        isOpen={isOpen}
        onClose={handleCloseAll}
        erfNumber=""
        suburb={suburbHint}
        user={user}
        initialProfile="TIER_2_FEASIBILITY"
        portalContainer={portalContainer}
        metadata={corridorMetadata}
        onComplete={(completed) => {
          onComplete?.(completed);
          handleCloseAll();
        }}
      />
    );
  }

  const tier2Spec = DOSSIER_TIERS.TIER_2_FEASIBILITY;

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) handleCloseAll();
      }}
    >
      <DialogContent
        size="2xl"
        hideCloseButton
        portalContainer={portalContainer}
        aria-label="Unlock Corridor Wayleave Dossier & BoQ"
        className="max-h-[90vh] flex flex-col overflow-hidden bg-elevated border-border-default text-fg-primary rounded-xl shadow-elevation-3 p-0 sm:p-0 gap-0"
      >
        {/* Header */}
        <div className="shrink-0 flex items-center justify-between p-4 border-b border-border-default">
          <div className="min-w-0">
            <DialogTitle className="text-base sm:text-lg font-bold text-fg-primary">
              Unlock Corridor Wayleave Dossier &amp; BoQ
            </DialogTitle>
            <DialogDescription className="text-xs text-fg-secondary mt-0.5">
              Choose single-corridor PayFast checkout or save with prepaid dossier credit packs.
            </DialogDescription>
          </div>
          <button
            type="button"
            onClick={handleCloseAll}
            aria-label="Close corridor checkout modal"
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-border-control bg-canvas text-fg-secondary hover:text-fg-primary cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Active Corridor Context */}
          {result && (
            <div className="rounded-xl border border-border-default bg-canvas p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <Layers className="h-4 w-4 text-primary-500 shrink-0" aria-hidden="true" />
                <span className="font-semibold text-fg-primary truncate">
                  {result.corridorName}
                </span>
              </div>
              <span className="font-mono text-fg-secondary">
                {result.geometry.trenchLengthKm.toFixed(2)} km · ±{result.geometry.halfWidthMeters}m
                buffer
              </span>
            </div>
          )}

          {/* Option 1: Single-Corridor PayFast Checkout */}
          <div className="rounded-xl border border-primary-500/40 bg-canvas p-4 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="space-y-1">
                <span className="inline-flex items-center gap-1.5 text-xs font-mono font-bold uppercase tracking-wider text-primary-600 dark:text-primary-400">
                  <CreditCard className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  Instant PayFast Checkout
                </span>
                <h3 className="text-base font-bold text-fg-primary">
                  Single Corridor Analytical Dossier ({tier2Spec.shortLabel})
                </h3>
                <p className="text-xs text-fg-secondary leading-relaxed">
                  Unlocks itemized conflict markers, nearest distances, homes-passed-per-km BoQ
                  tables, and downloadable analytical PDF &amp; CSV exports for this corridor.
                </p>
              </div>
              <div className="font-mono text-lg font-bold text-fg-primary shrink-0">
                {formatZar(tier2Spec.priceZar)}
              </div>
            </div>

            <button
              type="button"
              onClick={() => setStep('payfast')}
              className="w-full inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-primary-fill hover:bg-primary-fill-hover px-4 py-2.5 text-sm font-bold text-fg-on-primary transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <span>Continue to PayFast Checkout ({tier2Spec.shortLabel})</span>
              <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
            </button>
          </div>

          {/* Option 2: Prepaid Credit Packs (CREDIT_PACK_CATALOG) */}
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <Package className="h-4 w-4 text-primary-500 shrink-0" aria-hidden="true" />
              <h3 className="text-sm font-bold text-fg-primary">
                Multi-Corridor Prepaid Dossier Credit Packs
              </h3>
            </div>
            <p className="text-xs text-fg-secondary">
              Screening multiple trench alignments? Buy a prepaid credit pack with single VAT-ready
              PayFast billing and lower per-dossier pricing.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {creditPacks.map((pack) => {
                const packHref = user
                  ? `/app/settings?tab=billing&pack=${encodeURIComponent(pack.id)}`
                  : `/pilot?intent=team_workspace&pack=${encodeURIComponent(pack.id)}&source=wayleave_screener`;
                return (
                  <div
                    key={pack.id}
                    data-testid={`credit-pack-${pack.id}`}
                    className={`rounded-xl border p-3.5 flex flex-col justify-between gap-3 ${
                      pack.popular
                        ? 'border-primary-500 bg-primary-500/5'
                        : 'border-border-default bg-canvas'
                    }`}
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-xs font-bold text-fg-primary">{pack.name}</span>
                        {pack.popular && (
                          <span className="rounded-full bg-primary-500/15 px-2 py-0.5 text-[10px] font-mono font-bold text-primary-600 dark:text-primary-400">
                            Popular
                          </span>
                        )}
                      </div>
                      <div className="font-mono text-base font-bold text-fg-primary">
                        {formatZar(pack.priceZar)}
                      </div>
                      <div className="font-mono text-[11px] text-fg-secondary">
                        {pack.credits} credits · {formatZar(pack.pricePerCreditZar)} / dossier
                      </div>
                      <p className="text-[11px] text-fg-secondary leading-snug">{pack.tagline}</p>
                    </div>

                    <Link
                      to={packHref}
                      className="w-full inline-flex min-h-[44px] items-center justify-center gap-1 rounded-lg border border-border-control bg-elevated px-3 py-2 text-xs font-semibold text-fg-primary hover:border-primary-500 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                    >
                      <span>Select {pack.credits}-Pack</span>
                      <ArrowRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    </Link>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};
