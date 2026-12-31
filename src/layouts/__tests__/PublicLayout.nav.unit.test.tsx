/**
 * ============================================================
 * FILE: src/layouts/__tests__/PublicLayout.nav.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying PublicLayout exposes all five public /app/*
 *   explorers across the desktop Explorers menu, mobile drawer, and footer,
 *   with Escape-to-close keyboard behavior and SPA routing.
 *
 * RESPONSIBILITIES:
 *   - Verify desktop Explorers menu opens, lists all 5 public explorers,
 *     and closes on Escape while returning focus to the trigger button
 *   - Verify mobile drawer renders a grouped Explorers section with all 5 links
 *   - Verify footer renders a grouped Explorers section with all 5 links
 *
 * ARCHITECTURE ROLE:
 *   Regression suite for cross-shell navigation discoverability in PublicLayout.
 *
 * KEY ELEMENTS:
 *   - PublicLayout rendered inside MemoryRouter + AuthContext + MotionPreferenceProvider
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - @/layouts/PublicLayout, @/contexts/AuthContext, @/contexts/MotionPreferenceContext
 *
 * DATA FLOW:
 *   Input: Guest PublicLayout render + user interactions (click, Escape)
 *   Output: DOM and focus assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created unit tests for PublicLayout Explorers menu, mobile drawer, and footer.
 *
 * AI AGENT NOTES:
 *   - Keep tests self-contained without network or Firebase emulator requirements.
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { MemoryRouter, Route, Routes } from 'react-router';
import type { User } from 'firebase/auth';
import { PublicLayout } from '../PublicLayout';
import { AuthContext } from '@/contexts/AuthContext';
import { MotionPreferenceProvider } from '@/contexts/MotionPreferenceContext';

const EXPECTED_EXPLORER_PATHS = [
  '/app/heritage',
  '/app/suburbs',
  '/app/services/billing',
  '/app/services/arrears',
  '/app/services/valuations',
] as const;

interface DomEnv {
  dom: JSDOM;
  container: HTMLElement;
  cleanup: () => void;
}

function setupDom(): DomEnv {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/rates',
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
    KeyboardEvent: g.KeyboardEvent,
    ResizeObserver: g.ResizeObserver,
    matchMedia: g.matchMedia,
    getComputedStyle: g.getComputedStyle,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  class MockResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }

  const mockMatchMedia = () => ({
    matches: false,
    media: '',
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  });

  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.HTMLElement = dom.window.HTMLElement;
  g.Node = dom.window.Node;
  g.Event = dom.window.Event;
  g.MouseEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.ResizeObserver = MockResizeObserver;
  g.matchMedia = mockMatchMedia;
  (dom.window as unknown as Record<string, unknown>).ResizeObserver = MockResizeObserver;
  (dom.window as unknown as Record<string, unknown>).matchMedia = mockMatchMedia;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      for (const [k, v] of Object.entries(prev)) {
        g[k] = v;
      }
      dom.window.close();
    },
  };
}

function makeAuthValue(user: User | null = null) {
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

describe('PublicLayout cross-shell explorers navigation', () => {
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

  async function renderPublicLayout() {
    env = setupDom();
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/rates']}>
          <MotionPreferenceProvider>
            <AuthContext.Provider value={makeAuthValue(null)}>
              <Routes>
                <Route element={<PublicLayout />}>
                  <Route path="/rates" element={<div>Rates Calculator Content</div>} />
                  <Route path="/app/*" element={<div>App Explorer</div>} />
                </Route>
              </Routes>
            </AuthContext.Provider>
          </MotionPreferenceProvider>
        </MemoryRouter>,
      );
    });

    return env;
  }

  it('exposes all five public explorers in desktop header dropdown and closes on Escape', async () => {
    const { dom, container } = await renderPublicLayout();

    const trigger = container.querySelector('button[aria-controls="public-explorers-menu"]') as HTMLButtonElement | null;
    assert.ok(trigger, 'expected desktop Explorers menu trigger button');
    assert.equal(trigger.getAttribute('aria-expanded'), 'false');

    await act(async () => {
      trigger.click();
    });

    assert.equal(trigger.getAttribute('aria-expanded'), 'true');
    const menu = container.querySelector('#public-explorers-menu');
    assert.ok(menu, 'expected Explorers dropdown menu to open');

    const menuHrefs = Array.from(menu.querySelectorAll('a')).map((a) => a.getAttribute('href'));
    for (const expectedPath of EXPECTED_EXPLORER_PATHS) {
      assert.ok(
        menuHrefs.includes(expectedPath),
        `desktop Explorers menu must link to ${expectedPath}`,
      );
    }

    await act(async () => {
      dom.window.document.dispatchEvent(
        new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
    });

    assert.equal(trigger.getAttribute('aria-expanded'), 'false');
    assert.equal(container.querySelector('#public-explorers-menu'), null);
    assert.equal(dom.window.document.activeElement, trigger);
  });

  it('exposes all five public explorers in the mobile drawer Explorers group', async () => {
    const { container } = await renderPublicLayout();

    const mobileBtn = container.querySelector('button[aria-controls="public-mobile-nav"]') as HTMLButtonElement | null;
    assert.ok(mobileBtn, 'expected mobile menu toggle button');

    await act(async () => {
      mobileBtn.click();
    });

    const mobileNav = container.querySelector('#public-mobile-nav');
    assert.ok(mobileNav, 'expected mobile drawer to open');
    const explorersGroup = mobileNav.querySelector('[role="group"][aria-label="Explorers"]');
    assert.ok(explorersGroup, 'expected grouped Explorers section in mobile drawer');

    const mobileHrefs = Array.from(explorersGroup.querySelectorAll('a')).map((a) =>
      a.getAttribute('href'),
    );
    for (const expectedPath of EXPECTED_EXPLORER_PATHS) {
      assert.ok(
        mobileHrefs.includes(expectedPath),
        `mobile drawer Explorers section must link to ${expectedPath}`,
      );
    }
  });

  it('exposes all five public explorers in the grouped footer Explorers column', async () => {
    const { container } = await renderPublicLayout();

    const footer = container.querySelector('footer');
    assert.ok(footer, 'expected footer element');
    const footerExplorers = footer.querySelector('[role="group"][aria-label="Explorers"]');
    assert.ok(footerExplorers, 'expected grouped Explorers column in footer');

    const footerHrefs = Array.from(footerExplorers.querySelectorAll('a')).map((a) =>
      a.getAttribute('href'),
    );
    for (const expectedPath of EXPECTED_EXPLORER_PATHS) {
      assert.ok(
        footerHrefs.includes(expectedPath),
        `footer Explorers column must link to ${expectedPath}`,
      );
    }
  });
});
