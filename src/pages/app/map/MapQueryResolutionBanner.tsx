/**
 * ============================================================
 * FILE: src/pages/app/map/MapQueryResolutionBanner.tsx
 * PURPOSE:
 *   Lightweight, dismissible floating card rendered inside the /app/map
 *   viewport when a `?q=` query returns multiple candidate parcels/suburbs,
 *   zero matches, or a temporary cadastre lookup outage (HTTP 503).
 *
 * RESPONSIBILITIES:
 *   - Present selectable street-address and suburb candidates while keeping
 *     all Cape Town parcels visible on the map
 *   - Surface clear, non-blocking notices for unavailable (503) or empty lookups
 *   - Maintain >=44px interactive touch targets and semantic design tokens
 *
 * ARCHITECTURE ROLE:
 *   Co-located overlay component consumed by src/pages/app/MapPage.tsx.
 *
 * KEY ELEMENTS:
 *   - MapQueryResolutionBanner (exported React component)
 *   - MapQueryResolutionBannerProps
 *
 * DEPENDENCIES:
 *   - react
 *   - lucide-react (AlertCircle, Building2, MapPin, Search, X)
 *   - ./mapSearchQueryResolver (MapSearchAddressCandidate, MapSearchQueryResolution, MapSearchSuburbCandidate)
 *
 * DATA FLOW:
 *   Input:  MapSearchQueryResolution state and selection/dismiss callbacks
 *   Output: Parcel `?erf=` selection, suburb route navigation, or banner dismissal
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created for `?q=` multi-match selection and 503/not-found notices.
 * ============================================================
 */

import React from 'react';
import { AlertCircle, Building2, MapPin, Search, X } from 'lucide-react';
import type {
  MapSearchAddressCandidate,
  MapSearchQueryResolution,
  MapSearchSuburbCandidate,
} from './mapSearchQueryResolver';

export interface MapQueryResolutionBannerProps {
  resolution: MapSearchQueryResolution | null;
  onSelectAddress: (candidate: MapSearchAddressCandidate) => void;
  onSelectSuburb: (candidate: MapSearchSuburbCandidate) => void;
  onDismiss: () => void;
}

export const MapQueryResolutionBanner: React.FC<MapQueryResolutionBannerProps> = ({
  resolution,
  onSelectAddress,
  onSelectSuburb,
  onDismiss,
}) => {
  if (
    !resolution ||
    resolution.status === 'empty' ||
    resolution.status === 'single_parcel' ||
    resolution.status === 'suburb_match'
  ) {
    return null;
  }

  if (resolution.status === 'unavailable' || resolution.status === 'not_found') {
    const isUnavailable = resolution.status === 'unavailable';
    return (
      <div
        role="status"
        aria-live="polite"
        data-testid="map-query-resolution-notice"
        className="pointer-events-auto flex w-full max-w-md items-start gap-3 rounded-xl border border-border-default bg-elevated/95 px-3.5 py-2.5 text-xs text-fg-primary shadow-xl backdrop-blur-md"
      >
        {isUnavailable ? (
          <AlertCircle
            className="mt-0.5 h-4 w-4 shrink-0 text-state-warning"
            aria-hidden="true"
          />
        ) : (
          <Search
            className="mt-0.5 h-4 w-4 shrink-0 text-primary-500"
            aria-hidden="true"
          />
        )}
        <div className="min-w-0 flex-1">
          <p className="font-semibold text-fg-primary">
            {isUnavailable
              ? 'Address lookup temporarily unavailable'
              : 'No matching parcel found'}
          </p>
          <p className="mt-0.5 leading-snug text-fg-secondary">
            {resolution.message}
          </p>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss search notice"
          className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg text-fg-secondary transition-colors hover:bg-muted hover:text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    );
  }

  return (
    <div
      role="region"
      aria-label={`Matching Cape Town locations for ${resolution.query}`}
      data-testid="map-query-resolution-candidates"
      className="pointer-events-auto w-full max-w-md overflow-hidden rounded-xl border border-border-default bg-elevated/95 text-fg-primary shadow-2xl backdrop-blur-md"
    >
      <div className="flex items-center justify-between gap-2 border-b border-border-default px-3.5 py-2">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-fg-primary">
            Select a parcel for &ldquo;{resolution.query}&rdquo;
          </p>
          <p className="text-[11px] text-fg-secondary">
            All Cape Town parcels remain visible on the map.
          </p>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss search matches"
          className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg text-fg-secondary transition-colors hover:bg-muted hover:text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <ul
        role="listbox"
        aria-label="Matching Cape Town parcels and suburbs"
        className="max-h-64 divide-y divide-border-default/60 overflow-y-auto py-1"
      >
        {resolution.addresses.map((item) => (
          <li
            key={item.sg26Code || `${item.erfNumber}-${item.address}`}
            role="option"
            aria-selected={false}
          >
            <button
              type="button"
              onClick={() => onSelectAddress(item)}
              className="flex min-h-[44px] w-full items-center justify-between gap-3 px-3.5 py-2 text-left text-xs transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus-ring"
            >
              <span className="flex min-w-0 items-center gap-2">
                <MapPin
                  className="h-3.5 w-3.5 shrink-0 text-primary-500"
                  aria-hidden="true"
                />
                <span className="truncate font-medium text-fg-primary">
                  {item.address || `Erf ${item.erfNumber}`}
                </span>
              </span>
              <span className="shrink-0 text-[11px] text-fg-secondary">
                {item.suburb
                  ? `Erf ${item.erfNumber}, ${item.suburb}`
                  : `Erf ${item.erfNumber}`}
              </span>
            </button>
          </li>
        ))}

        {resolution.suburbs.map((item) => (
          <li key={`suburb-${item.suburb}`} role="option" aria-selected={false}>
            <button
              type="button"
              onClick={() => onSelectSuburb(item)}
              className="flex min-h-[44px] w-full items-center justify-between gap-3 px-3.5 py-2 text-left text-xs transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus-ring"
            >
              <span className="flex min-w-0 items-center gap-2">
                <Building2
                  className="h-3.5 w-3.5 shrink-0 text-primary-500"
                  aria-hidden="true"
                />
                <span className="truncate font-medium text-fg-primary">
                  {item.suburb}
                </span>
              </span>
              <span className="shrink-0 text-[11px] text-fg-secondary">
                Suburb profile
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
};

export default MapQueryResolutionBanner;
