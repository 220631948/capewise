/**
 * ============================================================
 * FILE: src/utils/__tests__/pdfGeneratorAttribution.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying src/utils/pdfGenerator.ts emits mandatory Google Maps
 *   credits for Street View embeds, OpenStreetMap + CARTO + Chief Surveyor-General
 *   credits for cadastral static-thumbnail embeds, and non-overridable statutory
 *   notices even when tenant branding supplies a customDisclaimer.
 *
 * RESPONSIBILITIES:
 *   - Verify Street View embed emits Google Maps attribution
 *   - Verify static-thumbnail fallback emits OSM, CARTO, and CSG attributions
 *   - Verify branding.customDisclaimer appends after DOSSIER_STATUTORY_DISCLAIMER
 *     and never suppresses statutory or dataset credits
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit test suite under src/utils/__tests__/.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:zlib, pdf-lib
 *   - @/utils/pdfGenerator
 *   - @/services/dossierStatutoryConstants
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import { PDFDocument, PDFRawStream } from 'pdf-lib';
import { buildPropertyPDFReportBytes } from '@/utils/pdfGenerator';

const TINY_PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
);

async function extractPdfText(pdfBytes: Uint8Array): Promise<string> {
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
      const hexDecoded = decoded.replace(/<([0-9A-Fa-f]{4,})>/g, (_, hex: string) => {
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

describe('pdfGenerator — imagery and non-overridable footer attributions', () => {
  it('emits Google Maps credits when Street View static imagery is embedded', async () => {
    const fetchImpl = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/streetview/static')) {
        return new Response(TINY_PNG_BYTES, {
          status: 200,
          headers: { 'content-type': 'image/png' },
        });
      }
      return new Response(null, { status: 404 });
    }) as typeof fetch;

    const result = await buildPropertyPDFReportBytes({
      erfNumber: '2048',
      suburb: 'Sea Point',
      zoningCode: 'GR4',
      officialValue: 4_850_000,
      lngLat: [18.389, -33.918],
      areaSqm: 520,
      branding: {
        agencyName: 'Atlantic Advisory',
        whiteLabeling: true,
        customDisclaimer: 'Custom tenant advisory notice for client review.',
      },
      fetchImpl,
    });

    const text = await extractPdfText(result.pdfBytes);
    assert.match(text, /Google Maps/i, 'Street View embed must emit Google Maps credit');
    assert.match(text, /STATUTORY ADVISORY/i, 'Must preserve non-overridable statutory disclaimer');
    assert.match(text, /City of Cape Town Open Data/i, 'Must include CoCT Open Data credit');
    assert.match(text, /Chief Surveyor-General/i, 'Must include Chief Surveyor-General credit');
    assert.match(
      text,
      /Custom tenant advisory notice for client review\./,
      'Must append tenant customDisclaimer after required lines'
    );
  });

  it('emits OpenStreetMap, CARTO, and Chief Surveyor-General credits for cadastral static-thumbnail fallback embeds', async () => {
    const fetchImpl = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/streetview/static')) {
        return new Response(null, { status: 404 });
      }
      if (url.includes('/api/map/static-thumbnail')) {
        return new Response(TINY_PNG_BYTES, {
          status: 200,
          headers: { 'content-type': 'image/png' },
        });
      }
      return new Response(null, { status: 404 });
    }) as typeof fetch;

    const result = await buildPropertyPDFReportBytes({
      erfNumber: '3091',
      suburb: 'Claremont',
      zoningCode: 'SR1',
      officialValue: 3_100_000,
      lngLat: [18.465, -33.981],
      areaSqm: 610,
      branding: {
        agencyName: 'Southern Suburbs Valuers',
        whiteLabeling: true,
        customDisclaimer: 'Prepared for underwriting desk.',
      },
      fetchImpl,
    });

    const text = await extractPdfText(result.pdfBytes);
    assert.match(text, /OpenStreetMap/i, 'Static thumbnail must emit OpenStreetMap ODbL credit');
    assert.match(text, /CARTO/i, 'Static thumbnail must emit CARTO credit');
    assert.match(
      text,
      /Chief Surveyor-General/i,
      'Static thumbnail must emit Chief Surveyor-General credit'
    );
    assert.match(text, /STATUTORY ADVISORY/i, 'Must retain statutory disclaimer');
    assert.match(text, /Prepared for underwriting desk\./, 'Must append tenant disclaimer');
  });
});
