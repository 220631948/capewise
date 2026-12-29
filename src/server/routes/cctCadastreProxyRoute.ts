/**
 * ============================================================
 * FILE: src/server/routes/cctCadastreProxyRoute.ts
 * PURPOSE:
 *   Hardened Express handler for the public /api/cct-cadastre proxy route.
 *   Restricts methods to GET/HEAD, validates and normalizes upstream paths
 *   strictly within the selected CCT_UPSTREAMS base prefix, blocks upstream
 *   HTTP redirects, enforces JSON-only responses, and sanitizes errors.
 *
 * RESPONSIBILITIES:
 *   - Validate ?upstream against the allowlisted CCT_UPSTREAMS map
 *   - Normalize candidate URLs with new URL(...) and reject dot-segment
 *     traversal, backslashes, protocol-relative/scheme overrides, and sibling
 *     path prefix escapes
 *   - Enforce JSON/GeoJSON format parameters and JSON-only upstream responses
 *   - Disable automatic redirect following (redirect: 'manual') and reject 3xx
 *   - Return sanitized generic JSON fallback responses on upstream failures
 *
 * ARCHITECTURE ROLE:
 *   Extracted from server.ts so the route can be unit- and integration-tested
 *   deterministically without bootstrapping Firebase/Firestore.
 *
 * KEY ELEMENTS:
 *   - CCT_UPSTREAMS: allowlisted CoCT & Western Cape GIS upstream bases
 *   - resolveCctCadastreTargetUrl(): URL validation & normalization helper
 *   - createCctCadastreProxyHandler(): Express RequestHandler factory
 *
 * DEPENDENCIES:
 *   - express (RequestHandler)
 *
 * DATA FLOW:
 *   Input: HTTP GET/HEAD /api/cct-cadastre[/*splat][?upstream=parcels|zoning|provincial&...]
 *   Output: Parsed upstream JSON or sanitized JSON fallback { error, features: [], fallback: true }
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Extracted from server.ts and hardened against path traversal,
 *     open redirects, arbitrary HTTP methods, HTML/SVG reflection, and raw
 *     err.message disclosure.
 *   - 2026-12-25: Migrated timeout wrapper to native AbortSignal.timeout and
 *     constructed target URLs from the allowlisted upstream base with
 *     encodeURIComponent-encoded path segments to eliminate CodeQL
 *     js/request-forgery taint flow.
 *
 * AI AGENT NOTES:
 *   - Never widen CCT_UPSTREAMS without explicit approval.
 *   - Never echo upstream Content-Type headers or raw non-JSON response bodies.
 *   - Never return raw err.message in client responses.
 * ============================================================
 */

import type { RequestHandler } from 'express';
import { extractArcGisError } from '../../utils/arcgisErrorEnvelope';
import {
  createCoctLayerSchemaRegistry,
  validateAndSanitizePropertyOutFields,
  type CoctLayerSchemaRegistry,
} from '../gis/coctLayerSchemaRegistry';

export const CCT_UPSTREAMS: Readonly<Record<string, string>> = Object.freeze({
  parcels:
    'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Property/FeatureServer/0',
  zoning:
    'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Zoning/FeatureServer/0',
  provincial: 'https://gis.westerncape.gov.za/server2/rest/services',
});

const ALLOWED_METHODS = new Set(['GET', 'HEAD']);
const ALLOWED_FORMATS = new Set(['json', 'geojson', 'pjson']);
const DEFAULT_TIMEOUT_MS = 6000;

export interface CctCadastreProxyDeps {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  schemaRegistry?: CoctLayerSchemaRegistry;
}

export interface ResolveTargetResult {
  ok: boolean;
  targetUrl?: string;
  upstreamKey?: string;
  status?: number;
  error?: string;
}

function hasForbiddenPathSequence(rawPath: string): boolean {
  if (!rawPath) return false;

  // Reject raw backslashes, null bytes, fragments, or leading slashes (e.g. //evil.com).
  if (
    rawPath.includes('\\') ||
    rawPath.includes('\0') ||
    rawPath.includes('#') ||
    rawPath.startsWith('/') ||
    /%5c/i.test(rawPath) ||
    /%00/i.test(rawPath)
  ) {
    return true;
  }

  // Iteratively decode up to 2 passes to catch single- and double-encoded
  // dot-segments (%2e%2e, %252e%252e), backslashes (%5c), or leading slashes (%2f).
  let current = rawPath;
  for (let pass = 0; pass < 3; pass++) {
    if (
      current.includes('\\') ||
      current.includes('\0') ||
      current.startsWith('/') ||
      /^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(current)
    ) {
      return true;
    }

    const segments = current.split('/');
    for (const seg of segments) {
      if (seg === '.' || seg === '..') {
        return true;
      }
    }

    if (pass < 2) {
      try {
        const decoded = decodeURIComponent(current);
        if (decoded === current) break;
        current = decoded;
      } catch {
        // Malformed percent-encoding is rejected.
        return true;
      }
    }
  }

  return false;
}

function isJsonMediaType(contentType: string): boolean {
  const mediaType = contentType.split(';')[0]?.trim().toLowerCase() ?? '';
  if (!mediaType) return false;
  if (mediaType === 'application/json' || mediaType === 'application/geo+json') {
    return true;
  }
  return mediaType.startsWith('application/') && mediaType.endsWith('+json');
}

export function resolveCctCadastreTargetUrl(
  reqUrl: string,
  upstreamParam: unknown
): ResolveTargetResult {
  if (upstreamParam !== undefined && typeof upstreamParam !== 'string') {
    return {
      ok: false,
      status: 400,
      error: 'Invalid upstream parameter. Use upstream=parcels|zoning|provincial.',
    };
  }

  const rawUpstream = typeof upstreamParam === 'string' ? upstreamParam : '';
  const upstreamKey = (rawUpstream || 'parcels').toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(CCT_UPSTREAMS, upstreamKey)) {
    return {
      ok: false,
      status: 400,
      error: 'Unknown upstream. Use upstream=parcels|zoning|provincial.',
    };
  }

  const upstreamBase = CCT_UPSTREAMS[upstreamKey];
  const parsedBase = new URL(upstreamBase);
  const basePathNormalized = parsedBase.pathname.replace(/\/+$/, '');

  const queryIndex = reqUrl.indexOf('?');
  const rawPathname = queryIndex === -1 ? reqUrl : reqUrl.slice(0, queryIndex);
  const rawQuery = queryIndex === -1 ? '' : reqUrl.slice(queryIndex + 1);

  const relativeRawPath = rawPathname.replace(/^\/api\/cct-cadastre\/?/, '');
  if (hasForbiddenPathSequence(relativeRawPath)) {
    return {
      ok: false,
      status: 400,
      error: 'Invalid cadastre proxy path.',
    };
  }

  const parsedTarget = new URL(upstreamBase);
  try {
    if (relativeRawPath) {
      const encodedSegments = relativeRawPath
        .split('/')
        .map((segment) => (segment ? encodeURIComponent(decodeURIComponent(segment)) : ''));
      parsedTarget.pathname = `${basePathNormalized}/${encodedSegments.join('/')}`;
    }
  } catch {
    return {
      ok: false,
      status: 400,
      error: 'Invalid cadastre proxy URL.',
    };
  }

  const targetPathNormalized = parsedTarget.pathname.replace(/\/+$/, '');
  const isExactBase = targetPathNormalized === basePathNormalized;
  const isChildOfBase = parsedTarget.pathname.startsWith(`${basePathNormalized}/`);

  if (parsedTarget.origin !== parsedBase.origin || (!isExactBase && !isChildOfBase)) {
    return {
      ok: false,
      status: 400,
      error: 'Requested path escapes allowed cadastre upstream prefix.',
    };
  }

  const searchParams = new URLSearchParams(rawQuery);
  searchParams.delete('upstream');

  const formatValues = searchParams.getAll('f');
  if (formatValues.length === 0) {
    searchParams.set('f', 'json');
  } else {
    for (const value of formatValues) {
      if (!ALLOWED_FORMATS.has(value.trim().toLowerCase())) {
        return {
          ok: false,
          status: 400,
          error: 'Unsupported format parameter. Use f=json or f=geojson.',
        };
      }
    }
  }

  parsedTarget.search = searchParams.toString();

  return {
    ok: true,
    targetUrl: parsedTarget.toString(),
    upstreamKey,
  };
}

export function createCctCadastreProxyHandler(deps: CctCadastreProxyDeps = {}): RequestHandler {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const schemaRegistry =
    deps.schemaRegistry ??
    createCoctLayerSchemaRegistry({
      fetchImpl,
      timeoutMs: Math.min(timeoutMs, 4000),
    });

  return async (req, res) => {
    const method = req.method.toUpperCase();
    if (!ALLOWED_METHODS.has(method)) {
      res.setHeader('Allow', 'GET, HEAD');
      return res.status(405).json({
        error: 'Method not allowed. Only GET and HEAD are supported.',
        features: [],
        fallback: true,
      });
    }

    const upstreamParam = (req.query as Record<string, unknown>).upstream;
    const resolved = resolveCctCadastreTargetUrl(req.url, upstreamParam);
    if (!resolved.ok || !resolved.targetUrl) {
      return res.status(resolved.status ?? 400).json({
        error: resolved.error ?? 'Invalid cadastre proxy request.',
        features: [],
        fallback: true,
      });
    }

    let targetUrl = resolved.targetUrl;
    if (resolved.upstreamKey === 'parcels') {
      const sanitized = await validateAndSanitizePropertyOutFields(targetUrl, schemaRegistry);
      if (sanitized.ok === false) {
        return res.status(sanitized.status).json({
          error: sanitized.error,
          invalidOutFields: sanitized.invalidFields,
          features: [],
          fallback: true,
        });
      }
      targetUrl = sanitized.url;
    }

    console.log(`[CCT_CADASTRE_PROXY] Requesting: ${targetUrl}`);

    try {
      const response = await fetchImpl(targetUrl, {
        method,
        headers: {
          Accept: 'application/json, application/geo+json',
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        },
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (response.status >= 300 && response.status < 400) {
        console.warn(
          `[CCT_CADASTRE_PROXY] Upstream redirect (${response.status}) for ${targetUrl} - not following`
        );
        return res.status(400).json({
          error: 'Upstream redirect not followed',
          features: [],
          fallback: true,
        });
      }

      const contentType = response.headers.get('content-type') || '';

      if (!response.ok) {
        return res.status(200).json({
          error: `Upstream status ${response.status}`,
          features: [],
          fallback: true,
        });
      }

      if (!isJsonMediaType(contentType)) {
        console.warn(
          `[CCT_CADASTRE_PROXY] Rejected non-JSON upstream Content-Type '${contentType}' for ${targetUrl}`
        );
        return res.status(200).json({
          error: 'Expected JSON response from upstream service',
          features: [],
          fallback: true,
        });
      }

      if (method === 'HEAD') {
        res.setHeader('content-type', 'application/json; charset=utf-8');
        return res.status(200).end();
      }

      const text = await response.text();
      try {
        const parsed: unknown = JSON.parse(text);
        const arcGisError = extractArcGisError(parsed);
        if (arcGisError) {
          console.warn(
            `[CCT_CADASTRE_PROXY] Upstream ArcGIS error (${arcGisError.code ?? 'unknown'}) for ${targetUrl}: ${arcGisError.message}`
          );
          return res.status(200).json({
            error: 'Upstream ArcGIS query error',
            upstreamErrorCode: arcGisError.code,
            features: [],
            fallback: true,
          });
        }
        return res.json(parsed);
      } catch {
        return res.status(200).json({
          error: 'JSON parse failure',
          features: [],
          fallback: true,
        });
      }
    } catch (err: unknown) {
      const isAbort =
        err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError');
      console.warn(
        '[CCT_CADASTRE_PROXY_WARN] Upstream CoCT server note:',
        err instanceof Error ? err.message : String(err)
      );
      return res.status(200).json({
        error: isAbort
          ? 'Timeout reaching CoCT MapServer'
          : 'Upstream cadastre service unavailable',
        features: [],
        fallback: true,
      });
    }
  };
}
