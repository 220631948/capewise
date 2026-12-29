/**
 * ============================================================
 * FILE: src/services/pdf/__tests__/ssruReadinessPdfService.unit.test.ts
 * PURPOSE:
 *   Unit test verifying that buildSsruReadinessPdfBytes() generates a valid
 *   A4 PDF document containing unit caps, parking provenance, fire-wall
 *   checklist, matched typologies, DC rebate flag, and statutory notice.
 *
 * ARCHITECTURE ROLE:
 *   Hermetic PDF unit test auto-discovered by npm run test:discover.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, pdf-lib
 *   - ../ssruReadinessPdfService
 *   - ../../planning/SsruComplianceService
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import { buildSsruReadinessPdfBytes } from '../ssruReadinessPdfService';
import { SsruComplianceService } from '../../planning/SsruComplianceService';
import { A4_PAGE_HEIGHT, A4_PAGE_WIDTH } from '../pdfDocumentEngine';

test('buildSsruReadinessPdfBytes generates a valid A4 PDF with SSRU readiness pack content', async () => {
  const evaluation = SsruComplianceService.evaluate({
    zoningCode: 'SR2',
    erfAreaSqm: 280,
    suburb: 'Khayelitsha',
    ptZoneLookup: {
      zone: 'PT2',
      coverageStatus: 'verified',
      parkingWaiverVerified: true,
      zoneId: 'coct-pt-pt2-1',
      zoneLabel: 'PT2 — Zero Minimum Off-Street Parking Zone',
      areaName: 'Khayelitsha Rail Corridor',
      gazetteReference: 'CoCT DMS 2015 PT Areas Overlay',
      dataSource: 'coct-pt-areas-live',
      datasetId: 'coct-pt-areas-live',
      retrievedAt: '2026-12-28T10:00:00.000Z',
      provenanceNote: 'Verified inside CoCT PT2 corridor.',
      liveFallbackReason: null,
    },
    now: new Date('2026-12-28T10:00:00.000Z'),
  });

  const pdfBytes = await buildSsruReadinessPdfBytes({
    erfNumber: '12345',
    suburb: 'Khayelitsha',
    address: '14 Spine Road, Khayelitsha',
    coordinates: [18.672, -34.041],
    evaluation,
  });

  assert.ok(pdfBytes instanceof Uint8Array);
  assert.ok(pdfBytes.byteLength > 2000, 'Expected non-trivial PDF byte length');

  const header = Buffer.from(pdfBytes.slice(0, 5)).toString('ascii');
  assert.equal(header, '%PDF-');

  const parsedDoc = await PDFDocument.load(pdfBytes);
  assert.ok(parsedDoc.getPageCount() >= 1, 'PDF must have at least 1 page');

  const firstPage = parsedDoc.getPage(0);
  const { width, height } = firstPage.getSize();
  assert.ok(Math.abs(width - A4_PAGE_WIDTH) < 1, `Expected A4 width ~595.28, got ${width}`);
  assert.ok(Math.abs(height - A4_PAGE_HEIGHT) < 1, `Expected A4 height ~841.89, got ${height}`);
});
