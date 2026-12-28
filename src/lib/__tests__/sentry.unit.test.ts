/**
 * ============================================================
 * FILE: src/lib/__tests__/sentry.unit.test.ts
 * PURPOSE:
 *   Unit tests for frontend Sentry configuration, release/environment
 *   resolution, localhost dev opt-in gating, POPIA scrubbing preservation,
 *   and React 19 entry wiring contracts.
 * ============================================================
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type * as SentryTypes from '@sentry/react';
import {
  beforeBreadcrumbScrubber,
  beforeSendScrubber,
  getClientSentryConfig,
  initSentry,
  isLocalHostname,
  resolveClientSentryEnvironment,
  resolveClientSentryRelease,
  scrubText,
  shouldEnableClientSentry,
  truncateCoordinates,
} from '../sentry';

describe('frontend Sentry configuration and release/environment resolution', () => {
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
    assert.strictEqual(localCfg.tracesSampleRate, 0);

    const prodCfg = getClientSentryConfig(
      {
        VITE_SENTRY_DSN: 'https://public-key@o123.ingest.sentry.io/456',
        MODE: 'production',
        PROD: true,
      },
      'app.capewise.co.za'
    );
    assert.strictEqual(prodCfg.enabled, true);
    assert.strictEqual(prodCfg.tracesSampleRate, 0, 'client Sentry must stay crash-only with tracesSampleRate 0');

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
      request: {
        url: 'https://app.capewise.co.za/api/parcels?lat=-33.92487&lng=18.42419',
        headers: { Authorization: 'Bearer secret.jwt.token' },
      },
      extra: {
        coords: [18.42419, -33.92487],
        contact: 'john@example.com',
      },
      contexts: {
        parcel: { lat: -33.92487, lng: 18.42419 },
      },
      tags: {
        ownerEmail: 'john@example.com',
      },
    } as unknown as SentryTypes.ErrorEvent);

    assert.ok(event);
    assert.ok(!event.message?.includes('John Smith'));
    assert.ok(!event.message?.includes(fakeKey));
    assert.strictEqual(event.user?.email, undefined);
    assert.strictEqual(event.user?.ip_address, undefined);
    assert.strictEqual(event.user?.username, undefined);
    assert.strictEqual(event.user?.id, 'user_123');
    assert.strictEqual(
      event.request?.url,
      'https://app.capewise.co.za/api/parcels?lat=-33.92&lng=18.42'
    );
    assert.strictEqual(event.request?.headers?.Authorization, '[REDACTED_SECRET]');
    assert.deepStrictEqual((event.extra as any)?.coords, [18.42, -33.92]);
    assert.strictEqual((event.extra as any)?.contact, '[REDACTED EMAIL]');
    assert.deepStrictEqual((event.contexts as any)?.parcel, { lat: -33.92, lng: 18.42 });
    assert.strictEqual((event.tags as any)?.ownerEmail, '[REDACTED EMAIL]');

    const crumb = beforeBreadcrumbScrubber({
      message: 'Fetched parcel for john@example.com at 18.42419, -33.92487',
      data: {
        coords: [18.42419, -33.92487],
        phone: '+27821234567',
      },
    });
    assert.ok(crumb);
    assert.strictEqual(crumb.message, 'Fetched parcel for [REDACTED EMAIL] at 18.42, -33.92');
    assert.deepStrictEqual(crumb.data?.coords, [18.42, -33.92]);
    assert.strictEqual(crumb.data?.phone, '[REDACTED PHONE]');
  });

  test('static wiring contract: src/main.tsx initializes Sentry, omits startup initAnalytics, and client Sentry wires crash-only beforeBreadcrumb', () => {
    const repoRoot = process.cwd();
    const mainTsx = fs.readFileSync(path.join(repoRoot, 'src/main.tsx'), 'utf8');
    const clientSentry = fs.readFileSync(path.join(repoRoot, 'src/lib/sentry.ts'), 'utf8');
    const rootBoundary = fs.readFileSync(
      path.join(repoRoot, 'src/components/layout/RootErrorBoundary.tsx'),
      'utf8'
    );

    const mainCodeOnly = mainTsx
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '');
    assert.ok(mainTsx.includes('initSentry()'), 'src/main.tsx must call initSentry()');
    assert.ok(
      !mainCodeOnly.includes('initAnalytics('),
      'src/main.tsx must not unconditionally call initAnalytics() on startup'
    );
    assert.ok(
      clientSentry.includes('tracesSampleRate: 0'),
      'src/lib/sentry.ts must keep client Sentry crash-only (tracesSampleRate: 0)'
    );
    assert.ok(
      clientSentry.includes('beforeBreadcrumb: beforeBreadcrumbScrubber'),
      'src/lib/sentry.ts must wire beforeBreadcrumbScrubber into Sentry.init'
    );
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
  });
});
