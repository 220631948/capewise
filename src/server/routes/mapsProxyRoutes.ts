/**
 * ============================================================
 * FILE: src/server/routes/mapsProxyRoutes.ts
 * PURPOSE:
 *   Express route handlers for Google Street View proxy endpoints.
 *   Behavior-preserving extraction from server.ts (A1 Critical refactor).
 *
 * RESPONSIBILITIES:
 *   - GET /api/streetview/static: Proxies Street View Static API.
 *   - GET /api/streetview/metadata: Proxies Street View Metadata API.
 *
 * ARCHITECTURE ROLE:
 *   Extracted modular route handlers from server.ts composition root.
 *   Exported as two factories so server.ts can mount at original
 *   registration positions (split order preserved).
 *
 * KEY ELEMENTS:
 *   - createStreetViewStaticRouter(deps)
 *   - createStreetViewMetadataRouter(deps)
 *   - MapsProxyRouterDeps
 *
 * DEPENDENCIES:
 *   - express (Router, Request, Response, RequestHandler)
 *   - process.env.GOOGLE_MAPS_PLATFORM_KEY
 *
 * CHANGE NOTES:
 *   - Verbatim handler logic moved from server.ts; split registration
 *     preserves original route order (static before map/static-thumbnail
 *     helpers block, metadata before /api/maps/solar).
 *   - Invariant: static invalid/Null-Island coords return placeholder PNG.
 *
 * AI AGENT NOTES:
 *   - Never expose GOOGLE_MAPS_PLATFORM_KEY to clients.
 *   - Preserve fallback/placeholder, content-type, and cache semantics.
 * ============================================================
 */

import { Router, Request, Response, RequestHandler } from 'express';

export interface MapsProxyRouterDeps {
  mapsLimiter: RequestHandler;
}

export function createStreetViewStaticRouter(deps: MapsProxyRouterDeps): Router {
  const { mapsLimiter } = deps;
  const router = Router();
  const limiterMiddleware: RequestHandler[] = mapsLimiter ? [mapsLimiter] : [];

  router.get('/api/streetview/static', ...limiterMiddleware, async (req: Request, res: Response) => {
    const { lat, lng, location, size = '600x400', heading = '0', pitch = '0', fov = '90' } = req.query;
    const apiKey = process.env.GOOGLE_MAPS_PLATFORM_KEY;
    if (!apiKey || apiKey.includes('YOUR_') || apiKey.trim() === '') {
      res.setHeader('Content-Type', 'image/png');
      return res.send(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAA=', 'base64'));
    }

    let locStr = location as string;
    if (!locStr && lat && lng) {
      locStr = `${lat},${lng}`;
    }

    if (!locStr) return res.status(400).json({ error: "Location (lat/lng or location string) is required" });

    // Validate coordinates if parsed (reject out of bounds & Null Island)
    if (lat && lng) {
      const latNum = parseFloat(lat as string);
      const lngNum = parseFloat(lng as string);
      if (isNaN(latNum) || isNaN(lngNum) || latNum < -90 || latNum > 90 || lngNum < -180 || lngNum > 180 || (latNum === 0 && lngNum === 0)) {
        res.setHeader('Content-Type', 'image/png');
        return res.send(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAA=', 'base64'));
      }
    }

    try {
      const url = new URL("https://maps.googleapis.com/maps/api/streetview");
      url.searchParams.append("key", apiKey);
      url.searchParams.append("location", locStr);
      url.searchParams.append("size", size as string);
      url.searchParams.append("source", "outdoor");
      url.searchParams.append("radius", "50");
      url.searchParams.append("heading", heading as string);
      url.searchParams.append("pitch", pitch as string);
      url.searchParams.append("fov", fov as string);
      url.searchParams.append("return_error_code", "true");

      const response = await fetch(url.toString());
      if (!response.ok) {
        res.setHeader('Content-Type', 'image/png');
        return res.send(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAA=', 'base64'));
      }

      res.setHeader('Content-Type', 'image/jpeg');
      res.setHeader('Cache-Control', 'public, max-age=604800'); // 1 week cache
      const buffer = await response.arrayBuffer();
      res.send(Buffer.from(buffer));
    } catch (err: any) {
      res.setHeader('Content-Type', 'image/png');
      res.send(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAA=', 'base64'));
    }
  });

  return router;
}

export function createStreetViewMetadataRouter(deps: MapsProxyRouterDeps): Router {
  const { mapsLimiter } = deps;
  const router = Router();
  const limiterMiddleware: RequestHandler[] = mapsLimiter ? [mapsLimiter] : [];

  router.get('/api/streetview/metadata', ...limiterMiddleware, async (req: Request, res: Response) => {
    const { lat, lng, location } = req.query;
    const apiKey = process.env.GOOGLE_MAPS_PLATFORM_KEY;
    if (!apiKey || apiKey.includes('YOUR_') || apiKey.trim() === '') {
      return res.json({ status: "ZERO_RESULTS", fallback: true });
    }

    let locStr = location as string;
    if (!locStr && lat && lng) {
      if (!isNaN(parseFloat(lat as string)) && !isNaN(parseFloat(lng as string))) {
        locStr = `${lat},${lng}`;
      }
    }

    if (!locStr) {
      return res.status(400).json({ error: "A valid location parameter or lat and lng coordinates are required" });
    }

    try {
      const url = new URL("https://maps.googleapis.com/maps/api/streetview/metadata");
      url.searchParams.append("key", apiKey);
      url.searchParams.append("location", locStr);
      url.searchParams.append("source", "outdoor");

      const response = await fetch(url.toString());
      const data = await response.json();
      res.json(data);
    } catch (err: any) {
      res.json({ status: "ZERO_RESULTS", fallback: true });
    }
  });

  return router;
}
