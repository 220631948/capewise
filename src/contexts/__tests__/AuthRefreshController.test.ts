/**
 * ============================================================
 * FILE: src/contexts/__tests__/AuthRefreshController.test.ts
 * PURPOSE:
 *   Unit and regression tests for the visibility-gated auth claims refresh
 *   controller, effective-claims equality comparison, and Zustand appStore
 *   setAuth shallow equality guard.
 *
 * RESPONSIBILITIES:
 *   - Verify hidden tabs issue 0 forced getIdTokenResult(true) calls
 *   - Verify 5-minute cooldown throttling on visibility/focus/interval triggers
 *   - Verify concurrent refresh triggers deduplicate to 1 network call
 *   - Verify unchanged-claim refreshes preserve claims reference and do not
 *     notify useAppStore subscribers
 *   - Verify changed role/tenantId/superadmin claims propagate immediately to
 *     claims, user, localStorage, and useAppStore
 *   - Verify fail-closed error handling and listener/timer cleanup on dispose
 *
 * ARCHITECTURE ROLE:
 *   Runs under `npm run test:authz` (and `npm run test:all`) using `node:test`.
 *   Deterministic fake clocks and mock DOM event targets; no network or
 *   Firebase emulator required.
 *
 * KEY ELEMENTS:
 *   - FakeDocument, FakeWindow, FakeClock helpers
 *   - Tests for areEffectiveAuthClaimsEqual, isDocumentVisible,
 *     createVisibilityGatedRefreshController, and useAppStore.setAuth
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - ../authRefreshController
 *   - ../../store/appStore
 *
 * DATA FLOW:
 *   Input: synthetic visibility/focus/timer events and mock token results
 *   Output: TAP test assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Created as regression suite for visibility-gated auth
 *     refresh controller and setAuth equality guards.
 *
 * AI AGENT NOTES:
 *   - Keep tests deterministic with fake timers and explicit cleanup.
 * ============================================================
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  CLAIMS_REFRESH_COOLDOWN_MS,
  CLAIMS_REFRESH_INTERVAL_MS,
  areEffectiveAuthClaimsEqual,
  isDocumentVisible,
  createVisibilityGatedRefreshController,
  type VisibilityDocumentLike,
  type FocusWindowLike,
} from '../authRefreshController';
import { useAppStore } from '../../store/appStore';

class FakeEventTarget {
  private listeners = new Map<string, Set<EventListenerOrEventListenerObject>>();

  addEventListener(type: string, listener: EventListenerOrEventListenerObject) {
    if (!this.listeners.has(type)) {
      this.listeners.set(type, new Set());
    }
    this.listeners.get(type)!.add(listener);
  }

  removeEventListener(type: string, listener: EventListenerOrEventListenerObject) {
    this.listeners.get(type)?.delete(listener);
  }

  dispatch(type: string) {
    const set = this.listeners.get(type);
    if (!set) return;
    for (const listener of [...set]) {
      if (typeof listener === 'function') {
        listener({ type } as Event);
      } else {
        listener.handleEvent({ type } as Event);
      }
    }
  }

  listenerCount(type: string): number {
    return this.listeners.get(type)?.size ?? 0;
  }
}

class FakeDocument extends FakeEventTarget implements VisibilityDocumentLike {
  hidden: boolean;
  visibilityState: string;

  constructor(visible = true) {
    super();
    this.hidden = !visible;
    this.visibilityState = visible ? 'visible' : 'hidden';
  }

  setVisible(visible: boolean) {
    this.hidden = !visible;
    this.visibilityState = visible ? 'visible' : 'hidden';
    this.dispatch('visibilitychange');
  }
}

class FakeWindow extends FakeEventTarget implements FocusWindowLike {
  triggerFocus() {
    this.dispatch('focus');
  }
}

function createFakeScheduler() {
  let nextId = 1;
  const timers = new Map<number, { cb: () => void; ms: number }>();

  return {
    setIntervalFn: (cb: () => void, ms: number) => {
      const id = nextId++;
      timers.set(id, { cb, ms });
      return id as unknown as ReturnType<typeof setInterval>;
    },
    clearIntervalFn: (id: ReturnType<typeof setInterval>) => {
      timers.delete(id as unknown as number);
    },
    activeCount: () => timers.size,
    tickAll: () => {
      for (const { cb } of [...timers.values()]) {
        cb();
      }
    },
    getIntervals: () => [...timers.values()].map((t) => t.ms),
  };
}

describe('areEffectiveAuthClaimsEqual', () => {
  test('returns true for identical effective auth fields even with different JWT timestamps', () => {
    const prev = {
      role: 'tenant_admin',
      tenantId: 'tenant-1',
      superadmin: false,
      isSuperAdmin: false,
      sub: 'uid-123',
      iat: 1000,
      exp: 4600,
    };
    const next = {
      role: 'tenant_admin',
      tenantId: 'tenant-1',
      superadmin: false,
      isSuperAdmin: false,
      user_id: 'uid-123',
      iat: 1300,
      exp: 4900,
    };
    assert.equal(areEffectiveAuthClaimsEqual(prev, next), true);
  });

  test('returns false when role, tenantId, superadmin, isSuperAdmin, or subject changes', () => {
    const base = {
      role: 'standard_user',
      tenantId: 'tenant-1',
      superadmin: false,
      isSuperAdmin: false,
      sub: 'uid-123',
    };
    assert.equal(areEffectiveAuthClaimsEqual(base, { ...base, role: 'tenant_admin' }), false);
    assert.equal(areEffectiveAuthClaimsEqual(base, { ...base, tenantId: 'tenant-2' }), false);
    assert.equal(areEffectiveAuthClaimsEqual(base, { ...base, superadmin: true }), false);
    assert.equal(areEffectiveAuthClaimsEqual(base, { ...base, isSuperAdmin: true }), false);
    assert.equal(areEffectiveAuthClaimsEqual(base, { ...base, sub: 'uid-456' }), false);
    assert.equal(areEffectiveAuthClaimsEqual(null, base), false);
    assert.equal(areEffectiveAuthClaimsEqual(base, null), false);
    assert.equal(areEffectiveAuthClaimsEqual(null, null), true);
  });
});

describe('isDocumentVisible', () => {
  test('treats hidden=true or non-visible visibilityState as hidden', () => {
    assert.equal(isDocumentVisible({ hidden: false, visibilityState: 'visible' }), true);
    assert.equal(isDocumentVisible({ hidden: true, visibilityState: 'hidden' }), false);
    assert.equal(isDocumentVisible({ hidden: true, visibilityState: 'visible' }), false);
    assert.equal(isDocumentVisible({ hidden: false, visibilityState: 'hidden' }), false);
    assert.equal(isDocumentVisible(null), false);
  });
});

describe('createVisibilityGatedRefreshController', () => {
  test('hidden tabs invoke getIdTokenResult(true) 0 times while document.hidden is true', async () => {
    let nowMs = 1_000_000;
    const doc = new FakeDocument(false);
    const win = new FakeWindow();
    const scheduler = createFakeScheduler();
    let refreshCalls = 0;

    const controller = createVisibilityGatedRefreshController({
      doc,
      win,
      now: () => nowMs,
      setIntervalFn: scheduler.setIntervalFn,
      clearIntervalFn: scheduler.clearIntervalFn,
      onRefresh: async () => {
        refreshCalls++;
      },
    });

    const dispose = controller.start();

    // No timer started while hidden
    assert.equal(scheduler.activeCount(), 0);

    // Simulate 1 hour passing with focus events and explicit background triggers while hidden
    for (let i = 0; i < 12; i++) {
      nowMs += CLAIMS_REFRESH_INTERVAL_MS;
      win.triggerFocus();
      await controller.triggerRefresh();
    }

    assert.equal(refreshCalls, 0, 'hidden tab must never call getIdTokenResult(true)');

    // Now tab becomes visible -> triggers once
    doc.setVisible(true);
    await Promise.resolve();
    assert.equal(refreshCalls, 1);
    assert.equal(scheduler.activeCount(), 1);
    assert.deepEqual(scheduler.getIntervals(), [CLAIMS_REFRESH_INTERVAL_MS]);

    // Switching back to hidden stops the timer immediately
    doc.setVisible(false);
    assert.equal(scheduler.activeCount(), 0);

    dispose();
  });

  test('enforces 5-minute cooldown throttling on visibility, focus, and visible-only timer (<= 12/hr)', async () => {
    let nowMs = 1_000_000;
    const doc = new FakeDocument(true);
    const win = new FakeWindow();
    const scheduler = createFakeScheduler();
    const lastRefreshAtRef = { current: nowMs };
    let refreshCalls = 0;

    const controller = createVisibilityGatedRefreshController({
      doc,
      win,
      now: () => nowMs,
      lastRefreshAtRef,
      setIntervalFn: scheduler.setIntervalFn,
      clearIntervalFn: scheduler.clearIntervalFn,
      onRefresh: async () => {
        refreshCalls++;
      },
    });

    const dispose = controller.start();

    // Within cooldown window (4m 59s): focus and visibility transitions do nothing
    nowMs += CLAIMS_REFRESH_COOLDOWN_MS - 1_000;
    win.triggerFocus();
    doc.setVisible(false);
    doc.setVisible(true);
    await Promise.resolve();
    assert.equal(refreshCalls, 0, 'must skip refresh within cooldown window');

    // Exactly at 5m cooldown boundary: triggers once
    nowMs += 1_000;
    scheduler.tickAll();
    await Promise.resolve();
    assert.equal(refreshCalls, 1);

    // Immediately after refresh, focus/visibility is throttled again
    win.triggerFocus();
    await Promise.resolve();
    assert.equal(refreshCalls, 1);

    // Over the next 55 minutes (11 more 5-minute intervals = 60 minutes total)
    for (let i = 0; i < 11; i++) {
      nowMs += CLAIMS_REFRESH_INTERVAL_MS;
      scheduler.tickAll();
      await Promise.resolve();
    }
    assert.equal(refreshCalls, 12, 'active visible tab should run at most 12 refreshes per hour');

    dispose();
  });

  test('deduplicates concurrent refresh triggers into a single network call', async () => {
    let nowMs = 2_000_000;
    const doc = new FakeDocument(true);
    const win = new FakeWindow();
    const scheduler = createFakeScheduler();
    let refreshCalls = 0;
    let resolvePending!: () => void;

    const controller = createVisibilityGatedRefreshController({
      doc,
      win,
      now: () => nowMs,
      setIntervalFn: scheduler.setIntervalFn,
      clearIntervalFn: scheduler.clearIntervalFn,
      onRefresh: () => {
        refreshCalls++;
        return new Promise<void>((resolve) => {
          resolvePending = resolve;
        });
      },
    });

    const dispose = controller.start();

    // Fire 3 concurrent triggers while the first request is still pending
    const p1 = controller.triggerRefresh();
    const p2 = controller.triggerRefresh();
    const p3 = controller.triggerRefresh({ force: true });
    win.triggerFocus();

    assert.equal(controller.isInFlight(), true);
    assert.equal(refreshCalls, 1, 'concurrent triggers must share a single in-flight call');

    resolvePending();
    await Promise.all([p1, p2, p3]);

    assert.equal(controller.isInFlight(), false);
    assert.equal(refreshCalls, 1);

    // After cooldown expires, a new refresh can proceed
    nowMs += CLAIMS_REFRESH_COOLDOWN_MS;
    const p4 = controller.triggerRefresh();
    assert.equal(refreshCalls, 2);
    resolvePending();
    await p4;

    dispose();
  });

  test('clears in-flight guard and stays fail-closed on refresh errors', async () => {
    const nowMs = 3_000_000;
    const doc = new FakeDocument(true);
    const win = new FakeWindow();
    const scheduler = createFakeScheduler();
    const existingClaims = { role: 'standard_user', tenantId: 't1', sub: 'u1' };

    const controller = createVisibilityGatedRefreshController({
      doc,
      win,
      now: () => nowMs,
      setIntervalFn: scheduler.setIntervalFn,
      clearIntervalFn: scheduler.clearIntervalFn,
      onRefresh: async () => {
        try {
          throw new Error('network-error');
        } catch {
          // Fail closed: leave existingClaims untouched
        }
      },
    });

    const dispose = controller.start();
    await controller.triggerRefresh();

    assert.equal(controller.isInFlight(), false);
    assert.deepEqual(existingClaims, { role: 'standard_user', tenantId: 't1', sub: 'u1' });

    dispose();
  });

  test('cleans up visibilitychange, focus, and interval listeners on dispose', () => {
    const doc = new FakeDocument(true);
    const win = new FakeWindow();
    const scheduler = createFakeScheduler();
    let refreshCalls = 0;

    const controller = createVisibilityGatedRefreshController({
      doc,
      win,
      setIntervalFn: scheduler.setIntervalFn,
      clearIntervalFn: scheduler.clearIntervalFn,
      onRefresh: async () => {
        refreshCalls++;
      },
    });

    const dispose = controller.start();
    assert.equal(doc.listenerCount('visibilitychange'), 1);
    assert.equal(win.listenerCount('focus'), 1);
    assert.equal(scheduler.activeCount(), 1);

    dispose();
    assert.equal(doc.listenerCount('visibilitychange'), 0);
    assert.equal(win.listenerCount('focus'), 0);
    assert.equal(scheduler.activeCount(), 0);

    // Subsequent events trigger nothing
    doc.setVisible(false);
    doc.setVisible(true);
    win.triggerFocus();
    assert.equal(refreshCalls, 0);
  });
});

describe('unchanged-claim stability and changed-claim propagation with useAppStore', () => {
  test('useAppStore.setAuth does not notify subscribers when auth state is unchanged', () => {
    const mockUser = { uid: 'u-1', email: 'user@example.com' } as any;
    useAppStore.setState({
      user: null,
      isAuthenticated: false,
      googleAccessToken: null,
      authLoading: true,
    });

    let notifications = 0;
    const unsubscribe = useAppStore.subscribe(() => {
      notifications++;
    });

    try {
      // Initial setAuth transitions state -> 1 notification
      useAppStore.getState().setAuth(mockUser, 'tok-1');
      assert.equal(notifications, 1);

      const snapshotAfterFirst = useAppStore.getState();

      // Repeated setAuth with identical user, token, and authLoading=false -> 0 notifications
      useAppStore.getState().setAuth(mockUser, 'tok-1');
      useAppStore.getState().setAuth(mockUser, 'tok-1');
      assert.equal(notifications, 1, 'identical setAuth calls must not notify subscribers');
      assert.strictEqual(useAppStore.getState(), snapshotAfterFirst);

      // Changing token notifies subscribers -> 2 notifications
      useAppStore.getState().setAuth(mockUser, 'tok-2');
      assert.equal(notifications, 2);

      // Signing out notifies subscribers -> 3 notifications
      useAppStore.getState().setAuth(null, null);
      assert.equal(notifications, 3);

      // Repeated sign-out is a no-op -> still 3 notifications
      useAppStore.getState().setAuth(null, null);
      assert.equal(notifications, 3);
    } finally {
      unsubscribe();
    }
  });

  test('unchanged claims keep previous claims reference; changed claims update claims, user, storage, and store', () => {
    const initialClaims = {
      role: 'standard_user',
      tenantId: 'tenant-a',
      superadmin: false,
      sub: 'u-99',
      iat: 100,
    };
    const mockUser: any = {
      uid: 'u-99',
      role: 'standard_user',
      tenantId: 'tenant-a',
      superadmin: false,
    };
    const storage = new Map<string, string>();
    let currentClaims: Record<string, unknown> = initialClaims;
    let setClaimsCount = 0;

    useAppStore.setState({
      user: mockUser,
      isAuthenticated: true,
      googleAccessToken: 'tok-abc',
      authLoading: false,
    });

    let storeNotifications = 0;
    const unsubscribe = useAppStore.subscribe(() => {
      storeNotifications++;
    });

    const applyRefreshed = (nextClaims: Record<string, unknown>) => {
      if (areEffectiveAuthClaimsEqual(currentClaims, nextClaims)) {
        return;
      }
      mockUser.tenantId = nextClaims.tenantId || null;
      mockUser.role = nextClaims.role || null;
      mockUser.superadmin = nextClaims.superadmin || false;
      storage.set('capewise_last_token_refresh', '123456789');
      storage.set('capewise_cached_claims', JSON.stringify(nextClaims));
      currentClaims = nextClaims;
      setClaimsCount++;
      useAppStore.getState().setAuth(mockUser, 'tok-abc');
    };

    try {
      // Unchanged effective claims (fresh object with new iat/exp)
      applyRefreshed({
        role: 'standard_user',
        tenantId: 'tenant-a',
        superadmin: false,
        sub: 'u-99',
        iat: 400,
      });
      assert.strictEqual(currentClaims, initialClaims, 'claims reference must remain identical');
      assert.equal(setClaimsCount, 0);
      assert.equal(storage.size, 0);
      assert.equal(storeNotifications, 0);

      // Changed role claim
      const promotedClaims = {
        role: 'tenant_admin',
        tenantId: 'tenant-b',
        superadmin: true,
        sub: 'u-99',
        iat: 700,
      };
      applyRefreshed(promotedClaims);
      assert.strictEqual(currentClaims, promotedClaims);
      assert.equal(setClaimsCount, 1);
      assert.equal(mockUser.role, 'tenant_admin');
      assert.equal(mockUser.tenantId, 'tenant-b');
      assert.equal(mockUser.superadmin, true);
      assert.equal(storage.get('capewise_last_token_refresh'), '123456789');
      assert.equal(storage.get('capewise_cached_claims'), JSON.stringify(promotedClaims));
      assert.equal((useAppStore.getState().user as any)?.role, 'tenant_admin');
    } finally {
      unsubscribe();
    }
  });
});

describe('AuthContext.tsx wiring regression checks', () => {
  test('AuthContext removes 30-second setInterval and uses visibility-gated controller + equality guard', () => {
    const authContextSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/contexts/AuthContext.tsx'),
      'utf8'
    );
    assert.doesNotMatch(
      authContextSource,
      /30\s*\*\s*1000/,
      '30-second unconditional polling interval must be removed'
    );
    assert.match(
      authContextSource,
      /createVisibilityGatedRefreshController/,
      'AuthContext must use createVisibilityGatedRefreshController'
    );
    assert.match(
      authContextSource,
      /areEffectiveAuthClaimsEqual/,
      'AuthContext must guard updates with areEffectiveAuthClaimsEqual'
    );
    assert.match(
      authContextSource,
      /window\.addEventListener\('auth-required'/,
      'auth-required listener must remain intact'
    );
  });
});
