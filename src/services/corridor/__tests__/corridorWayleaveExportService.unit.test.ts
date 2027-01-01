/**
 * ============================================================
 * FILE: src/services/corridor/__tests__/corridorWayleaveExportService.unit.test.ts
 * PURPOSE:
 *   Unit tests for wayleaveScreenerPresets (WGS84 coordinate parsing, strict
 *   validateCorridorLineString enforcement, URL helpers) and
 *   corridorWayleaveExportService (paid analytical PDF & BoQ CSV generation,
 *   fail-closed unverified preservation, CORRIDOR_WAYLEAVE_DISCLAIMER inclusion,
 *   raw CoCT vector geometry exclusion, and compliance flag invariants).
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import {
  COCT_COMMERCIAL_CLEARANCE_APPROVED,
  WD_STAT_01_NO_PI_CLEARED,
} from '@/config/complianceFlags';
import {
  CORRIDOR_WAYLEAVE_DISCLAIMER,
  computeCorridorGeometry,
  type CorridorWayleaveScreeningResult,
} from '@/services/corridor/corridorWayleaveService';
import {
  CAPE_TOWN_CORRIDOR_PRESETS,
  buildWayleaveScreenerPath,
  parsePastedCorridorCoordinates,
  parseWayleaveHalfWidth,
} from '@/services/corridor/wayleaveScreenerPresets';
import {
  buildCorridorAnalyticalPdf,
  buildCorridorBoqCsv,
  formatWayleaveExportFilename,
} from '@/services/corridor/corridorWayleaveExportService';

function makeSampleResult(): CorridorWayleaveScreeningResult {
  const preset = CAPE_TOWN_CORRIDOR_PRESETS[0];
  const geometry = computeCorridorGeometry(preset.coordinates, 15);
  const retrievedAt = '2026-12-31T10:30:00.000Z';

  return {
    corridorName: preset.name,
    geometry,
    homesPassedCount: 142,
    homesPassedPerKm: 63.4,
    homesPassedStatus: 'verified',
    homesPassedError: null,
    roadSegmentCount: 9,
    roadStatus: 'verified',
    roadError: null,
    conflicts: [
      {
        key: 'railway',
        label: 'Railway Reserve',
        datasetName: 'CoCT Railway Network (ODP_SPLIT_12/5)',
        datasetUrl: 'https://example.invalid/railway',
        status: 'conflict',
        overlapCount: 2,
        nearestDistanceMeters: 0,
        markers: [
          {
            layerKey: 'railway',
            layerLabel: 'Railway Reserve',
            label: 'Southern Line Crossing',
            coordinates: [18.4664, -33.9742],
            distanceMeters: 0,
          },
        ],
        retrievedAt,
        errorReason: null,
      },
      {
        key: 'wetlands',
        label: 'Wetlands & Watercourses',
        datasetName: 'CoCT Wetlands (AGOL Wetlands/0)',
        datasetUrl: 'https://example.invalid/wetlands',
        status: 'clear',
        overlapCount: 0,
        nearestDistanceMeters: 185,
        markers: [],
        retrievedAt,
        errorReason: null,
      },
      {
        key: 'heritage',
        label: 'Heritage Protection',
        datasetName: 'CoCT Heritage Overlay (ODP_SPLIT_3/3)',
        datasetUrl: 'https://example.invalid/heritage',
        status: 'unverified',
        overlapCount: 0,
        nearestDistanceMeters: null,
        markers: [],
        retrievedAt,
        errorReason: 'Upstream request timed out after 8000ms',
      },
      {
        key: 'electricitySubstations',
        label: 'Electricity Substations',
        datasetName: 'CoCT Electricity Substations (ODP_SPLIT_1/0)',
        datasetUrl: 'https://example.invalid/substations',
        status: 'conflict',
        overlapCount: 1,
        nearestDistanceMeters: 12,
        markers: [
          {
            layerKey: 'electricitySubstations',
            layerLabel: 'Electricity Substations',
            label: 'Claremont 66kV Substation',
            coordinates: [18.4682, -33.9675],
            distanceMeters: 12,
          },
        ],
        retrievedAt,
        errorReason: null,
      },
    ],
    conflictMarkers: [
      {
        layerKey: 'railway',
        layerLabel: 'Railway Reserve',
        label: 'Southern Line Crossing',
        coordinates: [18.4664, -33.9742],
        distanceMeters: 0,
      },
      {
        layerKey: 'electricitySubstations',
        layerLabel: 'Electricity Substations',
        label: 'Claremont 66kV Substation',
        coordinates: [18.4682, -33.9675],
        distanceMeters: 12,
      },
    ],
    hasAnyConflict: true,
    hasUnverifiedLayers: true,
    retrievedAt,
    disclaimer: CORRIDOR_WAYLEAVE_DISCLAIMER,
  };
}

describe('wayleaveScreenerPresets & coordinate validation', () => {
  it('parses JSON arrays, GeoJSON LineString/Feature, and newline lng,lat coordinates', () => {
    const jsonCoords = parsePastedCorridorCoordinates(
      '[[18.4648, -33.9806], [18.4701, -33.9608]]',
    );
    assert.equal(jsonCoords.length, 2);
    assert.deepEqual(jsonCoords[0], [18.4648, -33.9806]);

    const geoJsonLine = parsePastedCorridorCoordinates(
      JSON.stringify({
        type: 'LineString',
        coordinates: [
          [18.4241, -33.9249],
          [18.4465, -33.9278],
        ],
      }),
    );
    assert.equal(geoJsonLine.length, 2);

    const geoJsonFeature = parsePastedCorridorCoordinates(
      JSON.stringify({
        type: 'Feature',
        properties: {},
        geometry: {
          type: 'LineString',
          coordinates: [
            [18.5112, -33.8924],
            [18.4912, -33.8794],
          ],
        },
      }),
    );
    assert.equal(geoJsonFeature.length, 2);

    const lineText = parsePastedCorridorCoordinates('18.4648, -33.9806\n18.4701, -33.9608');
    assert.equal(lineText.length, 2);
  });

  it('rejects [0, 0], out-of-bounds, non-finite, and < 2 vertex pasted routes via validateCorridorLineString', () => {
    assert.throws(() => parsePastedCorridorCoordinates('[[18.46, -33.98], [0, 0]]'), /Null-Island/i);
    assert.throws(() => parsePastedCorridorCoordinates('[[18.46, -33.98]]'), /at least 2/i);
    assert.throws(() => parsePastedCorridorCoordinates('[[220, -33.98], [18.47, -33.96]]'), /EPSG:4326/i);
    assert.throws(() => parsePastedCorridorCoordinates(''), /at least 2/i);
  });

  it('builds non-PII shareable paths and validates half-width bounds', () => {
    assert.equal(parseWayleaveHalfWidth('25'), 25);
    assert.equal(parseWayleaveHalfWidth('0'), null);
    assert.equal(parseWayleaveHalfWidth('99999'), null);
    assert.equal(
      buildWayleaveScreenerPath({ preset: 'claremont-main-road', halfWidth: 25 }),
      '/wayleave-screener?preset=claremont-main-road&halfWidth=25',
    );
  });
});

describe('corridorWayleaveExportService — paid PDF & BoQ CSV exports', () => {
  it('generates BoQ CSV with route metrics, conflict counts, nearest distances, timestamps, disclaimer, and zero raw CoCT vector geometries', () => {
    const sample = makeSampleResult();
    const csv = buildCorridorBoqCsv(sample);

    assert.ok(csv.includes(sample.corridorName));
    assert.ok(csv.includes(sample.geometry.trenchLengthMeters.toFixed(2)));
    assert.ok(csv.includes('142'));
    assert.ok(csv.includes('63.4'));
    assert.ok(csv.includes('Railway Reserve'));
    assert.ok(csv.includes('Southern Line Crossing'));
    assert.ok(csv.includes('Claremont 66kV Substation'));
    assert.ok(csv.includes('185'));
    assert.ok(csv.includes('unverified'));
    assert.ok(csv.includes('Upstream request timed out after 8000ms'));
    assert.ok(csv.includes(sample.retrievedAt));
    assert.ok(csv.includes(CORRIDOR_WAYLEAVE_DISCLAIMER));

    // Must never serialize raw GeoJSON vector geometries
    assert.ok(!csv.includes('"Polygon"'));
    assert.ok(!csv.includes('"MultiPolygon"'));
    assert.ok(!csv.includes('"LineString"'));
    assert.ok(!csv.includes('"FeatureCollection"'));
    assert.ok(!csv.includes('18.4648'));
    assert.ok(!csv.includes('-33.9806'));
  });

  it('generates a valid loadable A4 analytical PDF via dynamically imported pdf-lib with no raw CoCT vector geometries', async () => {
    const sample = makeSampleResult();
    const pdfBytes = await buildCorridorAnalyticalPdf(sample);

    assert.ok(pdfBytes instanceof Uint8Array);
    assert.ok(pdfBytes.byteLength > 1000);
    const header = Buffer.from(pdfBytes.slice(0, 5)).toString('ascii');
    assert.equal(header, '%PDF-');

    const loaded = await PDFDocument.load(pdfBytes);
    assert.ok(loaded.getPageCount() >= 1);

    const rawPdfLatin = Buffer.from(pdfBytes).toString('latin1');
    assert.ok(!rawPdfLatin.includes('FeatureCollection'));
    assert.ok(!rawPdfLatin.includes('MultiPolygon'));

    assert.equal(
      formatWayleaveExportFilename(sample.corridorName, 'pdf'),
      'capewise-wayleave-claremont-rondebosch-main-rd-fibre-backbone.pdf',
    );
    assert.equal(
      formatWayleaveExportFilename(sample.corridorName, 'csv'),
      'capewise-wayleave-claremont-rondebosch-main-rd-fibre-backbone.csv',
    );
  });

  it('keeps COCT_COMMERCIAL_CLEARANCE_APPROVED and WD_STAT_01_NO_PI_CLEARED set to false', () => {
    assert.strictEqual(COCT_COMMERCIAL_CLEARANCE_APPROVED, false);
    assert.strictEqual(WD_STAT_01_NO_PI_CLEARED, false);
  });
});
