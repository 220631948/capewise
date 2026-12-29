/**
 * ============================================================
 * FILE: src/server/services/csvEnrichmentService.bulkGeocode.test.ts
 * PURPOSE:
 *   Verifies that bulk CSV address enrichment never calls public
 *   OpenStreetMap Nominatim (`nominatim.openstreetmap.org`) and surfaces
 *   an actionable error when commercial geocoding (`OPENCAGE_API_KEY`)
 *   is unconfigured.
 *
 * RESPONSIBILITIES:
 *   - Assert zero outbound requests to nominatim.openstreetmap.org when
 *     OPENCAGE_API_KEY is unset.
 *   - Assert zero outbound requests to nominatim.openstreetmap.org when
 *     OPENCAGE_API_KEY is set and OpenCage fails or returns empty results.
 *   - Assert an actionable error reason mentioning OPENCAGE_API_KEY is
 *     returned on the failed address row while non-address rows still succeed.
 *
 * ARCHITECTURE ROLE:
 *   Regression guard for Requirement 5 (OSM Nominatim bulk-geocoding policy).
 *
 * KEY ELEMENTS:
 *   - enrichCsvBatch, clearEnrichmentCachesForTesting
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./csvEnrichmentService.ts
 *
 * DATA FLOW:
 *   Input: CSV rows with streetAddress + mocked globalThis.fetch
 *   Output: EnrichedRowResult[] assertions + outbound URL inspection
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created alongside bulk Nominatim fallback removal.
 *   - 2026-12-29: Replaced URL substring checks with strict `new URL(...).hostname` matching to satisfy CodeQL `js/incomplete-url-substring-sanitization`.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  clearEnrichmentCachesForTesting,
  enrichCsvBatch,
} from './csvEnrichmentService.ts';

function hasHostname(rawUrl: string, expectedHost: string): boolean {
  try {
    return new URL(rawUrl).hostname.toLowerCase() === expectedHost.toLowerCase();
  } catch {
    return false;
  }
}

test('enrichCsvBatch makes zero requests to nominatim.openstreetmap.org when OPENCAGE_API_KEY is unset and surfaces an actionable error', async () => {
  const originalKey = process.env.OPENCAGE_API_KEY;
  const originalFetch = globalThis.fetch;
  delete process.env.OPENCAGE_API_KEY;
  clearEnrichmentCachesForTesting();

  const calledUrls: string[] = [];
  (globalThis as any).fetch = async (url: string) => {
    calledUrls.push(String(url));
    return new Response(JSON.stringify({ features: [] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };

  try {
    const results = await enrichCsvBatch(
      [
        { street_address: '42 Somerset Road', suburb: 'Green Point' },
        { wkt: 'POINT (18.4241 -33.9249)' },
      ],
      undefined,
      {
        queryParcelsByPoint: async () => [],
        queryZoningByPoint: async () => null,
      },
    );

    assert.equal(results.length, 2);
    assert.equal(results[0].status, 'failed');
    assert.equal(results[0].field, 'streetAddress');
    assert.match(results[0].reason ?? '', /OPENCAGE_API_KEY/i);
    assert.match(results[0].reason ?? '', /Nominatim/i);
    assert.equal(results[1].status, 'matched', 'coordinate/WKT rows must still succeed when OpenCage is unconfigured');

    assert.equal(
      calledUrls.filter((u) => hasHostname(u, 'nominatim.openstreetmap.org')).length,
      0,
      'bulk CSV enrichment must NEVER call nominatim.openstreetmap.org',
    );
    assert.equal(calledUrls.length, 0, 'no outbound geocode fetch should occur when OPENCAGE_API_KEY is unset');
  } finally {
    if (originalKey === undefined) delete process.env.OPENCAGE_API_KEY;
    else process.env.OPENCAGE_API_KEY = originalKey;
    (globalThis as any).fetch = originalFetch;
    clearEnrichmentCachesForTesting();
  }
});

test('enrichCsvBatch makes zero requests to nominatim.openstreetmap.org when OpenCage returns empty or fails', async () => {
  const originalKey = process.env.OPENCAGE_API_KEY;
  const originalFetch = globalThis.fetch;
  process.env.OPENCAGE_API_KEY = 'valid-commercial-opencage-key-12345';
  clearEnrichmentCachesForTesting();

  const calledUrls: string[] = [];
  (globalThis as any).fetch = async (url: string) => {
    const u = String(url);
    calledUrls.push(u);
    if (hasHostname(u, 'api.opencagedata.com')) {
      return new Response(JSON.stringify({ results: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    throw new Error(`Unexpected outbound URL: ${u}`);
  };

  try {
    const results = await enrichCsvBatch(
      [{ street_address: '999 Nonexistent Street', suburb: 'Cape Town' }],
      undefined,
      {
        queryParcelsByPoint: async () => [],
        queryZoningByPoint: async () => null,
      },
    );

    assert.equal(results.length, 1);
    assert.equal(results[0].status, 'failed');
    assert.equal(
      calledUrls.filter((u) => hasHostname(u, 'api.opencagedata.com')).length,
      1,
      'OpenCage should be called once',
    );
    assert.equal(
      calledUrls.filter((u) => hasHostname(u, 'nominatim.openstreetmap.org')).length,
      0,
      'bulk CSV enrichment must NEVER fall back to nominatim.openstreetmap.org',
    );
  } finally {
    if (originalKey === undefined) delete process.env.OPENCAGE_API_KEY;
    else process.env.OPENCAGE_API_KEY = originalKey;
    (globalThis as any).fetch = originalFetch;
    clearEnrichmentCachesForTesting();
  }
});
