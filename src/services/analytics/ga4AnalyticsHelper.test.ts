/// <reference types="vite/client" />
/**
 * ============================================================
 * FILE: src/services/analytics/ga4AnalyticsHelper.test.ts
 * PURPOSE:
 *   Comprehensive test suite for GA4 product analytics helper
 *   (`src/services/analytics/ga4AnalyticsHelper.ts`).
 *
 * COVERAGE:
 *   - initAnalytics(): missing/empty env no-op, valid ID stubbing,
 *     consent restoration from localStorage, default denied consent,
 *     config flags, script tag injection & deduplication.
 *   - setAnalyticsConsent() & getAnalyticsConsent(): explicit opt-in/opt-out,
 *     persistence, error handling when localStorage throws.
 *   - isAnalyticsEnabled(): state evaluation (initialized + ID + consent + gtag).
 *   - emit(): disabled no-op, registered events, PII scrub rejection.
 *   - emitParcelEvent(): salted parcel reference hashing, salt outage
 *     fallback (parcel_linked: false).
 *   - setAnalyticsUser(): user identity and role property binding.
 * ============================================================
 */

import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  ANALYTICS_CONSENT_CACHE_KEY,
  FUNNEL_EVENT_ENDPOINT,
  PARCEL_SALT_CACHE_KEY,
} from '../../types/analytics';
import {
  initAnalytics,
  setAnalyticsConsent,
  getAnalyticsConsent,
  isAnalyticsEnabled,
  isFirstPartyAnalyticsEnabled,
  subscribeAnalyticsConsent,
  emit,
  emitFunnelEvent,
  emitParcelEvent,
  setAnalyticsUser,
} from './ga4AnalyticsHelper';

// Helper interface for captured script elements
interface ScriptMock {
  async: boolean;
  dataset: Record<string, string>;
  src: string;
}

// Global browser environment setup
let mockScripts: ScriptMock[] = [];
let mockStorage: Record<string, string> = {};
let mockDataLayer: unknown[] = [];
let mockGtagCalls: unknown[][] = [];

const originalEnvId = process.env.VITE_GA4_MEASUREMENT_ID;

function setupMockBrowserEnvironment() {
  mockScripts = [];
  mockStorage = {};
  mockDataLayer = [];
  mockGtagCalls = [];

  const headMock = {
    appendChild: (script: ScriptMock) => {
      mockScripts.push(script);
    },
  };

  const documentMock = {
    head: headMock,
    querySelector: (selector: string) => {
      const match = selector.match(/script\[data-ga4="([^"]+)"\]/);
      if (match) {
        const id = match[1];
        return mockScripts.find((s) => s.dataset.ga4 === id) || null;
      }
      return null;
    },
    createElement: (tagName: string) => {
      if (tagName === 'script') {
        const scriptObj: ScriptMock = {
          async: false,
          dataset: {},
          src: '',
        };
        return scriptObj;
      }
      return {};
    },
  };

  const localStorageMock = {
    getItem: (key: string) => mockStorage[key] ?? null,
    setItem: (key: string, val: string) => {
      mockStorage[key] = String(val);
    },
    removeItem: (key: string) => {
      delete mockStorage[key];
    },
    clear: () => {
      mockStorage = {};
    },
  };

  const windowMock: {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
  } = {
    dataLayer: mockDataLayer,
    gtag: (...args: unknown[]) => {
      mockGtagCalls.push(args);
      mockDataLayer.push(args);
    },
  };

  (globalThis as any).window = windowMock;
  (globalThis as any).document = documentMock;
  (globalThis as any).localStorage = localStorageMock;
}

function restoreOriginalEnv() {
  if (originalEnvId !== undefined) {
    process.env.VITE_GA4_MEASUREMENT_ID = originalEnvId;
  } else {
    delete process.env.VITE_GA4_MEASUREMENT_ID;
  }
}

// Reset module & mock state before each test
beforeEach(() => {
  setupMockBrowserEnvironment();
  // Clear env measurement ID and reset analytics helper state
  delete process.env.VITE_GA4_MEASUREMENT_ID;
  initAnalytics();
});

afterEach(() => {
  restoreOriginalEnv();
});

// ---------------------------------------------------------------------------
// 1. initAnalytics Tests
// ---------------------------------------------------------------------------

test('initAnalytics() returns false and remains uninitialized when VITE_GA4_MEASUREMENT_ID is missing', () => {
  delete process.env.VITE_GA4_MEASUREMENT_ID;
  const result = initAnalytics();
  assert.equal(result, false);
  assert.equal(isAnalyticsEnabled(), false);
  assert.equal(mockScripts.length, 0);
});

test('initAnalytics() returns false when VITE_GA4_MEASUREMENT_ID is empty or whitespace-only', () => {
  process.env.VITE_GA4_MEASUREMENT_ID = '   ';
  const result = initAnalytics();
  assert.equal(result, false);
  assert.equal(isAnalyticsEnabled(), false);
  assert.equal(mockScripts.length, 0);
});

test('initAnalytics() bootstraps GA4 successfully with valid measurement ID', () => {
  const testId = 'G-TEST12345';
  process.env.VITE_GA4_MEASUREMENT_ID = testId;

  const result = initAnalytics();
  assert.equal(result, true);

  // Script tag injected into head
  assert.equal(mockScripts.length, 1);
  assert.equal(mockScripts[0].dataset.ga4, testId);
  assert.equal(
    mockScripts[0].src,
    `https://www.googletagmanager.com/gtag/js?id=${testId}`
  );
  assert.equal(mockScripts[0].async, true);

  // Default consent call emitted
  assert.ok(
    mockGtagCalls.some(
      (call) =>
        call[0] === 'consent' &&
        call[1] === 'default' &&
        typeof call[2] === 'object' &&
        (call[2] as any).analytics_storage === 'denied' &&
        (call[2] as any).ad_storage === 'denied'
    ),
    'must emit default denied consent on bootstrap'
  );

  // Default config call emitted
  assert.ok(
    mockGtagCalls.some(
      (call) =>
        call[0] === 'config' &&
        call[1] === testId &&
        typeof call[2] === 'object' &&
        (call[2] as any).allow_google_signals === false
    ),
    'must emit config with disabled google signals'
  );
});

test('initAnalytics() deduplicates script tag injection on repeated calls', () => {
  const testId = 'G-TEST12345';
  process.env.VITE_GA4_MEASUREMENT_ID = testId;

  initAnalytics();
  assert.equal(mockScripts.length, 1);

  // Second call with same ID
  initAnalytics();
  assert.equal(mockScripts.length, 1, 'must not inject duplicate script tag');
});

test('initAnalytics() restores prior granted consent from localStorage', () => {
  const testId = 'G-TEST12345';
  process.env.VITE_GA4_MEASUREMENT_ID = testId;
  mockStorage[ANALYTICS_CONSENT_CACHE_KEY] = 'granted';

  const result = initAnalytics();
  assert.equal(result, true);
  assert.equal(getAnalyticsConsent(), 'granted');
  assert.equal(isAnalyticsEnabled(), true);

  // Consent update call emitted
  assert.ok(
    mockGtagCalls.some(
      (call) =>
        call[0] === 'consent' &&
        call[1] === 'update' &&
        typeof call[2] === 'object' &&
        (call[2] as any).analytics_storage === 'granted'
    ),
    'must emit consent update granted when prior grant exists in storage'
  );
});

test('initAnalytics() restores prior denied consent from localStorage', () => {
  const testId = 'G-TEST12345';
  process.env.VITE_GA4_MEASUREMENT_ID = testId;
  mockStorage[ANALYTICS_CONSENT_CACHE_KEY] = 'denied';

  const result = initAnalytics();
  assert.equal(result, true);
  assert.equal(getAnalyticsConsent(), 'denied');
  assert.equal(isAnalyticsEnabled(), false);

  // Consent update call NOT emitted for denied
  assert.ok(
    !mockGtagCalls.some((call) => call[0] === 'consent' && call[1] === 'update'),
    'must not emit consent update when restored consent is denied'
  );
});

// ---------------------------------------------------------------------------
// 2. setAnalyticsConsent() & getAnalyticsConsent() Tests
// ---------------------------------------------------------------------------

test('setAnalyticsConsent(true) enables analytics and updates gtag immediately', () => {
  const testId = 'G-TEST12345';
  process.env.VITE_GA4_MEASUREMENT_ID = testId;
  initAnalytics();

  assert.equal(isAnalyticsEnabled(), false);

  setAnalyticsConsent(true);

  assert.equal(getAnalyticsConsent(), 'granted');
  assert.equal(mockStorage[ANALYTICS_CONSENT_CACHE_KEY], 'granted');
  assert.equal(isAnalyticsEnabled(), true);

  assert.ok(
    mockGtagCalls.some(
      (call) =>
        call[0] === 'consent' &&
        call[1] === 'update' &&
        (call[2] as any)?.analytics_storage === 'granted'
    )
  );
});

test('setAnalyticsConsent(false) disables analytics and updates gtag immediately', () => {
  const testId = 'G-TEST12345';
  process.env.VITE_GA4_MEASUREMENT_ID = testId;
  mockStorage[ANALYTICS_CONSENT_CACHE_KEY] = 'granted';
  initAnalytics();

  assert.equal(isAnalyticsEnabled(), true);

  setAnalyticsConsent(false);

  assert.equal(getAnalyticsConsent(), 'denied');
  assert.equal(mockStorage[ANALYTICS_CONSENT_CACHE_KEY], 'denied');
  assert.equal(isAnalyticsEnabled(), false);

  assert.ok(
    mockGtagCalls.some(
      (call) =>
        call[0] === 'consent' &&
        call[1] === 'update' &&
        (call[2] as any)?.analytics_storage === 'denied'
    )
  );
});

test('setAnalyticsConsent() handles localStorage exception gracefully', () => {
  (globalThis as any).localStorage = {
    getItem: () => null,
    setItem: () => {
      throw new Error('QuotaExceededError');
    },
  };

  assert.doesNotThrow(() => {
    setAnalyticsConsent(true);
  });
  assert.equal(getAnalyticsConsent(), 'granted');
});

// ---------------------------------------------------------------------------
// 3. isAnalyticsEnabled() Tests
// ---------------------------------------------------------------------------

test('isAnalyticsEnabled() returns false if window.gtag is missing', () => {
  const testId = 'G-TEST12345';
  process.env.VITE_GA4_MEASUREMENT_ID = testId;
  mockStorage[ANALYTICS_CONSENT_CACHE_KEY] = 'granted';
  initAnalytics();

  // Remove window.gtag
  delete (globalThis as any).window.gtag;

  assert.equal(isAnalyticsEnabled(), false);
});

// ---------------------------------------------------------------------------
// 4. emit() Tests
// ---------------------------------------------------------------------------

test('emit() returns false when analytics is disabled', () => {
  const emitted = emit('app_open', { entry_point: 'direct' });
  assert.equal(emitted, false);
});

test('emit() emits valid registered event when analytics is enabled and consented', () => {
  const testId = 'G-TEST12345';
  process.env.VITE_GA4_MEASUREMENT_ID = testId;
  mockStorage[ANALYTICS_CONSENT_CACHE_KEY] = 'granted';
  initAnalytics();

  const emitted = emit('app_open', { entry_point: 'direct' });
  assert.equal(emitted, true);

  assert.ok(
    mockGtagCalls.some(
      (call) =>
        call[0] === 'event' &&
        call[1] === 'app_open' &&
        (call[2] as any)?.entry_point === 'direct'
    )
  );
});

test('emit() rejects unregistered events or off-catalog parameters', () => {
  const testId = 'G-TEST12345';
  process.env.VITE_GA4_MEASUREMENT_ID = testId;
  mockStorage[ANALYTICS_CONSENT_CACHE_KEY] = 'granted';
  initAnalytics();

  // Unregistered event
  assert.equal(emit('unregistered_custom_event' as any), false);

  // Off-catalog parameter
  assert.equal(
    emit('app_open', { entry_point: 'direct', unexpected_param: 'foo' }),
    false
  );
});

test('emit() rejects payloads containing PII parameters', () => {
  const testId = 'G-TEST12345';
  process.env.VITE_GA4_MEASUREMENT_ID = testId;
  mockStorage[ANALYTICS_CONSENT_CACHE_KEY] = 'granted';
  initAnalytics();

  assert.equal(emit('app_open', { email: 'user@example.com' } as any), false);
});

// ---------------------------------------------------------------------------
// 5. emitParcelEvent() Tests
// ---------------------------------------------------------------------------

test('emitParcelEvent() emits parcel_linked: false on salt outage fallback', async () => {
  const testId = 'G-TEST12345';
  process.env.VITE_GA4_MEASUREMENT_ID = testId;
  mockStorage[ANALYTICS_CONSENT_CACHE_KEY] = 'granted';
  initAnalytics();

  // No salt in cache and fetch fails (returns null)
  const sent = await emitParcelEvent('parcel_inspect', 'cct-1029');
  assert.equal(sent, true);

  assert.ok(
    mockGtagCalls.some(
      (call) =>
        call[0] === 'event' &&
        call[1] === 'parcel_inspect' &&
        (call[2] as any)?.parcel_linked === false
    ),
    'must emit with parcel_linked: false on salt outage'
  );
});

test('emitParcelEvent() emits parcel_hash and salt_quarter when cached salt is present', async () => {
  const testId = 'G-TEST12345';
  process.env.VITE_GA4_MEASUREMENT_ID = testId;
  mockStorage[ANALYTICS_CONSENT_CACHE_KEY] = 'granted';

  // Seed valid cached salt
  const currentYear = new Date().getFullYear();
  const currentQ = Math.floor(new Date().getMonth() / 3) + 1;
  const quarterStr = `${currentYear}-Q${currentQ}`;

  mockStorage[PARCEL_SALT_CACHE_KEY] = JSON.stringify({
    salt: 'test-quarterly-salt-secret',
    quarter: quarterStr,
    validFrom: '2020-01-01T00:00:00Z',
    validTo: '2099-12-31T23:59:59Z',
  });

  initAnalytics();

  const sent = await emitParcelEvent('parcel_inspect', 'cct-1029');
  assert.equal(sent, true);

  assert.ok(
    mockGtagCalls.some(
      (call) =>
        call[0] === 'event' &&
        call[1] === 'parcel_inspect' &&
        typeof (call[2] as any)?.parcel_hash === 'string' &&
        (call[2] as any)?.salt_quarter === quarterStr
    ),
    'must emit with computed parcel_hash and salt_quarter'
  );
});

// ---------------------------------------------------------------------------
// 6. setAnalyticsUser() Tests
// ---------------------------------------------------------------------------

test('setAnalyticsUser() binds user_id and user_properties when enabled', () => {
  const testId = 'G-TEST12345';
  process.env.VITE_GA4_MEASUREMENT_ID = testId;
  mockStorage[ANALYTICS_CONSENT_CACHE_KEY] = 'granted';
  initAnalytics();

  setAnalyticsUser('user-123', 'tenant_admin');

  assert.ok(
    mockGtagCalls.some(
      (call) =>
        call[0] === 'config' &&
        call[1] === testId &&
        (call[2] as any)?.user_id === 'user-123'
    )
  );

  assert.ok(
    mockGtagCalls.some(
      (call) =>
        call[0] === 'set' &&
        call[1] === 'user_properties' &&
        (call[2] as any)?.role === 'tenant_admin'
    )
  );
});

test('setAnalyticsUser() no-ops when analytics is disabled', () => {
  // Not initialized
  setAnalyticsUser('user-123', 'tenant_admin');
  assert.equal(mockGtagCalls.length, 0);
});

// ---------------------------------------------------------------------------
// 7. First-Party emitFunnelEvent() & Consent Subscription Tests
// ---------------------------------------------------------------------------

test('emitFunnelEvent() stays off by default when consent is unknown or denied', async () => {
  const prevFetch = globalThis.fetch;
  let fetchCount = 0;
  globalThis.fetch = (async () => {
    fetchCount += 1;
    return new Response(null, { status: 202 });
  }) as typeof fetch;

  try {
    const sent = await emitFunnelEvent('funnel_landing_entry', { entry_point: 'landing' });
    assert.equal(sent, false);
    assert.equal(isFirstPartyAnalyticsEnabled(), false);
    assert.equal(fetchCount, 0);
    assert.equal(mockGtagCalls.length, 0);
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test('emitFunnelEvent() posts to first-party endpoint when consented even without GA4 measurement ID', async () => {
  const prevFetch = globalThis.fetch;
  const requests: Array<{ url: string; body: string }> = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    requests.push({ url: String(input), body: String(init?.body ?? '') });
    return new Response(JSON.stringify({ accepted: true }), { status: 202 });
  }) as typeof fetch;

  try {
    delete process.env.VITE_GA4_MEASUREMENT_ID;
    initAnalytics();
    setAnalyticsConsent(true);

    const sent = await emitFunnelEvent('funnel_checkout_start', {
      dossier_tier: 'TIER_1_FACTUAL',
      surface: 'checkout_modal',
    });

    assert.equal(sent, true);
    assert.equal(requests.length, 1);
    assert.ok(requests[0].url.includes(FUNNEL_EVENT_ENDPOINT));
    assert.deepEqual(JSON.parse(requests[0].body), {
      event: 'funnel_checkout_start',
      params: {
        dossier_tier: 'TIER_1_FACTUAL',
        surface: 'checkout_modal',
      },
    });
    assert.equal(mockGtagCalls.length, 0);
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test('emitFunnelEvent() forwards to GA4 when configured and hashes parcelRef with quarterly salt', async () => {
  const prevFetch = globalThis.fetch;
  const requests: Array<{ url: string; body: string }> = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    requests.push({ url: String(input), body: String(init?.body ?? '') });
    return new Response(JSON.stringify({ accepted: true }), { status: 202 });
  }) as typeof fetch;

  try {
    process.env.VITE_GA4_MEASUREMENT_ID = 'G-FUNNEL99';
    const currentYear = new Date().getFullYear();
    const currentQ = Math.floor(new Date().getMonth() / 3) + 1;
    const quarterStr = `${currentYear}-Q${currentQ}`;

    mockStorage[ANALYTICS_CONSENT_CACHE_KEY] = 'granted';
    mockStorage[PARCEL_SALT_CACHE_KEY] = JSON.stringify({
      salt: 'test-quarterly-salt-secret',
      quarter: quarterStr,
      validFrom: '2020-01-01T00:00:00Z',
      validTo: '2099-12-31T23:59:59Z',
    });
    initAnalytics();

    const sent = await emitFunnelEvent(
      'funnel_parcel_lookup',
      { lookup_status: 'found', surface: 'checkout_modal' },
      { parcelRef: '1234:Sea Point' },
    );

    assert.equal(sent, true);
    assert.equal(requests.length, 1);
    const parsed = JSON.parse(requests[0].body) as {
      event: string;
      params: Record<string, unknown>;
    };
    assert.equal(parsed.event, 'funnel_parcel_lookup');
    assert.equal(typeof parsed.params.parcel_hash, 'string');
    assert.equal(parsed.params.salt_quarter, quarterStr);
    assert.ok(!requests[0].body.includes('Sea Point'));
    assert.ok(
      mockGtagCalls.some(
        (call) =>
          call[0] === 'event' &&
          call[1] === 'funnel_parcel_lookup' &&
          (call[2] as Record<string, unknown>)?.salt_quarter === quarterStr,
      ),
    );
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test('emitFunnelEvent() drops payloads containing PII keys before dispatching', async () => {
  const prevFetch = globalThis.fetch;
  let fetchCount = 0;
  globalThis.fetch = (async () => {
    fetchCount += 1;
    return new Response(null, { status: 202 });
  }) as typeof fetch;

  try {
    setAnalyticsConsent(true);
    const sent = await emitFunnelEvent('funnel_checkout_start', {
      dossier_tier: 'TIER_1_FACTUAL',
      buyerEmail: 'buyer@example.com',
    } as Record<string, string>);
    assert.equal(sent, false);
    assert.equal(fetchCount, 0);
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test('subscribeAnalyticsConsent() notifies subscribers on consent updates', () => {
  const seen: string[] = [];
  const unsubscribe = subscribeAnalyticsConsent((state) => {
    seen.push(state);
  });
  setAnalyticsConsent(true);
  setAnalyticsConsent(false);
  unsubscribe();
  setAnalyticsConsent(true);
  assert.deepEqual(seen, ['granted', 'denied']);
});
