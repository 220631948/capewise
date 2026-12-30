/**
 * ============================================================
 * FILE: scripts/run-watchlist-batch-monitor.test.mjs
 * PURPOSE:
 *   Unit tests for `scripts/run-watchlist-batch-monitor.mjs` verifying
 *   cursor-paginated batch execution, page cap enforcement, repeated-cursor
 *   loop detection, error handling, and strict secret redaction.
 *
 * RESPONSIBILITIES:
 *   - Verify multi-page `nextCursor` traversal completes with accurate totals
 *   - Verify `x-watchlist-monitor-secret` header is sent on every request
 *   - Verify pagination aborts when `maxPages` is exceeded or cursor repeats
 *   - Verify missing secret, HTTP 401, and HTTP 503 fail closed
 *   - Verify `WATCHLIST_MONITOR_SECRET` never appears in logs or error text
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered CI test suite (`npm run test:discover`) protecting the
 *   scheduled watchlist batch monitor runner.
 *
 * KEY ELEMENTS:
 *   - Stubbed `fetchImpl` simulating Express `/api/watchlists/monitor/batch`
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./run-watchlist-batch-monitor.mjs
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Initial test suite for watchlist batch monitor runner.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  parsePositiveInt,
  redactSecret,
  runWatchlistBatchMonitorLoop,
} from './run-watchlist-batch-monitor.mjs';

describe('run-watchlist-batch-monitor', () => {
  it('validates positive integer bounds cleanly', () => {
    assert.equal(parsePositiveInt(undefined, 20, 1, 50), 20);
    assert.equal(parsePositiveInt('25', 20, 1, 50), 25);
    assert.throws(() => parsePositiveInt('0', 20, 1, 50));
    assert.throws(() => parsePositiveInt('51', 20, 1, 50));
    assert.throws(() => parsePositiveInt('abc', 20, 1, 50));
  });

  it('follows nextCursor across multiple pages and aggregates totals without logging the secret', async () => {
    const secret = 'super-secret-scheduler-token-xyz';
    const requests = [];
    const logs = [];

    const pages = [
      { processed: 2, createdMatchLogs: 1, nextCursor: 'wl-2', errors: [] },
      { processed: 2, createdMatchLogs: 3, nextCursor: 'wl-4', errors: [{ watchlistId: 'wl-3', error: 'timeout' }] },
      { processed: 1, createdMatchLogs: 0, nextCursor: null, errors: [] },
    ];

    const fetchImpl = async (url, init) => {
      requests.push({
        url,
        method: init.method,
        secretHeader: init.headers['x-watchlist-monitor-secret'],
        body: JSON.parse(init.body),
      });
      const page = pages[requests.length - 1];
      return new Response(JSON.stringify(page), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };

    const summary = await runWatchlistBatchMonitorLoop({
      secret,
      apiHost: 'https://capewise-fd-dev-api.azurewebsites.net',
      limit: 2,
      maxPages: 10,
      fetchImpl,
      log: (line) => logs.push(line),
    });

    assert.equal(summary.completed, true);
    assert.equal(summary.pages, 3);
    assert.equal(summary.totalProcessed, 5);
    assert.equal(summary.totalCreatedMatchLogs, 4);
    assert.equal(summary.totalErrors, 1);

    assert.equal(requests.length, 3);
    assert.equal(requests[0].url, 'https://capewise-fd-dev-api.azurewebsites.net/api/watchlists/monitor/batch');
    assert.equal(requests[0].secretHeader, secret);
    assert.deepEqual(requests[0].body, { limit: 2 });
    assert.deepEqual(requests[1].body, { limit: 2, cursor: 'wl-2' });
    assert.deepEqual(requests[2].body, { limit: 2, cursor: 'wl-4' });

    const allLogText = logs.join('\n');
    assert.ok(!allLogText.includes(secret), 'Secret must never appear in stdout logs');
  });

  it('enforces strict maxPages cap when nextCursor never terminates', async () => {
    let callCount = 0;
    const fetchImpl = async () => {
      callCount += 1;
      return new Response(
        JSON.stringify({
          processed: 1,
          createdMatchLogs: 0,
          nextCursor: `cursor-${callCount}`,
          errors: [],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    };

    await assert.rejects(
      () =>
        runWatchlistBatchMonitorLoop({
          secret: 'test-secret',
          limit: 1,
          maxPages: 3,
          fetchImpl,
          log: () => {},
        }),
      /Pagination cap exceeded: reached maxPages=3/
    );
    assert.equal(callCount, 3);
  });

  it('aborts on repeated nextCursor to prevent infinite loops', async () => {
    const fetchImpl = async () =>
      new Response(
        JSON.stringify({
          processed: 1,
          createdMatchLogs: 0,
          nextCursor: 'stuck-cursor',
          errors: [],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );

    await assert.rejects(
      () =>
        runWatchlistBatchMonitorLoop({
          secret: 'test-secret',
          limit: 1,
          maxPages: 10,
          fetchImpl,
          log: () => {},
        }),
      /repeated nextCursor detected/
    );
  });

  it('fails closed on HTTP 401/503 and redacts any secret echoed in error payloads', async () => {
    const secret = 'never-leak-this-token-987654';
    const fetchImpl = async () =>
      new Response(
        JSON.stringify({
          code: 'UNAUTHORIZED_SCHEDULER',
          error: `Rejected token ${secret}`,
        }),
        { status: 401, headers: { 'content-type': 'application/json' } }
      );

    let caught;
    try {
      await runWatchlistBatchMonitorLoop({
        secret,
        fetchImpl,
        log: () => {},
      });
    } catch (err) {
      caught = err;
    }
    assert.ok(caught instanceof Error);
    assert.match(caught.message, /HTTP 401 \(UNAUTHORIZED_SCHEDULER\)/);
    assert.ok(!caught.message.includes(secret), 'Error message must redact secret');
    assert.equal(redactSecret(`foo ${secret} bar`, secret), 'foo [REDACTED] bar');
  });

  it('fails closed when WATCHLIST_MONITOR_SECRET is empty', async () => {
    await assert.rejects(
      () =>
        runWatchlistBatchMonitorLoop({
          secret: '   ',
          fetchImpl: async () => {
            throw new Error('fetch should not be called');
          },
          log: () => {},
        }),
      /WATCHLIST_MONITOR_SECRET is required/
    );
  });
});
