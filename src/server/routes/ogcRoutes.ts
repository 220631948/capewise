/**
 * ============================================================
 * FILE: src/server/routes/ogcRoutes.ts
 * PURPOSE:
 *   Authenticated Express route handlers for SSRF-safe OGC service
 *   inspection (POST /api/ogc/inspect) and tile/GeoJSON proxying
 *   (GET /api/ogc/proxy). Built on ProxyLruCache and
 *   SingleFlightProxyCoordinator from src/server/http/proxyCoordinator.ts.
 *
 * RESPONSIBILITIES:
 *   - Validate untrusted URLs with ssrfGuard (private IPv4/IPv6, DNS rebinding,
 *     non-HTTP schemes, redirect re-validation)
 *   - Probe WMS, WMTS, WFS, ArcGIS FeatureServer, XYZ, VectorTile, GeoJSON
 *   - Proxy allowed image, vector-tile, XML, and GeoJSON payloads with
 *     per-tenant rate limits, tenant-scoped caching, and byte caps
 *   - Enforce tenant isolation when proxying a registered external layerId
 *
 * ARCHITECTURE ROLE:
 *   Mounted in server.ts behind rate limiters and requireAuth().
 *
 * KEY ELEMENTS:
 *   - createOgcInspectHandler, createOgcProxyHandler
 *   - OGC_ALLOWED_MEDIA_TYPES, TenantSlidingWindowLimiter
 *
 * DEPENDENCIES:
 *   - express (types only)
 *   - ../authGuard.ts (AuthedRequest)
 *   - ../http/proxyCoordinator.ts (ProxyLruCache, SingleFlightProxyCoordinator, parseMediaType)
 *   - ../ogc/ssrfGuard.ts
 *   - ../ogc/ogcCapabilities.ts
 * ============================================================
 */

import type { Request, RequestHandler, Response } from 'express';
import type { AuthedRequest } from '../authGuard.ts';
import {
  ProxyLruCache,
  SingleFlightProxyCoordinator,
  parseMediaType,
} from '../http/proxyCoordinator.ts';
import {
  defaultLookupAll,
  resolveAndValidateOgcHost,
  safeFetchWithSsrfGuard,
  validateOgcTargetUrl,
  type DnsLookupAllFn,
  type FetchImplFn,
} from '../ogc/ssrfGuard.ts';
import {
  classifyDirectTileOrGeoJsonUrl,
  normalizeFeatureServerQueryUrl,
  parseFeatureServerMetadata,
  parseWfsCapabilitiesXml,
  parseWmsCapabilitiesXml,
  parseWmtsCapabilitiesXml,
  type OgcInspectResult,
} from '../ogc/ogcCapabilities.ts';

export const OGC_ALLOWED_MEDIA_TYPES: ReadonlySet<string> = new Set([
  // Raster tile / WMS / WMTS images
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'image/tiff',
  // Vector tiles (MVT / PBF)
  'application/vnd.mapbox-vector-tile',
  'application/x-protobuf',
  'application/protobuf',
  // OGC XML capabilities / exceptions
  'application/xml',
  'text/xml',
  'application/vnd.ogc.wms_xml',
  'application/vnd.ogc.se_xml',
  // GeoJSON / ArcGIS FeatureServer JSON
  'application/json',
  'application/geo+json',
  'application/vnd.geo+json',
]);

const OGC_PROXY_SANDBOX_CSP = "default-src 'none'; sandbox";
export const DEFAULT_OGC_PROXY_MAX_BYTES = 10 * 1024 * 1024; // 10 MiB
export const DEFAULT_OGC_INSPECT_MAX_BYTES = 5 * 1024 * 1024; // 5 MiB

export class TenantSlidingWindowLimiter {
  private readonly buckets = new Map<string, number[]>();
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly now: () => number;

  constructor(options: { maxRequests?: number; windowMs?: number; now?: () => number } = {}) {
    this.maxRequests = options.maxRequests ?? 180;
    this.windowMs = options.windowMs ?? 60_000;
    this.now = options.now ?? Date.now;
  }

  consume(tenantKey: string): { allowed: true; remaining: number } | { allowed: false; retryAfterSec: number } {
    const current = this.now();
    const cutoff = current - this.windowMs;
    const existing = this.buckets.get(tenantKey) ?? [];
    const active = existing.filter((ts) => ts > cutoff);

    if (active.length >= this.maxRequests) {
      const oldest = active[0] ?? current;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + this.windowMs - current) / 1000));
      this.buckets.set(tenantKey, active);
      return { allowed: false, retryAfterSec };
    }

    active.push(current);
    this.buckets.set(tenantKey, active);

    // Opportunistic bound so map never grows unbounded across many ephemeral tenants
    if (this.buckets.size > 5000) {
      for (const [key, timestamps] of this.buckets) {
        if (timestamps.length === 0 || timestamps[timestamps.length - 1] <= cutoff) {
          this.buckets.delete(key);
        }
      }
    }

    return { allowed: true, remaining: Math.max(0, this.maxRequests - active.length) };
  }
}

export interface OgcInspectHandlerDeps {
  lookupAll?: DnsLookupAllFn;
  fetchImpl?: FetchImplFn;
  timeoutMs?: number;
  maxBytes?: number;
  tenantLimiter?: TenantSlidingWindowLimiter;
}

function appendQueryParams(baseUrl: string, params: Record<string, string>): string {
  const parsed = new URL(baseUrl);
  for (const [k, v] of Object.entries(params)) {
    parsed.searchParams.set(k, v);
  }
  return parsed.toString();
}

function tryParseAnyOgcXml(
  xml: string,
  baseUrl: string,
  requiresProxy: boolean,
): OgcInspectResult | null {
  return (
    parseWmsCapabilitiesXml(xml, baseUrl, requiresProxy) ??
    parseWmtsCapabilitiesXml(xml, baseUrl, requiresProxy) ??
    parseWfsCapabilitiesXml(xml, baseUrl, requiresProxy)
  );
}

function resolveTenantScopeKey(req: Request): string {
  const authReq = req as Partial<AuthedRequest>;
  const tenantId = authReq.auth?.identity?.tenantId;
  const uid = authReq.auth?.identity?.uid;
  if (typeof tenantId === 'string' && tenantId.trim()) return `tenant:${tenantId.trim()}`;
  if (typeof uid === 'string' && uid.trim()) return `user:${uid.trim()}`;
  return `ip:${req.ip || 'unknown'}`;
}

export function createOgcInspectHandler(deps: OgcInspectHandlerDeps = {}): RequestHandler {
  const {
    lookupAll = defaultLookupAll,
    fetchImpl = fetch,
    timeoutMs = 10_000,
    maxBytes = DEFAULT_OGC_INSPECT_MAX_BYTES,
    tenantLimiter = new TenantSlidingWindowLimiter({ maxRequests: 60, windowMs: 60_000 }),
  } = deps;

  return async (req: Request, res: Response): Promise<void> => {
    const tenantKey = resolveTenantScopeKey(req);
    const rateCheck = tenantLimiter.consume(tenantKey);
    if (rateCheck.allowed === false) {
      res.setHeader('Retry-After', String(rateCheck.retryAfterSec));
      res.status(429).json({
        error: 'Too many OGC inspection requests for this workspace',
        code: 'RATE_LIMITED',
      });
      return;
    }

    const body = req.body as Record<string, unknown> | undefined;
    const rawUrl = typeof body?.url === 'string' ? body.url.trim() : '';

    const urlValidation = validateOgcTargetUrl(rawUrl);
    if (urlValidation.ok === false) {
      res.status(urlValidation.status).json({
        error: urlValidation.error,
        code: urlValidation.code,
      });
      return;
    }

    // Validate DNS immediately so even direct tile template URLs cannot target private IPs
    const dnsCheck = await resolveAndValidateOgcHost(urlValidation.parsedUrl.hostname, lookupAll);
    if (dnsCheck.ok === false) {
      res.status(dnsCheck.status).json({
        error: dnsCheck.error,
        code: dnsCheck.code,
      });
      return;
    }

    const normalizedUrl = urlValidation.parsedUrl.toString();

    // 1. Direct XYZ / VectorTile / GeoJSON URLs
    const directClassified = classifyDirectTileOrGeoJsonUrl(normalizedUrl);
    if (directClassified) {
      if (directClassified.serviceType === 'GeoJSON') {
        const probe = await safeFetchWithSsrfGuard(normalizedUrl, {
          method: 'HEAD',
          timeoutMs,
          maxBytes,
          lookupAll,
          fetchImpl,
        });
        if (probe.ok === true) {
          directClassified.requiresProxy = !probe.corsHeader;
        } else if (probe.ok === false && (probe.status === 403 || probe.status === 400)) {
          res.status(probe.status).json({ error: probe.error, code: probe.code });
          return;
        }
      }
      res.status(200).json(directClassified);
      return;
    }

    // 2. ArcGIS FeatureServer metadata probe
    if (urlValidation.parsedUrl.pathname.toLowerCase().includes('/featureserver')) {
      const metadataUrlObj = new URL(normalizedUrl);
      metadataUrlObj.pathname = metadataUrlObj.pathname.replace(/\/query\/?$/i, '');
      metadataUrlObj.search = '?f=json';

      const probe = await safeFetchWithSsrfGuard(metadataUrlObj.toString(), {
        timeoutMs,
        maxBytes,
        lookupAll,
        fetchImpl,
        headers: { Accept: 'application/json' },
      });

      if (probe.ok === false) {
        if (probe.status === 403 || probe.status === 400) {
          res.status(probe.status).json({ error: probe.error, code: probe.code });
          return;
        }
        res.status(probe.status).json({ error: probe.error, code: probe.code });
        return;
      }

      const requiresProxy = !probe.corsHeader;
      try {
        const parsedJson = JSON.parse(probe.body.toString('utf8')) as unknown;
        const fsResult = parseFeatureServerMetadata(parsedJson, normalizedUrl, requiresProxy);
        if (fsResult) {
          res.status(200).json(fsResult);
          return;
        }
      } catch {
        // Fall through to normalized default FeatureServer layer 0
      }

      res.status(200).json({
        serviceType: 'FeatureServer',
        url: normalizedUrl.split('?')[0],
        title: 'ArcGIS FeatureServer',
        version: null,
        layers: [
          {
            id: '0',
            name: 'Layer 0',
            title: 'Layer 0',
            abstract: null,
            styles: [],
            crs: ['EPSG:4326'],
            tileMatrixSets: [],
            formats: ['application/geo+json'],
            queryUrl: normalizeFeatureServerQueryUrl(normalizedUrl, '0'),
          },
        ],
        requiresProxy,
      } satisfies OgcInspectResult);
      return;
    }

    // 3. OGC GetCapabilities probe order (WMS -> WMTS -> WFS, respecting explicit service param)
    const explicitService = (urlValidation.parsedUrl.searchParams.get('service') || '').toUpperCase();
    const probeOrder: Array<'WMS' | 'WMTS' | 'WFS'> =
      explicitService === 'WMTS'
        ? ['WMTS', 'WMS', 'WFS']
        : explicitService === 'WFS'
          ? ['WFS', 'WMS', 'WMTS']
          : ['WMS', 'WMTS', 'WFS'];

    let lastErrorStatus: 400 | 403 | 413 | 502 | 504 | null = null;
    let lastErrorCode = 'UNSUPPORTED_SERVICE';
    let lastErrorMessage = 'No supported WMS, WMTS, WFS, or FeatureServer endpoint detected at this URL';

    for (const service of probeOrder) {
      const capUrl = appendQueryParams(normalizedUrl, {
        service,
        request: 'GetCapabilities',
      });

      const probe = await safeFetchWithSsrfGuard(capUrl, {
        timeoutMs,
        maxBytes,
        lookupAll,
        fetchImpl,
        headers: { Accept: 'application/xml, text/xml, application/json, */*' },
      });

      if (probe.ok === false) {
        if (probe.status === 403 || probe.status === 400) {
          res.status(probe.status).json({ error: probe.error, code: probe.code });
          return;
        }
        lastErrorStatus = probe.status;
        lastErrorCode = probe.code;
        lastErrorMessage = probe.error;
        continue;
      }

      if (probe.status >= 200 && probe.status < 300) {
        const text = probe.body.toString('utf8');
        const requiresProxy = !probe.corsHeader;
        const parsed = tryParseAnyOgcXml(text, normalizedUrl, requiresProxy);
        if (parsed) {
          res.status(200).json(parsed);
          return;
        }
      }
    }

    const status = lastErrorStatus === 504 ? 504 : 422;
    res.status(status).json({
      error: lastErrorMessage,
      code: lastErrorCode,
    });
  };
}

export interface OgcLayerOwnershipRecord {
  tenantId: string | null;
  ownerUid: string | null;
}

export type LookupExternalLayerOwnerFn = (
  layerId: string,
) => Promise<OgcLayerOwnershipRecord | null>;

export interface OgcProxyHandlerDeps {
  cache?: ProxyLruCache;
  coordinator?: SingleFlightProxyCoordinator<OgcProxyOutcome>;
  lookupAll?: DnsLookupAllFn;
  fetchImpl?: FetchImplFn;
  timeoutMs?: number;
  maxBytes?: number;
  tenantLimiter?: TenantSlidingWindowLimiter;
  lookupLayerOwner?: LookupExternalLayerOwnerFn;
}

export type OgcProxyOutcome =
  | {
      kind: 'ok';
      contentType: string;
      cacheControl: string | null;
      expires: string | null;
      body: Buffer;
    }
  | {
      kind: 'error';
      status: number;
      code: string;
      error: string;
    }
  | { kind: 'aborted' }
  | { kind: 'retry' };

function sendOgcProxyOutcome(
  res: Response,
  outcome: OgcProxyOutcome,
  clientSignal: AbortSignal,
): void {
  if (clientSignal.aborted || res.writableEnded) return;

  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', OGC_PROXY_SANDBOX_CSP);

  if (outcome.kind === 'aborted' || outcome.kind === 'retry') {
    return;
  }

  if (outcome.kind === 'error') {
    res.status(outcome.status).json({
      error: outcome.error,
      code: outcome.code,
    });
    return;
  }

  res.setHeader('Content-Type', outcome.contentType);
  if (outcome.cacheControl) {
    res.setHeader('Cache-Control', outcome.cacheControl);
  }
  if (outcome.expires) {
    res.setHeader('Expires', outcome.expires);
  }
  res.setHeader('X-CapeWise-Cache', 'MISS');
  res.send(outcome.body);
}

export function createOgcProxyHandler(deps: OgcProxyHandlerDeps = {}): RequestHandler {
  const {
    cache = new ProxyLruCache({
      maxEntries: 400,
      maxTotalBytes: 64 * 1024 * 1024,
      maxEntryBytes: 5 * 1024 * 1024,
      ttlMs: 5 * 60 * 1000,
    }),
    coordinator = new SingleFlightProxyCoordinator<OgcProxyOutcome>(
      { kind: 'aborted' },
      { kind: 'retry' },
    ),
    lookupAll = defaultLookupAll,
    fetchImpl = fetch,
    timeoutMs = 12_000,
    maxBytes = DEFAULT_OGC_PROXY_MAX_BYTES,
    tenantLimiter = new TenantSlidingWindowLimiter({ maxRequests: 240, windowMs: 60_000 }),
    lookupLayerOwner,
  } = deps;

  return async (req: Request, res: Response): Promise<void> => {
    const authReq = req as Partial<AuthedRequest>;
    const identity = authReq.auth?.identity;
    if (!identity) {
      res.status(401).json({ error: 'Authentication required', code: 'UNAUTHENTICATED' });
      return;
    }

    const tenantKey = resolveTenantScopeKey(req);
    const rateCheck = tenantLimiter.consume(tenantKey);
    if (rateCheck.allowed === false) {
      res.setHeader('Retry-After', String(rateCheck.retryAfterSec));
      res.status(429).json({
        error: 'Workspace OGC proxy rate limit exceeded',
        code: 'RATE_LIMITED',
      });
      return;
    }

    // Optional tenant-ownership check when proxying a saved external layerId
    const layerIdParam = typeof req.query?.layerId === 'string' ? req.query.layerId.trim() : '';
    if (layerIdParam && lookupLayerOwner && !identity.isSuperAdmin) {
      const record = await lookupLayerOwner(layerIdParam);
      if (!record) {
        res.status(404).json({ error: 'External layer not found', code: 'LAYER_NOT_FOUND' });
        return;
      }
      const requesterTenant = identity.tenantId ?? null;
      const isSameTenant = Boolean(requesterTenant && record.tenantId === requesterTenant);
      const isSoloOwner =
        Boolean(identity.uid && record.ownerUid === identity.uid) &&
        (!record.tenantId || record.tenantId === identity.uid);
      if (!isSameTenant && !isSoloOwner) {
        res.status(403).json({
          error: 'Access to external layer is forbidden for this tenant',
          code: 'TENANT_FORBIDDEN',
        });
        return;
      }
    }

    const rawUrl = typeof req.query?.url === 'string' ? req.query.url.trim() : '';
    const urlValidation = validateOgcTargetUrl(rawUrl);
    if (urlValidation.ok === false) {
      res.status(urlValidation.status).json({
        error: urlValidation.error,
        code: urlValidation.code,
      });
      return;
    }

    const normalizedUrl = urlValidation.parsedUrl.toString();
    const cacheKey = `${tenantKey}::${normalizedUrl}`;

    const cached = cache.get(cacheKey);
    if (cached) {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', OGC_PROXY_SANDBOX_CSP);
      res.setHeader('Content-Type', cached.contentType);
      if (cached.cacheControl) res.setHeader('Cache-Control', cached.cacheControl);
      if (cached.expires) res.setHeader('Expires', cached.expires);
      res.setHeader('X-CapeWise-Cache', 'HIT');
      res.send(cached.body);
      return;
    }

    const clientAbort = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) {
        clientAbort.abort();
      }
    });

    const reservation = coordinator.reserveOrJoin(cacheKey, clientAbort.signal);
    if (reservation.role === 'aborted') return;
    if (reservation.role === 'waiter') {
      const outcome = await reservation.promise;
      sendOgcProxyOutcome(res, outcome, clientAbort.signal);
      return;
    }

    const outcome = await reservation.ticket.start(async (upstreamSignal): Promise<OgcProxyOutcome> => {
      const fetched = await safeFetchWithSsrfGuard(normalizedUrl, {
        method: 'GET',
        timeoutMs,
        maxBytes,
        lookupAll,
        fetchImpl,
        signal: upstreamSignal,
        headers: {
          Accept:
            'image/png, image/jpeg, image/webp, application/vnd.mapbox-vector-tile, application/x-protobuf, application/geo+json, application/json, application/xml, text/xml',
        },
      });

      if (fetched.ok === false) {
        if (fetched.code === 'ABORTED') return { kind: 'aborted' };
        return {
          kind: 'error',
          status: fetched.status,
          code: fetched.code,
          error: fetched.error,
        };
      }

      if (fetched.status < 200 || fetched.status >= 300) {
        return {
          kind: 'error',
          status: 502,
          code: 'UPSTREAM_ERROR',
          error: `Upstream OGC server returned HTTP ${fetched.status}`,
        };
      }

      const mediaType = parseMediaType(fetched.contentType);
      if (!OGC_ALLOWED_MEDIA_TYPES.has(mediaType)) {
        return {
          kind: 'error',
          status: 415,
          code: 'UNSUPPORTED_MEDIA_TYPE',
          error: `Disallowed upstream Content-Type: ${mediaType || 'unknown'}`,
        };
      }

      cache.set(cacheKey, {
        contentType: fetched.contentType || mediaType,
        body: fetched.body,
        cacheControl: fetched.cacheControl ?? undefined,
        expires: fetched.expires ?? undefined,
      });

      return {
        kind: 'ok',
        contentType: fetched.contentType || mediaType,
        cacheControl: fetched.cacheControl,
        expires: fetched.expires,
        body: fetched.body,
      };
    });

    sendOgcProxyOutcome(res, outcome, clientAbort.signal);
  };
}
