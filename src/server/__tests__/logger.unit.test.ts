/**
 * ============================================================
 * FILE: src/server/__tests__/logger.unit.test.ts
 * PURPOSE:
 *   Unit tests for src/server/logger.ts verifying structured JSON
 *   fields (timestamp, level, requestId, route, status, message)
 *   and POPIA + secret scrubbing parity with serverBeforeSendScrubber.
 * ============================================================
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatServerLogEntry,
  logServerError,
  logServerFatal,
  logServerInfo,
  logServerWarn,
  scrubLogText,
} from '../logger';

describe('structured server JSON logger', () => {
  test('emits required top-level fields and scrubs POPIA & secrets in message, route, and meta', () => {
    const fakeKey = 'AIza' + 'Sy' + 'C'.repeat(35);
    const emitted: Array<{ level: string; serialized: string }> = [];

    const entry = logServerError(
      {
        requestId: 'req-corr-123',
        traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
        route: '/api/parcels/123?email=jan@example.com',
        status: 500,
        code: 'INTERNAL_ERROR',
        message: `Failed for owner="Jan van der Merwe" phone=+27821234567 id=8001015009087 key="${fakeKey}" postgres://u:secret@db:5432/app`,
        meta: {
          note: 'contact jan@example.com',
        },
      },
      (level, serialized) => {
        emitted.push({ level, serialized });
      }
    );

    assert.strictEqual(emitted.length, 1);
    assert.strictEqual(emitted[0].level, 'error');

    const parsed = JSON.parse(emitted[0].serialized) as Record<string, unknown>;
    assert.strictEqual(parsed.level, 'error');
    assert.strictEqual(parsed.requestId, 'req-corr-123');
    assert.strictEqual(parsed.status, 500);
    assert.strictEqual(parsed.code, 'INTERNAL_ERROR');
    assert.ok(!Number.isNaN(Date.parse(String(parsed.timestamp))));

    const serialized = emitted[0].serialized;
    assert.ok(!serialized.includes('Jan van der Merwe'), 'owner name must be scrubbed');
    assert.ok(!serialized.includes('+27821234567'), 'phone must be scrubbed');
    assert.ok(!serialized.includes('jan@example.com'), 'email must be scrubbed');
    assert.ok(!serialized.includes('8001015009087'), 'SA ID must be scrubbed');
    assert.ok(!serialized.includes(fakeKey), 'API key must be scrubbed');
    assert.ok(!serialized.includes('u:secret@'), 'Postgres credentials must be scrubbed');
    assert.strictEqual(entry.requestId, 'req-corr-123');
  });

  test('defaults nullable correlation fields cleanly across log levels', () => {
    const levels: string[] = [];
    const sink = (level: string) => {
      levels.push(level);
    };

    const info = logServerInfo({ message: 'Server started' }, sink);
    const warn = logServerWarn({ message: 'Slow query' }, sink);
    const fatal = logServerFatal({ message: 'Startup failed', mechanism: 'startup' }, sink);

    assert.deepStrictEqual(levels, ['info', 'warn', 'fatal']);
    assert.strictEqual(info.requestId, null);
    assert.strictEqual(info.route, null);
    assert.strictEqual(info.status, null);
    assert.strictEqual(warn.level, 'warn');
    assert.strictEqual(fatal.level, 'fatal');
    assert.strictEqual(fatal.mechanism, 'startup');

    const formatted = formatServerLogEntry({ level: 'error', message: 'Bearer abc.def.ghi' });
    assert.ok(!formatted.message.includes('abc.def.ghi'));
    assert.ok(!scrubLogText('postgres://admin:pw@host:5432/db').includes('admin:pw@'));
  });
});
