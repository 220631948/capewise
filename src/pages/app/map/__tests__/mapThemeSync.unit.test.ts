/**
 * ============================================================
 * FILE: src/pages/app/map/__tests__/mapThemeSync.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying theme-to-basemap derivation, explicit user/URL/saved
 *   override precedence, dark vector themeConfig resolution, MapLibre canvas
 *   background colors, OverviewMiniMap tile selection and semantic pill tokens,
 *   and 3D building extrusion paint resolution.
 *
 * RESPONSIBILITIES:
 *   - Verify deriveDefaultBaseMap precedence rules
 *   - Verify hasPersistedLocalBaseMap distinguishes saved sessions from cold starts
 *   - Verify resolveMapThemeConfig & resolveMapCanvasBackgroundColor for dark basemaps
 *   - Verify resolveOverviewMiniMapTileUrl and OverviewMiniMap.tsx semantic tokens
 *   - Verify resolve3DBuildingExtrusionPaint across dark, high-contrast, and light surfaces
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit test suite executed by `npm run test:discover` and `npm run gates`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - ../mapThemeSync
 *   - @/lib/mapLocalStateCleanup
 *   - @/components/map/ThematicStyles
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  deriveDefaultBaseMap,
  hasPersistedLocalBaseMap,
  OVERVIEW_DARK_TILE_URL,
  OVERVIEW_LIGHT_TILE_URL,
  resolve3DBuildingExtrusionPaint,
  resolveMapCanvasBackgroundColor,
  resolveMapThemeConfig,
  resolveOverviewMiniMapTileUrl,
} from '../mapThemeSync';
import { MAP_SESSION_STORAGE_KEY } from '@/lib/mapLocalStateCleanup';
import { buildZoningOutlineExpression } from '@/components/map/ThematicStyles';

describe('mapThemeSync — theme-to-basemap derivation and override precedence', () => {
  it('derives dark basemap in dark mode and hybrid in light mode when no overrides exist', () => {
    assert.strictEqual(deriveDefaultBaseMap('dark'), 'dark');
    assert.strictEqual(deriveDefaultBaseMap('light'), 'hybrid');
  });

  it('preserves explicit manual user override over URL, saved preference, and theme default', () => {
    assert.strictEqual(
      deriveDefaultBaseMap('dark', {
        urlBaseMap: 'streets',
        savedBaseMap: 'terrain',
        manualOverride: 'satellite',
      }),
      'satellite',
    );
    assert.strictEqual(
      deriveDefaultBaseMap('dark', {
        manualOverride: 'hybrid',
      }),
      'hybrid',
    );
  });

  it('preserves URL ?base= override over saved preference and theme default', () => {
    assert.strictEqual(
      deriveDefaultBaseMap('dark', {
        urlBaseMap: 'satellite',
        savedBaseMap: 'streets',
      }),
      'satellite',
    );
  });

  it('preserves saved preference over theme default when no URL or manual override is set', () => {
    assert.strictEqual(
      deriveDefaultBaseMap('dark', {
        savedBaseMap: 'hybrid',
      }),
      'hybrid',
    );
  });

  it('distinguishes explicit persisted localStorage basemap from empty or corrupt storage', () => {
    const map = new Map<string, string>();
    const mockStorage = { getItem: (key: string) => map.get(key) ?? null };

    assert.strictEqual(hasPersistedLocalBaseMap(mockStorage), false);

    map.set(MAP_SESSION_STORAGE_KEY, 'not-json');
    assert.strictEqual(hasPersistedLocalBaseMap(mockStorage), false);

    map.set(MAP_SESSION_STORAGE_KEY, JSON.stringify({ schemaVersion: 99, baseMap: 'satellite' }));
    assert.strictEqual(hasPersistedLocalBaseMap(mockStorage), false);

    map.set(MAP_SESSION_STORAGE_KEY, JSON.stringify({ schemaVersion: 1, baseMap: '' }));
    assert.strictEqual(hasPersistedLocalBaseMap(mockStorage), false);

    map.set(MAP_SESSION_STORAGE_KEY, JSON.stringify({ schemaVersion: 1, baseMap: 'satellite' }));
    assert.strictEqual(hasPersistedLocalBaseMap(mockStorage), true);
  });
});

describe('mapThemeSync — dark surface vector config and canvas background', () => {
  it('activates dark cadastre styling, bright labels, and highContrast when baseMap is dark in analyst-neutral theme', () => {
    const config = resolveMapThemeConfig('analyst-neutral', true);
    assert.strictEqual(config.highContrast, true);
    assert.strictEqual(config.labelColor, '#94a3b8');
    assert.strictEqual(config.cadastreColor, '#38bdf8');
    assert.strictEqual(config.cadastreOpacity, 0.8);
    assert.strictEqual(buildZoningOutlineExpression(config.highContrast), '#e2dfd6');
  });

  it('keeps light analyst-neutral styling when surface is light', () => {
    const config = resolveMapThemeConfig('analyst-neutral', false);
    assert.strictEqual(config.highContrast, false);
    assert.strictEqual(config.labelColor, '#1e293b');
    assert.strictEqual(config.cadastreColor, '#f43f5e');
    assert.strictEqual(buildZoningOutlineExpression(config.highContrast), '#ffffff');
  });

  it('preserves high-contrast-review styling regardless of isDarkSurface', () => {
    const config = resolveMapThemeConfig('high-contrast-review', true);
    assert.strictEqual(config.highContrast, true);
    assert.strictEqual(config.labelColor, '#ffffff');
    assert.strictEqual(config.cadastreColor, '#fbbf24');
  });

  it('resolves #0f172a canvas background for dark surfaces and #f8fafc for light surfaces', () => {
    assert.strictEqual(resolveMapCanvasBackgroundColor(true), '#0f172a');
    assert.strictEqual(resolveMapCanvasBackgroundColor(false), '#f8fafc');
  });
});

describe('mapThemeSync — OverviewMiniMap tile selection and semantic pill tokens', () => {
  it('selects World_Dark_Gray_Base on dark surfaces and World_Light_Gray_Base on light surfaces', () => {
    assert.strictEqual(resolveOverviewMiniMapTileUrl(true), OVERVIEW_DARK_TILE_URL);
    assert.ok(OVERVIEW_DARK_TILE_URL.includes('World_Dark_Gray_Base'));

    assert.strictEqual(resolveOverviewMiniMapTileUrl(false), OVERVIEW_LIGHT_TILE_URL);
    assert.ok(OVERVIEW_LIGHT_TILE_URL.includes('World_Light_Gray_Base'));
  });

  it('uses semantic tokens on OverviewMiniMap coordinate pill instead of inverted raw surface classes', () => {
    const filePath = path.resolve(process.cwd(), 'src/components/map/OverviewMiniMap.tsx');
    const source = fs.readFileSync(filePath, 'utf8');

    assert.ok(source.includes('bg-elevated/90'), 'coordinate pill should use bg-elevated semantic token');
    assert.ok(source.includes('border-border-default'), 'coordinate pill should use border-border-default semantic token');
    assert.ok(source.includes('text-fg-secondary'), 'coordinate pill should use text-fg-secondary semantic token');
    assert.ok(!source.includes('bg-surface-900/85'), 'coordinate pill must not use inverted bg-surface-900/85');
    assert.ok(!source.includes('border-surface-700/60'), 'coordinate pill must not use inverted border-surface-700/60');
    assert.ok(!source.includes('text-surface-300'), 'coordinate pill must not use inverted text-surface-300');
  });
});

describe('mapThemeSync — 3D building extrusion paint', () => {
  it('returns contrasting light slate extrusion paint on dark surfaces', () => {
    const darkBasemapPaint = resolve3DBuildingExtrusionPaint('analyst-neutral', true);
    assert.strictEqual(darkBasemapPaint['fill-extrusion-color'], '#94a3b8');
    assert.notStrictEqual(darkBasemapPaint['fill-extrusion-color'], '#1e293b');
    assert.strictEqual(darkBasemapPaint['fill-extrusion-opacity'], 0.82);
    assert.strictEqual(darkBasemapPaint['fill-extrusion-vertical-gradient'], true);

    const darkThemePaint = resolve3DBuildingExtrusionPaint('dark-intelligence', false);
    assert.strictEqual(darkThemePaint['fill-extrusion-color'], '#94a3b8');
    assert.strictEqual(darkThemePaint['fill-extrusion-opacity'], 0.82);
    assert.strictEqual(darkThemePaint['fill-extrusion-vertical-gradient'], true);
  });

  it('returns high-contrast extrusion paint for high-contrast-review regardless of isDarkSurface', () => {
    const highContrastDark = resolve3DBuildingExtrusionPaint('high-contrast-review', true);
    assert.strictEqual(highContrastDark['fill-extrusion-color'], '#cbd5e1');
    assert.strictEqual(highContrastDark['fill-extrusion-opacity'], 0.85);
    assert.strictEqual(highContrastDark['fill-extrusion-vertical-gradient'], true);

    const highContrastLight = resolve3DBuildingExtrusionPaint('high-contrast-review', false);
    assert.deepStrictEqual(highContrastLight, highContrastDark);
  });

  it('returns slate-800 extrusion paint for light and imagery surfaces', () => {
    const lightPaint = resolve3DBuildingExtrusionPaint('analyst-neutral', false);
    assert.strictEqual(lightPaint['fill-extrusion-color'], '#1e293b');
    assert.strictEqual(lightPaint['fill-extrusion-opacity'], 0.65);
    assert.strictEqual(lightPaint['fill-extrusion-vertical-gradient'], true);
  });
});
