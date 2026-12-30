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
import { inflateSync } from 'node:zlib';
import { PDFArray, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import {
  CADASTRE_PDF_PALETTE,
  getExportFilename,
  buildCadastreDxfContent,
  buildCadastreGisPdfBytes,
  generateCadastreGisPdf,
  type CadastreExportRecord,
} from '../cadastreExportService';
import {
  computeContrastRatio,
  resolveContrastForegroundRgb,
} from '@/services/branding/pdfBrandingAdapter';

interface PdfTextDrawOp {
  text: string;
  x: number;
  y: number;
}

async function extractPageTextOps(pdfBytes: Uint8Array): Promise<PdfTextDrawOp[][]> {
  const doc = await PDFDocument.load(pdfBytes);
  const pages: PdfTextDrawOp[][] = [];

  for (const page of doc.getPages()) {
    const contents = page.node.Contents();
    const streams: PDFRawStream[] = [];
    if (contents instanceof PDFRawStream) {
      streams.push(contents);
    } else if (contents instanceof PDFArray) {
      for (let i = 0; i < contents.size(); i++) {
        const item = doc.context.lookup(contents.get(i));
        if (item instanceof PDFRawStream) streams.push(item);
      }
    }

    let combined = '';
    for (const st of streams) {
      const filter = st.dict.lookup(PDFName.of('Filter'));
      const raw = st.contents;
      const buf = filter && String(filter).includes('FlateDecode') ? inflateSync(raw) : Buffer.from(raw);
      combined += buf.toString('latin1') + '\n';
    }

    const ops: PdfTextDrawOp[] = [];
    let currentX = 0;
    let currentY = 0;
    for (const line of combined.split('\n')) {
      if (line.trim() === 'BT') {
        currentX = 0;
        currentY = 0;
        continue;
      }
      const tdMatch = /^\s*([0-9.-]+)\s+([0-9.-]+)\s+Td\s*$/.exec(line);
      if (tdMatch) {
        currentX += Number(tdMatch[1]);
        currentY += Number(tdMatch[2]);
        continue;
      }
      const tmMatch = /^\s*[0-9.-]+\s+[0-9.-]+\s+[0-9.-]+\s+[0-9.-]+\s+([0-9.-]+)\s+([0-9.-]+)\s+Tm\s*$/.exec(line);
      if (tmMatch) {
        currentX = Number(tmMatch[1]);
        currentY = Number(tmMatch[2]);
        continue;
      }
      const hexTj = /<([0-9A-Fa-f]+)>\s*Tj/.exec(line);
      if (hexTj) {
        ops.push({
          text: Buffer.from(hexTj[1], 'hex').toString('latin1'),
          x: currentX,
          y: currentY,
        });
      }
    }
    pages.push(ops);
  }

  return pages;
}

function makeSyntheticParcels(count: number): CadastreExportRecord[] {
  return Array.from({ length: count }, (_, idx) => ({
    ...SAMPLE_PARCELS[0],
    id: `erf-${2000 + idx}`,
    erfNumber: String(2000 + idx),
    suburb: idx % 2 === 0 ? 'Sea Point ≥ 400m²' : 'Claremont',
    zoningCode: idx % 3 === 0 ? 'GB1' : 'SR1',
    zoningDescription: idx % 3 === 0 ? 'General Business 1' : 'Single Residential 1',
    valuationZar: 2_500_000 + idx * 125_000,
  }));
}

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
        [18.4720, -33.9388],
        [18.4723, -33.9388],
        [18.4723, -33.9391],
        [18.4720, -33.9391],
        [18.4720, -33.9388],
      ],
    ],
  },
];

describe('cadastreExportService DXF & Live PDF Snapshot Tests', () => {
  test('1. getExportFilename produces predictable .dxf filenames for full, filtered, and selected modes', () => {
    assert.strictEqual(getExportFilename('dxf', 'full', '2026-12-21'), 'capewise_export_2026-12-21.dxf');
    assert.strictEqual(getExportFilename('dxf', 'filtered', '2026-12-21'), 'capewise_export_2026-12-21_filtered.dxf');
    assert.strictEqual(getExportFilename('dxf', 'selected', '2026-12-21'), 'capewise_export_2026-12-21_selected.dxf');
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
      /Null Island \[0, 0\]/i,
    );
  });

  test('3. buildCadastreGisPdfBytes embeds live MapLibre PNG snapshot when provided', async () => {
    const pdfBytes = await buildCadastreGisPdfBytes(SAMPLE_PARCELS, {
      mode: 'selected',
      dateStr: '2026-12-21',
      mapSnapshotDataUrl: SAMPLE_PNG_DATA_URL,
    });
    assert.ok(pdfBytes instanceof Uint8Array && pdfBytes.length > 500, 'Must output valid PDF bytes');
    const pdfText = Buffer.from(pdfBytes).toString('latin1');
    assert.ok(pdfText.startsWith('%PDF-'), 'Output must have PDF header');
    assert.ok(pdfText.includes('/Subtype /Image'), 'PDF with PNG snapshot must embed an Image XObject');
    assert.ok(!pdfText.includes('MAP SNAPSHOT  —  PLACEHOLDER'), 'Must not contain placeholder text');
  });

  test('4. buildCadastreGisPdfBytes falls back gracefully without PNG snapshot', async () => {
    const pdfBytes = await buildCadastreGisPdfBytes(SAMPLE_PARCELS, {
      mode: 'filtered',
      dateStr: '2026-12-21',
      mapSnapshotDataUrl: null,
    });
    assert.ok(pdfBytes instanceof Uint8Array && pdfBytes.length > 500, 'Must output valid PDF bytes');
    const pdfText = Buffer.from(pdfBytes).toString('latin1');
    assert.ok(pdfText.startsWith('%PDF-'), 'Output must have PDF header');
    assert.ok(!pdfText.includes('/Subtype /Image'), 'Fallback PDF without PNG must not embed an Image XObject');
    assert.ok(!pdfText.includes('MAP SNAPSHOT  —  PLACEHOLDER'), 'Fallback must not render literal placeholder');
  });

  test('5. buildCadastreGisPdfBytes sanitizes non-WinAnsi Unicode inputs such as "Sea Point ≥ 400m²"', async () => {
    const unicodeParcel: CadastreExportRecord = {
      ...SAMPLE_PARCELS[0],
      suburb: 'Sea Point ≥ 400m²',
      address: '12 Beach Rd → Signal Hill',
    };
    const pdfBytes = await buildCadastreGisPdfBytes([unicodeParcel], {
      mode: 'selected',
      dateStr: '2026-12-29',
      datasetLabel: 'Sea Point ≥ 400m² Roll',
    });
    const pages = await extractPageTextOps(pdfBytes);
    assert.equal(pages.length, 1);
    const joined = pages[0].map((o) => o.text).join('\n');
    assert.ok(joined.includes('Sea Point >= 400'), 'Sanitized Unicode suburb must render without crashing');
  });

  test('6. CADASTRE_PDF_PALETTE banner, card, rates, and zoning inks all meet WCAG 2.1 AA (>= 4.5:1)', () => {
    const bannerFg = resolveContrastForegroundRgb(CADASTRE_PDF_PALETTE.primary);
    assert.ok(
      computeContrastRatio(bannerFg.primary, CADASTRE_PDF_PALETTE.primary) >= 4.5,
      'Banner primary ink must meet WCAG AA 4.5:1'
    );
    assert.ok(
      computeContrastRatio(bannerFg.muted, CADASTRE_PDF_PALETTE.primary) >= 4.5,
      'Banner muted ink must meet WCAG AA 4.5:1'
    );
    assert.ok(
      computeContrastRatio(CADASTRE_PDF_PALETTE.primary, CADASTRE_PDF_PALETTE.cardBg) >= 4.5,
      'Card accent ink on cardBg must meet WCAG AA 4.5:1'
    );
    assert.ok(
      computeContrastRatio(CADASTRE_PDF_PALETTE.primary, CADASTRE_PDF_PALETTE.rowEvenBg) >= 4.5,
      'Rates ink on alternating table row must meet WCAG AA 4.5:1'
    );
    assert.ok(
      computeContrastRatio(CADASTRE_PDF_PALETTE.primary, CADASTRE_PDF_PALETTE.whiteBg) >= 4.5,
      'Rates ink on white table row must meet WCAG AA 4.5:1'
    );
    assert.ok(
      computeContrastRatio(CADASTRE_PDF_PALETTE.commercialZoning, CADASTRE_PDF_PALETTE.rowEvenBg) >= 4.5,
      'Commercial zoning ink must meet WCAG AA 4.5:1'
    );
    assert.ok(
      computeContrastRatio(CADASTRE_PDF_PALETTE.residentialZoning, CADASTRE_PDF_PALETTE.rowEvenBg) >= 4.5,
      'Residential zoning ink must meet WCAG AA 4.5:1'
    );
  });

  test('7. 30-parcel, 31-parcel, and 50-parcel GIS PDFs place legend above y=32 and stamp distinct footers on every page', async () => {
    for (const count of [30, 31, 50]) {
      const pdfBytes = await buildCadastreGisPdfBytes(makeSyntheticParcels(count), {
        mode: 'full',
        dateStr: '2026-12-29',
        mapSnapshotDataUrl: null,
      });
      const pages = await extractPageTextOps(pdfBytes);
      assert.ok(pages.length >= 2, `${count}-parcel export must span at least 2 pages`);

      // Verify legend heading and all 5 legend rows appear above footer divider y = 32
      let legendHeadingFound = false;
      let legendLastRowFound = false;
      for (const pageOps of pages) {
        for (const op of pageOps) {
          if (op.text.includes('LEGEND') && op.text.includes('ZONING & PROVENANCE')) {
            legendHeadingFound = true;
            assert.ok(op.y > 32, `${count} parcels: legend heading y=${op.y} must be above footer divider y=32`);
          }
          if (op.text.includes('General Valuation Roll 2025')) {
            legendLastRowFound = true;
            assert.ok(op.y > 32, `${count} parcels: last legend item y=${op.y} must be above footer divider y=32`);
          }
        }
      }
      assert.ok(legendHeadingFound, `${count} parcels: legend heading must be present`);
      assert.ok(legendLastRowFound, `${count} parcels: final legend row must be present`);

      // Verify every page has its own distinct Page X of N and disclaimer lines with zero overlap
      pages.forEach((pageOps, idx) => {
        const expectedLabel = `Page ${idx + 1} of ${pages.length}`;
        const pageNumOps = pageOps.filter((o) => /^Page \d+ of \d+$/.test(o.text));
        assert.equal(
          pageNumOps.length,
          1,
          `${count} parcels page ${idx + 1}: expected exactly 1 page-number stamp, got ${pageNumOps.map((o) => o.text).join(', ')}`
        );
        assert.equal(pageNumOps[0].text, expectedLabel);
        assert.ok(
          pageOps.some((o) => o.text.includes('Cadastre dossiers are statutory excerpts')),
          `${count} parcels page ${idx + 1}: disclaimer line 1 must be stamped`
        );
      });
    }
  });

  test('8. generateCadastreGisPdf rethrows errors cleanly without invoking window.print()', async () => {
    let printCalled = false;
    const globalRef = globalThis as unknown as { window?: { print: () => void } };
    const origWindow = globalRef.window;
    globalRef.window = {
      print: () => {
        printCalled = true;
      },
    };
    try {
      // In Node without document/URL.createObjectURL, downloadBlob throws after PDF generation
      await assert.rejects(
        () => generateCadastreGisPdf(SAMPLE_PARCELS, { mode: 'selected', dateStr: '2026-12-29' }),
        Error
      );
      assert.equal(printCalled, false, 'window.print() must never be invoked as a fallback');
    } finally {
      if (origWindow === undefined) {
        delete globalRef.window;
      } else {
        globalRef.window = origWindow;
      }
    }
  });
});
