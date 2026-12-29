/**
 * ============================================================
 * FILE: src/utils/__tests__/pdfGenerator.unit.test.ts
 * PURPOSE:
 *   Unit tests for buildPropertyPDFReportBytes verifying WinAnsi Unicode
 *   sanitization, font-metric width bounding, nullable/Null-Island coordinate
 *   guards, valuation de-fabrication preservation, and PropertyTab CBD-fallback
 *   removal.
 *
 * RESPONSIBILITIES:
 *   - Verify non-WinAnsi symbols (\u202f, \u2265, \u2713, emoji) and overlong
 *     branding, suburb, zoning, and disclaimer strings generate valid PDFs
 *     without throwing or overflowing card widths
 *   - Verify valid WinAnsi Afrikaans diacritics and m² notation are preserved
 *   - Verify lngLat: null and [0, 0] render "Coordinates unavailable", never
 *     print "0.00000", and never call Street View or static-thumbnail endpoints
 *   - Verify PropertyTab.tsx has zero Cape Town CBD fallback coordinate literals
 *
 * ARCHITECTURE ROLE:
 *   Unit regression suite for src/utils/pdfGenerator.ts.
 *
 * KEY ELEMENTS:
 *   - Decompressed PDF content-stream inspection helper
 *   - Unicode & overflow stress test
 *   - Nullable / Null-Island coordinate & zero-fetch test
 *   - Static PropertyTab CBD-fallback regression check
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, node:zlib
 *   - pdf-lib (PDFDocument, PDFName, PDFRawStream)
 *   - ../pdfGenerator
 *
 * DATA FLOW:
 *   Input: PropertyPDFData fixtures
 *   Output: Assertions on generated PDF bytes, extracted text, and fetch calls
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created unit test suite for single-parcel PDF hardening.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test src/utils/__tests__/pdfGenerator.unit.test.ts`.
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { inflateSync } from 'node:zlib';
import { PDFDocument, PDFName, PDFRawStream, StandardFonts } from 'pdf-lib';
import {
  buildPropertyPDFReportBytes,
  resolvePdfValuation,
} from '../pdfGenerator';

async function extractPdfContentStreamText(pdfBytes: Uint8Array): Promise<string> {
  const doc = await PDFDocument.load(pdfBytes);
  const chunks: string[] = [];
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFRawStream) {
      const filter = obj.dict.get(PDFName.of('Filter'));
      const raw = obj.getContents();
      try {
        const bytes =
          filter && String(filter).includes('FlateDecode') ? inflateSync(raw) : raw;
        chunks.push(Buffer.from(bytes).toString('latin1'));
      } catch {
        chunks.push(Buffer.from(raw).toString('latin1'));
      }
    }
  }
  return chunks.join('\n');
}

function extractPdfHexStrings(streamText: string): string[] {
  const results: string[] = [];
  const hexMatches = streamText.matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g);
  for (const m of hexMatches) {
    const hex = m[1];
    const bytes = Buffer.from(hex, 'hex');
    results.push(bytes.toString('latin1'));
  }
  const parenMatches = streamText.matchAll(/\(([^)]*)\)\s*Tj/g);
  for (const m of parenMatches) {
    results.push(m[1]);
  }
  return results;
}

test('buildPropertyPDFReportBytes handles non-WinAnsi Unicode, Afrikaans diacritics, emoji, and overlong strings without throwing or overflowing', async () => {
  const overlongAgency =
    'Belgravia & Stellenbosch Geïntegreerde Eiendomsadviseurs ✓ ≥ 2026 🏠 '.repeat(4);
  const overlongSuburb =
    'Sê-Maar-Net Bo-Kaap / Vredehoek / Oranjezicht — Uitbreiding ≥ 450\u202fm² ✓ 🏡 '.repeat(3);
  const overlongDisclaimer =
    'Statutêre vrywaring ✓ Alle berekeninge ≥ R\u202f1\u202f500\u202f000 is slegs vir inligting en onderhewig aan Stad Kaapstad DMS 2015 verifikasie. '.repeat(
      4,
    );

  const prevFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response('unavailable', { status: 404 })) as typeof fetch;

  try {
    const result = await buildPropertyPDFReportBytes({
      erfNumber: 'ERF-1042\u202f✓\u2265100-LONG-IDENTIFIER-'.repeat(4),
      suburb: overlongSuburb,
      zoningCode: 'GR4-CUSTOM-OVERLAY-✓-≥-15M-LONG-CODE-'.repeat(4),
      officialValue: 12_450_000,
      lngLat: [18.4142, -33.9361],
      areaSqm: 642.5,
      branding: {
        agencyName: overlongAgency,
        primaryColorHex: '#0e98d9',
        whiteLabeling: true,
        customDisclaimer: overlongDisclaimer,
      },
    });

    assert.ok(result.pdfBytes instanceof Uint8Array);
    assert.ok(result.pdfBytes.byteLength > 1000, 'PDF bytes must be non-empty');

    const loaded = await PDFDocument.load(result.pdfBytes);
    assert.ok(loaded.getPageCount() >= 1, 'PDF must contain at least one page');
    const page = loaded.getPage(0);
    const { width } = page.getSize();
    const contentWidth = width - 72; // PdfDocumentEngine marginX = 36 each side

    const streamText = await extractPdfContentStreamText(result.pdfBytes);
    const drawnStrings = extractPdfHexStrings(streamText);
    assert.ok(drawnStrings.length > 10, 'expected drawn text operators in PDF stream');

    const fullDrawnText = drawnStrings.join('\n');
    // Normalized Unicode symbols (PdfDocumentEngine normalizes \u2713 -> OK and \u2265 -> >=)
    assert.ok(fullDrawnText.includes('OK'), 'checkmark \\u2713 should normalize to OK');
    assert.ok(fullDrawnText.includes('>='), 'gte \\u2265 should normalize to >=');
    // Preserved valid WinAnsi characters
    assert.ok(fullDrawnText.includes('642.5 m²'), 'm² notation should be preserved');
    assert.ok(
      fullDrawnText.includes('Sê-Maar-Net') || fullDrawnText.includes('Statutêre'),
      'Afrikaans diacritics should be preserved',
    );
    // Ellipsis truncation applied to overlong bounded fields
    assert.ok(fullDrawnText.includes('...'), 'overlong strings should truncate with ellipsis');

    // Verify no single drawn line exceeds page content width when measured with Helvetica 6.5pt minimum
    const fontHelvetica = await loaded.embedFont(StandardFonts.Helvetica);
    for (const line of drawnStrings) {
      assert.ok(
        fontHelvetica.widthOfTextAtSize(line, 6.5) <= contentWidth + 1,
        `drawn line exceeded content width: "${line}"`,
      );
    }
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test('buildPropertyPDFReportBytes handles lngLat: null and [0, 0] without throwing, printing 0.00000, or fetching imagery', async () => {
  const fetchedUrls: string[] = [];
  const prevFetch = globalThis.fetch;
  const globalObj = globalThis as unknown as { window?: { location: { origin: string } } };
  const prevWindow = globalObj.window;
  globalObj.window = { location: { origin: 'https://capewise.test' } };
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    fetchedUrls.push(String(input));
    return new Response('', { status: 500 });
  }) as typeof fetch;

  try {
    for (const badLngLat of [null, [0, 0] as [number, number], [210, -95] as [number, number]]) {
      const result = await buildPropertyPDFReportBytes({
        erfNumber: '4096',
        suburb: 'Claremont',
        zoningCode: 'SR1',
        officialValue: null,
        lngLat: badLngLat,
        areaSqm: 510,
        branding: null,
      });

      assert.ok(result.pdfBytes.byteLength > 800);
      const streamText = await extractPdfContentStreamText(result.pdfBytes);
      const drawnText = extractPdfHexStrings(streamText).join('\n');

      assert.ok(
        drawnText.includes('Coordinates unavailable'),
        `expected "Coordinates unavailable" for lngLat=${JSON.stringify(badLngLat)}`,
      );
      assert.equal(
        drawnText.includes('0.00000'),
        false,
        `must not print 0.00000 for lngLat=${JSON.stringify(badLngLat)}`,
      );
      assert.ok(
        drawnText.includes('Unknown - insufficient data'),
        'valuation de-fabrication invariant must remain intact',
      );
    }

    assert.equal(
      fetchedUrls.filter(
        (u) => u.includes('/api/streetview/static') || u.includes('/api/map/static-thumbnail'),
      ).length,
      0,
      `must not fetch Street View or static-thumbnail when coordinates are invalid, fetched: ${fetchedUrls.join(', ')}`,
    );
  } finally {
    globalThis.fetch = prevFetch;
    globalObj.window = prevWindow;
  }
});

test('resolvePdfValuation preserves valuation de-fabrication invariant', () => {
  assert.deepEqual(resolvePdfValuation(null), { kind: 'unknown' });
  assert.deepEqual(resolvePdfValuation(undefined), { kind: 'unknown' });
  assert.deepEqual(resolvePdfValuation(Number.NaN), { kind: 'unknown' });
  assert.deepEqual(resolvePdfValuation(3_500_000), { kind: 'official', value: 3_500_000 });
});

test('PropertyTab.tsx contains zero references to Cape Town CBD fallback coordinates', () => {
  const propertyTabSource = readFileSync(
    resolve(process.cwd(), 'src/components/map/drawer/PropertyTab.tsx'),
    'utf8',
  );
  assert.equal(
    propertyTabSource.includes('18.4241'),
    false,
    'PropertyTab.tsx must not reference 18.4241 CBD fallback',
  );
  assert.equal(
    propertyTabSource.includes('-33.9249'),
    false,
    'PropertyTab.tsx must not reference -33.9249 CBD fallback',
  );
});
