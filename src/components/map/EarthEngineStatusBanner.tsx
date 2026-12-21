/**
 * ============================================================
 * FILE: src/components/map/EarthEngineStatusBanner.tsx
 * PURPOSE:
 *   Status banner that reports the availability and quota state of Google Earth
 *   Engine layer access. Warns the user when the Earth Engine integration is
 *   unavailable or nearing its request quota.
 *
 * RESPONSIBILITIES:
 *   - Reflect Earth Engine access/quota status
 *   - Render warning/error banner states
 *   - Offer a retry/refresh action when the service is degraded
 *
 * ARCHITECTURE ROLE:
 *   Status indicator bridging the Earth Engine access layer to the map UI.
 *
 * KEY ELEMENTS:
 *   - EarthEngineStatusBanner component
 *   - useEarthEngineAccess hook (status/quota)
 *   - EE_LAYERS_CATALOG awareness
 *
 * DEPENDENCIES:
 *   - React
 *   - lucide-react icons
 *   - useEarthEngineAccess hook
 *
 * DATA FLOW:
 *   Input:
 *     Earth Engine access status and quota.
 *   Output:
 *     Banner UI + retry action.
 *
 * CHANGE NOTES:
 *    - 2026-11-29 (unslop pass 7): dropped the trailing period on the not-enabled
 *     heading; the skeleton's animate-pulse is a legitimate loading affordance and
 *     stays (C4).
 *   - Banner hides when the service is fully healthy.
 *
 * AI AGENT NOTES:
 *   - Do not auto-retry in a loop; wait for explicit user action.
 * ============================================================
 */
import React from 'react';
import { AlertTriangle, Lock } from 'lucide-react';
import { useEarthEngineAccess } from '@/hooks/useEarthEngineAccess';

export const EarthEngineStatusBanner: React.FC<{ className?: string }> = ({ className = '' }) => {
  const { hasAccess, isChecking } = useEarthEngineAccess();

  if (isChecking) {
    return (
      <div className={`p-4 bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-700 rounded-lg animate-pulse flex items-start gap-3 ${className}`}>
        <div className="h-5 w-5 bg-surface-200 dark:bg-surface-700 rounded-full shrink-0" />
        <div className="space-y-2 flex-1">
          <div className="h-4 bg-surface-200 dark:bg-surface-700 rounded w-1/3" />
          <div className="h-3 bg-surface-200 dark:bg-surface-700 rounded w-2/3" />
        </div>
      </div>
    );
  }

  if (!hasAccess) {
    return (
      <div className={`p-4 bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-700 rounded-lg flex items-start gap-3 ${className}`}>
        <Lock className="h-5 w-5 text-surface-400 shrink-0 mt-0.5" />
        <div>
          <h4 className="text-sm font-semibold text-surface-900 dark:text-surface-50 mb-1">Environmental Intelligence not enabled</h4>
          <p className="text-xs text-surface-600 dark:text-surface-300">
            Sign in with an Earth Engine-enabled Google account to activate environmental layers.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className={`p-4 bg-state-warning-bg border border-state-warning-border rounded-lg flex items-start gap-3 ${className}`}>
      <AlertTriangle className="h-5 w-5 text-state-warning shrink-0 mt-0.5" />
      <div>
        <h4 className="text-xs font-bold uppercase tracking-wider text-state-warning mb-1">Dataset Status</h4>
        <p className="text-xs text-state-warning leading-relaxed font-medium">
          Environmental layers are derived from satellite and remote-sensing analysis. 
          These layers are analytical and do not replace official cadastral, zoning, or planning records.
        </p>
      </div>
    </div>
  );
};
