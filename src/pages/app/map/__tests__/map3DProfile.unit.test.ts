/**
 * ============================================================
 * FILE: src/pages/app/map/__tests__/map3DProfile.unit.test.ts
 * PURPOSE:
 *   WebGL-free unit tests verifying the basemap-adaptive 3D cartographic
 *   profile resolver (`map3DProfile.ts`) across every supported basemap
 *   family and map theme (`dark`, `hybrid`, `satellite`, `streets`, `terrain`,
 *   and `high-contrast-review`).
 *
 * RESPONSIBILITIES:
 *   - Verify surface family classification precedence (`high-contrast` >
 *     `imagery` > `dark-vector` > `light-vector`)
 *   - Verify height-interpolated `fill-extrusion-color` expressions,
 *     vertical gradient enablement, and distinct ramps per basemap family
 *   - Verify dark-surface hillshade avoids `#ffffff` glare highlights
 *   - Verify coordinated MapLibre 3D `light` specifications and determinism
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit test suite executed by `npm run test:discover` and
 *   `npm run gates`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../map3DProfile
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveMap3DProfile,
  resolveMap3DSurfaceFamily,
  type Map3DHeightColorExpression,
} from '../map3DProfile';

function extractRampColors(expr: Map3DHeightColorExpression): string[] {
  const colors: string[] = [];
  for (let i = 4; i < expr.length; i += 2) {
    colors.push(String(expr[i]));
  }
  return colors;
}

function extractRampStops(expr: Map3DHeightColorExpression): number[] {
  const stops: number[] = [];
  for (let i = 3; i < expr.length; i += 2) {
    stops.push(Number(expr[i]));
  }
  return stops;
}

describe('map3DProfile — surface family classification', () => {
  it('classifies dark vector, imagery, light vector, and high-contrast-review surfaces accurately', () => {
    assert.strictEqual(
      resolveMap3DSurfaceFamily({ mapTheme: 'dark-intelligence', baseMap: 'dark', isDarkSurface: true }),
      'dark-vector',
    );
    assert.strictEqual(
      resolveMap3DSurfaceFamily({ mapTheme: 'analyst-neutral', baseMap: 'dark', isDarkSurface: true }),
      'dark-vector',
    );
    assert.strictEqual(
      resolveMap3DSurfaceFamily({ mapTheme: 'analyst-neutral', baseMap: 'hybrid', isDarkSurface: false }),
      'imagery',
    );
    assert.strictEqual(
      resolveMap3DSurfaceFamily({ mapTheme: 'dark-intelligence', baseMap: 'satellite', isDarkSurface: true }),
      'imagery',
    );
    assert.strictEqual(
      resolveMap3DSurfaceFamily({ mapTheme: 'analyst-neutral', baseMap: 'streets', isDarkSurface: false }),
      'light-vector',
    );
    assert.strictEqual(
      resolveMap3DSurfaceFamily({ mapTheme: 'analyst-neutral', baseMap: 'terrain', isDarkSurface: false }),
      'light-vector',
    );
    assert.strictEqual(
      resolveMap3DSurfaceFamily({ mapTheme: 'high-contrast-review', baseMap: 'dark', isDarkSurface: true }),
      'high-contrast',
    );
    assert.strictEqual(
      resolveMap3DSurfaceFamily({ mapTheme: 'high-contrast-review', baseMap: 'hybrid', isDarkSurface: false }),
      'high-contrast',
    );
  });
});

describe('map3DProfile — building extrusion ramps, hillshade, and lighting', () => {
  it('produces distinct height-interpolated building extrusion ramps with vertical gradients across every basemap family', () => {
    const dark = resolveMap3DProfile({ mapTheme: 'dark-intelligence', baseMap: 'dark', isDarkSurface: true });
    const hybrid = resolveMap3DProfile({ mapTheme: 'analyst-neutral', baseMap: 'hybrid', isDarkSurface: false });
    const satellite = resolveMap3DProfile({ mapTheme: 'analyst-neutral', baseMap: 'satellite', isDarkSurface: false });
    const streets = resolveMap3DProfile({ mapTheme: 'analyst-neutral', baseMap: 'streets', isDarkSurface: false });
    const highContrast = resolveMap3DProfile({ mapTheme: 'high-contrast-review', baseMap: 'dark', isDarkSurface: true });

    // Satellite and hybrid share the imagery family
    assert.deepStrictEqual(hybrid, satellite);

    const distinctProfiles = [dark, hybrid, streets, highContrast];
    const rampSignatures = new Set<string>();

    for (const profile of distinctProfiles) {
      const expr = profile.buildingsPaint['fill-extrusion-color'];
      assert.strictEqual(expr[0], 'interpolate');
      assert.deepStrictEqual(expr[1], ['linear']);
      assert.deepStrictEqual(expr[2], ['coalesce', ['get', 'render_height'], 0]);

      const stops = extractRampStops(expr);
      const colors = extractRampColors(expr);
      assert.ok(stops.length >= 4, `${profile.surfaceFamily} should have at least 4 height stops`);
      assert.strictEqual(stops.length, colors.length);
      for (let i = 1; i < stops.length; i += 1) {
        assert.ok(stops[i] > stops[i - 1], `${profile.surfaceFamily} height stops must be strictly ascending`);
      }

      assert.deepStrictEqual(profile.buildingsPaint['fill-extrusion-height'], ['coalesce', ['get', 'render_height'], 0]);
      assert.deepStrictEqual(profile.buildingsPaint['fill-extrusion-base'], ['coalesce', ['get', 'render_min_height'], 0]);
      assert.strictEqual(profile.buildingsPaint['fill-extrusion-vertical-gradient'], true);
      assert.ok(
        profile.buildingsPaint['fill-extrusion-opacity'] > 0.65 &&
          profile.buildingsPaint['fill-extrusion-opacity'] <= 1,
        `${profile.surfaceFamily} opacity should be > 0.65 and <= 1`,
      );

      rampSignatures.add(colors.join(','));
    }

    assert.strictEqual(
      rampSignatures.size,
      4,
      'dark, imagery, light-vector, and high-contrast-review must produce distinct extrusion ramps',
    );

    // Dark vector ramp must not fall back to the old #1e293b flat fill that blended into dark tiles
    const darkColors = extractRampColors(dark.buildingsPaint['fill-extrusion-color']);
    assert.ok(!darkColors.includes('#1e293b'), 'dark-vector ramp must not use #1e293b');
  });

  it('uses dark-tuned hillshade and lighting in dark mode without hardcoded #ffffff highlights', () => {
    const dark = resolveMap3DProfile({ mapTheme: 'dark-intelligence', baseMap: 'dark', isDarkSurface: true });
    assert.notStrictEqual(
      dark.hillshadePaint['hillshade-highlight-color'].toLowerCase(),
      '#ffffff',
      'dark-mode hillshade must not use harsh #ffffff highlight',
    );
    assert.notStrictEqual(
      dark.light.color.toLowerCase(),
      '#ffffff',
      'dark-mode 3D light should be softened below pure #ffffff',
    );
    assert.strictEqual(dark.light.anchor, 'viewport');
    assert.strictEqual(dark.light.position.length, 3);
    assert.ok(dark.light.intensity > 0 && dark.light.intensity < 0.5);

    const light = resolveMap3DProfile({ mapTheme: 'analyst-neutral', baseMap: 'streets', isDarkSurface: false });
    assert.notStrictEqual(
      dark.hillshadePaint['hillshade-shadow-color'],
      light.hillshadePaint['hillshade-shadow-color'],
      'dark and light hillshade shadows should differ',
    );
    assert.notStrictEqual(
      dark.hillshadePaint['hillshade-highlight-color'],
      light.hillshadePaint['hillshade-highlight-color'],
      'dark and light hillshade highlights should differ',
    );
  });

  it('is pure and deterministic across repeated invocations', () => {
    const first = resolveMap3DProfile({ mapTheme: 'dark-intelligence', baseMap: 'dark', isDarkSurface: true });
    const second = resolveMap3DProfile({ mapTheme: 'dark-intelligence', baseMap: 'dark', isDarkSurface: true });
    assert.deepStrictEqual(first, second);
  });
});
