/**
 * ============================================================
 * FILE: src/components/layout/__tests__/workspaceLayoutStorage.unit.test.ts
 * PURPOSE:
 *   Unit tests for workspaceLayoutStorage verifying localStorage-only
 *   persistence with zero document.cookie writes (POPIA minimal telemetry).
 *
 * RESPONSIBILITIES:
 *   - Verify setItem writes to window.localStorage and never writes document.cookie
 *   - Verify getItem reads and normalizes layouts exclusively from localStorage
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit test under src/components/layout/__tests__/.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../WorkspacePanelLayout (workspaceLayoutStorage)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Added unit test for POPIA cookie removal in WorkspacePanelLayout.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

describe('workspaceLayoutStorage (localStorage-only, zero cookies)', () => {
  test('persists panel sizes exclusively in window.localStorage without writing document.cookie', async () => {
    const prevWindow = (globalThis as Record<string, unknown>).window;
    const prevDocument = (globalThis as Record<string, unknown>).document;

    const store = new Map<string, string>();
    const cookieWrites: string[] = [];

    (globalThis as Record<string, unknown>).window = {
      location: {
        hostname: 'localhost',
        origin: 'http://localhost:3000',
        protocol: 'http:',
        href: 'http://localhost:3000/app/map',
      },
      localStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, val: string) => {
          store.set(key, val);
        },
        removeItem: (key: string) => {
          store.delete(key);
        },
        clear: () => {
          store.clear();
        },
      },
    };

    (globalThis as Record<string, unknown>).document = {
      get cookie() {
        return 'react-resizable-panels%3Amap-workbench-3panel-v1=%7B%22stale%22%3Atrue%7D';
      },
      set cookie(val: string) {
        cookieWrites.push(val);
      },
    };

    try {
      const { workspaceLayoutStorage } = await import('../WorkspacePanelLayout');
      const key = 'react-resizable-panels:map-workbench-3panel-v1';
      const layout = { 'left-discovery': 22, 'map-viewport': 50, 'detail-drawer': 28 };

      workspaceLayoutStorage.setItem(key, JSON.stringify(layout));

      assert.strictEqual(
        cookieWrites.length,
        0,
        'workspaceLayoutStorage.setItem must write zero document.cookie entries'
      );
      assert.strictEqual(
        store.get(key),
        JSON.stringify(layout),
        'workspaceLayoutStorage.setItem must persist layout to window.localStorage'
      );

      const retrieved = workspaceLayoutStorage.getItem(key);
      assert.ok(retrieved, 'workspaceLayoutStorage.getItem must return persisted layout');
      assert.deepStrictEqual(JSON.parse(retrieved), layout);
    } finally {
      (globalThis as Record<string, unknown>).window = prevWindow;
      (globalThis as Record<string, unknown>).document = prevDocument;
    }
  });
});
