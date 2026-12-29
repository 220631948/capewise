/**
 * ============================================================
 * FILE: src/server/__tests__/observability.unit.test.ts
 * PURPOSE:
 *   Unit and Express 5 integration tests for Pino structured JSON logging,
 *   POPIA/secret redaction, X-Request-Id header propagation, sendSafeError
 *   and centralized error middleware requestId envelopes, Sentry 5xx
 *   request_id/trace_id correlation tags, and optional Azure Monitor
 *   OpenTelemetry startup.
 *
 * RESPONSIBILITIES:
 *   - Verify Pino serializers and hooks redact POPIA PII, auth headers,
 *     cookies, API keys, and PostgreSQL connection strings
 *   - Verify pino-http emits JSON access logs with req.id, route, status,
 *     responseTime, and active traceId and echoes X-Request-Id
 *   - Verify sendSafeError logs via req.log.error and returns requestId
 *   - Verify createServerErrorHandler attaches request_id and trace_id
 *   - Verify Azure Monitor OpenTelemetry is a clean no-op when unconfigured
 *
 * ARCHITECTURE ROLE:
 *   CI-safe observability contract test suite under src/server/__tests__/.
 * ============================================================
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { Writable } from 'node:stream';
import express from 'express';
import type { AzureMonitorOpenTelemetryOptions } from '@azure/monitor-opentelemetry';
import {
  createHttpLoggerMiddleware,
  createServerLogger,
  extractRequestIdFromResponse,
  scrubLogText,
} from '../logger';
import { sendSafeError } from '../http/sendSafeError';
import { createServerErrorHandler, type ServerErrorHandlerContext } from '../sentry';
import {
  getAzureMonitorConfig,
  initAzureMonitorTelemetry,
} from '../telemetry';

function createMemoryLogSink() {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      const text = chunk.toString('utf8').trim();
      if (text) {
        for (const line of text.split('\n')) {
          if (line.trim()) lines.push(line);
        }
      }
      callback();
    },
  });
  return {
    stream,
    lines,
    parsed(): Array<Record<string, unknown>> {
      return lines.map((line) => JSON.parse(line) as Record<string, unknown>);
    },
  };
}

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

describe('Pino POPIA and secret redaction', () => {
  test('scrubLogText and Pino logger redact SA IDs, emails, phones, tokens, cookies, and Postgres URLs', () => {
    const sink = createMemoryLogSink();
    const fakeGoogleKey = 'AIza' + 'Sy' + 'A'.repeat(35);
    const logger = createServerLogger({
      destination: sink.stream,
      getTraceContext: () => ({
        traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
        spanId: '00f067aa0ba902b7',
      }),
    });

    const rawText =
      `owner="Pieter" id=8001015009087 email=pieter@example.co.za phone=+27821234567 alt=0827654321 ` +
      `Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig key="${fakeGoogleKey}" ` +
      `postgres://admin:supersecret@db.internal:5432/capewise ` +
      `postgresql://writer:pw123@pg.internal:5432/app`;

    const scrubbed = scrubLogText(rawText);
    assert.ok(!scrubbed.includes('8001015009087'));
    assert.ok(!scrubbed.includes('pieter@example.co.za'));
    assert.ok(!scrubbed.includes('+27821234567'));
    assert.ok(!scrubbed.includes('0827654321'));
    assert.ok(!scrubbed.includes('eyJhbGciOiJIUzI1NiJ9'));
    assert.ok(!scrubbed.includes(fakeGoogleKey));
    assert.ok(!scrubbed.includes('admin:supersecret@'));
    assert.ok(!scrubbed.includes('writer:pw123@'));

    logger.error(
      {
        err: new Error(`DB error for 8001015009087 at postgresql://u:secret@pg:5432/db`),
        authorization: 'Bearer secret-token-value',
        cookie: 'session=abc123',
        connectionString: 'postgres://u:p@host:5432/db',
        nested: {
          note: 'Contact pieter@example.co.za or +27821234567',
        },
      },
      `Failed for pieter@example.co.za`
    );

    const records = sink.parsed();
    assert.strictEqual(records.length, 1);
    const rawJson = sink.lines[0];

    assert.strictEqual(records[0].traceId, '4bf92f3577b34da6a3ce929d0e0e4736');
    assert.strictEqual(records[0].spanId, '00f067aa0ba902b7');
    assert.ok(!rawJson.includes('8001015009087'));
    assert.ok(!rawJson.includes('pieter@example.co.za'));
    assert.ok(!rawJson.includes('+27821234567'));
    assert.ok(!rawJson.includes('secret-token-value'));
    assert.ok(!rawJson.includes('session=abc123'));
    assert.ok(!rawJson.includes('u:secret@'));
    assert.ok(!rawJson.includes('u:p@'));
  });
});

describe('pino-http request ID propagation, access logging, and error envelopes', () => {
  test('propagates x-request-id / x-ms-request-id, generates UUID fallback, and emits JSON access logs with traceId', async () => {
    const sink = createMemoryLogSink();
    const traceId = '0af7651916cd43dd8448eb211c80319c';
    const logger = createServerLogger({
      destination: sink.stream,
      getTraceContext: () => ({ traceId, spanId: 'b7ad6b7169203331' }),
    });

    const app = express();
    app.use(
      createHttpLoggerMiddleware({
        logger,
        getTraceContext: () => ({ traceId, spanId: 'b7ad6b7169203331' }),
      })
    );
    app.get('/api/ping/:id', (_req, res) => {
      res.status(200).json({ ok: true });
    });

    await withTestServer(app, async (baseUrl) => {
      // 1. Explicit x-request-id
      const res1 = await fetch(`${baseUrl}/api/ping/42?email=user@example.com`, {
        headers: {
          'x-request-id': 'req-explicit-001',
          authorization: 'Bearer top-secret-jwt',
          cookie: 'sid=sensitive-cookie',
        },
      });
      assert.strictEqual(res1.status, 200);
      assert.strictEqual(res1.headers.get('x-request-id'), 'req-explicit-001');

      // 2. Azure Front Door / App Service x-ms-request-id fallback
      const res2 = await fetch(`${baseUrl}/api/ping/99`, {
        headers: {
          'x-ms-request-id': 'ms-azure-req-777',
        },
      });
      assert.strictEqual(res2.status, 200);
      assert.strictEqual(res2.headers.get('x-request-id'), 'ms-azure-req-777');

      // 3. Generated UUID fallback when no header is supplied
      const res3 = await fetch(`${baseUrl}/api/ping/100`);
      assert.strictEqual(res3.status, 200);
      const generatedId = res3.headers.get('x-request-id');
      assert.ok(generatedId && /^[0-9a-f-]{36}$/i.test(generatedId), `expected UUID, got ${generatedId}`);
    });

    const records = sink.parsed();
    assert.strictEqual(records.length, 3);

    const first = records[0];
    assert.strictEqual((first.req as Record<string, unknown>).id, 'req-explicit-001');
    assert.strictEqual(first.route, '/api/ping/:id');
    assert.strictEqual((first.res as Record<string, unknown>).statusCode, 200);
    assert.strictEqual(typeof first.responseTime, 'number');
    assert.strictEqual(first.traceId, traceId);

    const firstLine = sink.lines[0];
    assert.ok(!firstLine.includes('top-secret-jwt'), 'authorization header must be redacted');
    assert.ok(!firstLine.includes('sensitive-cookie'), 'cookie header must be redacted');
    assert.ok(!firstLine.includes('user@example.com'), 'email in query string must be scrubbed');

    assert.strictEqual((records[1].req as Record<string, unknown>).id, 'ms-azure-req-777');
  });

  test('sendSafeError logs via req.log.error and returns requestId matching X-Request-Id', async () => {
    const sink = createMemoryLogSink();
    const logger = createServerLogger({
      destination: sink.stream,
      getTraceContext: () => ({ traceId: '11111111111111111111111111111111' }),
    });

    const app = express();
    app.use(createHttpLoggerMiddleware({ logger }));
    app.get('/api/fail-safe', (_req, res) => {
      sendSafeError(res, new Error('Upstream failed for jan@example.com'), {
        status: 502,
        code: 'UPSTREAM_ERROR',
        message: 'Upstream provider failed',
      });
    });

    await withTestServer(app, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/fail-safe`, {
        headers: { 'x-request-id': 'safe-err-123' },
      });
      assert.strictEqual(res.status, 502);
      assert.strictEqual(res.headers.get('x-request-id'), 'safe-err-123');
      const body = (await res.json()) as Record<string, unknown>;
      assert.strictEqual(body.code, 'UPSTREAM_ERROR');
      assert.strictEqual(body.requestId, 'safe-err-123');
    });

    const records = sink.parsed();
    const safeErrorLog = records.find((r) => r.msg === 'Safe error response sent');
    assert.ok(safeErrorLog, 'sendSafeError must emit a structured Pino error log');
    assert.strictEqual(safeErrorLog.level, 50);
    assert.strictEqual(safeErrorLog.requestId, 'safe-err-123');
    assert.strictEqual(safeErrorLog.code, 'UPSTREAM_ERROR');
    assert.ok(!JSON.stringify(safeErrorLog).includes('jan@example.com'));
  });

  test('createServerErrorHandler attaches request_id and active trace_id to Sentry 5xx events', async () => {
    const captured: Array<{ err: unknown; ctx: ServerErrorHandlerContext }> = [];
    const sink = createMemoryLogSink();
    const logger = createServerLogger({ destination: sink.stream });
    const traceId = '99999999999999999999999999999999';

    const app = express();
    app.use(createHttpLoggerMiddleware({ logger }));
    app.get('/api/crash', () => {
      throw new Error('Unhandled route crash');
    });
    app.use(
      createServerErrorHandler({
        getTraceId: () => traceId,
        capture: (err, ctx) => {
          captured.push({ err, ctx });
        },
      })
    );
    app.use(
      (
        err: unknown,
        req: express.Request,
        res: express.Response,
        _next: express.NextFunction
      ) => {
        const requestId = extractRequestIdFromResponse(res);
        req.log.error({ err, status: 500, requestId }, 'Unhandled request error');
        res.status(500).json({ error: 'Internal server error', requestId });
      }
    );

    await withTestServer(app, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/crash`, {
        headers: { 'x-request-id': 'sentry-corr-456' },
      });
      assert.strictEqual(res.status, 500);
      assert.strictEqual(res.headers.get('x-request-id'), 'sentry-corr-456');
      const body = (await res.json()) as Record<string, unknown>;
      assert.strictEqual(body.requestId, 'sentry-corr-456');
    });

    assert.strictEqual(captured.length, 1);
    assert.strictEqual(captured[0].ctx.requestId, 'sentry-corr-456');
    assert.strictEqual(captured[0].ctx.traceId, traceId);
    assert.strictEqual(captured[0].ctx.status, 500);
  });
});

describe('Azure Monitor OpenTelemetry safe startup and static wiring', () => {
  test('initAzureMonitorTelemetry is a clean no-op when APPLICATIONINSIGHTS_CONNECTION_STRING is unset', () => {
    const config = getAzureMonitorConfig({});
    assert.strictEqual(config.enabled, false);
    assert.strictEqual(config.connectionString, '');

    let registerCalled = false;
    const initialized = initAzureMonitorTelemetry(
      {},
      {
        force: true,
        register: () => {
          registerCalled = true;
        },
      }
    );
    assert.strictEqual(initialized, false);
    assert.strictEqual(registerCalled, false);
  });

  test('initAzureMonitorTelemetry registers Azure Monitor with console auto-collection disabled when configured', () => {
    let capturedOptions: AzureMonitorOpenTelemetryOptions | undefined;
    const initialized = initAzureMonitorTelemetry(
      {
        APPLICATIONINSIGHTS_CONNECTION_STRING:
          'InstrumentationKey=00000000-0000-0000-0000-000000000000;IngestionEndpoint=https://example.in.applicationinsights.azure.com/',
      },
      {
        force: true,
        register: (opts) => {
          capturedOptions = opts;
        },
      }
    );
    assert.strictEqual(initialized, true);
    assert.ok(capturedOptions);
    assert.strictEqual(capturedOptions.instrumentationOptions?.http?.enabled, true);
    assert.strictEqual(capturedOptions.instrumentationOptions?.azureSdk?.enabled, true);
    assert.strictEqual(capturedOptions.instrumentationOptions?.postgreSql?.enabled, true);
    assert.strictEqual(capturedOptions.instrumentationOptions?.console?.enabled, false);
  });

  test('initAzureMonitorTelemetry swallows registration errors without crashing server startup', () => {
    const initialized = initAzureMonitorTelemetry(
      { APPLICATIONINSIGHTS_CONNECTION_STRING: 'invalid-connection-string' },
      {
        force: true,
        register: () => {
          throw new Error('Malformed connection string');
        },
      }
    );
    assert.strictEqual(initialized, false);
  });

  test('server.ts wires initAzureMonitorTelemetry, createHttpLoggerMiddleware, and structured error logging', () => {
    const serverTs = fs.readFileSync(path.join(process.cwd(), 'server.ts'), 'utf8');
    assert.ok(serverTs.includes('initAzureMonitorTelemetry()'));
    assert.ok(serverTs.includes('app.use(createHttpLoggerMiddleware())'));
    assert.ok(serverTs.includes("upstream: 'google_solar'"));
    assert.ok(serverTs.includes("upstream: 'google_places'"));
    assert.ok(serverTs.includes('extractRequestIdFromResponse(res)'));
  });
});
