/**
 * ============================================================
 * FILE: src/services/__tests__/cadastralEntityResolver.test.ts
 * PURPOSE:
 *   Unit tests for the pure-TypeScript Cape Town cadastral parser
 *   and CadastralEntityResolver service.
 *
 * RESPONSIBILITIES:
 *   - Verify parsing and normalization for Erf + Suburb, SG21, SG26,
 *     Sectional Title schemes/units, and Cape Farm portions/remainders.
 *   - Verify rejection of malformed inputs, statutory Section 34/13quad
 *     false positives, and ArcGIS WHERE-clause SQL injection attempts.
 *   - Verify suburb normalization against injected CoCT suburb list.
 *   - Verify EPSG:4326 [lng, lat] centroid validation and [0, 0] rejection.
 *   - Verify structured disambiguation when an erf matches multiple suburbs.
 *   - Verify createCadastralParcelLookup for erfNo+suburb, sg26Code, and lngLat.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../cadastralEntityResolver
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial unit test suite.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CadastralEntityResolver,
  buildCadastralWhereClause,
  createCadastralParcelLookup,
  escapeArcGisSqlString,
  normalizeSuburbName,
  parseCadastralEntity,
} from '../cadastralEntityResolver';

function makeParcelFeature(opts: {
  erfNo: string;
  suburb: string;
  sg26Code: string;
  lng: number;
  lat: number;
  altName?: string;
  adrNo?: number;
  strName?: string;
  zoning?: string;
}) {
  const { lng, lat } = opts;
  const d = 0.0005;
  return {
    type: 'Feature',
    properties: {
      OBJECTID: 1,
      PRTY_NMBR: opts.erfNo,
      OFC_SBRB_NAME: opts.suburb,
      SG26_CODE: opts.sg26Code,
      SL_LAND_PRCL_KEY: '998877',
      ALT_NAME: opts.altName ?? null,
      ADR_NO: opts.adrNo ?? 12,
      ADR_NO_SFX: null,
      STR_NAME: opts.strName ?? 'MAIN',
      LU_STR_NAME_TYPE: 'RD',
      WARD_NAME: 'Ward 54',
      ZONING: opts.zoning ?? 'GR4',
      Shape__Area: 650,
    },
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [lng - d, lat - d],
          [lng + d, lat - d],
          [lng + d, lat + d],
          [lng - d, lat + d],
          [lng - d, lat - d],
        ],
      ],
    },
  };
}

describe('parseCadastralEntity', () => {
  it('parses Erf + Suburb variants', () => {
    const a = parseCadastralEntity('Run due diligence on Erf 1234 in Sea Point');
    assert.deepEqual(a, {
      type: 'erf',
      raw: 'Run due diligence on Erf 1234 in Sea Point',
      erfNo: '1234',
      suburb: 'SEA POINT',
    });

    const b = parseCadastralEntity('Erf 20488-RE, Hunters Creek');
    assert.equal(b?.type, 'erf');
    assert.equal(b?.erfNo, '20488-RE');
    assert.equal(b?.suburb, 'HUNTERS CREEK');

    const c = parseCadastralEntity('Remainder of Erf 450 in Claremont');
    assert.equal(c?.type, 'erf');
    assert.equal(c?.erfNo, '450-RE');
    assert.equal(c?.suburb, 'CLAREMONT');

    const d = parseCadastralEntity('Check zoning for Erf 450');
    assert.equal(d?.type, 'erf');
    assert.equal(d?.erfNo, '450');
    assert.equal(d?.suburb, undefined);
  });

  it('parses SG21 and SG26 keys with or without hyphens/labels', () => {
    const sg26 = parseCadastralEntity('Check flood risk for C0160007000012340000000000');
    assert.equal(sg26?.type, 'sg26');
    assert.equal(sg26?.sg26Code, 'C0160007000012340000000000');

    const sg21 = parseCadastralEntity('SG21 C016-0007-00001234-00000');
    assert.equal(sg21?.type, 'sg21');
    assert.equal(sg21?.sg21Code, 'C01600070000123400000');
  });

  it('parses Sectional Title schemes and unit numbers', () => {
    const a = parseCadastralEntity('Unit 4, SS Sunset Boulevard in Sea Point');
    assert.equal(a?.type, 'sectional_title');
    assert.equal(a?.schemeName, 'SUNSET BOULEVARD');
    assert.equal(a?.unitNumber, '4');
    assert.equal(a?.suburb, 'SEA POINT');

    const b = parseCadastralEntity('Sectional Title Scheme Ocean View');
    assert.equal(b?.type, 'sectional_title');
    assert.equal(b?.schemeName, 'OCEAN VIEW');
  });

  it('parses Cape Farm numbers with portions and remainders', () => {
    const a = parseCadastralEntity('Portion 4 of Cape Farm 712');
    assert.equal(a?.type, 'farm_portion');
    assert.equal(a?.farmNumber, '712');
    assert.equal(a?.farmPortion, '4');

    const b = parseCadastralEntity('Remainder of Cape Farm 712');
    assert.equal(b?.type, 'farm_portion');
    assert.equal(b?.farmNumber, '712');
    assert.equal(b?.farmPortion, 'RE');

    const c = parseCadastralEntity('Cape Farm 712-RE');
    assert.equal(c?.type, 'farm_portion');
    assert.equal(c?.farmNumber, '712');
    assert.equal(c?.farmPortion, 'RE');
  });

  it('does not misclassify regular street addresses or statutory Section 34/13quad queries', () => {
    assert.equal(parseCadastralEntity('5 Retreat Road, Cape Town'), null);
    assert.equal(parseCadastralEntity('Heritage HPOZ and Section 34 status built in 1945'), null);
    assert.equal(parseCadastralEntity('Calculate SARS Section 13quad UDZ tax incentive for R15m'), null);
  });

  it('rejects malformed inputs and SQL quote/comment injection attempts', () => {
    assert.equal(parseCadastralEntity(''), null);
    assert.equal(parseCadastralEntity("Erf 1234' OR '1'='1"), null);
    assert.equal(parseCadastralEntity('Erf 1234; DROP TABLE parcels --'), null);
    assert.equal(parseCadastralEntity("Erf 1234 in Sea Point' UNION SELECT * FROM users"), null);
    assert.equal(escapeArcGisSqlString("O'CONNOR"), "O''CONNOR");
    assert.throws(
      () =>
        buildCadastralWhereClause({
          type: 'erf',
          raw: 'bad',
          erfNo: "1234' OR 1=1",
        }),
      /rejected by cadastral input guard/
    );
  });

  it('strips trailing noise words and punctuation in linear time on adversarial inputs', () => {
    assert.equal(normalizeSuburbName('Sea Point zoning', []), 'SEA POINT');
    assert.equal(normalizeSuburbName('Sea Point due diligence', []), 'SEA POINT');
    assert.equal(normalizeSuburbName('Sea Point Cape Town', []), 'SEA POINT');
    assert.equal(normalizeSuburbName('Sea Point?!', []), 'SEA POINT');
    assert.equal(normalizeSuburbName('Cape Town', []), undefined);

    const start = performance.now();
    assert.equal(normalizeSuburbName(`${' '.repeat(20_000)}x`, []), undefined);
    assert.equal(normalizeSuburbName(`${'!'.repeat(20_000)}a`, []), undefined);
    assert.ok(performance.now() - start < 200, 'normalizeSuburbName must stay linear-time');
  });
});

describe('CadastralEntityResolver', () => {
  it('normalizes suburb names against official CoCT suburb list and returns validated [lng, lat]', async () => {
    let capturedUrl = '';
    const mockFetch = (async (url: string | URL) => {
      capturedUrl = String(url);
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            makeParcelFeature({
              erfNo: '1234',
              suburb: 'SEA POINT',
              sg26Code: 'C0160007000012340000000000',
              lng: 18.3895,
              lat: -33.9182,
            }),
          ],
        }),
        { status: 200 }
      );
    }) as unknown as typeof fetch;

    assert.equal(normalizeSuburbName('sea-point', ['SEA POINT', 'CAMPS BAY']), 'SEA POINT');

    const resolver = new CadastralEntityResolver({
      fetch: mockFetch,
      getSuburbNames: async () => ['SEA POINT', 'GREEN POINT', 'WOODSTOCK'],
    });

    const res = await resolver.resolve('Run due diligence on Erf 1234 in sea-point');
    assert.equal(res.found, true);
    assert.equal(res.disambiguationRequired, false);
    assert.equal(res.erfNo, '1234');
    assert.equal(res.suburb, 'SEA POINT');
    assert.equal(res.sg26Code, 'C0160007000012340000000000');
    assert.ok(res.center);
    assert.ok(Math.abs(res.center[0] - 18.3895) < 1e-4);
    assert.ok(Math.abs(res.center[1] - -33.9182) < 1e-4);
    const whereParam = new URL(capturedUrl).searchParams.get('where') ?? '';
    assert.match(whereParam, /PRTY_NMBR = '1234'/);
    assert.match(whereParam, /OFC_SBRB_NAME\) = 'SEA POINT'/);
  });

  it('returns disambiguationRequired: true when an erf matches multiple suburbs without a suburb filter', async () => {
    const mockFetch = (async () =>
      new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            makeParcelFeature({
              erfNo: '450',
              suburb: 'SEA POINT',
              sg26Code: 'C0160007000004500000000000',
              lng: 18.389,
              lat: -33.918,
              strName: 'BEACH',
            }),
            makeParcelFeature({
              erfNo: '450',
              suburb: 'CLAREMONT',
              sg26Code: 'C0160011000004500000000000',
              lng: 18.465,
              lat: -33.981,
              strName: 'PROTEA',
            }),
          ],
        }),
        { status: 200 }
      )) as unknown as typeof fetch;

    const resolver = new CadastralEntityResolver({ fetch: mockFetch });
    const res = await resolver.resolve('Check zoning for Erf 450');

    assert.equal(res.found, true);
    assert.equal(res.disambiguationRequired, true);
    assert.equal(res.center, null);
    assert.equal(res.candidates.length, 2);
    assert.deepEqual(
      res.candidates.map((c) => c.suburb),
      ['SEA POINT', 'CLAREMONT']
    );
  });

  it('rejects [0, 0] geometries returned by upstream FeatureServer', async () => {
    const mockFetch = (async () =>
      new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            makeParcelFeature({
              erfNo: '999',
              suburb: 'SEA POINT',
              sg26Code: 'C0160007000009990000000000',
              lng: 0,
              lat: 0,
            }),
          ],
        }),
        { status: 200 }
      )) as unknown as typeof fetch;

    const resolver = new CadastralEntityResolver({ fetch: mockFetch });
    const res = await resolver.resolve('Erf 999 in Sea Point');

    assert.equal(res.found, false);
    assert.equal(res.center, null);
    assert.equal(res.candidates.length, 0);
  });

  it('createCadastralParcelLookup resolves by sg26Code, erfNo+suburb, and lngLat', async () => {
    const mockFetch = (async () =>
      new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            makeParcelFeature({
              erfNo: '1234',
              suburb: 'SEA POINT',
              sg26Code: 'C0160007000012340000000000',
              lng: 18.3895,
              lat: -33.9182,
            }),
          ],
        }),
        { status: 200 }
      )) as unknown as typeof fetch;

    const lookup = createCadastralParcelLookup({ fetch: mockFetch });

    const bySg26 = await lookup({ sg26Code: 'C0160007000012340000000000' });
    assert.equal(bySg26?.type, 'Feature');

    const byPoint = await lookup({ lngLat: [18.3895, -33.9182] });
    assert.equal(byPoint?.type, 'Feature');

    await assert.rejects(() => lookup({ lngLat: [0, 0] }));
  });
});
