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
 *   - renderMapShell(distPath?): Returns cached complete HTML document string (Promise<string>)
 *   - warmMapShellCache(distPath?): Startup preloader that populates the in-memory SSR cache
 *   - resetMapShellCache(): Clears cached markup and HTML document for isolated unit tests
 *   - MapShell: SSR-safe shell component (see MapShell.tsx)
 * DEPENDENCIES:
 *   - react-dom/server (renderToString)
 *   - react (React)
 *   - node:fs/promises (readFile)
 *   - ./components/map/MapShell (shell component)
 * DATA FLOW:
 *   Input: optional distPath (defaults to <cwd>/dist). Output: Promise<string> complete HTML document.
 * CHANGE NOTES:
 *   - 2026-10-30: Created for SSR implementation. Server-renders
 *     /app/map shell HTML for immediate paint before client JS loads.
 *   - 2026-12-24: Replaced synchronous fs.existsSync/fs.readFileSync and
 *     per-request renderToString with async node:fs/promises loading,
 *     in-memory memoization, single-flight cold-start coalescing, and
 *     startup warm-up / test reset helpers.
 * AI AGENT NOTES:
 *   - MapShell takes no props or hooks; its rendered HTML is immutable per build.
 *   - Do not import browser APIs (window, document, localStorage).
 *   - Do not import maplibre-gl or react-map-gl here.
 *   - Do not use synchronous fs calls (existsSync/readFileSync) on request paths.
 * ============================================================
 */
import React from 'react';
import { renderToString } from 'react-dom/server';
import fs from 'node:fs/promises';
import path from 'node:path';
import MapShell from './components/map/MapShell';

let cachedMapShellMarkup: string | null = null;
let cachedMapShellDocument: string | null = null;
let cachedDistPath: string | null = null;
let inFlightMapShellDocument: Promise<string> | null = null;
let inFlightDistPath: string | null = null;

function resolveDistPath(distPath?: string): string {
  return distPath ? path.resolve(distPath) : path.resolve(process.cwd(), 'dist');
}

/**
 * Renders the /app/map shell HTML document for server-side delivery.
 * Reads dist/index.html asynchronously once, injects the memoized MapShell
 * markup into `<div id="root"></div>`, and caches the resulting HTML string
 * in memory with single-flight coalescing across concurrent cold-start calls.
 */
export async function renderMapShell(distPath?: string): Promise<string> {
  const resolvedDistPath = resolveDistPath(distPath);

  if (cachedMapShellDocument !== null && cachedDistPath === resolvedDistPath) {
    return cachedMapShellDocument;
  }

  if (inFlightMapShellDocument !== null && inFlightDistPath === resolvedDistPath) {
    return inFlightMapShellDocument;
  }

  const indexPath = path.join(resolvedDistPath, 'index.html');

  const loadPromise = (async (): Promise<string> => {
    try {
      let template: string;
      try {
        template = await fs.readFile(indexPath, 'utf8');
      } catch (err) {
        if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
          throw new Error(`SSR template not found: ${indexPath}. Run \`npm run build\` first.`);
        }
        throw err;
      }

      if (cachedMapShellMarkup === null) {
        cachedMapShellMarkup = renderToString(React.createElement(MapShell));
      }

      // Inject the server-rendered shell into the #root mount point so the shell
      // paints immediately before the client JS bundle parses and hydrates.
      const rendered = template.replace(
        '<div id="root"></div>',
        `<div id="root">${cachedMapShellMarkup}</div>`
      );

      cachedMapShellDocument = rendered;
      cachedDistPath = resolvedDistPath;
      return rendered;
    } finally {
      if (inFlightMapShellDocument === loadPromise) {
        inFlightMapShellDocument = null;
        inFlightDistPath = null;
      }
    }
  })();

  inFlightMapShellDocument = loadPromise;
  inFlightDistPath = resolvedDistPath;
  return loadPromise;
}

/**
 * Preloads the rendered /app/map shell HTML document into memory at server startup.
 * Returns the cached HTML string when dist/index.html is present, or null when absent.
 */
export async function warmMapShellCache(distPath?: string): Promise<string | null> {
  try {
    return await renderMapShell(distPath);
  } catch (err) {
    console.warn(
      '[SSR_WARMUP] Skipped map shell preload:',
      err instanceof Error ? err.message : err
    );
    return null;
  }
}

/**
 * Resets memoized MapShell markup, cached HTML document, and any in-flight promise.
 * Intended for test isolation.
 */
export function resetMapShellCache(): void {
  cachedMapShellMarkup = null;
  cachedMapShellDocument = null;
  cachedDistPath = null;
  inFlightMapShellDocument = null;
  inFlightDistPath = null;
}
