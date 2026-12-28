/**
 * ============================================================
 * FILE: src/lib/sentryConfig.ts
 * PURPOSE:
 *   Pure client-side Sentry configuration, runtime gating, coordinate
 *   truncation, and POPIA/secret scrubbing helpers with zero runtime
 *   dependency on @sentry/react.
 *
 * RESPONSIBILITIES:
 *   - Resolve client Sentry DSN, environment, release, and sampling config
 *   - Gate Sentry telemetry off without DSN, when VITE_DISABLE_SENTRY=true,
 *     or on localhost unless VITE_SENTRY_ENABLE_DEV=true
 *   - Scrub sensitive personal data, ownership info, and API keys via
 *     src/utils/sentryScrubber.ts (POPIA compliance)
 *   - Truncate GPS coordinates to 2 decimal places
 *
 * ARCHITECTURE ROLE:
 *   Entry-safe observability config layer imported by src/lib/sentry.ts
 *   and src/lib/sentryRuntime.ts so @sentry/react stays out of the initial
 *   critical render bundle.
 *
 * KEY ELEMENTS:
 *   - ClientSentryEnv, ClientSentryConfig, SentryCaptureContext, SentryErrorReporter
 *   - scrubText, truncateCoordinates, beforeSendScrubber
 *   - isLocalHostname, resolveClientSentryEnvironment, resolveClientSentryRelease
 *   - shouldEnableClientSentry, getClientSentryConfig
 *
 * DEPENDENCIES:
 *   - @sentry/react (type-only import, erased at build time)
 *   - ../utils/popiaScrubber (CLIENT_POPIA_PROFILE)
 *   - ../utils/sentryScrubber (scrubSentryText, scrubSentryEvent)
 *
 * DATA FLOW:
 *   Input:
 *     Vite env variables, hostname, raw strings, or Sentry-shaped events
 *   Output:
 *     Resolved ClientSentryConfig, boolean enablement flag, or scrubbed payloads
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Extracted pure config and POPIA scrubbing helpers out of
 *     src/lib/sentry.ts so @sentry/react is only loaded asynchronously by
 *     src/lib/sentryRuntime.ts.
 *
 * AI AGENT NOTES:
 *   - Never add a runtime (non-type) import of @sentry/react in this file.
 *   - Never duplicate POPIA or secret regexes here; delegate to src/utils/sentryScrubber.ts.
 * ============================================================
 */
import type * as Sentry from '@sentry/react';
import { CLIENT_POPIA_PROFILE } from '../utils/popiaScrubber';
import { scrubSentryEvent, scrubSentryText } from '../utils/sentryScrubber';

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

export type SentryCaptureContext = Parameters<typeof Sentry.captureException>[1];

export type SentryErrorReporter = (
  exception: unknown,
  context?: SentryCaptureContext
) => unknown;

export const CAPEWISE_SENTRY_DSN =
  (typeof process !== 'undefined' && process.env.SENTRY_DSN) ||
  (typeof import.meta !== 'undefined' && import.meta.env?.VITE_SENTRY_DSN) ||
  '';

function readDefaultClientEnv(): ClientSentryEnv {
  return typeof import.meta !== 'undefined' && import.meta.env
    ? (import.meta.env as unknown as ClientSentryEnv)
    : {};
}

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
 * When `env` is omitted, reads from `import.meta.env` and `CAPEWISE_SENTRY_DSN`.
 */
export function shouldEnableClientSentry(
  env?: ClientSentryEnv,
  hostname?: string
): boolean {
  const runtimeEnv = env ?? readDefaultClientEnv();
  const dsn = (
    env !== undefined
      ? runtimeEnv.VITE_SENTRY_DSN || ''
      : runtimeEnv.VITE_SENTRY_DSN || CAPEWISE_SENTRY_DSN || ''
  ).trim();
  if (!dsn) return false;
  if (runtimeEnv.VITE_DISABLE_SENTRY === 'true') return false;

  const host =
    hostname ?? (typeof window !== 'undefined' ? window.location.hostname : '');
  const isLocal = host ? isLocalHostname(host) : false;
  const devOptIn = runtimeEnv.VITE_SENTRY_ENABLE_DEV === 'true';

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
  const runtimeEnv: ClientSentryEnv = env ?? readDefaultClientEnv();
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
