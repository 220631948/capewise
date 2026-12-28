/**
 * ============================================================
 * FILE: src/components/deals/GuestDealsImportBanner.tsx
 * PURPOSE:
 *   Non-blocking, dismissible workspace banner shown to authenticated users
 *   when saved guest deals exist in sessionStorage (`capewise_session_deals`).
 *   Lets users explicitly review and either import those deals into their
 *   active workspace or discard them so shared pipelines stay clean.
 *
 * RESPONSIBILITIES:
 *   - Detect non-empty `capewise_session_deals` synchronously before mounting useDeals()
 *   - List guest deal titles/addresses and count in an accessible region
 *   - Trigger explicit `importGuestDeals()` or `discardGuestDeals()` actions
 *   - Provide keyboard-accessible, 44px touch targets and dismiss control
 *
 * ARCHITECTURE ROLE:
 *   Mounted inside AppLayout for authenticated users above workspace routes.
 *
 * KEY ELEMENTS:
 *   - GuestDealsImportBanner (exported React component)
 *   - GuestDealsImportBannerView (pure presentational component for unit testing)
 *
 * DEPENDENCIES:
 *   - react, lucide-react
 *   - @/hooks/useDeals (useDeals, getGuestSessionDeals, GUEST_SESSION_DEALS_UPDATED_EVENT)
 *   - @/components/ui/useToast
 *   - @/types/domain (DealRecord)
 *
 * DATA FLOW:
 *   Input: sessionStorage `capewise_session_deals` + authenticated user
 *   Output: user-confirmed Firestore import via useDeals().importGuestDeals() or discard
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created for explicit guest-to-workspace deal import banner.
 *
 * AI AGENT NOTES:
 *   - Never auto-import guest deals; writes happen only when the user clicks "Import to workspace".
 *   - Use semantic design tokens only (never surface-950, raw hex, or slate/zinc/white/black).
 * ============================================================
 */

import React, { useEffect, useState } from 'react';
import { Briefcase, Download, Trash2, X } from 'lucide-react';
import {
  GUEST_SESSION_DEALS_UPDATED_EVENT,
  getGuestSessionDeals,
  useDeals,
  type ImportGuestDealsResult,
} from '@/hooks/useDeals';
import { useToast } from '@/components/ui/useToast';
import type { DealRecord } from '@/types/domain';

export interface GuestDealsImportBannerViewProps {
  guestDeals: DealRecord[];
  isImporting: boolean;
  onImport: () => Promise<ImportGuestDealsResult> | void;
  onDiscard: () => void;
  onDismiss: () => void;
}

function getDealDisplayLabel(deal: DealRecord): string {
  const title = typeof deal.projectName === 'string' ? deal.projectName.trim() : '';
  if (title) return title;
  const address = typeof deal.address === 'string' ? deal.address.trim() : '';
  if (address) return address;
  const erf = typeof deal.erfNumber === 'string' ? deal.erfNumber.trim() : '';
  if (erf) return `Erf ${erf}`;
  return 'Untitled guest deal';
}

export const GuestDealsImportBannerView: React.FC<GuestDealsImportBannerViewProps> = ({
  guestDeals,
  isImporting,
  onImport,
  onDiscard,
  onDismiss,
}) => {
  if (guestDeals.length === 0) return null;

  const previewDeals = guestDeals.slice(0, 3);
  const remainingCount = guestDeals.length - previewDeals.length;
  const dealWord = guestDeals.length === 1 ? 'deal' : 'deals';

  return (
    <section
      aria-label="Guest deals import"
      className="shrink-0 z-30 border-b border-state-info-border bg-state-info-bg px-4 sm:px-6 py-2.5 text-surface-900"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0 flex-1">
          <Briefcase className="h-4 w-4 text-state-info shrink-0 mt-0.5" aria-hidden="true" />
          <div className="min-w-0 space-y-0.5">
            <p className="text-xs font-semibold text-surface-900">
              {guestDeals.length} guest {dealWord} found from your previous session
            </p>
            <p className="text-xs text-surface-700 truncate">
              {previewDeals.map(getDealDisplayLabel).join(', ')}
              {remainingCount > 0 ? ` +${remainingCount} more` : ''} — review before importing into this workspace.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              void onImport();
            }}
            disabled={isImporting}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-primary-600 px-3.5 py-2 text-xs font-semibold text-surface-50 hover:bg-primary-700 disabled:opacity-60 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            <Download className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{isImporting ? 'Importing...' : 'Import to workspace'}</span>
          </button>

          <button
            type="button"
            onClick={onDiscard}
            disabled={isImporting}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-surface-300 bg-surface-50 px-3.5 py-2 text-xs font-semibold text-surface-800 hover:bg-surface-100 disabled:opacity-60 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Discard</span>
          </button>

          <button
            type="button"
            onClick={onDismiss}
            disabled={isImporting}
            aria-label="Dismiss guest deals import banner"
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-transparent text-surface-700 hover:bg-surface-100 hover:text-surface-900 disabled:opacity-60 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>
    </section>
  );
};

const GuestDealsImportBannerInner: React.FC<{ onDismiss: () => void }> = ({ onDismiss }) => {
  const { guestSessionDeals, isImportingGuestDeals, importGuestDeals, discardGuestDeals } = useDeals();
  const { toast } = useToast();

  const handleImport = async () => {
    const result = await importGuestDeals();
    if (result.importedCount > 0 && result.failedCount === 0 && result.stagedCount === 0) {
      toast({
        title: 'Guest deals imported',
        description: `Imported ${result.importedCount} ${result.importedCount === 1 ? 'deal' : 'deals'} into your workspace.`,
      });
    } else if (result.stagedCount > 0 && result.failedCount === 0) {
      toast({
        title: 'Guest deals queued for sync',
        description: `${result.importedCount} imported and ${result.stagedCount} staged locally to sync when connection resumes.`,
      });
    } else if (result.failedCount > 0) {
      toast({
        title: 'Some guest deals could not be imported',
        description: result.errors[0] || 'Check workspace permissions and try again.',
        variant: 'destructive',
      });
    }
    return result;
  };

  const handleDiscard = () => {
    discardGuestDeals();
    toast({
      title: 'Guest deals discarded',
      description: 'Saved guest deals were cleared from this browser session.',
    });
  };

  return (
    <GuestDealsImportBannerView
      guestDeals={guestSessionDeals}
      isImporting={isImportingGuestDeals}
      onImport={handleImport}
      onDiscard={handleDiscard}
      onDismiss={onDismiss}
    />
  );
};

export const GuestDealsImportBanner: React.FC = () => {
  const [dismissed, setDismissed] = useState(false);
  const [hasGuestDeals, setHasGuestDeals] = useState<boolean>(
    () => getGuestSessionDeals().length > 0,
  );

  useEffect(() => {
    const sync = () => {
      const count = getGuestSessionDeals().length;
      setHasGuestDeals(count > 0);
    };
    sync();

    if (typeof window === 'undefined') return;
    window.addEventListener(GUEST_SESSION_DEALS_UPDATED_EVENT, sync);
    return () => {
      window.removeEventListener(GUEST_SESSION_DEALS_UPDATED_EVENT, sync);
    };
  }, []);

  if (dismissed || !hasGuestDeals) return null;

  return <GuestDealsImportBannerInner onDismiss={() => setDismissed(true)} />;
};
