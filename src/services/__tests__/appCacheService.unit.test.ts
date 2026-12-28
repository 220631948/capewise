/**
 * ============================================================
 * FILE: src/services/__tests__/appCacheService.unit.test.ts
 * PURPOSE:
 *   Unit tests for appCacheService.clearAll() sign-out IndexedDB cleanup.
 *   Verifies that all three object stores (`properties`, `search_queries`,
 *   `project_assets`) in `cape-town-property-cache-db` are cleared and that
 *   blocked, errored, aborted, or unavailable IndexedDB environments resolve
 *   cleanly without throwing or hanging sign-out.
 *
 * RESPONSIBILITIES:
 *   - Assert clearAll() opens `cape-town-property-cache-db` and clears all stores
 *   - Assert clearAll() resolves cleanly on transaction onerror / onabort
 *   - Assert clearAll() resolves cleanly on open onblocked / onerror
 *   - Assert clearAll() resolves cleanly when indexedDB is unavailable
 *
 * ARCHITECTURE ROLE:
 *   Unit test member of `npm run test:unit` and `npm run test:discover`.
 *
 * KEY ELEMENTS:
 *   - installIndexedDBStub: deterministic in-memory IDB test harness
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @/services/appCacheService
 *
 * DATA FLOW:
 *   Input: synthetic IndexedDB stubs with success/error/abort/blocked events
 *   Output: TAP pass/fail assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to cover appCacheService.clearAll() on sign-out.
 *
 * AI AGENT NOTES:
 *   - Always restore globalThis.indexedDB in finally blocks.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { appCacheService } from '@/services/appCacheService';

interface StubOptions {
  openOutcome?: 'success' | 'error' | 'blocked';
  txOutcome?: 'complete' | 'error' | 'abort';
  existingStores?: string[];
}

function installIndexedDBStub(options: StubOptions = {}) {
  const {
    openOutcome = 'success',
    txOutcome = 'complete',
    existingStores = ['properties', 'search_queries', 'project_assets'],
  } = options;

  const openedDbNames: string[] = [];
  const clearedStores: string[] = [];
  let closedCount = 0;

  const fakeDb = {
    objectStoreNames: {
      contains: (name: string) => existingStores.includes(name),
    },
    close() {
      closedCount += 1;
    },
    transaction(storeNames: string[]) {
      const tx: Record<string, unknown> = {
        error: txOutcome === 'complete' ? null : new Error(`tx-${txOutcome}`),
        oncomplete: null,
        onerror: null,
        onabort: null,
        objectStore(name: string) {
          return {
            clear() {
              clearedStores.push(name);
            },
          };
        },
      };
      queueMicrotask(() => {
        if (txOutcome === 'complete' && typeof tx.oncomplete === 'function') {
          (tx.oncomplete as () => void)();
        } else if (txOutcome === 'error' && typeof tx.onerror === 'function') {
          (tx.onerror as () => void)();
        } else if (txOutcome === 'abort' && typeof tx.onabort === 'function') {
          (tx.onabort as () => void)();
        }
      });
      void storeNames;
      return tx;
    },
  };

  const fakeIndexedDB = {
    open(name: string) {
      openedDbNames.push(name);
      const req: Record<string, unknown> = {
        result: fakeDb,
        error: openOutcome === 'error' ? new Error('open-failed') : null,
        onsuccess: null,
        onerror: null,
        onblocked: null,
        onupgradeneeded: null,
      };
      queueMicrotask(() => {
        if (openOutcome === 'success' && typeof req.onsuccess === 'function') {
          (req.onsuccess as () => void)();
        } else if (openOutcome === 'error' && typeof req.onerror === 'function') {
          (req.onerror as () => void)();
        } else if (openOutcome === 'blocked' && typeof req.onblocked === 'function') {
          (req.onblocked as () => void)();
        }
      });
      return req;
    },
  };

  const g = globalThis as Record<string, unknown>;
  const prevIndexedDB = g.indexedDB;
  g.indexedDB = fakeIndexedDB;

  return {
    openedDbNames,
    clearedStores,
    getClosedCount: () => closedCount,
    restore() {
      if (prevIndexedDB === undefined) {
        delete g.indexedDB;
      } else {
        g.indexedDB = prevIndexedDB;
      }
    },
  };
}

describe('appCacheService.clearAll()', () => {
  it('clears properties, search_queries, and project_assets in cape-town-property-cache-db', async () => {
    const stub = installIndexedDBStub();
    try {
      await appCacheService.clearAll();
      assert.deepEqual(stub.openedDbNames, ['cape-town-property-cache-db']);
      assert.deepEqual(stub.clearedStores.sort(), ['project_assets', 'properties', 'search_queries']);
      assert.equal(stub.getClosedCount(), 1);
    } finally {
      stub.restore();
    }
  });

  it('resolves cleanly on transaction onerror', async () => {
    const stub = installIndexedDBStub({ txOutcome: 'error' });
    try {
      await assert.doesNotReject(() => appCacheService.clearAll());
      assert.equal(stub.getClosedCount(), 1);
    } finally {
      stub.restore();
    }
  });

  it('resolves cleanly on transaction onabort', async () => {
    const stub = installIndexedDBStub({ txOutcome: 'abort' });
    try {
      await assert.doesNotReject(() => appCacheService.clearAll());
      assert.equal(stub.getClosedCount(), 1);
    } finally {
      stub.restore();
    }
  });

  it('resolves cleanly on IndexedDB onblocked', async () => {
    const stub = installIndexedDBStub({ openOutcome: 'blocked' });
    try {
      await assert.doesNotReject(() => appCacheService.clearAll());
    } finally {
      stub.restore();
    }
  });

  it('resolves cleanly on IndexedDB open error', async () => {
    const stub = installIndexedDBStub({ openOutcome: 'error' });
    try {
      await assert.doesNotReject(() => appCacheService.clearAll());
    } finally {
      stub.restore();
    }
  });

  it('resolves cleanly when indexedDB is unavailable', async () => {
    const g = globalThis as Record<string, unknown>;
    const prevIndexedDB = g.indexedDB;
    delete g.indexedDB;
    try {
      await assert.doesNotReject(() => appCacheService.clearAll());
    } finally {
      if (prevIndexedDB !== undefined) {
        g.indexedDB = prevIndexedDB;
      }
    }
  });
});
