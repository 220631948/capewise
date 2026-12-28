/**
 * ============================================================
 * FILE: src/lib/sentry.ts
 * PURPOSE:
 *   Lazy dynamic frontend Sentry error tracking facade for CapeWise.
 *   Keeps @sentry/react out of the eager entry bundle via single-flight
 *   dynamic import, queues pre-init exceptions/messages in a bounded
 *   in-memory buffer, and attaches privacy & POPIA data scrubbing guards.
 *
 * RESPONSIBILITIES:
 *   - Keep configuration resolution and POPIA redaction synchronous
 *   - Defer @sentry/react loading after first paint when telemetry is enabled
 *   - Avoid downloading @sentry/react entirely when disabled (missing DSN,
 *     VITE_DISABLE_SENTRY=true, or localhost without opt-in)
 *   - Buffer up to 25 pre-init captureException / captureMessage / React 19
 *     error handler calls and flush them in FIFO order after Sentry.init()
 *   - Scrub sensitive personal data, ownership info, API keys, and
 *     truncate GPS coordinates to 2 decimal places (POPIA compliance)
 *
 * ARCHITECTURE ROLE:
 *   Client-side observability facade under src/lib/ for application monitoring.
 *
 * KEY ELEMENTS:
 *   - initSentry: synchronous bootstrap that schedules deferred SDK load
 *   - captureException / captureMessage: lazy-loading error dispatch wrappers
 *   - reactErrorHandler: lightweight React 19 createRoot error hook factory
 *   - beforeSendScrubber / scrubText / truncateCoordinates: POPIA guards
 *
 * DEPENDENCIES:
 *   - @sentry/react (types only at top level; dynamic import at runtime)
 *   - ../utils/popiaScrubber (CLIENT_POPIA_PROFILE)
 *   - ../utils/sentryScrubber (scrubSentryText, scrubSentryEvent)
 *
 * DATA FLOW:
 *   Input:
 *     Unhandled exceptions, React crashes, manual error captures
 *   Output:
 *     Sanitized, anonymized Sentry error and transaction payloads
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Converted static @sentry/react import to a single-flight
 *     lazy dynamic facade with a 25-entry pre-init queue, lightweight
 *     reactErrorHandler factory, and removed unused SentryErrorBoundary /
 *     default exports so @sentry/react splits into an async vendor-sentry chunk.
 *   - 2026-12-26: Added configurable release/environment resolution (VITE_SENTRY_RELEASE /
 *     VITE_SENTRY_ENVIRONMENT), optional localhost opt-in (VITE_SENTRY_ENABLE_DEV=true),
 *     and exported reactErrorHandler for React 19 createRoot hooks.
 *   - 2026-12-26: Delegated scrubText and beforeSendScrubber to pure shared
 *     modules src/utils/popiaScrubber.ts and src/utils/sentryScrubber.ts.
 *   - 2026-11-07: Gated envelope transmission on localhost/127.0.0.1 or VITE_DISABLE_SENTRY=true to prevent net::ERR_INTERNET_DISCONNECTED in offline sandbox audits.
 *   - 2026-11-01: Initial implementation with POPIA scrubbing and React 19 support
 *
 * AI AGENT NOTES:
 *   - Never add a top-level runtime import of @sentry/react in this file;
 *     keep it strictly `import type` + dynamic `import('@sentry/react')`.
 *   - Never log raw API keys, bearer tokens, erf owner names, or full-precision coordinates
 * ============================================================
 */
import type * as Sentry from '@sentry/react';
import type { ErrorInfo } from 'react';
import { CLIENT_POPIA_PROFILE } from '../utils/popiaScrubber';
import { scrubSentryEvent, scrubSentryText } from '../utils/sentryScrubber';

type SentryModule = typeof import('@sentry/react');
type CaptureExceptionHint = Parameters<typeof Sentry.captureException>[1];
type CaptureMessageContext = Parameters<typeof Sentry.captureMessage>[1];

export interface ReactErrorInfoLike {
  componentStack?: string | null | undefined;
}

type PendingSentryEvent =
  | {
      kind: 'exception';
      exception: unknown;
      hint?: CaptureExceptionHint;
    }
  | {
      kind: 'message';
      message: string;
      captureContext?: CaptureMessageContext;
    }
  | {
      kind: 'reactError';
      error: unknown;
      errorInfo: ReactErrorInfoLike;
      callback?: (error: unknown, errorInfo: ReactErrorInfoLike, eventId: string) => void;
    };

export const MAX_PRE_INIT_QUEUE_SIZE = 25;

const DEFERRED_LOAD_IDLE_TIMEOUT_MS = 2000;
const DEFERRED_LOAD_FALLBACK_DELAY_MS = 50;

export interface ClientSentryEnv {
  VITE_SENTRY_DSN?: string;
  VITE_SENTRY_ENVIRONMENT?: string;
  VITE_SENTRY_RELEASE?: string;
  VITE_SENTRY_ENABLE_DEV?: string;
  VITE_DISABLE_SENTRY?: string;
  VITE_GIT_SHA?: string;
  VITE_COMMIT_SHA?: string;
  MODE?: string;
  PROD?: boolean;
}

export interface ClientSentryConfig {
  dsn: string;
  enabled: boolean;
  environment: string;
  release: string;
  tracesSampleRate: number;
}

export const CAPEWISE_SENTRY_DSN =
  (typeof process !== 'undefined' && process.env.SENTRY_DSN) ||
  (typeof import.meta !== 'undefined' && import.meta.env?.VITE_SENTRY_DSN) ||
  '';

/**
 * Recursively sanitize text against POPIA identifiers and secret patterns.
 */
export function scrubText(input: string): string {
  return scrubSentryText(input, { popia: CLIENT_POPIA_PROFILE });
}

/**
 * Truncate coordinate array [lng, lat] to 2 decimal places to hide exact properties
 * while preserving regional spatial context.
 */
export function truncateCoordinates(coords: [number, number]): [number, number] {
  return [
    Math.round(coords[0] * 100) / 100,
    Math.round(coords[1] * 100) / 100,
  ];
}

/**
 * Sentry beforeSend hook to scrub sensitive information before egress.
 */
export function beforeSendScrubber(
  event: Sentry.ErrorEvent,
  _hint?: Sentry.EventHint
): Sentry.ErrorEvent | null {
  return scrubSentryEvent(event, scrubText);
}

const LOCAL_IPV4_RE = /^\d+\.\d+\.\d+\.\d+$/;

/**
 * Returns true for localhost / loopback / raw IPv4 dev hosts.
 */
export function isLocalHostname(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase();
  return (
    normalized === 'localhost' ||
    normalized === '127.0.0.1' ||
    normalized === '::1' ||
    normalized === '[::1]' ||
    LOCAL_IPV4_RE.test(normalized)
  );
}

/**
 * Resolve client Sentry environment from Vite env vars with sensible defaults.
 */
export function resolveClientSentryEnvironment(env?: ClientSentryEnv): string {
  const explicit = env?.VITE_SENTRY_ENVIRONMENT?.trim();
  if (explicit) return explicit;
  const mode = env?.MODE?.trim();
  if (mode) return mode;
  return env?.PROD === true ? 'production' : 'development';
}

/**
 * Resolve client Sentry release from Vite env vars without hardcoding a stale version.
 */
export function resolveClientSentryRelease(env?: ClientSentryEnv): string {
  const explicit = env?.VITE_SENTRY_RELEASE?.trim();
  if (explicit) return explicit;
  const sha = (env?.VITE_GIT_SHA || env?.VITE_COMMIT_SHA || '').trim();
  if (sha) return `capewise@${sha.slice(0, 7)}`;
  return 'capewise@dev';
}

/**
 * Determine whether client Sentry telemetry should activate for the given env and host.
 * Disabled by default on localhost unless VITE_SENTRY_ENABLE_DEV=true is explicitly set.
 */
export function shouldEnableClientSentry(
  env?: ClientSentryEnv,
  hostname?: string
): boolean {
  const dsn = (env?.VITE_SENTRY_DSN || '').trim();
  if (!dsn) return false;
  if (env?.VITE_DISABLE_SENTRY === 'true') return false;

  const host =
    hostname ?? (typeof window !== 'undefined' ? window.location.hostname : '');
  const isLocal = host ? isLocalHostname(host) : false;
  const devOptIn = env?.VITE_SENTRY_ENABLE_DEV === 'true';

  if (isLocal && !devOptIn) {
    return false;
  }
  return true;
}

/**
 * Resolve the complete client Sentry configuration for initialization or testing.
 */
export function getClientSentryConfig(
  env?: ClientSentryEnv,
  hostname?: string
): ClientSentryConfig {
  const runtimeEnv: ClientSentryEnv =
    env ??
    (typeof import.meta !== 'undefined' && import.meta.env
      ? (import.meta.env as unknown as ClientSentryEnv)
      : {});
  const dsn = (runtimeEnv.VITE_SENTRY_DSN || CAPEWISE_SENTRY_DSN || '').trim();
  const effectiveEnv: ClientSentryEnv = dsn
    ? { ...runtimeEnv, VITE_SENTRY_DSN: dsn }
    : runtimeEnv;
  const environment = resolveClientSentryEnvironment(effectiveEnv);
  const isProd = effectiveEnv.PROD === true || environment === 'production';

  return {
    dsn,
    enabled: shouldEnableClientSentry(effectiveEnv, hostname),
    environment,
    release: resolveClientSentryRelease(effectiveEnv),
    tracesSampleRate: isProd ? 0.1 : 1.0,
  };
}

// ── Lazy single-flight SDK loader & bounded pre-init queue ──────────────────

const defaultSentryLoader = (): Promise<SentryModule> => import('@sentry/react');

let sentryLoader: () => Promise<SentryModule> = defaultSentryLoader;
let sentryModulePromise: Promise<SentryModule | null> | null = null;
let loadedSentryModule: SentryModule | null = null;
let sentryInitialized = false;
let initResolved = false;
let activeConfig: ClientSentryConfig | null = null;
let cancelScheduledLoad: (() => void) | null = null;
const pendingQueue: PendingSentryEvent[] = [];

function clearScheduledLoad(): void {
  if (cancelScheduledLoad) {
    const cancel = cancelScheduledLoad;
    cancelScheduledLoad = null;
    cancel();
  }
}

function resolveActiveConfig(): ClientSentryConfig | null {
  if (initResolved) {
    return activeConfig;
  }
  const config = getClientSentryConfig();
  if (!config.enabled || !config.dsn) {
    return null;
  }
  activeConfig = config;
  return config;
}

function enqueuePendingEvent(entry: PendingSentryEvent): void {
  if (pendingQueue.length >= MAX_PRE_INIT_QUEUE_SIZE) {
    return;
  }
  pendingQueue.push(entry);
}

function flushPendingQueue(sentry: SentryModule): void {
  const queued = pendingQueue.splice(0, pendingQueue.length);
  for (const entry of queued) {
    try {
      if (entry.kind === 'exception') {
        sentry.captureException(entry.exception, entry.hint);
      } else if (entry.kind === 'message') {
        sentry.captureMessage(entry.message, entry.captureContext);
      } else if (entry.kind === 'reactError') {
        if (typeof sentry.reactErrorHandler === 'function') {
          const handler = sentry.reactErrorHandler(entry.callback);
          handler(entry.error, entry.errorInfo);
        } else {
          sentry.captureException(entry.error, {
            extra: {
              componentStack: entry.errorInfo.componentStack,
            },
          });
        }
      }
    } catch {
      // Never allow telemetry flush failures to disrupt application execution.
    }
  }
}

/**
 * Single-flight dynamic import and initialization of `@sentry/react`.
 * Swallows import failures (offline/ad-blocker) and safely clears the queue.
 */
function loadAndInitSentry(): Promise<SentryModule | null> {
  clearScheduledLoad();

  const config = resolveActiveConfig();
  if (!config) {
    return Promise.resolve(null);
  }

  if (loadedSentryModule && sentryInitialized) {
    flushPendingQueue(loadedSentryModule);
    return Promise.resolve(loadedSentryModule);
  }

  if (!sentryModulePromise) {
    let loadPromise: Promise<SentryModule>;
    try {
      loadPromise = sentryLoader();
    } catch (err) {
      loadPromise = Promise.reject(err);
    }

    sentryModulePromise = loadPromise
      .then((mod) => {
        loadedSentryModule = mod;
        if (!sentryInitialized && activeConfig) {
          mod.init({
            dsn: activeConfig.dsn,
            environment: activeConfig.environment,
            release: activeConfig.release,
            // Lightweight performance tracing: 10% in production, 100% in non-prod
            tracesSampleRate: activeConfig.tracesSampleRate,
            ignoreErrors: [/websocket/i],
            beforeSend: beforeSendScrubber,
          });
          sentryInitialized = true;
        }
        flushPendingQueue(mod);
        return mod;
      })
      .catch(() => {
        sentryModulePromise = null;
        pendingQueue.length = 0;
        return null;
      });
  }

  return sentryModulePromise;
}

function scheduleDeferredSentryLoad(): void {
  if (loadedSentryModule || sentryModulePromise || cancelScheduledLoad) {
    return;
  }

  const runLoad = () => {
    cancelScheduledLoad = null;
    void loadAndInitSentry();
  };

  type IdleGlobal = {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    cancelIdleCallback?: (id: number) => void;
  };
  const idleGlobal = globalThis as unknown as IdleGlobal;

  if (typeof idleGlobal.requestIdleCallback === 'function') {
    const handle = idleGlobal.requestIdleCallback(runLoad, {
      timeout: DEFERRED_LOAD_IDLE_TIMEOUT_MS,
    });
    cancelScheduledLoad = () => {
      idleGlobal.cancelIdleCallback?.(handle);
    };
    return;
  }

  const timer = setTimeout(runLoad, DEFERRED_LOAD_FALLBACK_DELAY_MS);
  if (typeof timer === 'object' && timer !== null && 'unref' in timer && typeof timer.unref === 'function') {
    timer.unref();
  }
  cancelScheduledLoad = () => {
    clearTimeout(timer);
  };
}

/**
 * Initialize client-side Sentry error tracking and tracing.
 * Strictly optional: no-op when VITE_SENTRY_DSN is unset or disabled on localhost.
 * When enabled, schedules a single-flight dynamic import of `@sentry/react`
 * after first paint so the SDK stays out of the initial JS bundle.
 */
export function initSentry(
  env?: ClientSentryEnv,
  hostname?: string
): boolean {
  const config = getClientSentryConfig(env, hostname);
  initResolved = true;

  if (!config.dsn) {
    activeConfig = null;
    clearScheduledLoad();
    console.warn('[Sentry] No DSN provided, telemetry disabled');
    return false;
  }

  if (!config.enabled) {
    // Sentry active telemetry is gated off on localhost by default
    // (opt in locally with VITE_SENTRY_ENABLE_DEV=true) to prevent
    // net::ERR_INTERNET_DISCONNECTED and console noise during local runs.
    activeConfig = null;
    clearScheduledLoad();
    return false;
  }

  activeConfig = config;
  scheduleDeferredSentryLoad();
  return true;
}

/**
 * Capture an exception. Delegates directly when `@sentry/react` is loaded;
 * otherwise enqueues in a bounded buffer and triggers immediate SDK loading
 * when telemetry is enabled.
 */
export function captureException(
  exception: unknown,
  hint?: CaptureExceptionHint
): string {
  if (loadedSentryModule && sentryInitialized) {
    return loadedSentryModule.captureException(exception, hint);
  }
  if (!resolveActiveConfig()) {
    return '';
  }
  enqueuePendingEvent({ kind: 'exception', exception, hint });
  void loadAndInitSentry();
  return '';
}

/**
 * Capture a message. Delegates directly when `@sentry/react` is loaded;
 * otherwise enqueues in a bounded buffer and triggers immediate SDK loading
 * when telemetry is enabled.
 */
export function captureMessage(
  message: string,
  captureContext?: CaptureMessageContext
): string {
  if (loadedSentryModule && sentryInitialized) {
    return loadedSentryModule.captureMessage(message, captureContext);
  }
  if (!resolveActiveConfig()) {
    return '';
  }
  enqueuePendingEvent({ kind: 'message', message, captureContext });
  void loadAndInitSentry();
  return '';
}

/**
 * Lightweight factory returning a React 19 `onUncaughtError` / `onRecoverableError`
 * callback. Forwards directly to `@sentry/react`'s `reactErrorHandler` once loaded,
 * or queues the error with `errorInfo.componentStack` and triggers immediate SDK load.
 */
export function reactErrorHandler<T extends ReactErrorInfoLike = ErrorInfo>(
  callback?: (error: unknown, errorInfo: T, eventId: string) => void
): (error: unknown, errorInfo: T) => void {
  let boundSdkHandler: ((error: unknown, errorInfo: T) => void) | null = null;
  let boundSdkModule: SentryModule | null = null;

  return (error: unknown, errorInfo: T): void => {
    if (loadedSentryModule && sentryInitialized) {
      if (boundSdkModule !== loadedSentryModule || !boundSdkHandler) {
        boundSdkModule = loadedSentryModule;
        boundSdkHandler =
          typeof loadedSentryModule.reactErrorHandler === 'function'
            ? loadedSentryModule.reactErrorHandler<T>(callback)
            : (err, info) => {
                const eventId = loadedSentryModule!.captureException(err, {
                  extra: { componentStack: info?.componentStack },
                });
                callback?.(err, info, eventId);
              };
      }
      boundSdkHandler(error, errorInfo);
      return;
    }

    if (!resolveActiveConfig()) {
      return;
    }

    enqueuePendingEvent({
      kind: 'reactError',
      error,
      errorInfo: {
        ...errorInfo,
        componentStack: errorInfo?.componentStack,
      },
      callback: callback as
        | ((error: unknown, errorInfo: ReactErrorInfoLike, eventId: string) => void)
        | undefined,
    });
    void loadAndInitSentry();
  };
}

/**
 * Test-only helper to override the dynamic `@sentry/react` loader.
 */
export function __setClientSentryLoaderForTests(
  loader: (() => Promise<SentryModule>) | null
): void {
  sentryLoader = loader ?? defaultSentryLoader;
}

/**
 * Test-only helper to reset in-memory lazy Sentry state and pending timers.
 */
export function __resetClientSentryForTests(): void {
  clearScheduledLoad();
  sentryLoader = defaultSentryLoader;
  sentryModulePromise = null;
  loadedSentryModule = null;
  sentryInitialized = false;
  initResolved = false;
  activeConfig = null;
  pendingQueue.length = 0;
}
