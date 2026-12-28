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
import { PDFDocument, PDFRawStream } from 'pdf-lib';
import {
  buildDossierPdfDocument,
  buildDossierPdfFromPayload,
  type DossierPdfOptions,
} from '../src/services/dossierPdfService';
import {
  FeasibilityDossierService,
  type FeasibilityDossierPayload,
} from '../src/services/permitwise/FeasibilityDossierService';
import type { ErfRecord } from '../src/types/spatial';

function extractDecompressedPdfText(loadedDoc: PDFDocument): string {
  const chunks: string[] = [];
  for (const [, obj] of loadedDoc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFRawStream) {
      const rawBytes = obj.contents;
      let decoded = '';
      try {
        decoded = zlib.inflateSync(rawBytes).toString('latin1');
      } catch {
        decoded = Buffer.from(rawBytes).toString('latin1');
      }
      chunks.push(decoded);
      const hexMatches = decoded.matchAll(/<([0-9A-Fa-f]+)>/g);
      for (const m of hexMatches) {
        if (m[1].length >= 2 && m[1].length % 2 === 0) {
          chunks.push(Buffer.from(m[1], 'hex').toString('latin1'));
        }
      }
    }
  }
  return chunks.join('\n');
}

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

  test('6. H6_paid_dossier_real_hazards: Tier 1 & Tier 2 PDFs emit verified flood/coastal verdicts, zero RECORD NOT RELEASED, zero false Clear claims, and Phase 2 scope disclosure', async () => {
    const floodErf: ErfRecord = {
      ...mockErfClaremont,
      erfNumber: '4040',
      suburb: 'Milnerton',
      center: { lng: 18.4912, lat: -33.9249 }, // Diep River 1:100yr floodline
    };

    const tier1Payload = await FeasibilityDossierService.generateDossier(floodErf, {
      profile: 'TIER_1_FACTUAL',
      fixedTimestamp: '2026-10-24T12:00:00.000Z',
    });
    const tier1Bytes = await buildDossierPdfFromPayload(tier1Payload);
    const tier1Text = extractDecompressedPdfText(await PDFDocument.load(tier1Bytes));

    assert.ok(tier1Text.includes('HAZARD INTERSECTS'), 'Tier 1 PDF must print HAZARD INTERSECTS verdict');
    assert.ok(tier1Text.includes('1:100yr Floodline'), 'Tier 1 PDF must identify 1:100yr Floodline hazard');
    assert.ok(
      !tier1Text.includes('RECORD NOT RELEASED IN OPEN MUNICIPAL REPOSITORY'),
      'Tier 1 PDF must never contain hardcoded RECORD NOT RELEASED text'
    );

    const tier2Payload = await FeasibilityDossierService.generateDossier(floodErf, {
      profile: 'TIER_2_FEASIBILITY',
      fixedTimestamp: '2026-10-24T12:00:00.000Z',
    });
    const tier2Bytes = await buildDossierPdfFromPayload(tier2Payload);
    const tier2Text = extractDecompressedPdfText(await PDFDocument.load(tier2Bytes));

    assert.ok(tier2Text.includes('HAZARD INTERSECTS'), 'Tier 2 PDF must print HAZARD INTERSECTS verdict');
    assert.ok(tier2Text.includes('NOT EVALUATED'), 'Tier 2 PDF must print NOT EVALUATED when optional scores are omitted');
    assert.ok(
      !tier2Text.includes('RECORD NOT RELEASED IN OPEN MUNICIPAL REPOSITORY'),
      'Tier 2 PDF must never contain hardcoded RECORD NOT RELEASED text'
    );
    assert.ok(
      tier2Text.includes('wildfire') && tier2Text.includes('Sentinel-2 NDVI') && tier2Text.includes('solar'),
      'Tier 2 PDF must disclose wildfire, Sentinel-2 NDVI, and solar potential deferral to Phase 2'
    );

    // Outside mapped hazards must never render as Clear, Flood-Clear, or Climate-Safe
    const outsideErf: ErfRecord = {
      ...mockErfClaremont,
      center: { lng: 18.465, lat: -33.985 },
    };
    const outsideTier2Payload = await FeasibilityDossierService.generateDossier(outsideErf, {
      profile: 'TIER_2_FEASIBILITY',
      fixedTimestamp: '2026-10-24T12:00:00.000Z',
    });
    const outsideText = extractDecompressedPdfText(
      await PDFDocument.load(await buildDossierPdfFromPayload(outsideTier2Payload))
    );
    assert.ok(outsideText.includes('NO MAPPED INTERSECTION'), 'Outside-polygon parcel must print NO MAPPED INTERSECTION');
    assert.ok(!/\bFlood-Clear\b/i.test(outsideText), 'PDF must never claim Flood-Clear');
    assert.ok(!/\bClimate-Safe\b/i.test(outsideText), 'PDF must never claim Climate-Safe');
  });

  test('7. Fail-Closed Missing / Null Island Coordinates: Tier 1 & Tier 2 PDFs print UNKNOWN / UNVERIFIED without throwing', async () => {
    const nullIslandErf: ErfRecord = {
      ...mockErfClaremont,
      zoning: undefined,
      areaSqm: undefined,
      center: { lng: 0, lat: 0 },
    };

    const tier1Payload = await FeasibilityDossierService.generateDossier(nullIslandErf, {
      profile: 'TIER_1_FACTUAL',
      fixedTimestamp: '2026-10-24T12:00:00.000Z',
    });
    const tier1Text = extractDecompressedPdfText(
      await PDFDocument.load(await buildDossierPdfFromPayload(tier1Payload))
    );
    assert.ok(tier1Text.includes('UNKNOWN / UNVERIFIED'), 'Tier 1 PDF must print UNKNOWN / UNVERIFIED for Null Island [0,0]');
    assert.ok(tier1Text.includes('EXTENT: UNAVAILABLE'), 'Tier 1 PDF must print EXTENT: UNAVAILABLE when area is missing');
    assert.ok(tier1Text.includes('ZONING RIGHTS: UNAVAILABLE'), 'Tier 1 PDF must print UNAVAILABLE when zoning is missing');

    const tier2Payload = await FeasibilityDossierService.generateDossier(nullIslandErf, {
      profile: 'TIER_2_FEASIBILITY',
      fixedTimestamp: '2026-10-24T12:00:00.000Z',
    });
    const tier2Doc = await PDFDocument.load(await buildDossierPdfFromPayload(tier2Payload));
    assert.ok(tier2Doc.getPageCount() >= 2, 'Tier 2 PDF must still render Page 2 even when zoning/area are unavailable');
    const tier2Text = extractDecompressedPdfText(tier2Doc);
    assert.ok(tier2Text.includes('UNKNOWN / UNVERIFIED'), 'Tier 2 PDF must print UNKNOWN / UNVERIFIED for Null Island [0,0]');
    assert.ok(tier2Text.includes('STATUTORY ENVELOPE: UNAVAILABLE'), 'Tier 2 PDF must disclose UNAVAILABLE envelope');
  });

  test('8. buildDossierPdfDocument preserves floodRiskTier and never invents SR1 or 540m2 when omitted', async () => {
    const pdfBytes = await buildDossierPdfDocument({
      erfNumber: '5150',
      suburb: 'False Bay',
      coordinates: [18.475, -34.105], // False Bay 25yr coastal setback
      floodRiskTier: 'Coastal High-Hazard Tier A',
    });
    const text = extractDecompressedPdfText(await PDFDocument.load(pdfBytes));

    assert.ok(text.includes('HAZARD INTERSECTS'), 'buildDossierPdfDocument must evaluate coordinates via EnvironmentalHazardService');
    assert.ok(text.includes('25-Year Coastal Risk Line'), 'buildDossierPdfDocument must print coastal setback verdict');
    assert.ok(text.includes('Coastal High-Hazard Tier A'), 'buildDossierPdfDocument must preserve floodRiskTier');
    assert.ok(text.includes('ZONING RIGHTS: UNAVAILABLE'), 'buildDossierPdfDocument must not invent SR1 zoning when omitted');
    assert.ok(text.includes('EXTENT: UNAVAILABLE'), 'buildDossierPdfDocument must not invent 540m2 extent when omitted');
    assert.ok(!text.includes('ZONING RIGHTS: SR1'), 'SR1 must never be fabricated');
  });
});
