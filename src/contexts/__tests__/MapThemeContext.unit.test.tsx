/**
 * ============================================================
 * FILE: src/contexts/__tests__/MapThemeContext.unit.test.tsx
 * PURPOSE:
 *   Unit tests for MapThemeProvider, useMapTheme, resolveMapThemeContract,
 *   resolveVectorThemeConfig, and buildSymbologyLabelLayer dark-surface
 *   label/halo adaptation.
 *
 * RESPONSIBILITIES:
 *   - Verify MapThemeProvider context value memoization across unrelated renders
 *   - Verify live prefers-color-scheme: dark media query reactivity in 'system' mode
 *   - Verify explicit basemap and mapTheme override precedence and resetOverrides()
 *   - Verify cartographic palette outputs for light, dark app theme, dark basemap,
 *     dark-intelligence, and high-contrast-review presets
 *   - Verify buildSymbologyLabelLayer adapts default slate/white labels on dark surfaces
 *   - Verify OverviewMiniMap coordinate pill uses semantic dark-aware role tokens
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite registered in package.json under `test:unit`.
 *
 * KEY ELEMENTS:
 *   - withDom JSDOM harness with mockable matchMedia change events
 *   - MapThemeProvider + ThemeProvider integration checks
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, jsdom, react, react-dom/client
 *   - @/contexts/MapThemeContext, @/contexts/ThemeContext
 *   - @/components/map/ActiveVectorLayer (buildSymbologyLabelLayer)
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React, { act, useState } from 'react';
import { JSDOM } from 'jsdom';
import { ThemeProvider, useTheme } from '@/contexts/ThemeContext';
import {
  MapThemeProvider,
  useMapTheme,
  resolveMapThemeContract,
  resolveVectorThemeConfig,
  MAP_CANVAS_BACKGROUNDS,
  MINIMAP_TILE_URLS,
  type MapThemeContextValue,
} from '@/contexts/MapThemeContext';
import { buildSymbologyLabelLayer } from '@/components/map/ActiveVectorLayer';

interface DomHarness {
  container: HTMLElement;
  triggerSystemDarkChange: (matches: boolean) => void;
  mount: (element: React.ReactElement) => Promise<void>;
  unmount: () => Promise<void>;
}

async function withDom(
  fn: (h: DomHarness) => Promise<void>,
  options: { systemDark?: boolean } = {}
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/map',
  });

  let systemDark = options.systemDark ?? false;
  const listeners = new Set<(event: MediaQueryListEvent) => void>();

  Object.defineProperty(dom.window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      get matches() {
        return query.includes('prefers-color-scheme: dark') ? systemDark : false;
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

  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    localStorage: g.localStorage,
    matchMedia: g.matchMedia,
    HTMLElement: g.HTMLElement,
    Node: g.Node,
    getComputedStyle: g.getComputedStyle,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.matchMedia = dom.window.matchMedia;
  g.HTMLElement = dom.window.HTMLElement;
  g.Node = dom.window.Node;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);

  const h: DomHarness = {
    container,
    triggerSystemDarkChange: (matches: boolean) => {
      systemDark = matches;
      const evt = { matches, media: '(prefers-color-scheme: dark)' } as MediaQueryListEvent;
      for (const cb of [...listeners]) {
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
    g.getComputedStyle = prev.getComputedStyle;
    g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
    dom.window.close();
  }
}

describe('MapThemeContext pure contract resolvers', () => {
  it('produces light cartographic palette when app theme is light and no dark override is active', () => {
    const contract = resolveMapThemeContract({
      resolvedAppTheme: 'light',
      explicitBaseMap: null,
      explicitMapTheme: null,
    });

    assert.strictEqual(contract.resolvedAppTheme, 'light');
    assert.strictEqual(contract.mapTheme, 'analyst-neutral');
    assert.strictEqual(contract.baseMap, 'hybrid');
    assert.strictEqual(contract.isDarkSurface, false);
    assert.strictEqual(contract.canvasBackground, MAP_CANVAS_BACKGROUNDS.light);
    assert.strictEqual(contract.miniMapTileUrl, MINIMAP_TILE_URLS.light);
    assert.strictEqual(contract.vectorThemeConfig.highContrast, false);
    assert.strictEqual(contract.vectorThemeConfig.labelColor, '#1e293b');
    assert.strictEqual(contract.vectorThemeConfig.haloColor, '#ffffff');
    assert.strictEqual(contract.vectorThemeConfig.cadastreColor, '#f43f5e');
    assert.strictEqual(contract.overrides.hasExplicitBaseMap, false);
    assert.strictEqual(contract.overrides.hasExplicitMapTheme, false);
  });

  it('activates dark surface, dark minimap tiles, and high-contrast light labels when baseMap is dark in light app mode', () => {
    const contract = resolveMapThemeContract({
      resolvedAppTheme: 'light',
      explicitBaseMap: 'dark',
      explicitMapTheme: 'analyst-neutral',
    });

    assert.strictEqual(contract.resolvedAppTheme, 'light');
    assert.strictEqual(contract.isDarkSurface, true);
    assert.strictEqual(contract.canvasBackground, '#0f172a');
    assert.strictEqual(contract.miniMapTileUrl, MINIMAP_TILE_URLS.dark);
    assert.strictEqual(contract.vectorThemeConfig.highContrast, true);
    assert.strictEqual(contract.vectorThemeConfig.labelColor, '#f8fafc');
    assert.strictEqual(contract.vectorThemeConfig.haloColor, '#0f172a');
    assert.strictEqual(contract.vectorThemeConfig.cadastreColor, '#38bdf8');
    assert.strictEqual(contract.overrides.hasExplicitBaseMap, true);
  });

  it('preserves high-contrast-review palette while synchronizing dark surface properties', () => {
    const cfg = resolveVectorThemeConfig('high-contrast-review', true);
    assert.strictEqual(cfg.cadastreColor, '#fbbf24');
    assert.strictEqual(cfg.cadastreWidth, 2.0);
    assert.strictEqual(cfg.highContrast, true);
    assert.strictEqual(cfg.labelColor, '#ffffff');
    assert.strictEqual(cfg.haloColor, '#0f172a');
  });
});

describe('MapThemeProvider reactivity, memoization, and override precedence', () => {
  it('resolves system theme live via prefers-color-scheme: dark media query changes', async () => {
    await withDom(
      async ({ mount, triggerSystemDarkChange }) => {
        let latest: MapThemeContextValue | null = null;
        const Observer: React.FC = () => {
          latest = useMapTheme();
          return null;
        };

        await mount(
          <ThemeProvider defaultTheme="system" storageKey="test-map-theme-sys">
            <MapThemeProvider>
              <Observer />
            </MapThemeProvider>
          </ThemeProvider>
        );

        assert.ok(latest);
        assert.strictEqual(latest.resolvedAppTheme, 'light');
        assert.strictEqual(latest.isDarkSurface, false);
        assert.strictEqual(latest.canvasBackground, '#f8fafc');
        assert.strictEqual(latest.miniMapTileUrl, MINIMAP_TILE_URLS.light);

        await act(async () => {
          triggerSystemDarkChange(true);
        });

        assert.strictEqual(latest.resolvedAppTheme, 'dark');
        assert.strictEqual(latest.isDarkSurface, true);
        assert.strictEqual(latest.canvasBackground, '#0f172a');
        assert.strictEqual(latest.miniMapTileUrl, MINIMAP_TILE_URLS.dark);
        assert.strictEqual(latest.vectorThemeConfig.labelColor, '#f8fafc');
        assert.strictEqual(latest.vectorThemeConfig.haloColor, '#0f172a');

        await act(async () => {
          triggerSystemDarkChange(false);
        });

        assert.strictEqual(latest.resolvedAppTheme, 'light');
        assert.strictEqual(latest.isDarkSurface, false);
        assert.strictEqual(latest.canvasBackground, '#f8fafc');
      },
      { systemDark: false }
    );
  });

  it('memoizes the context value across unrelated parent re-renders', async () => {
    await withDom(async ({ container, mount }) => {
      const observedValues: MapThemeContextValue[] = [];

      const Consumer: React.FC = () => {
        const ctx = useMapTheme();
        observedValues.push(ctx);
        return null;
      };

      const Parent: React.FC = () => {
        const [tick, setTick] = useState(0);
        return (
          <ThemeProvider defaultTheme="light" storageKey="test-map-theme-memo">
            <MapThemeProvider>
              <button type="button" id="rerender-btn" onClick={() => setTick((t) => t + 1)}>
                {tick}
              </button>
              <Consumer />
            </MapThemeProvider>
          </ThemeProvider>
        );
      };

      await mount(<Parent />);
      const initialValue = observedValues[observedValues.length - 1];
      assert.ok(initialValue);

      const btn = container.querySelector('#rerender-btn') as HTMLButtonElement;
      await act(async () => {
        btn.click();
      });

      const afterValue = observedValues[observedValues.length - 1];
      assert.strictEqual(
        afterValue,
        initialValue,
        'MapThemeContext value reference must stay identical across unrelated parent re-renders'
      );
    });
  });

  it('preserves explicit satellite basemap override across app dark-mode toggles and restores derived defaults on resetOverrides()', async () => {
    await withDom(async ({ container, mount }) => {
      let latest: MapThemeContextValue | null = null;

      const Controls: React.FC = () => {
        const { setTheme } = useTheme();
        const mapTheme = useMapTheme();
        latest = mapTheme;
        return (
          <div>
            <button type="button" id="set-dark-app" onClick={() => setTheme('dark')}>
              Dark App
            </button>
            <button type="button" id="set-light-app" onClick={() => setTheme('light')}>
              Light App
            </button>
            <button type="button" id="set-sat" onClick={() => mapTheme.setBaseMapOverride('satellite')}>
              Satellite
            </button>
            <button type="button" id="reset-ovr" onClick={() => mapTheme.resetOverrides()}>
              Reset
            </button>
          </div>
        );
      };

      await mount(
        <ThemeProvider defaultTheme="light" storageKey="test-map-theme-override">
          <MapThemeProvider>
            <Controls />
          </MapThemeProvider>
        </ThemeProvider>
      );

      assert.ok(latest);
      assert.strictEqual(latest.baseMap, 'hybrid');

      await act(async () => {
        (container.querySelector('#set-sat') as HTMLButtonElement).click();
      });
      assert.strictEqual(latest.baseMap, 'satellite');
      assert.strictEqual(latest.overrides.hasExplicitBaseMap, true);

      // Toggle app dark mode — satellite override must stay intact while dark surface aligns
      await act(async () => {
        (container.querySelector('#set-dark-app') as HTMLButtonElement).click();
      });
      assert.strictEqual(latest.resolvedAppTheme, 'dark');
      assert.strictEqual(latest.baseMap, 'satellite');
      assert.strictEqual(latest.isDarkSurface, true);
      assert.strictEqual(latest.canvasBackground, '#0f172a');
      assert.strictEqual(latest.miniMapTileUrl, MINIMAP_TILE_URLS.dark);

      // Reset overrides — basemap snaps back to theme-synced dark basemap
      await act(async () => {
        (container.querySelector('#reset-ovr') as HTMLButtonElement).click();
      });
      assert.strictEqual(latest.overrides.hasExplicitBaseMap, false);
      assert.strictEqual(latest.baseMap, 'dark');
    });
  });

  it('respects URL initialBaseMap override on first mount even when app theme is dark', async () => {
    await withDom(async ({ mount }) => {
      let latest: MapThemeContextValue | null = null;
      const Observer: React.FC = () => {
        latest = useMapTheme();
        return null;
      };

      await mount(
        <ThemeProvider defaultTheme="dark" storageKey="test-map-theme-url-override">
          <MapThemeProvider initialBaseMap="terrain" hasInitialBaseMapOverride={true}>
            <Observer />
          </MapThemeProvider>
        </ThemeProvider>
      );

      assert.ok(latest);
      assert.strictEqual(latest.resolvedAppTheme, 'dark');
      assert.strictEqual(latest.baseMap, 'terrain');
      assert.strictEqual(latest.overrides.hasExplicitBaseMap, true);
      assert.strictEqual(latest.canvasBackground, '#0f172a');
    });
  });
});

describe('Vector label dark-surface adaptation & minimap semantic tokens', () => {
  it('adapts default slate text and white halo in buildSymbologyLabelLayer when dark surface is active', () => {
    const darkConfig = resolveVectorThemeConfig('analyst-neutral', true);
    const layer = buildSymbologyLabelLayer(
      'erf_boundaries',
      {
        enabled: true,
        field: 'ERF_NO',
        fontSize: 11,
        fontFamily: 'Noto Sans Regular',
        textColor: '#1e293b',
        haloColor: '#ffffff',
        haloWidth: 1.5,
        placement: 'point',
        minZoom: 10,
        maxZoom: 22,
        allowOverlap: false,
        minDistance: 100,
      },
      'src-erf_boundaries',
      darkConfig
    );

    assert.ok(layer && 'paint' in layer);
    const paint = layer.paint as Record<string, unknown>;
    assert.strictEqual(paint['text-color'], '#f8fafc');
    assert.strictEqual(paint['text-halo-color'], '#0f172a');
  });

  it('preserves explicit custom label accent colors on dark surfaces', () => {
    const darkConfig = resolveVectorThemeConfig('dark-intelligence', true);
    const layer = buildSymbologyLabelLayer(
      'erf_boundaries',
      {
        enabled: true,
        field: 'ERF_NO',
        fontSize: 11,
        fontFamily: 'Noto Sans Regular',
        textColor: '#38bdf8',
        haloColor: '#111827',
        haloWidth: 1.5,
        placement: 'point',
        minZoom: 10,
        maxZoom: 22,
        allowOverlap: false,
        minDistance: 100,
      },
      'src-erf_boundaries',
      darkConfig
    );

    assert.ok(layer && 'paint' in layer);
    const paint = layer.paint as Record<string, unknown>;
    assert.strictEqual(paint['text-color'], '#38bdf8');
    assert.strictEqual(paint['text-halo-color'], '#111827');
  });

  it('OverviewMiniMap coordinate pill uses semantic dark-aware role tokens instead of inverted surface-900', () => {
    const miniMapSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/map/OverviewMiniMap.tsx'),
      'utf8'
    );
    assert.ok(miniMapSource.includes('bg-elevated/90'), 'OverviewMiniMap pill must use bg-elevated semantic token');
    assert.ok(miniMapSource.includes('border-border-default/70'), 'OverviewMiniMap pill must use border-border-default semantic token');
    assert.ok(miniMapSource.includes('text-fg-secondary'), 'OverviewMiniMap pill must use text-fg-secondary semantic token');
    assert.ok(!miniMapSource.includes('bg-surface-900/85'), 'OverviewMiniMap pill must not use inverted bg-surface-900/85');
  });
});
