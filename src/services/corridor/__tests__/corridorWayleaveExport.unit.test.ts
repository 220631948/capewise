/**
 * ============================================================
 * FILE: src/services/corridor/__tests__/corridorWayleaveExport.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying corridor coordinate parsing & Null-Island rejection,
 *   analytical BoQ CSV & pdf-lib PDF generation with CORRIDOR_WAYLEAVE_DISCLAIMER,
 *   compliance flag enforcement, and planCatalog.ts pricing lookups.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import {
  COCT_COMMERCIAL_CLEARANCE_APPROVED,
  WD_STAT_01_NO_PI_CLEARED,
} from '@/config/complianceFlags';
import { CREDIT_PACK_CATALOG, PLAN_CATALOG } from '@/services/billing/planCatalog';
import {
  CORRIDOR_WAYLEAVE_DISCLAIMER,
  computeCorridorGeometry,
  validateCorridorLineString,
  type CorridorWayleaveScreeningResult,
} from '@/services/corridor/corridorWayleaveService';
import {
  WAYLEAVE_CORRIDOR_PRESETS,
  buildCorridorBoqCsv,
  buildWayleavePilotHref,
  formatZarAmount,
  generateCorridorAnalyticalPdf,
  parseCorridorCoordinatesInput,
} from '@/services/corridor/corridorWayleaveExport';

function buildSampleScreeningResult(): CorridorWayleaveScreeningResult {
  const geometry = computeCorridorGeometry(WAYLEAVE_CORRIDOR_PRESETS[0].coordinates, 15);
  const retrievedAt = '2026-12-31T10:00:00.000Z';
  return {
    corridorName: 'Century City — Bosmansdam Rd Fibre Trunk',
    geometry,
    homesPassedCount: 142,
    homesPassedPerKm: 98.6,
    homesPassedStatus: 'verified',
    homesPassedError: null,
    roadSegmentCount: 18,
    roadStatus: 'verified',
    roadError: null,
    conflicts: [
      {
        key: 'railway',
        label: 'Railway Reserve',
        datasetName: 'CoCT Railway Network (ODP_SPLIT_12/5)',
        datasetUrl: 'https://example.test/railway',
        status: 'conflict',
        overlapCount: 2,
        nearestDistanceMeters: 8,
        markers: [
          {
            layerKey: 'railway',
            layerLabel: 'Railway Reserve',
            label: 'Northern Line Spur',
            coordinates: [18.5116, -33.8924],
            distanceMeters: 8,
          },
        ],
        retrievedAt,
        errorReason: null,
      },
      {
        key: 'wetlands',
        label: 'Wetlands & Watercourses',
        datasetName: 'CoCT Wetlands (AGOL Wetlands/0)',
        datasetUrl: 'https://example.test/wetlands',
        status: 'unverified',
        overlapCount: 0,
        nearestDistanceMeters: null,
        markers: [],
        retrievedAt,
        errorReason: 'Upstream layer timed out after 8000ms',
      },
      {
        key: 'heritage',
        label: 'Heritage Protection',
        datasetName: 'CoCT Heritage Overlay (ODP_SPLIT_3/3)',
        datasetUrl: 'https://example.test/heritage',
        status: 'clear',
        overlapCount: 0,
        nearestDistanceMeters: 210,
        markers: [],
        retrievedAt,
        errorReason: null,
      },
      {
        key: 'electricitySubstations',
        label: 'Electricity Substations',
        datasetName: 'CoCT Electricity Substations (ODP_SPLIT_1/0)',
        datasetUrl: 'https://example.test/substations',
        status: 'clear',
        overlapCount: 0,
        nearestDistanceMeters: 95,
        markers: [],
        retrievedAt,
        errorReason: null,
      },
    ],
    conflictMarkers: [
      {
        layerKey: 'railway',
        layerLabel: 'Railway Reserve',
        label: 'Northern Line Spur',
        coordinates: [18.5116, -33.8924],
        distanceMeters: 8,
      },
    ],
    hasAnyConflict: true,
    hasUnverifiedLayers: true,
    retrievedAt,
    disclaimer: CORRIDOR_WAYLEAVE_DISCLAIMER,
  };
}

describe('corridorWayleaveExport — presets, validation, compliance & exports', () => {
  it('enforces compliance flags remain false and reads pricing from planCatalog.ts', () => {
    assert.strictEqual(COCT_COMMERCIAL_CLEARANCE_APPROVED, false);
    assert.strictEqual(WD_STAT_01_NO_PI_CLEARED, false);

    assert.strictEqual(PLAN_CATALOG.team.monthlyPriceZar, 660);
    assert.strictEqual(PLAN_CATALOG.enterprise.monthlyPriceZar, 1990);
    assert.strictEqual(CREDIT_PACK_CATALOG.pack_5.priceZar, 495);
    assert.strictEqual(CREDIT_PACK_CATALOG.pack_15.priceZar, 1185);
    assert.strictEqual(CREDIT_PACK_CATALOG.pack_50.priceZar, 2950);
  });

  it('validates all curated Cape Town corridor presets via validateCorridorLineString', () => {
    assert.ok(WAYLEAVE_CORRIDOR_PRESETS.length >= 3);
    for (const preset of WAYLEAVE_CORRIDOR_PRESETS) {
      const normalized = validateCorridorLineString(preset.coordinates);
      assert.ok(normalized.length >= 2, `Preset ${preset.id} must have >= 2 vertices`);
    }
  });

  it('parses JSON arrays, GeoJSON LineStrings, and line-delimited pairs while rejecting Null Island [0, 0]', () => {
    const fromJson = parseCorridorCoordinatesInput('[[18.42, -33.92], [18.43, -33.92]]');
    assert.strictEqual(fromJson.length, 2);

    const fromGeoJson = parseCorridorCoordinatesInput(
      JSON.stringify({
        type: 'LineString',
        coordinates: [
          [18.42, -33.92],
          [18.43, -33.925],
        ],
      }),
    );
    assert.strictEqual(fromGeoJson.length, 2);

    const fromLines = parseCorridorCoordinatesInput('18.42, -33.92\n18.43, -33.925');
    assert.strictEqual(fromLines.length, 2);

    assert.throws(
      () => parseCorridorCoordinatesInput('[[0, 0], [18.43, -33.92]]'),
      /Null-Island/i,
    );
    assert.throws(
      () => parseCorridorCoordinatesInput('[[18.42, -33.92]]'),
      /at least 2/i,
    );
    assert.throws(
      () => parseCorridorCoordinatesInput('[[250, -33.92], [18.43, -33.92]]'),
      /outside EPSG:4326 bounds/i,
    );
  });

  it('builds sanitized /pilot B2B enquiry hrefs using PLAN_CATALOG pricing', () => {
    const sample = buildSampleScreeningResult();
    const teamHref = buildWayleavePilotHref({
      source: 'wayleave_screener',
      planTier: 'team',
      suburb: 'Century City',
      result: sample,
    });
    assert.ok(teamHref.startsWith('/pilot?'));
    const params = new URLSearchParams(teamHref.split('?')[1]);
    assert.strictEqual(params.get('intent'), 'team_workspace');
    assert.strictEqual(params.get('source'), 'wayleave_screener');
    assert.strictEqual(params.get('suburb'), 'Century City');
    assert.ok(params.get('note')?.includes(formatZarAmount(PLAN_CATALOG.team.monthlyPriceZar)));
    assert.ok(params.get('note')?.includes('142 homes passed'));
  });

  it('generates analytical BoQ CSV with metrics, fail-closed UNVERIFIED status, timestamps, disclaimer, and no raw vectors', () => {
    const sample = buildSampleScreeningResult();
    const csv = buildCorridorBoqCsv(sample, {
      sealShortCode: 'CW-WL-001',
      generatedAt: '2026-12-31T10:05:00.000Z',
    });

    assert.ok(csv.includes(CORRIDOR_WAYLEAVE_DISCLAIMER));
    assert.ok(csv.includes('142'));
    assert.ok(csv.includes('98.6'));
    assert.ok(csv.includes('Railway Reserve'));
    assert.ok(csv.includes('CONFLICT'));
    assert.ok(csv.includes('UNVERIFIED'));
    assert.ok(csv.includes('Northern Line Spur'));
    assert.ok(csv.includes('2026-12-31T10:00:00.000Z'));
    assert.ok(csv.includes('No Raw Municipal Vectors'));
    assert.ok(!csv.includes('"type":"Polygon"'), 'CSV must not embed raw municipal GeoJSON polygons');
  });

  it('generates a parseable analytical PDF dossier with pdf-lib', async () => {
    const sample = buildSampleScreeningResult();
    const pdfBytes = await generateCorridorAnalyticalPdf(sample, {
      buyerEmail: 'contractor@civil.co.za',
      sealShortCode: 'CW-WL-001',
      generatedAt: '2026-12-31T10:05:00.000Z',
    });

    assert.ok(pdfBytes instanceof Uint8Array);
    assert.ok(pdfBytes.byteLength > 1000);
    const loaded = await PDFDocument.load(pdfBytes);
    assert.ok(loaded.getPageCount() >= 1);
  });
});
