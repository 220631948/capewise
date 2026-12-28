/**
 * ============================================================
 * FILE: src/lib/__tests__/sentry.unit.test.ts
 * PURPOSE:
 *   Unit tests for frontend Sentry configuration, release/environment
 *   resolution, localhost dev opt-in gating, POPIA scrubbing preservation,
 *   lazy single-flight dynamic loading, pre-init event queue flushing,
 *   and React 19 entry wiring contracts.
 * ============================================================
 */
import { afterEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type * as SentryTypes from '@sentry/react';
import {
  __resetClientSentryForTests,
  __setClientSentryLoaderForTests,
  beforeSendScrubber,
  captureException,
  captureMessage,
  getClientSentryConfig,
  initSentry,
  isLocalHostname,
  MAX_PRE_INIT_QUEUE_SIZE,
  reactErrorHandler,
  resolveClientSentryEnvironment,
  resolveClientSentryRelease,
  scrubText,
  shouldEnableClientSentry,
  truncateCoordinates,
} from '../sentry';

type MockSentrySdk = {
  initCalls: Array<Record<string, unknown>>;
  exceptionCalls: Array<{ exception: unknown; hint: unknown }>;
  messageCalls: Array<{ message: string; captureContext: unknown }>;
  reactHandlerCalls: Array<{ error: unknown; errorInfo: unknown; callbackInvoked: boolean }>;
  sdk: typeof SentryTypes;
};

function createMockSentrySdk(): MockSentrySdk {
  const initCalls: Array<Record<string, unknown>> = [];
  const exceptionCalls: Array<{ exception: unknown; hint: unknown }> = [];
  const messageCalls: Array<{ message: string; captureContext: unknown }> = [];
  const reactHandlerCalls: Array<{ error: unknown; errorInfo: unknown; callbackInvoked: boolean }> = [];

  const sdk = {
    init(options: Record<string, unknown>) {
      initCalls.push(options);
    },
    captureException(exception: unknown, hint?: unknown) {
      exceptionCalls.push({ exception, hint });
      return `exc-${exceptionCalls.length}`;
    },
    captureMessage(message: string, captureContext?: unknown) {
      messageCalls.push({ message, captureContext });
      return `msg-${messageCalls.length}`;
    },
    reactErrorHandler(callback?: (error: unknown, errorInfo: unknown, eventId: string) => void) {
      return (error: unknown, errorInfo: unknown) => {
        const eventId = `react-${reactHandlerCalls.length + 1}`;
        let callbackInvoked = false;
        if (callback) {
          callback(error, errorInfo, eventId);
          callbackInvoked = true;
        }
        reactHandlerCalls.push({ error, errorInfo, callbackInvoked });
      };
    },
  } as unknown as typeof SentryTypes;

  return { initCalls, exceptionCalls, messageCalls, reactHandlerCalls, sdk };
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('frontend Sentry configuration and release/environment resolution', () => {
  afterEach(() => {
    __resetClientSentryForTests();
  });

  test('isLocalHostname detects localhost, loopback, and IPv4 hosts', () => {
    assert.strictEqual(isLocalHostname('localhost'), true);
    assert.strictEqual(isLocalHostname('127.0.0.1'), true);
    assert.strictEqual(isLocalHostname('::1'), true);
    assert.strictEqual(isLocalHostname('[::1]'), true);
    assert.strictEqual(isLocalHostname('192.168.1.42'), true);
    assert.strictEqual(isLocalHostname('capewise-fd-dev.web.app'), false);
    assert.strictEqual(isLocalHostname('app.capewise.co.za'), false);
  });

  test('resolveClientSentryEnvironment respects explicit env, MODE, and PROD defaults', () => {
    assert.strictEqual(
      resolveClientSentryEnvironment({
        VITE_SENTRY_ENVIRONMENT: 'staging',
        MODE: 'production',
        PROD: true,
      }),
      'staging'
    );
    assert.strictEqual(
      resolveClientSentryEnvironment({ MODE: 'production', PROD: true }),
      'production'
    );
    assert.strictEqual(
      resolveClientSentryEnvironment({ PROD: true }),
      'production'
    );
    assert.strictEqual(resolveClientSentryEnvironment({}), 'development');
  });

  test('resolveClientSentryRelease resolves explicit release, git SHA, or dev fallback', () => {
    assert.strictEqual(
      resolveClientSentryRelease({
        VITE_SENTRY_RELEASE: 'capewise@v2.4.0',
        VITE_GIT_SHA: 'abcdef1234567890',
      }),
      'capewise@v2.4.0'
    );
    assert.strictEqual(
      resolveClientSentryRelease({ VITE_GIT_SHA: 'abcdef1234567890' }),
      'capewise@abcdef1'
    );
    assert.strictEqual(
      resolveClientSentryRelease({ VITE_COMMIT_SHA: '9876543210fedcba' }),
      'capewise@9876543'
    );
    assert.strictEqual(resolveClientSentryRelease({}), 'capewise@dev');
  });

  test('shouldEnableClientSentry stays off without DSN or on localhost by default, with VITE_SENTRY_ENABLE_DEV opt-in', () => {
    const fakeDsn = 'https://public-key@o123.ingest.sentry.io/456';

    assert.strictEqual(shouldEnableClientSentry({}, 'capewise-fd-dev.web.app'), false);
    assert.strictEqual(
      shouldEnableClientSentry({ VITE_SENTRY_DSN: fakeDsn }, 'localhost'),
      false
    );
    assert.strictEqual(
      shouldEnableClientSentry({ VITE_SENTRY_DSN: fakeDsn }, '127.0.0.1'),
      false
    );
    assert.strictEqual(
      shouldEnableClientSentry(
        { VITE_SENTRY_DSN: fakeDsn, VITE_SENTRY_ENABLE_DEV: 'true' },
        'localhost'
      ),
      true
    );
    assert.strictEqual(
      shouldEnableClientSentry(
        {
          VITE_SENTRY_DSN: fakeDsn,
          VITE_SENTRY_ENABLE_DEV: 'true',
          VITE_DISABLE_SENTRY: 'true',
        },
        'localhost'
      ),
      false
    );
    assert.strictEqual(
      shouldEnableClientSentry({ VITE_SENTRY_DSN: fakeDsn }, 'capewise-fd-dev.web.app'),
      true
    );
  });

  test('getClientSentryConfig and initSentry no-op cleanly when DSN is unset or localhost opt-in is off', () => {
    const disabledCfg = getClientSentryConfig({}, 'capewise-fd-dev.web.app');
    assert.strictEqual(disabledCfg.enabled, false);
    assert.strictEqual(disabledCfg.dsn, '');
    assert.strictEqual(initSentry({}, 'capewise-fd-dev.web.app'), false);

    const localCfg = getClientSentryConfig(
      {
        VITE_SENTRY_DSN: 'https://public-key@o123.ingest.sentry.io/456',
        VITE_SENTRY_ENVIRONMENT: 'staging',
        VITE_SENTRY_RELEASE: 'capewise@abc1234',
      },
      'localhost'
    );
    assert.strictEqual(localCfg.enabled, false);
    assert.strictEqual(localCfg.environment, 'staging');
    assert.strictEqual(localCfg.release, 'capewise@abc1234');
    assert.strictEqual(
      initSentry(
        { VITE_SENTRY_DSN: 'https://public-key@o123.ingest.sentry.io/456' },
        'localhost'
      ),
      false
    );
  });

  test('preserves POPIA scrubbing exports and behavior', () => {
    const fakeKey = 'AIza' + 'Sy' + 'A'.repeat(35);
    const scrubbed = scrubText(`owner="Jane Doe" key="${fakeKey}"`);
    assert.ok(!scrubbed.includes('Jane Doe'));
    assert.ok(!scrubbed.includes(fakeKey));

    assert.deepStrictEqual(truncateCoordinates([18.42419, -33.92487]), [18.42, -33.92]);

    const event = beforeSendScrubber({
      message: `Error for owner="John Smith" key="${fakeKey}"`,
      user: {
        id: 'user_1234567890',
        email: 'john@example.com',
        ip_address: '10.0.0.1',
        username: 'jsmith',
      },
    } as unknown as SentryTypes.ErrorEvent);

    assert.ok(event);
    assert.ok(!event.message?.includes('John Smith'));
    assert.ok(!event.message?.includes(fakeKey));
    assert.strictEqual(event.user?.email, undefined);
    assert.strictEqual(event.user?.ip_address, undefined);
    assert.strictEqual(event.user?.username, undefined);
    assert.strictEqual(event.user?.id, 'user_123');
  });

  test('static wiring contract: src/main.tsx initializes Sentry, React 19 error hooks, and RootErrorBoundary', () => {
    const repoRoot = process.cwd();
    const mainTsx = fs.readFileSync(path.join(repoRoot, 'src/main.tsx'), 'utf8');
    const rootBoundary = fs.readFileSync(
      path.join(repoRoot, 'src/components/layout/RootErrorBoundary.tsx'),
      'utf8'
    );
    const sentryTs = fs.readFileSync(path.join(repoRoot, 'src/lib/sentry.ts'), 'utf8');

    assert.ok(mainTsx.includes('initSentry()'), 'src/main.tsx must call initSentry()');
    assert.ok(
      mainTsx.includes('onUncaughtError: reactErrorHandler()'),
      'src/main.tsx must wire React 19 onUncaughtError to Sentry reactErrorHandler'
    );
    assert.ok(
      mainTsx.includes('onRecoverableError: reactErrorHandler()'),
      'src/main.tsx must wire React 19 onRecoverableError to Sentry reactErrorHandler'
    );
    assert.ok(mainTsx.includes('<RootErrorBoundary>'), 'src/main.tsx must mount RootErrorBoundary');
    assert.ok(!rootBoundary.includes('text-white'), 'RootErrorBoundary must not use raw text-white utility');
    assert.strictEqual(
      /^\s*import\s+(?!type\b)[^;\n]*from\s+['"]@sentry\/react['"]/m.test(sentryTs),
      false,
      'src/lib/sentry.ts must not statically import @sentry/react at runtime'
    );
  });

  test('disabled runtime does not trigger dynamic import on initSentry, captureException, captureMessage, or reactErrorHandler', async () => {
    let loaderInvocations = 0;
    __setClientSentryLoaderForTests(async () => {
      loaderInvocations += 1;
      return createMockSentrySdk().sdk;
    });

    const enabled = initSentry(
      { VITE_SENTRY_DSN: 'https://public-key@o123.ingest.sentry.io/456' },
      'localhost'
    );
    assert.strictEqual(enabled, false);

    assert.strictEqual(captureException(new Error('local error')), '');
    assert.strictEqual(captureMessage('local message'), '');
    const handler = reactErrorHandler();
    handler(new Error('local react error'), { componentStack: '\n  at App' });

    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.strictEqual(loaderInvocations, 0, 'disabled runtime must never load @sentry/react');
  });

  test('initSentry defers @sentry/react loading and initializes with beforeSendScrubber once idle fires', async () => {
    const mock = createMockSentrySdk();
    let loaderInvocations = 0;
    __setClientSentryLoaderForTests(async () => {
      loaderInvocations += 1;
      return mock.sdk;
    });

    const enabled = initSentry(
      {
        VITE_SENTRY_DSN: 'https://public-key@o123.ingest.sentry.io/456',
        VITE_SENTRY_ENVIRONMENT: 'production',
        VITE_SENTRY_RELEASE: 'capewise@abc1234',
        PROD: true,
      },
      'app.capewise.co.za'
    );
    assert.strictEqual(enabled, true);
    assert.strictEqual(loaderInvocations, 0, 'initSentry must not synchronously import @sentry/react');

    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.strictEqual(loaderInvocations, 1);
    assert.strictEqual(mock.initCalls.length, 1);
    assert.strictEqual(mock.initCalls[0].dsn, 'https://public-key@o123.ingest.sentry.io/456');
    assert.strictEqual(mock.initCalls[0].environment, 'production');
    assert.strictEqual(mock.initCalls[0].release, 'capewise@abc1234');
    assert.strictEqual(mock.initCalls[0].tracesSampleRate, 0.1);
    assert.strictEqual(mock.initCalls[0].beforeSend, beforeSendScrubber);
  });

  test('pre-init captureException, captureMessage, and reactErrorHandler queue events, load immediately, and flush in FIFO order', async () => {
    const mock = createMockSentrySdk();
    let resolveLoader!: (sdk: typeof SentryTypes) => void;
    let loaderInvocations = 0;
    const deliveryOrder: string[] = [];

    const origCaptureException = mock.sdk.captureException;
    const origCaptureMessage = mock.sdk.captureMessage;
    const origReactErrorHandler = mock.sdk.reactErrorHandler;
    (mock.sdk as unknown as Record<string, unknown>).captureException = (
      exception: unknown,
      hint?: unknown
    ) => {
      deliveryOrder.push(`exc:${(exception as Error).message}`);
      return origCaptureException(exception, hint as never);
    };
    (mock.sdk as unknown as Record<string, unknown>).captureMessage = (
      message: string,
      captureContext?: unknown
    ) => {
      deliveryOrder.push(`msg:${message}`);
      return origCaptureMessage(message, captureContext as never);
    };
    (mock.sdk as unknown as Record<string, unknown>).reactErrorHandler = (
      cb?: (error: unknown, errorInfo: unknown, eventId: string) => void
    ) => {
      const inner = origReactErrorHandler(cb as never);
      return (error: unknown, errorInfo: unknown) => {
        deliveryOrder.push(`react:${(error as Error).message}`);
        inner(error, errorInfo as never);
      };
    };

    __setClientSentryLoaderForTests(() => {
      loaderInvocations += 1;
      return new Promise((resolve) => {
        resolveLoader = resolve;
      });
    });

    const enabled = initSentry(
      { VITE_SENTRY_DSN: 'https://public-key@o123.ingest.sentry.io/456' },
      'app.capewise.co.za'
    );
    assert.strictEqual(enabled, true);
    assert.strictEqual(loaderInvocations, 0);

    let customCbEventId = '';
    const onUncaught = reactErrorHandler((_err, _info, eventId) => {
      customCbEventId = eventId;
    });

    // Queue three events before SDK finishes loading
    const err1 = new Error('early-crash-1');
    captureException(err1, { tags: { boundary: 'root' } });
    assert.strictEqual(loaderInvocations, 1, 'captureException must trigger immediate single-flight load');

    captureMessage('early-warning-2', 'warning');
    onUncaught(new Error('early-react-3'), { componentStack: '\n  at CrashComponent' });
    assert.strictEqual(loaderInvocations, 1, 'subsequent queued events must reuse in-flight load');

    // Resolve the dynamic import and wait for init + flush
    resolveLoader(mock.sdk);
    await flushMicrotasks();

    assert.strictEqual(mock.initCalls.length, 1);
    assert.strictEqual(mock.initCalls[0].beforeSend, beforeSendScrubber);
    assert.deepStrictEqual(deliveryOrder, [
      'exc:early-crash-1',
      'msg:early-warning-2',
      'react:early-react-3',
    ]);
    assert.strictEqual(mock.exceptionCalls.length, 1);
    assert.strictEqual(mock.messageCalls.length, 1);
    assert.strictEqual(mock.reactHandlerCalls.length, 1);
    assert.deepStrictEqual(mock.reactHandlerCalls[0].errorInfo, {
      componentStack: '\n  at CrashComponent',
    });
    assert.strictEqual(customCbEventId, 'react-1');

    // Once loaded, calls forward synchronously and return event IDs
    const directId = captureException(new Error('post-init-4'));
    assert.strictEqual(directId, 'exc-2');
    onUncaught(new Error('post-init-react-5'), { componentStack: '\n  at PostInit' });
    assert.strictEqual(mock.reactHandlerCalls.length, 2);
  });

  test('pre-init queue is bounded to MAX_PRE_INIT_QUEUE_SIZE entries', async () => {
    const mock = createMockSentrySdk();
    let resolveLoader!: (sdk: typeof SentryTypes) => void;
    __setClientSentryLoaderForTests(
      () =>
        new Promise((resolve) => {
          resolveLoader = resolve;
        })
    );

    assert.strictEqual(
      initSentry(
        { VITE_SENTRY_DSN: 'https://public-key@o123.ingest.sentry.io/456' },
        'app.capewise.co.za'
      ),
      true
    );

    for (let i = 0; i < MAX_PRE_INIT_QUEUE_SIZE + 10; i += 1) {
      captureException(new Error(`burst-${i}`));
    }

    resolveLoader(mock.sdk);
    await flushMicrotasks();

    assert.strictEqual(mock.exceptionCalls.length, MAX_PRE_INIT_QUEUE_SIZE);
    assert.strictEqual((mock.exceptionCalls[0].exception as Error).message, 'burst-0');
    assert.strictEqual(
      (mock.exceptionCalls[MAX_PRE_INIT_QUEUE_SIZE - 1].exception as Error).message,
      `burst-${MAX_PRE_INIT_QUEUE_SIZE - 1}`
    );
  });

  test('failed dynamic import is caught safely, clears in-flight promise, and drops queued events', async () => {
    let attempts = 0;
    const mock = createMockSentrySdk();

    __setClientSentryLoaderForTests(async () => {
      attempts += 1;
      if (attempts === 1) {
        throw new Error('ChunkLoadError: blocked by ad-blocker');
      }
      return mock.sdk;
    });

    assert.strictEqual(
      initSentry(
        { VITE_SENTRY_DSN: 'https://public-key@o123.ingest.sentry.io/456' },
        'app.capewise.co.za'
      ),
      true
    );

    // First attempt rejects; must not throw unhandled rejection
    captureException(new Error('dropped-while-offline'));
    await flushMicrotasks();
    assert.strictEqual(attempts, 1);
    assert.strictEqual(mock.exceptionCalls.length, 0);

    // Subsequent error retries loading cleanly and delivers only the new error
    captureException(new Error('recovered-after-retry'));
    await flushMicrotasks();
    assert.strictEqual(attempts, 2);
    assert.strictEqual(mock.exceptionCalls.length, 1);
    assert.strictEqual((mock.exceptionCalls[0].exception as Error).message, 'recovered-after-retry');
  });
});
