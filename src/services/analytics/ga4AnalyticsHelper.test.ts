/**
 * ============================================================
 * FILE: src/services/analytics/ga4AnalyticsHelper.test.ts
 * PURPOSE:
 *   Unit test suite for ga4AnalyticsHelper.ts, specifically validating
 *   isAnalyticsEnabled() and associated GA4 analytics consent and emit logic.
 * ============================================================
 */

import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';

class LocalStorageMock {
  private store: Record<string, string> = {};

  getItem(key: string): string | null {
    return this.store[key] ?? null;
  }

  setItem(key: string, value: string): void {
    this.store[key] = String(value);
  }

  removeItem(key: string): void {
    delete this.store[key];
  }

  clear(): void {
    this.store = {};
  }
}

const localStorageMock = new LocalStorageMock();

const mockDocument = {
  querySelector: () => null,
  createElement: () => ({
    async: false,
    dataset: {},
    src: '',
  }),
  head: {
    appendChild: () => {},
  },
};

const mockWindow: Record<string, unknown> = {
  localStorage: localStorageMock,
  document: mockDocument,
  dataLayer: [],
};

Object.assign(globalThis, {
  window: mockWindow,
  document: mockDocument,
  localStorage: localStorageMock,
});

import {
  initAnalytics,
  setAnalyticsConsent,
  getAnalyticsConsent,
  isAnalyticsEnabled,
  emit,
  emitParcelEvent,
  setAnalyticsUser,
} from './ga4AnalyticsHelper';

beforeEach(() => {
  localStorageMock.clear();
  mockWindow.dataLayer = [];
  delete mockWindow.gtag;
  delete process.env.VITE_GA4_MEASUREMENT_ID;
});

test('isAnalyticsEnabled returns false when not initialized', () => {
  assert.equal(isAnalyticsEnabled(), false);
});

test('isAnalyticsEnabled returns false when measurement ID is missing', () => {
  process.env.VITE_GA4_MEASUREMENT_ID = '';
  initAnalytics();
  assert.equal(isAnalyticsEnabled(), false);
});

test('isAnalyticsEnabled returns false when consent is denied', () => {
  process.env.VITE_GA4_MEASUREMENT_ID = 'G-TEST12345';
  initAnalytics();
  setAnalyticsConsent(false);
  assert.equal(getAnalyticsConsent(), 'denied');
  assert.equal(isAnalyticsEnabled(), false);
});

test('isAnalyticsEnabled returns false when consent is granted but window.gtag is missing/invalid', () => {
  process.env.VITE_GA4_MEASUREMENT_ID = 'G-TEST12345';
  initAnalytics();
  setAnalyticsConsent(true);
  assert.equal(getAnalyticsConsent(), 'granted');

  delete (window as unknown as { gtag?: unknown }).gtag;
  assert.equal(isAnalyticsEnabled(), false);

  (window as unknown as { gtag: unknown }).gtag = 'not a function';
  assert.equal(isAnalyticsEnabled(), false);
});

test('isAnalyticsEnabled returns true only when initialized, measurementId set, consent granted, and window.gtag is a function', () => {
  process.env.VITE_GA4_MEASUREMENT_ID = 'G-TEST12345';
  initAnalytics();
  setAnalyticsConsent(true);

  assert.equal(typeof window.gtag, 'function');
  assert.equal(getAnalyticsConsent(), 'granted');
  assert.equal(isAnalyticsEnabled(), true);
});

test('getAnalyticsConsent restores persisted granted consent from localStorage', () => {
  localStorageMock.setItem('capewise_analytics_consent', 'granted');
  assert.equal(getAnalyticsConsent(), 'granted');
});

test('emit drops events when isAnalyticsEnabled is false', () => {
  process.env.VITE_GA4_MEASUREMENT_ID = 'G-TEST12345';
  initAnalytics();
  setAnalyticsConsent(false);

  const result = emit('app_open', { entry_point: 'direct' });
  assert.equal(result, false);
});

test('emit sends event when isAnalyticsEnabled is true and event is valid catalog event', () => {
  process.env.VITE_GA4_MEASUREMENT_ID = 'G-TEST12345';
  initAnalytics();
  setAnalyticsConsent(true);

  const calls: unknown[][] = [];
  window.gtag = (...args: unknown[]) => {
    calls.push(args);
  };

  const result = emit('app_open', { entry_point: 'direct' });
  assert.equal(result, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'event');
  assert.equal(calls[0][1], 'app_open');
});

test('emit drops off-catalog parameters or unregistered events', () => {
  process.env.VITE_GA4_MEASUREMENT_ID = 'G-TEST12345';
  initAnalytics();
  setAnalyticsConsent(true);

  // Off-catalog param
  const offCatalogResult = emit('app_open', { invalid_param: 'test' });
  assert.equal(offCatalogResult, false);

  // Unregistered event name
  const unregisteredResult = emit('invalid_event_name' as any, {});
  assert.equal(unregisteredResult, false);
});

test('emitParcelEvent executes without throwing', async () => {
  process.env.VITE_GA4_MEASUREMENT_ID = 'G-TEST12345';
  initAnalytics();
  setAnalyticsConsent(true);

  const result = await emitParcelEvent('parcel_inspect', 'CPT-12345678');
  assert.equal(typeof result, 'boolean');
});

test('setAnalyticsUser sets user_id and role when enabled', () => {
  process.env.VITE_GA4_MEASUREMENT_ID = 'G-TEST12345';
  initAnalytics();
  setAnalyticsConsent(true);

  const calls: unknown[][] = [];
  window.gtag = (...args: unknown[]) => {
    calls.push(args);
  };

  setAnalyticsUser('user_123', 'standard_user');
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0], ['config', 'G-TEST12345', { user_id: 'user_123' }]);
  assert.deepEqual(calls[1], ['set', 'user_properties', { role: 'standard_user' }]);
});
