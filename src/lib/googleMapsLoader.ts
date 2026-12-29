/**
 * ============================================================
 * FILE: src/lib/googleMapsLoader.ts
 * PURPOSE:
 *   On-demand browser loader for the Google Maps JavaScript API
 *   (including Places and Photorealistic 3D Tiles `maps3d` libraries).
 *   Loaded lazily only when a Google-paired map, Street View, Places,
 *   or Traffic surface is active.
 *
 * RESPONSIBILITIES:
 *   - Resolve client-side VITE_GOOGLE_MAPS_PLATFORM_KEY safely across Vite & Node/JSDOM
 *   - Inject a single Google Maps JS <script> tag into document.head on demand
 *   - Cache the in-flight/resolved loader promise as a singleton
 *   - Degrade cleanly when no browser DOM or API key is configured
 *
 * ARCHITECTURE ROLE:
 *   Shared client loader consumed by src/components/map/GoogleMapsCanvas.tsx.
 *
 * KEY ELEMENTS:
 *   - getGoogleMapsBrowserKey()
 *   - loadGoogleMapsJsApi()
 *   - GoogleMapsLoadResult
 *
 * DEPENDENCIES:
 *   - Browser DOM (window, document)
 *
 * DATA FLOW:
 *   Input: Optional explicit API key override
 *   Output: Promise resolving to `{ status: 'ready', google }` or `{ status: 'unavailable', reason }`
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for lazy Google Maps JS API and Photorealistic 3D Tiles loading.
 * ============================================================
 */

export type GoogleMapsLoadResult =
  | { status: 'ready'; google: any }
  | { status: 'unavailable'; reason: 'missing_key' | 'no_dom' | 'load_error'; message: string };

let loaderPromise: Promise<GoogleMapsLoadResult> | null = null;

export function getGoogleMapsBrowserKey(explicitKey?: string): string {
  if (typeof explicitKey === 'string' && explicitKey.trim().length > 0) {
    return explicitKey.trim();
  }
  const metaEnv = (import.meta as unknown as { env?: Record<string, string | undefined> })?.env;
  const candidate = metaEnv?.VITE_GOOGLE_MAPS_PLATFORM_KEY ?? '';
  if (!candidate || candidate.includes('YOUR_') || candidate.trim() === '') {
    return '';
  }
  return candidate.trim();
}

export function loadGoogleMapsJsApi(explicitKey?: string): Promise<GoogleMapsLoadResult> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve({
      status: 'unavailable',
      reason: 'no_dom',
      message: 'Google Maps JS API requires a browser DOM environment.',
    });
  }

  const win = window as unknown as { google?: { maps?: unknown } };
  if (win.google?.maps) {
    return Promise.resolve({ status: 'ready', google: win.google });
  }

  const apiKey = getGoogleMapsBrowserKey(explicitKey);
  if (!apiKey) {
    return Promise.resolve({
      status: 'unavailable',
      reason: 'missing_key',
      message: 'Google Maps browser key is not configured for this environment.',
    });
  }

  if (loaderPromise) {
    return loaderPromise;
  }

  loaderPromise = new Promise<GoogleMapsLoadResult>((resolve) => {
    const existingScript = document.querySelector<HTMLScriptElement>(
      'script[data-capewise-google-maps-js="true"]',
    );

    const handleLoaded = () => {
      const loadedWin = window as unknown as { google?: { maps?: unknown } };
      if (loadedWin.google?.maps) {
        resolve({ status: 'ready', google: loadedWin.google });
      } else {
        loaderPromise = null;
        resolve({
          status: 'unavailable',
          reason: 'load_error',
          message: 'Google Maps JS API script loaded without initializing google.maps.',
        });
      }
    };

    const handleError = () => {
      loaderPromise = null;
      resolve({
        status: 'unavailable',
        reason: 'load_error',
        message: 'Failed to load Google Maps JavaScript API.',
      });
    };

    if (existingScript) {
      existingScript.addEventListener('load', handleLoaded, { once: true });
      existingScript.addEventListener('error', handleError, { once: true });
      return;
    }

    const script = document.createElement('script');
    script.src =
      `https://maps.googleapis.com/maps/api/js` +
      `?key=${encodeURIComponent(apiKey)}&v=weekly&libraries=places,maps3d`;
    script.async = true;
    script.defer = true;
    script.dataset.capewiseGoogleMapsJs = 'true';
    script.addEventListener('load', handleLoaded, { once: true });
    script.addEventListener('error', handleError, { once: true });
    document.head.appendChild(script);
  });

  return loaderPromise;
}

export function resetGoogleMapsLoaderForTesting(): void {
  loaderPromise = null;
}
