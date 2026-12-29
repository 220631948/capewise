/**
 * ============================================================
 * FILE: src/server/__tests__/loggerAndCorrelation.unit.test.ts
 * PURPOSE:
 *   Unit and Express 5 integration tests for the zero-dependency NDJSON
 *   structured logger, AsyncLocalStorage request correlation middleware,
 *   POPIA/secret scrubbing, sendSafeError correlation, and Sentry
 *   request_id tagging.
 *
 * RESPONSIBILITIES:
 *   - Verify UUID v4 generation, x-request-id/x-ms-request-id reuse, and
 *     128-char ASCII header sanitization
 *   - Verify AsyncLocalStorage propagation across async boundaries
 *   - Verify single-line NDJSON access log emission on res.on('finish')
 *   - Verify POPIA and secret redaction across messages, metadata, and Errors
 *   - Verify non-fatal logging on circular refs, BigInt, throwing getters/streams
 *   - Verify Sentry createServerErrorHandler request_id tag propagation
 *
 * ARCHITECTURE ROLE:
 *   Server observability contract test suite under src/server/__tests__/.
 * ============================================================
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import {
  MAX_REQUEST_ID_LENGTH,
  REQUEST_ID_HEADER,
  getRequestId,
  runWithRequestId,
  sanitizeRequestId,
} from '../requestContext';
import { createLogger, scrubLogText } from '../logger';
import { createRequestCorrelationMiddleware } from '../middleware/requestCorrelation';
import {
  applyServerErrorScope,
  createServerErrorHandler,
  type ServerErrorCaptureContext,
} from '../sentry';
import { sendSafeError } from '../http/sendSafeError';

const UUID_V4_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function withTestServer(
  app: express.Express,
  fn: (baseUrl: string) => Promise<void>
): Promise<void> {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('requestContext sanitization and AsyncLocalStorage propagation', () => {
  test('sanitizeRequestId strips unsafe ASCII/control chars and caps length at 128', () => {
    assert.strictEqual(sanitizeRequestId('req-abc_123.xyz:01'), 'req-abc_123.xyz:01');
    assert.strictEqual(sanitizeRequestId('  req-123\r\ninjected header  '), 'req-123injectedheader');
    assert.strictEqual(sanitizeRequestId('   \r\n\t\0  '), null);
    assert.strictEqual(sanitizeRequestId(null), null);

    const oversized = 'a'.repeat(200);
    const sanitized = sanitizeRequestId(oversized);
    assert.ok(sanitized);
    assert.strictEqual(sanitized.length, MAX_REQUEST_ID_LENGTH);
  });

  test('runWithRequestId propagates requestId across async timers and promises', async () => {
    assert.strictEqual(getRequestId(), null);

    const observed = await runWithRequestId('corr-async-001', async () => {
      const before = getRequestId();
      await new Promise((resolve) => setTimeout(resolve, 5));
      const after = getRequestId();
      return { before, after };
    });

    assert.deepStrictEqual(observed, {
      before: 'corr-async-001',
      after: 'corr-async-001',
    });
    assert.strictEqual(getRequestId(), null);
  });
});

describe('zero-dependency NDJSON logger and POPIA scrubbing', () => {
  test('emits valid single-line NDJSON with required fields and automatic requestId', () => {
    const stdoutLines: string[] = [];
    const stderrLines: string[] = [];
    const fixedDate = new Date('2026-12-28T10:00:00.000Z');

    const log = createLogger({
      service: 'capewise-test',
      minLevel: 'debug',
      writeStdout: (line) => stdoutLines.push(line),
      writeStderr: (line) => stderrLines.push(line),
      now: () => fixedDate,
    });

    runWithRequestId('req-log-42', () => {
      log.info('parcel_lookup', { route: '/api/parcels/:id', status: 200, durationMs: 12.5 });
      log.error('upstream_failed', { status: 502, err: new Error('timeout') });
    });

    assert.strictEqual(stdoutLines.length, 1);
    assert.strictEqual(stderrLines.length, 1);
    assert.ok(!stdoutLines[0].includes('\n'));
    assert.ok(!stderrLines[0].includes('\n'));

    const infoRecord = JSON.parse(stdoutLines[0]) as Record<string, unknown>;
    assert.strictEqual(infoRecord.timestamp, '2026-12-28T10:00:00.000Z');
    assert.strictEqual(infoRecord.level, 'info');
    assert.strictEqual(infoRecord.msg, 'parcel_lookup');
    assert.strictEqual(infoRecord.service, 'capewise-test');
    assert.strictEqual(infoRecord.requestId, 'req-log-42');
    assert.strictEqual(infoRecord.route, '/api/parcels/:id');
    assert.strictEqual(infoRecord.status, 200);
    assert.strictEqual(infoRecord.durationMs, 12.5);

    const errRecord = JSON.parse(stderrLines[0]) as Record<string, unknown>;
    assert.strictEqual(errRecord.level, 'error');
    assert.strictEqual(errRecord.requestId, 'req-log-42');
    assert.deepStrictEqual(
      (errRecord.err as Record<string, unknown>).message,
      'timeout'
    );
  });

  test('scrubs POPIA identifiers, bearer tokens, and postgres connection strings from logs', () => {
    const stderrLines: string[] = [];
    const log = createLogger({
      writeStdout: () => {},
      writeStderr: (line) => stderrLines.push(line),
    });

    const bearerHeader = 'Bearer ' + 'sample-auth-credential-value';
    const pgUrl = 'postgres://dbuser:dbpass@db.internal:5432/capewise';
    const pgLongUrl = 'postgresql://admin:secretpass@10.0.0.8:5432/prod';
    const rawDetail = `id=8001015009087 email=owner@example.com mobile=+27821234567 alt=0827654321 auth=${bearerHeader} db1=${pgUrl} db2=${pgLongUrl}`;

    log.error(`Failed for ${rawDetail}`, {
      err: new Error(rawDetail),
      nested: { contact: 'owner@example.com', phone: '0821234567' },
    });

    assert.strictEqual(stderrLines.length, 1);
    const serialized = stderrLines[0];

    assert.ok(!serialized.includes('8001015009087'), 'SA ID must be scrubbed');
    assert.ok(!serialized.includes('owner@example.com'), 'email must be scrubbed');
    assert.ok(!serialized.includes('+27821234567'), 'international SA phone must be scrubbed');
    assert.ok(!serialized.includes('0827654321'), 'local SA phone must be scrubbed');
    assert.ok(!serialized.includes('0821234567'), 'nested SA phone must be scrubbed');
    assert.ok(!serialized.includes('sample-auth-credential-value'), 'bearer token must be scrubbed');
    assert.ok(!serialized.includes('dbuser:dbpass@'), 'postgres:// credentials must be scrubbed');
    assert.ok(!serialized.includes('admin:secretpass@'), 'postgresql:// credentials must be scrubbed');

    assert.ok(serialized.includes('[REDACTED_ID]'));
    assert.ok(serialized.includes('[REDACTED_EMAIL]'));
    assert.ok(serialized.includes('[REDACTED_PHONE]'));
    assert.ok(serialized.includes('[REDACTED_SECRET]'));
    assert.ok(scrubLogText(pgLongUrl).includes('[REDACTED_SECRET]'));
  });

  test('handles circular references, BigInt, throwing getters, and throwing streams non-fatally', () => {
    const stdoutLines: string[] = [];
    const log = createLogger({
      writeStdout: (line) => stdoutLines.push(line),
      writeStderr: () => {
        throw new Error('stderr broken pipe');
      },
    });

    const circular: Record<string, unknown> = { label: 'root', count: 42n };
    circular.self = circular;
    Object.defineProperty(circular, 'exploding', {
      enumerable: true,
      get() {
        throw new Error('getter explosion');
      },
    });

    assert.doesNotThrow(() => {
      log.info('complex_payload', { payload: circular });
      log.error('stream_failure_must_not_throw', { detail: 'safe' });
    });

    assert.strictEqual(stdoutLines.length, 1);
    const parsed = JSON.parse(stdoutLines[0]) as Record<string, unknown>;
    const payload = parsed.payload as Record<string, unknown>;
    assert.strictEqual(payload.count, '42');
    assert.strictEqual(payload.self, '[Circular]');
    assert.strictEqual(payload.exploding, '[Unserializable]');
  });
});

describe('requestCorrelation middleware, access logs, sendSafeError, and Sentry tagging', () => {
  test('generates UUID v4, sets X-Request-Id, propagates AsyncLocalStorage, and emits access log', async () => {
    const stdoutLines: string[] = [];
    const testLogger = createLogger({
      service: 'capewise-http-test',
      writeStdout: (line) => stdoutLines.push(line),
      writeStderr: () => {},
    });

    const app = express();
    app.use(createRequestCorrelationMiddleware({ logger: testLogger }));
    app.get('/api/parcels/:erfId', async (req, res) => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      res.status(200).json({
        erfId: req.params.erfId,
        alsRequestId: getRequestId(),
        localsRequestId: res.locals.requestId,
      });
    });

    await withTestServer(app, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/parcels/12345?token=ignored`);
      assert.strictEqual(res.status, 200);
      const headerId = res.headers.get(REQUEST_ID_HEADER);
      assert.ok(headerId && UUID_V4_RE.test(headerId), `expected UUID v4, got ${headerId}`);

      const body = (await res.json()) as {
        alsRequestId: string;
        localsRequestId: string;
      };
      assert.strictEqual(body.alsRequestId, headerId);
      assert.strictEqual(body.localsRequestId, headerId);

      // Wait a tick for finish event to flush
      await new Promise((resolve) => setTimeout(resolve, 10));
      assert.strictEqual(stdoutLines.length, 1);
      const accessLog = JSON.parse(stdoutLines[0]) as Record<string, unknown>;
      assert.strictEqual(accessLog.msg, 'http_request');
      assert.strictEqual(accessLog.method, 'GET');
      assert.strictEqual(accessLog.path, '/api/parcels/12345');
      assert.strictEqual(accessLog.route, '/api/parcels/:erfId');
      assert.strictEqual(accessLog.status, 200);
      assert.strictEqual(accessLog.requestId, headerId);
      assert.strictEqual(typeof accessLog.durationMs, 'number');
      assert.ok((accessLog.durationMs as number) >= 0);
    });
  });

  test('reuses sanitized x-request-id and falls back to x-ms-request-id', async () => {
    const app = express();
    app.use(createRequestCorrelationMiddleware({
      logger: createLogger({ writeStdout: () => {}, writeStderr: () => {} }),
    }));
    app.get('/ping', (_req, res) => {
      res.json({ requestId: getRequestId() });
    });

    await withTestServer(app, async (baseUrl) => {
      const r1 = await fetch(`${baseUrl}/ping`, {
        headers: {
          'x-request-id': 'client-req-999',
          'x-ms-request-id': 'azure-req-111',
        },
      });
      assert.strictEqual(r1.headers.get(REQUEST_ID_HEADER), 'client-req-999');
      assert.deepStrictEqual(await r1.json(), { requestId: 'client-req-999' });

      const r2 = await fetch(`${baseUrl}/ping`, {
        headers: {
          'x-ms-request-id': 'azure-req-222',
        },
      });
      assert.strictEqual(r2.headers.get(REQUEST_ID_HEADER), 'azure-req-222');
      assert.deepStrictEqual(await r2.json(), { requestId: 'azure-req-222' });
    });
  });

  test('sendSafeError includes requestId in JSON error response inside correlated request', async () => {
    const app = express();
    app.use(createRequestCorrelationMiddleware({
      logger: createLogger({ writeStdout: () => {}, writeStderr: () => {} }),
    }));
    app.get('/fail', (_req, res) => {
      sendSafeError(res, new Error('upstream timeout'), { status: 502, code: 'UPSTREAM_ERROR' });
    });

    await withTestServer(app, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/fail`, {
        headers: { 'x-request-id': 'err-corr-777' },
      });
      assert.strictEqual(res.status, 502);
      assert.strictEqual(res.headers.get(REQUEST_ID_HEADER), 'err-corr-777');
      const body = (await res.json()) as Record<string, unknown>;
      assert.strictEqual(body.code, 'UPSTREAM_ERROR');
      assert.strictEqual(body.requestId, 'err-corr-777');
    });
  });

  test('createServerErrorHandler attaches request_id tag to Sentry scope when requestId is active', async () => {
    const setTags: Array<[string, string]> = [];
    const setExtras: Array<[string, unknown]> = [];
    const capturedContexts: ServerErrorCaptureContext[] = [];
    let capturedErr: unknown = null;

    const app = express();
    app.use(createRequestCorrelationMiddleware({
      logger: createLogger({ writeStdout: () => {}, writeStderr: () => {} }),
    }));
    app.get('/sentry-boom', () => {
      throw new Error('Sentry correlation explosion');
    });
    app.use(
      createServerErrorHandler({
        capture: (err, ctx) => {
          capturedErr = err;
          capturedContexts.push(ctx);
          applyServerErrorScope(
            {
              setTag: (k, v) => setTags.push([k, v]),
              setExtra: (k, v) => setExtras.push([k, v]),
            },
            ctx
          );
        },
      })
    );
    app.use(
      (
        _err: unknown,
        _req: express.Request,
        res: express.Response,
        _next: express.NextFunction
      ) => {
        res.status(500).json({ error: 'Internal server error', requestId: res.locals.requestId });
      }
    );

    await withTestServer(app, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/sentry-boom`, {
        headers: { 'x-request-id': 'sentry-corr-500' },
      });
      assert.strictEqual(res.status, 500);
      const body = (await res.json()) as Record<string, unknown>;
      assert.strictEqual(body.requestId, 'sentry-corr-500');
    });

    assert.ok(capturedErr instanceof Error);
    assert.strictEqual(capturedContexts.length, 1);
    assert.strictEqual(capturedContexts[0].requestId, 'sentry-corr-500');
    assert.ok(
      setTags.some(([k, v]) => k === 'request_id' && v === 'sentry-corr-500'),
      `expected request_id tag on Sentry scope, got ${JSON.stringify(setTags)}`
    );
    assert.ok(
      setTags.some(([k, v]) => k === 'http.method' && v === 'GET'),
      'expected http.method tag on Sentry scope'
    );
    assert.ok(
      setExtras.some(([k, v]) => k === 'http.status_code' && v === 500),
      'expected http.status_code extra on Sentry scope'
    );

    // When requestId is null, request_id tag should not be set
    const nullTags: Array<[string, string]> = [];
    applyServerErrorScope(
      {
        setTag: (k, v) => nullTags.push([k, v]),
        setExtra: () => {},
      },
      { method: 'GET', path: '/no-id', status: 500, requestId: null }
    );
    assert.ok(!nullTags.some(([k]) => k === 'request_id'));
  });
});
