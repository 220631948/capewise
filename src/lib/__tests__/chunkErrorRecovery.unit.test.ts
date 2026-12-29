/**
 * ============================================================
 * FILE: src/lib/__tests__/chunkErrorRecovery.unit.test.ts
 * PURPOSE:
 *   Regression tests for the FUNC-001 stale-chunk recovery guard.
 *   Verifies the single-reload sessionStorage guard: one reload per
 *   tab after a deploy replaces hashed chunk filenames, never a loop.
 * ============================================================
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_GUARD_RESET_DELAY_MS,
  hasAttemptedChunkReload,
  installChunkErrorRecovery,
} from '../chunkErrorRecovery';

interface ScheduledTimer {
  id: number;
  callback: () => void;
  delay: number;
  cleared: boolean;
}

interface StubHandle {
  fire: () => { defaultPrevented: boolean };
  fireUnhandledRejection: (reason: unknown) => { defaultPrevented: boolean };
  reloadCount: () => number;
  guardValue: () => string | null;
  listenerCount: (type: string) => number;
  scheduledTimers: () => ScheduledTimer[];
  flushTimers: () => void;
}

function installWithStubs(options?: {
  throwOnStorage?: boolean;
  initialGuard?: string;
  resetDelayMs?: number;
}): StubHandle {
  const store = new Map<string, string>();
  if (options?.initialGuard !== undefined) {
    store.set('cw_chunk_reload_attempted', options.initialGuard);
  }

  const listeners = new Map<string, Array<(event?: unknown) => void>>();
  const timers: ScheduledTimer[] = [];
  let nextTimerId = 1;
  let reloads = 0;

  const sessionStorage = options?.throwOnStorage
    ? {
        getItem: () => {
          throw new Error('storage blocked');
        },
        setItem: () => {
          throw new Error('storage blocked');
        },
        removeItem: () => {
          throw new Error('storage blocked');
        },
      }
    : {
        getItem: (k: string) => (store.has(k) ? (store.get(k) as string) : null),
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
        removeItem: (k: string) => {
          store.delete(k);
        },
      };

  (globalThis as unknown as { window: unknown }).window = {
    addEventListener: (type: string, fn: (event?: unknown) => void) => {
      const list = listeners.get(type) ?? [];
      list.push(fn);
      listeners.set(type, list);
    },
    setTimeout: (cb: () => void, delay: number) => {
      const entry: ScheduledTimer = {
        id: nextTimerId++,
        callback: cb,
        delay,
        cleared: false,
      };
      timers.push(entry);
      return entry.id;
    },
    clearTimeout: (id: number) => {
      const entry = timers.find((t) => t.id === id);
      if (entry) {
        entry.cleared = true;
      }
    },
    sessionStorage,
    location: {
      reload: () => {
        reloads += 1;
      },
    },
  };

  installChunkErrorRecovery(
    options?.resetDelayMs !== undefined
      ? { resetDelayMs: options.resetDelayMs }
      : undefined,
  );

  return {
    fire: () => {
      let defaultPrevented = false;
      const event = {
        preventDefault: () => {
          defaultPrevented = true;
        },
      };
      for (const listener of listeners.get('vite:preloadError') ?? []) {
        listener(event);
      }
      return { defaultPrevented };
    },
    fireUnhandledRejection: (reason: unknown) => {
      let defaultPrevented = false;
      const event = {
        reason,
        preventDefault: () => {
          defaultPrevented = true;
        },
      };
      for (const listener of listeners.get('unhandledrejection') ?? []) {
        listener(event);
      }
      return { defaultPrevented };
    },
    reloadCount: () => reloads,
    guardValue: () => store.get('cw_chunk_reload_attempted') ?? null,
    listenerCount: (type: string) => (listeners.get(type) ?? []).length,
    scheduledTimers: () => timers.map((t) => ({ ...t })),
    flushTimers: () => {
      for (const entry of timers) {
        if (!entry.cleared) {
          entry.cleared = true;
          entry.callback();
        }
      }
    },
  };
}

describe('chunkErrorRecovery (FUNC-001)', () => {
  test('1. First preload error reloads exactly once and sets the guard', () => {
    const stub = installWithStubs();
    const result = stub.fire();
    assert.strictEqual(stub.reloadCount(), 1, 'first stale chunk must trigger one reload');
    assert.strictEqual(stub.guardValue(), '1', 'guard must be persisted for this tab');
    assert.strictEqual(result.defaultPrevented, true, 'handled preload error should prevent default');
  });

  test('2. Repeated preload errors never reload again in the same tab', () => {
    const stub = installWithStubs();
    stub.fire();
    stub.fire();
    stub.fire();
    assert.strictEqual(stub.reloadCount(), 1, 'no infinite reload loop');
  });

  test('3. A fresh tab (new install) is allowed its own single reload', () => {
    const stub = installWithStubs();
    stub.fire();
    stub.fire();
    assert.strictEqual(stub.reloadCount(), 1, 'same tab stays at one reload');
    const freshTab = installWithStubs();
    freshTab.fire();
    assert.strictEqual(freshTab.reloadCount(), 1, 'new tab gets one fresh reload, not zero');
  });

  test('4. Blocked sessionStorage skips auto-reload to prevent reload loops', () => {
    const stub = installWithStubs({ throwOnStorage: true });
    const result = stub.fire();
    assert.strictEqual(stub.reloadCount(), 0, 'private-mode browsers skip auto-reload to prevent loops; manual recovery retained');
    assert.strictEqual(result.defaultPrevented, false, 'suppressed preload error should not be swallowed');
  });

  test('5. Healthy post-reload boot clears the guard after the settling window for future deploys', () => {
    const stub = installWithStubs({ initialGuard: '1' });
    assert.strictEqual(stub.guardValue(), '1', 'guard must not be cleared synchronously at install');
    assert.strictEqual(hasAttemptedChunkReload(), true, 'hasAttemptedChunkReload stays true during settling');
    assert.strictEqual(stub.scheduledTimers().length, 1, 'one post-boot clear timer should be scheduled');
    assert.strictEqual(stub.scheduledTimers()[0].delay, DEFAULT_GUARD_RESET_DELAY_MS);

    stub.flushTimers();
    assert.strictEqual(stub.guardValue(), null, 'guard must be cleared once the settling window completes');
    assert.strictEqual(hasAttemptedChunkReload(), false, 'tab can auto-recover on a subsequent deploy');

    stub.fire();
    assert.strictEqual(stub.reloadCount(), 1, 'next deploy chunk error triggers a fresh automatic reload');
    assert.strictEqual(stub.guardValue(), '1', 'guard is re-armed for the new reload');
  });

  test('6. Immediate chunk error during post-reload settling prevents loops and cancels guard cleanup', () => {
    const stub = installWithStubs({ initialGuard: '1' });
    assert.strictEqual(hasAttemptedChunkReload(), true);

    const result = stub.fire();
    assert.strictEqual(stub.reloadCount(), 0, 'chunk failure during settling must not trigger a reload loop');
    assert.strictEqual(result.defaultPrevented, false);
    assert.strictEqual(stub.guardValue(), '1', 'guard remains active so error boundaries show post-refresh copy');
    assert.strictEqual(stub.scheduledTimers()[0].cleared, true, 'failed boot cancels the healthy-boot reset timer');

    stub.flushTimers();
    assert.strictEqual(stub.guardValue(), '1', 'guard stays set after canceled timer flush');
  });

  test('7. unhandledrejection with a chunk load error triggers the same guarded reload', () => {
    const stub = installWithStubs();
    const first = stub.fireUnhandledRejection(
      new TypeError('Failed to fetch dynamically imported module: https://capewise.test/assets/MapViewportModule-abc.js'),
    );
    assert.strictEqual(stub.reloadCount(), 1, 'dynamic import rejection must trigger one reload');
    assert.strictEqual(stub.guardValue(), '1', 'guard must be persisted after rejection reload');
    assert.strictEqual(first.defaultPrevented, true, 'handled chunk rejection should call preventDefault');

    const second = stub.fireUnhandledRejection(
      new TypeError('Failed to fetch dynamically imported module: https://capewise.test/assets/MapViewportModule-abc.js'),
    );
    assert.strictEqual(stub.reloadCount(), 1, 'repeated chunk rejection must not loop');
    assert.strictEqual(second.defaultPrevented, false);
  });

  test('8. unhandledrejection with a non-chunk error passes through untouched', () => {
    const stub = installWithStubs();
    const result = stub.fireUnhandledRejection(new Error('WebSocket connection closed'));
    assert.strictEqual(stub.reloadCount(), 0, 'non-chunk rejection must not reload');
    assert.strictEqual(stub.guardValue(), null, 'non-chunk rejection must not set the reload guard');
    assert.strictEqual(result.defaultPrevented, false, 'non-chunk rejection must pass through to other listeners');
  });

  test('9. Repeated calls to installChunkErrorRecovery() on the same window are idempotent', () => {
    const stub = installWithStubs({ initialGuard: '1' });
    installChunkErrorRecovery();
    installChunkErrorRecovery();

    assert.strictEqual(stub.listenerCount('vite:preloadError'), 1, 'vite:preloadError listener registered once');
    assert.strictEqual(stub.listenerCount('unhandledrejection'), 1, 'unhandledrejection listener registered once');
    assert.strictEqual(stub.scheduledTimers().length, 1, 'post-boot reset timer scheduled once');
  });
});
