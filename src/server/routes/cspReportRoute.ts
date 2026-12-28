/**
 * ============================================================
 * FILE: src/server/routes/cspReportRoute.ts
 * PURPOSE:
 *   Public Express route handler for POST /api/csp-report. Accepts browser
 *   Content-Security-Policy violation reports in both legacy `report-uri`
 *   (`application/csp-report`) and Reporting API (`application/reports+json`)
 *   formats, scrubs sensitive values, logs structured warnings, forwards
 *   scrubbed telemetry to Sentry when enabled, and responds with HTTP 204.
 *
 * RESPONSIBILITIES:
 *   - Parse `application/csp-report`, `application/reports+json`, and
 *     `application/json` with a tight route-scoped body cap (16kb)
 *   - Extract and sanitize key CSP violation fields from legacy and
 *     Reporting API payloads
 *   - Strip query strings, fragments, credentials, `data:` payloads, and
 *     browser-extension paths before applying `scrubServerText`
 *   - Emit a single structured `console.warn` line per valid report request
 *   - Forward warning-level telemetry to Sentry via `Sentry.withScope` and
 *     `captureServerMessage` without ever blocking the HTTP 204 response
 *
 * ARCHITECTURE ROLE:
 *   Public observability route mounted unconditionally in server.ts alongside
 *   `registerHealthRoute`, protected by `cspReportLimiter` and a 16kb body cap.
 *
 * KEY ELEMENTS:
 *   - createCspReportHandler(deps): RequestHandler factory
 *   - registerCspReportRoute(app, deps): mounts rate limiter, JSON parser, and handler
 *   - sanitizeCspUri / extractCspViolations: pure payload extraction & scrubbing helpers
 *
 * DEPENDENCIES:
 *   - express (express.json, Express, RequestHandler)
 *   - ../sentry.ts (Sentry, captureServerMessage, isServerSentryEnabled, scrubServerText)
 *
 * DATA FLOW:
 *   Input: HTTP POST /api/csp-report (public, rate-limited, 16kb cap)
 *   Output: HTTP 204 (empty body) on valid reports, HTTP 400 on malformed bodies,
 *           HTTP 413 on oversized bodies, HTTP 429 when rate-limited
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial implementation to handle browser CSP reports emitted
 *     by `firebase.json` and `src/server/contentSecurityPolicy.ts`.
 *
 * AI AGENT NOTES:
 *   - Route must remain public (browsers do not attach Authorization headers to CSP reports).
 *   - Sentry failures or unset SENTRY_DSN must never block or alter the HTTP 204 response.
 *   - Always strip query strings and browser-extension details before logging or telemetry.
 * ============================================================
 */

import express, { type Express, type RequestHandler } from 'express';
import Sentry, {
  captureServerMessage,
  isServerSentryEnabled,
  scrubServerText,
} from '../sentry.ts';

export const CSP_REPORT_ROUTE_PATH = '/api/csp-report';
export const CSP_REPORT_BODY_LIMIT = '16kb';
export const CSP_REPORT_MAX_BYTES = 16 * 1024;
export const CSP_REPORT_MAX_REPORTS_PER_REQUEST = 10;
export const CSP_REPORT_CONTENT_TYPES = [
  'application/csp-report',
  'application/reports+json',
  'application/json',
];

const MAX_FIELD_LENGTH = 512;

const BROWSER_EXTENSION_SCHEMES = [
  'chrome-extension:',
  'moz-extension:',
  'safari-extension:',
  'safari-web-extension:',
  'ms-browser-extension:',
  'extension:',
];

export interface CspViolationSummary {
  documentUri?: string;
  violatedDirective?: string;
  effectiveDirective?: string;
  blockedUri?: string;
  sourceFile?: string;
  lineNumber?: number;
  columnNumber?: number;
  disposition?: string;
}

export interface CspSentryScopeLike {
  setTag(key: string, value: string): void;
  setExtra(key: string, extra: unknown): void;
}

export interface CspSentryAdapter {
  isEnabled: () => boolean;
  withScope: (callback: (scope: CspSentryScopeLike) => void) => unknown;
  captureMessage: (message: string, level?: 'warning') => unknown;
}

export interface CspReportRouteDependencies {
  limiter?: RequestHandler;
  bodyLimit?: string;
  maxBytes?: number;
  logger?: Pick<Console, 'warn'>;
  sentry?: CspSentryAdapter;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function scrubFieldString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const bounded = trimmed.length > MAX_FIELD_LENGTH ? trimmed.slice(0, MAX_FIELD_LENGTH) : trimmed;
  return scrubServerText(bounded);
}

function extractLineOrColumn(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return Math.trunc(value);
  }
  return undefined;
}

/**
 * Strip query strings, fragments, embedded credentials, `data:` payloads, and
 * browser extension IDs/paths before running server PII/secret scrubbing.
 */
export function sanitizeCspUri(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;

  const lower = trimmed.toLowerCase();

  for (const scheme of BROWSER_EXTENSION_SCHEMES) {
    if (lower.startsWith(scheme)) {
      return `${scheme}//[redacted]`;
    }
  }

  if (lower.startsWith('data:')) {
    return 'data:[redacted]';
  }

  let sanitized = trimmed;
  if (lower.startsWith('http://') || lower.startsWith('https://')) {
    try {
      const parsed = new URL(trimmed);
      sanitized = `${parsed.origin}${parsed.pathname}`;
    } catch {
      sanitized = trimmed.split(/[?#]/, 1)[0] ?? '';
    }
  } else if (lower.startsWith('blob:')) {
    const inner = trimmed.slice(5);
    try {
      const parsed = new URL(inner);
      sanitized = `blob:${parsed.origin}${parsed.pathname}`;
    } catch {
      sanitized = `blob:${(inner.split(/[?#]/, 1)[0] ?? '')}`;
    }
  } else {
    sanitized = trimmed.split(/[?#]/, 1)[0] ?? '';
  }

  const bounded = sanitized.length > MAX_FIELD_LENGTH
    ? sanitized.slice(0, MAX_FIELD_LENGTH)
    : sanitized;
  return scrubServerText(bounded);
}

function extractViolationFromRecord(record: Record<string, unknown>): CspViolationSummary | null {
  const documentUri = sanitizeCspUri(record['document-uri'] ?? record.documentURL);
  const violatedDirective = scrubFieldString(record['violated-directive'] ?? record.violatedDirective);
  const effectiveDirective = scrubFieldString(record['effective-directive'] ?? record.effectiveDirective);
  const blockedUri = sanitizeCspUri(record['blocked-uri'] ?? record.blockedURL);
  const sourceFile = sanitizeCspUri(record['source-file'] ?? record.sourceFile);
  const lineNumber = extractLineOrColumn(record['line-number'] ?? record.lineNumber);
  const columnNumber = extractLineOrColumn(record['column-number'] ?? record.columnNumber);
  const disposition = scrubFieldString(record.disposition);

  const summary: CspViolationSummary = {};
  if (documentUri !== undefined) summary.documentUri = documentUri;
  if (violatedDirective !== undefined) summary.violatedDirective = violatedDirective;
  if (effectiveDirective !== undefined) summary.effectiveDirective = effectiveDirective;
  if (blockedUri !== undefined) summary.blockedUri = blockedUri;
  if (sourceFile !== undefined) summary.sourceFile = sourceFile;
  if (lineNumber !== undefined) summary.lineNumber = lineNumber;
  if (columnNumber !== undefined) summary.columnNumber = columnNumber;
  if (disposition !== undefined) summary.disposition = disposition;

  // Require at least one recognized CSP violation field so arbitrary JSON objects are rejected.
  const hasCoreField =
    summary.documentUri !== undefined ||
    summary.violatedDirective !== undefined ||
    summary.effectiveDirective !== undefined ||
    summary.blockedUri !== undefined ||
    summary.sourceFile !== undefined;

  return hasCoreField ? summary : null;
}

/**
 * Extract normalized CSP violation summaries from either:
 *  - Legacy `report-uri` object: `{ "csp-report": { ... } }`
 *  - Reporting API batch array: `[{ "type": "csp-violation", "url": "...", "body": { ... } }, ...]`
 *  - Single Reporting API envelope: `{ "type": "csp-violation", "body": { ... } }`
 *  - Flat CSP report object: `{ "document-uri": "...", "violated-directive": "...", ... }`
 */
export function extractCspViolations(payload: unknown): CspViolationSummary[] {
  if (Array.isArray(payload)) {
    const results: CspViolationSummary[] = [];
    for (const item of payload) {
      if (results.length >= CSP_REPORT_MAX_REPORTS_PER_REQUEST) break;
      if (!isPlainObject(item)) continue;

      const bodyCandidate = isPlainObject(item.body)
        ? item.body
        : isPlainObject(item['csp-report'])
          ? item['csp-report']
          : item;

      // Preserve envelope `url` as fallback document-uri for Reporting API entries
      const merged: Record<string, unknown> =
        bodyCandidate['document-uri'] === undefined &&
        bodyCandidate.documentURL === undefined &&
        typeof item.url === 'string'
          ? { ...bodyCandidate, documentURL: item.url }
          : bodyCandidate;

      const summary = extractViolationFromRecord(merged);
      if (summary) results.push(summary);
    }
    return results;
  }

  if (!isPlainObject(payload)) {
    return [];
  }

  if ('csp-report' in payload) {
    if (!isPlainObject(payload['csp-report'])) return [];
    const summary = extractViolationFromRecord(payload['csp-report']);
    return summary ? [summary] : [];
  }

  if (isPlainObject(payload.body)) {
    const merged: Record<string, unknown> =
      payload.body['document-uri'] === undefined &&
      payload.body.documentURL === undefined &&
      typeof payload.url === 'string'
        ? { ...payload.body, documentURL: payload.url }
        : payload.body;
    const summary = extractViolationFromRecord(merged);
    return summary ? [summary] : [];
  }

  const summary = extractViolationFromRecord(payload);
  return summary ? [summary] : [];
}

const defaultSentryAdapter: CspSentryAdapter = {
  isEnabled: () => isServerSentryEnabled(),
  withScope: (callback) => Sentry.withScope(callback),
  captureMessage: (message, level) => captureServerMessage(message, level),
};

export function createCspReportHandler(deps: CspReportRouteDependencies = {}): RequestHandler {
  const logger = deps.logger ?? console;
  const sentry = deps.sentry ?? defaultSentryAdapter;
  const maxBytes = deps.maxBytes ?? CSP_REPORT_MAX_BYTES;

  return (req, res) => {
    const contentLengthHeader = req.headers['content-length'];
    const declaredLength = typeof contentLengthHeader === 'string'
      ? Number.parseInt(contentLengthHeader, 10)
      : Number.NaN;
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      res.status(413).json({
        error: 'payload_too_large',
        detail: 'Request body exceeds the size limit.',
      });
      return;
    }

    if (req.body === undefined || req.body === null || typeof req.body !== 'object') {
      res.status(400).json({
        error: 'invalid_csp_report',
        detail: 'Request body must be a valid CSP violation report.',
      });
      return;
    }

    const violations = extractCspViolations(req.body);
    if (violations.length === 0) {
      res.status(400).json({
        error: 'invalid_csp_report',
        detail: 'Request body does not contain a valid CSP violation report.',
      });
      return;
    }

    const primary = violations[0];
    const directive = primary.effectiveDirective ?? primary.violatedDirective ?? 'unknown';

    logger.warn(
      '[CSP_REPORT]',
      JSON.stringify({
        reportCount: violations.length,
        primary,
        reports: violations,
      }),
    );

    try {
      if (sentry.isEnabled()) {
        sentry.withScope((scope) => {
          scope.setTag('csp.directive', directive);
          if (primary.disposition) {
            scope.setTag('csp.disposition', primary.disposition);
          }
          scope.setExtra('csp.reportCount', violations.length);
          scope.setExtra('csp.primary', primary);
          scope.setExtra('csp.reports', violations);
          sentry.captureMessage(`CSP violation: ${directive}`, 'warning');
        });
      }
    } catch {
      // Telemetry failures must never block or alter the HTTP 204 response.
    }

    res.status(204).end();
  };
}

export function registerCspReportRoute(
  app: Express,
  deps: CspReportRouteDependencies = {},
): void {
  const parser = express.json({
    limit: deps.bodyLimit ?? CSP_REPORT_BODY_LIMIT,
    type: CSP_REPORT_CONTENT_TYPES,
  });

  const middlewares: RequestHandler[] = [];
  if (deps.limiter) {
    middlewares.push(deps.limiter);
  }
  middlewares.push(parser, createCspReportHandler(deps));

  app.post(CSP_REPORT_ROUTE_PATH, ...middlewares);
}
