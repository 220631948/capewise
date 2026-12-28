/**
 * ============================================================
 * FILE: src/components/map/__tests__/EarthObservationCards.unit.test.ts
 * PURPOSE:
 *   Regression tests verifying zero-fabrication Earth Observation wiring
 *   across StacSentinelProvider, EnvironmentTab, EnvironmentalSummaryCard,
 *   and PropertySpatialContextCard.
 *
 * RESPONSIBILITIES:
 *   - Verify E1: StacSentinelProvider has no regional baseline or vegetation_percentage synthesis
 *   - Verify E6: EnvironmentTab wires NdviVegetationCard to /api/raster/stac/ndvi via useParcelAsyncFetch
 *   - Verify H5: EnvironmentalSummaryCard contains zero hardcoded EO metrics
 *   - Verify PropertySpatialContextCard renders a single Sentinel-2 card with unavailable state handling
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

test('E1: StacSentinelProvider never uses sentinel2-cct-regional-baseline or s2:vegetation_percentage synthesis', () => {
  const src = readRepoFile('src/services/geospatialProviders/StacSentinelProvider.ts');

  assert.ok(!src.includes('sentinel2-cct-regional-baseline'), 'Regional baseline scene ID must be removed');
  assert.ok(!src.includes('s2:vegetation_percentage'), 'Tile-wide vegetation percentage synthesis must be removed');
  assert.ok(src.includes('indexComputed: false'), 'Must emit explicit indexComputed: false state');
  assert.ok(src.includes('validateNdviAssetUrl'), 'Must enforce STAC asset host SSRF allowlist');
  assert.ok(src.includes('/stac/point/'), 'Must support live TiTiler /stac/point pixel sampling');
});

test('E6: EnvironmentTab fetches /api/raster/stac/ndvi via useParcelAsyncFetch and passes props to NdviVegetationCard', () => {
  const src = readRepoFile('src/components/map/drawer/EnvironmentTab.tsx');

  assert.ok(!src.includes('<NdviVegetationCard />'), 'NdviVegetationCard must not be mounted without props');
  assert.ok(src.includes('/api/raster/stac/ndvi'), 'EnvironmentTab must query /api/raster/stac/ndvi');
  assert.ok(src.includes('useParcelAsyncFetch'), 'EnvironmentTab must use useParcelAsyncFetch for abortable parcel fetches');
  assert.ok(src.includes('ndviScore='), 'EnvironmentTab must pass ndviScore to NdviVegetationCard');
  assert.ok(src.includes('sceneDate='), 'EnvironmentTab must pass sceneDate to NdviVegetationCard');
  assert.ok(src.includes('cloudCoverPct='), 'EnvironmentTab must pass cloudCoverPct to NdviVegetationCard');
});

test('H5: EnvironmentalSummaryCard contains zero hardcoded EO metrics or fabricated provenance', () => {
  const src = readRepoFile('src/components/map/EnvironmentalSummaryCard.tsx');

  assert.ok(!src.includes('0.42 - Moderate'), 'Hardcoded 0.42 - Moderate NDVI must be removed');
  assert.ok(!src.includes('Elevated (LST)'), 'Hardcoded Elevated (LST) heat exposure must be removed');
  assert.ok(!src.includes('Dry Surface'), 'Hardcoded Dry Surface water context must be removed');
  assert.ok(!src.includes('4% Slope'), 'Hardcoded 4% Slope SRTM terrain must be removed');
  assert.ok(!src.includes('Source: Landsat 8'), 'Hardcoded Landsat 8 attribution must be removed');
  assert.ok(!src.includes('Derived from SRTM'), 'Hardcoded SRTM attribution must be removed');
  assert.ok(src.includes('Unavailable'), 'Must render explicit Unavailable state when live data is absent');
});

test('PropertySpatialContextCard renders only one Sentinel-2 card and handles indexComputed: false', () => {
  const src = readRepoFile('src/components/map/PropertySpatialContextCard.tsx');

  const cardMatches = src.match(/Earth Observation \(Sentinel-2 STAC/g) ?? [];
  assert.equal(cardMatches.length, 1, 'Must render exactly one Sentinel-2 card per parcel');
  assert.ok(!src.includes('eo.ndvi >= 0.4'), 'Conflicting duplicate threshold (>= 0.4) must be removed');
  assert.ok(src.includes('eo.indexComputed'), 'Must branch on eo.indexComputed for unavailable state');
  assert.ok(src.includes('NDVI UNAVAILABLE'), 'Must display explicit NDVI UNAVAILABLE badge when uncomputed');
});
