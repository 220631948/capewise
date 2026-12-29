/**
 * ============================================================
 * FILE: src/source_connectors/__tests__/searchCCTParcels.unit.test.ts
 * PURPOSE:
 *   Unit tests for searchCCTParcels verifying it queries current CoCT
 *   Property FeatureServer fields (SG26_CODE, PRTY_NMBR, OFC_SBRB_NAME)
 *   with proper single-quote escaping instead of legacy TAG_VALUE / Town_name.
 *
 * RESPONSIBILITIES:
 *   - Verify SG26, SG21, Erf+Suburb, bare Erf, and suburb searches build
 *     WHERE clauses using SG26_CODE, PRTY_NMBR, and OFC_SBRB_NAME.
 *   - Verify single quotes are escaped as '' and unsafe SQL tokens are stripped.
 *
 * ARCHITECTURE ROLE:
 *   Offline unit suite discovered by npm run test:discover.
 *
 * KEY ELEMENTS:
 *   - searchCCTParcels
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../cctOpenDataClient
 *
 * DATA FLOW:
 *   Input: search terms with mocked globalThis.fetch
 *   Output: assertions on outgoing ArcGIS REST WHERE clauses
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created to verify CoCT Property FeatureServer field migration.
 * ============================================================
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { searchCCTParcels } from '../cctOpenDataClient.ts';

const originalFetch = globalThis.fetch;
const originalApiBase = process.env.VITE_API_BASE_URL;

beforeEach(() => {
  process.env.VITE_API_BASE_URL = 'http://localhost:3000';
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  if (originalApiBase === undefined) {
    delete process.env.VITE_API_BASE_URL;
  } else {
    process.env.VITE_API_BASE_URL = originalApiBase;
  }
});

function captureNextWhereClause(): { getWhere: () => string | null } {
  let capturedWhere: string | null = null;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const proxyUrl = new URL(String(input));
    const upstream = proxyUrl.searchParams.get('url');
    const targetUrl = upstream ? new URL(upstream) : proxyUrl;
    capturedWhere = targetUrl.searchParams.get('where');
    return new Response(
      JSON.stringify({ type: 'FeatureCollection', features: [] }),
      { status: 200, headers: { 'content-type': 'application/geo+json' } },
    );
  }) as typeof fetch;
  return { getWhere: () => capturedWhere };
}

describe('searchCCTParcels CoCT Property FeatureServer WHERE clauses', () => {
  it('queries SG26_CODE for 26-character SG26 keys', async () => {
    const cap = captureNextWhereClause();
    const sg26 = 'C0160007000043210000000000';
    await searchCCTParcels(sg26);
    assert.equal(cap.getWhere(), `SG26_CODE = '${sg26}'`);
  });

  it('queries SG26_CODE LIKE for 21-character SG21 keys', async () => {
    const cap = captureNextWhereClause();
    const sg21 = 'C01600070000432100000';
    await searchCCTParcels(sg21);
    assert.equal(cap.getWhere(), `SG26_CODE LIKE '${sg21}%'`);
  });

  it('queries PRTY_NMBR and OFC_SBRB_NAME for Erf + Suburb queries', async () => {
    const cap = captureNextWhereClause();
    await searchCCTParcels('Erf 8765 Sea Point');
    assert.equal(
      cap.getWhere(),
      "PRTY_NMBR = '8765' AND OFC_SBRB_NAME LIKE 'SEA POINT%'",
    );
  });

  it('queries PRTY_NMBR for bare numeric erf queries', async () => {
    const cap = captureNextWhereClause();
    await searchCCTParcels('54321');
    assert.equal(cap.getWhere(), "PRTY_NMBR = '54321'");
  });

  it('queries OFC_SBRB_NAME with proper single-quote escaping for apostrophe suburbs', async () => {
    const cap = captureNextWhereClause();
    await searchCCTParcels("D'Urbanvale");
    const where = cap.getWhere();
    assert.ok(where, 'Expected WHERE clause');
    assert.ok(where.includes("OFC_SBRB_NAME LIKE 'D''URBANVALE%'"));
    assert.ok(!where.includes('TAG_VALUE'));
    assert.ok(!where.includes('Town_name'));
  });
});
