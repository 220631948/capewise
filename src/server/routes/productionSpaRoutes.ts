/**
 * ============================================================
 * FILE: src/server/routes/productionSpaRoutes.ts
 * PURPOSE:
 *   Preloads the immutable production dist/index.html buffer once at
 *   startup and registers the production /app/map SSR route and SPA
 *   fallback routes without per-request synchronous filesystem checks.
 *
 * RESPONSIBILITIES:
 *   - Preload dist/index.html into an in-memory Buffer at startup
 *   - Redirect legacy /support.html requests with HTTP 301 to /support while
 *     preserving original query strings
 *   - Serve cached SSR MapShell HTML on GET /app/map with error fallback
 *     to cached dist/index.html or 404 Not Found
 *   - Serve cached dist/index.html on GET ['/', '/*splat'] while preserving
 *     404 Asset not found for missing dot-extension assets (except .html)
 *
 * ARCHITECTURE ROLE:
 *   Production HTML delivery module mounted by server.ts when
 *   NODE_ENV === 'production'. Extracted so HTTP regression tests can
 *   verify exact route contracts without booting Firebase/Firestore.
 *
 * KEY ELEMENTS:
 *   - preloadProductionIndexHtml(distPath)
 *   - registerSupportHtmlRedirectRoute(app)
 *   - registerProductionMapSsrRoute(app, options)
 *   - registerProductionSpaFallbackRoute(app, options)
 *   - registerProductionSpaRoutes(app, options)
 *
 * DEPENDENCIES:
 *   - express (Express, Request, Response)
 *   - node:fs/promises (readFile)
 *   - node:path (join)
 *   - ../../entry-server.tsx (renderMapShell)
 *
 * DATA FLOW:
 *   Input: Express app, distPath, preloaded Buffer | null, optional renderMapShell
 *   Output: 200 text/html; charset=utf-8 responses from memory or 404 when absent
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Created to eliminate per-request fs.existsSync calls from
 *     server.ts production /app/map and SPA fallback handlers.
 *   - 2026-12-28: Added registerSupportHtmlRedirectRoute for permanent 301
 *     /support.html -> /support redirects preserving query parameters.
 *
 * AI AGENT NOTES:
 *   - Never use synchronous fs calls (existsSync/readFileSync/statSync) here.
 *   - Preserve exact status codes (200, 404) and Content-Type headers.
 * ============================================================
 */

import type { Express, Request, Response } from 'express';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { renderMapShell as defaultRenderMapShell } from '../../entry-server.tsx';

export interface ProductionSpaRouteOptions {
  distPath: string;
  cachedIndexHtml: Buffer | null;
  renderMapShell?: (distPath?: string) => Promise<string>;
}

/**
 * Reads dist/index.html once during production startup.
 * Returns null when the build artifact is absent so routes answer 404 without
 * blocking the event loop on per-request filesystem checks.
 */
export async function preloadProductionIndexHtml(distPath: string): Promise<Buffer | null> {
  const indexPath = path.join(distPath, 'index.html');
  try {
    return await readFile(indexPath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
      console.warn(`[INIT] Failed to preload ${indexPath}:`, err);
    }
    return null;
  }
}

/**
 * Registers GET /app/map SSR route using the cached async renderMapShell()
 * loader and in-memory dist/index.html fallback on render errors.
 */
export function registerProductionMapSsrRoute(
  app: Express,
  options: ProductionSpaRouteOptions,
): void {
  const { distPath, cachedIndexHtml } = options;
  const renderShell = options.renderMapShell ?? defaultRenderMapShell;

  app.get('/app/map', async (_req: Request, res: Response) => {
    try {
      const html = await renderShell(distPath);
      res.status(200).set('Content-Type', 'text/html; charset=utf-8').send(html);
    } catch (err) {
      console.error('[SSR_ERROR] Failed to render map shell:', err);
      if (cachedIndexHtml !== null) {
        res.status(200).set('Content-Type', 'text/html; charset=utf-8').send(cachedIndexHtml);
      } else {
        res.status(404).send('Not Found');
      }
    }
  });
}

/**
 * Registers a permanent HTTP 301 redirect from legacy /support.html requests to
 * the React SPA /support route while preserving all original query parameters.
 */
export function registerSupportHtmlRedirectRoute(app: Express): void {
  app.get('/support.html', (req: Request, res: Response) => {
    const queryStart = req.originalUrl.indexOf('?');
    const queryString =
      queryStart >= 0 && queryStart < req.originalUrl.length - 1
        ? req.originalUrl.slice(queryStart)
        : '';
    res.redirect(301, `/support${queryString}`);
  });
}

/**
 * Registers the SPA fallback route GET ['/', '/*splat'] serving the preloaded
 * dist/index.html Buffer from memory while returning 404 for missing non-.html assets.
 */
export function registerProductionSpaFallbackRoute(
  app: Express,
  options: Pick<ProductionSpaRouteOptions, 'cachedIndexHtml'>,
): void {
  const { cachedIndexHtml } = options;

  registerSupportHtmlRedirectRoute(app);

  app.get(['/', '/*splat'], (req: Request, res: Response) => {
    // If the request looks like a missing file (has an extension), don't serve index.html
    if (req.path.includes('.') && !req.path.endsWith('.html')) {
      return res.status(404).send('Asset not found');
    }

    if (cachedIndexHtml !== null) {
      res.status(200).set('Content-Type', 'text/html; charset=utf-8').send(cachedIndexHtml);
    } else {
      res.status(404).send('Not Found');
    }
  });
}

/**
 * Convenience helper registering both GET /app/map and SPA fallback routes.
 */
export function registerProductionSpaRoutes(
  app: Express,
  options: ProductionSpaRouteOptions,
): void {
  registerProductionMapSsrRoute(app, options);
  registerProductionSpaFallbackRoute(app, options);
}
