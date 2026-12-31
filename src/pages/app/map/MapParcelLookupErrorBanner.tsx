/**
 * ============================================================
 * FILE: src/pages/app/map/MapParcelLookupErrorBanner.tsx
 * PURPOSE:
 *   Inline, dismissible error banner and guarded lookup helper for
 *   failed live parcel lookups on MapPage. Preserves the currently
 *   selected parcel and drawer state while giving users an accessible
 *   >=44px Retry control for the failed coordinates.
 *
 * RESPONSIBILITIES:
 *   - Execute live parcel lookups while guarding against overlapping
 *     requests and state updates after unmount
 *   - Clear stale lookup errors on new map clicks or successful retries
 *   - Preserve selectedErf and detail drawer state when lookup throws
 *   - Render a dismissible role="alert" banner with a >=44px Retry button
 *
 * ARCHITECTURE ROLE:
 *   Co-located helper and UI banner consumed by src/pages/app/MapPage.tsx.
 *
 * KEY ELEMENTS:
 *   - ParcelLookupErrorState interface
 *   - executeMapParcelLookup async coordinator
 *   - MapParcelLookupErrorBanner component
 *
 * DEPENDENCIES:
 *   - react, lucide-react (AlertTriangle, RefreshCw, X)
 *   - @/components/ui/Button, @/components/ui/IconButton
 *   - @/types/domain (ParcelRecord)
 *
 * DATA FLOW:
 *   Input:  Map click / retry coordinates, lookup function, state setters
 *   Output: Updated selectedErf/drawerOpen on success or inline alert on error
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Added optional fallbackParcel parameter to
 *     executeMapParcelLookup so Google Places / partial address lookups show
 *     an honest partial-metadata state when live lookup returns no parcel.
 *   - 2026-12-24: Created to preserve map selection on failed parcel lookups
 *     and provide inline >=44px Retry recovery.
 * ============================================================
 */

import React from 'react';
import { AlertTriangle, RefreshCw, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { IconButton } from '@/components/ui/IconButton';
import type { ParcelRecord } from '@/types/domain';

export interface ParcelLookupErrorState {
  lng: number;
  lat: number;
  message: string;
}

export interface ExecuteMapParcelLookupParams {
  lng: number;
  lat: number;
  fetchParcel: (lng: number, lat: number, fallback: null) => Promise<ParcelRecord | null>;
  isFetchingRef: { current: boolean };
  isMountedRef: { current: boolean };
  setIsFetchingFeature: (fetching: boolean) => void;
  setParcelLookupError: (error: ParcelLookupErrorState | null) => void;
  setSelectedErf: (erf: ParcelRecord | null) => void;
  setDrawerOpen: (open: boolean) => void;
  fallbackParcel?: ParcelRecord | null;
  onSuccess?: () => void;
}

const DEFAULT_LOOKUP_ERROR_MESSAGE =
  'Unable to load parcel details for this location. Please retry.';

/**
 * Executes a guarded live parcel lookup for map clicks and inline retries.
 * Preserves existing selectedErf and drawer state if the lookup fails.
 */
export async function executeMapParcelLookup({
  lng,
  lat,
  fetchParcel,
  isFetchingRef,
  isMountedRef,
  setIsFetchingFeature,
  setParcelLookupError,
  setSelectedErf,
  setDrawerOpen,
  fallbackParcel,
  onSuccess,
}: ExecuteMapParcelLookupParams): Promise<boolean> {
  if (isFetchingRef.current) {
    return false;
  }

  isFetchingRef.current = true;
  setParcelLookupError(null);
  setIsFetchingFeature(true);

  try {
    const liveFeature = await fetchParcel(lng, lat, null);
    if (!isMountedRef.current) return false;

    if (liveFeature) {
      setSelectedErf(liveFeature);
      setDrawerOpen(true);
      onSuccess?.();
    } else if (fallbackParcel) {
      setSelectedErf({
        ...fallbackParcel,
        status: fallbackParcel.status || 'partial',
      });
      setDrawerOpen(true);
      onSuccess?.();
    }
    return true;
  } catch (err) {
    console.error('Error handling map click:', err);
    if (!isMountedRef.current) return false;

    const message =
      err instanceof Error && err.message.trim().length > 0
        ? err.message.trim()
        : DEFAULT_LOOKUP_ERROR_MESSAGE;

    setParcelLookupError({ lng, lat, message });
    return false;
  } finally {
    isFetchingRef.current = false;
    if (isMountedRef.current) {
      setIsFetchingFeature(false);
    }
  }
}

export interface MapParcelLookupErrorBannerProps {
  error: ParcelLookupErrorState | null;
  isRetrying?: boolean;
  onRetry: () => void;
  onDismiss: () => void;
}

export const MapParcelLookupErrorBanner: React.FC<MapParcelLookupErrorBannerProps> = ({
  error,
  isRetrying = false,
  onRetry,
  onDismiss,
}) => {
  if (!error) return null;

  return (
    <div
      role="alert"
      aria-live="assertive"
      className="bg-surface-50/95 dark:bg-surface-100/95 backdrop-blur-md border border-state-error/40 shadow-lg rounded-xl px-3.5 py-2.5 text-xs text-state-error pointer-events-auto flex items-center gap-3 max-w-md"
    >
      <AlertTriangle className="h-4 w-4 text-state-error shrink-0" aria-hidden="true" />
      <div className="flex-1 min-w-0">
        <span className="font-semibold text-state-error block">Parcel lookup failed</span>
        <p className="text-surface-700 leading-snug break-words">{error.message}</p>
      </div>
      <div className="shrink-0 flex items-center gap-1">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={isRetrying}
          onClick={onRetry}
          className="min-h-[44px] min-w-[44px] gap-1.5 text-xs text-state-error border-state-error/40 hover:bg-state-error/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${isRetrying ? 'animate-spin' : ''}`} aria-hidden="true" />
          Retry
        </Button>
        <IconButton
          type="button"
          size="sm"
          variant="ghost"
          icon={X}
          label="Dismiss parcel lookup error"
          onClick={onDismiss}
          className="min-h-[44px] min-w-[44px] text-surface-500 hover:text-surface-700"
        />
      </div>
    </div>
  );
};
