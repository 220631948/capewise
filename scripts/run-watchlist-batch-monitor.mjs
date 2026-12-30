#!/usr/bin/env node
/**
 * ============================================================
 * FILE: scripts/run-watchlist-batch-monitor.mjs
 * PURPOSE:
 *   Cursor-paginated scheduler client for `POST /api/watchlists/monitor/batch`.
 *   Invoked by `.github/workflows/watchlist-batch-monitor.yml` on a 6-hour
 *   cron schedule (and manual workflow_dispatch) to poll City of Cape Town
 *   registers across all active watchlists via the Azure Express API.
 *
 * RESPONSIBILITIES:
 *   - Authenticate with `x-watchlist-monitor-secret` without ever logging or
 *     printing the secret value
 *   - Follow `nextCursor` across pages until completion with a strict page cap
 *     (default 50, max 50) and repeated-cursor cycle detection
 *   - Retry transient 502/504/network errors while failing fast on 401/503/4xx
 *   - Emit a structured run summary (pages, watchlists processed, match logs
 *     created, errors) to stdout
 *
 * ARCHITECTURE ROLE:
 *   External scheduler runner invoked by GitHub Actions against the Azure
 *   App Service Express API (`https://capewise-fd-dev-api.azurewebsites.net`).
 *
 * KEY ELEMENTS:
 *   - parsePositiveInt(): validates and bounds numeric configuration inputs
 *   - redactSecret(): strips the configured secret from any diagnostic text
 *   - runWatchlistBatchMonitorLoop(): testable paginated runner with DI
 *
 * DEPENDENCIES:
 *   - Built-in Node.js global `fetch` and `node:url` (zero external packages)
 *
 * DATA FLOW:
 *   Input:  env vars WATCHLIST_MONITOR_SECRET, AZURE_API_HOST, BATCH_LIMIT, MAX_PAGES
 *   Output: HTTP POST pages to /api/watchlists/monitor/batch; summary JSON/text on stdout
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Initial implementation for scheduled Express batch watchlist monitoring.
 *
 * AI AGENT NOTES:
 *   - Never log or interpolate `WATCHLIST_MONITOR_SECRET` in stdout, stderr, or errors.
 *   - Keep MAX_PAGES strictly bounded (<= 50) to prevent runaway CI jobs.
 * ============================================================
 */

import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

export const DEFAULT_AZURE_API_HOST = 'https://capewise-fd-dev-api.azurewebsites.net';
export const DEFAULT_BATCH_LIMIT = 20;
export const MAX_BATCH_LIMIT = 50;
export const DEFAULT_MAX_PAGES = 50;
export const MAX_ALLOWED_PAGES = 50;
export const DEFAULT_REQUEST_TIMEOUT_MS = 60_000;

export function parsePositiveInt(rawValue, fallback, min, max) {
  if (rawValue === undefined || rawValue === null || String(rawValue).trim() === '') {
    return fallback;
  }
  const trimmed = String(rawValue).trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new Error(`Expected integer in [${min}, ${max}], got "${trimmed}"`);
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`Value ${parsed} is outside allowed range [${min}, ${max}]`);
  }
  return parsed;
}

export function redactSecret(text, secret) {
  const input = String(text ?? '');
  if (!secret) {
    return input;
  }
  return input.split(secret).join('[REDACTED]');
}

function normalizeApiHost(rawHost) {
  const candidate = (rawHost || DEFAULT_AZURE_API_HOST).trim().replace(/\/+$/, '');
  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error(`Invalid AZURE_API_HOST URL: "${candidate}"`);
  }
  const isHttps = parsed.protocol === 'https:';
  const isLocalHttp =
    parsed.protocol === 'http:' &&
    (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost');
  if (!isHttps && !isLocalHttp) {
    throw new Error(`AZURE_API_HOST must use https:// (got "${parsed.protocol}")`);
  }
  return candidate;
}

async function postBatchPageWithRetry({
  endpoint,
  secret,
  limit,
  cursor,
  fetchImpl,
  timeoutMs,
  maxTransientRetries,
  retryDelayMs,
}) {
  const payload = cursor ? { limit, cursor } : { limit };
  let attempt = 0;

  while (true) {
    attempt += 1;
    try {
      const response = await fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-watchlist-monitor-secret': secret,
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(timeoutMs),
      });

      const contentType = response.headers.get('content-type') || '';
      const rawBody = await response.text();
      let data = null;
      if (contentType.includes('application/json') && rawBody) {
        try {
          data = JSON.parse(rawBody);
        } catch {
          data = null;
        }
      }

      if (response.ok) {
        if (!data || typeof data !== 'object') {
          throw new Error(`Expected JSON object from ${endpoint}, got non-JSON HTTP ${response.status}`);
        }
        return { status: response.status, data };
      }

      // Retry only transient gateway timeouts/bad gateway errors.
      const isTransientGatewayError = response.status === 502 || response.status === 504;
      if (isTransientGatewayError && attempt <= maxTransientRetries) {
        await new Promise((r) => setTimeout(r, retryDelayMs * attempt));
        continue;
      }

      const errorCode = typeof data?.code === 'string' ? data.code : 'UNKNOWN_ERROR';
      const errorMsg = typeof data?.error === 'string' ? data.error : rawBody.slice(0, 200);
      throw new Error(
        `Batch endpoint returned HTTP ${response.status} (${errorCode}): ${redactSecret(errorMsg, secret)}`
      );
    } catch (err) {
      const message = redactSecret(err instanceof Error ? err.message : String(err), secret);
      const isAbortOrNetwork =
        err instanceof Error &&
        (err.name === 'TimeoutError' || err.name === 'AbortError' || err.name === 'TypeError');
      if (isAbortOrNetwork && attempt <= maxTransientRetries) {
        await new Promise((r) => setTimeout(r, retryDelayMs * attempt));
        continue;
      }
      throw new Error(message);
    }
  }
}

export async function runWatchlistBatchMonitorLoop(options = {}) {
  const secret = (options.secret ?? process.env.WATCHLIST_MONITOR_SECRET ?? '').trim();
  if (!secret) {
    throw new Error('WATCHLIST_MONITOR_SECRET is required and must be non-empty.');
  }

  const apiHost = normalizeApiHost(options.apiHost ?? process.env.AZURE_API_HOST);
  const limit = parsePositiveInt(
    options.limit ?? process.env.BATCH_LIMIT,
    DEFAULT_BATCH_LIMIT,
    1,
    MAX_BATCH_LIMIT
  );
  const maxPages = parsePositiveInt(
    options.maxPages ?? process.env.MAX_PAGES,
    DEFAULT_MAX_PAGES,
    1,
    MAX_ALLOWED_PAGES
  );
  const timeoutMs = options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  const maxTransientRetries = options.maxTransientRetries ?? 2;
  const retryDelayMs = options.retryDelayMs ?? 1500;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const log = options.log ?? ((line) => console.log(line));

  const endpoint = `${apiHost}/api/watchlists/monitor/batch`;
  const seenCursors = new Set();
  let cursor = undefined;
  let pages = 0;
  let totalProcessed = 0;
  let totalCreatedMatchLogs = 0;
  let totalErrors = 0;

  while (pages < maxPages) {
    pages += 1;
    const { data } = await postBatchPageWithRetry({
      endpoint,
      secret,
      limit,
      cursor,
      fetchImpl,
      timeoutMs,
      maxTransientRetries,
      retryDelayMs,
    });

    const processed = typeof data.processed === 'number' ? data.processed : 0;
    const createdMatchLogs = typeof data.createdMatchLogs === 'number' ? data.createdMatchLogs : 0;
    const pageErrors = Array.isArray(data.errors) ? data.errors.length : 0;
    const nextCursor =
      typeof data.nextCursor === 'string' && data.nextCursor.trim().length > 0
        ? data.nextCursor.trim()
        : null;

    totalProcessed += processed;
    totalCreatedMatchLogs += createdMatchLogs;
    totalErrors += pageErrors;

    log(
      `[page ${pages}/${maxPages}] HTTP 200 — processed=${processed}, createdMatchLogs=${createdMatchLogs}, errors=${pageErrors}, hasMore=${Boolean(nextCursor)}`
    );

    if (!nextCursor) {
      const summary = {
        completed: true,
        pages,
        limit,
        maxPages,
        totalProcessed,
        totalCreatedMatchLogs,
        totalErrors,
      };
      log(
        `Batch monitor completed: pages=${summary.pages}, processed=${summary.totalProcessed}, createdMatchLogs=${summary.totalCreatedMatchLogs}, errors=${summary.totalErrors}`
      );
      return summary;
    }

    if (seenCursors.has(nextCursor)) {
      throw new Error(`Pagination aborted: repeated nextCursor detected on page ${pages}.`);
    }
    seenCursors.add(nextCursor);
    cursor = nextCursor;
  }

  throw new Error(
    `Pagination cap exceeded: reached maxPages=${maxPages} with remaining watchlists still pending (processed=${totalProcessed}).`
  );
}

const isDirectExecution =
  typeof process.argv[1] === 'string' &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isDirectExecution) {
  runWatchlistBatchMonitorLoop().catch((err) => {
    const secret = process.env.WATCHLIST_MONITOR_SECRET || '';
    const safeMsg = redactSecret(err instanceof Error ? err.message : String(err), secret);
    console.error(`ERROR: Watchlist batch monitor failed: ${safeMsg}`);
    process.exit(1);
  });
}
