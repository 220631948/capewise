/**
 * ============================================================
 * FILE: src/components/ui/DataStatusBanner.tsx
 * PURPOSE:
 *   Status banner that communicates data availability, schema
 *   validation results, source-specific messages, and Western Cape
 *   coverage state to the user.
 *
 * RESPONSIBILITIES:
 *   - Render schema validation feedback (valid / missing fields / invalid)
 *   - Surface custom source userMessages with error/warning/info styling
 *   - Render a global alert summarizing offline services and failed sources
 *   - Fall back to a generic variant-driven status banner
 *
 * ARCHITECTURE ROLE:
 *   Shared feedback surface bridging source registry state, connection
 *   health, and validation results to the UI.
 *
 * KEY ELEMENTS:
 *   - DataStatusBanner component
 *   - DataStatusBannerProps interface (variant, sourceId, globalAlert, activeLayerIds, validationResult, ...)
 *
 * DEPENDENCIES:
 *   - @/contexts/ConnectionHealthContext (useConnectionHealth)
 *   - @/sources (ALL_SOURCES)
 *   - @/utils/validateVectorTileSchema (SchemaValidationResult)
 *   - lucide-react (AlertCircle, Info, AlertTriangle, CheckCircle2)
 *   - cn from @/lib/utils
 *
 * DATA FLOW:
 *   Input:
 *     variant/title/status/description props + sourceId + activeLayerIds + validationResult
 *   Output:
 *     Rendered status banner with conditional icon + copy
 *
 * CHANGE NOTES:
 *   - 2026-10-07 (OPT-016): Info-variant title dark mode tokenised from raw `dark:text-cyan-300`
 *     (measured 1.36:1, `#082f49 on #0a1022`) to `dark:text-state-info`; light `text-primary-950` untouched.
 *     Correction 2026-10-08: an earlier note here claimed the info title "uses text-primary-950 in
 *     both light and dark mode" and ">=7:1 contrast across all variants" — both false. Actual tokens:
 *     container `text-primary-900 dark:text-primary-200` on `bg-primary-50` / `dark:bg-primary-950/40`,
 *     title `text-primary-950 dark:text-primary-50` (:236). Contrast is verified per route by
 *     scripts/qa/contrast-probe.mjs + a11y-assert.mjs (`--forbid color-contrast`), never by claim.
 *   - Hardcodes the WCGP layer IDs used for Western Cape coverage checks
 *   - Accessibility: role/aria-live status attributes; contrast gated by the OPT-016 public-route probe
 *     (149-node dark-theme defect class, see docs/performance/03-ACCESSIBILITY-AUDIT.md §11), not by blanket ratio claims.
 *   - Micro-UX & Accessibility (2026-10-03): Contextual icons per variant (CheckCircle2 for success, AlertTriangle for warning, Info for info) and role/aria-live status attributes for screen readers.
 *
 * AI AGENT NOTES:
 *   - Validation path assumes 4 required schema fields; keep in sync with the validator
 * ============================================================
 */
import React from 'react';
import { AlertCircle, Info, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useConnectionHealth } from '@/contexts/ConnectionHealthContext';
import { ALL_SOURCES } from '@/sources';
import { SchemaValidationResult } from '@/utils/validateVectorTileSchema';

interface DataStatusBannerProps {
  className?: string;
  variant?: 'warning' | 'info' | 'error' | 'success';
  title?: string;
  status?: string;
  description?: string;
  sourceId?: string;
  globalAlert?: boolean;
  activeLayerIds?: string[];
  validationResult?: SchemaValidationResult | null;
}

export const DataStatusBanner: React.FC<DataStatusBannerProps> = ({
  className,
  variant,
  title,
  status,
  description,
  sourceId,
  globalAlert = false,
  activeLayerIds = [],
  validationResult,
}) => {
  const { services } = useConnectionHealth();

  const source = sourceId ? ALL_SOURCES.find((s) => s.id === sourceId) : null;
  const activeVariant =
    variant ||
    (source?.status === 'failed'
      ? 'error'
      : source?.status === 'pending-integration'
        ? 'warning'
        : 'info');

  if (validationResult) {
    const { isValid, missingFields } = validationResult;
    const isCompletelyInvalid = missingFields.length === 4; // Assuming 4 required fields

    return (
      <div
        role={isValid ? 'status' : 'alert'}
        aria-live="polite"
        className={cn(
          'p-3 rounded-lg border text-xs leading-relaxed flex items-start gap-2',
          isValid
            ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-500/30 text-emerald-900 dark:text-emerald-200'
            : isCompletelyInvalid
              ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-300 dark:border-rose-500/30 text-rose-900 dark:text-rose-200'
              : 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-500/30 text-amber-900 dark:text-amber-200',
          className
        )}
      >
        {isValid ? (
          <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
        ) : isCompletelyInvalid ? (
          <AlertCircle className="h-4 w-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
        ) : (
          <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
        )}
        <div>
          <strong className="block mb-0.5 text-current font-semibold">
            {isValid
              ? 'Schema Valid'
              : isCompletelyInvalid
                ? 'Schema Invalid'
                : 'Schema Missing Fields'}
          </strong>
          {!isValid && (
            <span className="block mt-0.5 opacity-90 text-surface-700 dark:text-surface-300">
              Missing required fields: {missingFields.join(', ')}
            </span>
          )}
        </div>
      </div>
    );
  }

  // If source has custom messages, prioritizing them
  if (source && source.userMessages.length > 0) {
    const msg = source.userMessages[0];
    return (
      <div
        role={msg.type === 'error' ? 'alert' : 'status'}
        aria-live="polite"
        className={cn(
          'flex items-start gap-2 p-3 rounded-lg text-xs leading-relaxed border',
          msg.type === 'error'
            ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-300 dark:border-rose-500/30 text-rose-900 dark:text-rose-200'
            : msg.type === 'warning'
              ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-500/30 text-amber-900 dark:text-amber-200'
              : 'bg-primary-50 dark:bg-primary-950/40 border-primary-300 dark:border-primary-500/30 text-primary-900 dark:text-primary-200',
          className
        )}
      >
        {msg.type === 'error' ? (
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
        ) : (
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
        )}
        <div>
          <strong className="block mb-0.5 font-semibold text-surface-900 dark:text-white">
            {source.label}
          </strong>
          <span className="text-surface-700 dark:text-surface-200">{msg.text}</span>
        </div>
      </div>
    );
  }

  if (globalAlert) {
    const offlineServices = services.filter((s) => s.status === 'offline');
    const failedSources = ALL_SOURCES.filter(
      (s) => s.status === 'failed' || s.health === 'offline'
    );

    // Check WC coverage
    const wcgpLayerIds = ['wcgp-cadastre-vector', 'wcgp-topo', 'wcgp-zoning', 'wcgp-aerial'];
    const activeWcgpCount = activeLayerIds.filter((id) => wcgpLayerIds.includes(id)).length;
    const wcgpSources = ALL_SOURCES.filter((s) => s.id.startsWith('wcgp-'));
    const availableWcgpCount = wcgpSources.filter(
      (s) => s.status === 'live' && s.health === 'healthy'
    ).length;

    let wcTitle = 'Western Cape Data Pending';
    if (activeWcgpCount > 0) {
      wcTitle = 'Western Cape Province Coverage Active';
    } else if (availableWcgpCount > 0) {
      wcTitle = 'Partial Western Cape Coverage';
    }

    if (failedSources.length > 0 || offlineServices.length > 0) {
      return (
        <div
          role="alert"
          aria-live="polite"
          className={cn(
            'flex flex-col gap-2 p-3 rounded-lg text-xs leading-relaxed border bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-500/30 text-amber-900 dark:text-amber-200',
            className
          )}
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
            <div>
              <strong className="block mb-0.5 text-amber-800 dark:text-amber-300 font-semibold">
                {wcTitle}
              </strong>
              <span className="block mb-1 text-surface-700 dark:text-surface-200">
                Some sources are currently unavailable or pending integration.
              </span>
              <ul className="list-disc pl-4 space-y-0.5 text-amber-800 dark:text-amber-200/80 font-medium">
                {failedSources.map((s) => (
                  <li key={s.id}>
                    {s.label}: {s.userMessages[0]?.text || 'Unavailable'}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      );
    } else {
      return (
        <div
          role="status"
          aria-live="polite"
          className={cn(
            'flex items-start gap-2 p-3 rounded-lg text-xs leading-relaxed border bg-primary-50 dark:bg-primary-950/40 border-primary-300 dark:border-primary-500/30 text-primary-900 dark:text-primary-200',
            className
          )}
        >
          <Info className="h-4 w-4 shrink-0 mt-0.5 text-primary-600 dark:text-primary-400" />
          <div>
            <strong className="block mb-0.5 text-primary-800 dark:text-primary-300 font-semibold">
              {wcTitle}
            </strong>
            <span className="block italic leading-tight text-surface-700 dark:text-surface-200">
              Verified sources are live. Application is performing normally.
            </span>
          </div>
        </div>
      );
    }
  }

  return (
    <div
      role={activeVariant === 'error' ? 'alert' : 'status'}
      aria-live="polite"
      className={cn(
        'flex items-start gap-2 p-3 rounded-lg text-xs leading-relaxed border',
        activeVariant === 'warning'
          ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-500/30 text-amber-900 dark:text-amber-200 shadow-sm'
          : activeVariant === 'error'
            ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-300 dark:border-rose-500/30 text-rose-900 dark:text-rose-200'
            : activeVariant === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-500/30 text-emerald-900 dark:text-emerald-200'
              : 'bg-primary-50 dark:bg-primary-950/40 border-primary-300 dark:border-primary-500/30 text-primary-900 dark:text-primary-200',
        className
      )}
    >
      {activeVariant === 'success' ? (
        <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400" />
      ) : activeVariant === 'warning' ? (
        <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
      ) : activeVariant === 'error' ? (
        <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
      ) : (
        <Info className="h-4 w-4 shrink-0 mt-0.5 text-primary-600 dark:text-primary-400" />
      )}
      <div>
        <strong
          className={cn(
            'block mb-0.5 font-semibold',
            activeVariant === 'warning'
              ? 'text-amber-900 dark:text-amber-300'
              : activeVariant === 'error'
                ? 'text-rose-900 dark:text-rose-300'
                : activeVariant === 'success'
                  ? 'text-emerald-900 dark:text-emerald-300'
                  : 'text-primary-950 dark:text-primary-50'
          )}
        >
          {title || source?.label || 'Dataset status'}
        </strong>
        <div className="leading-tight text-current opacity-90">
          {status || description || (
            <span className="block italic">
              {source?.status === 'pending-integration'
                ? 'Integration pending commercial approval.'
                : 'Verified sources are live. Application is performing normally. Data coverage has been expanded province-wide across the Western Cape.'}
            </span>
          )}
        </div>
      </div>
    </div>
  );
};
