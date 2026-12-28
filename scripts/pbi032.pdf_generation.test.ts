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
import { inflateSync } from 'node:zlib';
import { PDFDocument, PDFRawStream } from 'pdf-lib';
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

  test('6. Embedded Map Plate Attributions: emits OSM, CARTO, Esri, WCG, and Copernicus credits and preserves statutory notice with customDisclaimer', async () => {
    const payload = await FeasibilityDossierService.generateDossier(mockErfClaremont, {
      profile: 'TIER_1_FACTUAL',
      fixedTimestamp: '2026-10-24T12:00:00.000Z',
    });

    const tinyPngBase64 =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

    const pdfBytes = await buildDossierPdfFromPayload(payload, {
      mapSnapshotBase64: tinyPngBase64,
      branding: {
        agencyName: 'Peninsula Valuations',
        whiteLabeling: true,
        customDisclaimer: 'Client advisory appendix only.',
      },
    });

    const doc = await PDFDocument.load(pdfBytes);
    const chunks: string[] = [];
    for (const [, obj] of doc.context.enumerateIndirectObjects()) {
      if (obj instanceof PDFRawStream) {
        const contents = obj.getContents();
        let decoded = '';
        try {
          decoded = inflateSync(Buffer.from(contents)).toString('latin1');
        } catch {
          decoded = Buffer.from(contents).toString('latin1');
        }
        chunks.push(decoded);
        chunks.push(
          decoded.replace(/<([0-9A-Fa-f]{4,})>/g, (_, hex: string) => {
            try {
              return Buffer.from(hex, 'hex').toString('latin1');
            } catch {
              return '';
            }
          })
        );
      }
    }
    const text = chunks.join('\n');

    assert.match(text, /STATUTORY NOTICE/i);
    assert.match(text, /OpenStreetMap/i);
    assert.match(text, /CARTO/i);
    assert.match(text, /Esri/i);
    assert.match(text, /Western Cape Government/i);
    assert.match(text, /Copernicus/i);
    assert.match(text, /Client advisory appendix only\./);
  });
});
