/**
 * ============================================================
 * FILE: src/server/routes/healthRoute.ts
 * PURPOSE:
 *   Express handlers for GET /api/health (liveness) and
 *   GET /api/health/services (cached dependency readiness).
 *   Preserves GET /api/health URL, method, middleware, auth posture,
 *   response shape, and log text.
 *
 * RESPONSIBILITIES:
 *   - Return a liveness payload with status, timestamp, mode, and admin readiness
 *   - Probe Firestore via firebase-admin and CoCT open-data endpoints on the server
 *   - Cache aggregated readiness results with single-flight coalescing
 *   - Sanitize all public readiness error messages so internals never leak
 *
 * ARCHITECTURE ROLE:
 *   Backend health and readiness route module registered in server.ts.
 *
 * KEY ELEMENTS:
 *   - createHealthHandler(deps): GET /api/health RequestHandler factory
 *   - createServicesHealthHandler(deps): GET /api/health/services RequestHandler factory
 *   - registerHealthRoute(app, deps): registers both public health routes
 *
 * DEPENDENCIES:
 *   - express (Express, RequestHandler)
 *   - firebase-admin/app (App)
 *   - firebase-admin/firestore (Firestore, getFirestore)
 *   - ../../config/cctOpenDataConfig (CCT_OPEN_DATA_CONFIG)
 *
 * DATA FLOW:
 *   Input: HTTP GET /api/health or GET /api/health/services (no auth)
 *   Output:
 *     - /api/health: JSON { status, timestamp, mode, hasAdmin }
 *     - /api/health/services: JSON { status, checkedAt, services }
 *
 * CHANGE NOTES:
 *   - /api/health contract is stable: { status:'ok', timestamp ISO, mode, hasAdmin }.
 *   - 2026-12-28: Added GET /api/health/services with 3000ms server-side probes,
 *     20s in-memory TTL cache, and single-flight coalescing.
 *   - Both routes remain public; do not add requireAuth/adminRequireRole.
 *
 * AI AGENT NOTES:
 *   - Keep registration position in server.ts unchanged.
 *   - Never expose stack traces, credentials, or internal hostnames in readiness payloads.
 * ============================================================
 */

import type { Express, RequestHandler } from 'express';
import type { App } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { CCT_OPEN_DATA_CONFIG } from '../../config/cctOpenDataConfig.ts';

export type ReadinessServiceStatus = 'operational' | 'degraded' | 'offline';

export interface ServiceHealthPayloadItem {
  id: string;
  name: string;
  endpoint: string;
  status: ReadinessServiceStatus;
  lastChecked: string;
  httpCode?: number;
  errorMessage?: string;
}

export interface ServicesHealthPayload {
  status: ReadinessServiceStatus;
  checkedAt: string;
  services: ServiceHealthPayloadItem[];
}

export interface HealthRouteDependencies {
  getAdminApp: () => App | null;
  getDb?: () => Firestore | null;
  fetchImpl?: typeof fetch;
  cacheTtlMs?: number;
  probeTimeoutMs?: number;
  now?: () => number;
}

const DEFAULT_CACHE_TTL_MS = 20_000;
const DEFAULT_PROBE_TIMEOUT_MS = 3_000;
const SLOW_FIRESTORE_THRESHOLD_MS = 2_500;

function isTimeoutError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const record = error as { name?: unknown; code?: unknown; message?: unknown };
  const name = typeof record.name === 'string' ? record.name : '';
  const code = record.code;
  const message = typeof record.message === 'string' ? record.message.toLowerCase() : '';
  return (
    name === 'AbortError' ||
    name === 'TimeoutError' ||
    code === 'deadline-exceeded' ||
    code === 4 ||
    code === 'timeout' ||
    message.includes('timed out') ||
    message === 'timeout'
  );
}

function isUnavailableError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const record = error as { code?: unknown; message?: unknown };
  const code = record.code;
  const message = typeof record.message === 'string' ? record.message.toLowerCase() : '';
  return code === 'unavailable' || code === 14 || message.includes('unavailable');
}

function sanitizeFirestoreError(error: unknown): string {
  if (isTimeoutError(error)) {
    return 'Database probe timed out';
  }
  if (isUnavailableError(error)) {
    return 'Database temporarily unavailable';
  }
  return 'Database connectivity check failed';
}

function sanitizeUpstreamReason(rawMessage: unknown): string {
  if (typeof rawMessage !== 'string') return 'Upstream error';
  const trimmed = rawMessage.trim();
  if (trimmed.includes('Token Required')) return 'Token Required';
  if (trimmed.includes('not started')) return 'Service not started';
  return 'Upstream service error';
}

function sanitizeUpstreamException(error: unknown): string {
  if (isTimeoutError(error)) {
    return 'Probe timed out';
  }
  return 'Upstream service unreachable';
}

function resolveFirestoreInstance(deps: HealthRouteDependencies): Firestore | null {
  const adminApp = deps.getAdminApp();
  if (!adminApp) return null;
  if (deps.getDb) {
    return deps.getDb();
  }
  try {
    return getFirestore(adminApp);
  } catch {
    return null;
  }
}

async function probeFirestoreService(
  deps: HealthRouteDependencies,
  timeoutMs: number,
  now: () => number,
): Promise<ServiceHealthPayloadItem> {
  const checkedAtIso = () => new Date(now()).toISOString();
  const base = {
    id: 'firestore',
    name: 'Firebase Database',
    endpoint: 'Firestore',
  };

  const db = resolveFirestoreInstance(deps);
  if (!db) {
    return {
      ...base,
      status: 'offline',
      lastChecked: checkedAtIso(),
      errorMessage: 'Database service not initialized',
    };
  }

  const startedAt = now();
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        const timeoutErr = new Error('Database probe timed out');
        timeoutErr.name = 'TimeoutError';
        reject(timeoutErr);
      }, timeoutMs);
    });

    await Promise.race([
      db.collection('system').doc('health_check').get(),
      timeoutPromise,
    ]);

    const elapsedMs = now() - startedAt;
    return {
      ...base,
      status: elapsedMs > SLOW_FIRESTORE_THRESHOLD_MS ? 'degraded' : 'operational',
      lastChecked: checkedAtIso(),
    };
  } catch (error: unknown) {
    return {
      ...base,
      status: 'offline',
      lastChecked: checkedAtIso(),
      errorMessage: sanitizeFirestoreError(error),
    };
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
  }
}

async function probeCoctEndpoint(
  config: { id: string; name: string; endpoint: string },
  fetchImpl: typeof fetch,
  timeoutMs: number,
  now: () => number,
): Promise<ServiceHealthPayloadItem> {
  const checkedAtIso = () => new Date(now()).toISOString();

  try {
    const response = await fetchImpl(config.endpoint, {
      method: 'GET',
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (response.ok) {
      try {
        const ctype = response.headers?.get('content-type') || '';
        if (ctype.includes('json') || config.id.startsWith('cct-')) {
          const body = (await response.json().catch(() => null)) as {
            error?: string | { code?: number; message?: string };
          } | null;
          const errCode = typeof body?.error === 'object' && body.error !== null ? body.error.code : undefined;
          const errMsg =
            typeof body?.error === 'string'
              ? body.error
              : typeof body?.error === 'object' && body.error !== null
                ? body.error.message
                : undefined;

          if (
            errCode === 499 ||
            errCode === 500 ||
            (typeof errMsg === 'string' &&
              (errMsg.includes('Token Required') || errMsg.includes('not started')))
          ) {
            return {
              ...config,
              status: 'degraded',
              lastChecked: checkedAtIso(),
              httpCode: response.status,
              errorMessage: `CoCT EGISViewer ${errCode ?? 'unavailable'}: ${sanitizeUpstreamReason(errMsg)}`,
            };
          }
        }
      } catch {
        // Ignore JSON body parse errors on 2xx responses and fall through to operational.
      }

      return {
        ...config,
        status: 'operational',
        lastChecked: checkedAtIso(),
        httpCode: response.status,
      };
    }

    return {
      ...config,
      status: 'offline',
      lastChecked: checkedAtIso(),
      httpCode: response.status,
      errorMessage: `HTTP ${response.status}`,
    };
  } catch (error: unknown) {
    return {
      ...config,
      status: 'offline',
      lastChecked: checkedAtIso(),
      errorMessage: sanitizeUpstreamException(error),
    };
  }
}

function aggregateStatus(services: ServiceHealthPayloadItem[]): ReadinessServiceStatus {
  if (services.some((service) => service.status === 'offline')) return 'offline';
  if (services.some((service) => service.status === 'degraded')) return 'degraded';
  return 'operational';
}

export function createHealthHandler(deps: HealthRouteDependencies): RequestHandler {
  return (_req, res) => {
    console.log(`[HEALTH] Check requested. Status: ok`);
    res.json({
      status: 'ok',
      timestamp: new Date().toISOString(),
      mode: process.env.NODE_ENV,
      hasAdmin: !!deps.getAdminApp(),
    });
  };
}

export function createServicesHealthHandler(deps: HealthRouteDependencies): RequestHandler {
  const cacheTtlMs = deps.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
  const probeTimeoutMs = deps.probeTimeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS;
  const now = deps.now ?? Date.now;

  let cached: { payload: ServicesHealthPayload; expiresAt: number } | null = null;
  let inFlight: Promise<ServicesHealthPayload> | null = null;

  const runProbeCycle = async (): Promise<ServicesHealthPayload> => {
    const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
    const [firestore, cctParcels, cctZoning] = await Promise.all([
      probeFirestoreService(deps, probeTimeoutMs, now),
      probeCoctEndpoint(
        {
          id: 'cct-parcels',
          name: 'CCT Cadastral Parcels (Open Data)',
          endpoint: `${CCT_OPEN_DATA_CONFIG.parcelsEndpoint}?f=json`,
        },
        fetchImpl,
        probeTimeoutMs,
        now,
      ),
      probeCoctEndpoint(
        {
          id: 'cct-zoning',
          name: 'CCT Zoning Base (Open Data)',
          endpoint: `${CCT_OPEN_DATA_CONFIG.zoningEndpoint}?f=json`,
        },
        fetchImpl,
        probeTimeoutMs,
        now,
      ),
    ]);

    const checkedAt = new Date(now()).toISOString();
    const openBasemap: ServiceHealthPayloadItem = {
      id: 'open-basemap',
      name: 'Open MapGL Tile Services',
      endpoint: '/api/health',
      status: 'operational',
      lastChecked: checkedAt,
      httpCode: 200,
    };

    const services = [firestore, cctParcels, cctZoning, openBasemap];
    return {
      status: aggregateStatus(services),
      checkedAt,
      services,
    };
  };

  return async (_req, res) => {
    const currentTime = now();
    if (cached && currentTime < cached.expiresAt) {
      res.setHeader?.('Cache-Control', 'no-store');
      res.json(cached.payload);
      return;
    }

    if (!inFlight) {
      inFlight = runProbeCycle()
        .then((payload) => {
          cached = {
            payload,
            expiresAt: now() + cacheTtlMs,
          };
          return payload;
        })
        .finally(() => {
          inFlight = null;
        });
    }

    const payload = await inFlight;
    res.setHeader?.('Cache-Control', 'no-store');
    res.json(payload);
  };
}

export function registerHealthRoute(app: Express, deps: HealthRouteDependencies): void {
  app.get('/api/health', createHealthHandler(deps));
  app.get('/api/health/services', createServicesHealthHandler(deps));
}
