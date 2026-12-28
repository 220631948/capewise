/**
 * ============================================================
 * FILE: src/server/__tests__/sentry.unit.test.ts
 * PURPOSE:
 *   Unit and Express 5 integration tests for server-side Sentry
 *   configuration, release/environment resolution, Express 5 error
 *   capture middleware, process error/shutdown flush handlers, and
 *   POPIA scrubbing preservation.
 * ============================================================
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import type * as SentryTypes from '@sentry/node';
import {
  createServerErrorHandler,
  flushServerSentry,
  getServerSentryConfig,
  initServerSentry,
  registerServerProcessErrorHandlers,
  resolveErrorStatusCode,
  resolveServerSentryEnvironment,
  resolveServerSentryRelease,
  scrubServerText,
  serverBeforeBreadcrumbScrubber,
  serverBeforeSendScrubber,
  serverBeforeSendTransactionScrubber,
  type ServerTransactionEvent,
} from '../sentry';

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

describe('backend Sentry configuration and release/environment resolution', () => {
  test('resolveServerSentryEnvironment respects SENTRY_ENVIRONMENT, VITE_SENTRY_ENVIRONMENT, and NODE_ENV', () => {
    assert.strictEqual(
      resolveServerSentryEnvironment({
        SENTRY_ENVIRONMENT: 'staging',
        NODE_ENV: 'production',
      }),
      'staging'
    );
    assert.strictEqual(
      resolveServerSentryEnvironment({
        VITE_SENTRY_ENVIRONMENT: 'preview',
        NODE_ENV: 'production',
      }),
      'preview'
    );
    assert.strictEqual(
      resolveServerSentryEnvironment({ NODE_ENV: 'production' }),
      'production'
    );
    assert.strictEqual(resolveServerSentryEnvironment({}), 'development');
  });

  test('resolveServerSentryRelease resolves explicit release, commit SHA, package version, or dev fallback', () => {
    assert.strictEqual(
      resolveServerSentryRelease({
        SENTRY_RELEASE: 'capewise@v2.5.0',
        GITHUB_SHA: 'abcdef1234567890',
      }),
      'capewise@v2.5.0'
    );
    assert.strictEqual(
      resolveServerSentryRelease({ GITHUB_SHA: 'abcdef1234567890' }),
      'capewise@abcdef1'
    );
    assert.strictEqual(
      resolveServerSentryRelease({ WEBSITE_COMMIT_ID: '1234567890abcdef' }),
      'capewise@1234567'
    );
    assert.strictEqual(
      resolveServerSentryRelease({ npm_package_version: '1.4.2' }),
      'capewise@1.4.2'
    );
    assert.strictEqual(
      resolveServerSentryRelease({ npm_package_version: '0.0.0' }),
      'capewise@dev'
    );
    assert.strictEqual(resolveServerSentryRelease({}), 'capewise@dev');
  });

  test('initServerSentry and flushServerSentry no-op cleanly when DSN is unset', async () => {
    const cfg = getServerSentryConfig({});
    assert.strictEqual(cfg.enabled, false);
    assert.strictEqual(cfg.dsn, '');
    assert.strictEqual(initServerSentry({}), false);
    assert.strictEqual(await flushServerSentry(50), true);
  });

  test('resolveErrorStatusCode handles body-parser, 4xx, and default 500 errors', () => {
    assert.strictEqual(resolveErrorStatusCode({ type: 'entity.parse.failed' }), 400);
    assert.strictEqual(resolveErrorStatusCode({ type: 'entity.too.large' }), 413);
    assert.strictEqual(resolveErrorStatusCode({ status: 403 }), 403);
    assert.strictEqual(resolveErrorStatusCode({ statusCode: 503 }), 503);
    assert.strictEqual(resolveErrorStatusCode(new Error('boom')), 500);
  });
});

describe('Express 5 createServerErrorHandler middleware', () => {
  test('captures 5xx errors, skips 4xx/body-parser errors, and preserves HTTP responses', async () => {
    const captured: Array<{ err: unknown; method: string; path: string; status: number }> = [];
    const app = express();

    app.get('/boom', () => {
      throw new Error('Unhandled 500 explosion');
    });
    app.get('/bad-request', () => {
      const err = new Error('Missing parcel id') as Error & { status?: number };
      err.status = 400;
      throw err;
    });
    app.get('/too-large', () => {
      const err = new Error('Payload too large') as Error & { type?: string };
      err.type = 'entity.too.large';
      throw err;
    });

    app.use(
      createServerErrorHandler({
        capture: (err, ctx) => {
          captured.push({ err, ...ctx });
        },
      })
    );

    // Downstream HTTP error formatter mirroring server.ts
    app.use(
      (
        err: unknown,
        _req: express.Request,
        res: express.Response,
        _next: express.NextFunction
      ) => {
        const status = resolveErrorStatusCode(err);
        res.status(status).json({ error: (err as Error).message });
      }
    );

    await withTestServer(app, async (baseUrl) => {
      const res500 = await fetch(`${baseUrl}/boom`);
      assert.strictEqual(res500.status, 500);
      assert.deepStrictEqual(await res500.json(), { error: 'Unhandled 500 explosion' });

      const res400 = await fetch(`${baseUrl}/bad-request`);
      assert.strictEqual(res400.status, 400);
      assert.deepStrictEqual(await res400.json(), { error: 'Missing parcel id' });

      const res413 = await fetch(`${baseUrl}/too-large`);
      assert.strictEqual(res413.status, 413);
      assert.deepStrictEqual(await res413.json(), { error: 'Payload too large' });
    });

    assert.strictEqual(captured.length, 1, 'only 5xx errors should be captured');
    assert.strictEqual(captured[0].method, 'GET');
    assert.strictEqual(captured[0].path, '/boom');
    assert.strictEqual(captured[0].status, 500);
  });

  test('telemetry failure inside capture never breaks downstream Express error response', async () => {
    const app = express();
    app.get('/boom', () => {
      throw new Error('Primary route failure');
    });
    app.use(
      createServerErrorHandler({
        capture: () => {
          throw new Error('Sentry transport failure');
        },
      })
    );
    app.use(
      (
        err: unknown,
        _req: express.Request,
        res: express.Response,
        _next: express.NextFunction
      ) => {
        res.status(500).json({ error: (err as Error).message });
      }
    );

    await withTestServer(app, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/boom`);
      assert.strictEqual(res.status, 500);
      assert.deepStrictEqual(await res.json(), { error: 'Primary route failure' });
    });
  });
});

describe('registerServerProcessErrorHandlers', () => {
  test('suppresses missing-ADC unhandledRejection and captures real rejections', async () => {
    const emitter = new EventEmitter();
    const captured: Array<{ err: unknown; context?: { tags?: Record<string, string> } }> = [];
    let flushCount = 0;

    const unregister = registerServerProcessErrorHandlers({
      target: emitter as unknown as Pick<NodeJS.Process, 'on' | 'off'>,
      capture: (err, context) => {
        captured.push({ err, context });
      },
      flush: async () => {
        flushCount += 1;
        return true;
      },
      onFatalExit: () => {},
    });

    try {
      emitter.emit(
        'unhandledRejection',
        new Error('Could not load the default credentials.')
      );
      assert.strictEqual(captured.length, 0);
      assert.strictEqual(flushCount, 0);

      const realErr = new Error('Unexpected async failure');
      emitter.emit('unhandledRejection', realErr);
      assert.strictEqual(captured.length, 1);
      assert.strictEqual(captured[0].err, realErr);
      assert.strictEqual(captured[0].context?.tags?.mechanism, 'unhandledRejection');
      assert.strictEqual(flushCount, 1);
    } finally {
      unregister();
    }
  });

  test('captures uncaughtException, flushes Sentry, and invokes onFatalExit(1)', async () => {
    const emitter = new EventEmitter();
    const events: string[] = [];
    let exitCode: number | null = null;

    const unregister = registerServerProcessErrorHandlers({
      target: emitter as unknown as Pick<NodeJS.Process, 'on' | 'off'>,
      capture: (_err, ctx) => {
        events.push(`capture:${ctx?.tags?.mechanism}`);
      },
      flush: async () => {
        events.push('flush');
        return true;
      },
      onFatalExit: (code) => {
        exitCode = code;
        events.push(`exit:${code}`);
      },
    });

    try {
      emitter.emit('uncaughtException', new Error('Fatal crash'));
      await new Promise((resolve) => setTimeout(resolve, 10));
      assert.deepStrictEqual(events, [
        'capture:uncaughtException',
        'flush',
        'exit:1',
      ]);
      assert.strictEqual(exitCode, 1);
    } finally {
      unregister();
    }
  });

  test('flushes Sentry cleanly during SIGTERM graceful shutdown', async () => {
    const emitter = new EventEmitter();
    const events: string[] = [];

    const unregister = registerServerProcessErrorHandlers({
      target: emitter as unknown as Pick<NodeJS.Process, 'on' | 'off'>,
      flush: async () => {
        events.push('flush');
        return true;
      },
      onShutdown: async (signal) => {
        events.push(`shutdown:${signal}`);
      },
      onFatalExit: (code) => {
        events.push(`exit:${code}`);
      },
    });

    try {
      emitter.emit('SIGTERM', 'SIGTERM');
      await new Promise((resolve) => setTimeout(resolve, 10));
      assert.deepStrictEqual(events, ['shutdown:SIGTERM', 'flush', 'exit:0']);
    } finally {
      unregister();
    }
  });
});

describe('backend POPIA scrubbing and static wiring contracts', () => {
  test('preserves scrubServerText and serverBeforeSendScrubber behavior', () => {
    const fakeKey = 'AIza' + 'Sy' + 'B'.repeat(35);
    const raw = `owner="Jan" phone=+27821234567 email=jan@example.com id=8001015009087 key="${fakeKey}" postgres://u:p@db:5432/app`;
    const scrubbed = scrubServerText(raw);
    assert.ok(!scrubbed.includes('Jan'));
    assert.ok(!scrubbed.includes('+27821234567'));
    assert.ok(!scrubbed.includes('jan@example.com'));
    assert.ok(!scrubbed.includes('8001015009087'));
    assert.ok(!scrubbed.includes(fakeKey));
    assert.ok(!scrubbed.includes('u:p@'));

    const event = serverBeforeSendScrubber({
      message: raw,
      user: {
        id: 'tenant_user_9999',
        email: 'jan@example.com',
        ip_address: '127.0.0.1',
        username: 'jan',
      },
      request: {
        url: 'https://api.capewise.co.za/parcels?lat=-33.92487&lng=18.42419&email=jan@example.com',
        headers: { Authorization: 'Bearer server.jwt.token', Cookie: 'sid=secret' },
      },
      extra: {
        coords: [18.42419, -33.92487],
        db: 'postgres://u:p@db:5432/app',
      },
      contexts: {
        parcel: { lat: -33.92487, lng: 18.42419 },
      },
      tags: {
        userEmail: 'jan@example.com',
      },
    } as unknown as SentryTypes.ErrorEvent);
    assert.ok(event);
    assert.strictEqual(event.user?.email, undefined);
    assert.strictEqual(event.user?.ip_address, undefined);
    assert.strictEqual(event.user?.id, 'tenant_u');
    assert.strictEqual(
      event.request?.url,
      'https://api.capewise.co.za/parcels?lat=-33.92&lng=18.42&email=[REDACTED_EMAIL]'
    );
    assert.strictEqual(event.request?.headers?.Authorization, '[REDACTED_SECRET]');
    assert.strictEqual(event.request?.headers?.Cookie, '[REDACTED_SECRET]');
    assert.deepStrictEqual((event.extra as any)?.coords, [18.42, -33.92]);
    assert.ok(!String((event.extra as any)?.db).includes('u:p@'));
    assert.deepStrictEqual((event.contexts as any)?.parcel, { lat: -33.92, lng: 18.42 });
    assert.strictEqual((event.tags as any)?.userEmail, '[REDACTED_EMAIL]');

    const tx = serverBeforeSendTransactionScrubber({
      request: {
        url: 'https://api.capewise.co.za/parcels?lat=-33.92487&lng=18.42419',
        headers: { Authorization: 'Bearer tx.jwt.token' },
      },
      extra: { parcelCoords: [18.42419, -33.92487] },
      tags: { contact: 'jan@example.com' },
    } as unknown as ServerTransactionEvent);
    assert.ok(tx);
    assert.strictEqual(tx.request?.url, 'https://api.capewise.co.za/parcels?lat=-33.92&lng=18.42');
    assert.strictEqual(tx.request?.headers?.Authorization, '[REDACTED_SECRET]');
    assert.deepStrictEqual((tx.extra as any)?.parcelCoords, [18.42, -33.92]);
    assert.strictEqual((tx.tags as any)?.contact, '[REDACTED_EMAIL]');

    const crumb = serverBeforeBreadcrumbScrubber({
      message: 'SQL query postgres://u:p@db:5432/app at 18.42419, -33.92487',
      data: { email: 'jan@example.com', coords: [18.42419, -33.92487] },
    });
    assert.ok(crumb);
    assert.ok(!crumb.message?.includes('u:p@'));
    assert.ok(crumb.message?.includes('18.42, -33.92'));
    assert.strictEqual(crumb.data?.email, '[REDACTED_EMAIL]');
    assert.deepStrictEqual(crumb.data?.coords, [18.42, -33.92]);
  });

  test('static wiring contract: no deprecated setupExpressErrorHandler and server.ts wires lifecycle handlers', () => {
    const repoRoot = process.cwd();
    const serverSentry = fs.readFileSync(
      path.join(repoRoot, 'src/server/sentry.ts'),
      'utf8'
    );
    const serverTs = fs.readFileSync(path.join(repoRoot, 'server.ts'), 'utf8');

    const serverSentryCodeOnly = serverSentry
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '');
    assert.ok(
      !serverSentryCodeOnly.includes('Sentry.setupExpressErrorHandler'),
      'src/server/sentry.ts must not call deprecated Sentry.setupExpressErrorHandler'
    );
    assert.ok(
      serverSentryCodeOnly.includes('beforeSendTransaction: serverBeforeSendTransactionScrubber'),
      'src/server/sentry.ts must wire serverBeforeSendTransactionScrubber into Sentry.init'
    );
    assert.ok(
      serverSentryCodeOnly.includes('beforeBreadcrumb: serverBeforeBreadcrumbScrubber'),
      'src/server/sentry.ts must wire serverBeforeBreadcrumbScrubber into Sentry.init'
    );
    assert.ok(serverTs.includes('initServerSentry()'), 'server.ts must call initServerSentry()');
    assert.ok(
      serverTs.includes('registerServerProcessErrorHandlers('),
      'server.ts must register process error/shutdown handlers'
    );
    assert.ok(
      serverTs.includes('setupServerErrorHandler(app)'),
      'server.ts must mount setupServerErrorHandler(app)'
    );
  });
});
