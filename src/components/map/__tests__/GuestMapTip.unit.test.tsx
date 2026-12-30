/**
 * ============================================================
 * FILE: src/components/map/__tests__/GuestMapTip.unit.test.tsx
 * PURPOSE:
 *   Unit tests for the dismissible GuestMapTip onboarding card.
 *   Verifies guest visibility, authenticated hiding, localStorage dismissal
 *   persistence, private-browsing storage error resilience, and Create account
 *   return-path link state.
 *
 * RESPONSIBILITIES:
 *   - Verify tip renders for guests when storage flag is unset
 *   - Verify tip hides when user is authenticated or auth is not ready
 *   - Verify dismissal hides the tip and writes capewise_guest_map_tip_dismissed
 *   - Verify tip stays hidden on remount when storage flag is already set
 *   - Verify localStorage exceptions are safely caught without throwing
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite for src/components/map/GuestMapTip.tsx.
 *
 * KEY ELEMENTS:
 *   - GuestMapTip, GUEST_MAP_TIP_STORAGE_KEY
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - @/components/map/GuestMapTip, @/contexts/AuthContext
 *
 * DATA FLOW:
 *   Input: mock AuthContext + localStorage state
 *   Output: DOM and localStorage assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Created for guest map onboarding tip coverage.
 *
 * AI AGENT NOTES:
 *   - Keep tests self-contained without network or MapLibre runtime.
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import type { User } from 'firebase/auth';
import { GuestMapTip, GUEST_MAP_TIP_STORAGE_KEY } from '../GuestMapTip';
import { AuthContext } from '@/contexts/AuthContext';
import { useOverlayRegistry } from '@/store/overlayRegistryStore';

interface DomEnv {
  dom: JSDOM;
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
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.HTMLElement = dom.window.HTMLElement;
  g.Node = dom.window.Node;
  g.Event = dom.window.Event;
  g.MouseEvent = dom.window.MouseEvent;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      g.window = prev.window;
      g.document = prev.document;
      g.localStorage = prev.localStorage;
      g.HTMLElement = prev.HTMLElement;
      g.Node = prev.Node;
      g.Event = prev.Event;
      g.MouseEvent = prev.MouseEvent;
      g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
      dom.window.close();
    },
  };
}

function makeAuthValue(user: User | null, isAuthReady = true) {
  return {
    user,
    claims: null,
    loading: false,
    isAuthReady,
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

describe('GuestMapTip', () => {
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
    useOverlayRegistry.setState({
      isMobileSheetOpen: false,
      activeMajorOverlay: 'none',
      activeControlFlyout: 'none',
      isModalLocked: false,
      isGuestMapTipVisible: false,
    });
  });

  async function mountTip(options: {
    user?: User | null;
    isAuthReady?: boolean;
    preDismissed?: boolean;
    throwingStorage?: boolean;
    onSignUpRoute?: (loc: { pathname: string; state: unknown }) => void;
  } = {}) {
    env = setupDom();
    if (options.preDismissed) {
      env.dom.window.localStorage.setItem(GUEST_MAP_TIP_STORAGE_KEY, 'true');
    }
    if (options.throwingStorage) {
      Object.defineProperty(env.dom.window, 'localStorage', {
        configurable: true,
        get() {
          throw new Error('SecurityError: storage blocked');
        },
      });
    }

    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    const SignUpProbe = () => {
      const loc = useLocation();
      options.onSignUpRoute?.({ pathname: loc.pathname, state: loc.state });
      return <div>Sign Up</div>;
    };

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/app/map']}>
          <AuthContext.Provider value={makeAuthValue(options.user ?? null, options.isAuthReady ?? true)}>
            <Routes>
              <Route path="/app/map" element={<GuestMapTip />} />
              <Route path="/sign-up" element={<SignUpProbe />} />
            </Routes>
          </AuthContext.Provider>
        </MemoryRouter>
      );
    });

    return env.container;
  }

  it('renders for guests, persists dismissal in localStorage, and stays hidden once dismissed', async () => {
    const container = await mountTip({ user: null, isAuthReady: true });
    assert.ok(container.textContent?.includes('Explore Cape Town parcels'));
    assert.ok(container.querySelector('a[href="/sign-up"]'));

    const dismissBtn = container.querySelector('button[aria-label="Dismiss map tip"]') as HTMLButtonElement | null;
    assert.ok(dismissBtn);

    await act(async () => {
      dismissBtn.click();
    });

    assert.equal(container.textContent?.trim(), '', 'tip should unmount after dismissal');
    assert.equal(env!.dom.window.localStorage.getItem(GUEST_MAP_TIP_STORAGE_KEY), 'true');
  });

  it('does not render when already dismissed in localStorage or when user is signed in', async () => {
    const dismissedContainer = await mountTip({ user: null, preDismissed: true });
    assert.equal(dismissedContainer.textContent?.trim(), '');
    await unmountRoot!();
    unmountRoot = null;
    env!.cleanup();
    env = null;

    const authedContainer = await mountTip({
      user: { uid: 'u-1', email: 'user@capewise.test' } as User,
      isAuthReady: true,
    });
    assert.equal(authedContainer.textContent?.trim(), '');
  });

  it('handles private-browsing localStorage errors gracefully and routes Create account with return state', async () => {
    let signUpTarget: { pathname: string; state: unknown } | null = null;
    const container = await mountTip({
      user: null,
      throwingStorage: true,
      onSignUpRoute: (loc) => {
        signUpTarget = loc;
      },
    });

    const createLink = container.querySelector('a[href="/sign-up"]') as HTMLAnchorElement | null;
    assert.ok(createLink, 'tip should still render when localStorage throws');

    await act(async () => {
      createLink.click();
    });

    assert.ok(signUpTarget);
    assert.equal((signUpTarget as { pathname: string }).pathname, '/sign-up');
    const from = ((signUpTarget as { state: { from?: { pathname: string } } }).state)?.from;
    assert.equal(from?.pathname, '/app/map');
  });

  it('syncs visibility with useOverlayRegistry and yields when sheets or major overlays open', async () => {
    const container = await mountTip({ user: null, isAuthReady: true });
    assert.equal(useOverlayRegistry.getState().isGuestMapTipVisible, true);
    assert.ok(container.querySelector('[data-overlay-id="guest-map-tip"]'));

    await act(async () => {
      useOverlayRegistry.getState().setMobileSheetOpen(true);
    });
    assert.equal(container.querySelector('[data-overlay-id="guest-map-tip"]'), null);
    assert.equal(useOverlayRegistry.getState().isGuestMapTipVisible, false);

    await act(async () => {
      useOverlayRegistry.getState().setMobileSheetOpen(false);
    });
    assert.ok(container.querySelector('[data-overlay-id="guest-map-tip"]'));
    assert.equal(useOverlayRegistry.getState().isGuestMapTipVisible, true);

    await act(async () => {
      useOverlayRegistry.getState().setActiveMajorOverlay('gis-agent');
    });
    assert.equal(container.querySelector('[data-overlay-id="guest-map-tip"]'), null);
    assert.equal(useOverlayRegistry.getState().isGuestMapTipVisible, false);

    await act(async () => {
      useOverlayRegistry.getState().setActiveMajorOverlay('none');
    });
    assert.ok(container.querySelector('[data-overlay-id="guest-map-tip"]'));
    assert.equal(useOverlayRegistry.getState().isGuestMapTipVisible, true);

    await act(async () => {
      useOverlayRegistry.getState().setActiveControlFlyout('basemap-flyout');
    });
    assert.equal(container.querySelector('[data-overlay-id="guest-map-tip"]'), null);
    assert.equal(useOverlayRegistry.getState().isGuestMapTipVisible, false);

    await act(async () => {
      useOverlayRegistry.getState().setActiveControlFlyout('none');
    });
    assert.ok(container.querySelector('[data-overlay-id="guest-map-tip"]'));
    assert.equal(useOverlayRegistry.getState().isGuestMapTipVisible, true);

    await act(async () => {
      useOverlayRegistry.getState().setActiveControlFlyout('viewpoints-3d-flyout');
    });
    assert.equal(container.querySelector('[data-overlay-id="guest-map-tip"]'), null);
    assert.equal(useOverlayRegistry.getState().isGuestMapTipVisible, false);

    await act(async () => {
      useOverlayRegistry.getState().setActiveControlFlyout('none');
    });
    assert.ok(container.querySelector('[data-overlay-id="guest-map-tip"]'));
    assert.equal(useOverlayRegistry.getState().isGuestMapTipVisible, true);
  });
});
