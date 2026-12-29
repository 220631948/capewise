/**
 * ============================================================
 * FILE: src/pages/app/map/__tests__/hudOverlayPortal.unit.test.tsx
 * PURPOSE:
 *   Unit and DOM regression tests verifying the MapPage HUD overlay portal
 *   architecture: MapWorkspaceContext portal ref exposure, MapPresetSelector
 *   portaling + collision flipping + Escape/outside-click dismissal + focus
 *   restoration, critical alert portal wiring, and semantic z-index tokens.
 *
 * RESPONSIBILITIES:
 *   - Verify MapWorkspaceProvider exposes hudOverlayPortalRef and hudOverlayPortalElement
 *   - Verify MapPresetSelector portals backdrop and menu into the HUD overlay portal
 *     outside isolated zone wrappers, flips on tight top clearance, and returns focus
 *     to #preset-selector-trigger on Escape, backdrop click, and preset selection
 *   - Verify src/index.css defines --z-banner and @utility z-banner
 *   - Verify zone-level isolate boundaries remain on MapStatusZone, MapToolsZone, MapSearchZone
 *   - Verify zero raw numeric z-* classes remain in the migrated map and app pages
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite guarding the HUD overlay portal and z-index token contract.
 *
 * KEY ELEMENTS:
 *   - JSDOM + createRoot + act harness for MapPresetSelector + MapWorkspaceProvider
 *   - Static contract assertions for MapPage, zones, index.css, and migrated pages
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - react, react-dom/client, jsdom
 *   - @/pages/app/map/MapWorkspaceContext
 *   - @/components/map/MapPresetSelector
 *   - @/contexts/AuthContext
 *
 * DATA FLOW:
 *   Input: Rendered MapPresetSelector inside an isolated zone + workspace portal host
 *   Output: DOM ancestry, placement, dismissal, and focus assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Initial authoring for HUD overlay portal root implementation.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React, { act, useRef, useState, useCallback } from 'react';
import { JSDOM } from 'jsdom';
import { MapWorkspaceProvider, useMapWorkspace } from '@/pages/app/map/MapWorkspaceContext';
import { AuthContext } from '@/contexts/AuthContext';

interface DomHarness {
  window: JSDOM['window'];
  document: Document;
  container: HTMLElement;
  mount: (element: React.ReactElement) => Promise<void>;
  unmount: () => Promise<void>;
}

async function withDom(fn: (h: DomHarness) => Promise<void>): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/map',
  });

  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    localStorage: g.localStorage,
    actEnv: g.IS_REACT_ACT_ENVIRONMENT,
    getComputedStyle: g.getComputedStyle,
    HTMLElement: g.HTMLElement,
    Element: g.Element,
    Node: g.Node,
    KeyboardEvent: g.KeyboardEvent,
    MouseEvent: g.MouseEvent,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.HTMLElement = dom.window.HTMLElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.MouseEvent = dom.window.MouseEvent;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const harness: DomHarness = {
    window: dom.window,
    document: dom.window.document,
    container,
    mount: async (element: React.ReactElement) => {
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
    await fn(harness);
  } finally {
    await harness.unmount();
    g.window = prev.window;
    g.document = prev.document;
    g.localStorage = prev.localStorage;
    g.IS_REACT_ACT_ENVIRONMENT = prev.actEnv;
    g.getComputedStyle = prev.getComputedStyle;
    g.HTMLElement = prev.HTMLElement;
    g.Element = prev.Element;
    g.Node = prev.Node;
    g.KeyboardEvent = prev.KeyboardEvent;
    g.MouseEvent = prev.MouseEvent;
    dom.window.close();
  }
}

const mockAuthValue = {
  user: null,
  profile: null,
  loading: false,
  profileError: null,
  sessionExpired: false,
  signOut: async () => {},
  refreshProfile: async () => {},
  retryProfile: async () => {},
};

describe('HUD Overlay Portal Root', () => {
  it('MapWorkspaceProvider exposes bound hudOverlayPortalRef and hudOverlayPortalElement', async () => {
    await withDom(async ({ mount, document }) => {
      let observedPortalEl: HTMLDivElement | null = null;
      let observedRefEl: HTMLDivElement | null = null;

      const Consumer: React.FC = () => {
        const ws = useMapWorkspace();
        observedPortalEl = ws.hudOverlayPortalElement;
        observedRefEl = ws.hudOverlayPortalRef.current;
        return null;
      };

      const Host: React.FC = () => {
        const portalRef = useRef<HTMLDivElement | null>(null);
        const [portalEl, setPortalEl] = useState<HTMLDivElement | null>(null);
        const setHost = useCallback((node: HTMLDivElement | null) => {
          portalRef.current = node;
          setPortalEl(node);
        }, []);

        return (
          <MapWorkspaceProvider
            hudOverlayPortalRef={portalRef}
            hudOverlayPortalElement={portalEl}
          >
            <Consumer />
            <div ref={setHost} data-overlay-id="map-hud-overlay-portal" />
          </MapWorkspaceProvider>
        );
      };

      await mount(<Host />);
      const portalDomNode = document.querySelector('[data-overlay-id="map-hud-overlay-portal"]');
      assert.ok(portalDomNode, 'portal host must be mounted');
      assert.strictEqual(observedPortalEl, portalDomNode);
      assert.strictEqual(observedRefEl, portalDomNode);
    });
  });

  it('MapPresetSelector portals backdrop and menu into HUD overlay portal, flips on collision, and restores focus', async () => {
    await withDom(async ({ mount, document, window }) => {
      const { MapPresetSelector } = await import('@/components/map/MapPresetSelector');
      let selectedLayers: string[] = [];

      const Harness: React.FC = () => {
        const portalRef = useRef<HTMLDivElement | null>(null);
        const [portalEl, setPortalEl] = useState<HTMLDivElement | null>(null);
        const setHost = useCallback((node: HTMLDivElement | null) => {
          portalRef.current = node;
          setPortalEl(node);
        }, []);

        return (
          <AuthContext.Provider value={mockAuthValue as never}>
            <MapWorkspaceProvider
              hudOverlayPortalRef={portalRef}
              hudOverlayPortalElement={portalEl}
            >
              <div data-zone="map-status" className="isolate z-[var(--z-controls,20)]">
                <MapPresetSelector
                  activeLayers={['wcgp-cadastre-vector']}
                  onSelectPreset={(layers) => {
                    selectedLayers = layers;
                  }}
                />
              </div>
              <div
                ref={setHost}
                data-overlay-id="map-hud-overlay-portal"
                className="pointer-events-none absolute inset-0 z-drawer"
              />
            </MapWorkspaceProvider>
          </AuthContext.Provider>
        );
      };

      await mount(<Harness />);

      const statusZone = document.querySelector('[data-zone="map-status"]')!;
      const portalHost = document.querySelector('[data-overlay-id="map-hud-overlay-portal"]') as HTMLElement;
      const trigger = document.getElementById('preset-selector-trigger') as HTMLButtonElement;
      assert.ok(trigger, '#preset-selector-trigger must render');

      // Simulate tight top space so collision flip places popover below trigger
      portalHost.getBoundingClientRect = () =>
        ({ top: 0, left: 0, right: 1280, bottom: 800, width: 1280, height: 800, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
      trigger.getBoundingClientRect = () =>
        ({ top: 40, left: 900, right: 1020, bottom: 84, width: 120, height: 44, x: 900, y: 40, toJSON: () => ({}) }) as DOMRect;

      // Open menu
      await act(async () => {
        trigger.click();
      });

      const backdrop = portalHost.querySelector('[data-overlay-id="map-preset-selector-backdrop"]') as HTMLElement | null;
      const menu = portalHost.querySelector('[data-overlay-id="map-preset-selector"]') as HTMLElement | null;
      assert.ok(backdrop, 'backdrop must render inside map-hud-overlay-portal');
      assert.ok(menu, 'preset menu must render inside map-hud-overlay-portal');
      assert.strictEqual(statusZone.contains(menu), false, 'preset menu must not remain inside isolated map-status zone');
      assert.strictEqual(menu.getAttribute('data-placement'), 'bottom', 'menu must flip below when top clearance is tight');

      // Escape closes and returns focus to #preset-selector-trigger
      await act(async () => {
        window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        await Promise.resolve();
      });
      assert.strictEqual(portalHost.querySelector('[data-overlay-id="map-preset-selector"]'), null, 'Escape must dismiss preset menu');
      assert.strictEqual(document.activeElement, trigger, 'Escape must return focus to #preset-selector-trigger');

      // Reopen with ample space above -> default top placement
      trigger.getBoundingClientRect = () =>
        ({ top: 680, left: 900, right: 1020, bottom: 724, width: 120, height: 44, x: 900, y: 680, toJSON: () => ({}) }) as DOMRect;

      await act(async () => {
        trigger.click();
      });
      const menuReopened = portalHost.querySelector('[data-overlay-id="map-preset-selector"]') as HTMLElement | null;
      assert.ok(menuReopened, 'menu should reopen');
      assert.strictEqual(menuReopened.getAttribute('data-placement'), 'top', 'menu should anchor above when space permits');

      // Backdrop click dismisses and returns focus
      const backdropReopened = portalHost.querySelector('[data-overlay-id="map-preset-selector-backdrop"]') as HTMLElement;
      await act(async () => {
        backdropReopened.click();
        await Promise.resolve();
      });
      assert.strictEqual(portalHost.querySelector('[data-overlay-id="map-preset-selector"]'), null, 'backdrop click must dismiss menu');
      assert.strictEqual(document.activeElement, trigger, 'backdrop click must return focus to #preset-selector-trigger');

      // Reopen and select a preset -> invokes callback, closes, returns focus
      await act(async () => {
        trigger.click();
      });
      const presetBtn = Array.from(portalHost.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Transit & Urban Mobility')
      );
      assert.ok(presetBtn, 'system preset option must exist');
      await act(async () => {
        presetBtn.click();
        await Promise.resolve();
      });
      assert.deepStrictEqual(selectedLayers, ['wcgp-cadastre-vector', 'odp_myciti_stops']);
      assert.strictEqual(portalHost.querySelector('[data-overlay-id="map-preset-selector"]'), null);
      assert.strictEqual(document.activeElement, trigger);
    });
  });

  it('defines --z-banner, preserves zone isolate boundaries, and removes raw numeric z-* from migrated files', () => {
    const repoRoot = process.cwd();
    const indexCss = fs.readFileSync(path.join(repoRoot, 'src/index.css'), 'utf8');
    assert.match(indexCss, /--z-banner:\s*20;/, 'src/index.css must define --z-banner');
    assert.match(indexCss, /@utility\s+z-banner\s*\{[\s\S]*?z-index:\s*var\(--z-banner\);/, 'src/index.css must define @utility z-banner');

    const mapPageSrc = fs.readFileSync(path.join(repoRoot, 'src/pages/app/MapPage.tsx'), 'utf8');
    assert.match(mapPageSrc, /data-overlay-id="map-hud-overlay-portal"/, 'MapPage must mount map-hud-overlay-portal');
    assert.match(mapPageSrc, /data-overlay-id="map-critical-alerts"/, 'MapPage must render critical alerts container');
    assert.match(mapPageSrc, /createPortal\(criticalAlertsContent,\s*hudOverlayPortalElement\)/, 'MapPage must portal critical alerts');
    assert.match(mapPageSrc, /\bz-banner\b/, 'MapPage must use canonical z-banner utility');
    assert.doesNotMatch(mapPageSrc, /z-\[var\(--z-banner/, 'MapPage must not keep fallback arbitrary --z-banner syntax');

    for (const zoneFile of [
      'src/pages/app/map/MapStatusZone.tsx',
      'src/pages/app/map/MapToolsZone.tsx',
      'src/pages/app/map/MapSearchZone.tsx',
    ]) {
      const src = fs.readFileSync(path.join(repoRoot, zoneFile), 'utf8');
      assert.match(src, /\bisolate\b/, `${zoneFile} must retain zone-level isolate boundary`);
    }

    const migratedFiles = [
      'src/pages/app/Map3DPage.tsx',
      'src/components/map/OsintDrawer.tsx',
      'src/components/map/LayerPanel.tsx',
      'src/components/map/OverviewMiniMap.tsx',
      'src/pages/app/DealsPage.tsx',
      'src/pages/app/TenantSettingsPage.tsx',
    ];
    const rawNumericZPattern = /(?:^|[\s"'`:])z-(?:0|10|20|30|40|50|\[\d+\])(?=[\s"'`]|$)/;
    for (const file of migratedFiles) {
      const src = fs.readFileSync(path.join(repoRoot, file), 'utf8');
      assert.doesNotMatch(src, rawNumericZPattern, `${file} must not contain raw numeric z-* utilities`);
    }
  });
});
