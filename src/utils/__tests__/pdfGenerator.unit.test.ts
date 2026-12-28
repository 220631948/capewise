/**
 * ============================================================
 * FILE: src/utils/__tests__/pdfGenerator.unit.test.ts
 * PURPOSE:
 *   Unit tests for single-parcel PDF generation (`buildPropertyPDFReportBytes`
 *   and `resolvePdfValuation`), verifying WinAnsi Unicode sanitization,
 *   single-line truncation, null/invalid coordinate guards, and valuation
 *   non-fabrication.
 *
 * RESPONSIBILITIES:
 *   - Verify `buildPropertyPDFReportBytes` encodes non-WinAnsi Unicode inputs
 *     (`\u202f`, `\u2265`, `\u2713`, em-dash, emoji) without throwing
 *   - Verify invalid/null/undefined/Null-Island `lngLat` values never throw,
 *     never invoke `fetch`, and render `Coordinates unavailable`
 *   - Verify `resolvePdfValuation` remains unfabricated for missing/non-finite inputs
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite for `src/utils/pdfGenerator.ts`.
 *
 * KEY ELEMENTS:
 *   - buildPropertyPDFReportBytes, resolvePdfValuation
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:zlib, pdf-lib
 *   - @/utils/pdfGenerator
 *
 * DATA FLOW:
 *   Input: synthetic PropertyPDFData payloads with Unicode and edge-case coordinates
 *   Output: PDF byte buffer assertions and decompressed content-stream text checks
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to verify WinAnsi sanitization and coordinate guards in
 *     buildPropertyPDFReportBytes.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { PDFDocument, PDFRawStream } from 'pdf-lib';
import {
  buildPropertyPDFReportBytes,
  resolvePdfValuation,
} from '@/utils/pdfGenerator';

async function extractPdfContentText(pdfBytes: Uint8Array): Promise<string> {
  const doc = await PDFDocument.load(pdfBytes);
  const chunks: string[] = [];
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFRawStream) {
      let text = '';
      try {
        text = zlib.inflateSync(Buffer.from(obj.contents)).toString('latin1');
      } catch {
        text = Buffer.from(obj.contents).toString('latin1');
      }
      chunks.push(text);
      const hexDecoded = text.replace(/<([0-9A-Fa-f]{4,})>/g, (_, hex: string) => {
        try {
          return Buffer.from(hex, 'hex').toString('latin1');
        } catch {
          return '';
        }
      });
      chunks.push(hexDecoded);
    }
  }
  return chunks.join('\n');
}

describe('pdfGenerator single-parcel WinAnsi sanitization and coordinate guards', () => {
  it('encodes non-WinAnsi Unicode inputs (U+202F, U+2265, U+2713, emoji) without throwing', async () => {
    const result = await buildPropertyPDFReportBytes({
      erfNumber: '1042\u202fA \u2713 \u{1F3E0}',
      suburb: 'Sea\u202fPoint \u2265 500m \u2014 Bo\u2011Kaap \u{1F30A} Stellenbosch\u00eb',
      zoningCode: 'GR4 \u2265 15m \u2713 \u{1F3D7}',
      officialValue: 5_250_000,
      lngLat: [18.389, -33.918],
      areaSqm: 620.5,
      branding: {
        agencyName: 'Atlantic\u202fValuers \u2713 \u{1F3E2} \u2265 Co.',
        primaryColorHex: '#0e98d9',
        whiteLabeling: true,
        customDisclaimer:
          'Verified\u202frecord \u2713: density \u2265 1.5 FAR \u2014 subject to CoCT DMS \u{1F4C4} ' +
          'with an intentionally very long disclaimer line that must be truncated cleanly within A4 margins.',
      },
    });

    assert.ok(result.pdfBytes instanceof Uint8Array);
    assert.ok(result.pdfBytes.byteLength > 500);
    assert.equal(Buffer.from(result.pdfBytes.subarray(0, 5)).toString('ascii'), '%PDF-');

    const streamText = await extractPdfContentText(result.pdfBytes);
    assert.ok(streamText.includes('ATLANTIC VALUERS [x]'), 'brand header should be sanitized');
    assert.ok(streamText.includes('>= 500m'), 'greater-than-or-equal sign should map to >=');
    assert.ok(streamText.includes('[x]'), 'checkmark should map to [x]');
  });

  it('handles null, undefined, Null-Island [0,0], NaN, and out-of-bounds lngLat without throwing or fetching imagery', async () => {
    const invalidInputs: Array<[number, number] | null | undefined> = [
      null,
      undefined,
      [0, 0],
      [Number.NaN, -33.9249],
      [200, -33.9249],
      [18.4241, -95],
    ];

    const originalFetch = globalThis.fetch;
    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      throw new Error('fetch must not be called for invalid coordinates');
    }) as typeof fetch;

    try {
      for (const lngLat of invalidInputs) {
        const result = await buildPropertyPDFReportBytes({
          erfNumber: '9999',
          suburb: 'Gardens',
          zoningCode: 'SR1',
          officialValue: null,
          lngLat,
          branding: null,
        });

        assert.ok(result.pdfBytes.byteLength > 500);
        const streamText = await extractPdfContentText(result.pdfBytes);
        assert.ok(
          streamText.includes('Coordinates unavailable'),
          `expected Coordinates unavailable for lngLat=${JSON.stringify(lngLat)}`
        );
        assert.ok(
          streamText.includes('Unknown - insufficient data'),
          'unknown valuation must stay unfabricated and WinAnsi-safe'
        );
      }

      assert.equal(fetchCalls, 0, 'must never fetch imagery when coordinates are invalid');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('preserves resolvePdfValuation non-fabrication contract', () => {
    assert.deepEqual(resolvePdfValuation(null), { kind: 'unknown' });
    assert.deepEqual(resolvePdfValuation(undefined), { kind: 'unknown' });
    assert.deepEqual(resolvePdfValuation(Number.NaN), { kind: 'unknown' });
    assert.deepEqual(resolvePdfValuation(Number.POSITIVE_INFINITY), { kind: 'unknown' });
    assert.deepEqual(resolvePdfValuation(2_500_000), { kind: 'official', value: 2_500_000 });
  });
});
