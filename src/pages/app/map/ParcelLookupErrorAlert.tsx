/**
 * ============================================================
 * FILE: src/pages/app/map/ParcelLookupErrorAlert.tsx
 * PURPOSE:
 *   Inline alert card rendered in the MapPage top-center status overlay
 *   when a clicked parcel lookup fails, providing Retry and Dismiss
 *   recovery controls without closing unrelated map state.
 *
 * RESPONSIBILITIES:
 *   - Display an accessible role="alert" card with the failure message
 *   - Expose a Retry button (disabled while a fetch is in flight)
 *   - Expose a Dismiss button to clear the error state
 *   - Use semantic surface-, state-error, and focus-ring tokens only
 *
 * ARCHITECTURE ROLE:
 *   Presentational overlay subcomponent mounted inside MapPage's status
 *   overlay stack alongside the parcel-lookup loading pill.
 *
 * KEY ELEMENTS:
 *   - ParcelLookupError interface ({ message, lng, lat })
 *   - ParcelLookupErrorAlert component
 *
 * DEPENDENCIES:
 *   - react
 *   - lucide-react (AlertTriangle, RefreshCw, X)
 *   - @/components/ui/Button
 *
 * DATA FLOW:
 *   Input: error ({ message, lng, lat }), isRetrying, onRetry, onDismiss
 *   Output: Interactive alert card triggering retry or dismissal callbacks
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Created to surface inline parcel lookup errors and retry
 *     controls on MapPage instead of silently clearing selectedErf.
 * ============================================================
 */
import React from 'react';
import { AlertTriangle, RefreshCw, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';

export interface ParcelLookupError {
  message: string;
  lng: number;
  lat: number;
}

export interface ParcelLookupErrorAlertProps {
  error: ParcelLookupError;
  isRetrying?: boolean;
  onRetry: () => void;
  onDismiss: () => void;
}

export const ParcelLookupErrorAlert: React.FC<ParcelLookupErrorAlertProps> = ({
  error,
  isRetrying = false,
  onRetry,
  onDismiss,
}) => {
  return (
    <div
      role="alert"
      aria-live="polite"
      className="pointer-events-auto bg-surface-50/95 backdrop-blur-md border border-state-error/40 shadow-xl rounded-xl px-4 py-3 text-xs text-surface-900 flex items-start gap-3 max-w-md w-full"
    >
      <AlertTriangle className="h-4 w-4 text-state-error shrink-0 mt-0.5" aria-hidden="true" />
      <div className="flex-1 min-w-0">
        <p className="font-semibold text-state-error leading-snug">Parcel lookup failed</p>
        <p className="text-[11px] text-surface-600 leading-relaxed mt-0.5">{error.message}</p>
      </div>
      <div className="shrink-0 flex items-center gap-1.5">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={isRetrying}
          onClick={onRetry}
          className="h-7 px-2.5 text-xs text-state-error border-state-error-border hover:bg-state-error-bg focus-visible:ring-2 focus-visible:ring-focus-ring gap-1"
        >
          <RefreshCw className={`h-3 w-3 ${isRetrying ? 'animate-spin' : ''}`} aria-hidden="true" />
          Retry
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={onDismiss}
          aria-label="Dismiss parcel lookup error"
          className="h-7 px-2 text-xs text-surface-600 hover:text-surface-900 focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
          <span className="sr-only">Dismiss</span>
        </Button>
      </div>
    </div>
  );
};
