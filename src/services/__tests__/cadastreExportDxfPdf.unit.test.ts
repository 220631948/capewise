/**
 * ============================================================
 * FILE: src/services/__tests__/cadastreExportDxfPdf.unit.test.ts
 * PURPOSE:
 *   Unit tests for cadastreExportService DXF export (filename contract,
 *   multi-parcel projection, Null Island guard) and GIS PDF generation
 *   (live MapLibre PNG embedding and graceful coordinate summary fallback).
 * ============================================================
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  getExportFilename,
  buildCadastreDxfContent,
  buildCadastreGisPdfBytes,
  type CadastreExportRecord,
} from '../cadastreExportService';

// Valid 1x1 transparent PNG data URL for deterministic PDF image embedding tests
const SAMPLE_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const SAMPLE_PARCELS: CadastreExportRecord[] = [
  {
    id: 'erf-1029',
    erfNumber: '1029',
    address: '14 Main Road, Observatory',
    suburb: 'Observatory',
    municipality: 'City of Cape Town',
    allotmentArea: 'Cape Town',
    zoningCode: 'SR1',
    zoningDescription: 'Single Residential 1',
    extentM2: 540,
    valuationZar: 3250000,
    center: { lng: 18.4721, lat: -33.9389 },
    coordinates: [
      [
        [18.472, -33.9388],
        [18.4723, -33.9388],
        [18.4723, -33.9391],
        [18.472, -33.9391],
        [18.472, -33.9388],
      ],
    ],
  },
];

describe('cadastreExportService DXF & Live PDF Snapshot Tests', () => {
  test('1. getExportFilename produces predictable .dxf filenames for full, filtered, and selected modes', () => {
    assert.strictEqual(
      getExportFilename('dxf', 'full', '2026-12-21'),
      'capewise_export_2026-12-21.dxf'
    );
    assert.strictEqual(
      getExportFilename('dxf', 'filtered', '2026-12-21'),
      'capewise_export_2026-12-21_filtered.dxf'
    );
    assert.strictEqual(
      getExportFilename('dxf', 'selected', '2026-12-21'),
      'capewise_export_2026-12-21_selected.dxf'
    );
  });

  test('2. buildCadastreDxfContent exports parcel polygon in Lo19 metres and rejects Null Island', () => {
    const dxf = buildCadastreDxfContent(SAMPLE_PARCELS, { crs: 'lo19', mode: 'selected' });
    assert.ok(dxf.includes('0\nLWPOLYLINE\n'), 'Must contain LWPOLYLINE boundary');
    assert.ok(dxf.includes('8\nERF_BOUNDARY\n'), 'Must use ERF_BOUNDARY layer');
    assert.ok(dxf.includes('1\nERF 1029\n'), 'Must include ERF label');

    const badParcel: CadastreExportRecord = {
      ...SAMPLE_PARCELS[0],
      id: 'bad-null-island',
      center: { lng: 0, lat: 0 },
    };
    delete badParcel.coordinates;
    assert.throws(
      () => buildCadastreDxfContent([badParcel], { crs: 'lo19', mode: 'selected' }),
      /Null Island \[0, 0\]/i
    );
  });

  test('3. buildCadastreGisPdfBytes embeds live MapLibre PNG snapshot when provided', async () => {
    const pdfBytes = await buildCadastreGisPdfBytes(SAMPLE_PARCELS, {
      mode: 'selected',
      dateStr: '2026-12-21',
      mapSnapshotDataUrl: SAMPLE_PNG_DATA_URL,
    });
    assert.ok(
      pdfBytes instanceof Uint8Array && pdfBytes.length > 500,
      'Must output valid PDF bytes'
    );
    const pdfText = Buffer.from(pdfBytes).toString('latin1');
    assert.ok(pdfText.startsWith('%PDF-'), 'Output must have PDF header');
    assert.ok(
      pdfText.includes('/Subtype /Image'),
      'PDF with PNG snapshot must embed an Image XObject'
    );
    assert.ok(
      !pdfText.includes('MAP SNAPSHOT  —  PLACEHOLDER'),
      'Must not contain placeholder text'
    );
  });

  test('4. buildCadastreGisPdfBytes falls back gracefully without PNG snapshot', async () => {
    const pdfBytes = await buildCadastreGisPdfBytes(SAMPLE_PARCELS, {
      mode: 'filtered',
      dateStr: '2026-12-21',
      mapSnapshotDataUrl: null,
    });
    assert.ok(
      pdfBytes instanceof Uint8Array && pdfBytes.length > 500,
      'Must output valid PDF bytes'
    );
    const pdfText = Buffer.from(pdfBytes).toString('latin1');
    assert.ok(pdfText.startsWith('%PDF-'), 'Output must have PDF header');
    assert.ok(
      !pdfText.includes('/Subtype /Image'),
      'Fallback PDF without PNG must not embed an Image XObject'
    );
    assert.ok(
      !pdfText.includes('MAP SNAPSHOT  —  PLACEHOLDER'),
      'Fallback must not render literal placeholder'
    );
  });
});
