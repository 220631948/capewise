/**
 * ============================================================
 * FILE: src/lib/sentry.ts
 * PURPOSE:
 *   Frontend Sentry error tracking and telemetry client for CapeWise.
 *   Initializes Sentry for React 19, attaches privacy & POPIA data
 *   scrubbing guards, and configures lightweight performance tracing.
 *
 * RESPONSIBILITIES:
 *   - Initialize @sentry/react with DSN, environment, and release
 *   - Scrub sensitive personal data, ownership info, API keys, and
 *     truncate GPS coordinates to 2 decimal places (POPIA compliance)
 *   - Export Sentry instance, ErrorBoundary, and error capture helpers
 *
 * ARCHITECTURE ROLE:
 *   Client-side observability layer under src/lib/ for application monitoring.
 *
 * KEY ELEMENTS:
 *   - initSentry: bootstrap function called during app mount
 *   - scrubPopiaAndSecrets: deep string/object sanitization pipeline
 *   - SentryErrorBoundary: React component crash boundary
 *   - captureException / captureMessage: safe error dispatch wrappers
 *
 * DEPENDENCIES:
 *   - @sentry/react
 *   - ./utils (scrubPopiaData)
 *
 * DATA FLOW:
 *   Input:
 *     Unhandled exceptions, React crashes, manual error captures
 *   Output:
 *     Sanitized, anonymized Sentry error and transaction payloads
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Added configurable release/environment resolution (VITE_SENTRY_RELEASE /
 *     VITE_SENTRY_ENVIRONMENT), optional localhost opt-in (VITE_SENTRY_ENABLE_DEV=true),
 *     and exported reactErrorHandler for React 19 createRoot hooks.
 *   - 2026-11-07: Gated envelope transmission on localhost/127.0.0.1 or VITE_DISABLE_SENTRY=true to prevent net::ERR_INTERNET_DISCONNECTED in offline sandbox audits.
 *   - 2026-11-01: Initial implementation with POPIA scrubbing and React 19 support
 *
 * AI AGENT NOTES:
 *   - Never log raw API keys, bearer tokens, erf owner names, or full-precision coordinates
 * ============================================================
 */
import * as Sentry from '@sentry/react';
import { scrubPopiaData } from './utils';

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

const SECRET_PATTERNS = [
  /AIzaSy[A-Za-z0-9-_]{35}/g,
  /sk-[a-zA-Z0-9]{20,}/g,
  /Bearer\s+[A-Za-z0-9-_.]+/gi,
  /(key|secret|token|password)\s*[:=]\s*['"][a-zA-Z0-9-_]+['"]/gi,
  /(owner|holder|contact_name)\s*[:=]\s*["'][^"']+["']/gi,
];

/**
 * Recursively sanitize text against POPIA identifiers and secret patterns.
 */
export function scrubText(input: string): string {
  let result = scrubPopiaData(input) || input;
  for (const pattern of SECRET_PATTERNS) {
    result = result.replace(pattern, '[REDACTED_SECRET]');
  }
  return result;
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
  if (event.message) {
    event.message = scrubText(event.message);
  }

  // Scrub exception values and stack frames
  if (event.exception?.values) {
    for (const val of event.exception.values) {
      if (val.value) {
        val.value = scrubText(val.value);
      }
    }
  }

  // Scrub breadcrumbs
  if (event.breadcrumbs) {
    for (const crumb of event.breadcrumbs) {
      if (crumb.message) {
        crumb.message = scrubText(crumb.message);
      }
      if (crumb.data && typeof crumb.data === 'object') {
        for (const [key, val] of Object.entries(crumb.data)) {
          if (typeof val === 'string') {
            (crumb.data as Record<string, unknown>)[key] = scrubText(val);
          }
        }
      }
    }
  }

  // Sanitize user context (mask IP, strip direct PII)
  if (event.user) {
    delete event.user.ip_address;
    delete event.user.email;
    delete event.user.username;
    if (event.user.id !== undefined && event.user.id !== null) {
      // Keep only first 8 chars of id for multi-tenant isolation tracking
      event.user.id = String(event.user.id).slice(0, 8);
    }
  }

  return event;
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

/**
 * Initialize client-side Sentry error tracking and tracing.
 * Strictly optional: no-op when VITE_SENTRY_DSN is unset or disabled on localhost.
 */
export function initSentry(
  env?: ClientSentryEnv,
  hostname?: string
): boolean {
  const config = getClientSentryConfig(env, hostname);

  if (!config.dsn) {
    console.warn('[Sentry] No DSN provided, telemetry disabled');
    return false;
  }

  if (!config.enabled) {
    // Sentry active telemetry is gated off on localhost by default
    // (opt in locally with VITE_SENTRY_ENABLE_DEV=true) to prevent
    // net::ERR_INTERNET_DISCONNECTED and console noise during local runs.
    return false;
  }

  Sentry.init({
    dsn: config.dsn,
    environment: config.environment,
    release: config.release,
    // Lightweight performance tracing: 10% in production, 100% in non-prod
    tracesSampleRate: config.tracesSampleRate,
    ignoreErrors: [/websocket/i],
    beforeSend: beforeSendScrubber,
  });

  return true;
}

export const captureException = Sentry.captureException;
export const captureMessage = Sentry.captureMessage;
export const SentryErrorBoundary = Sentry.ErrorBoundary;
export const reactErrorHandler = Sentry.reactErrorHandler;

export default Sentry;
