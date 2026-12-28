/**
 * ============================================================
 * FILE: src/components/map/__tests__/MapLibreControlsCss.unit.test.ts
 * PURPOSE:
 *   Static CSS contract tests verifying MapLibre GL control selectors,
 *   44px touch targets, semantic theme token styling, and .dark mode
 *   overrides in src/index.css.
 *
 * RESPONSIBILITIES:
 *   - Verify zero misspelled .maplibre-ctrl-group selectors remain
 *   - Verify .maplibregl-ctrl-group glass, button, and .map-is-moving rules
 *   - Verify !h-10 !w-10 is absent from .maplibregl-ctrl-group button
 *   - Verify semantic theme tokens (--bg-elevated, --fg-primary,
 *     --fg-secondary, --border-default, --focus-ring) style all native
 *     MapLibre controls and popups
 *   - Verify .dark overrides exist for controls, links, scale, popup tips,
 *     and SVG button icons
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered node:test unit suite guarding MapLibre theme parity.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..');
const CSS = fs.readFileSync(path.join(REPO_ROOT, 'src/index.css'), 'utf8');

describe('MapLibre control selectors & dark-mode semantic token overrides', () => {
  it('removes all misspelled .maplibre-ctrl-group selectors from src/index.css', () => {
    const cssWithoutComments = CSS.replace(/\/\*[\s\S]*?\*\//g, '');
    assert.doesNotMatch(
      cssWithoutComments,
      /\.maplibre-ctrl-group\b/,
      'Misspelled .maplibre-ctrl-group selector must not exist in src/index.css',
    );
  });

  it('defines .maplibregl-ctrl-group, button, and .map-is-moving auto-fade rules without !h-10 !w-10', () => {
    assert.match(CSS, /\.maplibregl-ctrl-group\s*\{[^}]*background-color:\s*var\(--bg-elevated\)\s*!important;/s);
    assert.match(CSS, /\.map-is-moving\s+\.maplibregl-ctrl-group\s*\{[^}]*opacity-30[^}]*scale-75/s);

    const buttonBlock = CSS.match(/\.maplibregl-ctrl-group\s+button\s*\{([^}]*)\}/);
    assert.ok(buttonBlock, 'Expected .maplibregl-ctrl-group button rule');
    assert.doesNotMatch(buttonBlock[1], /!h-10|!w-10/, 'Must not override 44px touch target with !h-10 !w-10');
  });

  it('styles native MapLibre controls and popups using semantic theme tokens', () => {
    assert.match(CSS, /\.maplibregl-ctrl-attrib\s*\{[^}]*background-color:\s*var\(--bg-elevated\)\s*!important;[^}]*color:\s*var\(--fg-secondary\)\s*!important;/s);
    assert.match(CSS, /\.maplibregl-ctrl-attrib\.maplibregl-compact\s*\{[^}]*background-color:\s*var\(--bg-elevated\)\s*!important;/s);
    assert.match(CSS, /\.maplibregl-ctrl-attrib-button\s*\{[^}]*background-repeat:\s*no-repeat\s*!important;[^}]*background-position:\s*center\s*!important;/s);
    assert.match(CSS, /\.maplibregl-ctrl-scale\s*\{[^}]*background-color:\s*var\(--bg-elevated\)\s*!important;[^}]*color:\s*var\(--fg-primary\)\s*!important;/s);
    assert.match(CSS, /\.maplibregl-popup-content\s*\{[^}]*background-color:\s*var\(--bg-elevated\)\s*!important;[^}]*color:\s*var\(--fg-primary\)\s*!important;/s);
    assert.match(CSS, /\.maplibregl-popup-anchor-bottom\s+\.maplibregl-popup-tip[^{]*\{[^}]*border-top-color:\s*var\(--bg-elevated\)\s*!important;/s);
    assert.match(CSS, /\.maplibregl-popup-close-button\s*\{[^}]*color:\s*var\(--fg-secondary\)\s*!important;/s);
    assert.match(CSS, /\.maplibregl-ctrl\s+button\s*\{[^}]*min-height:\s*44px\s*!important;[^}]*min-width:\s*44px\s*!important;/s);
    assert.match(CSS, /\.maplibregl-ctrl\s+button:focus-visible\s*\{[^}]*outline:\s*2px\s+solid\s+var\(--focus-ring\)\s*!important;/s);
  });

  it('defines explicit .dark overrides for MapLibre controls, links, popups, and SVG icons', () => {
    assert.match(CSS, /\.dark\s+\.maplibregl-ctrl-group\s*\{[^}]*background-color:\s*var\(--bg-elevated\)\s*!important;/s);
    assert.match(CSS, /\.dark\s+\.maplibregl-ctrl-group\s+button\s+\.maplibregl-ctrl-icon\s*\{[^}]*filter:\s*invert\(1\)/s);
    assert.match(CSS, /\.dark\s+\.maplibregl-ctrl-attrib\.maplibregl-compact\s*\{[^}]*background-color:\s*var\(--bg-elevated\)\s*!important;/s);
    assert.match(CSS, /\.dark\s+\.maplibregl-ctrl-attrib\s+a\s*\{[^}]*color:\s*var\(--fg-primary\)\s*!important;/s);
    assert.match(CSS, /\.dark\s+\.maplibregl-ctrl-attrib-button\s*\{[^}]*background-color:\s*var\(--bg-elevated\)\s*!important;/s);
    assert.match(CSS, /\.dark\s+\.maplibregl-ctrl-scale\s*\{[^}]*background-color:\s*var\(--bg-elevated\)\s*!important;/s);
    assert.match(CSS, /\.dark\s+\.maplibregl-popup-content\s*\{[^}]*background-color:\s*var\(--bg-elevated\)\s*!important;/s);
    assert.match(CSS, /\.dark\s+\.maplibregl-popup-anchor-bottom\s+\.maplibregl-popup-tip[^{]*\{[^}]*border-top-color:\s*var\(--bg-elevated\)\s*!important;/s);
  });
});
