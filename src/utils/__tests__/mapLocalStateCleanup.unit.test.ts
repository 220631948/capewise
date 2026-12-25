/**
 * ============================================================
 * FILE: src/utils/__tests__/mapLocalStateCleanup.unit.test.ts
 * PURPOSE:
 *   Unit and import-hygiene tests for src/lib/mapLocalStateCleanup.ts.
 *   Verifies that logout cleanup removes capewise_map_session_state, all
 *   capewise_layer_prefs_* keys, and IndexedDB layer preference stores while
 *   preserving unrelated keys, and guarantees that the helper stays decoupled
 *   from the GIS layer registry.
 *
 * RESPONSIBILITIES:
 *   - Assert clearAllMapLocalState() removes map session and per-uid layer prefs
 *   - Assert unrelated localStorage keys (e.g. vite-ui-theme) are preserved
 *   - Assert IndexedDB stores (layer_preferences, sync_queue) are cleared
 *   - Assert useMapSessionPersistence re-exports clearAllMapLocalState
 *   - Assert AuthContext imports clearAllMapLocalState from mapLocalStateCleanup
 *
 * ARCHITECTURE ROLE:
 *   Unit test member of `npm run test:unit`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - jsdom
 *   - @/lib/mapLocalStateCleanup, @/hooks/useMapSessionPersistence
 *
 * DATA FLOW:
 *   Input:  JSDOM localStorage + mocked IndexedDB stores
 *   Output: Pass/fail assertions
 *
 * CHANGE NOTES:
 *   - Uses a lightweight in-memory IndexedDB stub so IDB cleanup is verified
 *     deterministically in Node without external test packages.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import { MAP_SESSION_STORAGE_KEY, clearAllMapLocalState } from '@/lib/mapLocalStateCleanup';
import { clearAllMapLocalState as reexportedClearAllMapLocalState } from '@/hooks/useMapSessionPersistence';

function setupBrowserEnv() {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'http://localhost/',
  });

  const clearedStores: string[] = [];
  const fakeDb = {
    objectStoreNames: { contains: () => true },
    transaction(storeNames: string[]) {
      const tx: Record<string, unknown> = {
        oncomplete: null,
        onerror: null,
        objectStore(name: string) {
          return {
            clear() {
              clearedStores.push(name);
            },
          };
        },
      };
      queueMicrotask(() => {
        if (typeof tx.oncomplete === 'function') {
          (tx.oncomplete as () => void)();
        }
      });
      // Touch storeNames so eslint/ts sees usage
      void storeNames;
      return tx;
    },
  };

  const fakeIndexedDB = {
    open() {
      const req: Record<string, unknown> = {
        onsuccess: null,
        onerror: null,
        onupgradeneeded: null,
      };
      queueMicrotask(() => {
        if (typeof req.onsuccess === 'function') {
          (req.onsuccess as (e: { target: { result: typeof fakeDb } }) => void)({
            target: { result: fakeDb },
          });
        }
      });
      return req;
    },
  };

  const g = globalThis as Record<string, unknown>;
  const prevWindow = g.window;
  const prevLocalStorage = g.localStorage;
  const prevIndexedDB = g.indexedDB;

  g.window = dom.window;
  g.localStorage = dom.window.localStorage;
  g.indexedDB = fakeIndexedDB;

  return {
    dom,
    clearedStores,
    restore() {
      g.window = prevWindow;
      g.localStorage = prevLocalStorage;
      g.indexedDB = prevIndexedDB;
      dom.window.close();
    },
  };
}

test('1. MAP_SESSION_STORAGE_KEY preserves exact capewise_map_session_state key name', () => {
  assert.equal(MAP_SESSION_STORAGE_KEY, 'capewise_map_session_state');
});

test('2. clearAllMapLocalState removes session state, all capewise_layer_prefs_* keys, and IndexedDB stores while keeping theme', async () => {
  const env = setupBrowserEnv();
  try {
    env.dom.window.localStorage.setItem('capewise_map_session_state', JSON.stringify({ zoom: 14 }));
    env.dom.window.localStorage.setItem(
      'capewise_layer_prefs_uid1',
      JSON.stringify({ activeLayers: ['erf_boundaries'] })
    );
    env.dom.window.localStorage.setItem(
      'capewise_layer_prefs_uid2',
      JSON.stringify({ activeLayers: ['zoning_dms'] })
    );
    env.dom.window.localStorage.setItem('vite-ui-theme', 'dark');

    clearAllMapLocalState();

    // Flush microtasks for best-effort async IndexedDB cleanup
    await new Promise((resolve) => setTimeout(resolve, 25));

    assert.equal(env.dom.window.localStorage.getItem('capewise_map_session_state'), null);
    assert.equal(env.dom.window.localStorage.getItem('capewise_layer_prefs_uid1'), null);
    assert.equal(env.dom.window.localStorage.getItem('capewise_layer_prefs_uid2'), null);
    assert.equal(env.dom.window.localStorage.getItem('vite-ui-theme'), 'dark');
    assert.deepEqual(env.clearedStores.sort(), ['layer_preferences', 'sync_queue']);
  } finally {
    env.restore();
  }
});

test('3. useMapSessionPersistence re-exports the exact clearAllMapLocalState function', () => {
  assert.strictEqual(reexportedClearAllMapLocalState, clearAllMapLocalState);
});

test('4. mapLocalStateCleanup stays decoupled from GIS registry and AuthContext imports it directly', () => {
  const helperSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/lib/mapLocalStateCleanup.ts'),
    'utf8'
  );
  const importLines = helperSrc.split('\n').filter((line) => /^\s*import\s/.test(line));
  assert.deepEqual(importLines, [
    "import { clearAllLocalPreferences } from '@/utils/preferencesIndexedDB';",
  ]);

  const authSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/contexts/AuthContext.tsx'),
    'utf8'
  );
  assert.match(
    authSrc,
    /import\s+\{\s*clearAllMapLocalState\s*\}\s+from\s+['"]@\/lib\/mapLocalStateCleanup['"]/
  );
  assert.doesNotMatch(authSrc, /from\s+['"]@\/hooks\/useMapSessionPersistence['"]/);
});
