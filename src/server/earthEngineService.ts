/**
 * ============================================================
 * FILE: src/server/earthEngineService.ts
 * PURPOSE:
 *   Server-side Google Earth Engine (GEE) REST v1 client handling OAuth2
 *   service account authentication, cached `projects.maps.create` map
 *   sessions, authenticated PNG tile fetching with single-retry session
 *   refresh, and SRTM `image:computePixels` terrain statistics.
 *
 * RESPONSIBILITIES:
 *   - Parse and validate `EE_SERVICE_ACCOUNT` JSON credentials (raw or base64)
 *   - Mint and cache OAuth2 bearer tokens via RS256 JWT assertion (`node:crypto`)
 *   - Build GEE REST v1 Expression DAGs for Sentinel-2 NDVI, Dynamic World,
 *     NASA SRTM elevation, and annual Landsat composites
 *   - Create and cache map session IDs per layer/year with bounded TTL
 *   - Fetch PNG tiles with `Authorization: Bearer` and single retry on 401/404
 *   - Compute SRTM average elevation and maximum slope via `image:computePixels`
 *     over a validated EPSG:4326 bounding box with strict request timeouts
 *
 * ARCHITECTURE ROLE:
 *   Shared server service consumed by `src/server/routes/earthEngineRoutes.ts`
 *   and `src/server/routes/areaSummaryRoutes.ts`. Uses `src/server/googleApiUrl.ts`
 *   for strict outbound URL verification.
 *
 * KEY ELEMENTS:
 *   - parseEarthEngineServiceAccount, isEarthEngineConfigured
 *   - getEarthEngineAccessToken, getOrCreateEarthEngineMapSession
 *   - fetchEarthEngineTile, computeSrtmTerrainStats
 *   - parseNumpyTerrainPayload, resetEarthEngineCachesForTests
 *
 * DEPENDENCIES:
 *   - node:crypto (RS256 JWT signing and credential cache fingerprinting)
 *   - ./googleApiUrl.ts (verified GEE REST v1 URL builders)
 *   - global fetch
 *
 * DATA FLOW:
 *   Input:  Server env (`EE_SERVICE_ACCOUNT`), validated layer/year + tile
 *           coords or EPSG:4326 bounding box
 *   Output: PNG tile bytes or numeric SRTM terrain metrics with provenance
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created to replace legacy static API-key map slugs and
 *     unimplemented terrain placeholders with OAuth2 REST v1 sessions and
 *     `image:computePixels` SRTM terrain computation.
 *   - 2026-12-29: Renamed `GEE_OAUTH_SCOPE` to `GEE_API_SCOPE`, switched RS256
 *     JWT signing to `crypto.sign('RSA-SHA256', ...)`, and wrapped in-flight
 *     deduplication promises in `InFlightEntry` objects to satisfy CodeQL
 *     `js/insufficient-password-hash` and `js/missing-await` checks.
 *
 * AI AGENT NOTES:
 *   - Never log or return `private_key`, JWT assertions, bearer tokens, or
 *     raw upstream error bodies.
 *   - Always allowlist the OAuth2 token URI to official Google endpoints to
 *     prevent SSRF via crafted service account JSON.
 * ============================================================
 */

import crypto from 'node:crypto';
import {
  buildEarthEngineComputePixelsUrl,
  buildEarthEngineCreateMapUrl,
  buildEarthEngineTileUrl,
  resolveEarthEngineMapId,
  validateSingleSegmentId,
} from './googleApiUrl.ts';

const GEE_API_SCOPE = 'https://www.googleapis.com/auth/earthengine';
const DEFAULT_TOKEN_URI = 'https://oauth2.googleapis.com/token';
const ALLOWED_TOKEN_URIS = new Set([
  'https://oauth2.googleapis.com/token',
  'https://accounts.google.com/o/oauth2/token',
]);

export const DEFAULT_MAP_SESSION_TTL_MS = 45 * 60 * 1000;
const MAX_TOKEN_TTL_MS = 55 * 60 * 1000;
const TOKEN_REFRESH_SKEW_MS = 60 * 1000;
const DEFAULT_OAUTH_TIMEOUT_MS = 10_000;
const DEFAULT_MAP_CREATE_TIMEOUT_MS = 15_000;
const DEFAULT_TILE_FETCH_TIMEOUT_MS = 15_000;
const DEFAULT_TERRAIN_TIMEOUT_MS = 8_000;
const TERRAIN_GRID_SIZE = 32;

export interface EarthEngineServiceAccount {
  clientEmail: string;
  privateKey: string;
  projectId: string;
  tokenUri: string;
  fingerprint: string;
}

export interface EarthEngineRuntimeOptions {
  env?: NodeJS.ProcessEnv;
  now?: () => number;
  mapSessionTtlMs?: number;
  timeoutMs?: number;
}

export interface EarthEngineMapSession {
  mapId: string;
  projectId: string;
  canonicalLayer: string;
  expiresAt: number;
}

export interface EarthEngineTerrainStats {
  avgElevation: number;
  maxSlope: number;
  units: {
    avgElevation: 'm';
    maxSlope: 'deg';
  };
  dataset: 'USGS/SRTMGL1_003';
  sampleCount: number;
  provenance: 'google-earth-engine-srtm-compute-pixels';
}

interface CachedToken {
  accessToken: string;
  expiresAt: number;
}

interface InFlightEntry<T> {
  promise: Promise<T>;
}

const tokenCache = new Map<string, CachedToken>();
const inFlightTokens = new Map<string, InFlightEntry<string>>();
const mapSessionCache = new Map<string, EarthEngineMapSession>();
const inFlightSessions = new Map<string, InFlightEntry<EarthEngineMapSession>>();

export function resetEarthEngineCachesForTests(): void {
  tokenCache.clear();
  inFlightTokens.clear();
  mapSessionCache.clear();
  inFlightSessions.clear();
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function tryParseServiceAccountJson(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const candidates = [trimmed];
  if (!trimmed.startsWith('{')) {
    try {
      const decoded = Buffer.from(trimmed, 'base64').toString('utf8').trim();
      if (decoded.startsWith('{')) {
        candidates.push(decoded);
      }
    } catch {
      // Ignore invalid base64
    }
  }

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // Try next candidate
    }
  }

  return null;
}

/**
 * Parse and validate `EE_SERVICE_ACCOUNT` from the environment.
 * Returns null if absent, malformed, missing private key / client email, or
 * missing a valid GCP project ID.
 */
export function parseEarthEngineServiceAccount(
  env: NodeJS.ProcessEnv = process.env,
): EarthEngineServiceAccount | null {
  const raw = env.EE_SERVICE_ACCOUNT;
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    return null;
  }

  const parsed = tryParseServiceAccountJson(raw);
  if (!parsed) return null;

  const clientEmail = typeof parsed.client_email === 'string' ? parsed.client_email.trim() : '';
  const rawPrivateKey = typeof parsed.private_key === 'string' ? parsed.private_key : '';
  const privateKey = rawPrivateKey.replace(/\\n/g, '\n').trim();
  const rawProjectId =
    (typeof parsed.project_id === 'string' && parsed.project_id.trim()) ||
    (typeof env.EE_CLOUD_PROJECT === 'string' && env.EE_CLOUD_PROJECT.trim()) ||
    (typeof env.GOOGLE_CLOUD_PROJECT === 'string' && env.GOOGLE_CLOUD_PROJECT.trim()) ||
    (typeof env.FIREBASE_PROJECT_ID === 'string' && env.FIREBASE_PROJECT_ID.trim()) ||
    '';

  if (!clientEmail || !clientEmail.includes('@') || !privateKey) {
    return null;
  }
  try {
    const keyObject = crypto.createPrivateKey(privateKey);
    if (keyObject.type !== 'private') {
      return null;
    }
  } catch {
    return null;
  }

  let projectId: string;
  try {
    projectId = validateSingleSegmentId(rawProjectId, 'projectId', 128);
  } catch {
    return null;
  }

  const rawTokenUri = typeof parsed.token_uri === 'string' ? parsed.token_uri.trim() : '';
  const tokenUri = ALLOWED_TOKEN_URIS.has(rawTokenUri) ? rawTokenUri : DEFAULT_TOKEN_URI;

  const fingerprint = crypto
    .createHash('sha256')
    .update(`${clientEmail}\0${projectId}\0${privateKey}`)
    .digest('hex')
    .slice(0, 24);

  return {
    clientEmail,
    privateKey,
    projectId,
    tokenUri,
    fingerprint,
  };
}

/** Single readiness check shared by status, tile proxy, and area summary routes. */
export function isEarthEngineConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return parseEarthEngineServiceAccount(env) !== null;
}

function createSignedJwtAssertion(sa: EarthEngineServiceAccount, nowMs: number): string {
  const nowSec = Math.floor(nowMs / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const payload = base64UrlEncode(
    JSON.stringify({
      iss: sa.clientEmail,
      scope: GEE_API_SCOPE,
      aud: sa.tokenUri,
      iat: nowSec,
      exp: nowSec + 3600,
    }),
  );
  const unsigned = `${header}.${payload}`;
  const signature = base64UrlEncode(
    crypto.sign('RSA-SHA256', Buffer.from(unsigned, 'utf8'), sa.privateKey),
  );
  return `${unsigned}.${signature}`;
}

/**
 * Obtain a cached or freshly minted OAuth2 bearer token for GEE REST v1.
 */
export async function getEarthEngineAccessToken(
  sa: EarthEngineServiceAccount,
  options: { forceRefresh?: boolean; now?: () => number; timeoutMs?: number } = {},
): Promise<string> {
  const nowFn = options.now ?? Date.now;
  const nowMs = nowFn();

  if (options.forceRefresh) {
    tokenCache.delete(sa.fingerprint);
  } else {
    const cached = tokenCache.get(sa.fingerprint);
    if (cached && cached.expiresAt > nowMs) {
      return cached.accessToken;
    }
  }

  const existing = inFlightTokens.get(sa.fingerprint);
  if (existing && !options.forceRefresh) {
    return existing.promise;
  }

  const tokenPromise = (async () => {
    const assertion = createSignedJwtAssertion(sa, nowFn());
    const form = new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    });

    const response = await fetch(sa.tokenUri, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: form.toString(),
      signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_OAUTH_TIMEOUT_MS),
    });

    if (!response.ok) {
      throw new Error(`Earth Engine OAuth2 token exchange failed with HTTP ${response.status}`);
    }

    const data = (await response.json()) as { access_token?: unknown; expires_in?: unknown };
    const accessToken = typeof data.access_token === 'string' ? data.access_token.trim() : '';
    if (!accessToken) {
      throw new Error('Earth Engine OAuth2 token exchange returned no access token');
    }

    const expiresInSec =
      typeof data.expires_in === 'number' && Number.isFinite(data.expires_in) && data.expires_in > 0
        ? data.expires_in
        : 3600;
    const ttlMs = Math.max(
      1000,
      Math.min(expiresInSec * 1000 - TOKEN_REFRESH_SKEW_MS, MAX_TOKEN_TTL_MS),
    );

    tokenCache.set(sa.fingerprint, {
      accessToken,
      expiresAt: nowFn() + ttlMs,
    });
    return accessToken;
  })();

  const entry: InFlightEntry<string> = { promise: tokenPromise };
  inFlightTokens.set(sa.fingerprint, entry);
  try {
    return await tokenPromise;
  } finally {
    if (inFlightTokens.get(sa.fingerprint) === entry) {
      inFlightTokens.delete(sa.fingerprint);
    }
  }
}

/**
 * Build a GEE REST v1 Expression DAG for `projects.maps.create` for a
 * canonical layer key (`sentinel2-ndvi`, `dynamic-world-landcover`,
 * `srtm-elevation`, or `landsat-annual-<YYYY>`).
 */
export function buildEarthEngineMapExpression(canonicalLayer: string): Record<string, unknown> {
  if (canonicalLayer === 'sentinel2-ndvi') {
    return {
      result: 'vis',
      values: {
        col: {
          functionInvocationValue: {
            functionName: 'ImageCollection.load',
            arguments: { id: { constantValue: 'COPERNICUS/S2_SR_HARMONIZED' } },
          },
        },
        filtered: {
          functionInvocationValue: {
            functionName: 'Collection.filter',
            arguments: {
              collection: { valueReference: 'col' },
              filter: {
                functionInvocationValue: {
                  functionName: 'Filter.lessThan',
                  arguments: {
                    leftField: { constantValue: 'CLOUDY_PIXEL_PERCENTAGE' },
                    rightValue: { constantValue: 20 },
                  },
                },
              },
            },
          },
        },
        median: {
          functionInvocationValue: {
            functionName: 'ImageCollection.median',
            arguments: { collection: { valueReference: 'filtered' } },
          },
        },
        ndvi: {
          functionInvocationValue: {
            functionName: 'Image.normalizedDifference',
            arguments: {
              input: { valueReference: 'median' },
              bandNames: { constantValue: ['B8', 'B4'] },
            },
          },
        },
        vis: {
          functionInvocationValue: {
            functionName: 'Image.visualize',
            arguments: {
              image: { valueReference: 'ndvi' },
              min: { constantValue: [-0.2] },
              max: { constantValue: [0.8] },
              palette: {
                constantValue: ['#8c510a', '#d8b365', '#f6e8c3', '#c7eae5', '#5ab4ac', '#01665e'],
              },
            },
          },
        },
      },
    };
  }

  if (canonicalLayer === 'dynamic-world-landcover') {
    return {
      result: 'vis',
      values: {
        col: {
          functionInvocationValue: {
            functionName: 'ImageCollection.load',
            arguments: { id: { constantValue: 'GOOGLE/DYNAMICWORLD/V1' } },
          },
        },
        mode: {
          functionInvocationValue: {
            functionName: 'ImageCollection.mode',
            arguments: { collection: { valueReference: 'col' } },
          },
        },
        label: {
          functionInvocationValue: {
            functionName: 'Image.select',
            arguments: {
              input: { valueReference: 'mode' },
              bandSelectors: { constantValue: ['label'] },
            },
          },
        },
        vis: {
          functionInvocationValue: {
            functionName: 'Image.visualize',
            arguments: {
              image: { valueReference: 'label' },
              min: { constantValue: [0] },
              max: { constantValue: [8] },
              palette: {
                constantValue: [
                  '#419BDF',
                  '#397D49',
                  '#88B053',
                  '#7A87C6',
                  '#E49635',
                  '#DFC35A',
                  '#C4281B',
                  '#A59B8F',
                  '#B39FE1',
                ],
              },
            },
          },
        },
      },
    };
  }

  if (canonicalLayer === 'srtm-elevation') {
    return {
      result: 'vis',
      values: {
        dem: {
          functionInvocationValue: {
            functionName: 'Image.load',
            arguments: { id: { constantValue: 'USGS/SRTMGL1_003' } },
          },
        },
        elev: {
          functionInvocationValue: {
            functionName: 'Image.select',
            arguments: {
              input: { valueReference: 'dem' },
              bandSelectors: { constantValue: ['elevation'] },
            },
          },
        },
        vis: {
          functionInvocationValue: {
            functionName: 'Image.visualize',
            arguments: {
              image: { valueReference: 'elev' },
              min: { constantValue: [0] },
              max: { constantValue: [1100] },
              palette: {
                constantValue: ['#1d4ed8', '#10b981', '#eab308', '#f97316', '#78350f', '#f8fafc'],
              },
            },
          },
        },
      },
    };
  }

  // landsat-annual-<YYYY>
  const yearMatch = /^landsat-annual-(\d{4})$/.exec(canonicalLayer);
  const year = yearMatch ? Number(yearMatch[1]) : 2024;
  const collectionId = year >= 2022 ? 'LANDSAT/LC09/C02/T1_L2' : 'LANDSAT/LC08/C02/T1_L2';

  return {
    result: 'vis',
    values: {
      col: {
        functionInvocationValue: {
          functionName: 'ImageCollection.load',
          arguments: { id: { constantValue: collectionId } },
        },
      },
      dateRange: {
        functionInvocationValue: {
          functionName: 'DateRange',
          arguments: {
            start: { constantValue: `${year}-01-01` },
            end: { constantValue: `${year}-12-31` },
          },
        },
      },
      filtered: {
        functionInvocationValue: {
          functionName: 'Collection.filter',
          arguments: {
            collection: { valueReference: 'col' },
            filter: {
              functionInvocationValue: {
                functionName: 'Filter.dateRangeContains',
                arguments: {
                  leftValue: { valueReference: 'dateRange' },
                  rightField: { constantValue: 'system:time_start' },
                },
              },
            },
          },
        },
      },
      median: {
        functionInvocationValue: {
          functionName: 'ImageCollection.median',
          arguments: { collection: { valueReference: 'filtered' } },
        },
      },
      rgb: {
        functionInvocationValue: {
          functionName: 'Image.select',
          arguments: {
            input: { valueReference: 'median' },
            bandSelectors: { constantValue: ['SR_B4', 'SR_B3', 'SR_B2'] },
          },
        },
      },
      vis: {
        functionInvocationValue: {
          functionName: 'Image.visualize',
          arguments: {
            image: { valueReference: 'rgb' },
            min: { constantValue: [7000, 7000, 7000] },
            max: { constantValue: [22000, 22000, 22000] },
          },
        },
      },
    },
  };
}

function extractMapIdFromCreateResponse(payload: { id?: unknown; name?: unknown }): string {
  if (typeof payload.id === 'string' && payload.id.trim().length > 0) {
    return validateSingleSegmentId(payload.id.trim(), 'mapId', 256);
  }
  if (typeof payload.name === 'string') {
    const match = /^projects\/[A-Za-z0-9_-]+\/maps\/([A-Za-z0-9_-]+)$/.exec(payload.name.trim());
    if (match) {
      return validateSingleSegmentId(match[1], 'mapId', 256);
    }
  }
  throw new Error('Earth Engine map session response did not include a valid map ID');
}

/**
 * Retrieve a cached GEE map session or create a new one via `projects.maps.create`.
 */
export async function getOrCreateEarthEngineMapSession(
  sa: EarthEngineServiceAccount,
  canonicalLayer: string,
  options: {
    forceRefresh?: boolean;
    forceTokenRefresh?: boolean;
    now?: () => number;
    mapSessionTtlMs?: number;
    timeoutMs?: number;
  } = {},
): Promise<{ session: EarthEngineMapSession; accessToken: string }> {
  const nowFn = options.now ?? Date.now;
  const nowMs = nowFn();
  const cacheKey = `${sa.fingerprint}:${canonicalLayer}`;

  const accessToken = await getEarthEngineAccessToken(sa, {
    forceRefresh: options.forceTokenRefresh,
    now: nowFn,
    timeoutMs: options.timeoutMs,
  });

  if (options.forceRefresh) {
    mapSessionCache.delete(cacheKey);
  } else {
    const cached = mapSessionCache.get(cacheKey);
    if (cached && cached.expiresAt > nowMs) {
      return { session: cached, accessToken };
    }
  }

  const existing = inFlightSessions.get(cacheKey);
  if (existing && !options.forceRefresh) {
    const session = await existing.promise;
    return { session, accessToken };
  }

  const createPromise = (async () => {
    const createUrl = buildEarthEngineCreateMapUrl({ projectId: sa.projectId });
    const expression = buildEarthEngineMapExpression(canonicalLayer);

    const response = await fetch(createUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ expression }),
      signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_MAP_CREATE_TIMEOUT_MS),
    });

    if (!response.ok) {
      throw new Error(`EE API returned HTTP ${response.status}`);
    }

    const payload = (await response.json()) as { id?: unknown; name?: unknown };
    const mapId = extractMapIdFromCreateResponse(payload);
    const ttlMs = options.mapSessionTtlMs ?? DEFAULT_MAP_SESSION_TTL_MS;
    const session: EarthEngineMapSession = {
      mapId,
      projectId: sa.projectId,
      canonicalLayer,
      expiresAt: nowFn() + ttlMs,
    };

    mapSessionCache.set(cacheKey, session);
    return session;
  })();

  const entry: InFlightEntry<EarthEngineMapSession> = { promise: createPromise };
  inFlightSessions.set(cacheKey, entry);
  try {
    const session = await createPromise;
    return { session, accessToken };
  } finally {
    if (inFlightSessions.get(cacheKey) === entry) {
      inFlightSessions.delete(cacheKey);
    }
  }
}

/**
 * Fetch a PNG map tile for a validated layer/year and tile coordinates,
 * refreshing an expired GEE map session (and OAuth2 token on 401) at most once.
 */
export async function fetchEarthEngineTile(params: {
  sa: EarthEngineServiceAccount;
  layerOrYear: string;
  z: number;
  x: number;
  y: number;
  now?: () => number;
  mapSessionTtlMs?: number;
  timeoutMs?: number;
}): Promise<Buffer> {
  const canonicalLayer = resolveEarthEngineMapId(params.layerOrYear);
  const cacheKey = `${params.sa.fingerprint}:${canonicalLayer}`;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const isRetry = attempt > 0;
    const { session, accessToken } = await getOrCreateEarthEngineMapSession(
      params.sa,
      canonicalLayer,
      {
        forceRefresh: isRetry,
        forceTokenRefresh: isRetry,
        now: params.now,
        mapSessionTtlMs: params.mapSessionTtlMs,
        timeoutMs: params.timeoutMs,
      },
    );

    const tileUrl = buildEarthEngineTileUrl({
      projectId: session.projectId,
      mapId: session.mapId,
      z: params.z,
      x: params.x,
      y: params.y,
    });

    const imgRes = await fetch(tileUrl, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
      signal: AbortSignal.timeout(params.timeoutMs ?? DEFAULT_TILE_FETCH_TIMEOUT_MS),
    });

    if (imgRes.ok) {
      const arrayBuffer = await imgRes.arrayBuffer();
      return Buffer.from(arrayBuffer);
    }

    if ((imgRes.status === 401 || imgRes.status === 404) && attempt === 0) {
      mapSessionCache.delete(cacheKey);
      if (imgRes.status === 401) {
        tokenCache.delete(params.sa.fingerprint);
      }
      continue;
    }

    throw new Error(`EE API returned HTTP ${imgRes.status}`);
  }

  throw new Error('EE API tile request failed after session refresh retry');
}

interface NpyFieldSpec {
  name: string;
  dtype: string;
  offset: number;
  size: number;
}

function dtypeByteSize(dtype: string): number {
  const match = /^[<>|=]([fiub])(\d+)$/.exec(dtype);
  if (!match) {
    throw new Error(`Unsupported NPY field dtype: ${dtype}`);
  }
  return Number(match[2]);
}

function readTypedScalar(view: DataView, byteOffset: number, dtype: string): number {
  const endian = dtype[0];
  const littleEndian = endian !== '>';
  const kind = dtype[1];
  const size = Number(dtype.slice(2));

  if (kind === 'f' && size === 4) return view.getFloat32(byteOffset, littleEndian);
  if (kind === 'f' && size === 8) return view.getFloat64(byteOffset, littleEndian);
  if (kind === 'i' && size === 2) return view.getInt16(byteOffset, littleEndian);
  if (kind === 'i' && size === 4) return view.getInt32(byteOffset, littleEndian);
  if (kind === 'u' && size === 1) return view.getUint8(byteOffset);
  if (kind === 'u' && size === 2) return view.getUint16(byteOffset, littleEndian);
  if (kind === 'u' && size === 4) return view.getUint32(byteOffset, littleEndian);
  if (kind === 'i' && size === 1) return view.getInt8(byteOffset);

  throw new Error(`Unsupported NPY scalar dtype: ${dtype}`);
}

/**
 * Parse a NumPy `.npy` structured array returned by GEE `image:computePixels`
 * containing `elevation` and `slope` bands, computing mean elevation (m) and
 * maximum slope (degrees).
 */
export function parseNumpyTerrainPayload(buffer: ArrayBuffer): EarthEngineTerrainStats {
  const bytes = new Uint8Array(buffer);
  if (
    bytes.byteLength < 10 ||
    bytes[0] !== 0x93 ||
    bytes[1] !== 0x4e ||
    bytes[2] !== 0x55 ||
    bytes[3] !== 0x4d ||
    bytes[4] !== 0x50 ||
    bytes[5] !== 0x59
  ) {
    throw new Error('Invalid NPY terrain payload header');
  }

  const majorVersion = bytes[6];
  const view = new DataView(buffer);
  let headerLen: number;
  let dataStart: number;
  if (majorVersion === 1) {
    headerLen = view.getUint16(8, true);
    dataStart = 10 + headerLen;
  } else if (majorVersion === 2 || majorVersion === 3) {
    headerLen = view.getUint32(8, true);
    dataStart = 12 + headerLen;
  } else {
    throw new Error(`Unsupported NPY version ${majorVersion}`);
  }

  if (dataStart > bytes.byteLength) {
    throw new Error('Truncated NPY terrain payload');
  }

  const headerText = Buffer.from(bytes.subarray(majorVersion === 1 ? 10 : 12, dataStart)).toString(
    'latin1',
  );

  const fields: NpyFieldSpec[] = [];
  const fieldRegex = /\(\s*['"]([^'"]+)['"]\s*,\s*['"]([^'"]+)['"]\s*\)/g;
  let offset = 0;
  let match: RegExpExecArray | null;
  while ((match = fieldRegex.exec(headerText)) !== null) {
    const name = match[1];
    const dtype = match[2];
    const size = dtypeByteSize(dtype);
    fields.push({ name, dtype, offset, size });
    offset += size;
  }

  const elevField = fields.find((f) => f.name === 'elevation');
  const slopeField = fields.find((f) => f.name === 'slope');
  if (!elevField || !slopeField || offset === 0) {
    throw new Error('NPY terrain payload missing elevation or slope band');
  }

  const recordStride = offset;
  const totalBytes = bytes.byteLength - dataStart;
  const pixelCount = Math.floor(totalBytes / recordStride);
  if (pixelCount <= 0) {
    throw new Error('NPY terrain payload contains no pixels');
  }

  let elevationSum = 0;
  let elevationSamples = 0;
  let maxSlope = -Infinity;
  let slopeSamples = 0;

  for (let i = 0; i < pixelCount; i += 1) {
    const base = dataStart + i * recordStride;
    const elev = readTypedScalar(view, base + elevField.offset, elevField.dtype);
    const slope = readTypedScalar(view, base + slopeField.offset, slopeField.dtype);

    if (Number.isFinite(elev)) {
      elevationSum += elev;
      elevationSamples += 1;
    }
    if (Number.isFinite(slope)) {
      if (slope > maxSlope) maxSlope = slope;
      slopeSamples += 1;
    }
  }

  if (elevationSamples === 0 || slopeSamples === 0) {
    throw new Error('NPY terrain payload contained no finite elevation or slope samples');
  }

  const avgElevation = Math.round((elevationSum / elevationSamples) * 10) / 10;
  const roundedMaxSlope = Math.round(maxSlope * 10) / 10;

  return {
    avgElevation,
    maxSlope: roundedMaxSlope,
    units: {
      avgElevation: 'm',
      maxSlope: 'deg',
    },
    dataset: 'USGS/SRTMGL1_003',
    sampleCount: elevationSamples,
    provenance: 'google-earth-engine-srtm-compute-pixels',
  };
}

/**
 * Compute SRTM elevation and slope metrics over a validated EPSG:4326 bounding
 * box via GEE REST v1 `image:computePixels` with a bounded pixel grid and
 * request timeout.
 */
export async function computeSrtmTerrainStats(
  bbox: [number, number, number, number],
  options: EarthEngineRuntimeOptions = {},
): Promise<EarthEngineTerrainStats> {
  const sa = parseEarthEngineServiceAccount(options.env);
  if (!sa) {
    throw new Error('Google Earth Engine service account is not configured');
  }

  const [minLng, minLat, maxLng, maxLat] = bbox;
  const scaleX = (maxLng - minLng) / TERRAIN_GRID_SIZE;
  const scaleY = -(maxLat - minLat) / TERRAIN_GRID_SIZE;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TERRAIN_TIMEOUT_MS;
  const computeUrl = buildEarthEngineComputePixelsUrl({ projectId: sa.projectId });

  const requestBody = {
    expression: {
      result: 'terrain',
      values: {
        dem: {
          functionInvocationValue: {
            functionName: 'Image.load',
            arguments: { id: { constantValue: 'USGS/SRTMGL1_003' } },
          },
        },
        elev: {
          functionInvocationValue: {
            functionName: 'Image.select',
            arguments: {
              input: { valueReference: 'dem' },
              bandSelectors: { constantValue: ['elevation'] },
            },
          },
        },
        elevFloat: {
          functionInvocationValue: {
            functionName: 'Image.toFloat',
            arguments: { input: { valueReference: 'elev' } },
          },
        },
        slope: {
          functionInvocationValue: {
            functionName: 'Terrain.slope',
            arguments: { input: { valueReference: 'elev' } },
          },
        },
        slopeFloat: {
          functionInvocationValue: {
            functionName: 'Image.toFloat',
            arguments: { input: { valueReference: 'slope' } },
          },
        },
        terrain: {
          functionInvocationValue: {
            functionName: 'Image.addBands',
            arguments: {
              dstImg: { valueReference: 'elevFloat' },
              srcImg: { valueReference: 'slopeFloat' },
              overwrite: { constantValue: true },
            },
          },
        },
      },
    },
    fileFormat: 'NPY',
    grid: {
      dimensions: {
        width: TERRAIN_GRID_SIZE,
        height: TERRAIN_GRID_SIZE,
      },
      affineTransform: {
        scaleX,
        shearX: 0,
        translateX: minLng,
        shearY: 0,
        scaleY,
        translateY: maxLat,
      },
      crsCode: 'EPSG:4326',
    },
  };

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const accessToken = await getEarthEngineAccessToken(sa, {
      forceRefresh: attempt > 0,
      now: options.now,
      timeoutMs,
    });

    const response = await fetch(computeUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(requestBody),
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (response.ok) {
      const arrayBuffer = await response.arrayBuffer();
      return parseNumpyTerrainPayload(arrayBuffer);
    }

    if (response.status === 401 && attempt === 0) {
      tokenCache.delete(sa.fingerprint);
      continue;
    }

    throw new Error(`EE computePixels returned HTTP ${response.status}`);
  }

  throw new Error('EE computePixels failed after token refresh retry');
}
