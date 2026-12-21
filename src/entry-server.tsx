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
import React from 'react';
import { renderToString } from 'react-dom/server';
import fs from 'node:fs';
import path from 'node:path';
import MapShell from './components/map/MapShell';

/**
 * Renders the /app/map shell HTML document for server-side delivery.
 * Returns a complete HTML string that Express can send directly,
 * providing immediate paint before the client JS bundle parses.
 */
export function renderMapShell(): string {
  const shellHtml = renderToString(React.createElement(MapShell));

  // Read the Vite-generated dist/index.html so asset references (hashed JS/CSS
  // chunks) always match the current build instead of hardcoded stale hashes.
  const distPath = path.resolve(process.cwd(), 'dist');
  const indexPath = path.join(distPath, 'index.html');
  if (!fs.existsSync(indexPath)) {
    throw new Error(`SSR template not found: ${indexPath}. Run \`npm run build\` first.`);
  }
  let template = fs.readFileSync(indexPath, 'utf8');

  // Inject the server-rendered shell into the #root mount point so the shell
  // paints immediately before the client JS bundle parses and hydrates.
  template = template.replace('<div id="root"></div>', `<div id="root">${shellHtml}</div>`);

  return template;
}
