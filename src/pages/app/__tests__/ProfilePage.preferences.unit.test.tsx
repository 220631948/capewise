/**
 * ============================================================
 * FILE: src/pages/app/__tests__/ProfilePage.preferences.unit.test.tsx
 * PURPOSE:
 *   Unit tests for ProfilePage notifications cleanup and map preferences
 *   behavior: read-only Watchlists link, viewState reset on save,
 *   5-layer startup cap with live counter and checkbox disabling,
 *   legacy >5 layer warning, and friendly VERIFIED_SOURCES labels.
 *
 * RESPONSIBILITIES:
 *   - Verify dead notification toggles are absent and /app/watchlists link renders
 *   - Verify saving map defaults clears layerPrefs.viewState to null and preserves zoom <= 12
 *   - Verify 5-layer cap counter, disabled checkboxes at 5, and save blocking > 5
 *   - Verify read-only preferred layers display friendly names aligned with defaultViews
 *
 * ARCHITECTURE ROLE:
 *   Automated UI regression suite for src/pages/app/ProfilePage.tsx.
 *
 * KEY ELEMENTS:
 *   - JSDOM + React 19 createRoot + act harness
 *   - AuthContext, ProfileContext, ThemeProvider, MemoryRouter providers
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-router
 *   - @/pages/app/ProfilePage, @/contexts/AuthContext, @/contexts/useProfile,
 *     @/contexts/ThemeContext, @/hooks/useSourceCatalog
 *
 * DATA FLOW:
 *   Input: Mock profile and layer preferences fixtures + simulated DOM events
 *   Output: Assertions on rendered markup, disabled states, and persistence payloads
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Added regression tests for notification card cleanup, viewState
 *     reset on map preference save, and 5-layer startup cap enforcement.
 *
 * AI AGENT NOTES:
 *   - Uses ProfilePage's layerPreferencesOverride DI prop so tests never open
 *     live Firestore listeners.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import { AuthContext } from '@/contexts/AuthContext';
import { ProfileContext, type ProfileContextValue, type UserProfile } from '@/contexts/useProfile';
import type { LayerPreferences } from '@/contexts/useLayerPreferences';
import { VERIFIED_SOURCES } from '@/hooks/useSourceCatalog';

interface HarnessOptions {
  profileOverrides?: Partial<UserProfile>;
  layerPrefs?: LayerPreferences | null;
  updateProfile?: (updates: Partial<UserProfile>) => Promise<void>;
  updateLayerPrefs?: (updates: Partial<LayerPreferences>) => Promise<void>;
}

async function withProfilePageDom(
  fn: (ctx: { dom: JSDOM; container: HTMLElement }) => Promise<void>,
  options: HarnessOptions = {},
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/profile',
  });

  const savedGlobals: Record<string, unknown> = {
    window: globalThis.window,
    document: globalThis.document,
    localStorage: (globalThis as Record<string, unknown>).localStorage,
    getComputedStyle: (globalThis as Record<string, unknown>).getComputedStyle,
    HTMLElement: (globalThis as Record<string, unknown>).HTMLElement,
    Element: (globalThis as Record<string, unknown>).Element,
    Node: (globalThis as Record<string, unknown>).Node,
    NodeFilter: (globalThis as Record<string, unknown>).NodeFilter,
    MutationObserver: (globalThis as Record<string, unknown>).MutationObserver,
    ResizeObserver: (globalThis as Record<string, unknown>).ResizeObserver,
    Event: (globalThis as Record<string, unknown>).Event,
    EventTarget: (globalThis as Record<string, unknown>).EventTarget,
    CustomEvent: (globalThis as Record<string, unknown>).CustomEvent,
    MouseEvent: (globalThis as Record<string, unknown>).MouseEvent,
    KeyboardEvent: (globalThis as Record<string, unknown>).KeyboardEvent,
    HTMLInputElement: (globalThis as Record<string, unknown>).HTMLInputElement,
    HTMLButtonElement: (globalThis as Record<string, unknown>).HTMLButtonElement,
    HTMLFormElement: (globalThis as Record<string, unknown>).HTMLFormElement,
    SVGElement: (globalThis as Record<string, unknown>).SVGElement,
    requestAnimationFrame: (globalThis as Record<string, unknown>).requestAnimationFrame,
    cancelAnimationFrame: (globalThis as Record<string, unknown>).cancelAnimationFrame,
    IS_REACT_ACT_ENVIRONMENT: (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT,
  };

  dom.window.scrollTo = () => {};
  Object.defineProperty(dom.window, 'matchMedia', {
    writable: true,
    value: () => ({
      matches: false,
      media: '',
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
  });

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

  Object.assign(globalThis as Record<string, unknown>, {
    window: dom.window,
    document: dom.window.document,
    localStorage: dom.window.localStorage,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    HTMLElement: dom.window.HTMLElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    NodeFilter: dom.window.NodeFilter,
    MutationObserver: dom.window.MutationObserver,
    ResizeObserver: ResizeObserverStub,
    Event: dom.window.Event,
    EventTarget: dom.window.EventTarget,
    CustomEvent: dom.window.CustomEvent,
    MouseEvent: dom.window.MouseEvent,
    KeyboardEvent: dom.window.KeyboardEvent,
    HTMLInputElement: dom.window.HTMLInputElement,
    HTMLButtonElement: dom.window.HTMLButtonElement,
    HTMLFormElement: dom.window.HTMLFormElement,
    SVGElement: dom.window.SVGElement,
    requestAnimationFrame: raf,
    cancelAnimationFrame: caf,
    IS_REACT_ACT_ENVIRONMENT: true,
  });

  const { createRoot } = await import('react-dom/client');
  const { ProfilePage } = await import('@/pages/app/ProfilePage');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const profileValue: ProfileContextValue = {
    profile: {
      uid: 'user-1',
      fullName: 'Ada Planner',
      role: 'standard_user',
      tenantId: 'tenant-1',
      defaultMapCenter: { lat: -33.9249, lng: 18.4241 },
      defaultZoom: 12,
      defaultBasemap: 'streets',
      preferredLayers: ['google_maps_platform'],
      theme: 'light',
      ...(options.profileOverrides ?? {}),
    },
    loading: false,
    error: null,
    updateProfile: options.updateProfile ?? (async () => {}),
    isAdmin: false,
    isSuperAdmin: false,
    isTenantAdmin: false,
    browseMode: 'general',
    toggleBrowseMode: () => {},
    setBrowseMode: () => {},
  };

  const layerPrefsOverride = {
    preferences:
      options.layerPrefs !== undefined
        ? options.layerPrefs
        : {
            uid: 'user-1',
            defaultViews: ['cct_open_data_portal', 'google_solar_api'],
            viewState: {
              latitude: -34.0,
              longitude: 18.5,
              zoom: 16,
            },
          },
    updatePreferences: options.updateLayerPrefs ?? (async () => {}),
  };

  try {
    await act(async () => {
      root.render(
        React.createElement(
          AuthContext.Provider,
          {
            value: {
              user: {
                uid: 'user-1',
                displayName: 'Ada Planner',
                email: 'ada@example.com',
                emailVerified: true,
              },
              logout: async () => {},
              hasPermission: () => true,
            } as any,
          },
          React.createElement(
            ProfileContext.Provider,
            { value: profileValue },
            React.createElement(
              MemoryRouter,
              { initialEntries: ['/app/profile'] },
              React.createElement(ProfilePage, { layerPreferencesOverride: layerPrefsOverride }),
            ),
          ),
        ),
      );
    });

    await fn({ dom, container });
  } finally {
    await act(async () => {
      root.unmount();
    });
    Object.assign(globalThis as Record<string, unknown>, savedGlobals);
    dom.window.close();
  }
}

function setInputValue(input: HTMLInputElement, value: string, dom: JSDOM) {
  const nativeSetter = Object.getOwnPropertyDescriptor(
    dom.window.HTMLInputElement.prototype,
    'value',
  )?.set;
  nativeSetter?.call(input, value);
  input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  input.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
}

describe('ProfilePage notifications and map preferences', () => {
  it('removes unbacked notification toggles and links directly to /app/watchlists', async () => {
    await withProfilePageDom(async ({ container }) => {
      const text = container.textContent ?? '';
      assert.equal(text.includes('Important Email Alerts'), false);
      assert.equal(text.includes('Product Updates'), false);
      assert.equal(container.querySelector('#notif-email-alerts'), null);
      assert.equal(container.querySelector('#notif-product-updates'), null);

      const watchlistsLink = container.querySelector('a[href="/app/watchlists"]');
      assert.ok(watchlistsLink, 'expected direct link to /app/watchlists');
    });
  });

  it('renders read-only preferred layers using friendly VERIFIED_SOURCES names aligned with defaultViews', async () => {
    await withProfilePageDom(async ({ container }) => {
      const text = container.textContent ?? '';
      const cctName = VERIFIED_SOURCES.find((s) => s.sourceId === 'cct_open_data_portal')!.name;
      const solarName = VERIFIED_SOURCES.find((s) => s.sourceId === 'google_solar_api')!.name;
      assert.ok(text.includes(cctName), `expected friendly name ${cctName}`);
      assert.ok(text.includes(solarName), `expected friendly name ${solarName}`);
      assert.equal(text.includes('cct_open_data_portal'), false, 'raw layer ID should not be shown');
      assert.ok(text.includes('2 / 5 selected'), 'expected startup layer count summary');
    });
  });

  it('clears viewState to null and saves exact zoom (<= 12) when saving Map Preferences', async () => {
    const profileWrites: Partial<UserProfile>[] = [];
    const layerPrefWrites: Partial<LayerPreferences>[] = [];

    await withProfilePageDom(
      async ({ dom, container }) => {
        const editBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Edit'),
        );
        assert.ok(editBtn, 'expected Edit button on Map Preferences card');

        await act(async () => {
          editBtn.click();
        });

        // Verify viewport reset helper text is shown
        assert.ok(
          (container.textContent ?? '').includes('resets your remembered last map viewport'),
          'expected viewport reset helper text',
        );

        const latInput = container.querySelector<HTMLInputElement>('#profile-map-lat')!;
        const lngInput = container.querySelector<HTMLInputElement>('#profile-map-lng')!;
        const zoomInput = container.querySelector<HTMLInputElement>('#profile-map-zoom')!;
        const form = latInput.closest('form')!;

        await act(async () => {
          setInputValue(latInput, '-33.9500', dom);
          setInputValue(lngInput, '18.4700', dom);
          setInputValue(zoomInput, '10', dom);
        });

        await act(async () => {
          form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
        });

        assert.equal(profileWrites.length, 1);
        assert.deepEqual(profileWrites[0].defaultMapCenter, { lat: -33.95, lng: 18.47 });
        assert.equal(profileWrites[0].defaultZoom, 10);

        assert.equal(layerPrefWrites.length, 1);
        assert.equal(layerPrefWrites[0].viewState, null);
        assert.deepEqual(layerPrefWrites[0].defaultViews, ['cct_open_data_portal', 'google_solar_api']);
      },
      {
        updateProfile: async (u) => {
          profileWrites.push(u);
        },
        updateLayerPrefs: async (u) => {
          layerPrefWrites.push(u);
        },
      },
    );
  });

  it('disables remaining checkboxes at 5 layers and displays 5 / 5 selected', async () => {
    const fiveLayerIds = VERIFIED_SOURCES.slice(0, 5).map((s) => s.sourceId);

    await withProfilePageDom(
      async ({ container }) => {
        const editBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Edit'),
        )!;
        await act(async () => {
          editBtn.click();
        });

        assert.ok((container.textContent ?? '').includes('5 / 5 selected'));

        const sixthSource = VERIFIED_SOURCES[5];
        const sixthCheckbox = container.querySelector<HTMLButtonElement>(
          `#layer-pref-${sixthSource.sourceId}`,
        )!;
        assert.equal(sixthCheckbox.getAttribute('aria-checked'), 'false');
        assert.equal(sixthCheckbox.disabled, true, 'unchecked layer should be disabled at 5');

        const firstCheckbox = container.querySelector<HTMLButtonElement>(
          `#layer-pref-${fiveLayerIds[0]}`,
        )!;
        assert.equal(firstCheckbox.getAttribute('aria-checked'), 'true');
        assert.equal(firstCheckbox.disabled, false, 'checked layer remains clickable to uncheck');
      },
      {
        layerPrefs: {
          uid: 'user-1',
          defaultViews: fiveLayerIds,
        },
      },
    );
  });

  it('warns users with > 5 legacy layers and blocks saving until trimmed to 5 or fewer', async () => {
    const sixLayerIds = VERIFIED_SOURCES.slice(0, 6).map((s) => s.sourceId);
    let saveAttempts = 0;

    await withProfilePageDom(
      async ({ container }) => {
        // Read-only view displays clear warning
        assert.ok(
          (container.textContent ?? '').includes('exceeds the 5-layer startup limit'),
          'expected read-only warning for > 5 legacy layers',
        );

        const editBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Edit'),
        )!;
        await act(async () => {
          editBtn.click();
        });

        assert.ok((container.textContent ?? '').includes('6 / 5 selected'));
        assert.ok((container.textContent ?? '').includes('Uncheck at least 1 layer before saving'));

        const saveBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('button[type="submit"]')).find(
          (b) => b.textContent?.includes('Save Preferences'),
        )!;
        assert.equal(saveBtn.disabled, true, 'Save Preferences should be disabled when > 5 layers');

        // Uncheck one layer to drop to 5
        const firstCheckbox = container.querySelector<HTMLButtonElement>(
          `#layer-pref-${sixLayerIds[0]}`,
        )!;
        await act(async () => {
          firstCheckbox.click();
        });

        assert.ok((container.textContent ?? '').includes('5 / 5 selected'));
        assert.equal(saveBtn.disabled, false, 'Save Preferences should re-enable at 5 layers');
        assert.equal(saveAttempts, 0);
      },
      {
        layerPrefs: {
          uid: 'user-1',
          defaultViews: sixLayerIds,
        },
        updateLayerPrefs: async () => {
          saveAttempts += 1;
        },
      },
    );
  });

  it('rejects SVG and HTML avatar uploads client-side and restricts input accept to raster MIME types', async () => {
    await withProfilePageDom(async ({ dom, container }) => {
      const fileInput = container.querySelector<HTMLInputElement>('#profile-avatar-file-input');
      assert.ok(fileInput, 'expected avatar file input to render');
      assert.equal(
        fileInput.getAttribute('accept'),
        'image/png,image/jpeg,image/webp,image/gif',
        'avatar input accept attribute must restrict to safe raster image MIME types',
      );

      for (const [name, type] of [
        ['avatar.svg', 'image/svg+xml'],
        ['payload.html', 'text/html'],
      ] as const) {
        const badFile = new dom.window.File(['<svg/>'], name, { type });
        Object.defineProperty(fileInput, 'files', {
          configurable: true,
          value: [badFile],
        });
        await act(async () => {
          fileInput.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
        });
        assert.ok(
          (container.textContent ?? '').includes('Please select a valid PNG, JPEG, WebP, or GIF image'),
          `expected ${type} avatar upload to be rejected client-side`,
        );
      }
    });
  });
});
