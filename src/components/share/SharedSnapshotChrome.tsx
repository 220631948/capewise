/**
 * ============================================================
 * FILE: src/components/share/SharedSnapshotChrome.tsx
 * PURPOSE:
 *   Dedicated read-only external viewer shell for /share/compare/:token
 *   and /share/map/:token. Displays tenant white-label branding, read-only
 *   metadata, and statutory advisory disclaimer while hiding all internal
 *   workspace navigation, mutators, and external comment controls.
 *
 * RESPONSIBILITIES:
 *   - Render contrast-safe tenant branding header (agency name, logo, accent colors)
 *   - Render read-only snapshot badge, creation/expiry timestamps, and statutory footer
 *   - Render fail-closed Loading, Expired/Revoked (410), Invalid (401), and Network
 *     Error states with zero tenant branding or records exposed on failure
 *
 * ARCHITECTURE ROLE:
 *   Shared shell wrapping SharedComparePage and SharedMapPage outside AppLayout
 *   and TenantAuthGuard.
 *
 * KEY ELEMENTS:
 *   - SharedSnapshotChrome (ready state shell)
 *   - SharedSnapshotStateView (loading / expired / invalid / retry error view)
 *
 * DEPENDENCIES:
 *   - @/services/branding/pdfBrandingAdapter (resolvePdfBranding)
 *   - @/services/share/snapshotShareTypes (SnapshotBranding)
 *   - @/components/ui (Button, Skeleton)
 *   - lucide-react
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial read-only branded chrome for public snapshot routes.
 * ============================================================
 */

import React from 'react';
import { Clock, Eye, Lock, RefreshCw, ShieldAlert } from 'lucide-react';
import { resolvePdfBranding } from '@/services/branding/pdfBrandingAdapter';
import type { BrandingResolvedColors } from '@/services/branding/types';
import type { SnapshotBranding } from '@/services/share/snapshotShareTypes';
import { Button, Skeleton } from '@/components/ui';

function rgbRatioToCss(rgb: BrandingResolvedColors): string {
  const r = Math.round(Math.max(0, Math.min(1, rgb.r)) * 255);
  const g = Math.round(Math.max(0, Math.min(1, rgb.g)) * 255);
  const b = Math.round(Math.max(0, Math.min(1, rgb.b)) * 255);
  return `rgb(${r}, ${g}, ${b})`;
}

function formatTimestamp(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return 'Unavailable';
  return new Date(ms).toLocaleString();
}

export interface SharedSnapshotChromeProps {
  title: string;
  heading?: React.ReactNode;
  subtitle?: string;
  createdAt: string;
  expiresAt: string;
  branding: SnapshotBranding;
  fullBleed?: boolean;
  children: React.ReactNode;
}

export const SharedSnapshotChrome: React.FC<SharedSnapshotChromeProps> = ({
  title,
  heading,
  subtitle,
  createdAt,
  expiresAt,
  branding,
  fullBleed = false,
  children,
}) => {
  const resolved = resolvePdfBranding(
    {
      agencyName: branding.agencyName,
      primaryColorHex: branding.primaryColorHex,
      secondaryColorHex: branding.secondaryColorHex,
      logoUrl: branding.logoUrl,
      whiteLabeling: branding.isWhiteLabeled,
      customDisclaimer: branding.customDisclaimer,
    },
    { enterpriseEligible: branding.isWhiteLabeled }
  );

  const headerBg = resolved.primaryColorHex;
  const headerText = rgbRatioToCss(resolved.headerTextRgb);
  const headerSubtext = rgbRatioToCss(resolved.headerSubtextRgb);
  const accentBorder = resolved.secondaryColorHex;

  return (
    <div className="min-h-screen flex flex-col bg-surface-50 text-surface-900">
      <header
        className="shrink-0 border-b-4 shadow-sm"
        style={{
          backgroundColor: headerBg,
          color: headerText,
          borderBottomColor: accentBorder,
        }}
      >
        <div className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            {branding.logoUrl ? (
              <img
                src={branding.logoUrl}
                alt={`${branding.agencyName} logo`}
                className="h-10 w-auto max-w-[140px] object-contain rounded bg-surface-50/90 p-1 shrink-0"
              />
            ) : (
              <span
                aria-hidden="true"
                className="inline-flex h-10 w-10 items-center justify-center rounded-lg border text-sm font-bold shrink-0"
                style={{
                  borderColor: headerSubtext,
                  color: headerText,
                }}
              >
                {resolved.badgeText}
              </span>
            )}
            <div className="min-w-0">
              <p
                className="text-xs font-semibold uppercase tracking-wider truncate"
                style={{ color: headerSubtext }}
              >
                {branding.agencyName}
              </p>
              {heading ?? (
                <h1 className="text-lg sm:text-xl font-bold tracking-tight truncate">
                  {title}
                </h1>
              )}
              {subtitle && (
                <p className="text-xs truncate" style={{ color: headerSubtext }}>
                  {subtitle}
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span
              className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-medium"
              style={{
                borderColor: headerSubtext,
                color: headerText,
              }}
            >
              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
              Read-only snapshot
            </span>
            <span
              className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1"
              style={{
                borderColor: headerSubtext,
                color: headerSubtext,
              }}
            >
              <Clock className="h-3.5 w-3.5" aria-hidden="true" />
              Expires {formatTimestamp(expiresAt)}
            </span>
          </div>
        </div>
      </header>

      <main
        id="main-content"
        tabIndex={-1}
        className={
          fullBleed
            ? 'flex-1 flex flex-col min-h-0'
            : 'flex-1 max-w-[1600px] w-full mx-auto px-4 sm:px-6 lg:px-8 py-6'
        }
      >
        {children}
      </main>

      <footer className="shrink-0 border-t border-surface-200 bg-surface-100 text-surface-600">
        <div className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <p className="max-w-3xl leading-relaxed">{branding.customDisclaimer}</p>
          <p className="text-surface-500 shrink-0">
            Snapshot captured {formatTimestamp(createdAt)}
          </p>
        </div>
      </footer>
    </div>
  );
};

export interface SharedSnapshotStateViewProps {
  mode: 'loading' | 'expired' | 'invalid' | 'error';
  message?: string;
  onRetry?: () => void;
}

/**
 * Fail-closed state view for loading, expired/revoked (410), invalid (401),
 * and transient network errors. Displays zero tenant branding or data.
 */
export const SharedSnapshotStateView: React.FC<SharedSnapshotStateViewProps> = ({
  mode,
  message,
  onRetry,
}) => {
  if (mode === 'loading') {
    return (
      <main
        id="main-content"
        className="min-h-screen bg-surface-50 text-surface-900 flex flex-col"
      >
        <div role="status" aria-live="polite" className="flex-1 flex flex-col">
          <div className="border-b border-surface-200 bg-surface-100 px-6 py-5">
            <div className="max-w-5xl mx-auto space-y-2">
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-7 w-72" />
            </div>
          </div>
          <div className="max-w-5xl w-full mx-auto p-6 space-y-4">
            <Skeleton className="h-32 w-full rounded-xl" />
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Skeleton className="h-64 w-full rounded-xl" />
              <Skeleton className="h-64 w-full rounded-xl" />
            </div>
          </div>
        </div>
      </main>
    );
  }

  const isExpired = mode === 'expired';
  const isError = mode === 'error';
  const title = isExpired
    ? 'Snapshot link expired or revoked'
    : isError
      ? 'Unable to load shared snapshot'
      : 'Invalid snapshot link';
  const defaultCopy = isExpired
    ? 'This read-only snapshot link is no longer active. Ask the sender to generate a fresh link.'
    : isError
      ? 'We could not reach the snapshot service. Check your connection and try again.'
      : 'This share link is invalid or could not be verified. Check the URL or request a new link from the sender.';

  return (
    <main
      id="main-content"
      className="min-h-screen bg-surface-50 text-surface-900 flex items-center justify-center p-6"
    >
      <section
        aria-label={title}
        className="max-w-md w-full rounded-2xl border border-surface-200 bg-surface-100 p-8 text-center shadow-sm space-y-4"
      >
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-state-warning-bg text-state-warning border border-state-warning-border">
          {isExpired ? (
            <Clock className="h-6 w-6" aria-hidden="true" />
          ) : isError ? (
            <ShieldAlert className="h-6 w-6 text-state-error" aria-hidden="true" />
          ) : (
            <Lock className="h-6 w-6" aria-hidden="true" />
          )}
        </div>
        <div className="space-y-2">
          <h1 className="text-xl font-bold text-surface-900">{title}</h1>
          <p className="text-sm text-surface-600 leading-relaxed">
            {message || defaultCopy}
          </p>
        </div>
        {isError && onRetry && (
          <div className="pt-2">
            <Button type="button" variant="outline" onClick={onRetry} className="min-h-[44px]">
              <RefreshCw className="h-4 w-4 mr-2" aria-hidden="true" />
              Try again
            </Button>
          </div>
        )}
      </section>
    </main>
  );
};
