/**
 * ============================================================
 * FILE: src/services/geocoding/nominatimGateway.ts
 * PURPOSE:
 *   Centralized OpenStreetMap Nominatim gateway shared across all server
 *   geocoding callers (Express /api/geocode/* routes, bulk CSV enrichment,
 *   and agent-core / MCP osm_geocoder tool). Enforces the OSM Foundation
 *   Nominatim Usage Policy (SRC-053): process-wide 1 req/s serialization on
 *   the public host, HTTP 429 / Retry-After queue backoff, compliant
 *   User-Agent + Referer headers, bounded TTL caching with in-flight
 *   request coalescing, optional Firestore persistent cache backing, and
 *   optional self-hosted NOMINATIM_BASE_URL override.
 *
 * RESPONSIBILITIES:
 *   - Serialize outbound requests to public nominatim.openstreetmap.org at
 *     <= 1 request per second across the entire server process.
 *   - Handle HTTP 429 responses and Retry-After headers (seconds or HTTP-date)
 *     by pausing the shared queue cleanly for all queued callers.
 *   - Construct compliant User-Agent and Referer headers from environment
 *     variables (NOMINATIM_USER_AGENT, NOMINATIM_CONTACT_EMAIL,
 *     NOMINATIM_CONTACT, NOMINATIM_REFERER / APP_URL), blocking placeholder
 *     contacts (ops@capewise.example) and stock browser User-Agents.
 *   - Provide a shared bounded LRU TTL cache with in-flight promise coalescing
 *     and optional persistent cache backing (Firestore-compatible adapter).
 *   - Accept injected fetch, AbortSignal, timeout, and byte-size ceiling so
 *     agent-core tools remain compatible with Cloud Run and egress guards.
 *
 * ARCHITECTURE ROLE:
 *   Pure TypeScript shared service module (zero Express or Firebase runtime
 *   imports) consumed by src/server/routes/geocodeRoutes.ts,
 *   src/server/services/csvEnrichmentService.ts, and
 *   src/agent-core/tools/osmGeocoder.ts.
 *
 * KEY ELEMENTS:
 *   - searchNominatim(options), reverseNominatim(options)
 *   - getNominatimBaseUrl(), isPublicNominatimHost(), hasPrivateNominatimBaseUrl()
 *   - getNominatimUserAgent(), getNominatimReferer(), getNominatimHeaders()
 *   - createFirestoreNominatimCache(), configureDefaultNominatimPersistentCache()
 *   - resetNominatimGatewayForTesting()
 *
 * DEPENDENCIES:
 *   - ../../agent-core/tools/boundedFetch (buildCombinedSignal, readBoundedJson)
 *
 * DATA FLOW:
 *   Input: Forward query or reverse [lng, lat] + optional fetchImpl / signal / persistentCache.
 *   Output: { records: NominatimPlaceRecord[]; cached: boolean; baseUrl: string }.
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Initial centralized Nominatim gateway replacing unthrottled
 *     and uncoordinated Nominatim call sites.
 *
 * AI AGENT NOTES:
 *   - Keep this module strictly free of Express and Firebase runtime imports
 *     so src/agent-core/ stays framework-free and Cloud Run portable.
 *   - Never allow spoofed browser User-Agents or placeholder contact emails.
 *   - Always coalesce identical in-flight requests before acquiring a 1 req/s
 *     queue slot.
 * ============================================================
 */

import {
  MAX_RESPONSE_BYTES,
  buildCombinedSignal,
  readBoundedJson,
} from '../../agent-core/tools/boundedFetch';
import { isCloudMetadataOrLinkLocalHost } from '../../agent-core/security/egressGuard';

export const DEFAULT_NOMINATIM_BASE_URL = 'https://nominatim.openstreetmap.org';
export const PUBLIC_NOMINATIM_HOST = 'nominatim.openstreetmap.org';
export const DEFAULT_NOMINATIM_CONTACT = 'https://capewise-fd-dev.web.app';
export const DEFAULT_NOMINATIM_MIN_INTERVAL_MS = 1000;
export const DEFAULT_NOMINATIM_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const DEFAULT_NOMINATIM_CACHE_MAX_ENTRIES = 1000;
export const DEFAULT_NOMINATIM_TIMEOUT_MS = 8000;
const DEFAULT_429_BACKOFF_MS = 2000;
const MAX_RETRY_AFTER_MS = 60_000;
const MAX_AUTO_RETRY_WAIT_MS = 15_000;
const DEFAULT_PERSISTENT_CACHE_COLLECTION = 'nominatim_geocode_cache';

export interface NominatimPlaceRecord {
  place_id?: number;
  osm_type?: string;
  osm_id?: number;
  lat: string;
  lon: string;
  display_name: string;
  category?: string;
  type?: string;
  importance?: number;
  address?: {
    formatted?: string;
    [key: string]: unknown;
  };
  error?: string;
}

export interface NominatimPersistentCacheEntry {
  records: NominatimPlaceRecord[];
  fetchedLimit: number;
  expiresAt: number;
}

export interface NominatimPersistentCache {
  get(key: string): Promise<NominatimPersistentCacheEntry | null>;
  set(key: string, entry: NominatimPersistentCacheEntry): Promise<void>;
}

/** Narrow structural subset of Firebase Admin Firestore used for optional persistence. */
export interface FirestoreLike {
  collection(name: string): {
    doc(id: string): {
      get(): Promise<{ exists: boolean; data(): Record<string, unknown> | undefined }>;
      set(data: Record<string, unknown>, options?: { merge?: boolean }): Promise<unknown>;
    };
  };
}

export interface NominatimLookupOptions {
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  timeoutMs?: number;
  maxResponseBytes?: number;
  acceptLanguage?: string;
  persistentCache?: NominatimPersistentCache | null;
  max429Retries?: number;
  baseUrl?: string;
  apiKey?: string | null;
  env?: NodeJS.ProcessEnv;
  userAgent?: string;
  referer?: string;
  readJson?: <T>(res: Response, label: string) => Promise<T>;
}

export interface NominatimSearchOptions extends NominatimLookupOptions {
  query: string;
  limit?: number;
  countryCodes?: string;
}

export interface NominatimReverseOptions extends NominatimLookupOptions {
  lat: number;
  lng: number;
}

export interface NominatimGatewayResult {
  records: NominatimPlaceRecord[];
  cached: boolean;
  baseUrl: string;
}

export class NominatimRateLimitError extends Error {
  readonly status = 429;
  readonly retryAfterMs: number;

  constructor(message: string, retryAfterMs: number) {
    super(message);
    this.name = 'NominatimRateLimitError';
    this.retryAfterMs = retryAfterMs;
  }
}

function createAbortError(message = 'Nominatim request aborted'): Error {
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isDisallowedUserAgent(value: string): boolean {
  const lower = value.toLowerCase();
  return (
    lower.includes('ops@capewise.example') ||
    lower.includes('mozilla/5.0') ||
    lower.includes('chrome/') ||
    lower.includes('safari/') ||
    !value.includes('(') ||
    !value.includes(')')
  );
}

const PLACEHOLDER_DOMAINS = ['example.com', 'example.org', 'example.net', 'example'] as const;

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

function parseAllowedHttpHosts(env: NodeJS.ProcessEnv): Set<string> {
  const raw = env.GEOCODER_ALLOWED_HTTP_HOSTS;
  if (!raw) return new Set();
  const hosts = new Set<string>();
  for (const part of raw.split(',')) {
    const normalized = part.trim().toLowerCase().replace(/\.+$/, '');
    if (!normalized || isCloudMetadataOrLinkLocalHost(normalized)) continue;
    hosts.add(normalized);
  }
  return hosts;
}

/**
 * Resolves the configured Nominatim base URL.
 * Uses GEOCODER_NOMINATIM_BASE_URL or NOMINATIM_BASE_URL when set to a valid
 * http(s) URL, otherwise defaults to the public OSM Nominatim endpoint.
 * Rejects cloud metadata / link-local hosts, embedded credentials, and
 * non-allowlisted cleartext `http:` URLs in production.
 */
export function getNominatimBaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const raw = env.GEOCODER_NOMINATIM_BASE_URL?.trim() || env.NOMINATIM_BASE_URL?.trim();
  if (!raw) {
    return DEFAULT_NOMINATIM_BASE_URL;
  }
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return DEFAULT_NOMINATIM_BASE_URL;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return DEFAULT_NOMINATIM_BASE_URL;
  }
  if (parsed.username || parsed.password) {
    throw new Error('Configured Nominatim base URL must not include embedded credentials.');
  }
  const hostname = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  if (isCloudMetadataOrLinkLocalHost(hostname)) {
    throw new Error(
      `Configured Nominatim base URL must not target cloud metadata or link-local address "${hostname}".`,
    );
  }
  if (env.NODE_ENV === 'production' && parsed.protocol === 'http:') {
    const allowedHttpHosts = parseAllowedHttpHosts(env);
    if (!allowedHttpHosts.has(hostname)) {
      throw new Error(
        `Configured Nominatim base URL must use https: in production unless "${hostname}" is explicitly allowlisted via GEOCODER_ALLOWED_HTTP_HOSTS.`,
      );
    }
  }
  return raw.replace(/\/+$/, '');
}

/** True when the resolved or supplied base URL targets the public OSM Nominatim host. */
export function isPublicNominatimHost(baseUrl: string = getNominatimBaseUrl()): boolean {
  try {
    const hostname = new URL(baseUrl).hostname.toLowerCase();
    return (
      hostname === PUBLIC_NOMINATIM_HOST ||
      hostname.endsWith(`.${PUBLIC_NOMINATIM_HOST}`)
    );
  } catch {
    return true;
  }
}

/** True when an operator configured a non-public self-hosted GEOCODER_NOMINATIM_BASE_URL or NOMINATIM_BASE_URL. */
export function hasPrivateNominatimBaseUrl(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = env.GEOCODER_NOMINATIM_BASE_URL?.trim() || env.NOMINATIM_BASE_URL?.trim();
  if (!raw) return false;
  try {
    const validated = getNominatimBaseUrl(env);
    return !isPublicNominatimHost(validated);
  } catch {
    return false;
  }
}

/**
 * Returns the hostnames that agent-core egress guards must permit for Nominatim.
 * Always includes public nominatim.openstreetmap.org, plus any custom host
 * configured via NOMINATIM_BASE_URL.
 */
export function getNominatimEgressHosts(): string[] {
  const hosts = new Set<string>([PUBLIC_NOMINATIM_HOST]);
  try {
    const baseUrl = getNominatimBaseUrl();
    const hostname = new URL(baseUrl).hostname.toLowerCase();
    if (hostname) {
      hosts.add(hostname);
    }
  } catch {
    // Fallback to default public host only.
  }
  return Array.from(hosts);
}

/**
 * Builds a compliant OSM Nominatim User-Agent header from server environment
 * variables (GEOCODER_USER_AGENT, NOMINATIM_USER_AGENT, NOMINATIM_CONTACT_EMAIL,
 * NOMINATIM_CONTACT). Rejects placeholder contacts (ops@capewise.example) and
 * spoofed browser UAs.
 */
export function getNominatimUserAgent(env: NodeJS.ProcessEnv = process.env): string {
  const customUserAgent =
    env.GEOCODER_USER_AGENT?.trim() || env.NOMINATIM_USER_AGENT?.trim();
  if (customUserAgent && !isDisallowedUserAgent(customUserAgent)) {
    return customUserAgent;
  }

  const candidateContacts = [
    env.NOMINATIM_CONTACT_EMAIL?.trim(),
    env.NOMINATIM_CONTACT?.trim(),
  ];
  for (const contact of candidateContacts) {
    if (contact && !isPlaceholderContact(contact)) {
      return `CapeWise/1.0 (${contact})`;
    }
  }

  return `CapeWise/1.0 (${DEFAULT_NOMINATIM_CONTACT})`;
}

/**
 * Builds the Referer header for Nominatim requests from NOMINATIM_REFERER or
 * APP_URL when valid, defaulting to the CapeWise web app origin.
 */
export function getNominatimReferer(env: NodeJS.ProcessEnv = process.env): string {
  const candidates = [
    env.NOMINATIM_REFERER?.trim(),
    env.APP_URL?.trim(),
  ];
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      const parsed = new URL(candidate);
      if (
        (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
        !isPlaceholderHost(parsed.hostname)
      ) {
        return candidate;
      }
    } catch {
      // Ignore invalid URL candidates.
    }
  }
  return DEFAULT_NOMINATIM_CONTACT;
}

/** Returns the complete compliant header set for outbound Nominatim calls. */
export function getNominatimHeaders(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  return {
    Accept: 'application/json',
    'User-Agent': getNominatimUserAgent(env),
    Referer: getNominatimReferer(env),
  };
}

/**
 * Parses an HTTP Retry-After header value (either delta-seconds or HTTP-date)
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

function hashCacheKeyToDocId(key: string): string {
  // Deterministic 64-bit FNV-1a-like two-lane hex hash (no node:crypto import).
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < key.length; i++) {
    const ch = key.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `nom_${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

/**
 * Wraps an optional Firestore getter into a best-effort persistent cache
 * backing the shared Nominatim gateway. Errors are swallowed so Firestore
 * outages never break geocoding.
 */
export function createFirestoreNominatimCache(
  getDb: () => FirestoreLike | null,
  collectionName: string = DEFAULT_PERSISTENT_CACHE_COLLECTION,
): NominatimPersistentCache {
  return {
    async get(key: string): Promise<NominatimPersistentCacheEntry | null> {
      try {
        const db = getDb();
        if (!db) return null;
        const docId = hashCacheKeyToDocId(key);
        const snap = await db.collection(collectionName).doc(docId).get();
        if (!snap.exists) return null;
        const data = snap.data();
        if (!data || data.key !== key) return null;
        const expiresAt = Number(data.expiresAt);
        const fetchedLimit = Number(data.fetchedLimit ?? 1);
        const records = Array.isArray(data.records)
          ? (data.records as NominatimPlaceRecord[])
          : null;
        if (!records || !Number.isFinite(expiresAt)) return null;
        return { records, fetchedLimit, expiresAt };
      } catch {
        return null;
      }
    },
    async set(key: string, entry: NominatimPersistentCacheEntry): Promise<void> {
      try {
        const db = getDb();
        if (!db) return;
        const docId = hashCacheKeyToDocId(key);
        await db.collection(collectionName).doc(docId).set(
          {
            key,
            records: entry.records,
            fetchedLimit: entry.fetchedLimit,
            expiresAt: entry.expiresAt,
            updatedAt: new Date().toISOString(),
          },
          { merge: true },
        );
      } catch {
        // Best-effort persistence only.
      }
    },
  };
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

function normalizeRawNominatimPayload(
  raw: unknown,
  mode: 'forward' | 'reverse',
): NominatimPlaceRecord[] {
  if (mode === 'forward') {
    if (Array.isArray(raw)) {
      return raw.filter((item): item is NominatimPlaceRecord => isRecord(item) && !('error' in item));
    }
    if (isRecord(raw) && Array.isArray(raw.results)) {
      return raw.results.filter(
        (item): item is NominatimPlaceRecord => isRecord(item) && !('error' in item),
      );
    }
    return [];
  }

  // Reverse mode: Nominatim returns a single JSON object (or { error: ... }).
  // Some test mocks also return a single-element array.
  if (Array.isArray(raw)) {
    return raw.filter((item): item is NominatimPlaceRecord => isRecord(item) && !('error' in item));
  }
  if (isRecord(raw) && !('error' in raw) && (raw.lat != null || raw.lon != null)) {
    return [raw as unknown as NominatimPlaceRecord];
  }
  return [];
}

interface CacheEntry {
  records: NominatimPlaceRecord[];
  fetchedLimit: number;
  expiresAt: number;
}

interface InFlightEntry {
  promise: Promise<NominatimPlaceRecord[]>;
  requestedLimit: number;
}

export interface NominatimGatewayConfig {
  minIntervalMs?: number;
  cacheTtlMs?: number;
  maxCacheEntries?: number;
  now?: () => number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  persistentCache?: NominatimPersistentCache | null;
}

class NominatimPacingQueue {
  private nextAllowedAt = 0;
  private pausedUntil = 0;
  private tail: Promise<void> = Promise.resolve();

  constructor(
    private minIntervalMs: number,
    private now: () => number,
    private sleep: (ms: number, signal?: AbortSignal) => Promise<void>,
  ) {}

  configure(options: {
    minIntervalMs?: number;
    now?: () => number;
    sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  }): void {
    if (options.minIntervalMs !== undefined) {
      this.minIntervalMs = Math.max(0, options.minIntervalMs);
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
    this.tail = Promise.resolve();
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

  async schedule<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    if (signal?.aborted) {
      throw createAbortError();
    }

    const turn = this.tail.then(async () => {
      if (signal?.aborted) {
        throw createAbortError();
      }
      // Loop because a concurrent 429 could extend pausedUntil while we sleep.
      while (true) {
        const targetTime = Math.max(this.nextAllowedAt, this.pausedUntil);
        const waitMs = targetTime - this.now();
        if (waitMs <= 0) break;
        await this.sleep(waitMs, signal);
        if (signal?.aborted) {
          throw createAbortError();
        }
      }
      this.nextAllowedAt = this.now() + this.minIntervalMs;
    });

    // Keep the shared chain healthy even if an individual waiter aborts.
    this.tail = turn.catch(() => undefined);

    await turn;
    return fn();
  }
}

export class NominatimGateway {
  private readonly cache = new Map<string, CacheEntry>();
  private readonly inFlight = new Map<string, InFlightEntry>();
  private readonly queue: NominatimPacingQueue;
  private cacheTtlMs: number;
  private maxCacheEntries: number;
  private now: () => number;
  private defaultPersistentCache: NominatimPersistentCache | null;

  constructor(config: NominatimGatewayConfig = {}) {
    this.now = config.now ?? Date.now;
    this.cacheTtlMs = config.cacheTtlMs ?? DEFAULT_NOMINATIM_CACHE_TTL_MS;
    this.maxCacheEntries = config.maxCacheEntries ?? DEFAULT_NOMINATIM_CACHE_MAX_ENTRIES;
    this.defaultPersistentCache = config.persistentCache ?? null;
    this.queue = new NominatimPacingQueue(
      config.minIntervalMs ?? DEFAULT_NOMINATIM_MIN_INTERVAL_MS,
      this.now,
      config.sleep ?? defaultSleep,
    );
  }

  setDefaultPersistentCache(cache: NominatimPersistentCache | null): void {
    this.defaultPersistentCache = cache;
  }

  clearCache(): void {
    this.cache.clear();
    this.inFlight.clear();
  }

  resetForTesting(config: NominatimGatewayConfig = {}): void {
    this.cache.clear();
    this.inFlight.clear();
    if (config.now !== undefined) {
      this.now = config.now;
    } else if (config.now === undefined && Object.keys(config).length === 0) {
      this.now = Date.now;
    }
    if (config.cacheTtlMs !== undefined) {
      this.cacheTtlMs = config.cacheTtlMs;
    }
    if (config.maxCacheEntries !== undefined) {
      this.maxCacheEntries = config.maxCacheEntries;
    }
    if (config.persistentCache !== undefined) {
      this.defaultPersistentCache = config.persistentCache;
    }
    this.queue.configure({
      minIntervalMs: config.minIntervalMs ?? DEFAULT_NOMINATIM_MIN_INTERVAL_MS,
      now: this.now,
      sleep: config.sleep ?? defaultSleep,
    });
    this.queue.reset();
  }

  configureRateLimitForTesting(minIntervalMs: number): void {
    this.queue.configure({ minIntervalMs });
    this.queue.reset();
  }

  private getMemoryCache(key: string, minLimit: number): NominatimPlaceRecord[] | null {
    const entry = this.cache.get(key);
    if (!entry) return null;
    if (this.now() >= entry.expiresAt) {
      this.cache.delete(key);
      return null;
    }
    if (entry.fetchedLimit < minLimit && entry.records.length >= entry.fetchedLimit) {
      return null;
    }
    // Refresh LRU order.
    this.cache.delete(key);
    this.cache.set(key, entry);
    return entry.records;
  }

  private setMemoryCache(key: string, records: NominatimPlaceRecord[], fetchedLimit: number): CacheEntry {
    const entry: CacheEntry = {
      records,
      fetchedLimit,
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
    return entry;
  }

  private async executeFetchWithRetry(
    url: string,
    mode: 'forward' | 'reverse',
    baseUrl: string,
    options: NominatimLookupOptions,
  ): Promise<NominatimPlaceRecord[]> {
    const fetchImpl = options.fetchImpl ?? globalThis.fetch;
    const timeoutMs = options.timeoutMs ?? DEFAULT_NOMINATIM_TIMEOUT_MS;
    const maxResponseBytes = options.maxResponseBytes ?? MAX_RESPONSE_BYTES;
    const max429Retries = options.max429Retries ?? 1;
    const usePublicQueue = isPublicNominatimHost(baseUrl);

    let attempt = 0;
    while (true) {
      if (options.signal?.aborted) {
        throw createAbortError();
      }

      const runDispatch = async (): Promise<{
        ok: boolean;
        status: number;
        retryAfterMs: number;
        records?: NominatimPlaceRecord[];
      }> => {
        const env = options.env ?? process.env;
        const headers = getNominatimHeaders(env);
        if (options.userAgent && !isDisallowedUserAgent(options.userAgent.trim())) {
          headers['User-Agent'] = options.userAgent.trim();
        }
        if (options.referer) {
          try {
            const parsedRef = new URL(options.referer.trim());
            if (
              (parsedRef.protocol === 'http:' || parsedRef.protocol === 'https:') &&
              !isPlaceholderHost(parsedRef.hostname)
            ) {
              headers.Referer = options.referer.trim();
            }
          } catch {
            // Keep compliant default Referer.
          }
        }
        const res = await fetchImpl(url, {
          method: 'GET',
          headers,
          signal: buildCombinedSignal(timeoutMs, options.signal),
        });

        if (res.status === 429) {
          const retryAfterMs = parseRetryAfterMs(
            res.headers?.get?.('retry-after'),
            this.now(),
          );
          this.queue.pauseFor(retryAfterMs);
          return { ok: false, status: 429, retryAfterMs };
        }

        if (!res.ok) {
          throw new Error(`Nominatim HTTP ${res.status} (${mode} geocode)`);
        }

        const raw = options.readJson
          ? await options.readJson<unknown>(res, 'Nominatim response')
          : await readBoundedJson<unknown>(res, {
              maxBytes: maxResponseBytes,
              label: 'Nominatim response',
            });
        return {
          ok: true,
          status: res.status,
          retryAfterMs: 0,
          records: normalizeRawNominatimPayload(raw, mode),
        };
      };

      const outcome = usePublicQueue
        ? await this.queue.schedule(runDispatch, options.signal)
        : await runDispatch();

      if (outcome.ok) {
        return outcome.records ?? [];
      }

      // HTTP 429 handled: queue is already paused for outcome.retryAfterMs.
      if (
        attempt < max429Retries &&
        outcome.retryAfterMs <= MAX_AUTO_RETRY_WAIT_MS &&
        !options.signal?.aborted
      ) {
        attempt += 1;
        // For private hosts that bypass the public queue, still honor Retry-After.
        if (!usePublicQueue && outcome.retryAfterMs > 0) {
          await defaultSleep(outcome.retryAfterMs, options.signal);
        }
        continue;
      }

      throw new NominatimRateLimitError(
        `Nominatim HTTP 429 (${mode} geocode); retry after ${outcome.retryAfterMs}ms`,
        outcome.retryAfterMs,
      );
    }
  }

  private async lookup(
    cacheKey: string,
    url: string,
    mode: 'forward' | 'reverse',
    requestedLimit: number,
    baseUrl: string,
    options: NominatimLookupOptions,
  ): Promise<NominatimGatewayResult> {
    if (options.signal?.aborted) {
      throw createAbortError();
    }

    const memHit = this.getMemoryCache(cacheKey, requestedLimit);
    if (memHit !== null) {
      return {
        records: mode === 'forward' ? memHit.slice(0, requestedLimit) : memHit,
        cached: true,
        baseUrl,
      };
    }

    const existing = this.inFlight.get(cacheKey);
    if (existing && existing.requestedLimit >= requestedLimit) {
      const records = await raceWithSignal(existing.promise, options.signal);
      return {
        records: mode === 'forward' ? records.slice(0, requestedLimit) : records,
        cached: false,
        baseUrl,
      };
    }

    const persistentCache =
      options.persistentCache !== undefined
        ? options.persistentCache
        : this.defaultPersistentCache;

    let hitPersistent = false;
    const loader = (async (): Promise<NominatimPlaceRecord[]> => {
      if (persistentCache) {
        const persisted = await persistentCache.get(cacheKey);
        if (
          persisted &&
          this.now() < persisted.expiresAt &&
          (persisted.fetchedLimit >= requestedLimit ||
            persisted.records.length < persisted.fetchedLimit)
        ) {
          hitPersistent = true;
          this.cache.set(cacheKey, persisted);
          return persisted.records;
        }
      }

      const records = await this.executeFetchWithRetry(url, mode, baseUrl, options);
      const saved = this.setMemoryCache(cacheKey, records, requestedLimit);
      if (persistentCache) {
        await persistentCache.set(cacheKey, saved);
      }
      return records;
    })();

    const tracked = loader.finally(() => {
      if (this.inFlight.get(cacheKey)?.promise === tracked) {
        this.inFlight.delete(cacheKey);
      }
    });

    this.inFlight.set(cacheKey, { promise: tracked, requestedLimit });

    try {
      const records = await tracked;
      return {
        records: mode === 'forward' ? records.slice(0, requestedLimit) : records,
        cached: hitPersistent,
        baseUrl,
      };
    } catch (err) {
      if (isAbortError(err)) {
        throw err;
      }
      throw err;
    }
  }

  async search(options: NominatimSearchOptions): Promise<NominatimGatewayResult> {
    const trimmedQuery = options.query.trim();
    const limit = Math.min(Math.max(options.limit ?? 5, 1), 10);
    const acceptLanguage = (options.acceptLanguage ?? 'en').trim() || 'en';
    const countryCodes = options.countryCodes?.trim().toLowerCase() ?? '';
    const baseUrl = options.baseUrl
      ? options.baseUrl.trim().replace(/\/+$/, '')
      : getNominatimBaseUrl(options.env ?? process.env);

    const normalizedQuery = trimmedQuery.toLowerCase().replace(/\s+/g, ' ');
    const key = `${baseUrl}|forward:${normalizedQuery}|cc=${countryCodes}|lang=${acceptLanguage}`;

    const url = new URL(`${baseUrl}/search`);
    url.searchParams.set('q', trimmedQuery);
    url.searchParams.set('format', 'jsonv2');
    url.searchParams.set('limit', String(limit));
    url.searchParams.set('accept-language', acceptLanguage);
    if (countryCodes) {
      url.searchParams.set('countrycodes', countryCodes);
    }
    if (options.apiKey) {
      url.searchParams.set('key', options.apiKey);
    }

    return this.lookup(key, url.toString(), 'forward', limit, baseUrl, options);
  }

  async reverse(options: NominatimReverseOptions): Promise<NominatimGatewayResult> {
    const acceptLanguage = (options.acceptLanguage ?? 'en').trim() || 'en';
    const baseUrl = options.baseUrl
      ? options.baseUrl.trim().replace(/\/+$/, '')
      : getNominatimBaseUrl(options.env ?? process.env);
    const key = `${baseUrl}|reverse:${options.lng.toFixed(6)},${options.lat.toFixed(6)}|lang=${acceptLanguage}`;

    const url = new URL(`${baseUrl}/reverse`);
    url.searchParams.set('lat', String(options.lat));
    url.searchParams.set('lon', String(options.lng));
    url.searchParams.set('format', 'jsonv2');
    url.searchParams.set('accept-language', acceptLanguage);
    if (options.apiKey) {
      url.searchParams.set('key', options.apiKey);
    }

    return this.lookup(key, url.toString(), 'reverse', 1, baseUrl, options);
  }
}

export const sharedNominatimGateway = new NominatimGateway();

export function searchNominatim(
  options: NominatimSearchOptions,
): Promise<NominatimGatewayResult> {
  return sharedNominatimGateway.search(options);
}

export function reverseNominatim(
  options: NominatimReverseOptions,
): Promise<NominatimGatewayResult> {
  return sharedNominatimGateway.reverse(options);
}

export function configureDefaultNominatimPersistentCache(
  cache: NominatimPersistentCache | null,
): void {
  sharedNominatimGateway.setDefaultPersistentCache(cache);
}

export function clearNominatimGatewayCacheForTesting(): void {
  sharedNominatimGateway.clearCache();
}

export function configureNominatimRateLimitForTesting(minIntervalMs: number): void {
  sharedNominatimGateway.configureRateLimitForTesting(minIntervalMs);
}

export function resetNominatimGatewayForTesting(
  config: NominatimGatewayConfig = {},
): void {
  sharedNominatimGateway.resetForTesting(config);
}
