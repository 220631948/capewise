/**
 * ============================================================
 * FILE: src/pages/app/__tests__/ProfilePage.unit.test.tsx
 * PURPOSE:
 *   Unit test suite for ProfilePage notification controls and map defaults:
 *   - Notifications card renders only Email Alerts (no unbacked Product Updates),
 *     describes watchlist match emails, and links to `/app/watchlists`
 *   - Saving Map Preferences clears `layerPrefs.viewState` (`null`) and preserves
 *     saved `defaultZoom` (e.g. 12)
 *   - Preferred Layers On Startup enforces the 5-layer cold-start limit with
 *     a live `N / 5 selected` counter, disabled checkboxes at 5, and a warning
 *     for legacy profiles with more than 5 layers
 *
 * RESPONSIBILITIES:
 *   - Exercise ProfilePage in JSDOM with injected hook stubs
 *   - Verify DOM state, accessibility labels, and updateProfile / updatePreferences calls
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test protecting ProfilePage notification and map-default UX.
 *
 * KEY ELEMENTS:
 *   - jsdom + MemoryRouter + createRoot + act harness mounting ProfilePage
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - @/pages/app/ProfilePage, @/hooks/useSourceCatalog, @/pages/app/map/mapDefaults
 *
 * DATA FLOW:
 *   Input: Mocked auth/profile/layerPrefs/theme hooks + DOM click/input events
 *   Output: Verified DOM output and persistence call payloads
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Initial unit test suite for ProfilePage map defaults,
 *     5-layer cap, and watchlist email alert notification controls.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { VERIFIED_SOURCES } from '@/hooks/useSourceCatalog';
import { MAX_STARTUP_LAYERS } from '@/pages/app/map/mapDefaults';
import type { ProfilePageProps } from '@/pages/app/ProfilePage';

interface DomHarness {
  doc: Document;
  mountPage: (props: ProfilePageProps) => Promise<void>;
  unmount: () => Promise<void>;
  click: (el: Element | null) => Promise<void>;
  setInputValue: (el: HTMLInputElement | null, value: string) => Promise<void>;
  submitForm: (form: HTMLFormElement | null) => Promise<void>;
}

async function withDom(fn: (h: DomHarness) => Promise<void>): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/profile',
  });

  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    getComputedStyle: g.getComputedStyle,
    HTMLElement: g.HTMLElement,
    HTMLInputElement: g.HTMLInputElement,
    HTMLButtonElement: g.HTMLButtonElement,
    HTMLFormElement: g.HTMLFormElement,
    SVGElement: g.SVGElement,
    NodeFilter: g.NodeFilter,
    Element: g.Element,
    Node: g.Node,
    EventTarget: g.EventTarget,
    Event: g.Event,
    CustomEvent: g.CustomEvent,
    MouseEvent: g.MouseEvent,
    KeyboardEvent: g.KeyboardEvent,
    MutationObserver: g.MutationObserver,
    ResizeObserver: g.ResizeObserver,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    localStorage: g.localStorage,
    actEnv: g.IS_REACT_ACT_ENVIRONMENT,
  };

  class ResizeObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  const raf = (cb: FrameRequestCallback) => setTimeout(cb, 0);
  const caf = (id: number) => clearTimeout(id);
  (dom.window as unknown as Record<string, unknown>).ResizeObserver = ResizeObserverStub;
  (dom.window as unknown as Record<string, unknown>).requestAnimationFrame = raf;
  (dom.window as unknown as Record<string, unknown>).cancelAnimationFrame = caf;

  g.window = dom.window;
  g.document = dom.window.document;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLButtonElement = dom.window.HTMLButtonElement;
  g.HTMLFormElement = dom.window.HTMLFormElement;
  g.SVGElement = dom.window.SVGElement;
  g.NodeFilter = dom.window.NodeFilter;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.MutationObserver = dom.window.MutationObserver;
  g.ResizeObserver = ResizeObserverStub;
  g.requestAnimationFrame = raf;
  g.cancelAnimationFrame = caf;
  g.localStorage = dom.window.localStorage;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const React = await import('react');
  const { act } = React;
  const { createRoot } = await import('react-dom/client');
  const { MemoryRouter } = await import('react-router');
  const { ProfilePage } = await import('@/pages/app/ProfilePage');

  let root: ReturnType<typeof createRoot> | null = null;
  const container = dom.window.document.getElementById('app')!;

  const harness: DomHarness = {
    doc: dom.window.document,
    async mountPage(props) {
      root = createRoot(container);
      await act(async () => {
        root!.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/app/profile'] },
            React.createElement(ProfilePage, props),
          ),
        );
      });
    },
    async unmount() {
      if (root) {
        await act(async () => {
          root!.unmount();
        });
        root = null;
      }
    },
    async click(el) {
      assert.ok(el, 'Expected element to exist before click');
      await act(async () => {
        el.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));
      });
    },
    async setInputValue(el, value) {
      assert.ok(el, 'Expected input element to exist');
      const setter = Object.getOwnPropertyDescriptor(
        dom.window.HTMLInputElement.prototype,
        'value',
      )?.set;
      await act(async () => {
        setter?.call(el, value);
        el.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
        el.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
      });
    },
    async submitForm(form) {
      assert.ok(form, 'Expected form element to exist');
      await act(async () => {
        form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
      });
    },
  };

  try {
    await fn(harness);
  } finally {
    await harness.unmount();
    g.window = prev.window;
    g.document = prev.document;
    g.getComputedStyle = prev.getComputedStyle;
    g.HTMLElement = prev.HTMLElement;
    g.HTMLInputElement = prev.HTMLInputElement;
    g.HTMLButtonElement = prev.HTMLButtonElement;
    g.HTMLFormElement = prev.HTMLFormElement;
    g.SVGElement = prev.SVGElement;
    g.NodeFilter = prev.NodeFilter;
    g.Element = prev.Element;
    g.Node = prev.Node;
    g.EventTarget = prev.EventTarget;
    g.Event = prev.Event;
    g.CustomEvent = prev.CustomEvent;
    g.MouseEvent = prev.MouseEvent;
    g.KeyboardEvent = prev.KeyboardEvent;
    g.MutationObserver = prev.MutationObserver;
    g.ResizeObserver = prev.ResizeObserver;
    g.requestAnimationFrame = prev.requestAnimationFrame;
    g.cancelAnimationFrame = prev.cancelAnimationFrame;
    g.localStorage = prev.localStorage;
    g.IS_REACT_ACT_ENVIRONMENT = prev.actEnv;
    dom.window.close();
  }
}

function makeStubHooks(overrides?: {
  preferredLayers?: string[];
  defaultViews?: string[];
  emailAlerts?: boolean;
  defaultZoom?: number;
  onUpdateProfile?: (updates: Record<string, unknown>) => void;
  onUpdateLayerPrefs?: (updates: Record<string, unknown>) => void;
}): ProfilePageProps {
  const defaultViews = overrides?.defaultViews ?? overrides?.preferredLayers ?? [];
  return {
    authHook: (() => ({
      user: {
        uid: 'user-1',
        email: 'analyst@capewise.co.za',
        displayName: 'Cape Analyst',
        emailVerified: true,
      },
      logout: async () => {},
    })) as unknown as ProfilePageProps['authHook'],
    profileHook: (() => ({
      profile: {
        uid: 'user-1',
        fullName: 'Cape Analyst',
        defaultMapCenter: { lat: -33.9249, lng: 18.4241 },
        defaultZoom: overrides?.defaultZoom ?? 12,
        defaultBasemap: 'hybrid',
        preferredLayers: overrides?.preferredLayers ?? defaultViews,
        theme: 'light',
        notificationPreferences: {
          emailAlerts: overrides?.emailAlerts ?? true,
        },
      },
      loading: false,
      error: null,
      updateProfile: async (updates: Record<string, unknown>) => {
        overrides?.onUpdateProfile?.(updates);
      },
      isAdmin: false,
      isSuperAdmin: false,
      isTenantAdmin: false,
      browseMode: 'general',
      toggleBrowseMode: () => {},
      setBrowseMode: () => {},
    })) as unknown as ProfilePageProps['profileHook'],
    layerPrefsHook: (() => ({
      preferences: {
        uid: 'user-1',
        defaultViews,
        viewState: { latitude: -33.95, longitude: 18.48, zoom: 16 },
      },
      loading: false,
      error: null,
      updatePreferences: async (updates: Record<string, unknown>) => {
        overrides?.onUpdateLayerPrefs?.(updates);
      },
    })) as unknown as ProfilePageProps['layerPrefsHook'],
    themeHook: (() => ({
      theme: 'light',
      setTheme: () => {},
    })) as unknown as ProfilePageProps['themeHook'],
  };
}

describe('ProfilePage', () => {
  it('renders only Email Alerts with watchlist copy and /app/watchlists link, and omits Product Updates', async () => {
    await withDom(async (h) => {
      const profileUpdates: Array<Record<string, unknown>> = [];
      await h.mountPage(
        makeStubHooks({
          emailAlerts: true,
          onUpdateProfile: (u) => profileUpdates.push(u),
        }),
      );

      const text = h.doc.body.textContent ?? '';
      assert.doesNotMatch(text, /Product Updates/i);
      assert.match(text, /Watchlist match alert emails/i);

      const watchlistLink = h.doc.querySelector('a[href="/app/watchlists"]');
      assert.ok(watchlistLink, 'Expected link to /app/watchlists in Notifications card');

      // Open Notifications edit mode (second Edit button on page: Map Preferences is first, Notifications is second)
      const editButtons = Array.from(h.doc.querySelectorAll('button')).filter(
        (btn) => btn.textContent?.trim() === 'Edit',
      );
      assert.equal(editButtons.length, 2);
      await h.click(editButtons[1]);

      assert.equal(h.doc.getElementById('notif-product-updates'), null);
      const emailCheckbox = h.doc.getElementById('notif-email-alerts') as HTMLInputElement | null;
      assert.ok(emailCheckbox);
      assert.equal(emailCheckbox.checked, true);

      // Toggle off and save
      await h.click(emailCheckbox);
      assert.equal(emailCheckbox.checked, false);

      const form = emailCheckbox.closest('form');
      await h.submitForm(form);

      assert.equal(profileUpdates.length, 1);
      assert.deepEqual(profileUpdates[0], {
        notificationPreferences: { emailAlerts: false },
      });
    });
  });

  it('clears layerPrefs.viewState to null on Map Preferences save and preserves zoom 12', async () => {
    await withDom(async (h) => {
      const profileUpdates: Array<Record<string, unknown>> = [];
      const layerPrefUpdates: Array<Record<string, unknown>> = [];

      await h.mountPage(
        makeStubHooks({
          defaultZoom: 14,
          preferredLayers: [VERIFIED_SOURCES[0].sourceId],
          onUpdateProfile: (u) => profileUpdates.push(u),
          onUpdateLayerPrefs: (u) => layerPrefUpdates.push(u),
        }),
      );

      const editButtons = Array.from(h.doc.querySelectorAll('button')).filter(
        (btn) => btn.textContent?.trim() === 'Edit',
      );
      await h.click(editButtons[0]);

      const zoomInput = h.doc.getElementById('profile-map-zoom') as HTMLInputElement | null;
      assert.ok(zoomInput);
      await h.setInputValue(zoomInput, '12');

      const form = zoomInput.closest('form');
      await h.submitForm(form);

      assert.equal(profileUpdates.length, 1);
      assert.equal(profileUpdates[0].defaultZoom, 12);

      assert.equal(layerPrefUpdates.length, 1);
      assert.equal(layerPrefUpdates[0].viewState, null);
      assert.deepEqual(layerPrefUpdates[0].defaultViews, [VERIFIED_SOURCES[0].sourceId]);
    });
  });

  it('enforces the 5-layer startup cap with live counter and disables unchecked boxes at 5', async () => {
    await withDom(async (h) => {
      const initial4 = VERIFIED_SOURCES.slice(0, 4).map((s) => s.sourceId);
      await h.mountPage(makeStubHooks({ preferredLayers: initial4 }));

      const editButtons = Array.from(h.doc.querySelectorAll('button')).filter(
        (btn) => btn.textContent?.trim() === 'Edit',
      );
      await h.click(editButtons[0]);

      const counter = h.doc.querySelector('[data-testid="preferred-layers-counter"]');
      assert.equal(counter?.textContent?.trim(), `4 / ${MAX_STARTUP_LAYERS} selected`);

      // Check 5th layer
      const fifthId = VERIFIED_SOURCES[4].sourceId;
      const sixthId = VERIFIED_SOURCES[5].sourceId;
      const fifthBox = h.doc.getElementById(`layer-pref-${fifthId}`) as HTMLButtonElement;
      const sixthBox = h.doc.getElementById(`layer-pref-${sixthId}`) as HTMLButtonElement;
      assert.equal(fifthBox.disabled, false);
      assert.equal(sixthBox.disabled, false);

      await h.click(fifthBox);
      assert.equal(counter?.textContent?.trim(), `5 / ${MAX_STARTUP_LAYERS} selected`);
      assert.equal(fifthBox.getAttribute('aria-checked'), 'true');
      assert.equal(fifthBox.disabled, false, 'Selected boxes must stay enabled so user can uncheck');
      assert.equal(sixthBox.disabled, true, 'Unchecked boxes must be disabled at 5 layers');

      // Uncheck 5th layer -> 6th re-enables
      await h.click(fifthBox);
      assert.equal(counter?.textContent?.trim(), `4 / ${MAX_STARTUP_LAYERS} selected`);
      assert.equal(sixthBox.disabled, false);
    });
  });

  it('shows warning for legacy profiles with more than 5 layers and blocks save until trimmed to 5', async () => {
    await withDom(async (h) => {
      const legacy7 = VERIFIED_SOURCES.slice(0, 7).map((s) => s.sourceId);
      const layerPrefUpdates: Array<Record<string, unknown>> = [];

      await h.mountPage(
        makeStubHooks({
          preferredLayers: legacy7,
          onUpdateLayerPrefs: (u) => layerPrefUpdates.push(u),
        }),
      );

      // View mode warning
      assert.match(h.doc.body.textContent ?? '', /Only the first 5 preferred layers load on map startup/i);

      // Open Edit mode
      const editButtons = Array.from(h.doc.querySelectorAll('button')).filter(
        (btn) => btn.textContent?.trim() === 'Edit',
      );
      await h.click(editButtons[0]);

      const counter = h.doc.querySelector('[data-testid="preferred-layers-counter"]');
      assert.equal(counter?.textContent?.trim(), `7 / ${MAX_STARTUP_LAYERS} selected`);
      assert.match(h.doc.body.textContent ?? '', /currently have 7 layers selected/i);

      // Unchecked 8th checkbox is disabled
      const eighthBox = h.doc.getElementById(
        `layer-pref-${VERIFIED_SOURCES[7].sourceId}`,
      ) as HTMLButtonElement;
      assert.equal(eighthBox.disabled, true);

      // Save is blocked while > 5 layers are selected
      const form = eighthBox.closest('form');
      const saveBtn = form?.querySelector('button[type="submit"]') as HTMLButtonElement | null;
      assert.equal(saveBtn?.disabled, true);
      await h.submitForm(form);
      assert.equal(layerPrefUpdates.length, 0);

      // Uncheck 2 layers to reach 5, then save succeeds and clears viewState
      await h.click(h.doc.getElementById(`layer-pref-${legacy7[5]}`));
      await h.click(h.doc.getElementById(`layer-pref-${legacy7[6]}`));
      assert.equal(counter?.textContent?.trim(), `5 / ${MAX_STARTUP_LAYERS} selected`);
      assert.equal(saveBtn?.disabled, false);

      await h.submitForm(form);
      assert.equal(layerPrefUpdates.length, 1);
      assert.equal((layerPrefUpdates[0].defaultViews as string[]).length, MAX_STARTUP_LAYERS);
      assert.equal(layerPrefUpdates[0].viewState, null);
    });
  });
});
