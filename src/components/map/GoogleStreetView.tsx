/**
 * ============================================================
 * FILE: src/components/map/GoogleStreetView.tsx
 * PURPOSE:
 *   Renders a static Google Street View image for a given coordinate using the
 *   platform's street view proxy endpoint, with a graceful fallback when no
 *   panorama is available or coordinates fail EPSG:4326 / Null-Island validation.
 *
 * RESPONSIBILITIES:
 *   - Validate coordinates (EPSG:4326 range and Null-Island rejection)
 *   - Load the static street view image for lat/lng via server proxy
 *   - Show a graceful fallback state on unavailable/error
 *   - Follow Refined Spatial Studio glassmorphic styling and token contracts
 *
 * ARCHITECTURE ROLE:
 *   Lightweight street view preview widget embedded in property UI.
 *
 * KEY ELEMENTS:
 *   - GoogleStreetView component
 *   - /api/streetview/static endpoint
 *   - Graceful fallback placeholder
 *
 * DEPENDENCIES:
 *   - React
 *   - Backend street view proxy endpoint
 *   - lucide-react (Camera)
 *
 * DATA FLOW:
 *   Input:
 *     lat, lng coordinates.
 *   Output:
 *     Rendered street view image or fallback with Spatial Studio badge.
 *
 * CHANGE NOTES:
 *   - 2026-11-07: Refined Spatial Studio refactor: added Null-Island [0,0] and coordinate range guards, eliminated raw text-white/bg-black tokens, upgraded to adaptive glassmorphism badge and border tokens.
 *   - 2026-12-26: Replaced Unsplash onError stock photo swap with local Street View Unavailable state, hid Street View badge on error, and added onAvailabilityChange callback for host overlays.
 *   - Uses the proxy endpoint; no API key in client code.
 *
 * AI AGENT NOTES:
 *   - Add referrerPolicy handling if images are blocked by the provider.
 *   - Strictly reject Null-Island [0,0] coordinates per AGENTS.md → "GIS & Projection Mandates".
 * ============================================================
 */
import React, { useState, useEffect } from 'react';
import { Camera } from 'lucide-react';
import { appendMediaToken, useMapsMediaToken } from '@/utils/mapsMediaAuth';

export interface GoogleStreetViewProps {
  location: { lat: number; lng: number };
  className?: string;
  onAvailabilityChange?: (available: boolean) => void;
}

export const GoogleStreetView: React.FC<GoogleStreetViewProps> = ({
  location,
  className,
  onAvailabilityChange,
}) => {
  const { token: mediaToken, loading: mediaTokenLoading } = useMapsMediaToken('streetview:static');
  const isInvalid =
    !location ||
    !Number.isFinite(location.lat) ||
    !Number.isFinite(location.lng) ||
    Math.abs(location.lat) > 90 ||
    Math.abs(location.lng) > 180 ||
    (Math.abs(location.lat) < 0.0001 && Math.abs(location.lng) < 0.0001);

  const staticUrl = isInvalid
    ? null
    : `/api/streetview/static?lat=${location.lat}&lng=${location.lng}&size=600x400`;

  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const hasError = Boolean(staticUrl && failedUrl === staticUrl);
  const isTokenUnavailable = !mediaTokenLoading && !mediaToken;
  const isUnavailable = isInvalid || hasError || isTokenUnavailable;

  const imageSrc =
    !isUnavailable && staticUrl && mediaToken ? appendMediaToken(staticUrl, mediaToken) : null;

  useEffect(() => {
    onAvailabilityChange?.(Boolean(imageSrc));
  }, [imageSrc, onAvailabilityChange]);

  if (isUnavailable || !staticUrl) {
    return (
      <div
        data-testid="google-street-view-unavailable"
        className={`relative bg-surface-100 dark:bg-surface-800 border border-surface-200/70 dark:border-surface-700/60 rounded-xl flex flex-col items-center justify-center p-6 text-center ${className || ''}`}
      >
        <div className="w-12 h-12 rounded-full bg-surface-200 dark:bg-surface-700 flex items-center justify-center mb-3">
          <Camera className="w-6 h-6 text-surface-500 dark:text-surface-400" aria-hidden="true" />
        </div>
        <h4 className="text-sm font-bold text-surface-900 dark:text-surface-100 mb-1">
          Street View Unavailable
        </h4>
        <p className="text-xs text-surface-500 dark:text-surface-400">
          {isInvalid
            ? 'Invalid coordinates'
            : 'No panoramic data collected for this exact coordinate.'}
        </p>
      </div>
    );
  }

  return (
    <div className={`relative bg-surface-100 dark:bg-surface-800 rounded-xl overflow-hidden border border-surface-200/70 dark:border-surface-700/60 shadow-md ${className || ''}`}>
      {imageSrc ? (
        <>
          <img
            src={imageSrc}
            onError={() => {
              setFailedUrl(staticUrl);
            }}
            alt="Street View / Property Context"
            referrerPolicy="no-referrer"
            className="absolute inset-0 w-full h-full object-cover"
          />
          <div
            data-testid="google-street-view-badge"
            className="absolute bottom-2 right-2 bg-surface-900/85 dark:bg-surface-900/85 backdrop-blur-md text-surface-100 border border-surface-700/60 text-[9px] font-mono tabular-nums font-semibold px-2 py-0.5 rounded-lg shadow-sm"
          >
            Street View
          </div>
        </>
      ) : (
        <div className="absolute inset-0 flex flex-col items-center justify-center p-4 text-center">
          <Camera className="w-5 h-5 text-surface-400 mb-1" aria-hidden="true" />
          <span className="text-[10px] font-bold uppercase tracking-wider text-surface-500">
            Loading Street View
          </span>
        </div>
      )}
    </div>
  );
};
