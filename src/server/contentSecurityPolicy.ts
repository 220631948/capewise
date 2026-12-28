/**
 * ============================================================
 * FILE: src/server/contentSecurityPolicy.ts
 * PURPOSE:
 *   Own the browser-enforced Content-Security-Policy used by the Express host.
 *   Keeps the production contract strict while allowing Vite's development-only
 *   inline bootstrap and injected CSS through a per-process nonce.
 *
 * RESPONSIBILITIES:
 *   - Preserve the production CSP byte-for-byte for Firebase Hosting parity
 *   - Add the same nonce to script-src and style-src in development
 *   - Allow style attributes (React/MapLibre) but never style-src unsafe-inline
 *     or any script-src unsafe-inline/unsafe-eval
 *
 * ARCHITECTURE ROLE:
 *   Shared policy builder used by server.ts and the CSP contract regression test.
 *
 * KEY ELEMENTS:
 *   - PRODUCTION_CONTENT_SECURITY_POLICY: deployable policy contract
 *   - contentSecurityPolicyForMode(): mode-aware policy builder
 *
 * DEPENDENCIES:
 *   - None
 *
 * DATA FLOW:
 *   Input: runtime mode and optional nonce. Output: CSP header value.
 *
 * CHANGE NOTES:
 *   - 2026-11-28: Extracted from server.ts so development can use Vite 8's
 *     html.cspNonce without weakening the production policy.
 * ============================================================
 */

export const PRODUCTION_CONTENT_SECURITY_POLICY =
  "default-src 'self'; " +
  "script-src 'self' https://www.gstatic.com https://www.google.com https://www.googletagmanager.com https://maps.googleapis.com; " +
  "style-src 'self' https://fonts.googleapis.com; " +
  "style-src-attr 'unsafe-inline'; " +
  "font-src 'self' data:; " +
  "img-src 'self' data: blob: https:; " +
  "connect-src 'self' data: https://*.web.app https://*.firebaseapp.com https://*.googleapis.com https://maps.googleapis.com https://www.google.com https://www.gstatic.com https://*.arcgis.com https://*.arcgisonline.com https://*.sentry.io https://*.open-meteo.com https://api.opencagedata.com https://api.openaq.org https://nominatim.openstreetmap.org https://www.openstreetmap.org https://earth-search.aws.element84.com https://s3.amazonaws.com https://*.blob.core.windows.net https://basemaps.cartocdn.com https://tiles.openfreemap.org https://demotiles.maplibre.org https://capewise-fd-dev-api.azurewebsites.net wss://capewise-fd-dev-api.azurewebsites.net; " +
  "frame-src 'self' https://*.firebaseapp.com https://www.google.com https://accounts.google.com; " +
  "worker-src 'self' blob:; " +
  "child-src 'self' blob:; " +
  "object-src 'none'; " +
  "frame-ancestors 'none'; " +
  "base-uri 'self'; " +
  "report-uri https://capewise-fd-dev-api.azurewebsites.net/api/csp-report;";

/**
 * Dedicated Content-Security-Policy exclusively for `/embed/parcel/:sg26`
 * agency badge widgets. Preserves every production directive except
 * `frame-ancestors`, which allows third-party HTTPS listing pages and
 * same-origin previews to embed the compact read-only badge.
 */
export const EMBED_CONTENT_SECURITY_POLICY = PRODUCTION_CONTENT_SECURITY_POLICY.replace(
  "frame-ancestors 'none';",
  "frame-ancestors 'self' https:;",
);

// Dev-only additions layered on top of the production contract.
// Local Firebase/Firestore/Auth emulators reachable only on loopback in development.
const DEV_CONNECT_ORIGINS = " http://127.0.0.1:18080 http://127.0.0.1:9099";

function applyDevCspOverrides(basePolicy: string, nonce?: string): string {
  if (!nonce) {
    throw new Error('Development CSP requires a nonce');
  }

  return basePolicy
    // Nonce covers Vite's React-refresh preamble and dev-injected <style>.
    .replace("script-src 'self'", `script-src 'self' 'nonce-${nonce}'`)
    .replace("style-src 'self'", `style-src 'self' 'nonce-${nonce}'`)
    // Emulator origins reachable only on loopback in development.
    .replace("https://capewise-fd-dev-api.azurewebsites.net wss://capewise-fd-dev-api.azurewebsites.net; ", `https://capewise-fd-dev-api.azurewebsites.net wss://capewise-fd-dev-api.azurewebsites.net${DEV_CONNECT_ORIGINS}; `)
    // Dev violations must not POST to the production report endpoint.
    .replace(" report-uri https://capewise-fd-dev-api.azurewebsites.net/api/csp-report;", ";");
}

export function contentSecurityPolicyForMode(
  mode: string | undefined,
  nonce?: string,
): string {
  const isProduction = mode === 'production';

  if (isProduction) {
    return PRODUCTION_CONTENT_SECURITY_POLICY;
  }

  return applyDevCspOverrides(PRODUCTION_CONTENT_SECURITY_POLICY, nonce);
}

export function embedContentSecurityPolicyForMode(
  mode: string | undefined,
  nonce?: string,
): string {
  const isProduction = mode === 'production';

  if (isProduction) {
    return EMBED_CONTENT_SECURITY_POLICY;
  }

  return applyDevCspOverrides(EMBED_CONTENT_SECURITY_POLICY, nonce);
}

export function isEmbedParcelPath(pathname: string): boolean {
  return pathname === '/embed/parcel' || pathname.startsWith('/embed/parcel/');
}
