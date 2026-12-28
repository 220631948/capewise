/**
 * ============================================================
 * FILE: src/test/__tests__/jsdomHarness.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying the shared `src/test/` harness contract:
 *   Node 24 `EventTarget` binding, exact `globalThis` property descriptor
 *   restoration on normal and throwing exits, composable `TestProviders`,
 *   and safe no-op `teardownFirebase()`.
 *
 * RESPONSIBILITIES:
 *   - Verify `withJsdom` binds `dom.window.EventTarget` and `IS_REACT_ACT_ENVIRONMENT`
 *   - Verify original `globalThis` property descriptors (including `EventTarget`,
 *     `navigator`, and `extraGlobals`) are restored even when callbacks throw
 *   - Verify `TestProviders` supplies `MemoryRouter` and `AuthContext` with overrides
 *   - Verify `teardownFirebase()` resolves cleanly when no Firebase app is initialized
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered by `npm run test:discover` to protect the shared test harness.
 *
 * KEY ELEMENTS:
 *   - withJsdom, TestProviders, teardownFirebase
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, react, react-router
 *   - @/test, @/contexts/AuthContext
 *
 * DATA FLOW:
 *   Input:  JSDOM harness invocations and React test elements
 *   Output: Verified global descriptor restoration and provider context values
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created alongside the shared `src/test/` harness.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { useLocation } from 'react-router';
import { useAuth } from '@/contexts/AuthContext';
import { teardownFirebase, TestProviders, withJsdom } from '@/test';

describe('shared src/test/ JSDOM harness and React wrappers', () => {
  it('binds dom.window.EventTarget and restores globalThis descriptors even when callback throws', async () => {
    const origEventTargetDesc = Object.getOwnPropertyDescriptor(globalThis, 'EventTarget');
    const origNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    const origActEnvDesc = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    const sentinelKey = '__CAPEWISE_JSDOM_HARNESS_SENTINEL__';

    assert.equal(Object.getOwnPropertyDescriptor(globalThis, sentinelKey), undefined);

    await assert.rejects(
      async () => {
        await withJsdom(
          {
            url: 'http://localhost/app/test',
            extraGlobals: { [sentinelKey]: 'active' },
          },
          async ({ window }) => {
            assert.strictEqual(globalThis.EventTarget, window.EventTarget);
            assert.strictEqual(
              (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT,
              true,
            );
            assert.strictEqual((globalThis as Record<string, unknown>)[sentinelKey], 'active');
            throw new Error('intentional harness error');
          },
        );
      },
      /intentional harness error/,
    );

    assert.deepStrictEqual(
      Object.getOwnPropertyDescriptor(globalThis, 'EventTarget'),
      origEventTargetDesc,
      'EventTarget descriptor must be restored after teardown',
    );
    assert.deepStrictEqual(
      Object.getOwnPropertyDescriptor(globalThis, 'navigator'),
      origNavigatorDesc,
      'navigator descriptor must be restored after teardown',
    );
    assert.deepStrictEqual(
      Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT'),
      origActEnvDesc,
      'IS_REACT_ACT_ENVIRONMENT descriptor must be restored after teardown',
    );
    assert.strictEqual(
      Object.getOwnPropertyDescriptor(globalThis, sentinelKey),
      undefined,
      'extraGlobals added by harness must be deleted on teardown',
    );
  });

  it('TestProviders supplies MemoryRouter and AuthContext with overrides', async () => {
    await withJsdom({ url: 'http://localhost/app/projects' }, async ({ container, mount }) => {
      function Probe(): React.ReactElement {
        const loc = useLocation();
        const auth = useAuth();
        return (
          <div>
            <span data-testid="path">{loc.pathname}</span>
            <span data-testid="role">{auth.role}</span>
            <span data-testid="ready">{String(auth.isAuthReady)}</span>
          </div>
        );
      }

      await mount(
        <TestProviders
          router={{ initialEntries: ['/app/projects'] }}
          auth={{ role: 'tenant_admin' }}
        >
          <Probe />
        </TestProviders>,
      );

      assert.equal(container.querySelector('[data-testid="path"]')?.textContent, '/app/projects');
      assert.equal(container.querySelector('[data-testid="role"]')?.textContent, 'tenant_admin');
      assert.equal(container.querySelector('[data-testid="ready"]')?.textContent, 'true');
    });
  });

  it('teardownFirebase is a safe no-op when Firebase is not initialized', async () => {
    await assert.doesNotReject(async () => {
      await teardownFirebase();
    });
  });
});
