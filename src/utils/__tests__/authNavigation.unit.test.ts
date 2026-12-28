/**
 * ============================================================
 * FILE: src/utils/__tests__/authNavigation.unit.test.ts
 * PURPOSE:
 *   Unit tests for the shared auth-navigation helper
 *   (src/utils/authNavigation.ts), verifying buyer intent persistence
 *   before SPA navigation, Link clicks, and hard browser redirects.
 *
 * RESPONSIBILITIES:
 *   - Verify navigateToAuthWithIntent writes validated buyer intent and routes to clean auth URLs
 *   - Verify redirectToAuthWithIntent captures current parcel route and query params before reload
 *   - Verify auth routes (/sign-in, /sign-up, /signin, /login, /signup) are excluded from returnPath
 *   - Verify open-redirect paths are rejected
 *
 * ARCHITECTURE ROLE:
 *   Unit test run via tsx --test and test:discover.
 *
 * KEY ELEMENTS:
 *   - buildCurrentReturnPath
 *   - recordBuyerIntentForAuth
 *   - navigateToAuthWithIntent
 *   - redirectToAuthWithIntent
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @/utils/authNavigation, @/utils/buyerIntent
 *
 * DATA FLOW:
 *   Input: Mock NavigateFunction, LocationPartsLike, and Storage stubs
 *   Output: TAP assertions on persisted intent and navigation targets
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created unit tests for authNavigation helper.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { NavigateFunction } from 'react-router';
import {
  buildCurrentReturnPath,
  navigateToAuthWithIntent,
  recordBuyerIntentForAuth,
  redirectToAuthWithIntent,
} from '@/utils/authNavigation';
import {
  readBuyerIntent,
  type BuyerIntentStorageLike,
} from '@/utils/buyerIntent';

function createMemoryStorage(): BuyerIntentStorageLike {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
  };
}

describe('authNavigation helper', () => {
  it('buildCurrentReturnPath preserves pathname, search, and hash while excluding auth routes', () => {
    assert.equal(
      buildCurrentReturnPath({ pathname: '/app/map', search: '?erf=1029&tab=planning', hash: '#rights' }),
      '/app/map?erf=1029&tab=planning#rights',
    );
    assert.equal(buildCurrentReturnPath({ pathname: '/sign-in', search: '?tenantId=t1' }), null);
    assert.equal(buildCurrentReturnPath({ pathname: '/sign-up' }), null);
    assert.equal(buildCurrentReturnPath({ pathname: '/signin' }), null);
    assert.equal(buildCurrentReturnPath({ pathname: '/login' }), null);
    assert.equal(buildCurrentReturnPath({ pathname: '/signup' }), null);
    assert.equal(buildCurrentReturnPath({ pathname: '//evil.example/steal' }), null);
  });

  it('navigateToAuthWithIntent persists intent and navigates to clean /sign-in or /sign-up', () => {
    const storage = createMemoryStorage();
    const calls: Array<{ to: unknown; options: unknown }> = [];
    const mockNavigate = ((to: unknown, options?: unknown) => {
      calls.push({ to, options });
    }) as unknown as NavigateFunction;

    navigateToAuthWithIntent(
      mockNavigate,
      '/sign-in',
      {
        returnPath: '/app/map?erf=2048&tab=planning',
        erf: '2048',
        suburb: 'Claremont',
        source: 'permit_rights_matrix',
      },
      { storage, now: 1_700_000_000_000 },
    );

    assert.equal(calls.length, 1);
    assert.equal(calls[0].to, '/sign-in');

    const stored = readBuyerIntent({ storage, now: 1_700_000_001_000 });
    assert.deepEqual(stored, {
      returnPath: '/app/map?erf=2048&tab=planning',
      erf: '2048',
      suburb: 'Claremont',
      source: 'permit_rights_matrix',
      createdAt: 1_700_000_000_000,
    });
  });

  it('redirectToAuthWithIntent captures current parcel route and infers erf/suburb before redirecting', () => {
    const storage = createMemoryStorage();
    const redirected: string[] = [];

    redirectToAuthWithIntent(
      '/sign-in',
      { source: 'api_error_banner' },
      {
        storage,
        now: 1_700_000_000_000,
        locationLike: {
          pathname: '/app/map',
          search: '?erf=3099&suburb=Sea+Point',
          hash: '',
        },
        redirect: (url) => redirected.push(url),
      },
    );

    assert.deepEqual(redirected, ['/sign-in']);
    const stored = readBuyerIntent({ storage, now: 1_700_000_001_000 });
    assert.deepEqual(stored, {
      returnPath: '/app/map?erf=3099&suburb=Sea+Point',
      erf: '3099',
      suburb: 'Sea Point',
      source: 'api_error_banner',
      createdAt: 1_700_000_000_000,
    });
  });

  it('recordBuyerIntentForAuth drops unsafe returnPath values while keeping valid plan intent', () => {
    const storage = createMemoryStorage();
    recordBuyerIntentForAuth(
      {
        returnPath: '//evil.example/phish',
        plan: 'pro',
        source: 'landing_pricing',
      },
      { storage, now: 1_700_000_000_000 },
    );

    const stored = readBuyerIntent({ storage, now: 1_700_000_001_000 });
    assert.deepEqual(stored, {
      plan: 'pro',
      source: 'landing_pricing',
      createdAt: 1_700_000_000_000,
    });
  });
});
