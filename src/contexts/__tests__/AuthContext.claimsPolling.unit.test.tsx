/**
 * ============================================================
 * FILE: src/contexts/__tests__/AuthContext.claimsPolling.unit.test.tsx
 * PURPOSE:
 *   Unit and regression tests for the QA-004 30-second claims polling guards
 *   in src/contexts/AuthContext.tsx and the shallow equality guard in
 *   src/store/appStore.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify hidden tabs send 0 forced getIdTokenResult(true) requests
 *   - Verify visibilitychange triggers 1 catch-up refresh only when >= 30s elapsed
 *   - Verify slow in-flight refreshes never overlap across ticks or visibility events
 *   - Verify unchanged claims leave provider value reference, localStorage, and
 *     useAppStore untouched (0 consumer re-renders, 0 writes, 0 notifications)
 *   - Verify changed claims (role, tenantId, superadmin, isSuperAdmin) update
 *     claims, user, localStorage, and useAppStore
 *   - Verify useAppStore.setAuth shallow equality prevents redundant notifications
 *   - Verify AuthContext.tsx retains visibility, concurrency, and equality guards
 *
 * ARCHITECTURE ROLE:
 *   Runs under `npm run test:unit` and `npm run test:authz` via `tsx --test`.
 *   Uses JSDOM + fake clock/interval harness with no live Firebase network calls.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React, { act, createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { JSDOM } from 'jsdom';
import type { User } from 'firebase/auth';
import {
  CLAIMS_POLL_INTERVAL_MS,
  haveAuthClaimsChanged,
  startClaimsPolling,
} from '@/contexts/AuthContext';
import { useAppStore } from '@/store/appStore';

interface FakeClock {
  now: number;
  advance: (ms: number) => Promise<void>;
  restore: () => void;
}

function installFakeClock(startMs = 1_700_000_000_000): FakeClock {
  let now = startMs;
  let nextId = 1;
  const intervals = new Map<number, { fn: () => void; intervalMs: number; nextRunAt: number }>();

  const origDateNow = Date.now;
  const origSetInterval = globalThis.setInterval;
  const origClearInterval = globalThis.clearInterval;

  Date.now = () => now;
  (globalThis as any).setInterval = (fn: () => void, ms: number) => {
    const id = nextId++;
    intervals.set(id, { fn, intervalMs: ms, nextRunAt: now + ms });
    return id;
  };
  (globalThis as any).clearInterval = (id: number) => {
    intervals.delete(id);
  };

  const flushMicrotasks = async () => {
    for (let i = 0; i < 6; i += 1) {
      await Promise.resolve();
    }
  };

  return {
    get now() {
      return now;
    },
    advance: async (ms: number) => {
      const target = now + ms;
      while (true) {
        let earliestId: number | null = null;
        let earliestTime = Infinity;
        for (const [id, entry] of intervals.entries()) {
          if (entry.nextRunAt <= target && entry.nextRunAt < earliestTime) {
            earliestTime = entry.nextRunAt;
            earliestId = id;
          }
        }
        if (earliestId === null) break;
        const entry = intervals.get(earliestId)!;
        now = entry.nextRunAt;
        entry.nextRunAt += entry.intervalMs;
        entry.fn();
        await flushMicrotasks();
      }
      now = target;
      await flushMicrotasks();
    },
    restore: () => {
      intervals.clear();
      Date.now = origDateNow;
      globalThis.setInterval = origSetInterval;
      globalThis.clearInterval = origClearInterval;
    },
  };
}

interface DomEnv {
  dom: JSDOM;
  setHidden: (hidden: boolean) => void;
  dispatchVisibilityChange: () => void;
  cleanup: () => void;
}

function installDomEnv(initialHidden = false): DomEnv {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/map',
  });
  let hidden = initialHidden;
  Object.defineProperty(dom.window.document, 'hidden', {
    configurable: true,
    get: () => hidden,
  });
  Object.defineProperty(dom.window.document, 'visibilityState', {
    configurable: true,
    get: () => (hidden ? 'hidden' : 'visible'),
  });

  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    localStorage: g.localStorage,
    actEnv: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    setHidden: (nextHidden: boolean) => {
      hidden = nextHidden;
    },
    dispatchVisibilityChange: () => {
      dom.window.document.dispatchEvent(new dom.window.Event('visibilitychange'));
    },
    cleanup: () => {
      g.window = prev.window;
      g.document = prev.document;
      g.localStorage = prev.localStorage;
      g.IS_REACT_ACT_ENVIRONMENT = prev.actEnv;
      dom.window.close();
    },
  };
}

describe('haveAuthClaimsChanged', () => {
  it('returns false when role, tenantId, superadmin, and isSuperAdmin are unchanged', () => {
    assert.equal(
      haveAuthClaimsChanged(
        { role: 'standard_user', tenantId: 'tenant-1', superadmin: false, iat: 100 },
        { role: 'standard_user', tenantId: 'tenant-1', superadmin: false, iat: 130, exp: 3730 }
      ),
      false
    );
    assert.equal(
      haveAuthClaimsChanged(
        { role: 'standard_user', tenantId: 'tenant-1' },
        { role: 'standard_user', tenantId: 'tenant-1', superadmin: false, isSuperAdmin: false }
      ),
      false
    );
  });

  it('returns true when any of role, tenantId, superadmin, or isSuperAdmin changes', () => {
    const base = { role: 'standard_user', tenantId: 'tenant-1', superadmin: false, isSuperAdmin: false };
    assert.equal(haveAuthClaimsChanged(base, { ...base, role: 'tenant_admin' }), true);
    assert.equal(haveAuthClaimsChanged(base, { ...base, tenantId: 'tenant-2' }), true);
    assert.equal(haveAuthClaimsChanged(base, { ...base, superadmin: true }), true);
    assert.equal(haveAuthClaimsChanged(base, { ...base, isSuperAdmin: true }), true);
    assert.equal(haveAuthClaimsChanged(null, base), true);
  });
});

describe('startClaimsPolling guards', () => {
  it('skips getIdTokenResult(true) while document.hidden is true and refreshes once on return after >= 30s', async () => {
    const domEnv = installDomEnv(true);
    const clock = installFakeClock();
    const isInFlightRef = { current: false };
    const lastCheckAtRef = { current: 0 };
    let fetchCount = 0;
    let changedCount = 0;

    try {
      const stop = startClaimsPolling({
        intervalMs: CLAIMS_POLL_INTERVAL_MS,
        isInFlightRef,
        lastCheckAtRef,
        getCurrentClaims: () => ({ role: 'standard_user', tenantId: 't1', superadmin: false }),
        fetchClaims: async () => {
          fetchCount += 1;
          return { role: 'standard_user', tenantId: 't1', superadmin: false };
        },
        onClaimsChanged: () => {
          changedCount += 1;
        },
      });

      // Hidden for 3 full intervals (90s): 0 network calls.
      await clock.advance(CLAIMS_POLL_INTERVAL_MS * 3);
      assert.equal(fetchCount, 0, 'hidden tab must send 0 forced token refreshes');

      // Tab returns to visible after >= 30s: 1 immediate refresh.
      domEnv.setHidden(false);
      domEnv.dispatchVisibilityChange();
      await clock.advance(0);
      assert.equal(fetchCount, 1, 'returning to visible after >= 30s must trigger 1 catch-up refresh');
      assert.equal(changedCount, 0, 'unchanged claims must not invoke onClaimsChanged');

      // Hide and return after only 10s (< 30s): no extra refresh.
      domEnv.setHidden(true);
      await clock.advance(10_000);
      domEnv.setHidden(false);
      domEnv.dispatchVisibilityChange();
      await clock.advance(0);
      assert.equal(fetchCount, 1, 'returning to visible before 30s must not trigger an extra refresh');

      stop();
    } finally {
      clock.restore();
      domEnv.cleanup();
    }
  });

  it('prevents overlapping refreshes when a slow getIdTokenResult(true) spans multiple ticks', async () => {
    const domEnv = installDomEnv(false);
    const clock = installFakeClock();
    const isInFlightRef = { current: false };
    const lastCheckAtRef = { current: 0 };
    let fetchCount = 0;
    let resolvePending: ((claims: Record<string, any>) => void) | null = null;

    try {
      const stop = startClaimsPolling({
        intervalMs: CLAIMS_POLL_INTERVAL_MS,
        isInFlightRef,
        lastCheckAtRef,
        getCurrentClaims: () => ({ role: 'standard_user', tenantId: 't1' }),
        fetchClaims: () => {
          fetchCount += 1;
          return new Promise((resolve) => {
            resolvePending = resolve;
          });
        },
        onClaimsChanged: () => {},
      });

      // First tick starts request #1 (remains pending).
      await clock.advance(CLAIMS_POLL_INTERVAL_MS);
      assert.equal(fetchCount, 1);
      assert.equal(isInFlightRef.current, true);

      // Two more 30s ticks + a visibilitychange event while request #1 is still pending.
      await clock.advance(CLAIMS_POLL_INTERVAL_MS * 2);
      domEnv.dispatchVisibilityChange();
      await clock.advance(0);
      assert.equal(fetchCount, 1, 'slow in-flight refresh must block overlapping ticks');

      // Resolve request #1; lock clears and next tick can proceed.
      resolvePending!({ role: 'standard_user', tenantId: 't1' });
      await clock.advance(0);
      assert.equal(isInFlightRef.current, false);

      await clock.advance(CLAIMS_POLL_INTERVAL_MS);
      assert.equal(fetchCount, 2, 'next tick after completion should run normally');

      resolvePending!({ role: 'standard_user', tenantId: 't1' });
      await clock.advance(0);
      stop();
    } finally {
      clock.restore();
      domEnv.cleanup();
    }
  });

  it('releases the in-flight guard when getIdTokenResult(true) rejects', async () => {
    const domEnv = installDomEnv(false);
    const clock = installFakeClock();
    const isInFlightRef = { current: false };
    const lastCheckAtRef = { current: 0 };
    let fetchCount = 0;
    let errorCount = 0;

    try {
      const stop = startClaimsPolling({
        intervalMs: CLAIMS_POLL_INTERVAL_MS,
        isInFlightRef,
        lastCheckAtRef,
        getCurrentClaims: () => ({ role: 'standard_user', tenantId: 't1' }),
        fetchClaims: async () => {
          fetchCount += 1;
          if (fetchCount === 1) throw new Error('network-error');
          return { role: 'standard_user', tenantId: 't1' };
        },
        onClaimsChanged: () => {},
        onError: () => {
          errorCount += 1;
        },
      });

      await clock.advance(CLAIMS_POLL_INTERVAL_MS);
      assert.equal(fetchCount, 1);
      assert.equal(errorCount, 1);
      assert.equal(isInFlightRef.current, false);

      await clock.advance(CLAIMS_POLL_INTERVAL_MS);
      assert.equal(fetchCount, 2, 'polling must recover after a rejected refresh');
      stop();
    } finally {
      clock.restore();
      domEnv.cleanup();
    }
  });

  it('keeps provider value stable on unchanged claims and updates claims, user, localStorage, and appStore on change', async () => {
    const domEnv = installDomEnv(false);
    const clock = installFakeClock();
    const { createRoot } = await import('react-dom/client');
    const container = domEnv.dom.window.document.getElementById('root')!;
    const root = createRoot(container);

    const fakeUser = {
      uid: 'u-1',
      email: 'user@capewise.test',
      tenantId: 'tenant-1',
      role: 'standard_user',
      superadmin: false,
      getIdTokenResult: async () => ({ claims: nextClaims }),
    } as unknown as User & { tenantId: string | null; role: string | null; superadmin: boolean };

    let nextClaims: Record<string, any> = {
      role: 'standard_user',
      tenantId: 'tenant-1',
      superadmin: false,
      iat: 100,
    };

    // Seed initial Zustand auth state and spy on localStorage.setItem & useAppStore.setAuth
    useAppStore.setState({
      user: fakeUser,
      isAuthenticated: true,
      googleAccessToken: 'tok-1',
      authLoading: false,
    });

    const storageMap = new Map<string, string>();
    const localStorageWrites: Array<[string, string]> = [];
    const prevLocalStorage = globalThis.localStorage;
    (globalThis as Record<string, unknown>).localStorage = {
      getItem: (k: string) => storageMap.get(k) ?? null,
      setItem: (k: string, v: string) => {
        localStorageWrites.push([k, v]);
        storageMap.set(k, v);
      },
      removeItem: (k: string) => {
        storageMap.delete(k);
      },
      clear: () => {
        storageMap.clear();
      },
      key: (i: number) => Array.from(storageMap.keys())[i] ?? null,
      get length() {
        return storageMap.size;
      },
    } as Storage;

    const origSetAuth = useAppStore.getState().setAuth;
    let setAuthCalls = 0;
    useAppStore.setState({
      setAuth: (u, tok) => {
        setAuthCalls += 1;
        origSetAuth(u, tok);
      },
    });

    const storeNotifications: number[] = [];
    const unsubStore = useAppStore.subscribe(() => {
      storeNotifications.push(Date.now());
    });

    const TestCtx = createContext<{ user: User; claims: Record<string, any> | null } | undefined>(undefined);
    const seenValues: Array<{ user: User; claims: Record<string, any> | null }> = [];
    let consumerRenders = 0;

    function HarnessProvider({ children }: { children: React.ReactNode }) {
      const [claims, setClaims] = useState<Record<string, any> | null>({
        role: 'standard_user',
        tenantId: 'tenant-1',
        superadmin: false,
      });
      const claimsRef = useRef<Record<string, any> | null>(claims);
      claimsRef.current = claims;
      const isPollingRef = useRef(false);
      const lastCheckRef = useRef(0);

      useEffect(() => {
        return startClaimsPolling({
          intervalMs: CLAIMS_POLL_INTERVAL_MS,
          isInFlightRef: isPollingRef,
          lastCheckAtRef: lastCheckRef,
          getCurrentClaims: () => claimsRef.current,
          fetchClaims: async () => {
            const res = await fakeUser.getIdTokenResult(true);
            return res.claims;
          },
          onClaimsChanged: (customClaims) => {
            claimsRef.current = customClaims;
            setClaims(customClaims);
            (fakeUser as any).tenantId = customClaims.tenantId || null;
            (fakeUser as any).role = customClaims.role || null;
            (fakeUser as any).superadmin = customClaims.superadmin || false;
            localStorage.setItem('capewise_last_token_refresh', Date.now().toString());
            localStorage.setItem('capewise_cached_claims', JSON.stringify(customClaims));
            useAppStore.getState().setAuth(fakeUser, 'tok-1');
          },
        });
      }, []);

      const value = useMemo(() => ({ user: fakeUser, claims }), [claims]);
      return React.createElement(TestCtx.Provider, { value }, children);
    }

    function Consumer() {
      const ctx = useContext(TestCtx)!;
      consumerRenders += 1;
      seenValues.push(ctx);
      return null;
    }

    try {
      await act(async () => {
        root.render(React.createElement(HarnessProvider, null, React.createElement(Consumer)));
      });
      assert.equal(consumerRenders, 1);
      const initialValueRef = seenValues[0];

      // 3 visible ticks with fresh objects containing identical role/tenantId/superadmin
      for (let i = 1; i <= 3; i += 1) {
        nextClaims = { role: 'standard_user', tenantId: 'tenant-1', superadmin: false, iat: 100 + i * 30 };
        await act(async () => {
          await clock.advance(CLAIMS_POLL_INTERVAL_MS);
        });
      }

      assert.equal(consumerRenders, 1, 'unchanged claims must trigger 0 consumer re-renders');
      assert.equal(Object.is(seenValues[seenValues.length - 1], initialValueRef), true);
      assert.equal(localStorageWrites.length, 0, 'unchanged claims must trigger 0 localStorage writes');
      assert.equal(setAuthCalls, 0, 'unchanged claims must not call useAppStore.setAuth');
      assert.equal(storeNotifications.length, 0, 'unchanged claims must trigger 0 store notifications');

      // Now simulate a role + tenantId promotion on the next 30-second visible tick
      nextClaims = { role: 'tenant_admin', tenantId: 'tenant-2', superadmin: true, iat: 500 };
      await act(async () => {
        await clock.advance(CLAIMS_POLL_INTERVAL_MS);
      });

      assert.equal(consumerRenders, 2, 'changed claims must update consumers on the next visible tick');
      assert.equal(Object.is(seenValues[seenValues.length - 1], initialValueRef), false);
      assert.equal(seenValues[seenValues.length - 1].claims?.role, 'tenant_admin');
      assert.equal(fakeUser.role, 'tenant_admin');
      assert.equal(fakeUser.tenantId, 'tenant-2');
      assert.equal(fakeUser.superadmin, true);
      assert.equal(setAuthCalls, 1, 'changed claims must invoke useAppStore.setAuth');
      assert.equal(localStorageWrites.length, 2, 'changed claims must update both localStorage cache keys');
      assert.equal(localStorageWrites[0][0], 'capewise_last_token_refresh');
      assert.equal(localStorageWrites[1][0], 'capewise_cached_claims');
      assert.deepEqual(JSON.parse(localStorageWrites[1][1]), nextClaims);

      // Next tick with the same updated claims must again be a no-op
      nextClaims = { role: 'tenant_admin', tenantId: 'tenant-2', superadmin: true, iat: 530 };
      await act(async () => {
        await clock.advance(CLAIMS_POLL_INTERVAL_MS);
      });
      assert.equal(consumerRenders, 2, 'repeated identical updated claims must not re-render again');
      assert.equal(localStorageWrites.length, 2);
      assert.equal(setAuthCalls, 1);
    } finally {
      unsubStore();
      useAppStore.setState({ setAuth: origSetAuth });
      (globalThis as Record<string, unknown>).localStorage = prevLocalStorage;
      await act(async () => {
        root.unmount();
      });
      clock.restore();
      domEnv.cleanup();
    }
  });
});

describe('useAppStore.setAuth shallow equality guard', () => {
  it('returns existing state without notifying subscribers when auth fields are identical', () => {
    const userA = { uid: 'u-a' } as User;
    const userB = { uid: 'u-b' } as User;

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

    try {
      // Initial auth hydration: authLoading true -> false, user null -> userA
      useAppStore.getState().setAuth(userA, 'token-1');
      assert.equal(notifications, 1);
      const stateAfterFirst = useAppStore.getState();

      // Identical call: 0 notifications, exact same state object reference
      useAppStore.getState().setAuth(userA, 'token-1');
      assert.equal(notifications, 1, 'identical setAuth call must not notify subscribers');
      assert.equal(Object.is(useAppStore.getState(), stateAfterFirst), true);

      // Token change: notifies once
      useAppStore.getState().setAuth(userA, 'token-2');
      assert.equal(notifications, 2);

      // User change: notifies once
      useAppStore.getState().setAuth(userB, 'token-2');
      assert.equal(notifications, 3);

      // Reset authLoading to true, then setAuth with same user/token: notifies once because authLoading flips to false
      useAppStore.getState().setAuthLoading(true);
      assert.equal(notifications, 4);
      useAppStore.getState().setAuth(userB, 'token-2');
      assert.equal(notifications, 5);
      assert.equal(useAppStore.getState().authLoading, false);
    } finally {
      unsubscribe();
    }
  });
});

describe('AuthContext.tsx polling regression guard', () => {
  it('wires visibility, concurrency, and equality guards into the 30-second polling effect', () => {
    const authContextPath = path.resolve(process.cwd(), 'src/contexts/AuthContext.tsx');
    const source = fs.readFileSync(authContextPath, 'utf8');
    const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');

    assert.match(code, /CLAIMS_POLL_INTERVAL_MS\s*=\s*30\s*\*\s*1000/, '30s foreground interval must be preserved');
    assert.match(code, /document\.hidden/, 'document.hidden visibility check must be present');
    assert.match(code, /addEventListener\(\s*['"]visibilitychange['"]/, 'visibilitychange listener must be registered');
    assert.match(code, /removeEventListener\(\s*['"]visibilitychange['"]/, 'visibilitychange listener must be cleaned up');
    assert.match(code, /isPollingClaimsRef\s*=\s*React\.useRef\(false\)/, 'in-flight ref guard must be present');
    assert.match(code, /haveAuthClaimsChanged\(/, 'claim equality check must guard state/storage/store updates');
    assert.match(code, /startClaimsPolling\(\{/, 'AuthProvider polling effect must use startClaimsPolling');
  });
});
