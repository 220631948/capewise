/**
 * ============================================================
 * FILE: src/server/routes/streetViewStaticRoute.ts
 * PURPOSE:
 *   Express handler and coordinate validation for GET /api/streetview/static.
 *   Enforces EPSG:4326 bounds and [0,0] coordinate rejection for both lat/lng
 *   and location query parameters, and bounds upstream Street View requests
 *   with a 10-second AbortSignal timeout.
 *
 * RESPONSIBILITIES:
 *   - Return a 1x1 transparent PNG fallback when API key is missing, coords are
 *     invalid/out-of-range/near-zero, or upstream fetch fails/times out
 *   - Validate both `location` (strict `lat,lng` pair) and `lat`/`lng` params
 *   - Attach AbortSignal.timeout(10_000) to outbound Google Street View fetches
 *
 * ARCHITECTURE ROLE:
 *   Extracted backend route handler mounted inline in server.ts behind
 *   mapsLimiter and requireMapsMediaAuth('streetview:static') to preserve
 *   route-auth-parity contracts while enabling isolated HTTP unit testing.
 *
 * KEY ELEMENTS:
 *   - TRANSPARENT_1X1_PNG_BUFFER
 *   - parseStreetViewCoordinates(query)
 *   - createStreetViewStaticHandler()
 *
 * DEPENDENCIES:
 *   - express (Request, Response, RequestHandler)
 *
 * DATA FLOW:
 *   Input: HTTP GET /api/streetview/static?lat=...&lng=... or ?location=lat,lng
 *   Output: Upstream image bytes or 1x1 transparent PNG fallback (400 if missing)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Extracted from server.ts; added strict location coordinate
 *     validation (EPSG:4326 bounds + [0,0] threshold) and 10s fetch timeout.
 *
 * AI AGENT NOTES:
 *   - Keep middleware registration (mapsLimiter + requireMapsMediaAuth) inline
 *     in server.ts so scripts/route-auth-parity.test.ts continues to verify it.
 * ============================================================
 */

import type { Request, RequestHandler, Response } from 'express';

const STREETVIEW_FETCH_TIMEOUT_MS = 10_000;
const ZERO_COORD_EPSILON = 0.0001;

export const TRANSPARENT_1X1_PNG_BUFFER = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAA=',
  'base64',
);

export type StreetViewLocationParseResult =
  | { kind: 'missing' }
  | { kind: 'invalid' }
  | { kind: 'valid'; lat: number; lng: number; canonical: string };

function parseFiniteCoord(raw: unknown): number | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  const num = Number(trimmed);
  return Number.isFinite(num) ? num : null;
}

function validateLatLngPair(lat: number, lng: number): StreetViewLocationParseResult {
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180 ||
    (Math.abs(lat) < ZERO_COORD_EPSILON && Math.abs(lng) < ZERO_COORD_EPSILON)
  ) {
    return { kind: 'invalid' };
  }
  return { kind: 'valid', lat, lng, canonical: `${lat},${lng}` };
}

/**
 * Parse and validate Street View coordinates from either `location` (`lat,lng`)
 * or `lat` + `lng` query parameters.
 */
export function parseStreetViewCoordinates(query: {
  lat?: unknown;
  lng?: unknown;
  location?: unknown;
}): StreetViewLocationParseResult {
  const { lat, lng, location } = query;

  const hasNonEmptyLocation =
    location !== undefined &&
    (typeof location !== 'string' || location.trim().length > 0);

  if (hasNonEmptyLocation) {
    if (typeof location !== 'string') {
      return { kind: 'invalid' };
    }
    const parts = location.split(',');
    if (parts.length !== 2) {
      return { kind: 'invalid' };
    }
    const latNum = parseFiniteCoord(parts[0]);
    const lngNum = parseFiniteCoord(parts[1]);
    if (latNum === null || lngNum === null) {
      return { kind: 'invalid' };
    }
    return validateLatLngPair(latNum, lngNum);
  }

  const hasLat = lat !== undefined && (typeof lat !== 'string' || lat.trim().length > 0);
  const hasLng = lng !== undefined && (typeof lng !== 'string' || lng.trim().length > 0);
  if (!hasLat || !hasLng) {
    return { kind: 'missing' };
  }

  const latNum = parseFiniteCoord(lat);
  const lngNum = parseFiniteCoord(lng);
  if (latNum === null || lngNum === null) {
    return { kind: 'invalid' };
  }
  return validateLatLngPair(latNum, lngNum);
}

function sendTransparentFallback(res: Response): Response {
  res.setHeader('Content-Type', 'image/png');
  return res.send(TRANSPARENT_1X1_PNG_BUFFER);
}

export function createStreetViewStaticHandler(): RequestHandler {
  return async (req: Request, res: Response) => {
    const {
      lat,
      lng,
      location,
      size = '600x400',
      heading = '0',
      pitch = '0',
      fov = '90',
    } = req.query;

    const apiKey = process.env.GOOGLE_MAPS_PLATFORM_KEY;
    if (!apiKey || apiKey.includes('YOUR_') || apiKey.trim() === '') {
      return sendTransparentFallback(res);
    }

    const parsedLocation = parseStreetViewCoordinates({ lat, lng, location });
    if (parsedLocation.kind === 'missing') {
      return res.status(400).json({ error: 'Location (lat/lng or location string) is required' });
    }
    if (parsedLocation.kind === 'invalid') {
      return sendTransparentFallback(res);
    }

    try {
      const url = new URL('https://maps.googleapis.com/maps/api/streetview');
      url.searchParams.append('key', apiKey);
      url.searchParams.append('location', parsedLocation.canonical);
      url.searchParams.append('size', String(size));
      url.searchParams.append('source', 'outdoor');
      url.searchParams.append('radius', '50');
      url.searchParams.append('heading', String(heading));
      url.searchParams.append('pitch', String(pitch));
      url.searchParams.append('fov', String(fov));
      url.searchParams.append('return_error_code', 'true');

      const response = await fetch(url.toString(), {
        signal: AbortSignal.timeout(STREETVIEW_FETCH_TIMEOUT_MS),
      });
      if (!response.ok) {
        return sendTransparentFallback(res);
      }

      const contentType = response.headers.get('content-type');
      if (contentType) res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'private, max-age=86400');

      const buffer = await response.arrayBuffer();
      return res.send(Buffer.from(buffer));
    } catch {
      return sendTransparentFallback(res);
    }
  };
}
