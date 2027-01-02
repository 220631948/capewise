/**
 * ============================================================
 * FILE: src/components/library/PurchasedDossiersTab.tsx
 * PURPOSE:
 *   Renders the Purchased Dossiers tab inside /app/library?tab=dossiers.
 *   Displays paid commercial dossiers sorted newest first, supports
 *   on-demand fresh PDF downloads via POST /api/commercial/orders/:sealId/refresh-download,
 *   links to /verify/:sealId, and offers an inline R251 Tier 2 upgrade CTA
 *   for Tier 1 orders that have not yet been upgraded.
 *
 * RESPONSIBILITIES:
 *   - Render loading, error, empty, and populated states via CollectionStateView
 *   - Trigger fresh signed download token issuance without /support/report-recovery redirects
 *   - Provide public verification link (/verify/:sealId) per dossier
 *   - Launch lazy-loaded CommercialSnapshotCheckoutModal for R251 Tier 2 upgrades
 *   - Comply with semantic design tokens (no raw hex, 44px touch targets, focus rings)
 *
 * ARCHITECTURE ROLE:
 *   Tab panel component consumed by src/pages/app/LibraryPage.tsx.
 *
 * KEY ELEMENTS:
 *   - PurchasedDossiersTab (exported React.FC)
 *   - Lazy-loaded CommercialSnapshotCheckoutModal for inline Tier 2 upgrade
 *
 * DEPENDENCIES:
 *   - react (lazy, Suspense, useState)
 *   - react-router (Link)
 *   - @/components/ui/Button, CollectionStateView, Skeleton
 *   - @/hooks/usePurchasedDossiers (PurchasedDossierItem)
 *   - @/contexts/AuthContext (useOptionalAuth)
 *   - lucide-react
 *
 * DATA FLOW:
 *   Input: Filtered PurchasedDossierItem[], loading/error state, download handler
 *   Output: Interactive dossier cards, PDF download, and Tier 2 upgrade modal
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created for persistent in-app purchased dossiers library and
 *     inline R251 Tier 2 upgrade checkout.
 *
 * AI AGENT NOTES:
 *   - Keep CommercialSnapshotCheckoutModal lazy-loaded to preserve chunk boundaries.
 *   - Use semantic tokens (bg-elevated, bg-muted, text-fg-*, border-border-*, primary-*, state-*).
 * ============================================================
 */

import React, { lazy, Suspense, useState } from 'react';
import { Link } from 'react-router';
import {
  AlertCircle,
  ArrowUpRight,
  Download,
  FileCheck2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { CollectionStateView } from '@/components/ui/CollectionStateView';
import { Skeleton } from '@/components/ui/Skeleton';
import { useOptionalAuth } from '@/contexts/AuthContext';
import type { PurchasedDossierItem } from '@/hooks/usePurchasedDossiers';
import {
  resolveDossierSku,
  type DossierProfile,
} from '@/services/commercial/dossierCatalog';

const DOSSIER_BADGE_CLASSES: Record<DossierProfile, string> = {
  TIER_1_FACTUAL:
    'inline-flex items-center gap-1 rounded-full border border-primary-500/30 bg-primary-500/10 px-2.5 py-1 text-[11px] font-semibold text-primary-700 dark:text-primary-300 shrink-0',
  TIER_2_FEASIBILITY:
    'inline-flex items-center gap-1 rounded-full border border-state-success/30 bg-state-success/10 px-2.5 py-1 text-[11px] font-semibold text-state-success shrink-0',
  TIER_3_LIQUOR_SITING:
    'inline-flex items-center gap-1 rounded-full border border-state-warning-border bg-state-warning-bg px-2.5 py-1 text-[11px] font-semibold text-state-warning shrink-0',
};

const CommercialSnapshotCheckoutModal = lazy(() =>
  import('@/components/commercial/CommercialSnapshotCheckoutModal').then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  }))
);

export interface PurchasedDossiersTabProps {
  dossiers: PurchasedDossierItem[];
  isLoading: boolean;
  error: string | null;
  downloadError: string | null;
  downloadingSealId: string | null;
  onRetry: () => void;
  onDownload: (dossier: PurchasedDossierItem) => Promise<void>;
  onDismissDownloadError: () => void;
}

function formatPaidDate(iso: string): string {
  if (!iso) return 'Date unavailable';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return 'Date unavailable';
  return parsed.toLocaleDateString('en-ZA', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export const PurchasedDossiersTab: React.FC<PurchasedDossiersTabProps> = ({
  dossiers,
  isLoading,
  error,
  downloadError,
  downloadingSealId,
  onRetry,
  onDownload,
  onDismissDownloadError,
}) => {
  const optionalAuth = useOptionalAuth();
  const [upgradeTarget, setUpgradeTarget] = useState<PurchasedDossierItem | null>(null);

  return (
    <>
      {downloadError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-state-error/40 bg-state-error/10 p-4 text-sm text-fg-primary"
        >
          <div className="flex items-start gap-2.5 min-w-0">
            <AlertCircle className="h-5 w-5 text-state-error shrink-0 mt-0.5" aria-hidden="true" />
            <p className="min-w-0 whitespace-normal break-words">{downloadError}</p>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={onDismissDownloadError}
            className="min-h-[44px] shrink-0"
          >
            Dismiss
          </Button>
        </div>
      )}

      <CollectionStateView
        isLoading={isLoading}
        error={error}
        isEmpty={dossiers.length === 0}
        onRetry={onRetry}
        errorTitle="Failed to load purchased dossiers"
        loadingFallback={
          <div
            className="grid grid-cols-1 gap-4 md:grid-cols-2"
            role="status"
            aria-label="Loading purchased dossiers"
          >
            {[1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-44 w-full rounded-xl" />
            ))}
          </div>
        }
        emptyFallback={
          <div className="rounded-xl border border-dashed border-border-control bg-elevated p-8 text-center space-y-3">
            <FileCheck2 className="mx-auto h-8 w-8 text-fg-secondary" aria-hidden="true" />
            <p className="text-sm font-semibold text-fg-primary">
              No purchased dossiers match your search
            </p>
            <p className="text-xs text-fg-secondary max-w-md mx-auto">
              Paid Tier 1 Factual Snapshots and Tier 2 Feasibility Dossiers linked to your account
              or verified email appear here automatically with on-demand PDF downloads.
            </p>
            <div className="pt-1 flex flex-wrap items-center justify-center gap-3">
              <Link
                to="/app/map"
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-primary-fill px-4 py-2 text-xs font-semibold text-fg-on-primary hover:bg-primary-fill-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                Explore Cape Town Map
                <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
              <Link
                to="/support/report-recovery"
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-border-control bg-muted px-4 py-2 text-xs font-semibold text-fg-primary hover:bg-elevated focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                Recover a guest purchase
              </Link>
            </div>
          </div>
        }
      >
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2" data-testid="purchased-dossiers-list">
          {dossiers.map((dossier) => {
            const sku = resolveDossierSku(dossier.profile);
            const isDownloading = downloadingSealId === dossier.sealId;
            const upgradeDelta = dossier.upgradePriceZar ?? 251;

            return (
              <article
                key={dossier.orderId || dossier.sealId}
                data-testid={`dossier-card-${dossier.sealId}`}
                className="rounded-xl border border-border-default bg-elevated p-5 shadow-sm flex flex-col justify-between gap-4"
              >
                <div className="space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h2 className="text-base font-bold text-fg-primary min-w-0 whitespace-normal break-words">
                        Erf {dossier.erfNumber}
                        {dossier.suburb ? ` · ${dossier.suburb}` : ''}
                      </h2>
                      <p className="mt-0.5 text-xs text-fg-secondary">
                        Purchased {formatPaidDate(dossier.paidAt)} · Paid R{dossier.amountZar}
                      </p>
                    </div>
                    <span className={DOSSIER_BADGE_CLASSES[sku.id]}>
                      <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      {sku.libraryBadgeLabel}
                    </span>
                  </div>

                  <dl className="grid grid-cols-1 sm:grid-cols-2 gap-2 rounded-lg border border-border-default bg-muted/60 p-3 text-xs">
                    <div className="min-w-0">
                      <dt className="text-[11px] font-mono uppercase text-fg-secondary">
                        Short Code
                      </dt>
                      <dd className="mt-0.5 font-mono font-bold text-primary-600 dark:text-primary-400 break-all">
                        {dossier.shortCode}
                      </dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="text-[11px] font-mono uppercase text-fg-secondary">
                        Parcel Key
                      </dt>
                      <dd className="mt-0.5 font-mono text-fg-primary break-all">
                        {dossier.sg26 || `Erf ${dossier.erfNumber}`}
                      </dd>
                    </div>
                  </dl>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <Button
                    type="button"
                    size="sm"
                    disabled={isDownloading}
                    onClick={() => void onDownload(dossier)}
                    className="min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  >
                    {isDownloading ? (
                      <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Download className="h-4 w-4" aria-hidden="true" />
                    )}
                    {isDownloading ? 'Preparing PDF…' : 'Download PDF'}
                  </Button>

                  <Link
                    to={`/verify/${encodeURIComponent(dossier.sealId)}`}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-border-control bg-muted px-3.5 py-2 text-xs font-semibold text-fg-primary hover:bg-elevated transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  >
                    <ShieldCheck className="h-3.5 w-3.5 text-primary-600 dark:text-primary-400" aria-hidden="true" />
                    Verify seal
                  </Link>

                  {dossier.canUpgradeToTier2 && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setUpgradeTarget(dossier)}
                      className="min-h-[44px] border-primary-500/40 bg-primary-500/10 text-primary-700 dark:text-primary-300 hover:bg-primary-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                    >
                      <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                      Upgrade to Tier 2 (R{upgradeDelta})
                    </Button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      </CollectionStateView>

      {upgradeTarget && (
        <Suspense fallback={null}>
          <CommercialSnapshotCheckoutModal
            isOpen={Boolean(upgradeTarget)}
            onClose={() => setUpgradeTarget(null)}
            erfNumber={upgradeTarget.erfNumber}
            suburb={upgradeTarget.suburb}
            sg26={upgradeTarget.sg26 || undefined}
            initialProfile="TIER_2_FEASIBILITY"
            upgradeCreditZar={upgradeTarget.priorPaidAmountZar || 199}
            user={optionalAuth?.user ?? null}
          />
        </Suspense>
      )}
    </>
  );
};
