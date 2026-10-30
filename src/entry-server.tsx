/**
 * ============================================================
 * FILE: src/entry-server.tsx
 * PURPOSE:
 *   Server-side rendering entry point for CapeWise /app/map. Exports
 *   renderMapShell() which uses react-dom/server renderToString to
 *   generate paint-ready HTML for the Express SSR route. The shell
 *   contains critical content (LCP text, page structure) without the
 *   heavy MapLibre GL canvas, which mounts client-side after JS
 *   hydration. This improves FCP and LCP on mobile devices where
 *   main-thread JS execution blocks rendering.
 * RESPONSIBILITIES:
 *   - Render MapShell component to HTML string via renderToString
 *   - Wrap shell in full HTML document with critical CSS preloads
 *   - Expose renderMapShell() for import by server.ts Express route
 * ARCHITECTURE ROLE:
 *   SSR bridge between Express server and React component tree.
 *   Imported by server.ts for /app/map route handling. Not part of
 *   the client Vite bundle.
 * KEY ELEMENTS:
 *   - renderMapShell(): Returns complete HTML document string
 *   - MapShell: SSR-safe shell component (see MapShell.tsx)
 * DEPENDENCIES:
 *   - react-dom/server (renderToString)
 *   - react (React)
 *   - ./components/map/MapShell (shell component)
 * DATA FLOW:
 *   Input: none. Output: complete HTML document string.
 * CHANGE NOTES:
 *   - 2026-10-30: Created for SSR implementation. Server-renders
 *     /app/map shell HTML for immediate paint before client JS loads.
 * AI AGENT NOTES:
 *   - renderToString is synchronous; no async operations needed.
 *   - Do not import browser APIs (window, document, localStorage).
 *   - Do not import maplibre-gl or react-map-gl here.
 *   - CSS file path must match Vite build output (index-DpMX-tij.css).
 *   - Font preload paths must match index.html.
 * ============================================================
 */
import React from "react";
import { renderToString } from "react-dom/server";
import MapShell from "./components/map/MapShell";

/**
 * Renders the /app/map shell HTML document for server-side delivery.
 * Returns a complete HTML string that Express can send directly,
 * providing immediate paint before the client JS bundle parses.
 */
export function renderMapShell(): string {
  const shellHtml = renderToString(React.createElement(MapShell));

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <link rel="preload" as="font" type="font/woff2" crossorigin href="/assets/fonts/inter-latin-wght.woff2" />
    <link rel="preload" as="font" type="font/woff2" crossorigin href="/assets/fonts/space-grotesk-latin-wght.woff2" />
    <link rel="preload" as="font" type="font/woff2" crossorigin href="/assets/fonts/jetbrains-mono-latin-wght.woff2" />
    <title>CapeWise GIS — Urban Property Intelligence</title>
    <meta name="description" content="CapeWise maps Cape Town cadastral, zoning and infrastructure layers, computes geodesic buffers and models municipal rates — advisory spatial intelligence for property due diligence." />
    <meta name="theme-color" content="#0e98d9" />
    <link rel="preconnect" href="https://services6.arcgis.com" crossorigin />
    <link rel="manifest" href="/manifest.json" />
    <link rel="icon" type="image/svg+xml" href="/icon.svg" />
    <link rel="modulepreload" crossorigin href="/assets/rolldown-runtime-Dwys_PaA.js" />
    <link rel="modulepreload" crossorigin href="/assets/vendor-react-Bn9WYF8j.js" />
    <link rel="modulepreload" crossorigin href="/assets/vendor-firebase-BcEzxyd8.js" />
    <link rel="modulepreload" crossorigin href="/assets/vendor-ui-CevboTLa.js" />
    <link rel="stylesheet" crossorigin href="/assets/index-DpMX-tij.css" />
    <script>
      (function() {
        try {
          var theme = localStorage.getItem('vite-ui-theme') || 'system';
          var isDark = theme === 'dark' || (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
          if (isDark) {
            document.documentElement.classList.add('dark');
          } else {
            document.documentElement.classList.remove('dark');
          }
        } catch (e) {}
      })();
    </script>
  </head>
  <body class="bg-surface-50 text-surface-900 selection:bg-primary-500/30">
    <div id="root">${shellHtml}</div>
    <script type="module" crossorigin src="/assets/index-D--c_joP.js"></script>
  </body>
</html>`;
}
