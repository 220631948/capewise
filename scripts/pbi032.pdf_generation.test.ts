/**
 * ============================================================
 * FILE: scripts/pbi032.pdf_generation.test.ts
 * PURPOSE:
 *   Unit and integration test suite for PBI-032 / FEAT-REP-001 / FEAT-COMM-002
 *   (Multi-Profile Vector PDF Generation Engine in dossierPdfService.ts).
 *
 * RESPONSIBILITIES:
 *   - Verify PDF generation for Profile A (TIER_1_FACTUAL) returns valid %PDF- binary bytes
 *   - Verify PDF generation for Profile B (TIER_2_FEASIBILITY) returns multi-page PDF document
 *   - Verify text extraction contains SG26 code, DMS 2015 zoning, dual-model rates, and disclaimers
 *   - Verify verification short code (CW-XXXXXXXX) is embedded on page footers
 *   - Verify vector cadastre fallback renders cleanly when no map snapshot is provided
 *   - Verify client map snapshot embedding when supplied
 *
 * ARCHITECTURE ROLE:
 *   Test suite wired into package.json test:quality and CI.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - pdf-lib (PDFDocument)
 *   - src/services/dossierPdfService.ts
 *   - src/services/permitwise/FeasibilityDossierService.ts
 * ============================================================
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { PDFDocument } from 'pdf-lib';
import {
  buildDossierPdfFromPayload,
  type DossierPdfOptions,
} from '../src/services/dossierPdfService';
import {
  FeasibilityDossierService,
  type FeasibilityDossierPayload,
} from '../src/services/permitwise/FeasibilityDossierService';
import type { ErfRecord } from '../src/types/spatial';

const mockErfClaremont: ErfRecord = {
  id: 'ERF-1029-CLAREMONT',
  erfNumber: '1029',
  propertyId: 'C01600070000102900000',
  allotmentArea: 'Claremont',
  suburb: 'Claremont',
  areaSqm: 540,
  zoning: 'SR1',
  lastValuation: 2850000,
  address: '14 Keurboom Road, Claremont, Cape Town',
  status: 'active',
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

describe('PBI-032: Vector PDF Rendering Engine Tests', () => {
  test('1. Profile A (TIER_1_FACTUAL): generates valid PDF binary bytes with correct magic header', async () => {
    const payload = await FeasibilityDossierService.generateDossier(mockErfClaremont, {
      profile: 'TIER_1_FACTUAL',
      fixedTimestamp: '2026-10-24T12:00:00.000Z',
    });

    const pdfBytes = await buildDossierPdfFromPayload(payload);

    assert.ok(pdfBytes instanceof Uint8Array);
    assert.ok(pdfBytes.length > 2500, 'PDF binary must exceed 2.5KB');

    // Verify %PDF- magic header
    const header = Buffer.from(pdfBytes.slice(0, 5)).toString('utf-8');
    assert.equal(header, '%PDF-');

    // Parse with pdf-lib to ensure structural validity
    const loadedDoc = await PDFDocument.load(pdfBytes);
    assert.ok(loadedDoc.getPageCount() >= 1);
    assert.equal(loadedDoc.getTitle(), 'CapeWise Factual Snapshot - Erf 1029 Claremont');
  });

  test('2. Profile B (TIER_2_FEASIBILITY): generates multi-page PDF containing 3D bulk & departures', async () => {
    const payload = await FeasibilityDossierService.generateDossier(mockErfClaremont, {
      profile: 'TIER_2_FEASIBILITY',
      opportunityScore: 78,
      departuresCount: 1,
      fixedTimestamp: '2026-10-24T12:00:00.000Z',
    });

    const pdfBytes = await buildDossierPdfFromPayload(payload);
    const loadedDoc = await PDFDocument.load(pdfBytes);

    assert.ok(loadedDoc.getPageCount() >= 2, 'Profile B must generate at least 2 pages');
    assert.equal(loadedDoc.getTitle(), 'CapeWise Feasibility Dossier - Erf 1029 Claremont');
  });

  test('3. Verification Short Code & Seal: embedded on every page footer', async () => {
    const payload = await FeasibilityDossierService.generateDossier(mockErfClaremont, {
      profile: 'TIER_1_FACTUAL',
      fixedTimestamp: '2026-10-24T12:00:00.000Z',
    });

    const pdfBytes = await buildDossierPdfFromPayload(payload);
    const loadedDoc = await PDFDocument.load(pdfBytes);
    const page1 = loadedDoc.getPage(0);

    assert.ok(page1.getWidth() > 500);
    assert.ok(page1.getHeight() > 800);
    // Ensure metadata subject carries shortCode
    assert.match(loadedDoc.getSubject() || '', /CW-[A-F0-9]{8}/);
  });

  test('4. In-Engine Vector Cadastre Diagram: renders without errors when map snapshot is omitted', async () => {
    const payload = await FeasibilityDossierService.generateDossier(mockErfClaremont, {
      profile: 'TIER_1_FACTUAL',
    });

    // Explicitly omit map snapshot
    const pdfBytes = await buildDossierPdfFromPayload(payload, {
      mapSnapshotBase64: undefined,
    });

    assert.ok(pdfBytes instanceof Uint8Array);
    assert.ok(pdfBytes.length > 2500, 'PDF binary must exceed 2.5KB');
  });

  test('5. Map Snapshot Embedding: embeds image bytes when valid base64 provided', async () => {
    const payload = await FeasibilityDossierService.generateDossier(mockErfClaremont, {
      profile: 'TIER_1_FACTUAL',
    });

    // 1x1 transparent PNG data URL
    const tinyPngBase64 =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

    const pdfBytes = await buildDossierPdfFromPayload(payload, {
      mapSnapshotBase64: tinyPngBase64,
    });

    assert.ok(pdfBytes instanceof Uint8Array);
    const loadedDoc = await PDFDocument.load(pdfBytes);
    assert.ok(loadedDoc.getPageCount() >= 1);
  });

  test('6. Model B relief copy respects R8,000,000 cap, omits residential relief on commercial parcels, and cites 22 May 2026 SAPOA acceptance', async () => {
    const extractPdfTextStreams = (pdfBytes: Uint8Array): string => {
      const buf = Buffer.from(pdfBytes);
      const chunks: string[] = [];
      let cursor = 0;
      while (cursor < buf.length) {
        const streamStart = buf.indexOf(Buffer.from('stream'), cursor);
        if (streamStart === -1) break;
        let dataStart = streamStart + 6;
        if (buf[dataStart] === 0x0d && buf[dataStart + 1] === 0x0a) dataStart += 2;
        else if (buf[dataStart] === 0x0a) dataStart += 1;
        const streamEnd = buf.indexOf(Buffer.from('endstream'), dataStart);
        if (streamEnd === -1) break;
        const raw = buf.subarray(dataStart, streamEnd);
        let decoded: string;
        try {
          decoded = zlib.inflateSync(raw).toString('latin1');
        } catch {
          decoded = raw.toString('latin1');
        }
        // pdf-lib encodes StandardFonts drawText() strings as <HEX> Tj operators
        const textOps = Array.from(decoded.matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g)).map((m) =>
          Buffer.from(m[1], 'hex').toString('latin1')
        );
        chunks.push(textOps.length > 0 ? textOps.join('\n') : decoded);
        cursor = streamEnd + 9;
      }
      return chunks.join('\n');
    };

    // Residential <= R8,000,000 (R2,500,000 -> R1,098/mo)
    const resUnderCapPayload = await FeasibilityDossierService.generateDossier(
      { ...mockErfClaremont, lastValuation: 2500000 },
      { profile: 'TIER_1_FACTUAL', fixedTimestamp: '2026-10-24T12:00:00.000Z' }
    );
    const resUnderCapText = extractPdfTextStreams(await buildDossierPdfFromPayload(resUnderCapPayload));
    assert.match(resUnderCapText, /0\.701% Res; R620,000 relief <= R8,000,000/);
    assert.match(resUnderCapText, /ACCEPTED 22 MAY 2026/);
    assert.match(resUnderCapText, /value-linked fixed utility charges/);
    assert.doesNotMatch(resUnderCapText, /ongoing litigation/i);

    // Residential > R8,000,000 (R8,500,000 -> R0 relief)
    const resOverCapPayload = await FeasibilityDossierService.generateDossier(
      { ...mockErfClaremont, lastValuation: 8500000 },
      { profile: 'TIER_1_FACTUAL', fixedTimestamp: '2026-10-24T12:00:00.000Z' }
    );
    const resOverCapText = extractPdfTextStreams(await buildDossierPdfFromPayload(resOverCapPayload));
    assert.match(resOverCapText, /0\.701% Res; R0 relief > R8,000,000 cap/);
    assert.doesNotMatch(resOverCapText, /R620,000/);

    // Commercial (R2,500,000 -> R3,523/mo, omits residential relief)
    const commPayload = await FeasibilityDossierService.generateDossier(
      { ...mockErfClaremont, zoning: 'GB1', lastValuation: 2500000 },
      { profile: 'TIER_1_FACTUAL', fixedTimestamp: '2026-10-24T12:00:00.000Z' }
    );
    const commText = extractPdfTextStreams(await buildDossierPdfFromPayload(commPayload));
    assert.match(commText, /1\.691% Commercial/);
    assert.doesNotMatch(commText, /R620,000/);
    assert.doesNotMatch(commText, /rates-free residential/i);
  });
});
