/**
 * ============================================================
 * FILE: src/utils/__tests__/pdfGenerator.compliance.unit.test.ts
 * PURPOSE:
 *   Verifies that buildPropertyPDFReportBytes in src/utils/pdfGenerator.ts
 *   never requests Google Street View (`/api/streetview/static`) and defaults
 *   directly to `/api/map/static-thumbnail` with open-data attribution when
 *   no client WebGL map screenshot is provided.
 *
 * RESPONSIBILITIES:
 *   - Mock globalThis.fetch to capture all requested URLs during PDF generation
 *   - Assert zero requests to `/api/streetview/static` or `/api/maps/media-token`
 *   - Assert `/api/map/static-thumbnail` is requested for valid coordinates
 *   - Assert generated PDF bytes start with `%PDF-`
 *
 * ARCHITECTURE ROLE:
 *   Regression guardrail for PDF export imagery compliance.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../pdfGenerator
 *
 * DATA FLOW:
 *   Input: PropertyPDFData without mapScreenshotDataUrl
 *   Output: PDF byte buffer + captured fetch URL assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to enforce removal of Google Street View from PDF exports.
 *
 * AI AGENT NOTES:
 *   - Always restore globalThis.fetch in finally blocks.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPropertyPDFReportBytes } from '../pdfGenerator';

// Minimal valid 1x1 transparent PNG
const ONE_PX_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
);

describe('pdfGenerator open-data imagery compliance', () => {
  test('never fetches /api/streetview/static and defaults directly to /api/map/static-thumbnail', async () => {
    const requestedUrls: string[] = [];
    const prevFetch = globalThis.fetch;
    const prevWindow = (globalThis as Record<string, unknown>).window;
    (globalThis as Record<string, unknown>).window = {
      location: { origin: 'http://localhost:3000' },
    };

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      requestedUrls.push(url);
      if (url.includes('/api/streetview/static') || url.includes('/api/maps/media-token')) {
        throw new Error(`Forbidden Google Street View PDF fetch: ${url}`);
      }
      if (url.includes('/api/map/static-thumbnail')) {
        return new Response(ONE_PX_PNG, {
          status: 200,
          headers: { 'content-type': 'image/png' },
        });
      }
      return new Response('Not found', { status: 404 });
    }) as typeof globalThis.fetch;

    try {
      const { pdfBytes: bytes } = await buildPropertyPDFReportBytes({
        erfNumber: '12345',
        suburb: 'Gardens',
        zoningCode: 'SR1',
        officialValue: 2500000,
        lngLat: [18.4241, -33.9249],
        branding: null,
      });

      assert.ok(bytes instanceof Uint8Array && bytes.length > 100, 'PDF bytes must be generated');
      const header = Buffer.from(bytes.slice(0, 5)).toString('ascii');
      assert.equal(header, '%PDF-', 'Output must be a valid PDF document');

      assert.equal(
        requestedUrls.some((u) => u.includes('/api/streetview/static')),
        false,
        'PDF generator must never request /api/streetview/static'
      );
      assert.equal(
        requestedUrls.some((u) => u.includes('/api/map/static-thumbnail')),
        true,
        'PDF generator must request /api/map/static-thumbnail when no mapScreenshotDataUrl is provided'
      );
    } finally {
      globalThis.fetch = prevFetch;
      if (prevWindow === undefined) {
        delete (globalThis as Record<string, unknown>).window;
      } else {
        (globalThis as Record<string, unknown>).window = prevWindow;
      }
    }
  });
});
