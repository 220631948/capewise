/**
 * ============================================================
 * FILE: src/components/ui/__tests__/ViewportHudShell.unit.test.tsx
 * PURPOSE:
 *   Unit and contract tests for ViewportHudShell, ViewportHudSlot,
 *   ViewportHudBottomSheet, and shared HUD safe-area CSS tokens.
 *
 * RESPONSIBILITIES:
 *   - Verify ViewportHudShell has zero GIS/MapLibre/Turf runtime imports
 *   - Verify shared safe-area tokens exist in src/index.css and MapLibre
 *     attribution button disables background-repeat and centers the icon
 *   - Verify ViewportHudShell/ViewportHudSlot/ViewportHudBottomSheet render
 *     expected zone attributes, safe-area classes, and default-collapsed state
 *
 * ARCHITECTURE ROLE:
 *   Node test runner unit suite for the unified responsive HUD layout system.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  ViewportHudShell,
  ViewportHudSlot,
  ViewportHudBottomSheet,
} from '../ViewportHudShell';

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..');

describe('ViewportHudShell & shared HUD safe-area tokens', () => {
  it('contains zero MapLibre, Turf, or GIS runtime imports', () => {
    const source = fs.readFileSync(
      path.join(REPO_ROOT, 'src/components/ui/ViewportHudShell.tsx'),
      'utf8',
    );
    assert.doesNotMatch(source, /from\s+['"]maplibre-gl['"]/);
    assert.doesNotMatch(source, /from\s+['"]react-map-gl/);
    assert.doesNotMatch(source, /from\s+['"]@turf\//);
    // Only type-only import from overlayRegistryStore is allowed
    const storeImport = source.match(/import\s+[^;]*overlayRegistryStore['"]/);
    if (storeImport) {
      assert.match(storeImport[0], /^import\s+type\s+/);
    }
  });

  it('defines shared safe-area tokens, removes dead .maplibre-ctrl-group rules, and defines React HUD auto-fade & popup shell rules in src/index.css', () => {
    const css = fs.readFileSync(path.join(REPO_ROOT, 'src/index.css'), 'utf8');
    assert.match(css, /--hud-top-inset:\s*calc\(env\(safe-area-inset-top/);
    assert.match(css, /--hud-bottom-inset:\s*calc\(env\(safe-area-inset-bottom/);
    assert.match(css, /--hud-side-inset:\s*calc\(max\(env\(safe-area-inset-left/);
    assert.doesNotMatch(css, /\.maplibre-ctrl-group\b/);
    assert.match(css, /\.map-is-moving\s+\[data-hud-auto-fade="true"\]/);
    assert.match(css, /\.capewise-map-popup\s+\.maplibregl-popup-content/);
    assert.match(
      css,
      /\.maplibregl-ctrl-attrib-button\s*\{[^}]*background-repeat:\s*no-repeat\s*!important;[^}]*background-position:\s*center\s*!important;/s,
    );
  });

  it('renders ViewportHudShell and named slots (including bottom-left) with safe-area CSS token classes', () => {
    const html = renderToStaticMarkup(
      <ViewportHudShell positioning="absolute" ariaLabel="Test HUD">
        <ViewportHudSlot zone="top-right" dataOverlayId="controls">
          <button type="button">Zoom</button>
        </ViewportHudSlot>
        <ViewportHudSlot zone="bottom-left" dataOverlayId="scale">
          <span>500 m</span>
        </ViewportHudSlot>
        <ViewportHudSlot zone="bottom-center" dataOverlayId="telemetry">
          <span>EPSG:4326</span>
        </ViewportHudSlot>
      </ViewportHudShell>,
    );

    assert.match(html, /data-hud-shell="true"/);
    assert.match(html, /data-hud-zone="top-right"/);
    assert.match(html, /top-\[var\(--hud-top-inset\)\]/);
    assert.match(html, /right-\[var\(--hud-side-inset\)\]/);
    assert.match(html, /data-hud-zone="bottom-left"/);
    assert.match(html, /left-\[var\(--hud-side-inset\)\]/);
    assert.match(html, /data-hud-zone="bottom-center"/);
    assert.match(html, /bottom-\[var\(--hud-bottom-inset\)\]/);
  });

  it('renders ViewportHudBottomSheet collapsed by default on mobile with 44px touch target', () => {
    const html = renderToStaticMarkup(
      <ViewportHudShell>
        <ViewportHudBottomSheet title="Cape Town 3D Explorer" defaultMobileOpen={false}>
          <div>Explorer Content</div>
        </ViewportHudBottomSheet>
      </ViewportHudShell>,
    );

    assert.match(html, /data-hud-zone="bottom-sheet"/);
    assert.match(html, /data-hud-sheet-open="false"/);
    assert.match(html, /aria-expanded="false"/);
    assert.match(html, /min-h-\[44px\]/);
    assert.match(html, /Explorer Content/);
  });
});
