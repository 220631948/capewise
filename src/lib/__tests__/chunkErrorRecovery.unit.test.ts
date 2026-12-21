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
import { installChunkErrorRecovery } from '../chunkErrorRecovery';

interface StubHandle {
  fire: () => void;
  reloadCount: () => number;
  guardValue: () => string | null;
}

function installWithStubs(options?: { throwOnStorage?: boolean }): StubHandle {
  const store = new Map<string, string>();
  const listeners: Array<() => void> = [];
  let reloads = 0;

  const sessionStorage = options?.throwOnStorage
    ? {
        getItem: () => {
          throw new Error('storage blocked');
        },
        setItem: () => {
          throw new Error('storage blocked');
        },
        removeItem: () => {},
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
    addEventListener: (_type: string, fn: () => void) => {
      listeners.push(fn);
    },
    sessionStorage,
    location: {
      reload: () => {
        reloads += 1;
      },
    },
  };

  installChunkErrorRecovery();

  return {
    fire: () => listeners.forEach((l) => l()),
    reloadCount: () => reloads,
    guardValue: () => store.get('cw_chunk_reload_attempted') ?? null,
  };
}

describe('chunkErrorRecovery (FUNC-001)', () => {
  test('1. First preload error reloads exactly once and sets the guard', () => {
    const stub = installWithStubs();
    stub.fire();
    assert.strictEqual(stub.reloadCount(), 1, 'first stale chunk must trigger one reload');
    assert.strictEqual(stub.guardValue(), '1', 'guard must be persisted for this tab');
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
    stub.fire();
    assert.strictEqual(
      stub.reloadCount(),
      0,
      'private-mode browsers skip auto-reload to prevent loops; manual recovery retained'
    );
  });
});
