/**
 * ============================================================
 * FILE: src/contexts/__tests__/authClaimSync.unit.test.ts
 * PURPOSE:
 *   Unit and static regression tests for Firestore profile-snapshot-driven
 *   custom claim synchronization, claim-field equality guards, bounded retry
 *   backoff, and Zustand useAppStore.setAuth shallow equality.
 *
 * RESPONSIBILITIES:
 *   - Verify no periodic setInterval claims polling remains in AuthContext.tsx
 *   - Verify ProfileProvider keeps a single onSnapshot listener in useProfile.ts
 *   - Verify zero idle token refreshes when profile and claims match
 *   - Verify single refreshCustomClaims call on profile role/tenantId change
 *   - Verify in-flight deduplication and bounded backoff retry cap on stale tokens
 *   - Verify claim-field equality (role, tenantId, superadmin, isSuperAdmin)
 *   - Verify useAppStore.setAuth emits 0 notifications on identical auth fields
 *
 * ARCHITECTURE ROLE:
 *   Runs under `npm run test:authz` (and `npm run test:all`) with `tsx --test`.
 *   Uses node:test and deterministic fake timers; requires no Firebase emulator.
 *
 * KEY ELEMENTS:
 *   - areAuthClaimsEqual tests
 *   - doesProfileDifferFromClaims tests
 *   - createProfileClaimSyncController tests
 *   - useAppStore.setAuth subscriber notification tests
 *   - Static source invariants on AuthContext.tsx and useProfile.ts
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - src/contexts/authClaimSync.ts
 *   - src/store/appStore.ts
 *
 * DATA FLOW:
 *   Input: Synthetic profile snapshots, mock claims, fake timers
 *   Output: TAP assertions verifying zero polling, bounded retries, and stability
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Initial regression suite for snapshot-driven claim refreshes.
 *
 * AI AGENT NOTES:
 *   - Keep fake timers deterministic (no real wall-clock sleeps).
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  areAuthClaimsEqual,
  doesProfileDifferFromClaims,
  createProfileClaimSyncController,
  type AuthClaimFields,
} from '../authClaimSync';
import { useAppStore } from '../../store/appStore';

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
}

interface ScheduledTimer {
  id: number;
  runAt: number;
  fn: () => void;
  cleared: boolean;
}

function createFakeClock() {
  let now = 0;
  let nextId = 1;
  const timers: ScheduledTimer[] = [];

  const setTimeoutFn = (fn: () => void, delayMs: number) => {
    const timer: ScheduledTimer = {
      id: nextId++,
      runAt: now + delayMs,
      fn,
      cleared: false,
    };
    timers.push(timer);
    return timer.id as unknown as ReturnType<typeof setTimeout>;
  };

  const clearTimeoutFn = (id: ReturnType<typeof setTimeout>) => {
    const numericId = id as unknown as number;
    const found = timers.find((t) => t.id === numericId);
    if (found) found.cleared = true;
  };

  const flushMicrotasks = async () => {
    for (let i = 0; i < 6; i += 1) {
      await Promise.resolve();
    }
  };

  const advanceBy = async (ms: number) => {
    const target = now + ms;
    while (true) {
      await flushMicrotasks();
      const pending = timers
        .filter((t) => !t.cleared && t.runAt <= target)
        .sort((a, b) => a.runAt - b.runAt);
      if (pending.length === 0) break;
      const next = pending[0];
      next.cleared = true;
      now = next.runAt;
      next.fn();
      await flushMicrotasks();
    }
    now = target;
  };

  return {
    setTimeoutFn,
    clearTimeoutFn,
    advanceBy,
    flushMicrotasks,
    pendingCount: () => timers.filter((t) => !t.cleared).length,
  };
}

test('AuthContext.tsx contains no periodic setInterval claims polling and keeps fallbacks', () => {
  const authPath = path.resolve(process.cwd(), 'src/contexts/AuthContext.tsx');
  const code = stripComments(fs.readFileSync(authPath, 'utf8'));

  assert.equal(
    /\bsetInterval\s*\(/.test(code),
    false,
    'AuthContext.tsx must not run setInterval polling'
  );
  assert.match(code, /onIdTokenChanged\(\s*auth\b/, 'onIdTokenChanged fallback must remain');
  assert.match(
    code,
    /addEventListener\(\s*['"]auth-required['"]/,
    'auth-required fallback must remain'
  );
  assert.match(
    code,
    /areAuthClaimsEqual\(/,
    'AuthContext.tsx must guard updates with areAuthClaimsEqual'
  );
});

test('useProfile.ts maintains a single onSnapshot listener on user_profiles', () => {
  const profilePath = path.resolve(process.cwd(), 'src/contexts/useProfile.ts');
  const code = stripComments(fs.readFileSync(profilePath, 'utf8'));

  const onSnapshotCalls = code.match(/\bonSnapshot\s*\(/g) ?? [];
  assert.equal(
    onSnapshotCalls.length,
    1,
    'ProfileProvider must maintain exactly one onSnapshot listener'
  );
  assert.match(
    code,
    /createProfileClaimSyncController\(/,
    'useProfile.ts must use profile claim sync controller'
  );
});

test('areAuthClaimsEqual compares role, tenantId, superadmin, and isSuperAdmin while ignoring volatile JWT fields', () => {
  assert.equal(areAuthClaimsEqual(null, null), true);
  assert.equal(areAuthClaimsEqual(null, { role: 'standard_user' }), false);
  assert.equal(areAuthClaimsEqual({ role: 'standard_user' }, null), false);

  const base = {
    role: 'standard_user',
    tenantId: 'tenant-a',
    superadmin: false,
    isSuperAdmin: false,
    iat: 1000,
    exp: 4600,
  };
  const renewed = {
    role: 'standard_user',
    tenantId: 'tenant-a',
    superadmin: false,
    iat: 2000,
    exp: 5600,
  };
  assert.equal(areAuthClaimsEqual(base, renewed), true);

  assert.equal(areAuthClaimsEqual(base, { ...base, role: 'tenant_admin' }), false);
  assert.equal(areAuthClaimsEqual(base, { ...base, tenantId: 'tenant-b' }), false);
  assert.equal(areAuthClaimsEqual(base, { ...base, superadmin: true }), false);
  assert.equal(areAuthClaimsEqual(base, { ...base, isSuperAdmin: true }), false);
});

test('doesProfileDifferFromClaims detects role/tenant changes and ignores omitted profile fields', () => {
  const claims = { role: 'standard_user', tenantId: 'tenant-a' };

  assert.equal(doesProfileDifferFromClaims(null, claims), false);
  assert.equal(doesProfileDifferFromClaims({}, claims), false);
  assert.equal(
    doesProfileDifferFromClaims({ role: 'standard_user', tenantId: 'tenant-a' }, claims),
    false
  );
  assert.equal(
    doesProfileDifferFromClaims({ role: 'tenant_admin', tenantId: 'tenant-a' }, claims),
    true
  );
  assert.equal(
    doesProfileDifferFromClaims({ role: 'standard_user', tenantId: 'tenant-b' }, claims),
    true
  );
  assert.equal(doesProfileDifferFromClaims({ tenantId: null }, claims), true);
  assert.equal(doesProfileDifferFromClaims({ role: null, tenantId: null }, {}), false);
});

test('idle matching snapshots trigger 0 refreshes over an entire hour', async () => {
  const clock = createFakeClock();
  let refreshCalls = 0;
  const activeClaims: AuthClaimFields = { role: 'standard_user', tenantId: 'tenant-a' };

  const controller = createProfileClaimSyncController({
    refreshCustomClaims: async () => {
      refreshCalls += 1;
    },
    getClaims: () => activeClaims,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
  });

  controller.sync('uid-1', { role: 'standard_user', tenantId: 'tenant-a' });
  await clock.advanceBy(60 * 60 * 1000); // 1 hour

  assert.equal(refreshCalls, 0);
  assert.equal(clock.pendingCount(), 0);
  controller.dispose();
});

test('snapshot role or tenantId change triggers refreshCustomClaims once and stops after convergence', async () => {
  const clock = createFakeClock();
  let refreshCalls = 0;
  let activeClaims: AuthClaimFields = { role: 'standard_user', tenantId: 'tenant-a' };

  const controller = createProfileClaimSyncController({
    refreshCustomClaims: async () => {
      refreshCalls += 1;
      activeClaims = { role: 'tenant_admin', tenantId: 'tenant-a' };
    },
    getClaims: () => activeClaims,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
  });

  controller.sync('uid-1', { role: 'tenant_admin', tenantId: 'tenant-a' });
  await clock.flushMicrotasks();

  assert.equal(refreshCalls, 1);
  assert.equal(clock.pendingCount(), 0);

  // Subsequent identical snapshots and elapsed time do not trigger further refreshes
  controller.sync('uid-1', { role: 'tenant_admin', tenantId: 'tenant-a' });
  await clock.advanceBy(60 * 60 * 1000);
  assert.equal(refreshCalls, 1);

  controller.dispose();
});

test('stale token responses use bounded backoff retries and never enter an infinite refresh loop', async () => {
  const clock = createFakeClock();
  let refreshCalls = 0;
  const staleClaims: AuthClaimFields = { role: 'standard_user', tenantId: 'tenant-a' };

  const controller = createProfileClaimSyncController({
    refreshCustomClaims: async () => {
      refreshCalls += 1;
      // Intentionally leave staleClaims unchanged to simulate propagation lag / disagreement
    },
    getClaims: () => staleClaims,
    retryDelaysMs: [500, 1000, 2000],
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
  });

  controller.sync('uid-1', { role: 'tenant_admin', tenantId: 'tenant-a' });
  await clock.flushMicrotasks();
  assert.equal(refreshCalls, 1, 'initial mismatch attempt runs immediately');

  await clock.advanceBy(499);
  assert.equal(refreshCalls, 1, 'retry 1 waits full 500ms backoff');
  await clock.advanceBy(1);
  assert.equal(refreshCalls, 2, 'retry 1 fires at 500ms');

  await clock.advanceBy(1000);
  assert.equal(refreshCalls, 3, 'retry 2 fires at +1000ms');

  await clock.advanceBy(2000);
  assert.equal(refreshCalls, 4, 'retry 3 fires at +2000ms');

  // Exhausted for this snapshot signature: even hours later or repeated same snapshots must not loop
  controller.sync('uid-1', { role: 'tenant_admin', tenantId: 'tenant-a' });
  await clock.advanceBy(60 * 60 * 1000);
  assert.equal(refreshCalls, 4, 'retries must cap at 1 initial + 3 retries');
  assert.equal(clock.pendingCount(), 0);

  // A genuinely new snapshot value resets the retry budget
  controller.sync('uid-1', { role: 'super_admin', tenantId: 'tenant-a' });
  await clock.flushMicrotasks();
  assert.equal(refreshCalls, 5, 'new snapshot signature triggers a fresh attempt');

  controller.dispose();
});

test('in-flight guard prevents overlapping refreshCustomClaims calls and handles newer snapshots cleanly', async () => {
  const clock = createFakeClock();
  let refreshCalls = 0;
  let resolveFirst!: () => void;
  let activeClaims: AuthClaimFields = { role: 'standard_user', tenantId: 'tenant-a' };

  const controller = createProfileClaimSyncController({
    refreshCustomClaims: () => {
      refreshCalls += 1;
      if (refreshCalls === 1) {
        return new Promise<void>((resolve) => {
          resolveFirst = () => {
            activeClaims = { role: 'tenant_admin', tenantId: 'tenant-a' };
            resolve();
          };
        });
      }
      activeClaims = { role: 'tenant_admin', tenantId: 'tenant-b' };
      return Promise.resolve();
    },
    getClaims: () => activeClaims,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
  });

  // Trigger two concurrent syncs for the same mismatch
  controller.sync('uid-1', { role: 'tenant_admin', tenantId: 'tenant-a' });
  controller.sync('uid-1', { role: 'tenant_admin', tenantId: 'tenant-a' });
  assert.equal(refreshCalls, 1, 'concurrent syncs must coalesce while in flight');

  // A newer tenantId snapshot arrives while first refresh is still in flight
  controller.sync('uid-1', { role: 'tenant_admin', tenantId: 'tenant-b' });
  assert.equal(refreshCalls, 1, 'must not overlap with in-flight refresh');

  resolveFirst();
  await clock.flushMicrotasks();
  assert.equal(refreshCalls, 2, 'newer snapshot triggers follow-up refresh after first settles');
  assert.equal(clock.pendingCount(), 0);

  controller.dispose();
});

test('useAppStore.setAuth shallow equality guard skips subscriber notifications on identical auth fields', () => {
  // Reset store state first
  useAppStore.setState({
    user: null,
    isAuthenticated: false,
    googleAccessToken: null,
    authLoading: true,
  });

  let notifications = 0;
  const unsubscribe = useAppStore.subscribe(() => {
    notifications += 1;
  });

  const mockUser = { uid: 'u-123', email: 'analyst@capewise.test' } as any;

  // Initial auth commit transitions authLoading true -> false and sets user
  useAppStore.getState().setAuth(mockUser, 'tok-1');
  assert.equal(notifications, 1);

  // Repeated setAuth with identical fields must emit 0 notifications
  useAppStore.getState().setAuth(mockUser, 'tok-1');
  useAppStore.getState().setAuth(mockUser, 'tok-1');
  assert.equal(notifications, 1);

  // Changing token emits 1 notification
  useAppStore.getState().setAuth(mockUser, 'tok-2');
  assert.equal(notifications, 2);

  // Repeated call with new token emits 0 notifications
  useAppStore.getState().setAuth(mockUser, 'tok-2');
  assert.equal(notifications, 2);

  // Sign-out emits 1 notification; repeated sign-out emits 0
  useAppStore.getState().setAuth(null, null);
  assert.equal(notifications, 3);
  useAppStore.getState().setAuth(null, null);
  assert.equal(notifications, 3);

  unsubscribe();
});

test('unchanged claims refresh preserves referential identity of memoized claim state', () => {
  let currentClaims: AuthClaimFields | null = {
    role: 'tenant_admin',
    tenantId: 'tenant-a',
    superadmin: false,
    iat: 100,
  };
  let storageWrites = 0;
  let storeUpdates = 0;

  const applyRefreshedClaims = (nextClaims: AuthClaimFields) => {
    if (areAuthClaimsEqual(currentClaims, nextClaims)) {
      return currentClaims;
    }
    currentClaims = nextClaims;
    storageWrites += 1;
    storeUpdates += 1;
    return currentClaims;
  };

  const initialRef = currentClaims;
  const afterUnchanged = applyRefreshedClaims({
    role: 'tenant_admin',
    tenantId: 'tenant-a',
    superadmin: false,
    iat: 200,
  });

  assert.strictEqual(
    afterUnchanged,
    initialRef,
    'unchanged token refresh must preserve claims reference'
  );
  assert.equal(storageWrites, 0);
  assert.equal(storeUpdates, 0);

  const nextObj: AuthClaimFields = {
    role: 'super_admin',
    tenantId: 'tenant-a',
    superadmin: true,
    iat: 300,
  };
  const afterChanged = applyRefreshedClaims(nextObj);
  assert.strictEqual(afterChanged, nextObj, 'changed claims must update claims reference');
  assert.equal(storageWrites, 1);
  assert.equal(storeUpdates, 1);
});
