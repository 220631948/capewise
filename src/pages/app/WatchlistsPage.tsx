/**
 * ============================================================
 * FILE: src/pages/app/WatchlistsPage.tsx
 * PURPOSE:
 *   Watchlists & alerts page for monitoring properties that match saved
 *   criteria (price, allotment area, zoning). Supports creating/deleting
 *   watchlists, toggling alerts per watchlist, and reviewing match logs
 *   that navigate to the map. All mutations are optimistic with rollback
 *   and surface destructive toasts on failure.
 *
 * RESPONSIBILITIES:
 *   - List watchlists and recent match logs
 *   - Create watchlists with price/area/zoning criteria + alerts toggle
 *   - Toggle alertsEnabled on existing watchlists (optimistic + rollback)
 *   - Delete watchlists (optimistic + rollback)
 *   - Mark match logs as read
 *   - Navigate to the map with an ERF search on log click
 *
 * ARCHITECTURE ROLE:
 *   Route-level page in the /app section; UI layer over the useWatchlists hook.
 *
 * KEY ELEMENTS:
 *   - WatchlistsPage component (named export)
 *   - handleCreate watchlist creation with alerts toggle
 *   - handleToggleAlerts alerts flip with rollback
 *   - handleDelete watchlist deletion with rollback
 *   - handleReadAndGo match-log navigation
 *
 * DEPENDENCIES:
 *   - @/hooks/useWatchlists
 *   - @/components/ui (Button, Card, Input)
 *   - @/components/ui/useToast (toast for success/failure feedback)
 *   - lucide-react icons; react-router useNavigate
 *
 * DATA FLOW:
 *   Input:
 *     Firestore watchlists/match logs via useWatchlists; create form inputs
 *   Output:
 *     Watchlist CRUD and read-marking writes; map navigation; toasts
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Guarded watchlist deletion with destructive ConfirmDialog and
 *     5-second deferred soft-delete backed by an Undo ToastAction; flushes
 *     uncancelled pending deletes on unmount.
 *   - 2026-12-21: Added one-click Cape Town starter watchlist templates to the
 *     zero-watchlists empty state that prefill the create form.
 *   - 2026-11-06: Added alertsEnabled toggle per watchlist; optimistic create
 *     / toggle / delete with rollback and destructive toasts on failure.
 *   - Map navigation passes queryErfNumber in router state
 *   - 2026-09-04 UI/UX: loading state exposes role=status for assistive tech.
 *
 * AI AGENT NOTES:
 *   - Watchlist criteria fields are optional; undefined fields are omitted
 *   - Errors from useWatchlists are re-thrown; this page toasts them as
 *     destructive (variant: 'destructive') so a failed mutation is obvious.
 */

import React, { useState, useRef, useEffect } from 'react';
import { useWatchlists } from '@/hooks/useWatchlists';
import { useAsyncAction } from '@/hooks/useAsyncAction';
import { Bell, Search, Plus, Trash2, Activity, MapPin, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { CollectionStateView } from '@/components/ui/CollectionStateView';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { ToastAction } from '@/components/ui/Toast';
import { cn } from '@/lib/utils';
import { useNavigate } from 'react-router';
import { useToast } from '@/components/ui/useToast';
import { Switch } from '@/components/ui/Switch';
import { useRouteMeta } from '@/hooks/useRouteMeta';

const UNDO_DELETE_DELAY_MS = 5000;

interface PendingDeleteEntry {
  timer: ReturnType<typeof setTimeout>;
  item: { id: string; name: string };
  dismissToast: () => void;
}

export interface WatchlistsPageProps {
  watchlistsHook?: typeof useWatchlists;
  deleteDelayMs?: number;
}

export const STARTER_WATCHLIST_TEMPLATES = [
  {
    label: 'Camps Bay SR1 Homes',
    description: 'CAMPS BAY · SR1 · R5M–R15M',
    values: {
      name: 'Camps Bay SR1 Homes',
      minPrice: '5000000',
      maxPrice: '15000000',
      allotmentArea: 'CAMPS BAY',
      zoning: 'SR1',
      alertsEnabled: true,
    },
  },
  {
    label: 'Sea Point GR4 Development',
    description: 'SEA POINT · GR4 · R3M+',
    values: {
      name: 'Sea Point GR4 Development',
      minPrice: '3000000',
      maxPrice: '',
      allotmentArea: 'SEA POINT',
      zoning: 'GR4',
      alertsEnabled: true,
    },
  },
  {
    label: 'Claremont Family Parcels',
    description: 'CLAREMONT · SR1 · R2.5M–R6M',
    values: {
      name: 'Claremont Family Parcels',
      minPrice: '2500000',
      maxPrice: '6000000',
      allotmentArea: 'CLAREMONT',
      zoning: 'SR1',
      alertsEnabled: true,
    },
  },
] as const;

export const WatchlistsPage = ({
  watchlistsHook = useWatchlists,
  deleteDelayMs = UNDO_DELETE_DELAY_MS,
}: WatchlistsPageProps = {}) => {
  useRouteMeta({ title: 'Watchlists & Alerts — CapeWise GIS' });
  const {
    watchlists,
    matchLogs,
    isLoading,
    error,
    retry,
    createWatchlist,
    deleteWatchlist,
    updateWatchlist,
    markMatchLogRead,
  } = watchlistsHook();
  const { toast } = useToast();
  const [isCreating, setIsCreating] = useState(false);
  const [newWatchlist, setNewWatchlist] = useState({
    name: '',
    minPrice: '',
    maxPrice: '',
    allotmentArea: '',
    zoning: '',
    alertsEnabled: true,
  });
  const [pendingDelete, setPendingDelete] = useState<{ id: string; name: string } | null>(null);
  const [pendingDeleteIds, setPendingDeleteIds] = useState<Set<string>>(() => new Set());
  const pendingTimersRef = useRef<Map<string, PendingDeleteEntry>>(new Map());
  const deleteWatchlistRef = useRef(deleteWatchlist);
  const isMountedRef = useRef(true);
  const navigate = useNavigate();

  deleteWatchlistRef.current = deleteWatchlist;

  const commitDelete = async (wl: { id: string; name: string }) => {
    try {
      await deleteWatchlistRef.current(wl.id);
      if (isMountedRef.current) {
        setPendingDeleteIds((prev) => {
          if (!prev.has(wl.id)) return prev;
          const next = new Set(prev);
          next.delete(wl.id);
          return next;
        });
      }
    } catch (err: unknown) {
      if (isMountedRef.current) {
        setPendingDeleteIds((prev) => {
          if (!prev.has(wl.id)) return prev;
          const next = new Set(prev);
          next.delete(wl.id);
          return next;
        });
      }
      const msg = err instanceof Error ? err.message : 'Failed to delete watchlist.';
      toast({ title: 'Failed to delete watchlist', description: msg, variant: 'destructive' });
    }
  };

  useEffect(() => {
    isMountedRef.current = true;
    const timers = pendingTimersRef.current;
    return () => {
      isMountedRef.current = false;
      timers.forEach((entry, id) => {
        clearTimeout(entry.timer);
        timers.delete(id);
        entry.dismissToast();
        void deleteWatchlistRef.current(id).catch((err: unknown) => {
          const msg = err instanceof Error ? err.message : 'Failed to delete watchlist.';
          toast({ title: 'Failed to delete watchlist', description: msg, variant: 'destructive' });
        });
      });
    };
  }, [toast]);

  const { execute: handleCreate, isPending: isSavingWatchlist } = useAsyncAction(
    async () => {
      if (!newWatchlist.name) return;
      await createWatchlist(
        newWatchlist.name,
        {
          minPrice: newWatchlist.minPrice ? parseInt(newWatchlist.minPrice) : undefined,
          maxPrice: newWatchlist.maxPrice ? parseInt(newWatchlist.maxPrice) : undefined,
          allotmentArea: newWatchlist.allotmentArea || undefined,
          zoning: newWatchlist.zoning || undefined,
        },
        newWatchlist.alertsEnabled
      );
      toast({
        title: 'Watchlist created',
        description: 'We will notify you when properties match your criteria.',
      });
      setIsCreating(false);
      setNewWatchlist({
        name: '',
        minPrice: '',
        maxPrice: '',
        allotmentArea: '',
        zoning: '',
        alertsEnabled: true,
      });
    },
    {
      errorTitle: 'Failed to create watchlist',
    }
  );

  const handleToggleAlerts = async (wl: { id: string; name: string; alertsEnabled: boolean }) => {
    try {
      await updateWatchlist(wl.id, { alertsEnabled: !wl.alertsEnabled });
      toast({
        title: `Alerts ${!wl.alertsEnabled ? 'enabled' : 'disabled'}`,
        description: `Watchlist "${wl.name}" will ${!wl.alertsEnabled ? 'now' : 'no longer'} notify you of matches.`,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to update alerts.';
      toast({ title: 'Failed to update alerts', description: msg, variant: 'destructive' });
    }
  };

  const handleReadAndGo = async (logId: string, erfNumber: string) => {
    await markMatchLogRead(logId);
    navigate('/app/map', { state: { queryErfNumber: erfNumber } });
  };

  const handleUndoDelete = (id: string) => {
    const entry = pendingTimersRef.current.get(id);
    if (!entry) return;
    clearTimeout(entry.timer);
    pendingTimersRef.current.delete(id);
    setPendingDeleteIds((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    entry.dismissToast();
  };

  const handleConfirmDelete = (wl: { id: string; name: string }) => {
    const existing = pendingTimersRef.current.get(wl.id);
    if (existing) {
      clearTimeout(existing.timer);
      existing.dismissToast();
      pendingTimersRef.current.delete(wl.id);
    }

    setPendingDeleteIds((prev) => {
      const next = new Set(prev);
      next.add(wl.id);
      return next;
    });

    const toastHandle = toast({
      title: 'Watchlist deleted',
      description: `"${wl.name}" has been removed.`,
      duration: deleteDelayMs,
      action: (
        <ToastAction altText="Undo watchlist deletion" onClick={() => handleUndoDelete(wl.id)}>
          Undo
        </ToastAction>
      ),
    });

    const timer = setTimeout(() => {
      pendingTimersRef.current.delete(wl.id);
      void commitDelete(wl);
    }, deleteDelayMs);

    pendingTimersRef.current.set(wl.id, {
      timer,
      item: wl,
      dismissToast: toastHandle.dismiss,
    });
  };

  const visibleWatchlists = watchlists.filter((wl) => !pendingDeleteIds.has(wl.id));

  const loadingFallback = (
    <div
      className="flex items-center justify-center py-16"
      role="status"
      aria-label="Loading watchlists"
    >
      <div className="flex items-center gap-2 text-surface-500">
        <Activity className="h-5 w-5 animate-pulse" /> Loading Watchlists...
      </div>
    </div>
  );

  return (
    <div className="flex-1 overflow-auto bg-surface-50 z-0 p-8 h-full">
      <div className="max-w-4xl mx-auto space-y-8">
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-surface-900 flex items-center gap-2">
              <Bell className="h-6 w-6 text-state-error" /> Watchlists & Alerts
            </h1>
            <p className="text-sm text-surface-600 mt-1">
              Receive notifications when properties matching your criteria hit the market or update.
            </p>
          </div>
          <Button onClick={() => setIsCreating(true)} className="gap-2">
            <Plus className="h-4 w-4" /> New Watchlist
          </Button>
        </div>

        {isCreating && (
          <Card className="p-6 border-state-error-border shadow-sm animate-in fade-in zoom-in-95">
            <h2 className="text-sm font-semibold text-surface-900 mb-4">Create New Watchlist</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="watchlist-name"
                  className="text-xs font-semibold text-surface-500 mb-1 block uppercase tracking-wider"
                >
                  Watchlist Name
                </label>
                <Input
                  id="watchlist-name"
                  name="watchlistName"
                  placeholder="e.g. Camps Bay Luxury"
                  value={newWatchlist.name}
                  aria-label="Watchlist Name"
                  onChange={(e) => setNewWatchlist({ ...newWatchlist, name: e.target.value })}
                />
              </div>
              <div>
                <label
                  htmlFor="watchlist-area"
                  className="text-xs font-semibold text-surface-500 mb-1 block uppercase tracking-wider"
                >
                  Allotment Area
                </label>
                <Input
                  id="watchlist-area"
                  name="watchlistArea"
                  placeholder="e.g. CAMPS BAY"
                  value={newWatchlist.allotmentArea}
                  aria-label="Allotment Area"
                  onChange={(e) =>
                    setNewWatchlist({ ...newWatchlist, allotmentArea: e.target.value })
                  }
                />
              </div>
              <div>
                <label
                  htmlFor="watchlist-min-price"
                  className="text-xs font-semibold text-surface-500 mb-1 block uppercase tracking-wider"
                >
                  Min Price (R)
                </label>
                <Input
                  id="watchlist-min-price"
                  name="watchlistMinPrice"
                  type="number"
                  placeholder="2000000"
                  value={newWatchlist.minPrice}
                  aria-label="Min Price (R)"
                  onChange={(e) => setNewWatchlist({ ...newWatchlist, minPrice: e.target.value })}
                />
              </div>
              <div>
                <label
                  htmlFor="watchlist-max-price"
                  className="text-xs font-semibold text-surface-500 mb-1 block uppercase tracking-wider"
                >
                  Max Price (R)
                </label>
                <Input
                  id="watchlist-max-price"
                  name="watchlistMaxPrice"
                  type="number"
                  placeholder="5000000"
                  value={newWatchlist.maxPrice}
                  aria-label="Max Price (R)"
                  onChange={(e) => setNewWatchlist({ ...newWatchlist, maxPrice: e.target.value })}
                />
              </div>
              <div>
                <label
                  htmlFor="watchlist-zoning"
                  className="text-xs font-semibold text-surface-500 mb-1 block uppercase tracking-wider"
                >
                  Zoning
                </label>
                <Input
                  id="watchlist-zoning"
                  name="watchlistZoning"
                  placeholder="e.g. SR1"
                  value={newWatchlist.zoning}
                  aria-label="Zoning"
                  onChange={(e) => setNewWatchlist({ ...newWatchlist, zoning: e.target.value })}
                />
              </div>
              <div className="flex items-center pt-8">
                <Switch
                  checked={newWatchlist.alertsEnabled}
                  onCheckedChange={(checked) =>
                    setNewWatchlist({ ...newWatchlist, alertsEnabled: checked })
                  }
                />
                <span className="ml-2 text-sm text-surface-600">
                  Enable alerts for this watchlist
                </span>
              </div>
            </div>
            <div className="mt-6 flex gap-3">
              <Button
                onClick={() => handleCreate()}
                disabled={!newWatchlist.name || isSavingWatchlist}
                className="bg-state-error-solid hover:bg-state-error-solid/90"
              >
                {isSavingWatchlist ? (
                  <>
                    <Loader2 className="h-4 w-4 mr-2 animate-spin" /> Saving...
                  </>
                ) : (
                  'Save Watchlist'
                )}
              </Button>
              <Button
                variant="outline"
                onClick={() => setIsCreating(false)}
                disabled={isSavingWatchlist}
              >
                Cancel
              </Button>
            </div>
          </Card>
        )}

        <CollectionStateView
          isLoading={isLoading}
          error={error}
          onRetry={retry}
          errorTitle="Failed to load watchlists"
          loadingFallback={loadingFallback}
        >
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="space-y-6">
              <h2 className="text-lg font-semibold text-surface-900 border-b border-surface-200 pb-2">
                Your Watchlists
              </h2>
              {visibleWatchlists.length === 0 ? (
                <div className="text-center py-6 px-4 bg-surface-50 border border-surface-200 rounded-lg space-y-4">
                  <div>
                    <Bell className="h-8 w-8 text-surface-400 mx-auto mb-2" aria-hidden="true" />
                    <p className="text-sm text-surface-600">No watchlists configured yet.</p>
                  </div>
                  <div className="space-y-2 text-left">
                    <p className="text-xs font-semibold uppercase tracking-wider text-surface-600 text-center">
                      Start from a template
                    </p>
                    {STARTER_WATCHLIST_TEMPLATES.map((template) => (
                      <button
                        key={template.label}
                        type="button"
                        onClick={() => {
                          setNewWatchlist({ ...template.values });
                          setIsCreating(true);
                        }}
                        className="w-full min-h-[44px] flex flex-col items-start gap-0.5 rounded-lg border border-surface-200 bg-surface-50 hover:bg-surface-100 px-3 py-2 text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                      >
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-surface-900">
                          <Plus
                            className="h-3.5 w-3.5 shrink-0 text-primary-600 dark:text-primary-500"
                            aria-hidden="true"
                          />
                          {template.label}
                        </span>
                        <span className="text-xs text-surface-600">{template.description}</span>
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  {visibleWatchlists.map((wl) => (
                    <div
                      key={wl.id}
                      className="p-4 bg-surface-50 border border-surface-200 rounded-lg shadow-sm space-y-2"
                    >
                      <div className="flex justify-between items-start">
                        <div className="flex items-center gap-2">
                          <h3 className="font-semibold text-surface-900">{wl.name}</h3>
                          {wl.alertsEnabled && (
                            <span className="text-xs bg-state-success-bg text-state-success px-2 py-0.5 rounded border border-state-success-border">
                              ALERTS ON
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            onClick={() => handleToggleAlerts(wl)}
                            aria-label={
                              wl.alertsEnabled
                                ? `Disable alerts for ${wl.name}`
                                : `Enable alerts for ${wl.name}`
                            }
                            className="p-1 text-surface-400 hover:text-state-error transition-colors cursor-pointer rounded"
                          >
                            {wl.alertsEnabled ? (
                              <Bell className="h-4 w-4 text-state-error" />
                            ) : (
                              <Bell className="h-4 w-4" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => setPendingDelete({ id: wl.id, name: wl.name })}
                            aria-label={`Delete watchlist ${wl.name}`}
                            className="text-surface-400 hover:text-state-error transition-colors cursor-pointer"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                      <div className="space-y-1 text-xs text-surface-500">
                        {wl.filters.allotmentArea && (
                          <div>
                            <span className="font-medium">Area:</span> {wl.filters.allotmentArea}
                          </div>
                        )}
                        {wl.filters.zoning && (
                          <div>
                            <span className="font-medium">Zoning:</span> {wl.filters.zoning}
                          </div>
                        )}
                        {(wl.filters.minPrice || wl.filters.maxPrice) && (
                          <div>
                            <span className="font-medium">Price:</span> R{' '}
                            {wl.filters.minPrice?.toLocaleString() || '0'} -{' '}
                            {wl.filters.maxPrice
                              ? `R ${wl.filters.maxPrice.toLocaleString()}`
                              : 'Any'}
                          </div>
                        )}
                        <div>
                          <span className="font-medium">Alerts:</span>{' '}
                          {wl.alertsEnabled ? 'Enabled' : 'Disabled'}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-6 md:col-span-2">
              <h2 className="text-lg font-semibold text-surface-900 border-b border-surface-200 pb-2">
                Recent Match Alerts
              </h2>
              {matchLogs.length === 0 ? (
                <div className="text-center py-12 bg-surface-50 border border-surface-200 rounded-lg">
                  <Search className="h-8 w-8 text-surface-300 mx-auto mb-2" />
                  <p className="text-sm text-surface-500">
                    No alerts yet. We'll notify you when new properties match your watchlists.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {matchLogs.map((log) => {
                    const matchedWatchlist = watchlists.find((w) => w.id === log.watchlistId);
                    return (
                      <div
                        key={log.id}
                        className={cn(
                          'p-4 border rounded-lg flex items-center justify-between transition-colors',
                          !log.read
                            ? 'bg-state-error-bg border-state-error-border'
                            : 'bg-surface-50 border-surface-200'
                        )}
                      >
                        <div>
                          <div className="flex items-center gap-2 mb-1">
                            <div
                              className={cn(
                                'h-2 w-2 rounded-full',
                                !log.read ? 'bg-state-error' : 'bg-surface-300'
                              )}
                            />
                            <span className="text-xs font-semibold text-surface-500 uppercase tracking-widest">
                              {matchedWatchlist?.name || 'Unknown Watchlist'}
                            </span>
                          </div>
                          <h3 className="text-base font-semibold text-surface-900">
                            ERF {log.erfNumber} in {log.allotmentArea}
                          </h3>
                          <p className="text-xs text-surface-500 mt-1">
                            Matched on {new Date(log.matchedAt).toLocaleDateString()}
                          </p>
                        </div>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => handleReadAndGo(log.id, log.erfNumber)}
                          className="gap-2"
                        >
                          <MapPin className="h-4 w-4" /> View Map
                        </Button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </CollectionStateView>
      </div>

      <ConfirmDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null);
        }}
        title="Delete Watchlist"
        description={
          pendingDelete
            ? `Are you sure you want to delete "${pendingDelete.name}"? You will have 5 seconds to undo.`
            : 'Are you sure you want to delete this watchlist?'
        }
        confirmText="Delete"
        cancelText="Cancel"
        variant="destructive"
        onConfirm={() => {
          if (pendingDelete) {
            handleConfirmDelete(pendingDelete);
          }
        }}
      />
    </div>
  );
};
