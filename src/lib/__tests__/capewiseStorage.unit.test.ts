/**
 * ============================================================
 * FILE: src/lib/__tests__/capewiseStorage.unit.test.ts
 * PURPOSE:
 *   Regression tests for SEC-001 sign-out storage hygiene.
 *
 * RESPONSIBILITIES:
 *   - Prove capewise_* / capewise.* keys are removed
 *   - Prove unrelated keys (theme, Firebase auth) are left intact
 *   - Prove throwing storage cannot break sign-out
 *
 * ARCHITECTURE ROLE:
 *   Unit test next to the helper; runs in `npm run test:unit`.
 *
 * KEY ELEMENTS:
 *   - makeStorage(initial): minimal Storage stub
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *
 * AI AGENT NOTES:
 *   - Deliberately no jsdom: the helper takes storage objects directly.
 * ============================================================
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { purgeCapewiseStorage } from '../capewiseStorage';

function makeStorage(initial: Record<string, string>): Pick<Storage, 'length' | 'key' | 'removeItem'> & { dump: () => Record<string, string> } {
  const map = new Map(Object.entries(initial));
  return {
    get length() {
      return map.size;
    },
    key: (index: number) => Array.from(map.keys())[index] ?? null,
    removeItem: (key: string) => {
      map.delete(key);
    },
    dump: () => Object.fromEntries(map),
  };
}

describe('purgeCapewiseStorage (SEC-001)', () => {
  test('1. removes capewise_ and capewise. keys plus unprefixed user/workspace keys, keeps everything else', () => {
    const storage = makeStorage({
      capewise_cached_claims: '{}',
      capewise_layer_prefs_u1: '{}',
      'capewise.workspace.mobile-snaps.v1': '{}',
      recentPropertySearches: '["Erf 123"]',
      workspace_active_tenant_id: 'tenant-1',
      workspace_active_project_id: 'proj-1',
      layerPanelOpenGroups: '["cadastre"]',
      'vite-ui-theme': 'dark',
      'firebase:authUser:abc': 'token',
    });

    purgeCapewiseStorage([storage]);

    assert.deepEqual(storage.dump(), {
      'vite-ui-theme': 'dark',
      'firebase:authUser:abc': 'token',
    });
  });

  test('2. purges every storage passed in', () => {
    const local = makeStorage({ capewise_recent_activities: '[]', keep: '1' });
    const session = makeStorage({ capewise_map_legend_open: 'true', keep: '1' });

    purgeCapewiseStorage([local, session]);

    assert.deepEqual(local.dump(), { keep: '1' });
    assert.deepEqual(session.dump(), { keep: '1' });
  });

  test('3. a throwing storage does not stop the next one', () => {
    const broken: Pick<Storage, 'length' | 'key' | 'removeItem'> = {
      get length(): number {
        throw new Error('blocked');
      },
      key: () => null,
      removeItem: () => undefined,
    };
    const healthy = makeStorage({ capewise_cached_claims: '{}' });

    assert.doesNotThrow(() => purgeCapewiseStorage([broken, healthy]));
    assert.deepEqual(healthy.dump(), {});
  });
});
