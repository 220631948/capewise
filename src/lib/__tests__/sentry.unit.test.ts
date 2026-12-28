/**
 * ============================================================
 * FILE: src/lib/__tests__/sentry.unit.test.ts
 * PURPOSE:
 *   Unit tests for frontend Sentry configuration, release/environment
 *   resolution, localhost dev opt-in gating, POPIA scrubbing preservation,
 *   post-hydration idle scheduling, temporary listener handoff, on-demand
 *   boundary reporting, and static entry wiring contracts.
 * ============================================================
 */
import { describe, test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type * as SentryTypes from '@sentry/react';
import {
  MAX_BUFFERED_ERRORS,
  __resetSentryLoaderStateForTests,
  beforeSendScrubber,
  captureExceptionLazy,
  createDeferredReactErrorHandler,
  getClientSentryConfig,
  installEarlyErrorBuffer,
  isBenignWebsocketError,
  isLocalHostname,
  resolveClientSentryEnvironment,
  resolveClientSentryRelease,
  scheduleSentryInit,
  scrubText,
  shouldEnableClientSentry,
  truncateCoordinates,
  type SentryRuntimeModule,
} from '../sentry';
import { initSentryRuntime } from '../sentryRuntime';

const FAKE_DSN = 'https://public-key@o123.ingest.sentry.io/456';
const PROD_HOST = 'capewise-fd-dev.web.app';

type MockListener = (event: Event) => void;

function createMockWindowAndDoc(readyState: DocumentReadyState = 'loading') {
  const listeners = new Map<string, Set<MockListener>>();
  const idleCallbacks: Array<() => void> = [];
  const timeoutCallbacks: Array<() => void> = [];

  const win = {
    location: { hostname: PROD_HOST },
    addEventListener(type: string, fn: MockListener, opts?: { once?: boolean }) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      if (opts?.once) {
        const wrapped: MockListener = (ev) => {
          listeners.get(type)?.delete(wrapped);
          fn(ev);
        };
        listeners.get(type)!.add(wrapped);
      } else {
        listeners.get(type)!.add(fn);
      }
    },
    removeEventListener(type: string, fn: MockListener) {
      listeners.get(type)?.delete(fn);
    },
    requestIdleCallback(cb: () => void) {
      idleCallbacks.push(cb);
      return idleCallbacks.length;
    },
    setTimeout(cb: () => void) {
      timeoutCallbacks.push(cb);
      return timeoutCallbacks.length;
    },
  } as unknown as Window & typeof globalThis;

  const doc = { readyState } as Document;

  return {
    win,
    doc,
    listeners,
    idleCallbacks,
    timeoutCallbacks,
    dispatch(type: string, event: unknown) {
      for (const fn of [...(listeners.get(type) ?? [])]) {
        fn(event as Event);
      }
    },
    listenerCount(type: string): number {
      return listeners.get(type)?.size ?? 0;
    },
  };
}

describe('frontend Sentry configuration and release/environment resolution', () => {
  beforeEach(() => {
    __resetSentryLoaderStateForTests();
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
    assert.strictEqual(shouldEnableClientSentry({}, PROD_HOST), false);
    assert.strictEqual(
      shouldEnableClientSentry({ VITE_SENTRY_DSN: FAKE_DSN }, 'localhost'),
      false
    );
    assert.strictEqual(
      shouldEnableClientSentry({ VITE_SENTRY_DSN: FAKE_DSN }, '127.0.0.1'),
      false
    );
    assert.strictEqual(
      shouldEnableClientSentry(
        { VITE_SENTRY_DSN: FAKE_DSN, VITE_SENTRY_ENABLE_DEV: 'true' },
        'localhost'
      ),
      true
    );
    assert.strictEqual(
      shouldEnableClientSentry(
        {
          VITE_SENTRY_DSN: FAKE_DSN,
          VITE_SENTRY_ENABLE_DEV: 'true',
          VITE_DISABLE_SENTRY: 'true',
        },
        'localhost'
      ),
      false
    );
    assert.strictEqual(
      shouldEnableClientSentry({ VITE_SENTRY_DSN: FAKE_DSN }, PROD_HOST),
      true
    );
  });

  test('getClientSentryConfig and initSentryRuntime no-op cleanly when DSN is unset or localhost opt-in is off', () => {
    const disabledCfg = getClientSentryConfig({}, PROD_HOST);
    assert.strictEqual(disabledCfg.enabled, false);
    assert.strictEqual(disabledCfg.dsn, '');
    assert.strictEqual(initSentryRuntime({}, PROD_HOST), false);

    const localCfg = getClientSentryConfig(
      {
        VITE_SENTRY_DSN: FAKE_DSN,
        VITE_SENTRY_ENVIRONMENT: 'staging',
        VITE_SENTRY_RELEASE: 'capewise@abc1234',
      },
      'localhost'
    );
    assert.strictEqual(localCfg.enabled, false);
    assert.strictEqual(localCfg.environment, 'staging');
    assert.strictEqual(localCfg.release, 'capewise@abc1234');
    assert.strictEqual(
      initSentryRuntime({ VITE_SENTRY_DSN: FAKE_DSN }, 'localhost'),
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

  test('scheduleSentryInit does not load runtime when Sentry is disabled', async () => {
    let loadCount = 0;
    const mock = createMockWindowAndDoc('complete');

    const result = await scheduleSentryInit({
      env: {},
      hostname: PROD_HOST,
      win: mock.win,
      doc: mock.doc,
      loadRuntime: async () => {
        loadCount += 1;
        return {
          initSentryRuntime: () => true,
          captureException: () => 'id',
        };
      },
    });

    assert.strictEqual(result, false);
    assert.strictEqual(loadCount, 0);
    assert.strictEqual(mock.idleCallbacks.length, 0);
    assert.strictEqual(mock.timeoutCallbacks.length, 0);
  });

  test('scheduleSentryInit defers runtime load until after window.load and requestIdleCallback', async () => {
    const events: string[] = [];
    const mock = createMockWindowAndDoc('loading');

    const pending = scheduleSentryInit({
      env: { VITE_SENTRY_DSN: FAKE_DSN },
      hostname: PROD_HOST,
      win: mock.win,
      doc: mock.doc,
      loadRuntime: async () => {
        events.push('loadRuntime');
        return {
          initSentryRuntime: (_env, _host, onBeforeInit) => {
            onBeforeInit?.();
            events.push('initSentryRuntime');
            return true;
          },
          captureException: () => 'id',
        };
      },
    });

    // Before window.load, nothing has been scheduled or loaded
    assert.deepStrictEqual(events, []);
    assert.strictEqual(mock.idleCallbacks.length, 0);

    // Trigger window.load -> schedules requestIdleCallback but still does not load
    mock.dispatch('load', {});
    assert.deepStrictEqual(events, []);
    assert.strictEqual(mock.idleCallbacks.length, 1);

    // Trigger idle callback -> loads and initializes runtime
    mock.idleCallbacks[0]();
    const didInit = await pending;
    assert.strictEqual(didInit, true);
    assert.deepStrictEqual(events, ['loadRuntime', 'initSentryRuntime']);
  });

  test('scheduleSentryInit falls back to setTimeout when requestIdleCallback is absent', async () => {
    const mock = createMockWindowAndDoc('complete');
    (mock.win as unknown as Record<string, unknown>).requestIdleCallback = undefined;

    let initCalled = false;
    const pending = scheduleSentryInit({
      env: { VITE_SENTRY_DSN: FAKE_DSN },
      hostname: PROD_HOST,
      win: mock.win,
      doc: mock.doc,
      loadRuntime: async () => ({
        initSentryRuntime: () => {
          initCalled = true;
          return true;
        },
        captureException: () => 'id',
      }),
    });

    assert.strictEqual(initCalled, false);
    assert.strictEqual(mock.timeoutCallbacks.length, 1);

    mock.timeoutCallbacks[0]();
    const didInit = await pending;
    assert.strictEqual(didInit, true);
    assert.strictEqual(initCalled, true);
  });

  test('temporary pre-hydration listeners ignore websocket errors, buffer bounded errors, detach before Sentry.init, and flush once through beforeSendScrubber', async () => {
    const mock = createMockWindowAndDoc('loading');
    const lifecycle: string[] = [];
    const scrubbedMessages: string[] = [];
    let resolveLoad!: (mod: SentryRuntimeModule) => void;
    let loadCalls = 0;

    const loadPromise = new Promise<SentryRuntimeModule>((resolve) => {
      resolveLoad = resolve;
    });

    const opts = {
      env: { VITE_SENTRY_DSN: FAKE_DSN },
      hostname: PROD_HOST,
      win: mock.win,
      doc: mock.doc,
      loadRuntime: () => {
        loadCalls += 1;
        return loadPromise;
      },
    };

    installEarlyErrorBuffer(opts);
    assert.strictEqual(mock.listenerCount('error'), 1);
    assert.strictEqual(mock.listenerCount('unhandledrejection'), 1);

    // Benign Vite HMR websocket errors must be ignored and must not trigger load
    assert.strictEqual(isBenignWebsocketError('WebSocket connection failed'), true);
    mock.dispatch('error', { message: 'WebSocket closed unexpectedly', error: new Error('WebSocket closed') });
    mock.dispatch('unhandledrejection', { reason: new Error('Vite websocket disconnect') });
    assert.strictEqual(loadCalls, 0);

    // Dispatch more than MAX_BUFFERED_ERRORS early failures to verify bounded buffering
    for (let i = 0; i < MAX_BUFFERED_ERRORS + 5; i += 1) {
      mock.dispatch('error', {
        error: new Error(`early-${i} owner="Alice Smith"`),
        message: `early-${i}`,
      });
    }
    // Only a single in-flight dynamic import should be triggered
    assert.strictEqual(loadCalls, 1);

    // Also capture a React 19 onUncaughtError before runtime resolves
    const onUncaught = createDeferredReactErrorHandler('onUncaughtError', opts);
    onUncaught(new Error('react-early email=bob@example.com'), {
      componentStack: '\n    in BrokenWidget',
    });

    // Resolve the dynamic import; simulate Sentry.init() running beforeSendScrubber
    resolveLoad({
      initSentryRuntime: (_env, _host, onBeforeInit) => {
        onBeforeInit?.();
        lifecycle.push(
          `after-onBeforeInit:errorListeners=${mock.listenerCount('error')},rejectionListeners=${mock.listenerCount('unhandledrejection')}`
        );
        lifecycle.push('sentry.init');
        return true;
      },
      captureException: (error) => {
        const rawEvent = {
          message: error instanceof Error ? error.message : String(error),
        } as unknown as SentryTypes.ErrorEvent;
        const scrubbed = beforeSendScrubber(rawEvent);
        scrubbedMessages.push(scrubbed?.message ?? '');
        return 'event-id';
      },
    });

    await new Promise((r) => setTimeout(r, 10));

    // Listeners must have been detached BEFORE Sentry.init() ran
    assert.deepStrictEqual(lifecycle, [
      'after-onBeforeInit:errorListeners=0,rejectionListeners=0',
      'sentry.init',
    ]);

    // Bounded buffer flushed exactly MAX_BUFFERED_ERRORS items with POPIA scrubbing applied
    assert.strictEqual(scrubbedMessages.length, MAX_BUFFERED_ERRORS);
    assert.ok(
      scrubbedMessages.every((msg) => !msg.includes('Alice Smith') && !msg.includes('bob@example.com')),
      'all flushed early errors must be scrubbed by beforeSendScrubber'
    );
    assert.ok(
      scrubbedMessages.some((msg) => msg.includes('react-early') && msg.includes('[REDACTED EMAIL]')),
      'React 19 early error must be included and scrubbed'
    );

    // Subsequent window errors after handoff must NOT be captured by detached temporary listeners
    const countBefore = scrubbedMessages.length;
    mock.dispatch('error', { error: new Error('post-handoff-error'), message: 'post-handoff-error' });
    mock.dispatch('unhandledrejection', { reason: new Error('post-handoff-rejection') });
    assert.strictEqual(scrubbedMessages.length, countBefore);
  });

  test('captureExceptionLazy loads runtime on demand when enabled, no-ops when disabled, and swallows rejected imports', async () => {
    // 1. Disabled -> never calls loadRuntime
    let disabledLoadCalls = 0;
    await captureExceptionLazy(
      new Error('disabled-boundary-crash'),
      { tags: { boundary: 'root' } },
      {
        env: {},
        hostname: PROD_HOST,
        loadRuntime: async () => {
          disabledLoadCalls += 1;
          return { initSentryRuntime: () => true, captureException: () => 'id' };
        },
      }
    );
    assert.strictEqual(disabledLoadCalls, 0);

    // 2. Rejected dynamic import -> swallowed silently without throwing
    await assert.doesNotReject(async () => {
      await captureExceptionLazy(
        new Error('offline-boundary-crash'),
        { tags: { boundary: 'map' } },
        {
          env: { VITE_SENTRY_DSN: FAKE_DSN },
          hostname: PROD_HOST,
          loadRuntime: async () => {
            throw new Error('Failed to fetch dynamically imported module');
          },
        }
      );
    });

    // Reset state and verify enabled on-demand capture
    __resetSentryLoaderStateForTests();
    const captured: Array<{ error: unknown; context: unknown }> = [];
    await captureExceptionLazy(
      new Error('enabled-boundary-crash'),
      { tags: { boundary: 'route' } },
      {
        env: { VITE_SENTRY_DSN: FAKE_DSN },
        hostname: PROD_HOST,
        loadRuntime: async () => ({
          initSentryRuntime: () => true,
          captureException: (error, context) => {
            captured.push({ error, context });
            return 'event-id';
          },
        }),
      }
    );

    assert.strictEqual(captured.length, 1);
    assert.strictEqual(
      (captured[0].context as { tags?: Record<string, string> }).tags?.boundary,
      'route'
    );
  });

  test('static wiring contract: src/main.tsx defers Sentry after mount and entry/boundaries have zero static @sentry/react or sentryRuntime imports', () => {
    const repoRoot = process.cwd();
    const mainTsx = fs.readFileSync(path.join(repoRoot, 'src/main.tsx'), 'utf8');
    const rootBoundary = fs.readFileSync(
      path.join(repoRoot, 'src/components/layout/RootErrorBoundary.tsx'),
      'utf8'
    );

    const mainCode = mainTsx
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|[^:])\/\/[^\n]*/g, '$1');

    // src/main.tsx must NOT call synchronous initSentry()
    assert.ok(!mainCode.includes('initSentry('), 'src/main.tsx must not call synchronous initSentry()');

    // src/main.tsx must mount React before scheduling idle Sentry bootstrap
    const renderIndex = mainCode.indexOf('rootInstance.render(');
    const scheduleIndex = mainCode.indexOf('scheduleSentryInit(');
    assert.ok(renderIndex > 0, 'src/main.tsx must call rootInstance.render(...)');
    assert.ok(scheduleIndex > renderIndex, 'src/main.tsx must call scheduleSentryInit() after rootInstance.render(...)');

    // React 19 error hooks must use deferred forwarders
    assert.ok(
      mainTsx.includes("onUncaughtError: createDeferredReactErrorHandler('onUncaughtError')"),
      'src/main.tsx must wire React 19 onUncaughtError to deferred Sentry forwarder'
    );
    assert.ok(
      mainTsx.includes("onRecoverableError: createDeferredReactErrorHandler('onRecoverableError')"),
      'src/main.tsx must wire React 19 onRecoverableError to deferred Sentry forwarder'
    );
    assert.ok(mainTsx.includes('installEarlyErrorBuffer()'), 'src/main.tsx must install early error buffer');
    assert.ok(mainTsx.includes('<RootErrorBoundary>'), 'src/main.tsx must mount RootErrorBoundary');
    assert.ok(!rootBoundary.includes('text-white'), 'RootErrorBoundary must not use raw text-white utility');

    // Zero static runtime imports of @sentry/react or sentryRuntime across entry, facade, config, and all 5 boundaries
    const guardedFiles = [
      'src/main.tsx',
      'src/lib/sentry.ts',
      'src/lib/sentryConfig.ts',
      'src/components/layout/RootErrorBoundary.tsx',
      'src/components/layout/RouteErrorBoundary.tsx',
      'src/components/map/DrawerErrorBoundary.tsx',
      'src/components/map/MapErrorBoundary.tsx',
      'src/components/search/OmniSearchErrorBoundary.tsx',
    ];
    const staticSentryImportRe =
      /^\s*import\s+(?!type\b)[^;\n]*from\s+['"](?:@sentry\/react|(?:\.|@\/lib)\/sentryRuntime(?:\.ts)?)['"]/gm;

    for (const rel of guardedFiles) {
      const src = fs.readFileSync(path.join(repoRoot, rel), 'utf8');
      const hits = src.match(staticSentryImportRe) || [];
      assert.deepStrictEqual(
        hits,
        [],
        `${rel} must not statically import @sentry/react or sentryRuntime: ${hits.join('; ')}`
      );
    }
  });
});
