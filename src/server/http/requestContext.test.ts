/**
 * ============================================================
 * FILE: src/server/http/requestContext.test.ts
 * PURPOSE:
 *   Unit and Express 5 integration tests verifying request-ID and W3C
 *   traceparent correlation, single-capture Sentry deduplication across
 *   sendSafeError, createServerErrorHandler, and createServer5xxInterceptor,
 *   and POPIA scrubbing on fallback 5xx captures.
 * ============================================================
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import {
  createRequestContextMiddleware,
  createServer5xxInterceptor,
  generateW3cTraceparent,
  sanitizeRequestId,
  sanitizeTraceparent,
} from './requestContext';
import { sendSafeError } from './sendSafeError';
import { createServerErrorHandler } from '../sentry';

async function withServer(
  app: express.Express,
  fn: (baseUrl: string) => Promise<void>
): Promise<void> {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  try {
    await fn(`http://127.0.0.1:${addr.port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('requestContext middleware and 5xx safety-net deduplication', () => {
  test('sanitizes request IDs and W3C traceparent headers', () => {
    assert.strictEqual(sanitizeRequestId('req-abc_123:45'), 'req-abc_123:45');
    assert.strictEqual(sanitizeRequestId('bad id with spaces'), null);
    assert.strictEqual(sanitizeRequestId(''), null);

    const validTp = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01';
    assert.strictEqual(sanitizeTraceparent(validTp), validTp);
    assert.strictEqual(
      sanitizeTraceparent('00-00000000000000000000000000000000-00f067aa0ba902b7-01'),
      null
    );
    assert.strictEqual(sanitizeTraceparent('invalid'), null);
    assert.ok(sanitizeTraceparent(generateW3cTraceparent()) !== null);
  });

  test('forwards x-request-id and traceparent, echoes x-request-id, and deduplicates Sentry events across all 5xx paths', async () => {
    const captured: Array<{
      source: string;
      requestId: string | null;
      traceparent: string | null;
      status: number;
      message: string;
    }> = [];
    const logs: string[] = [];
    const logSink = (_level: string, serialized: string) => {
      logs.push(serialized);
    };

    const app = express();
    app.use(createRequestContextMiddleware());
    app.use(
      createServer5xxInterceptor({
        logSink,
        capture: (err, ctx) => {
          captured.push({
            source: 'interceptor',
            requestId: ctx.requestId,
            traceparent: ctx.traceparent,
            status: ctx.status,
            message: err.message,
          });
        },
      })
    );

    app.get('/ok', (_req, res) => {
      res.status(200).json({ ok: true });
    });

    app.get('/client-400', (_req, res) => {
      res.status(400).json({ error: 'bad input' });
    });

    app.get('/safe-500', (_req, res) => {
      sendSafeError(res, new Error('DB timeout for owner="Jan"'), {
        code: 'DB_TIMEOUT',
        logSink,
        capture: (err, ctx) => {
          captured.push({
            source: 'sendSafeError',
            requestId: ctx.requestId,
            traceparent: ctx.traceparent,
            status: ctx.status,
            message: err instanceof Error ? err.message : String(err),
          });
        },
      });
    });

    app.get('/raw-500', (_req, res) => {
      res.status(500).json({ error: 'Direct 500 without sendSafeError' });
    });

    app.get('/thrown-500', () => {
      throw new Error('Unhandled route exception');
    });

    app.use(
      createServerErrorHandler({
        capture: (err, ctx) => {
          captured.push({
            source: 'errorHandler',
            requestId: ctx.requestId ?? null,
            traceparent: ctx.traceparent ?? null,
            status: ctx.status,
            message: err instanceof Error ? err.message : String(err),
          });
        },
      })
    );

    app.use(
      (
        err: Error,
        _req: express.Request,
        res: express.Response,
        _next: express.NextFunction
      ) => {
        res.status(500).json({ error: err.message });
      }
    );

    await withServer(app, async (baseUrl) => {
      const incomingTrace = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01';

      // 1. 200 OK generates x-request-id when omitted and does not capture
      const okRes = await fetch(`${baseUrl}/ok`);
      assert.strictEqual(okRes.status, 200);
      assert.ok(okRes.headers.get('x-request-id'), 'response must include generated x-request-id');

      // 2. 400 does not trigger 5xx interceptor
      const badRes = await fetch(`${baseUrl}/client-400`, {
        headers: { 'x-request-id': 'req-400' },
      });
      assert.strictEqual(badRes.status, 400);
      assert.strictEqual(badRes.headers.get('x-request-id'), 'req-400');

      // 3. sendSafeError captures ONCE and suppresses 5xx interceptor duplicate
      const safeRes = await fetch(`${baseUrl}/safe-500`, {
        headers: { 'x-request-id': 'req-safe-500', traceparent: incomingTrace },
      });
      assert.strictEqual(safeRes.status, 500);
      assert.strictEqual(safeRes.headers.get('x-request-id'), 'req-safe-500');

      // 4. Direct res.status(500) is caught ONCE by 5xx interceptor with POPIA-scrubbed route
      const rawRes = await fetch(`${baseUrl}/raw-500?email=test@example.com`, {
        headers: { 'x-request-id': 'req-raw-500', traceparent: incomingTrace },
      });
      assert.strictEqual(rawRes.status, 500);
      assert.strictEqual(rawRes.headers.get('x-request-id'), 'req-raw-500');

      // 5. Unhandled thrown error is caught ONCE by createServerErrorHandler and not duplicated by interceptor
      const thrownRes = await fetch(`${baseUrl}/thrown-500`, {
        headers: { 'x-request-id': 'req-thrown-500', traceparent: incomingTrace },
      });
      assert.strictEqual(thrownRes.status, 500);
      assert.strictEqual(thrownRes.headers.get('x-request-id'), 'req-thrown-500');
    });

    assert.strictEqual(captured.length, 3, 'each failing 5xx request must produce exactly one Sentry event');

    assert.strictEqual(captured[0].source, 'sendSafeError');
    assert.strictEqual(captured[0].requestId, 'req-safe-500');
    assert.strictEqual(captured[0].traceparent, '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01');

    assert.strictEqual(captured[1].source, 'interceptor');
    assert.strictEqual(captured[1].requestId, 'req-raw-500');
    assert.ok(!captured[1].message.includes('test@example.com'), 'interceptor event must be POPIA-scrubbed');

    assert.strictEqual(captured[2].source, 'errorHandler');
    assert.strictEqual(captured[2].requestId, 'req-thrown-500');

    // Structured JSON logs emitted for sendSafeError and interceptor with matching requestIds
    const parsedLogs = logs.map((line) => JSON.parse(line) as Record<string, unknown>);
    assert.ok(parsedLogs.some((l) => l.requestId === 'req-safe-500' && l.status === 500));
    assert.ok(parsedLogs.some((l) => l.requestId === 'req-raw-500' && l.status === 500));
    assert.ok(logs.every((l) => !l.includes('test@example.com') && !l.includes('Jan')));
  });
});
