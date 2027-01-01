/**
 * ============================================================
 * FILE: src/layouts/__tests__/AppLayout.guest.unit.test.tsx
 * PURPOSE:
 *   Component unit tests for AppLayout guest vs authenticated header chrome.
 *   Verifies that unauthenticated visitors see Sign in and Create account
 *   CTAs with return-path state, do not see the watchlist bell or signed-in
 *   avatar dropdown, and that authenticated users keep their full account menu.
 *
 * RESPONSIBILITIES:
 *   - Verify guest header renders Sign in (/sign-in) and Create account (/sign-up)
 *   - Verify guest header hides watchlist bell and account menu trigger
 *   - Verify clicking Sign in / Create account navigates with state.from
 *   - Verify authenticated header preserves watchlist bell and account dropdown
 *   - Verify auth loading state (!isAuthReady) does not flash guest CTAs
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite for src/layouts/AppLayout.tsx. Runs under `npm run test:unit`
 *   using node:test + jsdom + react-dom/client without live Firebase calls.
 *
 * KEY ELEMENTS:
 *   - renderAppLayout harness with MemoryRouter + mock Auth/Profile/Theme/Toast providers
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - @/layouts/AppLayout, @/contexts/AuthContext, @/contexts/useProfile
 *
 * DATA FLOW:
 *   Input: synthetic AuthContext / ProfileContext states
 *   Output: DOM assertions on rendered header links, buttons, and router state
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Added unit tests for the Radix Sheet workspace navigation drawer
 *     (header button & capewise:open-workspace-menu triggers, fixed z-drawer overlay,
 *     aria-modal="true", backdrop/Escape/close-button/route-change dismissal, and
 *     non-map desktop breakpoint auto-close).
 *   - 2026-12-29: Expose MutationObserver, Element, SVGElement, EventTarget, and
 *     NodeFilter on globalThis in setupDom() for Radix UI primitive compatibility.
 *   - 2026-12-21: Created to cover guest header CTA replacement and auth gating.
 *
 * AI AGENT NOTES:
 *   - Keep tests self-contained without network or Firebase emulator requirements.
 * ============================================================
 */

import { describe, it, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router';
import type { User } from 'firebase/auth';
import { terminate } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { AuthContext } from '@/contexts/AuthContext';
import { ProfileContext, type ProfileContextValue } from '@/contexts/useProfile';
import { ThemeProvider } from '@/contexts/ThemeContext';
import { ImpersonationProvider } from '@/contexts/ImpersonationContext';
import { ConnectionHealthProvider } from '@/contexts/ConnectionHealthContext';
import { CompareProvider } from '@/contexts/CompareContext';
import { WorkspaceContext } from '@/contexts/WorkspaceContext';
import { useToast } from '@/components/ui/useToast';

interface DomEnv {
  container: HTMLElement;
  fetchUrls: string[];
  healthIdleIds: number[];
  flushIdleCallbacks: () => Promise<void>;
  setDesktopBreakpoint: (matches: boolean) => void;
  cleanup: () => void;
}

function setupDom(url = 'http://localhost/app/map', initialDesktop = false): DomEnv {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url });
  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    localStorage: g.localStorage,
    navigator: g.navigator,
    matchMedia: g.matchMedia,
    HTMLElement: g.HTMLElement,
    Element: g.Element,
    Node: g.Node,
    SVGElement: g.SVGElement,
    EventTarget: g.EventTarget,
    NodeFilter: g.NodeFilter,
    DocumentFragment: g.DocumentFragment,
    MutationObserver: g.MutationObserver,
    Event: g.Event,
    MouseEvent: g.MouseEvent,
    PointerEvent: g.PointerEvent,
    KeyboardEvent: g.KeyboardEvent,
    CustomEvent: g.CustomEvent,
    getComputedStyle: g.getComputedStyle,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    fetch: g.fetch,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  let desktopMatches = initialDesktop;
  const desktopListeners = new Set<(event: MediaQueryListEvent) => void>();
  const fetchUrls: string[] = [];
  const healthIdleIds: number[] = [];
  const pendingIdle = new Map<number, () => void>();
  let nextIdleId = 1;

  (dom.window as unknown as Record<string, unknown>).requestIdleCallback = (
    cb: () => void,
    opts?: { timeout?: number }
  ) => {
    const id = nextIdleId++;
    if (opts?.timeout === 8000) {
      healthIdleIds.push(id);
    }
    pendingIdle.set(id, cb);
    return id;
  };
  (dom.window as unknown as Record<string, unknown>).cancelIdleCallback = (id: number) => {
    pendingIdle.delete(id);
  };

  Object.defineProperty(dom.window, 'matchMedia', {
    writable: true,
    value: (query: string) => {
      const isDesktopQuery = query === '(min-width: 768px)';
      return {
        get matches() {
          return isDesktopQuery ? desktopMatches : false;
        },
        media: query,
        onchange: null,
        addEventListener: (_type: string, fn: (event: MediaQueryListEvent) => void) => {
          if (isDesktopQuery) desktopListeners.add(fn);
        },
        removeEventListener: (_type: string, fn: (event: MediaQueryListEvent) => void) => {
          if (isDesktopQuery) desktopListeners.delete(fn);
        },
        dispatchEvent: () => false,
      };
    },
  });

  if (typeof (dom.window as unknown as Record<string, unknown>).PointerEvent === 'undefined') {
    (dom.window as unknown as Record<string, unknown>).PointerEvent = dom.window.MouseEvent;
  }

  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  Object.defineProperty(g, 'navigator', { value: dom.window.navigator, configurable: true, writable: true });
  g.matchMedia = dom.window.matchMedia;
  g.HTMLElement = dom.window.HTMLElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.SVGElement = dom.window.SVGElement;
  g.EventTarget = dom.window.EventTarget;
  g.NodeFilter = dom.window.NodeFilter;
  g.DocumentFragment = dom.window.DocumentFragment;
  g.MutationObserver = dom.window.MutationObserver;
  g.Event = dom.window.Event;
  g.MouseEvent = dom.window.MouseEvent;
  g.PointerEvent = (dom.window as unknown as Record<string, unknown>).PointerEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.CustomEvent = dom.window.CustomEvent;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.fetch = async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    fetchUrls.push(url);
    return new Response(JSON.stringify({ status: 'ok' }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const container = dom.window.document.getElementById('root')!;
  return {
    container,
    fetchUrls,
    healthIdleIds,
    flushIdleCallbacks: async () => {
      const callbacks = Array.from(pendingIdle.values());
      pendingIdle.clear();
      await act(async () => {
        for (const cb of callbacks) {
          cb();
        }
        await new Promise((resolve) => setTimeout(resolve, 25));
      });
    },
    setDesktopBreakpoint: (matches: boolean) => {
      desktopMatches = matches;
      const evt = { matches, media: '(min-width: 768px)' } as MediaQueryListEvent;
      for (const listener of Array.from(desktopListeners)) {
        listener(evt);
      }
    },
    cleanup: () => {
      desktopListeners.clear();
      g.window = prev.window;
      g.document = prev.document;
      g.localStorage = prev.localStorage;
      Object.defineProperty(g, 'navigator', { value: prev.navigator, configurable: true, writable: true });
      g.matchMedia = prev.matchMedia;
      g.HTMLElement = prev.HTMLElement;
      g.Element = prev.Element;
      g.Node = prev.Node;
      g.SVGElement = prev.SVGElement;
      g.EventTarget = prev.EventTarget;
      g.NodeFilter = prev.NodeFilter;
      g.DocumentFragment = prev.DocumentFragment;
      g.MutationObserver = prev.MutationObserver;
      g.Event = prev.Event;
      g.MouseEvent = prev.MouseEvent;
      g.PointerEvent = prev.PointerEvent;
      g.KeyboardEvent = prev.KeyboardEvent;
      g.CustomEvent = prev.CustomEvent;
      g.getComputedStyle = prev.getComputedStyle;
      g.requestAnimationFrame = prev.requestAnimationFrame;
      g.cancelAnimationFrame = prev.cancelAnimationFrame;
      g.fetch = prev.fetch;
      g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
      dom.window.close();
    },
  };
}

function makeAuthValue(overrides: { user?: User | null; isAuthReady?: boolean } = {}) {
  return {
    user: overrides.user ?? null,
    claims: null,
    loading: false,
    isAuthReady: overrides.isAuthReady ?? true,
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

function makeProfileValue(overrides: Partial<ProfileContextValue> = {}): ProfileContextValue {
  return {
    profile: null,
    loading: false,
    error: null,
    updateProfile: async () => {},
    isAdmin: false,
    isSuperAdmin: false,
    isTenantAdmin: false,
    browseMode: 'general',
    toggleBrowseMode: () => {},
    setBrowseMode: () => {},
    ...overrides,
  };
}

describe('AppLayout guest and authenticated header CTAs', () => {
  after(async () => {
    await terminate(db);
  });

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

  async function renderLayout(options: {
    user?: User | null;
    isAuthReady?: boolean;
    initialPath?: string;
    initialDesktop?: boolean;
    onRouteChange?: (loc: { pathname: string; state: unknown }) => void;
    onNavigateReady?: (navigate: (to: string) => void) => void;
  } = {}) {
    env = setupDom(`http://localhost${options.initialPath ?? '/app/map'}`, options.initialDesktop ?? false);
    const [{ createRoot }, { AppLayout }] = await Promise.all([
      import('react-dom/client'),
      import('../AppLayout'),
    ]);
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    const LocationProbe = () => {
      const loc = useLocation();
      options.onRouteChange?.({ pathname: loc.pathname, state: loc.state });
      return <div data-testid="route-probe">{loc.pathname}</div>;
    };

    const NavigateBridge = ({ label }: { label: string }) => {
      const nav = useNavigate();
      options.onNavigateReady?.((to: string) => nav(to));
      return <div>{label}</div>;
    };

    const ToastProbe = () => {
      const { toasts } = useToast();
      return (
        <div data-testid="toast-probe">
          {toasts.map((t) => (
            <div key={t.id} data-toast-title={String(t.title ?? '')}>
              {t.title} — {t.description}
            </div>
          ))}
        </div>
      );
    };

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={[options.initialPath ?? '/app/map']}>
          <AuthContext.Provider value={makeAuthValue({ user: options.user, isAuthReady: options.isAuthReady })}>
            <ProfileContext.Provider value={makeProfileValue()}>
              <ThemeProvider>
                <ImpersonationProvider>
                  <WorkspaceContext.Provider
                    value={{
                      activeProject: null,
                      setActiveProjectId: () => {},
                      isLoading: false,
                      exportProjectGeoJSON: () => {},
                      activeTenantId: null,
                      setActiveTenantId: () => {},
                      updateProject: async () => {},
                    }}
                  >
                  <ConnectionHealthProvider>
                    <CompareProvider>
                      <ToastProbe />
                      <Routes>
                        <Route path="/app" element={<AppLayout />}>
                          <Route path="map" element={<NavigateBridge label="Map Child" />} />
                          <Route path="deals" element={<NavigateBridge label="Deals Child" />} />
                        </Route>
                        <Route element={<AppLayout />}>
                          <Route path="/rates" element={<NavigateBridge label="Rates Calculator" />} />
                          <Route path="/verify" element={<NavigateBridge label="Verify Certificate" />} />
                        </Route>
                        <Route path="/sign-in" element={<LocationProbe />} />
                        <Route path="/sign-up" element={<LocationProbe />} />
                      </Routes>
                    </CompareProvider>
                  </ConnectionHealthProvider>
                  </WorkspaceContext.Provider>
                </ImpersonationProvider>
              </ThemeProvider>
            </ProfileContext.Provider>
          </AuthContext.Provider>
        </MemoryRouter>
      );
    });

    return env.container;
  }

  it('renders Sign in and Create account CTAs for guests and hides watchlist bell and account menu', async () => {
    const container = await renderLayout({ user: null, isAuthReady: true });

    const links = Array.from(container.querySelectorAll('header a'));
    const signInLink = links.find((a) => a.textContent?.trim() === 'Sign in');
    const createAccountLink = links.find((a) => a.textContent?.trim() === 'Create account');

    assert.ok(signInLink, 'expected Sign in link in guest header');
    assert.ok(createAccountLink, 'expected Create account link in guest header');
    assert.equal(signInLink.getAttribute('href'), '/sign-in');
    assert.equal(createAccountLink.getAttribute('href'), '/sign-up');

    assert.equal(
      container.querySelector('button[aria-label="Open account menu"]'),
      null,
      'guest header should not render signed-in account menu trigger'
    );
    assert.equal(
      container.querySelector('button[title="Watchlist alerts"]'),
      null,
      'guest header should hide watchlist bell'
    );
  });

  it('passes return location state when guest clicks Sign in or Create account', async () => {
    let captured: { pathname: string; state: unknown } | null = null;
    const container = await renderLayout({
      user: null,
      isAuthReady: true,
      initialPath: '/app/map?erf=123',
      onRouteChange: (loc) => {
        captured = loc;
      },
    });

    const signInLink = Array.from(container.querySelectorAll('header a')).find(
      (a) => a.textContent?.trim() === 'Sign in'
    ) as HTMLAnchorElement | undefined;
    assert.ok(signInLink);

    await act(async () => {
      signInLink.click();
    });

    assert.ok(captured, 'expected navigation to /sign-in');
    assert.equal((captured as { pathname: string }).pathname, '/sign-in');
    const from = ((captured as { state: { from?: { pathname: string; search: string } } }).state)?.from;
    assert.equal(from?.pathname, '/app/map');
    assert.equal(from?.search, '?erf=123');
  });

  it('preserves watchlist bell and account dropdown for authenticated users', async () => {
    const mockUser = {
      uid: 'u-1',
      displayName: 'Naledi Khumalo',
      email: 'naledi@capewise.test',
      photoURL: null,
    } as unknown as User;

    const container = await renderLayout({ user: mockUser, isAuthReady: true });

    const accountBtn = container.querySelector('button[aria-label="Open account menu"]');
    const bellBtn = container.querySelector('button[title="Watchlist alerts"]');
    assert.ok(accountBtn, 'authenticated header should render account menu button');
    assert.ok(bellBtn, 'authenticated header should render watchlist bell');

    const headerLinks = Array.from(container.querySelectorAll('header a'));
    assert.equal(
      headerLinks.find((a) => a.textContent?.trim() === 'Sign in'),
      undefined,
      'authenticated header should not show guest Sign in CTA'
    );
  });

  it('does not flash guest CTAs while auth is still initializing', async () => {
    const container = await renderLayout({ user: null, isAuthReady: false });
    assert.equal(container.querySelector('header'), null, 'header should not render before isAuthReady');
    assert.ok(container.textContent?.includes('CAPEWISE'));
  });

  it('enforces 44px mobile search trigger and width-budgeted header classes in guest and authenticated modes', async () => {
    const mockUser = {
      uid: 'u-mobile-1',
      displayName: 'Naledi Khumalo',
      email: 'naledi@capewise.test',
      photoURL: null,
    } as unknown as User;

    for (const user of [null, mockUser]) {
      const container = await renderLayout({ user, isAuthReady: true });
      const header = container.querySelector('header');
      assert.ok(header, 'expected header element');
      assert.ok(header.className.includes('px-2'), 'header should tighten mobile horizontal padding to px-2');
      assert.ok(header.className.includes('gap-1.5'), 'header should tighten mobile gap to gap-1.5');

      const brandLink = container.querySelector('header a[aria-label="CapeWise GIS — go to map"]');
      assert.ok(brandLink, 'expected brand link');
      assert.ok(brandLink.className.includes('min-w-[44px]'), 'brand link must enforce min-w-[44px]');
      assert.ok(brandLink.className.includes('min-h-[44px]'), 'brand link must enforce min-h-[44px]');
      const brandLabel = brandLink.querySelector('span');
      assert.ok(brandLabel?.className.includes('hidden sm:inline'), 'brand text should hide below sm:');

      const menuBtn = container.querySelector('header button[aria-label="Open workspace navigation"]');
      assert.ok(menuBtn, 'expected mobile menu button');
      assert.ok(menuBtn.className.includes('shrink-0'), 'mobile menu button must be shrink-0');

      const searchBtn = container.querySelector(
        'header button[aria-label="Search pages, address, erf, AI spatial query, layers"]'
      );
      assert.ok(searchBtn, 'expected OmniSearchPalette trigger button');
      assert.ok(searchBtn.className.includes('min-w-[44px]'), 'search trigger must enforce min-w-[44px]');
      assert.ok(searchBtn.className.includes('min-h-[44px]'), 'search trigger must enforce min-h-[44px]');
      assert.ok(searchBtn.className.includes('shrink-0'), 'search trigger must be shrink-0');

      const searchWrapper = searchBtn.parentElement;
      assert.ok(searchWrapper?.className.includes('w-auto sm:w-full'), 'search wrapper should use w-auto sm:w-full');
      assert.ok(searchWrapper?.className.includes('p-0 sm:px-3'), 'search wrapper should remove mobile padding');

      const placeholder = searchBtn.querySelector('span');
      assert.ok(placeholder?.className.includes('hidden sm:inline'), 'search placeholder should hide below sm:');

      const kbdWrapper = searchWrapper?.querySelector('kbd')?.parentElement;
      assert.ok(kbdWrapper?.className.includes('hidden sm:flex'), 'kbd wrapper should hide below sm:');

      if (unmountRoot) {
        await unmountRoot();
        unmountRoot = null;
      }
      if (env) {
        env.cleanup();
        env = null;
      }
    }
  });

  it('omits select-none on the workspace scroll container so route content remains selectable', async () => {
    const container = await renderLayout({ user: null, isAuthReady: true });

    const scrollContainer = container.querySelector('[data-scroll-padding-container="true"]');
    assert.ok(scrollContainer, 'expected workspace scroll container with data-scroll-padding-container="true"');
    const scrollClasses = scrollContainer.className.split(/\s+/);
    assert.equal(
      scrollClasses.includes('select-none'),
      false,
      'workspace scroll container must not apply select-none'
    );

    const connectivityPill = container.querySelector('header button[title="Click to re-check geospatial gateways"]');
    assert.ok(connectivityPill, 'expected interactive connectivity pill in header');
    assert.ok(
      connectivityPill.className.split(/\s+/).includes('select-none'),
      'interactive header connectivity pill should retain select-none'
    );
  });

  it('opens the Sheet workspace navigation drawer via header menu button with fixed z-drawer overlay and modal semantics, and dismisses via close button', async () => {
    const container = await renderLayout({ user: null, isAuthReady: true, initialPath: '/app/map' });

    assert.equal(document.querySelector('[role="dialog"]'), null, 'drawer should start closed');

    const menuBtn = container.querySelector('header button[aria-label="Open workspace navigation"]') as HTMLButtonElement | null;
    assert.ok(menuBtn, 'expected header workspace menu trigger');

    await act(async () => {
      menuBtn.click();
    });

    const dialog = document.querySelector('[role="dialog"]');
    assert.ok(dialog, 'expected portaled Radix Sheet dialog when opened');
    assert.equal(dialog.getAttribute('aria-modal'), 'true', 'Sheet dialog must set aria-modal="true"');
    assert.ok(dialog.textContent?.includes('CAPEWISE PORTAL'), 'drawer should render CAPEWISE PORTAL title');

    const dialogClasses = dialog.className.split(/\s+/);
    assert.ok(dialogClasses.includes('fixed'), 'SheetContent must be fixed');
    assert.ok(dialogClasses.includes('z-drawer'), 'SheetContent must use z-drawer');
    assert.ok(dialogClasses.includes('w-72'), 'SheetContent must preserve w-72 width');

    const overlay = Array.from(document.body.querySelectorAll('[data-state="open"]')).find(
      (el) => el !== dialog && el.className.split(/\s+/).includes('inset-0')
    );
    assert.ok(overlay, 'expected portaled SheetOverlay backdrop');
    const overlayClasses = overlay.className.split(/\s+/);
    assert.ok(overlayClasses.includes('fixed'), 'SheetOverlay must be fixed');
    assert.ok(overlayClasses.includes('inset-0'), 'SheetOverlay must cover inset-0');
    assert.ok(overlayClasses.includes('z-drawer'), 'SheetOverlay must use z-drawer');

    const closeBtn = dialog.querySelector('button[aria-label="Close workspace navigation"]') as HTMLButtonElement | null;
    assert.ok(closeBtn, 'expected 44px close button inside SheetClose');

    await act(async () => {
      closeBtn.click();
    });

    assert.equal(document.querySelector('[role="dialog"]'), null, 'close button should dismiss the drawer');
  });

  it('opens via capewise:open-workspace-menu and dismisses on Escape, backdrop click, and route navigation', async () => {
    let triggerNavigate: ((to: string) => void) | null = null;
    await renderLayout({
      user: null,
      isAuthReady: true,
      initialPath: '/app/map',
      onNavigateReady: (nav) => {
        triggerNavigate = nav;
      },
    });

    // 1. Open via custom event and dismiss with Escape
    await act(async () => {
      window.dispatchEvent(new CustomEvent('capewise:open-workspace-menu'));
    });
    const dialogAfterEvent = document.querySelector('[role="dialog"]');
    assert.ok(dialogAfterEvent, 'capewise:open-workspace-menu should open the Sheet drawer');
    assert.equal(dialogAfterEvent.getAttribute('aria-modal'), 'true');

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    assert.equal(document.querySelector('[role="dialog"]'), null, 'Escape key should dismiss the Sheet drawer');

    // 2. Re-open and dismiss by clicking the backdrop overlay
    await act(async () => {
      window.dispatchEvent(new CustomEvent('capewise:open-workspace-menu'));
    });
    const dialogBeforeBackdrop = document.querySelector('[role="dialog"]');
    assert.ok(dialogBeforeBackdrop, 'expected drawer to re-open');
    const overlay = Array.from(document.body.querySelectorAll('[data-state="open"]')).find(
      (el) => el !== dialogBeforeBackdrop && el.className.split(/\s+/).includes('inset-0')
    );
    assert.ok(overlay, 'expected backdrop overlay for click-outside dismissal');

    await act(async () => {
      overlay.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
      overlay.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });
    assert.equal(document.querySelector('[role="dialog"]'), null, 'backdrop click should dismiss the Sheet drawer');

    // 3. Re-open and dismiss on route navigation
    await act(async () => {
      window.dispatchEvent(new CustomEvent('capewise:open-workspace-menu'));
    });
    assert.ok(document.querySelector('[role="dialog"]'), 'expected drawer open before route change');
    assert.ok(triggerNavigate, 'expected route navigation helper');

    await act(async () => {
      triggerNavigate!('/app/deals');
    });
    assert.equal(document.querySelector('[role="dialog"]'), null, 'route navigation should auto-close the drawer');
  });

  it('auto-closes the drawer on desktop breakpoint transition for non-map routes while keeping it open on map routes', async () => {
    // Non-map route (/app/deals): crossing >= 768px closes the drawer
    await renderLayout({ user: null, isAuthReady: true, initialPath: '/app/deals', initialDesktop: false });

    await act(async () => {
      window.dispatchEvent(new CustomEvent('capewise:open-workspace-menu'));
    });
    assert.ok(document.querySelector('[role="dialog"]'), 'drawer should open on mobile non-map route');

    await act(async () => {
      env!.setDesktopBreakpoint(true);
    });
    assert.equal(
      document.querySelector('[role="dialog"]'),
      null,
      'drawer should auto-close when crossing 768px on non-map routes'
    );

    await unmountRoot!();
    unmountRoot = null;
    env!.cleanup();
    env = null;

    // Map route (/app/map): crossing >= 768px keeps the drawer open
    await renderLayout({ user: null, isAuthReady: true, initialPath: '/app/map', initialDesktop: false });

    await act(async () => {
      window.dispatchEvent(new CustomEvent('capewise:open-workspace-menu'));
    });
    assert.ok(document.querySelector('[role="dialog"]'), 'drawer should open on mobile map route');

    await act(async () => {
      env!.setDesktopBreakpoint(true);
    });
    assert.ok(
      document.querySelector('[role="dialog"]'),
      'drawer should stay open on desktop map routes'
    );
  });

  it('does not schedule connection health probes on anonymous public tool routes (/rates, /verify) and preserves offline browser detection', async () => {
    for (const publicPath of ['/rates', '/verify']) {
      const container = await renderLayout({
        user: null,
        isAuthReady: true,
        initialPath: publicPath,
      });

      await env!.flushIdleCallbacks();

      assert.equal(
        env!.healthIdleIds.length,
        0,
        `anonymous load on ${publicPath} must not schedule automatic connection health probes`
      );
      const healthFetches = env!.fetchUrls.filter(
        (url) => url.includes('f=json') || url.includes('/api/health')
      );
      assert.equal(
        healthFetches.length,
        0,
        `anonymous load on ${publicPath} must trigger zero health fetch calls (got: ${healthFetches.join(', ')})`
      );

      // Browser offline detection via useNetworkStatus() must still work immediately
      const pillBefore = container.querySelector(
        'header button[title="Click to re-check geospatial gateways"]'
      );
      assert.ok(pillBefore?.textContent?.includes('Live sync'), 'pill should start in Live sync when browser is online');

      await act(async () => {
        Object.defineProperty(window.navigator, 'onLine', {
          value: false,
          configurable: true,
        });
        window.dispatchEvent(new Event('offline'));
      });

      const pillOffline = container.querySelector(
        'header button[title="Click to re-check geospatial gateways"]'
      );
      assert.ok(
        pillOffline?.textContent?.includes('Offline'),
        `connectivity pill on ${publicPath} should reflect offline browser state immediately`
      );

      if (unmountRoot) {
        await unmountRoot();
        unmountRoot = null;
      }
      if (env) {
        env.cleanup();
        env = null;
      }
    }
  });

  it('runs checkAllServices() and shows the connectivity status toast when an anonymous guest clicks the connectivity pill on /rates', async () => {
    const container = await renderLayout({
      user: null,
      isAuthReady: true,
      initialPath: '/rates',
    });

    assert.equal(env!.healthIdleIds.length, 0, 'no automatic probe should be scheduled on /rates');
    assert.equal(
      env!.fetchUrls.filter((url) => url.includes('f=json') || url.includes('/api/health')).length,
      0,
      'no health fetches should occur before manual click'
    );

    const pill = container.querySelector(
      'header button[title="Click to re-check geospatial gateways"]'
    ) as HTMLButtonElement | null;
    assert.ok(pill, 'expected connectivity status pill in header');

    await act(async () => {
      pill.click();
      await new Promise((resolve) => setTimeout(resolve, 25));
    });

    assert.equal(
      env!.fetchUrls.some((url) => url.includes('/api/health')),
      true,
      'clicking connectivity pill on /rates must probe /api/health'
    );
    assert.equal(
      env!.fetchUrls.filter((url) => url.includes('f=json')).length,
      2,
      'clicking connectivity pill on /rates must probe both CoCT ?f=json endpoints'
    );

    const toastProbe = container.querySelector('[data-testid="toast-probe"]');
    assert.ok(
      toastProbe?.textContent?.includes('Live sync'),
      'clicking connectivity pill must display the connectivity status toast'
    );
  });

  it('schedules automatic connection health probes on /app/map and for authenticated users on public tool routes', async () => {
    // 1. Auth-required route (/app/map) with user = null still activates consumer
    await renderLayout({ user: null, isAuthReady: true, initialPath: '/app/map' });
    assert.equal(
      env!.healthIdleIds.length,
      1,
      '/app/map must register an active consumer and schedule an idle health check'
    );
    await env!.flushIdleCallbacks();
    assert.equal(
      env!.fetchUrls.some((url) => url.includes('/api/health')),
      true,
      '/app/map idle check must probe /api/health'
    );
    assert.equal(
      env!.fetchUrls.filter((url) => url.includes('f=json')).length,
      2,
      '/app/map idle check must probe CoCT ?f=json endpoints'
    );

    await unmountRoot!();
    unmountRoot = null;
    env!.cleanup();
    env = null;

    // 2. Public tool route (/rates) with authenticated user activates consumer
    const mockUser = {
      uid: 'u-health-1',
      displayName: 'Naledi Khumalo',
      email: 'naledi@capewise.test',
      photoURL: null,
    } as unknown as User;

    await renderLayout({ user: mockUser, isAuthReady: true, initialPath: '/rates' });
    assert.equal(
      env!.healthIdleIds.length,
      1,
      'authenticated user on /rates must register an active consumer and schedule an idle health check'
    );
    await env!.flushIdleCallbacks();
    assert.equal(
      env!.fetchUrls.some((url) => url.includes('/api/health')),
      true,
      'authenticated user idle check on /rates must probe /api/health'
    );
    assert.equal(
      env!.fetchUrls.filter((url) => url.includes('f=json')).length,
      2,
      'authenticated user idle check on /rates must probe CoCT ?f=json endpoints'
    );

    // Allow in-flight Firestore probe to settle before teardown so terminate(db) has no pending work
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100));
    });
  });
});
