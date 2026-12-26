/**
 * ============================================================
 * FILE: src/components/map/GoogleStreetView.tsx
 * PURPOSE:
 *   Renders a static Google Street View image for a given coordinate after
 *   probing /api/property/streetview-availability, falling back to a
 *   coordinate-matched cadastral static thumbnail (/api/map/static-thumbnail)
 *   labeled "Cadastral Aerial Context" and then a local "Imagery Unavailable"
 *   state when neither source is available or coordinates fail EPSG:4326 /
 *   Null-Island validation.
 *
 * RESPONSIBILITIES:
 *   - Validate coordinates (EPSG:4326 range and Null-Island rejection) before network calls
 *   - Probe /api/property/streetview-availability with abort + bounded timeout
 *   - Load /api/streetview/static only when available; show Street View badge & notify
 *     parent attribution callback ONLY after a genuine Street View image loads
 *   - Fall back to /api/map/static-thumbnail labeled "Cadastral Aerial Context"
 *   - Fall back to a local "Imagery Unavailable" state if the thumbnail also fails
 *   - Follow Refined Spatial Studio glassmorphic styling and token contracts
 *
 * ARCHITECTURE ROLE:
 *   Lightweight parcel imagery preview widget embedded in property UI (e.g. ParcelDetailPage).
 *
 * KEY ELEMENTS:
 *   - GoogleStreetView component
 *   - probeStreetViewAvailability, buildCadastralThumbnailUrl
 *   - onStreetViewLoadedChange callback for parent attribution coordination
 *
 * DEPENDENCIES:
 *   - React
 *   - ./parcelImageryAndValuation
 *   - @/utils/mapsMediaAuth (useMapsMediaToken, appendMediaToken)
 *   - lucide-react (Camera, Loader2, Map as MapIcon)
 *
 * DATA FLOW:
 *   Input:
 *     location { lat, lng }, optional label, className, onStreetViewLoadedChange, fetchFn, timeoutMs.
 *   Output:
 *     Rendered Street View image, Cadastral Aerial Context thumbnail, or Imagery Unavailable card.
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Removed Unsplash stock photo onError swap; added /api/property/streetview-availability
 *     probe, coordinate-matched /api/map/static-thumbnail fallback ("Cadastral Aerial Context"),
 *     local "Imagery Unavailable" state, and onStreetViewLoadedChange attribution coordination.
 *   - 2026-11-07: Refined Spatial Studio refactor: added Null-Island [0,0] and coordinate range guards, eliminated raw text-white/bg-black tokens, upgraded to adaptive glassmorphism badge and border tokens.
 *   - Uses the proxy endpoint; no API key in client code.
 *
 * AI AGENT NOTES:
 *   - Never substitute stock photography when Street View fails.
 *   - Strictly reject Null-Island [0,0] coordinates before issuing any request.
 * ============================================================
 */
import React, { useEffect, useState } from 'react';
import { Camera, Loader2, Map as MapIcon } from 'lucide-react';
import { appendMediaToken, useMapsMediaToken } from '@/utils/mapsMediaAuth';
import {
  buildCadastralThumbnailUrl,
  DEFAULT_POPUP_LOOKUP_TIMEOUT_MS,
  hasValidParcelCoordinates,
  probeStreetViewAvailability,
} from './parcelImageryAndValuation';

export type GoogleStreetViewImageryMode = 'checking' | 'streetview' | 'cadastral' | 'unavailable';

export interface GoogleStreetViewProps {
  location: { lat: number; lng: number };
  className?: string;
  label?: string;
  onStreetViewLoadedChange?: (loaded: boolean) => void;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}

export const GoogleStreetView: React.FC<GoogleStreetViewProps> = ({
  location,
  className,
  label,
  onStreetViewLoadedChange,
  fetchFn,
  timeoutMs = DEFAULT_POPUP_LOOKUP_TIMEOUT_MS,
}) => {
  const { token: mediaToken, loading: mediaTokenLoading } = useMapsMediaToken('streetview:static');
  const lat = location?.lat;
  const lng = location?.lng;
  const coordsValid = hasValidParcelCoordinates(lng, lat);
  const cadastralThumbUrl = coordsValid
    ? buildCadastralThumbnailUrl(lng, lat, { width: 600, height: 400, label })
    : null;

  const [mode, setMode] = useState<GoogleStreetViewImageryMode>(
    coordsValid ? 'checking' : 'unavailable',
  );
  const [streetViewLoaded, setStreetViewLoaded] = useState(false);

  const onStreetViewLoadedChangeRef = React.useRef(onStreetViewLoadedChange);
  onStreetViewLoadedChangeRef.current = onStreetViewLoadedChange;

  const streetViewStaticUrl =
    coordsValid && mode === 'streetview' && mediaToken
      ? appendMediaToken(`/api/streetview/static?lat=${lat}&lng=${lng}&size=600x400`, mediaToken)
      : null;

  useEffect(() => {
    setStreetViewLoaded(false);
    onStreetViewLoadedChangeRef.current?.(false);

    if (!coordsValid) {
      setMode('unavailable');
      return;
    }

    const controller = new AbortController();
    setMode('checking');

    void probeStreetViewAvailability(lng, lat, {
      signal: controller.signal,
      timeoutMs,
      fetchFn,
    }).then((result) => {
      if (controller.signal.aborted || result.status === 'aborted') return;
      if (result.status === 'available') {
        setMode('streetview');
      } else if (cadastralThumbUrl) {
        setMode('cadastral');
      } else {
        setMode('unavailable');
      }
    });

    return () => {
      controller.abort();
      onStreetViewLoadedChangeRef.current?.(false);
    };
  }, [coordsValid, lng, lat, cadastralThumbUrl, timeoutMs, fetchFn]);

  useEffect(() => {
    if (mode === 'streetview' && !mediaTokenLoading && !mediaToken) {
      setStreetViewLoaded(false);
      onStreetViewLoadedChangeRef.current?.(false);
      setMode(cadastralThumbUrl ? 'cadastral' : 'unavailable');
    }
  }, [mode, mediaTokenLoading, mediaToken, cadastralThumbUrl]);

  if (!coordsValid || mode === 'unavailable') {
    return (
      <div
        data-testid="imagery-unavailable"
        className={`relative bg-surface-100 dark:bg-surface-800 border border-surface-200/70 dark:border-surface-700/60 rounded-xl flex flex-col items-center justify-center p-4 text-center ${className || ''}`}
      >
        <Camera className="w-5 h-5 text-surface-400 mb-1" aria-hidden="true" />
        <span className="text-[10px] font-bold uppercase tracking-wider text-surface-600 dark:text-surface-300">
          Imagery Unavailable
        </span>
        <span className="text-[10px] text-surface-500 mt-0.5">
          {coordsValid ? 'No Street View or cadastral thumbnail available' : 'Invalid coordinates'}
        </span>
      </div>
    );
  }

  if (mode === 'checking') {
    return (
      <div
        data-testid="imagery-checking"
        className={`relative bg-surface-100 dark:bg-surface-800 border border-surface-200/70 dark:border-surface-700/60 rounded-xl flex flex-col items-center justify-center p-4 text-center ${className || ''}`}
      >
        <Loader2 className="w-5 h-5 text-primary-500 animate-spin mb-1" aria-hidden="true" />
        <span className="text-[10px] font-bold uppercase tracking-wider text-surface-500">
          Checking Imagery...
        </span>
      </div>
    );
  }

  if (mode === 'cadastral' && cadastralThumbUrl) {
    return (
      <div
        data-testid="imagery-cadastral"
        className={`relative bg-surface-100 dark:bg-surface-800 rounded-xl overflow-hidden border border-surface-200/70 dark:border-surface-700/60 shadow-md ${className || ''}`}
      >
        <img
          src={cadastralThumbUrl}
          alt={label ? `Cadastral Aerial Context — ${label}` : 'Cadastral Aerial Context'}
          onError={() => {
            setStreetViewLoaded(false);
            onStreetViewLoadedChangeRef.current?.(false);
            setMode('unavailable');
          }}
          className="absolute inset-0 w-full h-full object-cover"
        />
        <div className="absolute bottom-2 right-2 bg-surface-900/85 backdrop-blur-md text-surface-100 border border-surface-700/60 text-[10px] font-mono tabular-nums font-semibold px-2 py-0.5 rounded-lg shadow-sm flex items-center gap-1">
          <MapIcon className="w-3 h-3 text-primary-400" aria-hidden="true" />
          Cadastral Aerial Context
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid="imagery-streetview"
      className={`relative bg-surface-100 dark:bg-surface-800 rounded-xl overflow-hidden border border-surface-200/70 dark:border-surface-700/60 shadow-md ${className || ''}`}
    >
      {streetViewStaticUrl ? (
        <img
          src={streetViewStaticUrl}
          onLoad={() => {
            setStreetViewLoaded(true);
            onStreetViewLoadedChangeRef.current?.(true);
          }}
          onError={() => {
            setStreetViewLoaded(false);
            onStreetViewLoadedChangeRef.current?.(false);
            setMode(cadastralThumbUrl ? 'cadastral' : 'unavailable');
          }}
          alt={label ? `Street View — ${label}` : 'Street View'}
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover"
        />
      ) : (
        <div className="absolute inset-0 flex flex-col items-center justify-center p-4 text-center">
          <Loader2 className="w-5 h-5 text-primary-500 animate-spin mb-1" aria-hidden="true" />
          <span className="text-[10px] font-bold uppercase tracking-wider text-surface-500">
            Loading Street View...
          </span>
        </div>
      )}
      {streetViewLoaded && (
        <div className="absolute bottom-2 right-2 bg-surface-900/85 backdrop-blur-md text-surface-100 border border-surface-700/60 text-[10px] font-mono tabular-nums font-semibold px-2 py-0.5 rounded-lg shadow-sm">
          Street View
        </div>
      )}
    </div>
  );
};
