/**
 * ============================================================
 * FILE: src/components/layout/WatchlistAlertsPopover.tsx
 * PURPOSE:
 *   Inline watchlist alerts popover anchored to the global header
 *   notification bell in AppLayout. Allows analysts to inspect recent
 *   match_logs, mark alerts read, or jump directly to a matched parcel
 *   on /app/map without losing their active map session.
 *
 * RESPONSIBILITIES:
 *   - Subscribe to user-scoped watchlists and match_logs via useWatchlists
 *   - Render an accessible Radix DropdownMenu popover with >=44px targets
 *   - Support one-click markMatchLogRead and parcel lookup via queryErfNumber state
 *   - Provide a secondary footer link to /app/watchlists for full rule editing
 *
 * ARCHITECTURE ROLE:
 *   Global header alert triage control inside AppLayout.tsx; replaces the
 *   direct navigate('/app/watchlists') bell button while keeping full
 *   watchlist management on /app/watchlists.
 *
 * KEY ELEMENTS:
 *   - WatchlistAlertsPopover (exported functional component)
 *   - WatchlistAlertsPopoverProps interface
 *
 * DEPENDENCIES:
 *   - react, react-router (useNavigate)
 *   - lucide-react (Bell, Check, CheckCheck, ExternalLink, MapPin)
 *   - @/hooks/useWatchlists (useWatchlists, MatchLog)
 *   - @/components/ui/DropdownMenu
 *   - @/components/ui/useToast
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input:
 *     unreadCount (from useNotifications), matchLogs & watchlists (from useWatchlists)
 *   Output:
 *     markMatchLogRead Firestore writes; /app/map navigation with queryErfNumber state;
 *     /app/watchlists navigation via secondary footer link
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Simplified `formatSourceRegisterLabel` to use canonical
 *     `formatMonitoredRegisterLabel` (mapping historical `zoning` logs to
 *     `Property & Zoning`).
 *   - 2026-12-29: Surface external register provenance badge (`sourceRegister`)
 *     and `changeSummary` alongside parcel link in alert items.
 *   - Uses canonical surface-*, primary-*, state-*, and focus-ring tokens only
 *   - Every interactive control enforces min-h-[44px] and focus-visible rings
 *
 * AI AGENT NOTES:
 *   - Never nest <button> inside <DropdownMenuItem>; keep "Mark read" as a sibling control
 * ============================================================
 */

import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { Bell, Check, CheckCheck, ExternalLink, MapPin, Sparkles } from 'lucide-react';
import {
  useWatchlists,
  formatMonitoredRegisterLabel,
  buildAlertInvestigationPrompt,
  ALERT_RISK_TIER_LABELS,
  type AlertRiskTier,
  type MatchLog,
} from '@/hooks/useWatchlists';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/DropdownMenu';
import { StatusBadge, type StatusBadgeState } from '@/components/ui/StatusBadge';
import { useToast } from '@/components/ui/useToast';
import { buildErfLookupHandoff } from '@/lib/mapNavigationState';
import { cn } from '@/lib/utils';

export interface WatchlistAlertsPopoverProps {
  /** Unread count from useNotifications, reconciled with live matchLogs */
  unreadCount?: number;
  /** Optional hook override for unit testing */
  watchlistsHook?: typeof useWatchlists;
  /** Optional initial open state (defaults to false) */
  defaultOpen?: boolean;
}

function formatSourceRegisterLabel(sourceRegister?: string): string | null {
  return formatMonitoredRegisterLabel(sourceRegister);
}

function getRiskBadgeState(tier: AlertRiskTier): StatusBadgeState {
  switch (tier) {
    case 'HIGH':
      return 'destructive';
    case 'MEDIUM':
      return 'warning';
    case 'LOW':
      return 'info';
    case 'INFO':
    default:
      return 'neutral';
  }
}

const MATCHED_TIMESTAMP_FORMATTER = new Intl.DateTimeFormat('en-ZA', {
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

function formatMatchedTimestamp(iso?: string): string {
  if (!iso) return 'Recently';
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return iso;
  try {
    return MATCHED_TIMESTAMP_FORMATTER.format(new Date(parsed));
  } catch {
    return iso;
  }
}

export const WatchlistAlertsPopover: React.FC<WatchlistAlertsPopoverProps> = ({
  unreadCount = 0,
  watchlistsHook = useWatchlists,
  defaultOpen = false,
}) => {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { watchlists, matchLogs, isLoading, markMatchLogRead } = watchlistsHook();
  const [open, setOpen] = useState(defaultOpen);
  const [busyId, setBusyId] = useState<string | null>(null);

  const watchlistNameById = useMemo(() => {
    const map = new Map<string, string>();
    watchlists.forEach((w) => map.set(w.id, w.name));
    return map;
  }, [watchlists]);

  const sortedLogs = useMemo(() => {
    return [...matchLogs].sort((a, b) => {
      if (a.read !== b.read) return a.read ? 1 : -1;
      const timeA = Date.parse(a.matchedAt || '') || 0;
      const timeB = Date.parse(b.matchedAt || '') || 0;
      return timeB - timeA;
    });
  }, [matchLogs]);

  const unreadLogs = useMemo(() => sortedLogs.filter((l) => !l.read), [sortedLogs]);
  const effectiveUnreadCount = Math.max(unreadCount, unreadLogs.length);

  const handleMarkRead = async (log: MatchLog) => {
    if (log.read) return;
    setBusyId(log.id);
    try {
      await markMatchLogRead(log.id);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Could not mark alert as read.';
      toast({ title: 'Update failed', description: msg, variant: 'destructive' });
    } finally {
      setBusyId(null);
    }
  };

  const handleMarkAllRead = async () => {
    if (unreadLogs.length === 0) return;
    setBusyId('all');
    try {
      await Promise.all(unreadLogs.map((l) => markMatchLogRead(l.id)));
      toast({
        title: 'Alerts marked read',
        description: `Cleared ${unreadLogs.length} unread watchlist ${unreadLogs.length === 1 ? 'alert' : 'alerts'}.`,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Could not mark all alerts read.';
      toast({ title: 'Update failed', description: msg, variant: 'destructive' });
    } finally {
      setBusyId(null);
    }
  };

  const handleFocusMatch = async (log: MatchLog) => {
    setOpen(false);
    if (!log.read) {
      try {
        await markMatchLogRead(log.id);
      } catch {
        // Continue focusing the parcel even if read-state persistence fails transiently
      }
    }
    navigate('/app/map', {
      state: {
        queryErfNumber: log.erfNumber,
      },
    });
  };

  const handleInvestigateWithAi = async (log: MatchLog, watchlistName?: string) => {
    setOpen(false);
    if (!log.read) {
      try {
        await markMatchLogRead(log.id);
      } catch {
        // Continue launching due diligence even if read-state persistence fails transiently
      }
    }
    const agentQuery = buildAlertInvestigationPrompt(log, watchlistName);
    navigate('/app/map', {
      state: buildErfLookupHandoff({
        erfNumber: log.erfNumber,
        allotmentArea: log.allotmentArea,
        agentQuery,
      }),
    });
  };

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center text-surface-600 hover:text-surface-900 p-2.5 rounded-lg border border-surface-200 bg-surface-50 hover:bg-surface-100 relative transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring shrink-0"
          title="Watchlist alerts"
          aria-label={`Watchlist alerts${effectiveUnreadCount > 0 ? ` — ${effectiveUnreadCount} unread` : ''}`}
        >
          <Bell className="h-4 w-4" aria-hidden="true" />
          {effectiveUnreadCount > 0 && (
            <span
              aria-hidden="true"
              className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-primary-600 text-surface-50 text-[10px] font-mono font-bold flex items-center justify-center border border-surface-50"
            >
              {effectiveUnreadCount > 99 ? '99+' : effectiveUnreadCount}
            </span>
          )}
        </button>
      </DropdownMenuTrigger>

      <DropdownMenuContent
        align="end"
        className="w-80 sm:w-96 bg-surface-50 border border-surface-200 shadow-xl p-0 text-surface-900"
      >
        {/* Header */}
        <div className="px-4 py-2.5 border-b border-surface-200 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Bell className="h-4 w-4 text-primary-600 dark:text-primary-400 shrink-0" aria-hidden="true" />
            <span className="text-xs font-semibold text-surface-900 truncate">
              Watchlist Alerts
            </span>
            {effectiveUnreadCount > 0 && (
              <span className="text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded-full bg-primary-500/15 text-primary-700 dark:text-primary-400">
                {effectiveUnreadCount} unread
              </span>
            )}
          </div>

          {unreadLogs.length > 0 && (
            <button
              type="button"
              onClick={() => void handleMarkAllRead()}
              disabled={busyId === 'all'}
              className="inline-flex min-h-[44px] items-center gap-1 px-2 text-[11px] font-medium text-primary-600 dark:text-primary-400 hover:bg-surface-100 rounded-md cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring transition-colors shrink-0"
              aria-label="Mark all read — watchlist alerts"
            >
              <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
              Mark all read
            </button>
          )}
        </div>

        {/* Body */}
        <div className="max-h-80 overflow-y-auto overscroll-contain p-1.5 space-y-1">
          {isLoading && sortedLogs.length === 0 ? (
            <div
              role="status"
              aria-label="Loading watchlist alerts"
              className="p-3 space-y-2"
            >
              <div className="h-11 rounded-md bg-surface-100 animate-pulse" />
              <div className="h-11 rounded-md bg-surface-100 animate-pulse" />
            </div>
          ) : sortedLogs.length === 0 ? (
            <div className="px-4 py-6 text-center space-y-1">
              <p className="text-xs font-semibold text-surface-900">
                No watchlist alerts yet
              </p>
              <p className="text-[11px] text-surface-600">
                New property matches will appear here so you can inspect them without leaving the map.
              </p>
            </div>
          ) : (
            sortedLogs.slice(0, 20).map((log) => {
              const watchlistName = watchlistNameById.get(log.watchlistId);
              const isBusy = busyId === log.id || busyId === 'all';

              return (
                <div
                  key={log.id}
                  className={cn(
                    'flex items-center gap-1 rounded-md border transition-colors',
                    log.read
                      ? 'border-transparent bg-surface-50'
                      : 'border-primary-500/25 bg-primary-500/5',
                  )}
                >
                  <DropdownMenuItem
                    onSelect={() => {
                      void handleFocusMatch(log);
                    }}
                    className="flex-1 min-w-0 min-h-[44px] cursor-pointer flex items-start gap-2.5 px-2.5 py-2 rounded-md focus:bg-surface-100 focus:text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        'mt-1.5 h-2 w-2 rounded-full shrink-0',
                        log.read ? 'bg-surface-300' : 'bg-primary-500',
                      )}
                    />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <MapPin className="h-3.5 w-3.5 text-primary-600 dark:text-primary-400 shrink-0" aria-hidden="true" />
                        <span className="text-xs font-semibold text-surface-900 truncate">
                          ERF {log.erfNumber}
                        </span>
                        {log.riskTier && (
                          <StatusBadge
                            state={getRiskBadgeState(log.riskTier)}
                            size="sm"
                          >
                            {ALERT_RISK_TIER_LABELS[log.riskTier]}
                          </StatusBadge>
                        )}
                        {formatSourceRegisterLabel(log.sourceRegister) && (
                          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-primary-500/15 text-primary-700 dark:text-primary-400 shrink-0">
                            {formatSourceRegisterLabel(log.sourceRegister)}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-surface-600 truncate mt-0.5">
                        {log.allotmentArea || 'Cape Town'}
                        {watchlistName ? ` · ${watchlistName}` : ''}
                      </p>
                      {log.aiImpactSummary && (
                        <p className="text-[11px] text-surface-800 line-clamp-2 mt-0.5">
                          {log.aiImpactSummary}
                        </p>
                      )}
                      {log.changeSummary && (
                        <p
                          className={cn(
                            'text-[11px] line-clamp-2 mt-0.5',
                            log.aiImpactSummary ? 'text-surface-600 font-mono text-[10px]' : 'text-surface-700',
                          )}
                        >
                          {log.changeSummary}
                        </p>
                      )}
                      <p className="text-[10px] font-mono text-surface-500 mt-0.5">
                        {log.retrievedAt
                          ? `Retrieved ${formatMatchedTimestamp(log.retrievedAt)}`
                          : formatMatchedTimestamp(log.matchedAt)}
                      </p>
                    </div>
                  </DropdownMenuItem>

                  <div className="flex items-center shrink-0">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleInvestigateWithAi(log, watchlistName);
                      }}
                      disabled={isBusy}
                      aria-label={`Investigate ERF ${log.erfNumber} with AI`}
                      title="Investigate with AI"
                      className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md text-primary-600 dark:text-primary-400 hover:bg-surface-100 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring transition-colors shrink-0"
                    >
                      <Sparkles className="h-4 w-4" aria-hidden="true" />
                    </button>

                    {!log.read && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleMarkRead(log);
                        }}
                        disabled={isBusy}
                        aria-label={`Mark ERF ${log.erfNumber} alert as read`}
                        title="Mark as read"
                        className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md text-surface-600 hover:text-primary-600 dark:hover:text-primary-400 hover:bg-surface-100 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring transition-colors shrink-0"
                      >
                        <Check className="h-4 w-4" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        <DropdownMenuSeparator className="my-0 bg-surface-200" />

        {/* Footer secondary link to full watchlists management */}
        <div className="p-1.5">
          <DropdownMenuItem
            onSelect={() => navigate('/app/watchlists')}
            className="w-full min-h-[44px] cursor-pointer justify-between px-3 py-2 text-xs font-semibold text-primary-600 dark:text-primary-400 hover:bg-surface-100 focus:bg-surface-100 focus:text-primary-700 dark:focus:text-primary-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            <span>Manage watchlists &amp; rules</span>
            <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          </DropdownMenuItem>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
