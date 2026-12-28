/**
 * ============================================================
 * FILE: src/server/routes/earthEngineRoutes.ts
 * PURPOSE:
 *   Handler factories for the public /api/earth-engine/* family (status,
 *   catalog, tile proxy). Extracted verbatim from server.ts as a
 *   behavior-preserving modularization slice: URLs, the aliased tile route's
 *   array-path form, validation, response shapes, headers, and error contracts
 *   are unchanged.
 *
 * RESPONSIBILITIES:
 *   - Report whether server-side GEE credentials are configured, without
 *     revealing any key material
 *   - Serve the static dataset catalog (resolution, bands, providers)
 *   - Proxy GEE map tiles, resolving a 4-digit year to landsat-annual-<year>
 *   - Fail closed with 503 when unconfigured and 500 on upstream error
 *
 * ARCHITECTURE ROLE:
 *   Backend route module for the Express host in server.ts. Registration stays
 *   inline in server.ts so middleware/registration order is untouched and the
 *   route table remains legible in one place.
 *
 * KEY ELEMENTS:
 *   - createEarthEngineStatusHandler, createEarthEngineCatalogHandler,
 *     createEarthEngineTileHandler
 *
 * DEPENDENCIES:
 *   - express (RequestHandler)
 *   - ../googleApiUrl.ts (resolveEarthEngineMapId, validateTileCoords, buildEarthEngineTileUrl)
 *   - ../http/sendSafeError.ts
 *   - global fetch; env GOOGLE_EARTH_ENGINE_API, EE_SERVICE_ACCOUNT
 *
 * DATA FLOW:
 *   Input: unauthenticated HTTP GET; the tile route takes z/x/y params plus a
 *   layerOrYear (or layerId) segment.
 *   Output: JSON status/catalog, image/png tile bytes, or a structured 400/503/500.
 *
 * CHANGE NOTES:
 *   - Status reports only the PRESENCE of credentials, never their value. The
 *     env names are public-safe and intentionally echoed in the message.
 *   - The tile handler reads its key at request time, so toggling the env
 *     without a restart changes behavior exactly as before.
 *   - Year detection is /^\d{4}$/ on the first path segment; a non-year layer
 *     id passes through unchanged. `landsat-annual` alone defaults to 2024.
 *   - Malformed layerOrYear/mapId or non-integer/out-of-range z/x/y are
 *     rejected with HTTP 400 before checking credentials or calling fetch.
 *   - The unconfigured 503 returns before any fetch, so no request leaks out
 *     without a key.
 *
 * AI AGENT NOTES:
 *   - These routes are PUBLIC by contract: never add requireAuth()/adminRequireRole().
 *   - Keep the array-path alias on the tile registration in server.ts, but know
 *     what it is worth: :layerOrYear and :layerId are single-segment patterns
 *     differing only in param NAME, so they are structurally equivalent and
 *     removing the second is undetectable at runtime (confirmed by positive
 *     control). What genuinely needs coverage is the handler's
 *     `layerOrYear || layerId` fallback — earthEngineRoutes.test.ts exercises it
 *     by binding :layerId alone.
 *   - Do not log apiKey, and do not add the key to any response body.
 * ============================================================
 */

import crypto from 'node:crypto';
import { safeErrorMessage, sendSafeError } from '../http/sendSafeError.ts';
import {
  GoogleApiValidationError,
  resolveEarthEngineMapId,
  resolveEarthEngineLayerAsset,
  validateSingleSegmentId,
  validateTileCoords,
  buildEarthEngineMapsCreateUrl,
  buildEarthEngineTileUrl,
  type EarthEngineLayerAsset,
} from '../googleApiUrl.ts';
import type { RequestHandler } from 'express';

export const EE_UPSTREAM_TIMEOUT_MS = 10_000;
const EE_OAUTH_SCOPE = 'https://www.googleapis.com/auth/earthengine.readonly';
const DEFAULT_TOKEN_URI = 'https://oauth2.googleapis.com/token';
const MAP_SESSION_TTL_MS = 55 * 60 * 1000; // 55 minutes
const TOKEN_REFRESH_BUFFER_MS = 60 * 1000; // 60 seconds

export interface EarthEngineCredentials {
  clientEmail: string;
  privateKey: string;
  projectId: string;
  tokenUri: string;
}

interface CachedToken {
  accessToken: string;
  expiresAtMs: number;
}

interface CachedMapSession {
  mapId: string;
  expiresAtMs: number;
}

const tokenCache = new Map<string, CachedToken>();
const mapSessionCache = new Map<string, CachedMapSession>();

/** Clear in-memory OAuth2 token and map-session caches (for test isolation). */
export function resetEarthEngineCaches(): void {
  tokenCache.clear();
  mapSessionCache.clear();
}

function parseServiceAccountJson(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = JSON.parse(trimmed);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    // Optionally allow base64-encoded JSON service account credentials
    try {
      const decoded = Buffer.from(trimmed, 'base64').toString('utf8');
      const parsed = JSON.parse(decoded);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }
}

/**
 * Shared OAuth2 readiness check used by both /api/earth-engine/status and
 * /api/earth-engine/tiles/*. Requires a valid EE_SERVICE_ACCOUNT JSON
 * (client_email + private_key) and a valid GCP project ID (from EE_PROJECT_ID,
 * GOOGLE_CLOUD_PROJECT, GCLOUD_PROJECT, or service account project_id).
 */
export function resolveEarthEngineCredentials(
  env: Record<string, string | undefined> = process.env,
): EarthEngineCredentials | null {
  const rawSa = env.EE_SERVICE_ACCOUNT;
  if (!rawSa || rawSa.trim() === '') return null;

  const sa = parseServiceAccountJson(rawSa);
  if (!sa) return null;

  const clientEmail = typeof sa.client_email === 'string' ? sa.client_email.trim() : '';
  const rawPrivateKey = typeof sa.private_key === 'string' ? sa.private_key.replace(/\\n/g, '\n').trim() : '';
  if (!clientEmail || !rawPrivateKey) return null;

  const rawProjectId =
    env.EE_PROJECT_ID?.trim()
    || env.GOOGLE_CLOUD_PROJECT?.trim()
    || env.GCLOUD_PROJECT?.trim()
    || (typeof sa.project_id === 'string' ? sa.project_id.trim() : '');

  if (!rawProjectId) return null;
  let projectId: string;
  try {
    projectId = validateSingleSegmentId(rawProjectId, 'projectId', 128);
  } catch {
    return null;
  }

  const tokenUri = typeof sa.token_uri === 'string' && sa.token_uri.startsWith('https://')
    ? sa.token_uri.trim()
    : DEFAULT_TOKEN_URI;

  return { clientEmail, privateKey: rawPrivateKey, projectId, tokenUri };
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function createSignedJwtAssertion(creds: EarthEngineCredentials, nowSec: number): string {
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claimSet = base64UrlEncode(JSON.stringify({
    iss: creds.clientEmail,
    scope: EE_OAUTH_SCOPE,
    aud: creds.tokenUri,
    iat: nowSec,
    exp: nowSec + 3600,
  }));
  const signingInput = `${header}.${claimSet}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();
  const signature = base64UrlEncode(signer.sign(creds.privateKey));
  return `${signingInput}.${signature}`;
}

async function getEarthEngineAccessToken(creds: EarthEngineCredentials): Promise<string> {
  const cacheKey = `${creds.projectId}:${creds.clientEmail}`;
  const nowMs = Date.now();
  const cached = tokenCache.get(cacheKey);
  if (cached && cached.expiresAtMs - TOKEN_REFRESH_BUFFER_MS > nowMs) {
    return cached.accessToken;
  }

  const assertion = createSignedJwtAssertion(creds, Math.floor(nowMs / 1000));
  const body = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion,
  });

  const tokenRes = await fetch(creds.tokenUri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
    signal: AbortSignal.timeout(EE_UPSTREAM_TIMEOUT_MS),
  });

  if (!tokenRes.ok) {
    throw new Error(`Earth Engine OAuth2 token exchange failed with HTTP ${tokenRes.status}`);
  }

  const tokenJson = (await tokenRes.json()) as { access_token?: string; expires_in?: number };
  if (!tokenJson?.access_token || typeof tokenJson.access_token !== 'string') {
    throw new Error('Earth Engine OAuth2 token response missing access_token');
  }

  const expiresInSec = typeof tokenJson.expires_in === 'number' && Number.isFinite(tokenJson.expires_in)
    ? tokenJson.expires_in
    : 3600;
  tokenCache.set(cacheKey, {
    accessToken: tokenJson.access_token,
    expiresAtMs: nowMs + expiresInSec * 1000,
  });

  return tokenJson.access_token;
}

function buildEarthEngineMapRequestBody(layer: EarthEngineLayerAsset): Record<string, unknown> {
  return {
    expression: {
      result: '0',
      values: {
        '0': {
          functionInvocationValue: {
            functionName: 'Image.load',
            arguments: {
              id: { constantValue: layer.assetId },
            },
          },
        },
      },
    },
    fileFormat: 'PNG',
    bandIds: layer.bands,
    visualizationOptions: {
      ranges: [{ min: layer.min, max: layer.max }],
      ...(layer.palette ? { paletteColors: layer.palette } : {}),
    },
  };
}

function extractMapIdFromSessionResponse(payload: unknown): string {
  if (!payload || typeof payload !== 'object') {
    throw new Error('Earth Engine map session response was empty');
  }
  const record = payload as { name?: unknown; mapid?: unknown };
  if (typeof record.name === 'string' && record.name.length > 0) {
    const parts = record.name.split('/');
    const candidate = parts[parts.length - 1];
    return validateSingleSegmentId(candidate, 'mapId', 256);
  }
  if (typeof record.mapid === 'string' && record.mapid.length > 0) {
    return validateSingleSegmentId(record.mapid, 'mapId', 256);
  }
  throw new Error('Earth Engine map session response missing map identifier');
}

async function getOrCreateEarthEngineMapId(
  creds: EarthEngineCredentials,
  layer: EarthEngineLayerAsset,
  accessToken: string,
): Promise<string> {
  const sessionKey = `${creds.projectId}:${layer.layerId}`;
  const nowMs = Date.now();
  const cached = mapSessionCache.get(sessionKey);
  if (cached && cached.expiresAtMs > nowMs) {
    return cached.mapId;
  }

  const createUrl = buildEarthEngineMapsCreateUrl({ projectId: creds.projectId });
  const createRes = await fetch(createUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(buildEarthEngineMapRequestBody(layer)),
    signal: AbortSignal.timeout(EE_UPSTREAM_TIMEOUT_MS),
  });

  if (!createRes.ok) {
    throw new Error(`EE API map session creation returned HTTP ${createRes.status}`);
  }

  const mapId = extractMapIdFromSessionResponse(await createRes.json());
  mapSessionCache.set(sessionKey, { mapId, expiresAtMs: nowMs + MAP_SESSION_TTL_MS });
  return mapId;
}

/** GET /api/earth-engine/status — OAuth2 credential presence, never credential value. */
export function createEarthEngineStatusHandler(): RequestHandler {
  return (_req, res) => {
    const creds = resolveEarthEngineCredentials();
    const isConfigured = creds !== null;

    res.json({
      configured: isConfigured,
      status: isConfigured ? 'configured' : 'unconfigured',
      authMode: 'oauth2-service-account',
      message: isConfigured
        ? 'Google Earth Engine OAuth2 service account active on server'
        : 'Server-side GEE OAuth2 Service Account unconfigured. Real-time satellite tiles require EE_SERVICE_ACCOUNT JSON and a GCP project ID (EE_PROJECT_ID or GOOGLE_CLOUD_PROJECT) in backend .env.',
      supportedLayers: [
        'sentinel2-ndvi',
        'dynamic-world-landcover',
        'srtm-elevation',
        'landsat-annual'
      ],
      setupGuide: 'https://developers.google.com/earth-engine/guides/service_account'
    });
  };
}

/** GET /api/earth-engine/catalog — static dataset metadata. */
export function createEarthEngineCatalogHandler(): RequestHandler {
  return (_req, res) => {
    res.json({
      catalog: [
        {
          id: 'sentinel2-ndvi',
          title: 'Copernicus Sentinel-2 NDVI (Vegetation Index)',
          resolutionMeters: 10,
          revisitDays: 5,
          bands: ['B4_Red', 'B8_NIR'],
          formula: '(NIR - Red) / (NIR + Red)',
          provider: 'European Space Agency (Copernicus) / Google Earth Engine'
        },
        {
          id: 'dynamic-world-landcover',
          title: 'Dynamic World 10m Near Real-Time Land Use',
          resolutionMeters: 10,
          classes: ['water', 'trees', 'grass', 'flooded_vegetation', 'crops', 'shrub_and_scrub', 'built', 'bare', 'snow_and_ice'],
          provider: 'Google / World Resources Institute'
        },
        {
          id: 'srtm-elevation',
          title: 'NASA SRTM 30m Digital Elevation & Slope Model',
          resolutionMeters: 30,
          metrics: ['elevation_m', 'slope_deg', 'aspect_deg'],
          provider: 'NASA / USGS'
        },
        {
          id: 'landsat-annual',
          title: 'USGS Landsat Annual Surface Reflectance (2020-2025)',
          resolutionMeters: 30,
          metrics: ['annual_composite_timeseries'],
          provider: 'USGS / NASA'
        }
      ]
    });
  };
}

/**
 * GET /api/earth-engine/tiles/:layerOrYear/:z/:x/:y
 * (also aliased as :layerId) — GEE REST API v1 OAuth2 raster tile proxy.
 */
export function createEarthEngineTileHandler(): RequestHandler {
  return async (req, res) => {
    const rawLayerOrYear = req.params.layerOrYear || req.params.layerId;
    let resolvedLayerId: string;
    let z: number;
    let x: number;
    let y: number;
    try {
      resolvedLayerId = resolveEarthEngineMapId(rawLayerOrYear);
      ({ z, x, y } = validateTileCoords(req.params.z, req.params.x, req.params.y));
    } catch (err: any) {
      if (err instanceof GoogleApiValidationError) {
        return res.status(400).json({ error: safeErrorMessage(err, { status: 400 }) });
      }
      return res.status(400).json({ error: 'Invalid Earth Engine tile parameters.' });
    }

    const creds = resolveEarthEngineCredentials();
    if (!creds) {
      return res.status(503).json({
        error: 'Google Earth Engine unconfigured on server',
        configured: false,
        message: 'Server-side GEE OAuth2 Service Account not configured. Please supply EE_SERVICE_ACCOUNT JSON and GCP project ID (EE_PROJECT_ID or GOOGLE_CLOUD_PROJECT) in .env.'
      });
    }

    const layerAsset = resolveEarthEngineLayerAsset(resolvedLayerId);
    if (!layerAsset) {
      return res.status(400).json({
        error: `Unsupported Earth Engine layer: ${resolvedLayerId}`,
      });
    }

    try {
      const accessToken = await getEarthEngineAccessToken(creds);
      const mapId = await getOrCreateEarthEngineMapId(creds, layerAsset, accessToken);
      const eeUrl = buildEarthEngineTileUrl({
        projectId: creds.projectId,
        mapId,
        z,
        x,
        y,
      });
      const imgRes = await fetch(eeUrl, {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(EE_UPSTREAM_TIMEOUT_MS),
      });
      if (!imgRes.ok) throw new Error(`EE API returned HTTP ${imgRes.status}`);

      const arrayBuffer = await imgRes.arrayBuffer();
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.send(Buffer.from(arrayBuffer));
    } catch (err: any) {
      console.error('Earth Engine tile proxy error:', err instanceof Error ? err.message : 'unknown error');
      sendSafeError(res, err);
    }
  };
}
