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
 *   - 2026-12-31: Updated expectations for readiness-gated /app/services/arrears
 *     (hidden by default, visible when municipalArrearsReady is true) and added
 *     eager-bundle import guard for PublicLayout.tsx.
 *   - 2026-12-31: Added unit tests verifying desktop Sign In, desktop Get Started, and mobile
 *     Sign In links preserve returnTo + state.from on public tool routes, omit returnTo on /,
 *     and preserve location.search + location.state on /sign-in and /sign-up.
 *   - 2026-12-30: Created unit tests for PublicLayout Explorers menu, mobile drawer, and footer.
 *
 * AI AGENT NOTES:
 *   - Keep tests self-contained without network or Firebase emulator requirements.
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import type { User } from 'firebase/auth';
import { PublicLayout, type PublicLayoutProps } from '../PublicLayout';
import { AuthContext } from '@/contexts/AuthContext';
import { MotionPreferenceProvider } from '@/contexts/MotionPreferenceContext';
import { PublicParcelProvider, PUBLIC_PARCEL_STORAGE_KEY } from '@/contexts/PublicParcelContext';

const EXPECTED_READY_EXPLORER_PATHS = [
  '/app/heritage',
  '/app/suburbs',
  '/app/services/billing',
  '/app/services/valuations',
] as const;

const GATED_ARREARS_PATH = '/app/services/arrears';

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

  async function renderPublicLayout(
    initialEntry: string | { pathname: string; search?: string; hash?: string; state?: unknown } = '/rates',
    onLocationChange?: (loc: ReturnType<typeof useLocation>) => void,
    props: PublicLayoutProps = {},
  ) {
    env = setupDom();
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    const LocationSpy: React.FC = () => {
      const loc = useLocation();
      onLocationChange?.(loc);
      return null;
    };

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={[initialEntry]}>
          <MotionPreferenceProvider>
            <AuthContext.Provider value={makeAuthValue(null)}>
              <LocationSpy />
              <Routes>
                <Route element={<PublicLayout {...props} />}>
                  <Route path="/" element={<div>Landing Content</div>} />
                  <Route path="/rates" element={<div>Rates Calculator Content</div>} />
                  <Route path="/second-dwelling" element={<div>Second Dwelling Content</div>} />
                  <Route path="/str-screener" element={<div>STR Screener Content</div>} />
                  <Route path="/sign-in" element={<div>Sign In Content</div>} />
                  <Route path="/sign-up" element={<div>Sign Up Content</div>} />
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

  it('exposes the four live public explorers and hides /app/services/arrears in desktop dropdown, closing on Escape', async () => {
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
    for (const expectedPath of EXPECTED_READY_EXPLORER_PATHS) {
      assert.ok(
        menuHrefs.includes(expectedPath),
        `desktop Explorers menu must link to ${expectedPath}`,
      );
    }
    assert.ok(
      !menuHrefs.includes(GATED_ARREARS_PATH),
      'desktop Explorers menu must omit /app/services/arrears by default',
    );

    await act(async () => {
      dom.window.document.dispatchEvent(
        new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
    });

    assert.equal(trigger.getAttribute('aria-expanded'), 'false');
    assert.equal(container.querySelector('#public-explorers-menu'), null);
    assert.equal(dom.window.document.activeElement, trigger);
  });

  it('exposes the four live public explorers and hides /app/services/arrears in the mobile drawer Explorers group', async () => {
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
    for (const expectedPath of EXPECTED_READY_EXPLORER_PATHS) {
      assert.ok(
        mobileHrefs.includes(expectedPath),
        `mobile drawer Explorers section must link to ${expectedPath}`,
      );
    }
    assert.ok(
      !mobileHrefs.includes(GATED_ARREARS_PATH),
      'mobile drawer Explorers section must omit /app/services/arrears by default',
    );
  });

  it('exposes the four live public explorers and hides /app/services/arrears in the grouped footer Explorers column', async () => {
    const { container } = await renderPublicLayout();

    const footer = container.querySelector('footer');
    assert.ok(footer, 'expected footer element');
    const footerExplorers = footer.querySelector('[role="group"][aria-label="Explorers"]');
    assert.ok(footerExplorers, 'expected grouped Explorers column in footer');

    const footerHrefs = Array.from(footerExplorers.querySelectorAll('a')).map((a) =>
      a.getAttribute('href'),
    );
    for (const expectedPath of EXPECTED_READY_EXPLORER_PATHS) {
      assert.ok(
        footerHrefs.includes(expectedPath),
        `footer Explorers column must link to ${expectedPath}`,
      );
    }
    assert.ok(
      !footerHrefs.includes(GATED_ARREARS_PATH),
      'footer Explorers column must omit /app/services/arrears by default',
    );
  });

  it('displays /app/services/arrears across desktop dropdown, mobile drawer, and footer when municipalArrearsReady is true', async () => {
    const { container } = await renderPublicLayout('/rates', undefined, {
      municipalArrearsReady: true,
    });

    // Desktop dropdown
    const trigger = container.querySelector('button[aria-controls="public-explorers-menu"]') as HTMLButtonElement | null;
    assert.ok(trigger, 'expected desktop Explorers menu trigger button');
    await act(async () => {
      trigger.click();
    });
    const menu = container.querySelector('#public-explorers-menu');
    assert.ok(menu, 'expected desktop Explorers menu to open');
    const menuHrefs = Array.from(menu.querySelectorAll('a')).map((a) => a.getAttribute('href'));
    assert.ok(
      menuHrefs.includes(GATED_ARREARS_PATH),
      'desktop Explorers menu must include /app/services/arrears when municipalArrearsReady is true',
    );

    // Mobile drawer
    const mobileBtn = container.querySelector('button[aria-controls="public-mobile-nav"]') as HTMLButtonElement | null;
    assert.ok(mobileBtn, 'expected mobile menu toggle button');
    await act(async () => {
      mobileBtn.click();
    });
    const mobileExplorers = container.querySelector('#public-mobile-nav [role="group"][aria-label="Explorers"]');
    assert.ok(mobileExplorers, 'expected grouped Explorers section in mobile drawer');
    const mobileHrefs = Array.from(mobileExplorers.querySelectorAll('a')).map((a) =>
      a.getAttribute('href'),
    );
    assert.ok(
      mobileHrefs.includes(GATED_ARREARS_PATH),
      'mobile drawer must include /app/services/arrears when municipalArrearsReady is true',
    );

    // Footer
    const footerExplorers = container.querySelector('footer [role="group"][aria-label="Explorers"]');
    assert.ok(footerExplorers, 'expected grouped Explorers column in footer');
    const footerHrefs = Array.from(footerExplorers.querySelectorAll('a')).map((a) =>
      a.getAttribute('href'),
    );
    assert.ok(
      footerHrefs.includes(GATED_ARREARS_PATH),
      'footer Explorers column must include /app/services/arrears when municipalArrearsReady is true',
    );
  });

  it('keeps PublicLayout decoupled from routeManifest and mapLayerRegistry', () => {
    const publicLayoutSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/layouts/PublicLayout.tsx'),
      'utf8',
    );
    assert.ok(
      !/from\s+['"][^'"]*routeManifest['"]/.test(publicLayoutSource),
      'PublicLayout.tsx must not import routeManifest.ts',
    );
    assert.ok(
      !/from\s+['"][^'"]*mapLayerRegistry['"]/.test(publicLayoutSource),
      'PublicLayout.tsx must not import mapLayerRegistry.ts',
    );
  });

  it('encodes returnTo and forwards state.from on desktop Sign In, Get Started, and mobile Sign In from public tool routes', async () => {
    let latestLocation: ReturnType<typeof useLocation> | null = null;
    const { container } = await renderPublicLayout('/rates?value=2500000', (loc) => {
      latestLocation = loc;
    });

    const header = container.querySelector('header')!;
    const desktopSignIn = Array.from(header.querySelectorAll('a')).find(
      (a) => a.textContent?.trim() === 'Sign In',
    ) as HTMLAnchorElement | undefined;
    const desktopGetStarted = Array.from(header.querySelectorAll('a')).find(
      (a) => a.textContent?.trim() === 'Get Started',
    ) as HTMLAnchorElement | undefined;

    assert.ok(desktopSignIn, 'expected desktop Sign In link');
    assert.ok(desktopGetStarted, 'expected desktop Get Started link');
    assert.equal(
      desktopSignIn.getAttribute('href'),
      '/sign-in?returnTo=%2Frates%3Fvalue%3D2500000',
    );
    assert.equal(
      desktopGetStarted.getAttribute('href'),
      '/sign-up?returnTo=%2Frates%3Fvalue%3D2500000',
    );

    const mobileBtn = container.querySelector('button[aria-controls="public-mobile-nav"]') as HTMLButtonElement;
    await act(async () => {
      mobileBtn.click();
    });
    const mobileNav = container.querySelector('#public-mobile-nav')!;
    const mobileSignIn = Array.from(mobileNav.querySelectorAll('a')).find(
      (a) => a.textContent?.trim() === 'Sign In',
    ) as HTMLAnchorElement | undefined;
    assert.ok(mobileSignIn, 'expected mobile Sign In link');
    assert.equal(
      mobileSignIn.getAttribute('href'),
      '/sign-in?returnTo=%2Frates%3Fvalue%3D2500000',
    );

    await act(async () => {
      mobileSignIn.click();
    });

    assert.equal(latestLocation?.pathname, '/sign-in');
    assert.equal(latestLocation?.search, '?returnTo=%2Frates%3Fvalue%3D2500000');
    const stateFrom = (latestLocation?.state as { from?: { pathname?: string; search?: string } } | null)?.from;
    assert.equal(stateFrom?.pathname, '/rates');
    assert.equal(stateFrom?.search, '?value=2500000');
  });

  it('omits returnTo and state.from on bare landing route / so auth lands on /app/map', async () => {
    let latestLocation: ReturnType<typeof useLocation> | null = null;
    const { container } = await renderPublicLayout('/', (loc) => {
      latestLocation = loc;
    });

    const header = container.querySelector('header')!;
    const desktopSignIn = Array.from(header.querySelectorAll('a')).find(
      (a) => a.textContent?.trim() === 'Sign In',
    ) as HTMLAnchorElement | undefined;
    const desktopGetStarted = Array.from(header.querySelectorAll('a')).find(
      (a) => a.textContent?.trim() === 'Get Started',
    ) as HTMLAnchorElement | undefined;

    assert.equal(desktopSignIn?.getAttribute('href'), '/sign-in');
    assert.equal(desktopGetStarted?.getAttribute('href'), '/sign-up');

    await act(async () => {
      desktopSignIn!.click();
    });

    assert.equal(latestLocation?.pathname, '/sign-in');
    assert.equal(latestLocation?.search, '');
    assert.equal(latestLocation?.state, null);
  });

  it('preserves existing location.search and location.state when switching between /sign-in and /sign-up in header', async () => {
    let latestLocation: ReturnType<typeof useLocation> | null = null;
    const preservedState = {
      from: {
        pathname: '/app/planning',
        search: '',
        hash: '',
        state: { selectedErf: { id: 'erf-1029', erfNumber: '1029' } },
      },
    };
    const { container } = await renderPublicLayout(
      {
        pathname: '/sign-in',
        search: '?returnTo=%2Fapp%2Fplanning',
        state: preservedState,
      },
      (loc) => {
        latestLocation = loc;
      },
    );

    const header = container.querySelector('header')!;
    const desktopGetStarted = Array.from(header.querySelectorAll('a')).find(
      (a) => a.textContent?.trim() === 'Get Started',
    ) as HTMLAnchorElement | undefined;

    assert.equal(
      desktopGetStarted?.getAttribute('href'),
      '/sign-up?returnTo=%2Fapp%2Fplanning',
    );

    await act(async () => {
      desktopGetStarted!.click();
    });

    assert.equal(latestLocation?.pathname, '/sign-up');
    assert.equal(latestLocation?.search, '?returnTo=%2Fapp%2Fplanning');
    assert.deepEqual(latestLocation?.state, preservedState);
  });

  it('forwards active PublicParcelContext parameters into PublicLayout tool links for newly wired screeners', async () => {
    env = setupDom();
    env.dom.window.sessionStorage.setItem(
      PUBLIC_PARCEL_STORAGE_KEY,
      JSON.stringify({
        erf: '4567',
        suburb: 'WOODSTOCK',
        zoning: 'GB1',
        extentM2: 650,
      }),
    );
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
              <PublicParcelProvider>
                <Routes>
                  <Route element={<PublicLayout />}>
                    <Route path="/rates" element={<div>Rates Content</div>} />
                  </Route>
                </Routes>
              </PublicParcelProvider>
            </AuthContext.Provider>
          </MotionPreferenceProvider>
        </MemoryRouter>,
      );
    });

    const footerHrefs = Array.from(env.container.querySelectorAll('footer a')).map(
      (a) => a.getAttribute('href') ?? '',
    );

    assert.ok(
      footerHrefs.some((h) => h.startsWith('/semigration-screener?') && h.includes('erf=4567')),
      `Expected /semigration-screener footer link to preserve active parcel, got: ${footerHrefs.join(', ')}`,
    );
    assert.ok(
      footerHrefs.some((h) => h.startsWith('/inclusionary-housing?') && h.includes('erf=4567')),
      `Expected /inclusionary-housing footer link to preserve active parcel`,
    );
    assert.ok(
      footerHrefs.some((h) => h.startsWith('/liquor-screener?') && h.includes('erf=4567')),
      `Expected /liquor-screener footer link to preserve active parcel`,
    );
  });
});
