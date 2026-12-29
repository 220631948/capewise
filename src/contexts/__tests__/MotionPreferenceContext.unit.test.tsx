/**
 * ============================================================
 * FILE: src/contexts/__tests__/MotionPreferenceContext.unit.test.tsx
 * PURPOSE:
 *   Unit tests for MotionPreferenceProvider, useMotionPreference, MotionToggle,
 *   A11yManager synchronization, and PublicLayout header mounting.
 *
 * RESPONSIBILITIES:
 *   - Verify default 'system' preference inherits OS prefers-reduced-motion
 *   - Verify MotionToggle toggles html[data-reduce-motion="true"], aria-pressed,
 *     accessible label ("Pause animations" / "Resume animations"), and persists
 *     to localStorage across remounts
 *   - Verify live matchMedia change events update reduced motion in 'system' mode
 *   - Verify try/catch resilience when localStorage throws
 *   - Verify A11yManager and MotionToggle stay synchronized via MotionPreferenceContext
 *   - Verify PublicLayout header mounts MotionToggle with 44x44px minimum target classes
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite registered in package.json under `test:unit`.
 *
 * KEY ELEMENTS:
 *   - withDom test harness using JSDOM + react-dom/client + act
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - @/contexts/MotionPreferenceContext, @/components/MotionToggle,
 *     @/components/landing/cinematic/A11yManager, @/layouts/PublicLayout
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { MemoryRouter, Route, Routes } from 'react-router';
import { LazyMotion, MotionConfig, MotionConfigContext } from 'motion/react';
import {
  MotionPreferenceProvider,
  MOTION_PREFERENCE_STORAGE_KEY,
} from '@/contexts/MotionPreferenceContext';
import { MotionToggle } from '@/components/MotionToggle';
import { MotionConfigBridge } from '@/components/MotionConfigBridge';
import { SkeletonBlock } from '@/components/ui/SkeletonBlock';
import { A11yManager } from '@/components/landing/cinematic/A11yManager';
import { PublicLayout } from '@/layouts/PublicLayout';
import { AuthContext } from '@/contexts/AuthContext';
import { HeroCopy } from '@/components/landing/HeroCopy';
import { SceneOverlays } from '@/components/landing/cinematic/SceneOverlays';
import { InteractionHUD } from '@/components/landing/cinematic/InteractionHUD';
import { SpatialMetric } from '@/components/landing/spatial/SpatialPrimitives';
import { SectionDivider } from '@/components/landing/spatial/SectionDivider';

interface DomHarness {
  dom: JSDOM;
  container: HTMLElement;
  triggerSystemMotionChange: (matches: boolean) => void;
  mount: (element: React.ReactElement) => Promise<void>;
  unmount: () => Promise<void>;
}

async function withDom(
  fn: (h: DomHarness) => Promise<void>,
  options: { systemReduced?: boolean; throwingStorage?: boolean } = {}
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/',
  });

  let systemReduced = options.systemReduced ?? false;
  const listeners = new Set<(event: MediaQueryListEvent) => void>();

  Object.defineProperty(dom.window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      get matches() {
        return query.includes('prefers-reduced-motion: reduce') ? systemReduced : false;
      },
      media: query,
      onchange: null,
      addEventListener: (_type: string, cb: (event: MediaQueryListEvent) => void) => {
        listeners.add(cb);
      },
      removeEventListener: (_type: string, cb: (event: MediaQueryListEvent) => void) => {
        listeners.delete(cb);
      },
      addListener: (cb: (event: MediaQueryListEvent) => void) => {
        listeners.add(cb);
      },
      removeListener: (cb: (event: MediaQueryListEvent) => void) => {
        listeners.delete(cb);
      },
      dispatchEvent: () => false,
    }),
  });

  const storageObj = options.throwingStorage
    ? {
        getItem: () => {
          throw new Error('Storage disabled');
        },
        setItem: () => {
          throw new Error('Storage disabled');
        },
        removeItem: () => {
          throw new Error('Storage disabled');
        },
        clear: () => {},
        key: () => null,
        length: 0,
      }
    : dom.window.localStorage;

  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    localStorage: g.localStorage,
    matchMedia: g.matchMedia,
    HTMLElement: g.HTMLElement,
    Node: g.Node,
    Event: g.Event,
    MouseEvent: g.MouseEvent,
    KeyboardEvent: g.KeyboardEvent,
    CustomEvent: g.CustomEvent,
    getComputedStyle: g.getComputedStyle,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = storageObj;
  g.matchMedia = dom.window.matchMedia;
  g.HTMLElement = dom.window.HTMLElement;
  g.Node = dom.window.Node;
  g.Event = dom.window.Event;
  g.MouseEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.CustomEvent = dom.window.CustomEvent;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('root')!;
  let root = createRoot(container);

  const h: DomHarness = {
    dom,
    container,
    triggerSystemMotionChange: (matches: boolean) => {
      systemReduced = matches;
      const evt = { matches } as MediaQueryListEvent;
      for (const cb of listeners) {
        cb(evt);
      }
    },
    mount: async (element) => {
      await act(async () => {
        root.render(element);
      });
    },
    unmount: async () => {
      await act(async () => {
        root.unmount();
      });
      root = createRoot(container);
    },
  };

  try {
    await fn(h);
  } finally {
    await h.unmount().catch(() => {});
    g.window = prev.window;
    g.document = prev.document;
    g.localStorage = prev.localStorage;
    g.matchMedia = prev.matchMedia;
    g.HTMLElement = prev.HTMLElement;
    g.Node = prev.Node;
    g.Event = prev.Event;
    g.MouseEvent = prev.MouseEvent;
    g.KeyboardEvent = prev.KeyboardEvent;
    g.CustomEvent = prev.CustomEvent;
    g.getComputedStyle = prev.getComputedStyle;
    g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
    dom.window.close();
  }
}

describe('MotionPreferenceContext & MotionToggle', () => {
  it('defaults to non-reduced motion under no-preference, toggles data-reduce-motion, and persists across remounts', async () => {
    await withDom(async ({ dom, container, mount, unmount }) => {
      await mount(
        React.createElement(MotionPreferenceProvider, null, React.createElement(MotionToggle))
      );

      const btn = container.querySelector('button[data-testid="motion-toggle"]') as HTMLButtonElement | null;
      assert.ok(btn, 'MotionToggle button should render');
      assert.strictEqual(btn.getAttribute('aria-pressed'), 'false');
      assert.strictEqual(btn.getAttribute('aria-label'), 'Pause animations');
      assert.strictEqual(dom.window.document.documentElement.dataset.reduceMotion, undefined);

      // Pause animations
      await act(async () => {
        btn.click();
      });

      assert.strictEqual(btn.getAttribute('aria-pressed'), 'true');
      assert.strictEqual(btn.getAttribute('aria-label'), 'Resume animations');
      assert.strictEqual(dom.window.document.documentElement.dataset.reduceMotion, 'true');
      assert.strictEqual(dom.window.localStorage.getItem(MOTION_PREFERENCE_STORAGE_KEY), 'reduce');

      // Simulate full reload by unmounting and clearing attribute, then remounting
      await unmount();
      delete dom.window.document.documentElement.dataset.reduceMotion;

      await mount(
        React.createElement(MotionPreferenceProvider, null, React.createElement(MotionToggle))
      );

      const restoredBtn = container.querySelector('button[data-testid="motion-toggle"]') as HTMLButtonElement | null;
      assert.ok(restoredBtn);
      assert.strictEqual(restoredBtn.getAttribute('aria-pressed'), 'true');
      assert.strictEqual(restoredBtn.getAttribute('aria-label'), 'Resume animations');
      assert.strictEqual(dom.window.document.documentElement.dataset.reduceMotion, 'true');

      // Resume animations
      await act(async () => {
        restoredBtn.click();
      });

      assert.strictEqual(restoredBtn.getAttribute('aria-pressed'), 'false');
      assert.strictEqual(restoredBtn.getAttribute('aria-label'), 'Pause animations');
      assert.strictEqual(dom.window.document.documentElement.dataset.reduceMotion, undefined);
      assert.strictEqual(
        dom.window.localStorage.getItem(MOTION_PREFERENCE_STORAGE_KEY),
        'no-preference'
      );
    });
  });

  it('inherits OS prefers-reduced-motion: reduce automatically when no manual override is saved', async () => {
    await withDom(
      async ({ dom, container, mount }) => {
        await mount(
          React.createElement(MotionPreferenceProvider, null, React.createElement(MotionToggle))
        );

        const btn = container.querySelector('button[data-testid="motion-toggle"]') as HTMLButtonElement | null;
        assert.ok(btn);
        assert.strictEqual(btn.getAttribute('aria-pressed'), 'true');
        assert.strictEqual(btn.getAttribute('aria-label'), 'Resume animations');
        assert.strictEqual(dom.window.document.documentElement.dataset.reduceMotion, 'true');
      },
      { systemReduced: true }
    );
  });

  it('reacts to live OS prefers-reduced-motion media query changes in system mode', async () => {
    await withDom(async ({ dom, container, mount, triggerSystemMotionChange }) => {
      await mount(
        React.createElement(MotionPreferenceProvider, null, React.createElement(MotionToggle))
      );

      const btn = container.querySelector('button[data-testid="motion-toggle"]') as HTMLButtonElement | null;
      assert.ok(btn);
      assert.strictEqual(btn.getAttribute('aria-pressed'), 'false');

      await act(async () => {
        triggerSystemMotionChange(true);
      });

      assert.strictEqual(btn.getAttribute('aria-pressed'), 'true');
      assert.strictEqual(dom.window.document.documentElement.dataset.reduceMotion, 'true');
    });
  });

  it('handles disabled/throwing localStorage gracefully without crashing', async () => {
    await withDom(
      async ({ dom, container, mount }) => {
        await mount(
          React.createElement(MotionPreferenceProvider, null, React.createElement(MotionToggle))
        );

        const btn = container.querySelector('button[data-testid="motion-toggle"]') as HTMLButtonElement | null;
        assert.ok(btn);
        assert.strictEqual(btn.getAttribute('aria-pressed'), 'false');

        await act(async () => {
          btn.click();
        });

        assert.strictEqual(btn.getAttribute('aria-pressed'), 'true');
        assert.strictEqual(dom.window.document.documentElement.dataset.reduceMotion, 'true');
      },
      { throwingStorage: true }
    );
  });

  it('synchronizes A11yManager and MotionToggle through MotionPreferenceProvider', async () => {
    await withDom(async ({ dom, container, mount }) => {
      await mount(
        React.createElement(
          MotionPreferenceProvider,
          null,
          React.createElement(MotionToggle),
          React.createElement(A11yManager, { activeActLabel: 'Act I' })
        )
      );

      const globalBtn = container.querySelector('button[data-testid="motion-toggle"]') as HTMLButtonElement | null;
      const a11yBtn = container.querySelector('button[aria-label="Reduce camera motion"]') as HTMLButtonElement | null;
      assert.ok(globalBtn && a11yBtn, 'Both MotionToggle and A11yManager toggle should render');

      await act(async () => {
        a11yBtn.click();
      });

      assert.strictEqual(globalBtn.getAttribute('aria-pressed'), 'true');
      assert.strictEqual(a11yBtn.getAttribute('aria-pressed'), 'true');
      assert.strictEqual(dom.window.document.documentElement.dataset.reduceMotion, 'true');

      await act(async () => {
        globalBtn.click();
      });

      assert.strictEqual(globalBtn.getAttribute('aria-pressed'), 'false');
      assert.strictEqual(a11yBtn.getAttribute('aria-pressed'), 'false');
      assert.strictEqual(dom.window.document.documentElement.dataset.reduceMotion, undefined);
    });
  });

  it('mounts MotionToggle with 44x44px target classes inside PublicLayout header', async () => {
    await withDom(async ({ container, mount }) => {
      const authValue = {
        user: null,
        claims: null,
        loading: false,
        isAuthReady: true,
        googleAccessToken: null,
        signInWithGoogle: async () => ({} as never),
        signUpWithEmail: async () => {},
        signInWithEmail: async () => {},
        logout: async () => {},
        isSuperAdmin: () => false,
        hasPermission: () => false,
        role: 'guest',
        refreshCustomClaims: async () => {},
        logPermissionDeniedError: () => {},
      };

      await mount(
        React.createElement(
          MotionPreferenceProvider,
          null,
          React.createElement(
            AuthContext.Provider,
            { value: authValue },
            React.createElement(
              MemoryRouter,
              { initialEntries: ['/'] },
              React.createElement(
                Routes,
                null,
                React.createElement(
                  Route,
                  { element: React.createElement(PublicLayout) },
                  React.createElement(Route, {
                    path: '/',
                    element: React.createElement('div', null, 'Home'),
                  })
                )
              )
            )
          )
        )
      );

      const headerBtn = container.querySelector('header button[data-testid="motion-toggle"]') as HTMLButtonElement | null;
      assert.ok(headerBtn, 'PublicLayout header should mount MotionToggle');
      assert.ok(headerBtn.className.includes('min-h-[44px]'), 'MotionToggle must enforce 44px min height');
      assert.ok(headerBtn.className.includes('min-w-[44px]'), 'MotionToggle must enforce 44px min width');
      assert.strictEqual(headerBtn.getAttribute('aria-pressed'), 'false');
    });
  });

  it('propagates reducedMotion="always" and "user" via MotionConfigBridge when toggling MotionPreferenceContext', async () => {
    await withDom(async ({ container, mount }) => {
      const Probe = () => {
        const cfg = React.useContext(MotionConfigContext);
        return React.createElement('span', { 'data-testid': 'motion-cfg-probe' }, cfg.reducedMotion ?? 'unset');
      };

      await mount(
        React.createElement(
          MotionPreferenceProvider,
          null,
          React.createElement(MotionToggle),
          React.createElement(MotionConfigBridge, null, React.createElement(Probe))
        )
      );

      const btn = container.querySelector('button[data-testid="motion-toggle"]') as HTMLButtonElement | null;
      const probe = container.querySelector('[data-testid="motion-cfg-probe"]');
      assert.ok(btn && probe, 'MotionToggle and MotionConfig probe should render');
      assert.strictEqual(probe.textContent, 'user');

      await act(async () => {
        btn.click();
      });
      assert.strictEqual(probe.textContent, 'always');

      await act(async () => {
        btn.click();
      });
      assert.strictEqual(probe.textContent, 'user');
    });
  });

  it('disables animate-pulse on SkeletonBlock when MotionPreferenceContext reduces motion', async () => {
    await withDom(async ({ container, mount }) => {
      await mount(
        React.createElement(
          MotionPreferenceProvider,
          null,
          React.createElement(MotionToggle),
          React.createElement(SkeletonBlock, { className: 'test-skeleton-block' })
        )
      );

      const btn = container.querySelector('button[data-testid="motion-toggle"]') as HTMLButtonElement | null;
      const block = container.querySelector('.test-skeleton-block');
      assert.ok(btn && block, 'MotionToggle and SkeletonBlock should render');
      assert.ok(block.className.includes('animate-pulse'), 'SkeletonBlock should pulse when motion is active');

      await act(async () => {
        btn.click();
      });

      assert.ok(!block.className.includes('animate-pulse'), 'SkeletonBlock must omit animate-pulse when motion is reduced');
    });
  });

  it('renders HeroCopy, SceneOverlays, InteractionHUD, and SpatialPrimitives under LazyMotion strict with visible hero before domAnimation resolves', async () => {
    await withDom(async ({ container, mount }) => {
      // Never-resolving async feature loader simulates the window before domAnimation finishes downloading
      const pendingFeatures = () => new Promise<never>(() => {});

      await mount(
        React.createElement(
          MotionPreferenceProvider,
          null,
          React.createElement(
            LazyMotion,
            { features: pendingFeatures, strict: true },
            React.createElement(
              MotionConfig,
              { reducedMotion: 'user' },
              React.createElement(
                MemoryRouter,
                { initialEntries: ['/'] },
                React.createElement(SceneOverlays, { progress: 0 }),
                React.createElement(InteractionHUD, {
                  currentPose: { lng: 18.4241, lat: -33.9249, zoom: 12, pitch: 45, bearing: 0 },
                  activeActLabel: 'Act I',
                  progress: 0,
                  mode: 'CINEMATIC_SCROLL',
                  onTakeFlight: () => {},
                  onResumeFilm: () => {},
                }),
                React.createElement(SpatialMetric, { value: '100%', label: 'Test Metric' }),
                React.createElement(SectionDivider, { label: 'Test Divider' })
              )
            )
          )
        )
      );

      const h1 = container.querySelector('h1');
      assert.ok(h1, 'HeroCopy h1 should render under LazyMotion strict');
      assert.ok(h1.textContent?.includes('Cape Town'), 'HeroCopy headline should be rendered');
      assert.notStrictEqual(
        h1.style.opacity,
        '0',
        'HeroCopy h1 must not be trapped at opacity: 0 before domAnimation finishes loading'
      );

      const primaryCta = container.querySelector('a[href="/app/map"]');
      assert.ok(primaryCta, 'Primary CTA link should render immediately');
      assert.notStrictEqual(
        (primaryCta.parentElement as HTMLElement | null)?.style.opacity,
        '0',
        'HeroCopy CTA container must not be trapped at opacity: 0 before domAnimation finishes loading'
      );
    });
  });

  it('renders standalone HeroCopy without opacity: 0 trap before domAnimation resolves', async () => {
    await withDom(async ({ container, mount }) => {
      const pendingFeatures = () => new Promise<never>(() => {});

      await mount(
        React.createElement(
          MotionPreferenceProvider,
          null,
          React.createElement(
            LazyMotion,
            { features: pendingFeatures, strict: true },
            React.createElement(
              MemoryRouter,
              { initialEntries: ['/'] },
              React.createElement(HeroCopy)
            )
          )
        )
      );

      const h1 = container.querySelector('h1');
      const p = container.querySelector('p');
      assert.ok(h1 && p, 'Standalone HeroCopy should render h1 and subtitle');
      assert.notStrictEqual(h1.style.opacity, '0', 'Standalone HeroCopy h1 must not start at opacity: 0');
      assert.notStrictEqual(p.style.opacity, '0', 'Standalone HeroCopy subtitle must not start at opacity: 0');
    });
  });
});
