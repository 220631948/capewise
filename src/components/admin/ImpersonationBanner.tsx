/**
 * ============================================================
 * FILE: src/components/admin/ImpersonationBanner.tsx
 * PURPOSE:
 *   Persistent amber banner rendered while a super admin is impersonating
 *   a target user. Displays who is being impersonated, the originating
 *   admin/role, and a read-only lock badge, with a one-click action to
 *   end the impersonation session.
 *
 * RESPONSIBILITIES:
 *   - Renders only when `isImpersonating` is true.
 *   - Shows the impersonated identifier, impersonating admin UID/role,
 *     and the read-only status badge.
 *   - Calls `stopImpersonation()` (with a loading state) when the user
 *     clicks "End Impersonation".
 *
 * ARCHITECTURE ROLE:
 *   Mounted at the top of the app shell so the banner is always visible
 *   above map and admin surfaces during an impersonation session.
 *
 * KEY ELEMENTS:
 *   - `ImpersonationBanner` — React.FC (named export).
 *   - Uses `useImpersonation` from '@/contexts/ImpersonationContext'
 *     (`isImpersonating`, `stopImpersonation`, `impersonatingAdminUid`,
 *     `impersonatorRole`, `isReadOnly`) and `useAuth`.
 *
 * DEPENDENCIES:
 *   - react
 *   - lucide-react (LogOut, ShieldAlert, Loader2, UserCheck, Lock, Eye)
 *   - `Button` from '@/components/ui/Button'
 *
 * DATA FLOW:
 *   Input:
 *     Impersonation context state; current auth user.
 *   Output:
 *     Banner UI; `stopImpersonation()` on the end button.
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Removed continuous animate-pulse and animate-ping animations from static banner icons while keeping Loader2 animate-spin during stop action.
 *   - `id="impersonation-notification-bar"` and
 *     `id="end-impersonation-btn"` are used by tests/E2E selectors.
 *
 * AI AGENT NOTES:
 *   - Never allow the banner to be hidden while impersonating — it is a
 *     security/audit invariant, not a cosmetic detail.
 * ============================================================
 */

import React, { useEffect, useState } from 'react';
import { useImpersonation } from '@/contexts/ImpersonationContext';
import { useAuth } from '@/contexts/AuthContext';
import { LogOut, ShieldAlert, Loader2, UserCheck, Lock, Eye, Clock, FileText } from 'lucide-react';
import { Button } from '@/components/ui/Button';

export function formatRemainingCountdown(expiresAtSec: number | null, nowMs: number = Date.now()): string | null {
  if (!expiresAtSec || !Number.isFinite(expiresAtSec)) return null;
  const remainingSec = Math.max(0, Math.floor((expiresAtSec * 1000 - nowMs) / 1000));
  if (remainingSec <= 0) return 'Expired';
  const mins = Math.floor(remainingSec / 60);
  const secs = remainingSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export const ImpersonationBanner = () => {
  const {
    isImpersonating,
    stopImpersonation,
    impersonatingAdminUid,
    impersonatorRole,
    isReadOnly,
    impersonationExpiresAt,
    impersonationJustification,
  } = useImpersonation();
  const { user } = useAuth();
  const [isStopping, setIsStopping] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!isImpersonating || !impersonationExpiresAt) return;
    setNowMs(Date.now());
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, [isImpersonating, impersonationExpiresAt]);

  if (!isImpersonating) return null;

  const handleStop = async () => {
    setIsStopping(true);
    try {
      await stopImpersonation();
    } catch (e) {
      console.error('Failed to stop impersonation session:', e);
      setIsStopping(false);
    }
  };

  const impersonatedIdentifier = user?.displayName || user?.email || user?.uid || 'Target User';
  const countdown = formatRemainingCountdown(impersonationExpiresAt, nowMs);
  const isExpired = countdown === 'Expired';

  return (
    <div
      id="impersonation-notification-bar"
      className="w-full shrink-0 z-50 bg-linear-to-r from-state-warning via-state-error to-state-warning text-state-error-on-solid shadow-lg border-b border-state-error/60 font-sans transition-all duration-300"
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-2 flex flex-col sm:flex-row items-center justify-between gap-2.5">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex items-center justify-center bg-surface-900/20 rounded-lg p-1.5 shrink-0 border border-surface-50/20 shadow-inner">
            <ShieldAlert className="w-5 h-5 text-state-warning" aria-hidden="true" />
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-3 text-xs min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="bg-state-warning-bg text-state-warning border border-state-warning-border px-2 py-0.5 rounded text-[10px] font-bold tracking-wider uppercase flex items-center gap-1 shrink-0">
                <span className="h-1.5 w-1.5 rounded-full bg-state-warning" aria-hidden="true" />
                Impersonating Session
              </span>
              {isReadOnly && (
                <span className="bg-surface-900/60 text-surface-200 border border-surface-500/40 px-1.5 py-0.5 rounded text-caption font-mono uppercase shrink-0 flex items-center gap-1">
                  <Lock className="w-2.5 h-2.5 text-surface-300" aria-hidden="true" />
                  Read-Only
                </span>
              )}
              {countdown && (
                <span
                  data-testid="impersonation-expiry-countdown"
                  className={`px-1.5 py-0.5 rounded text-caption font-mono tabular-nums shrink-0 flex items-center gap-1 border ${
                    isExpired
                      ? 'bg-state-error-bg text-state-error border-state-error-border font-bold'
                      : 'bg-surface-900/60 text-surface-100 border-surface-500/40'
                  }`}
                  title="Server-enforced session expiry countdown"
                >
                  <Clock className="w-2.5 h-2.5" aria-hidden="true" />
                  <span>{isExpired ? 'Expired' : `${countdown} left`}</span>
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5 truncate">
              <UserCheck className="w-3.5 h-3.5 text-state-warning shrink-0" aria-hidden="true" />
              <span className="font-semibold text-state-error-on-solid truncate" title={impersonatedIdentifier}>
                {impersonatedIdentifier}
              </span>
              {impersonatingAdminUid && (
                <span className="text-[11px] text-state-warning/80 font-mono hidden md:inline">
                  (Admin: {impersonatingAdminUid}{impersonatorRole ? ` • ${impersonatorRole}` : ''})
                </span>
              )}
            </div>

            {impersonationJustification && (
              <div
                data-testid="impersonation-justification"
                className="hidden xl:flex items-center gap-1 text-[11px] text-surface-100/90 bg-surface-900/30 px-2 py-0.5 rounded truncate max-w-xs"
                title={impersonationJustification}
              >
                <FileText className="w-3 h-3 shrink-0 text-state-warning" aria-hidden="true" />
                <span className="truncate">{impersonationJustification}</span>
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <span className="hidden lg:inline-flex items-center gap-1 text-[10px] uppercase font-mono text-state-warning/80 bg-surface-900/20 px-2 py-1 rounded">
            <Eye className="w-3 h-3 text-state-warning" aria-hidden="true" />
            Audit Logging Active
          </span>

          <Button
            variant="outline"
            size="sm"
            onClick={handleStop}
            disabled={isStopping}
            className="bg-surface-50 text-state-error hover:bg-state-error/15 border-border-default shadow-md font-bold text-xs h-8 px-3 gap-1.5 transition-all transform active:scale-95 cursor-pointer"
            id="end-impersonation-btn"
          >
            {isStopping ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin text-state-error" aria-hidden="true" />
                <span>Ending...</span>
              </>
            ) : (
              <>
                <LogOut className="w-3.5 h-3.5 text-state-error" aria-hidden="true" />
                <span>End Impersonation</span>
              </>
            )}
          </Button>
        </div>
      </div>
    </div>
  );
};

