import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { probeRasterTooling, convertGeoTiffToPmTiles } from './solar-bake.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

describe('solar-bake PMTiles conversion tooling', () => {
  const testDir = resolve(__dirname, 'test-output-solar');
  const sampleTif = resolve(testDir, 'sample.tif');
  const samplePmTiles = resolve(testDir, 'sample.pmtiles');
  const sampleMbTiles = resolve(testDir, 'sample.mbtiles');

  it('should probe system raster tooling without throwing', () => {
    const probe = probeRasterTooling();
    assert.ok('gdalTranslate' in probe);
    assert.ok('rio' in probe);
    assert.ok('pmtiles' in probe);
    assert.ok('gdalRasterConvert' in probe);
    assert.equal(typeof probe.gdalTranslate, 'boolean');
    assert.equal(typeof probe.rio, 'boolean');
    assert.equal(typeof probe.pmtiles, 'boolean');
    assert.equal(typeof probe.gdalRasterConvert, 'boolean');
  });

  it('should gracefully return false and log warning when all conversion tools are absent', () => {
    mkdirSync(testDir, { recursive: true });
    try {
      writeFileSync(sampleTif, 'dummy tif binary content');

      const mockTooling = {
        gdalTranslate: false,
        rio: false,
        pmtiles: false,
        gdalRasterConvert: false,
      };

      const result = convertGeoTiffToPmTiles(sampleTif, samplePmTiles, {
        tooling: mockTooling,
      });

      assert.equal(result, false);
      assert.equal(existsSync(samplePmTiles), false);
    } finally {
      if (existsSync(testDir)) {
        rmSync(testDir, { recursive: true, force: true });
      }
    }
  });

  it('should cleanup intermediate mbtiles file when option keepIntermediateMbTiles is false/omitted', () => {
    mkdirSync(testDir, { recursive: true });
    try {
      writeFileSync(sampleTif, 'dummy tif binary content');
      writeFileSync(sampleMbTiles, 'dummy mbtiles content');

      const mockTooling = {
        gdalTranslate: true,
        rio: false,
        pmtiles: true,
        gdalRasterConvert: false,
      };

      convertGeoTiffToPmTiles(sampleTif, samplePmTiles, {
        tooling: mockTooling,
        tempMbTilesPath: sampleMbTiles,
        keepIntermediateMbTiles: false,
      });

      assert.equal(existsSync(sampleMbTiles), false);
    } finally {
      if (existsSync(testDir)) {
        rmSync(testDir, { recursive: true, force: true });
      }
    }
  });
});
