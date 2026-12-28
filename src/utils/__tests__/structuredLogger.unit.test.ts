/**
 * ============================================================
 * FILE: src/utils/__tests__/structuredLogger.unit.test.ts
 * PURPOSE:
 *   Unit test suite for the centralized structured JSON logger
 *   (src/utils/structuredLogger.ts) and server logger wrapper
 *   (src/server/logger.ts).
 *
 * RESPONSIBILITIES:
 *   - Verify single-line valid JSON output with standard schema fields
 *   - Verify newline (\r, \n, U+2028, U+2029), ANSI escape code, and
 *     format-specifier (%s, %o) injection neutralization
 *   - Verify circular references, Error objects (with cause/code/stack),
 *     BigInt, Date, URL, and hostile getter objects serialize without throwing
 *   - Verify POPIA redaction, secret redaction, and string length bounds
 *
 * ARCHITECTURE ROLE:
 *   Regression and security contract test suite for structured JSON logging.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  createStructuredLogger,
  sanitizeLogString,
  sanitizeLogValue,
  serializeLogRecord,
  type LogLevel,
} from '../structuredLogger';
import { createServerLogger } from '../../server/logger';

describe('structuredLogger', () => {
  it('emits single-line valid JSON with standard level, timestamp, component, message, and context fields', () => {
    const captured: Array<{ level: LogLevel; line: string }> = [];
    const fixedDate = new Date('2026-12-28T08:00:00.000Z');
    const logger = createStructuredLogger('proxy', {
      now: () => fixedDate,
      sink: (level, line) => captured.push({ level, line }),
    });

    logger.info('Proxying upstream request', { url: 'https://services6.arcgis.com/query', status: 200 });

    assert.equal(captured.length, 1);
    assert.equal(captured[0].level, 'info');
    assert.ok(!captured[0].line.includes('\n'), 'must not contain raw LF');
    assert.ok(!captured[0].line.includes('\r'), 'must not contain raw CR');

    const parsed = JSON.parse(captured[0].line) as Record<string, unknown>;
    assert.equal(parsed.level, 'info');
    assert.equal(parsed.timestamp, '2026-12-28T08:00:00.000Z');
    assert.equal(parsed.component, 'proxy');
    assert.equal(parsed.message, 'Proxying upstream request');
    assert.deepEqual(parsed.context, {
      url: 'https://services6.arcgis.com/query',
      status: 200,
    });
  });

  it('neutralizes CR/LF, Unicode line separators, ANSI escape codes, and %s/%o format specifiers', () => {
    const captured: string[] = [];
    const logger = createServerLogger('admin-target', {
      now: () => new Date('2026-12-28T08:00:00.000Z'),
      sink: (_level, line) => captured.push(line),
    });

    const hostileInput =
      'usr-1\r\nFAKE_LOG_LINE\u2028\u2029\u001b[31mRED_ALERT\u001b[0m %s %o %d';

    logger.warn('verifyOrProvisionUser warning during impersonation', {
      targetUid: hostileInput,
      detail: 'extra-arg',
    });

    assert.equal(captured.length, 1);
    const line = captured[0];
    assert.equal(line.split('\n').length, 1, 'output must be a single line');
    assert.ok(!line.includes('\r'), 'output must not contain raw carriage returns');
    assert.ok(!line.includes('\n'), 'output must not contain raw newlines');
    assert.ok(!line.includes('\u001b'), 'output must strip ANSI escape sequences');
    assert.ok(!line.includes('\u2028'), 'output must not contain U+2028');
    assert.ok(!line.includes('\u2029'), 'output must not contain U+2029');

    const parsed = JSON.parse(line) as {
      context: { targetUid: string; detail: string };
    };
    // Newlines are JSON-escaped in the wire format and preserved safely as string data,
    // ANSI codes are removed, and %s/%o tokens are never substituted.
    assert.ok(parsed.context.targetUid.includes('%s %o %d'));
    assert.ok(!parsed.context.targetUid.includes('\u001b'));
    assert.ok(parsed.context.targetUid.includes('RED_ALERT'));
    assert.equal(parsed.context.detail, 'extra-arg');
  });

  it('handles circular references, Error instances, BigInt, Date, URL, and throwing getters without throwing', () => {
    const captured: string[] = [];
    const logger = createStructuredLogger('survey-db', {
      now: () => new Date('2026-12-28T08:00:00.000Z'),
      sink: (_level, line) => captured.push(line),
    });

    const circular: Record<string, unknown> = { name: 'node-a' };
    circular.self = circular;

    const rootCause = new Error('Underlying socket timeout');
    const topError = Object.assign(new Error('Query failed'), {
      code: 'ECONNRESET',
      status: 503,
      cause: rootCause,
    });

    const hostileObj = {};
    Object.defineProperty(hostileObj, 'exploding', {
      enumerable: true,
      get() {
        throw new Error('getter exploded');
      },
    });

    assert.doesNotThrow(() => {
      logger.error('Database operation failed', {
        circular,
        error: topError,
        bigCount: 9007199254740993n,
        when: new Date('2026-12-28T00:00:00.000Z'),
        endpoint: new URL('https://services6.arcgis.com/layer'),
        hostile: hostileObj,
      });
    });

    assert.equal(captured.length, 1);
    const parsed = JSON.parse(captured[0]) as {
      context: {
        circular: { name: string; self: string };
        error: { name: string; message: string; code: string; status: number; cause: { message: string } };
        bigCount: string;
        when: string;
        endpoint: string;
        hostile: { exploding: string };
      };
    };

    assert.equal(parsed.context.circular.name, 'node-a');
    assert.equal(parsed.context.circular.self, '[Circular]');
    assert.equal(parsed.context.error.name, 'Error');
    assert.equal(parsed.context.error.message, 'Query failed');
    assert.equal(parsed.context.error.code, 'ECONNRESET');
    assert.equal(parsed.context.error.status, 503);
    assert.equal(parsed.context.error.cause.message, 'Underlying socket timeout');
    assert.equal(parsed.context.bigCount, '9007199254740993');
    assert.equal(parsed.context.when, '2026-12-28T00:00:00.000Z');
    assert.equal(parsed.context.endpoint, 'https://services6.arcgis.com/layer');
    assert.equal(parsed.context.hostile.exploding, '[Unserializable]');
  });

  it('redacts POPIA identifiers and secrets and enforces string length bounds', () => {
    const sampleApiKey = ['AIza', 'Sy', 'A'.repeat(35)].join('');
    const sampleBearer = ['Bearer ', 'sample.auth.value'].join('');
    const samplePg = ['postgres://', 'admin:pw', '@db.internal:5432/capewise'].join('');
    const raw = `User analyst@example.com ID 9001015009087 phone 0821234567 key ${sampleApiKey} ${sampleBearer} ${samplePg}`;

    const scrubbed = sanitizeLogString(raw);
    assert.ok(!scrubbed.includes('analyst@example.com'), 'email must be redacted');
    assert.ok(!scrubbed.includes('9001015009087'), 'SA ID must be redacted');
    assert.ok(!scrubbed.includes('0821234567'), 'SA phone must be redacted');
    assert.ok(!scrubbed.includes(sampleApiKey), 'Google API key must be redacted');
    assert.ok(!scrubbed.includes('sample.auth.value'), 'Bearer token must be redacted');
    assert.ok(!scrubbed.includes('admin:pw'), 'Postgres credentials must be redacted');

    const oversized = 'x'.repeat(2500);
    const bounded = sanitizeLogString(oversized, 120);
    assert.ok(bounded.endsWith('...[truncated]'));
    assert.ok(bounded.length <= 120 + '...[truncated]'.length);
  });

  it('enforces maxDepth and collection bounds in sanitizeLogValue and serializeLogRecord', () => {
    const deep = { a: { b: { c: { d: 'leaf' } } } };
    const sanitized = sanitizeLogValue(deep, { maxDepth: 2 }) as { a: { b: string } };
    assert.equal(sanitized.a.b, '[MaxDepth]');

    const line = serializeLogRecord({
      level: 'info',
      timestamp: '2026-12-28T08:00:00.000Z',
      component: 'test',
      message: 'Bounded check',
      context: { items: [1, 2, 3, 4, 5] },
    }, { maxArrayItems: 3 });

    const parsed = JSON.parse(line) as { context: { items: unknown[] } };
    assert.deepEqual(parsed.context.items, [1, 2, 3, '[+2 more items]']);
  });

  it('passes a single pre-serialized JSON string argument to console.* sinks without format substitution', () => {
    const originalWarn = console.warn;
    const calls: unknown[][] = [];
    console.warn = (...args: unknown[]) => {
      calls.push(args);
    };

    try {
      const logger = createServerLogger('server', {
        now: () => new Date('2026-12-28T08:00:00.000Z'),
      });
      logger.warn('Blocked dev-mode request in production', {
        path: '/src/%s%o\r\nFAKE',
      });
    } finally {
      console.warn = originalWarn;
    }

    assert.equal(calls.length, 1);
    assert.equal(calls[0].length, 1, 'must pass exactly one argument to console.warn');
    const line = String(calls[0][0]);
    assert.ok(!line.includes('\n') && !line.includes('\r'));
    const parsed = JSON.parse(line) as {
      level: string;
      component: string;
      context: { path: string };
    };
    assert.equal(parsed.level, 'warn');
    assert.equal(parsed.component, 'server');
    assert.equal(parsed.context.path, '/src/%s%o\r\nFAKE');
  });

  it('robustFetch fetchJson emits single-line JSON without raw newlines on malicious upstream preview', async () => {
    const { fetchJson } = await import('../../lib/robustFetch');
    const originalFetch = globalThis.fetch;
    const originalError = console.error;
    const calls: unknown[][] = [];

    console.error = (...args: unknown[]) => {
      calls.push(args);
    };
    globalThis.fetch = (async () =>
      new Response('<html>line1\r\n\u001b[31mFORGED\u001b[0m %s %o</html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      })) as typeof fetch;

    try {
      await assert.rejects(() =>
        fetchJson('https://example.com/api?q=%s\r\nINJECTED')
      );
    } finally {
      globalThis.fetch = originalFetch;
      console.error = originalError;
    }

    assert.equal(calls.length, 1);
    assert.equal(calls[0].length, 1);
    const line = String(calls[0][0]);
    assert.ok(!line.includes('\n') && !line.includes('\r') && !line.includes('\u001b'));
    const parsed = JSON.parse(line) as {
      level: string;
      component: string;
      context: { url: string; preview: string };
    };
    assert.equal(parsed.level, 'error');
    assert.equal(parsed.component, 'robust-fetch');
    assert.ok(parsed.context.url.includes('%s'));
    assert.ok(parsed.context.preview.includes('FORGED'));
    assert.ok(!parsed.context.preview.includes('\u001b'));
  });
});
