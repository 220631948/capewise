/**
 * ============================================================
 * FILE: src/components/map/rail/__tests__/LeftDiscoveryRail.auth.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying auth-aware quick jumps in LeftDiscoveryRail.
 *   Ensures guests see public explorer shortcuts and badged lock controls
 *   with sign-in return-path tooltips (zero unbadged auth-gated links),
 *   while signed-in users see the four workspace quick jumps unlocked.
 *
 * RESPONSIBILITIES:
 *   - Verify guest rail renders public explorer links (/app/suburbs, /app/heritage,
 *     /app/services/billing, /app/services/valuations)
 *   - Verify guest rail exposes zero unbadged auth-gated <a href> links
 *   - Verify locked guest shortcut carries sign-in tooltip and routes to /sign-in
 *     with state.from.pathname
 *   - Verify signed-in rail renders /app/dashboard, /app/planning, /app/appeals,
 *     and /app/library without lock badges
 *
 * ARCHITECTURE ROLE:
 *   Regression suite preventing guest sign-in traps on /app/map.
 *
 * KEY ELEMENTS:
 *   - LeftDiscoveryRail rendered under MemoryRouter + AuthContext
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - @/components/map/rail/LeftDiscoveryRail, @/contexts/AuthContext
 *
 * DATA FLOW:
 *   Input: Guest or signed-in AuthContext + MemoryRouter
 *   Output: DOM and route state assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created auth-aware LeftDiscoveryRail unit tests.
 *
 * AI AGENT NOTES:
 *   - Keep tests self-contained without network or Firebase emulator requirements.
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import type { User } from 'firebase/auth';
import { LeftDiscoveryRail } from '../LeftDiscoveryRail';
import { AuthContext } from '@/contexts/AuthContext';

interface DomEnv {
  container: HTMLElement;
  cleanup: () => void;
}

function setupDom(): DomEnv {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/map',
  });
  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    localStorage: g.localStorage,
    HTMLElement: g.HTMLElement,
    Node: g.Node,
    Event: g.Event,
    MouseEvent: g.MouseEvent,
    getComputedStyle: g.getComputedStyle,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.HTMLElement = dom.window.HTMLElement;
  g.Node = dom.window.Node;
  g.Event = dom.window.Event;
  g.MouseEvent = dom.window.MouseEvent;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      for (const [k, v] of Object.entries(prev)) {
        g[k] = v;
      }
      dom.window.close();
    },
  };
}

function makeAuthValue(user: User | null) {
  return {
    user,
    claims: null,
    loading: false,
    isAuthReady: true,
    googleAccessToken: null,
    signInWithGoogle: async () => ({} as User),
    signUpWithEmail: async () => {},
    signInWithEmail: async () => {},
    logout: async () => {},
    isSuperAdmin: () => false,
    hasPermission: () => false,
    role: null,
    refreshCustomClaims: async () => {},
    logPermissionDeniedError: () => {},
  };
}

describe('LeftDiscoveryRail auth-aware quick jumps', () => {
  let env: DomEnv | null = null;
  let unmountRoot: (() => Promise<void>) | null = null;

  afterEach(async () => {
    if (unmountRoot) {
      await unmountRoot();
      unmountRoot = null;
    }
    if (env) {
      env.cleanup();
      env = null;
    }
  });

  async function renderRail(options: {
    user: User | null;
    onSignInRoute?: (loc: { pathname: string; state: unknown }) => void;
  }) {
    env = setupDom();
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    const SignInProbe = () => {
      const loc = useLocation();
      options.onSignInRoute?.({ pathname: loc.pathname, state: loc.state });
      return <div>Sign In</div>;
    };

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/app/map']}>
          <AuthContext.Provider value={makeAuthValue(options.user)}>
            <Routes>
              <Route
                path="/app/map"
                element={
                  <LeftDiscoveryRail
                    layerPanelContent={<div>Layers</div>}
                    isExpanded={false}
                  />
                }
              />
              <Route path="/sign-in" element={<SignInProbe />} />
            </Routes>
          </AuthContext.Provider>
        </MemoryRouter>,
      );
    });

    return env.container;
  }

  it('renders public explorer shortcuts for guests and badges auth-gated shortcuts with sign-in return path', async () => {
    let signInTarget: { pathname: string; state: unknown } | null = null;
    const container = await renderRail({
      user: null,
      onSignInRoute: (loc) => {
        signInTarget = loc;
      },
    });

    const linkHrefs = Array.from(container.querySelectorAll('a')).map((a) =>
      a.getAttribute('href'),
    );
    for (const expectedPublic of [
      '/app/suburbs',
      '/app/heritage',
      '/app/services/billing',
      '/app/services/valuations',
    ]) {
      assert.ok(
        linkHrefs.includes(expectedPublic),
        `guest rail must link to public explorer ${expectedPublic}`,
      );
    }

    // Guests must never see unbadged links to auth-gated workspace routes
    for (const authOnly of ['/app/dashboard', '/app/planning', '/app/appeals', '/app/library']) {
      assert.ok(
        !linkHrefs.includes(authOnly),
        `guest rail must not render unbadged anchor to auth-gated route ${authOnly}`,
      );
    }

    const lockedBtn = container.querySelector('button[data-locked-shortcut="true"]') as HTMLButtonElement | null;
    assert.ok(lockedBtn, 'expected badged locked shortcut button for guest');
    assert.ok(
      lockedBtn.getAttribute('title')?.startsWith('Sign in to access '),
      'locked shortcut must carry sign-in tooltip',
    );
    assert.ok(
      lockedBtn.getAttribute('aria-label')?.includes('sign in required'),
      'locked shortcut must carry accessible sign-in label',
    );

    await act(async () => {
      lockedBtn.click();
    });

    assert.ok(signInTarget, 'clicking locked shortcut should navigate to /sign-in');
    assert.equal((signInTarget as { pathname: string }).pathname, '/sign-in');
    assert.deepEqual(
      ((signInTarget as { state: { from?: unknown } }).state)?.from,
      { pathname: '/app/dashboard', search: '', hash: '' },
    );
  });

  it('preserves unlocked workspace quick jumps for signed-in users', async () => {
    const fakeUser = { uid: 'user-1', email: 'analyst@capewise.test' } as User;
    const container = await renderRail({ user: fakeUser });

    const linkHrefs = Array.from(container.querySelectorAll('a')).map((a) =>
      a.getAttribute('href'),
    );
    for (const workspacePath of [
      '/app/dashboard',
      '/app/planning',
      '/app/appeals',
      '/app/library',
    ]) {
      assert.ok(
        linkHrefs.includes(workspacePath),
        `signed-in rail must preserve workspace quick jump to ${workspacePath}`,
      );
    }
    assert.equal(
      container.querySelector('button[data-locked-shortcut="true"]'),
      null,
      'signed-in rail must not render locked badges',
    );
  });
});
