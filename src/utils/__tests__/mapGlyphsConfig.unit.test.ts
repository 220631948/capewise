/**
 * ============================================================
 * FILE: src/utils/__tests__/mapGlyphsConfig.unit.test.ts
 * PURPOSE:
 *   Unit tests for `src/utils/mapGlyphsConfig.ts`, ensuring MapLibre
 *   glyph URLs resolve to managed CapeWise Azure Blob Storage and
 *   never fall back to `demotiles.maplibre.org`.
 *
 * RESPONSIBILITIES:
 *   - Verify DEFAULT_MAP_GLYPHS_URL targets CapeWise Azure Blob Storage
 *   - Verify valid HTTPS and root-relative VITE_MAP_GLYPHS_URL overrides
 *   - Verify invalid URLs, missing placeholders, and demotiles.maplibre.org
 *     fall back safely to DEFAULT_MAP_GLYPHS_URL
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit test suite run by `npm run test:discover`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../mapGlyphsConfig
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_MAP_GLYPHS_URL,
  isValidMapGlyphsUrl,
  resolveMapGlyphsUrl,
} from '../mapGlyphsConfig';

test('DEFAULT_MAP_GLYPHS_URL uses CapeWise Azure Blob Storage with placeholders', () => {
  const parsed = new URL(
    DEFAULT_MAP_GLYPHS_URL.replace('{fontstack}', 'font').replace('{range}', '0-255'),
  );
  assert.equal(parsed.protocol, 'https:');
  assert.match(parsed.hostname, /^[a-z0-9-]+\.blob\.core\.windows\.net$/);
  assert.notEqual(parsed.hostname.toLowerCase(), 'demotiles.maplibre.org');
  assert.ok(DEFAULT_MAP_GLYPHS_URL.includes('{fontstack}'));
  assert.ok(DEFAULT_MAP_GLYPHS_URL.includes('{range}'));
  assert.equal(isValidMapGlyphsUrl(DEFAULT_MAP_GLYPHS_URL), true);
});

test('resolveMapGlyphsUrl honours valid overrides and rejects invalid or demo URLs', () => {
  const customAzure = 'https://capewiseprod.blob.core.windows.net/glyphs/{fontstack}/{range}.pbf';
  assert.equal(resolveMapGlyphsUrl(customAzure), customAzure);
  assert.equal(resolveMapGlyphsUrl('/assets/glyphs/{fontstack}/{range}.pbf'), '/assets/glyphs/{fontstack}/{range}.pbf');

  // Empty / unset falls back to default
  assert.equal(resolveMapGlyphsUrl(''), DEFAULT_MAP_GLYPHS_URL);
  assert.equal(resolveMapGlyphsUrl('   '), DEFAULT_MAP_GLYPHS_URL);

  // Demo server is explicitly rejected
  assert.equal(
    resolveMapGlyphsUrl('https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf'),
    DEFAULT_MAP_GLYPHS_URL,
  );

  // Missing placeholders or insecure HTTP fall back to default
  assert.equal(
    resolveMapGlyphsUrl('https://capewiseprod.blob.core.windows.net/glyphs/static.pbf'),
    DEFAULT_MAP_GLYPHS_URL,
  );
  assert.equal(
    resolveMapGlyphsUrl('http://capewiseprod.blob.core.windows.net/glyphs/{fontstack}/{range}.pbf'),
    DEFAULT_MAP_GLYPHS_URL,
  );
});
