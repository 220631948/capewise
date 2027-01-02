/**
 * ============================================================
 * FILE: src/services/overpass/overpassGateway.ts
 * PURPOSE:
 *   Centralized OpenStreetMap Overpass API gateway shared across all server
 *   and agent-core Overpass callers (OsmSensitiveSiteProvider,
 *   OsmTransportProvider, capewiseMcpServer, geminiRoutes, and osmQuery).
 *   Enforces OpenStreetMap fair-use compliance: production public-mirror
 *   blocking (requiring a private OVERPASS_BASE_URL), process-wide pacing
 *   and concurrency limits, HTTP 429 Retry-After backoff without tight
 *   mirror failover loops, compliant contact User-Agent headers, and bounded
 *   in-memory LRU TTL caching with in-flight promise coalescing.
 *
 * RESPONSIBILITIES:
 *   - Resolve and validate OVERPASS_BASE_URL; fail closed in production
 *     (NODE_ENV=production) when absent or targeting a public volunteer host
 *     (overpass-api.de, overpass.kumi.systems, overpass.openstreetmap.ru).
 *   - Enforce a process-wide pacing queue, bounded concurrency, and HTTP 429
 *     Retry-After backoff (supporting delta-seconds and HTTP-date headers)
 *     that pauses all queued callers without failing over across mirrors.
 *   - Construct compliant contact User-Agent headers from OVERPASS_USER_AGENT
 *     or OVERPASS_CONTACT_EMAIL while blocking generic headers
 *     (CapeWise-GIS/2.0, CapeWiseAgent/0.1), placeholder contacts, and
 *     browser User-Agent spoofing.
 *   - Provide a bounded in-memory LRU TTL cache with in-flight promise
 *     coalescing to deduplicate concurrent identical Overpass QL queries.
 *   - Provide a single gateway-governed health check against the active
 *     Overpass endpoint (replacing parallel multi-mirror probes).
 *   - Expose dynamic egress host computation for agent-core tools.
 *
 * ARCHITECTURE ROLE:
 *   Pure TypeScript shared service module with zero Express or Firebase
 *   runtime imports so src/agent-core/ remains framework-free and portable.
 *
 * KEY ELEMENTS:
 *   - OverpassConfigurationError, OverpassRateLimitError
 *   - resolveOverpassConfig(), isPublicOverpassHost(), hasPrivateOverpassBaseUrl()
 *   - getConfiguredOverpassEgressHosts()
 *   - getOverpassUserAgent(), getOverpassHeaders(), isDisallowedOverpassUserAgent()
 *   - parseRetryAfterMs()
 *   - OverpassGateway, sharedOverpassGateway, queryOverpass(), checkOverpassHealth()
 *   - resetOverpassGatewayForTesting(), clearOverpassGatewayCacheForTesting()
 *
 * DEPENDENCIES:
 *   - ../../agent-core/tools/boundedFetch (MAX_RESPONSE_BYTES, buildCombinedSignal, readBoundedJson)
 *
 * DATA FLOW:
 *   Input:  Overpass QL query string + optional fetchImpl / signal / endpoints / env
 *   Output: { data, endpointUsed, cached, attribution }
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Created centralized policy-enforcing Overpass gateway
 *     modeled on src/services/geocoding/nominatimGateway.ts and
 *     src/server/services/geocodingAdapter.ts.
 *
 * AI AGENT NOTES:
 *   - Keep this module strictly free of Express and Firebase runtime imports.
 *   - Never allow public volunteer Overpass hosts in NODE_ENV=production.
 *   - Never allow generic (CapeWise-GIS/2.0, CapeWiseAgent/0.1) or spoofed
 *     browser User-Agent headers.
 *   - Always preserve ODbL 1.0 attribution ('© OpenStreetMap contributors').
 * ============================================================
 */

import {
  MAX_RESPONSE_BYTES,
  buildCombinedSignal,
  readBoundedJson,
} from '../../agent-core/tools/boundedFetch';

export const PUBLIC_OVERPASS_HOSTS: readonly string[] = Object.freeze([
  'overpass-api.de',
  'overpass.kumi.systems',
  'overpass.openstreetmap.ru',
]);

export const DEFAULT_PUBLIC_OVERPASS_ENDPOINTS: readonly string[] = Object.freeze([
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.openstreetmap.ru/api/interpreter',
]);

export const OVERPASS_ODBL_ATTRIBUTION = '© OpenStreetMap contributors (ODbL 1.0)';
export const DEFAULT_OVERPASS_CONTACT = 'https://capewise-fd-dev.web.app';
export const DEFAULT_OVERPASS_MIN_INTERVAL_MS = 1000;
export const DEFAULT_OVERPASS_MAX_CONCURRENCY = 2;
export const DEFAULT_OVERPASS_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
export const DEFAULT_OVERPASS_CACHE_MAX_ENTRIES = 500;
export const DEFAULT_OVERPASS_TIMEOUT_MS = 10_000;
const DEFAULT_429_BACKOFF_MS = 2_000;
const MAX_RETRY_AFTER_MS = 60_000;
const MAX_AUTO_RETRY_WAIT_MS = 15_000;

export type OverpassConfigErrorCode =
  | 'OVERPASS_NOT_CONFIGURED'
  | 'PUBLIC_OVERPASS_FORBIDDEN'
  | 'INVALID_OVERPASS_URL';

export class OverpassConfigurationError extends Error {
  readonly code: OverpassConfigErrorCode;
  readonly statusCode = 503;

  constructor(code: OverpassConfigErrorCode, message: string) {
    super(message);
    this.name = 'OverpassConfigurationError';
    this.code = code;
  }
}

export class OverpassRateLimitError extends Error {
  readonly status = 429;
  readonly retryAfterMs: number;
  readonly endpoint: string;

  constructor(message: string, retryAfterMs: number, endpoint: string) {
    super(message);
    this.name = 'OverpassRateLimitError';
    this.retryAfterMs = retryAfterMs;
    this.endpoint = endpoint;
  }
}

export interface OverpassResponsePayload {
  version?: number;
  generator?: string;
  remark?: string;
  elements?: unknown[];
  [key: string]: unknown;
}

export interface ResolvedOverpassConfig {
  isProduction: boolean;
  isPrivate: boolean;
  endpoints: readonly string[];
  primaryEndpoint: string;
  hostnames: readonly string[];
}

export interface OverpassQueryOptions {
  query: string;
  endpoints?: readonly string[];
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  timeoutMs?: number;
  maxResponseBytes?: number;
  env?: NodeJS.ProcessEnv;
  userAgent?: string;
  bypassCache?: boolean;
  allowFailover?: boolean;
  max429Retries?: number;
  readJson?: <T>(res: Response, label: string) => Promise<T>;
}

export interface OverpassQueryResult<T = OverpassResponsePayload> {
  data: T;
  endpointUsed: string;
  cached: boolean;
  attribution: string;
}

export interface OverpassHealthCheckOptions {
  endpoints?: readonly string[];
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
  userAgent?: string;
}

export interface OverpassHealthResult {
  status: 'ready' | 'offline';
  message: string;
  endpoint: string | null;
  lastChecked: string;
  latencyMs: number;
}

export interface OverpassGatewayConfig {
  minIntervalMs?: number;
  maxConcurrency?: number;
  cacheTtlMs?: number;
  maxCacheEntries?: number;
  now?: () => number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

const PLACEHOLDER_DOMAINS = ['example.com', 'example.org', 'example.net', 'example'] as const;

const DISALLOWED_UA_TOKENS = [
  'capewise-gis/2.0',
  'capewiseagent/0.1',
  'ops@capewise.example',
  'mozilla/5.0',
  'chrome/',
  'safari/',
  'firefox/',
  'edg/',
  'applewebkit/',
] as const;

function createAbortError(message = 'Overpass request aborted'): Error {
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof Error && err.name === 'AbortError') ||
    (typeof DOMException !== 'undefined' && err instanceof DOMException && err.name === 'AbortError')
  );
}

function extractHostname(urlOrHost: string): string {
  const trimmed = urlOrHost.trim().toLowerCase();
  if (!trimmed) return '';
  let hostname: string;
  if (trimmed.includes('://')) {
    try {
      hostname = new URL(trimmed).hostname.toLowerCase();
    } catch {
      const afterScheme = trimmed.slice(trimmed.indexOf('://') + 3);
      const authority = afterScheme.split(/[/?#]/)[0];
      const hostPort = authority.includes('@')
        ? authority.slice(authority.lastIndexOf('@') + 1)
        : authority;
      hostname = hostPort.split(':')[0];
    }
  } else {
    hostname = trimmed.split(/[/?#]/)[0].split(':')[0];
  }
  return hostname.replace(/\.+$/, '');
}

function isPlaceholderHost(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase().replace(/\.+$/, '');
  if (!normalized) return false;
  return PLACEHOLDER_DOMAINS.some(
    (domain) => normalized === domain || normalized.endsWith(`.${domain}`),
  );
}

function extractContactHost(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;

  try {
    const parsed = new URL(trimmed);
    if (parsed.hostname) {
      return parsed.hostname;
    }
  } catch {
    // Not a full URL; fall through to email / bare hostname parsing.
  }

  const atIndex = trimmed.lastIndexOf('@');
  if (atIndex !== -1) {
    const domainPart = trimmed.slice(atIndex + 1).trim();
    if (domainPart) {
      return domainPart;
    }
  }

  return trimmed;
}

function isPlaceholderContact(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return true;
  if (trimmed.toLowerCase() === 'my_app_url') return true;
  const host = extractContactHost(trimmed);
  return host !== null && isPlaceholderHost(host);
}

function hasValidContactParenthetical(userAgent: string): boolean {
  const openIdx = userAgent.indexOf('(');
  const closeIdx = userAgent.lastIndexOf(')');
  if (openIdx === -1 || closeIdx <= openIdx + 1) {
    return false;
  }
  const inner = userAgent.slice(openIdx + 1, closeIdx).trim();
  if (!inner) return false;

  // Must contain an email address or an http(s) contact URL without placeholder domains.
  const urlMatch = inner.match(/https?:\/\/[^\s;)]+/i);
  if (urlMatch) {
    try {
      const parsed = new URL(urlMatch[0]);
      if (parsed.hostname && !isPlaceholderHost(parsed.hostname)) {
        return true;
      }
    } catch {
      return false;
    }
    return false;
  }

  const emailMatch = inner.match(/[^\s;()@]+@[^\s;()@]+\.[^\s;()@]+/);
  if (emailMatch) {
    return !isPlaceholderContact(emailMatch[0]);
  }

  return false;
}

/**
 * Returns true if the supplied User-Agent string violates OSM Overpass
 * identification requirements (generic headers, browser spoofing, placeholder
 * contacts, or missing contact email/URL).
 */
export function isDisallowedOverpassUserAgent(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return true;
  const lower = trimmed.toLowerCase();
  if (DISALLOWED_UA_TOKENS.some((token) => lower.includes(token))) {
    return true;
  }
  return !hasValidContactParenthetical(trimmed);
}

/**
 * Returns true when the supplied URL or hostname targets a public volunteer
 * Overpass mirror (overpass-api.de, overpass.kumi.systems, overpass.openstreetmap.ru)
 * or any subdomain thereof.
 */
export function isPublicOverpassHost(urlOrHost: string): boolean {
  const hostname = extractHostname(urlOrHost);
  if (!hostname) return false;
  return PUBLIC_OVERPASS_HOSTS.some(
    (publicHost) => hostname === publicHost || hostname.endsWith(`.${publicHost}`),
  );
}

function parseValidatedOverpassUrl(raw: string, envVarName: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new OverpassConfigurationError(
      'INVALID_OVERPASS_URL',
      `${envVarName} is not a valid absolute URL.`,
    );
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new OverpassConfigurationError(
      'INVALID_OVERPASS_URL',
      `${envVarName} must use http: or https: protocol.`,
    );
  }
  if (parsed.username || parsed.password) {
    throw new OverpassConfigurationError(
      'INVALID_OVERPASS_URL',
      `${envVarName} must not include embedded credentials.`,
    );
  }
  return parsed;
}

/**
 * Normalizes an OVERPASS_BASE_URL into a concrete interpreter endpoint URL.
 * If the URL has no path (or '/'), appends '/api/interpreter'; otherwise
 * preserves the configured path without trailing slashes.
 */
export function normalizeOverpassEndpointUrl(rawUrl: string): string {
  const parsed = parseValidatedOverpassUrl(rawUrl.trim(), 'OVERPASS_BASE_URL');
  const trimmedPath = parsed.pathname.replace(/\/+$/, '');
  if (!trimmedPath || trimmedPath === '') {
    parsed.pathname = '/api/interpreter';
  } else {
    parsed.pathname = trimmedPath;
  }
  return parsed.toString();
}

/** True when a valid, non-public OVERPASS_BASE_URL is configured. */
export function hasPrivateOverpassBaseUrl(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = env.OVERPASS_BASE_URL?.trim();
  if (!raw) return false;
  try {
    const parsed = parseValidatedOverpassUrl(raw, 'OVERPASS_BASE_URL');
    return !isPublicOverpassHost(parsed.hostname);
  } catch {
    return false;
  }
}

/**
 * Resolves and validates the active Overpass endpoint configuration.
 * Throws OverpassConfigurationError (HTTP 503) in production when:
 * - OVERPASS_BASE_URL is unset and no private endpoint override is supplied
 * - OVERPASS_BASE_URL or an explicit endpoint targets a public volunteer host
 * - Any configured URL is malformed or contains embedded credentials
 */
export function resolveOverpassConfig(
  env: NodeJS.ProcessEnv = process.env,
  explicitEndpoints?: readonly string[],
  explicitBaseUrl?: string,
): ResolvedOverpassConfig {
  const isProduction = env.NODE_ENV === 'production';

  const rawBaseUrl = explicitBaseUrl?.trim() || env.OVERPASS_BASE_URL?.trim();
  if (rawBaseUrl) {
    const endpoint = normalizeOverpassEndpointUrl(rawBaseUrl);
    const hostname = extractHostname(endpoint);
    if (isProduction && isPublicOverpassHost(hostname)) {
      throw new OverpassConfigurationError(
        'PUBLIC_OVERPASS_FORBIDDEN',
        `Public volunteer Overpass host "${hostname}" is prohibited in production. Configure a private self-hosted OVERPASS_BASE_URL.`,
      );
    }
    return {
      isProduction,
      isPrivate: !isPublicOverpassHost(hostname),
      endpoints: Object.freeze([endpoint]),
      primaryEndpoint: endpoint,
      hostnames: Object.freeze([hostname]),
    };
  }

  if (explicitEndpoints && explicitEndpoints.length > 0) {
    const validated: string[] = [];
    const hostnames: string[] = [];
    for (const candidate of explicitEndpoints) {
      const parsed = parseValidatedOverpassUrl(candidate.trim(), 'OVERPASS_ENDPOINT');
      const hostname = parsed.hostname.toLowerCase();
      if (isProduction && isPublicOverpassHost(hostname)) {
        throw new OverpassConfigurationError(
          'PUBLIC_OVERPASS_FORBIDDEN',
          `Public volunteer Overpass host "${hostname}" is prohibited in production. Configure a private self-hosted OVERPASS_BASE_URL.`,
        );
      }
      validated.push(parsed.toString());
      if (!hostnames.includes(hostname)) {
        hostnames.push(hostname);
      }
    }
    return {
      isProduction,
      isPrivate: hostnames.every((h) => !isPublicOverpassHost(h)),
      endpoints: Object.freeze(validated),
      primaryEndpoint: validated[0],
      hostnames: Object.freeze(hostnames),
    };
  }

  if (isProduction) {
    throw new OverpassConfigurationError(
      'OVERPASS_NOT_CONFIGURED',
      'Overpass API is not configured for production. Set OVERPASS_BASE_URL to a private self-hosted or commercial Overpass instance.',
    );
  }

  return {
    isProduction: false,
    isPrivate: false,
    endpoints: DEFAULT_PUBLIC_OVERPASS_ENDPOINTS,
    primaryEndpoint: DEFAULT_PUBLIC_OVERPASS_ENDPOINTS[0],
    hostnames: PUBLIC_OVERPASS_HOSTS,
  };
}

/**
 * Computes the exact Overpass hostnames permitted for agent-core egress guards.
 * Dynamically reflects OVERPASS_BASE_URL and returns [] in production when
 * Overpass is unconfigured or points to a prohibited public volunteer host.
 */
export function getConfiguredOverpassEgressHosts(
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  try {
    const config = resolveOverpassConfig(env);
    return [...config.hostnames];
  } catch {
    return [];
  }
}

/**
 * Builds a compliant contact User-Agent header for Overpass requests from
 * OVERPASS_USER_AGENT or OVERPASS_CONTACT_EMAIL (blocking generic headers,
 * placeholder contacts, and browser spoofing).
 */
export function getOverpassUserAgent(env: NodeJS.ProcessEnv = process.env): string {
  const customUa = env.OVERPASS_USER_AGENT?.trim();
  if (customUa && !isDisallowedOverpassUserAgent(customUa)) {
    return customUa;
  }

  const candidateContacts = [
    env.OVERPASS_CONTACT_EMAIL?.trim(),
    env.OVERPASS_CONTACT?.trim(),
    env.NOMINATIM_CONTACT_EMAIL?.trim(),
  ];
  for (const contact of candidateContacts) {
    if (contact && !isPlaceholderContact(contact)) {
      const candidate = `CapeWise/1.0 (${contact})`;
      if (!isDisallowedOverpassUserAgent(candidate)) {
        return candidate;
      }
    }
  }

  return `CapeWise/1.0 (${DEFAULT_OVERPASS_CONTACT})`;
}

/** Returns the complete compliant header set for outbound Overpass POST calls. */
export function getOverpassHeaders(
  env: NodeJS.ProcessEnv = process.env,
  overrideUserAgent?: string,
): Record<string, string> {
  const userAgent =
    overrideUserAgent && !isDisallowedOverpassUserAgent(overrideUserAgent)
      ? overrideUserAgent.trim()
      : getOverpassUserAgent(env);

  return {
    Accept: 'application/json',
    'Content-Type': 'application/x-www-form-urlencoded',
    'User-Agent': userAgent,
  };
}

/**
 * Parses an HTTP Retry-After header value (delta-seconds or HTTP-date)
 * into milliseconds, clamped to [0, MAX_RETRY_AFTER_MS].
 */
export function parseRetryAfterMs(
  retryAfterHeader: string | null | undefined,
  nowMs: number = Date.now(),
): number {
  if (!retryAfterHeader || retryAfterHeader.trim() === '') {
    return DEFAULT_429_BACKOFF_MS;
  }
  const trimmed = retryAfterHeader.trim();
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const seconds = Number(trimmed);
    if (Number.isFinite(seconds) && seconds >= 0) {
      return Math.min(MAX_RETRY_AFTER_MS, Math.ceil(seconds * 1000));
    }
  }
  const parsedDate = Date.parse(trimmed);
  if (Number.isFinite(parsedDate)) {
    const delta = Math.max(0, parsedDate - nowMs);
    return Math.min(MAX_RETRY_AFTER_MS, delta);
  }
  return DEFAULT_429_BACKOFF_MS;
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  if (signal?.aborted) return Promise.reject(createAbortError());
  return new Promise<void>((resolve, reject) => {
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(createAbortError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function raceWithSignal<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(createAbortError());
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => reject(createAbortError());
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      },
    );
  });
}

interface CacheEntry {
  data: unknown;
  endpointUsed: string;
  expiresAt: number;
}

class OverpassPacingQueue {
  private nextAllowedAt = 0;
  private pausedUntil = 0;
  private activeCount = 0;
  private tail: Promise<void> = Promise.resolve();
  private readonly concurrencyWaiters: Array<() => void> = [];

  constructor(
    private minIntervalMs: number,
    private maxConcurrency: number,
    private now: () => number,
    private sleep: (ms: number, signal?: AbortSignal) => Promise<void>,
  ) {}

  configure(options: {
    minIntervalMs?: number;
    maxConcurrency?: number;
    now?: () => number;
    sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  }): void {
    if (options.minIntervalMs !== undefined) {
      this.minIntervalMs = Math.max(0, options.minIntervalMs);
    }
    if (options.maxConcurrency !== undefined) {
      this.maxConcurrency = Math.max(1, Math.floor(options.maxConcurrency));
    }
    if (options.now !== undefined) {
      this.now = options.now;
    }
    if (options.sleep !== undefined) {
      this.sleep = options.sleep;
    }
  }

  reset(): void {
    this.nextAllowedAt = 0;
    this.pausedUntil = 0;
    this.activeCount = 0;
    this.tail = Promise.resolve();
    while (this.concurrencyWaiters.length > 0) {
      const wake = this.concurrencyWaiters.shift();
      wake?.();
    }
  }

  pauseFor(delayMs: number): void {
    const target = this.now() + Math.max(0, delayMs);
    if (target > this.pausedUntil) {
      this.pausedUntil = target;
    }
  }

  getPausedUntil(): number {
    return this.pausedUntil;
  }

  private async acquireConcurrencySlot(signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) {
      throw createAbortError();
    }
    if (this.activeCount < this.maxConcurrency) {
      this.activeCount += 1;
      return;
    }
    await new Promise<void>((resolve, reject) => {
      const onWake = (): void => {
        signal?.removeEventListener('abort', onAbort);
        this.activeCount += 1;
        resolve();
      };
      const onAbort = (): void => {
        const idx = this.concurrencyWaiters.indexOf(onWake);
        if (idx !== -1) {
          this.concurrencyWaiters.splice(idx, 1);
        }
        reject(createAbortError());
      };
      this.concurrencyWaiters.push(onWake);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  private releaseConcurrencySlot(): void {
    this.activeCount = Math.max(0, this.activeCount - 1);
    if (this.activeCount < this.maxConcurrency && this.concurrencyWaiters.length > 0) {
      const next = this.concurrencyWaiters.shift();
      next?.();
    }
  }

  async schedule<T>(
    fn: () => Promise<T>,
    options: { enforceInterval: boolean; signal?: AbortSignal },
  ): Promise<T> {
    const { enforceInterval, signal } = options;
    if (signal?.aborted) {
      throw createAbortError();
    }

    const turn = this.tail.then(async () => {
      if (signal?.aborted) {
        throw createAbortError();
      }
      // Loop because a concurrent 429 can extend pausedUntil while waiting.
      while (true) {
        const targetTime = enforceInterval
          ? Math.max(this.nextAllowedAt, this.pausedUntil)
          : this.pausedUntil;
        const waitMs = targetTime - this.now();
        if (waitMs <= 0) break;
        await this.sleep(waitMs, signal);
        if (signal?.aborted) {
          throw createAbortError();
        }
      }
      if (enforceInterval && this.minIntervalMs > 0) {
        this.nextAllowedAt = this.now() + this.minIntervalMs;
      }
    });

    this.tail = turn.catch(() => undefined);
    await turn;

    await this.acquireConcurrencySlot(signal);
    try {
      return await fn();
    } finally {
      this.releaseConcurrencySlot();
    }
  }
}

export class OverpassGateway {
  private readonly cache = new Map<string, CacheEntry>();
  private readonly inFlight = new Map<string, Promise<OverpassQueryResult>>();
  private readonly queue: OverpassPacingQueue;
  private cacheTtlMs: number;
  private maxCacheEntries: number;
  private now: () => number;

  constructor(config: OverpassGatewayConfig = {}) {
    this.now = config.now ?? Date.now;
    this.cacheTtlMs = config.cacheTtlMs ?? DEFAULT_OVERPASS_CACHE_TTL_MS;
    this.maxCacheEntries = config.maxCacheEntries ?? DEFAULT_OVERPASS_CACHE_MAX_ENTRIES;
    this.queue = new OverpassPacingQueue(
      config.minIntervalMs ?? DEFAULT_OVERPASS_MIN_INTERVAL_MS,
      config.maxConcurrency ?? DEFAULT_OVERPASS_MAX_CONCURRENCY,
      this.now,
      config.sleep ?? defaultSleep,
    );
  }

  clearCache(): void {
    this.cache.clear();
    this.inFlight.clear();
  }

  getPausedUntil(): number {
    return this.queue.getPausedUntil();
  }

  resetForTesting(config: OverpassGatewayConfig = {}): void {
    this.cache.clear();
    this.inFlight.clear();
    if (config.now !== undefined) {
      this.now = config.now;
    } else if (Object.keys(config).length === 0) {
      this.now = Date.now;
    }
    if (config.cacheTtlMs !== undefined) {
      this.cacheTtlMs = config.cacheTtlMs;
    } else if (Object.keys(config).length === 0) {
      this.cacheTtlMs = DEFAULT_OVERPASS_CACHE_TTL_MS;
    }
    if (config.maxCacheEntries !== undefined) {
      this.maxCacheEntries = config.maxCacheEntries;
    } else if (Object.keys(config).length === 0) {
      this.maxCacheEntries = DEFAULT_OVERPASS_CACHE_MAX_ENTRIES;
    }
    this.queue.configure({
      minIntervalMs: config.minIntervalMs ?? DEFAULT_OVERPASS_MIN_INTERVAL_MS,
      maxConcurrency: config.maxConcurrency ?? DEFAULT_OVERPASS_MAX_CONCURRENCY,
      now: this.now,
      sleep: config.sleep ?? defaultSleep,
    });
    this.queue.reset();
  }

  configureRateLimitForTesting(minIntervalMs: number, maxConcurrency?: number): void {
    this.queue.configure({ minIntervalMs, maxConcurrency });
    this.queue.reset();
  }

  private getMemoryCache(key: string): CacheEntry | null {
    const entry = this.cache.get(key);
    if (!entry) return null;
    if (this.now() >= entry.expiresAt) {
      this.cache.delete(key);
      return null;
    }
    // Refresh LRU order.
    this.cache.delete(key);
    this.cache.set(key, entry);
    return entry;
  }

  private setMemoryCache(
    key: string,
    data: unknown,
    endpointUsed: string,
  ): void {
    const entry: CacheEntry = {
      data,
      endpointUsed,
      expiresAt: this.now() + this.cacheTtlMs,
    };
    if (this.cache.has(key)) {
      this.cache.delete(key);
    }
    this.cache.set(key, entry);
    while (this.cache.size > this.maxCacheEntries) {
      const oldest = this.cache.keys().next().value;
      if (oldest === undefined) break;
      this.cache.delete(oldest);
    }
  }

  private async executeAgainstEndpoints<T = OverpassResponsePayload>(
    config: ResolvedOverpassConfig,
    normalizedQuery: string,
    options: OverpassQueryOptions,
  ): Promise<OverpassQueryResult<T>> {
    const env = options.env ?? process.env;
    const fetchImpl = options.fetchImpl ?? globalThis.fetch;
    const timeoutMs = options.timeoutMs ?? DEFAULT_OVERPASS_TIMEOUT_MS;
    const maxResponseBytes = options.maxResponseBytes ?? MAX_RESPONSE_BYTES;
    const allowFailover = options.allowFailover ?? true;
    const max429Retries = options.max429Retries ?? 0;
    const endpointsToTry = allowFailover ? config.endpoints : [config.primaryEndpoint];

    const headers = getOverpassHeaders(env, options.userAgent);
    const body = `data=${encodeURIComponent(normalizedQuery)}`;
    const errors: string[] = [];

    for (const endpoint of endpointsToTry) {
      if (options.signal?.aborted) {
        throw createAbortError();
      }

      const enforceInterval = isPublicOverpassHost(endpoint);
      let attempt = 0;

      while (true) {
        if (options.signal?.aborted) {
          throw createAbortError();
        }

        const outcome = await this.queue.schedule(
          async (): Promise<
            | { kind: 'ok'; data: T }
            | { kind: 'rate_limited'; retryAfterMs: number }
            | { kind: 'http_error'; status: number }
          > => {
            const res = await fetchImpl(endpoint, {
              method: 'POST',
              headers,
              body,
              signal: buildCombinedSignal(timeoutMs, options.signal),
            });

            if (res.status === 429) {
              const retryAfterMs = parseRetryAfterMs(
                res.headers?.get?.('retry-after'),
                this.now(),
              );
              this.queue.pauseFor(retryAfterMs);
              return { kind: 'rate_limited', retryAfterMs };
            }

            if (!res.ok) {
              return { kind: 'http_error', status: res.status };
            }

            const data = options.readJson
              ? await options.readJson<T>(res, 'Overpass response')
              : await readBoundedJson<T>(res, {
                  maxBytes: maxResponseBytes,
                  label: 'Overpass response',
                });

            return { kind: 'ok', data };
          },
          { enforceInterval, signal: options.signal },
        ).catch((err: unknown) => {
          if (
            isAbortError(err) ||
            options.signal?.aborted ||
            (err instanceof Error && err.name === 'EgressPolicyError')
          ) {
            throw err;
          }
          const detail = err instanceof Error ? err.message : String(err);
          errors.push(`${endpoint}: ${detail}`);
          return null;
        });

        if (outcome === null) {
          // Network or parse error; try next endpoint if failover is enabled.
          break;
        }

        if (outcome.kind === 'ok') {
          return {
            data: outcome.data,
            endpointUsed: endpoint,
            cached: false,
            attribution: OVERPASS_ODBL_ATTRIBUTION,
          };
        }

        if (outcome.kind === 'rate_limited') {
          // HTTP 429 pauses the shared queue and NEVER tightly fails over to another mirror.
          if (
            attempt < max429Retries &&
            outcome.retryAfterMs <= MAX_AUTO_RETRY_WAIT_MS &&
            !options.signal?.aborted
          ) {
            attempt += 1;
            continue;
          }
          throw new OverpassRateLimitError(
            `Overpass HTTP 429 from ${endpoint}; retry after ${outcome.retryAfterMs}ms`,
            outcome.retryAfterMs,
            endpoint,
          );
        }

        // Non-429 HTTP error (e.g. 502/503/504): record error and try next endpoint if configured.
        errors.push(`${endpoint}: HTTP ${outcome.status}`);
        break;
      }
    }

    throw new Error(
      `Overpass query failed (${errors.join('; ') || 'no endpoints available'})`,
    );
  }

  async query<T = OverpassResponsePayload>(
    options: OverpassQueryOptions,
  ): Promise<OverpassQueryResult<T>> {
    if (options.signal?.aborted) {
      throw createAbortError();
    }

    const env = options.env ?? process.env;
    const config = resolveOverpassConfig(env, options.endpoints, options.baseUrl);
    const normalizedQuery = options.query.trim().replace(/\s+/g, ' ');
    const cacheKey = `${config.endpoints.join(',')}|${normalizedQuery}`;

    if (!options.bypassCache) {
      const memHit = this.getMemoryCache(cacheKey);
      if (memHit) {
        return {
          data: memHit.data as T,
          endpointUsed: memHit.endpointUsed,
          cached: true,
          attribution: OVERPASS_ODBL_ATTRIBUTION,
        };
      }

      const existing = this.inFlight.get(cacheKey);
      if (existing) {
        const result = await raceWithSignal(existing, options.signal);
        return {
          data: result.data as T,
          endpointUsed: result.endpointUsed,
          cached: false,
          attribution: result.attribution,
        };
      }
    }

    const loader = (async (): Promise<OverpassQueryResult<T>> => {
      const result = await this.executeAgainstEndpoints<T>(config, options.query.trim(), options);
      if (!options.bypassCache) {
        this.setMemoryCache(cacheKey, result.data, result.endpointUsed);
      }
      return result;
    })();

    if (options.bypassCache) {
      return loader;
    }

    const tracked = loader.finally(() => {
      if (this.inFlight.get(cacheKey) === tracked) {
        this.inFlight.delete(cacheKey);
      }
    });

    this.inFlight.set(cacheKey, tracked as Promise<OverpassQueryResult>);
    return raceWithSignal(tracked, options.signal);
  }

  /**
   * Executes a single gateway-governed health probe against the active
   * Overpass endpoint (replacing parallel multi-mirror probes).
   */
  async checkHealth(options: OverpassHealthCheckOptions = {}): Promise<OverpassHealthResult> {
    const startMs = this.now();
    const env = options.env ?? process.env;
    const lastChecked = new Date(startMs).toISOString();

    let config: ResolvedOverpassConfig;
    try {
      config = resolveOverpassConfig(env, options.endpoints, options.baseUrl);
    } catch (err: unknown) {
      const detail = err instanceof Error ? err.message : String(err);
      return {
        status: 'offline',
        message: detail,
        endpoint: null,
        lastChecked,
        latencyMs: Math.max(0, this.now() - startMs),
      };
    }

    try {
      const result = await this.query({
        query: '[out:json][timeout:5];out count;',
        endpoints: [config.primaryEndpoint],
        baseUrl: options.baseUrl,
        fetchImpl: options.fetchImpl,
        signal: options.signal,
        timeoutMs: options.timeoutMs ?? 4_000,
        env,
        userAgent: options.userAgent,
        bypassCache: true,
        allowFailover: false,
      });

      return {
        status: 'ready',
        message: `Overpass endpoint operational (${result.endpointUsed})`,
        endpoint: result.endpointUsed,
        lastChecked: new Date(this.now()).toISOString(),
        latencyMs: Math.max(0, this.now() - startMs),
      };
    } catch (err: unknown) {
      const detail = err instanceof Error ? err.message : String(err);
      return {
        status: 'offline',
        message: `Overpass endpoint unreachable (${config.primaryEndpoint}: ${detail})`,
        endpoint: config.primaryEndpoint,
        lastChecked: new Date(this.now()).toISOString(),
        latencyMs: Math.max(0, this.now() - startMs),
      };
    }
  }
}

export const sharedOverpassGateway = new OverpassGateway();

export function queryOverpass<T = OverpassResponsePayload>(
  options: OverpassQueryOptions,
): Promise<OverpassQueryResult<T>> {
  return sharedOverpassGateway.query<T>(options);
}

export function checkOverpassHealth(
  options?: OverpassHealthCheckOptions,
): Promise<OverpassHealthResult> {
  return sharedOverpassGateway.checkHealth(options);
}

export function clearOverpassGatewayCacheForTesting(): void {
  sharedOverpassGateway.clearCache();
}

export function configureOverpassRateLimitForTesting(
  minIntervalMs: number,
  maxConcurrency?: number,
): void {
  sharedOverpassGateway.configureRateLimitForTesting(minIntervalMs, maxConcurrency);
}

export function resetOverpassGatewayForTesting(
  config: OverpassGatewayConfig = {},
): void {
  sharedOverpassGateway.resetForTesting(config);
}
