/**
 * ============================================================
 * FILE: src/services/infrastructure/__tests__/supplyAuthorityWheeling.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying live ODP_SPLIT_1/FeatureServer/3 supply-authority
 *   registration and resolution (CCT, Eskom, unmapped, failover, timeout),
 *   nearest substation distance calculation from ODP_SPLIT_1/FeatureServer/0,
 *   deterministic CoCT wheeling eligibility screening, suburb supply-authority
 *   aggregation, and GridCapacityCard SSR rendering.
 *
 * RESPONSIBILITIES:
 *   - Verify COCT_ODP_LAYERS.electricitySupplyAuthority endpoint registration.
 *   - Verify queryGridCapacity parallel lookup, citymaps->esapqa failover,
 *     Eskom direct-supply notice, unmapped fallback, and fail-closed timeout.
 *   - Verify evaluateWheelingEligibility across ELIGIBLE, CONDITIONAL, INELIGIBLE.
 *   - Verify querySuburbSupplyAuthority for CCT, ESKOM, MIXED, and fail-closed UNKNOWN.
 *   - Verify GridCapacityCard renders supply-authority badge, wheeling gate,
 *     AMI meter prerequisite note, and nearest substation distance.
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test suite executed via `tsx --test` and `npm run test:discover`.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { COCT_ODP_LAYERS } from '@/registry/gisEndpoints';
import {
  GRID_ESKOM_SUPPLY_NOTE,
  GRID_UNMAPPED_SUPPLY_NOTE,
  clearGridCapacityCache,
  queryGridCapacity,
} from '@/services/infrastructure/gridCapacityService';
import {
  WHEELING_AMI_PREREQUISITE_NOTE,
  evaluateWheelingEligibility,
  findNearestSubstation,
  formatSubstationDistance,
  normalizeSupplyAuthority,
  summarizeSuburbSupplyAuthorities,
} from '@/services/infrastructure/wheelingEligibilityService';
import { querySuburbSupplyAuthority } from '@/services/infrastructure/suburbSupplyAuthorityService';
import { GridCapacityCard } from '@/components/infrastructure/GridCapacityCard';

describe('Supply Authority & Wheeling Eligibility Gate', () => {
  it('registers ODP_SPLIT_1/FeatureServer/3 under COCT_ODP_LAYERS', () => {
    assert.equal(COCT_ODP_LAYERS.electricitySupplyAuthority.layerId, 3);
    assert.match(
      COCT_ODP_LAYERS.electricitySupplyAuthority.url,
      /Theme_Based\/ODP_SPLIT_1\/FeatureServer\/3$/,
    );
  });

  it('resolves CCT supply authority, capacity zones, and serving substation from ODP_SPLIT_12 without querying ODP_SPLIT_1/0', async () => {
    clearGridCapacityCache();
    const queriedUrls: string[] = [];
    const mockFetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      queriedUrls.push(url);
      if (url.includes('ODP_SPLIT_12/FeatureServer/36')) {
        return new Response(
          JSON.stringify({
            features: [
              {
                attributes: {
                  OBJECTID: 1,
                  Substation: 'Maitland',
                  Status: 'CO',
                  Voltage_kV: 132,
                  Instld_MVA: 120,
                  NumSpreBkr: 2,
                  Year: 2024,
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes('ODP_SPLIT_12/FeatureServer/37')) {
        return new Response(
          JSON.stringify({
            features: [
              {
                attributes: {
                  OBJECTID: 14,
                  MAINSUBSTATION: 'Maitland Main',
                  VOLTAGE: '132/11 kV',
                  Instld_MVA: 80,
                  Firm_MVA: 40,
                  Firm: 40,
                  Spare: 1,
                  Trfr: 2,
                  NumSpreBkr: 3,
                  TX_DX: 'DX',
                  Year: 2024,
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes('ODP_SPLIT_1/FeatureServer/3')) {
        assert.ok(url.includes('returnGeometry=false'), 'point-in-polygon must preserve returnGeometry=false');
        return new Response(
          JSON.stringify({
            features: [{ attributes: { OBJECTID: 9, SUPPLY_AUTHORITY: 'CCT' } }],
          }),
          { status: 200 },
        );
      }
      if (url.includes('ODP_SPLIT_1/FeatureServer/0')) {
        throw new Error('ODP_SPLIT_1/FeatureServer/0 must not be queried by queryGridCapacity');
      }
      return new Response(JSON.stringify({ features: [] }), { status: 200 });
    }) as unknown as typeof fetch;

    const result = await queryGridCapacity(
      { coordinates: [18.48, -33.92], parcelSg26: 'C0160007000204880000000000' },
      { fetchImpl: mockFetch },
    );

    assert.equal(queriedUrls.length, 3, 'queryGridCapacity should make exactly 3 upstream calls');
    assert.equal(
      queriedUrls.some((u) => u.includes('ODP_SPLIT_1/FeatureServer/0')),
      false,
      'ODP_SPLIT_1/FeatureServer/0 must not be requested',
    );
    assert.equal(result.evidenceTier, 'TIER_1_OFFICIAL_GRID_CAPACITY');
    assert.equal(result.supplyAuthority, 'CCT');
    assert.equal(result.supplyAuthorityRaw, 'CCT');
    assert.equal(result.nearestSubstation, null);
    assert.ok(result.servingSubstation, 'servingSubstation should be derived from ODP_SPLIT_12 capacity zones');
    assert.equal(result.servingSubstation?.name, 'Maitland Main');
    assert.equal(result.servingSubstation?.voltageLabel, '132/11 kV');
    assert.equal(result.servingSubstation?.zoneType, 'distribution');
    assert.equal(result.servingSubstation?.sourceLayer, 'ODP_SPLIT_12/FeatureServer/37');
    assert.deepEqual(result.provenance.sourcesQueried, [
      'ODP_SPLIT_12/FeatureServer/36',
      'ODP_SPLIT_12/FeatureServer/37',
      'ODP_SPLIT_1/FeatureServer/3',
    ]);
    assert.equal(result.provenance.partialWarning, undefined);
  });

  it('returns authoritative Eskom direct-supply notice when SUPPLY_AUTHORITY is Eskom and supports host failover', async () => {
    clearGridCapacityCache();
    const saHostsSeen: string[] = [];

    const mockFetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('ODP_SPLIT_1/FeatureServer/3')) {
        saHostsSeen.push(new URL(url).hostname);
        if (url.includes('citymaps.capetown.gov.za')) {
          return new Response('Service unavailable', { status: 503 });
        }
        return new Response(
          JSON.stringify({
            features: [{ attributes: { OBJECTID: 22, SUPPLY_AUTHORITY: 'Eskom' } }],
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ features: [] }), { status: 200 });
    }) as unknown as typeof fetch;

    const result = await queryGridCapacity(
      { coordinates: [18.61, -33.83] },
      { fetchImpl: mockFetch },
    );

    assert.equal(result.evidenceTier, 'NO_MAPPED_CAPACITY_ZONE');
    assert.equal(result.supplyAuthority, 'ESKOM');
    assert.equal(result.supplyAreaNote, GRID_ESKOM_SUPPLY_NOTE);
    assert.deepEqual(saHostsSeen, ['citymaps.capetown.gov.za', 'esapqa.capetown.gov.za']);
  });

  it('keeps unmapped caveat when no supply-authority polygon intersects', async () => {
    clearGridCapacityCache();
    const mockFetch = (async () =>
      new Response(JSON.stringify({ features: [] }), { status: 200 })) as unknown as typeof fetch;

    const result = await queryGridCapacity(
      { coordinates: [18.41, -33.91] },
      { fetchImpl: mockFetch },
    );

    assert.equal(result.evidenceTier, 'NO_MAPPED_CAPACITY_ZONE');
    assert.equal(result.supplyAuthority, 'UNKNOWN');
    assert.equal(result.supplyAreaNote, GRID_UNMAPPED_SUPPLY_NOTE);
  });

  it('fails closed to supplyAuthority UNKNOWN with partialWarning when ODP_SPLIT_1/FeatureServer/3 times out, still returning ODP_SPLIT_12 zones', async () => {
    clearGridCapacityCache();
    const mockFetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('ODP_SPLIT_1/FeatureServer/3')) {
        const abortErr = new Error('The operation was aborted.');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      if (url.includes('ODP_SPLIT_12/FeatureServer/37')) {
        return new Response(
          JSON.stringify({
            features: [
              {
                attributes: {
                  OBJECTID: 55,
                  MAINSUBSTATION: 'Claremont Main',
                  VOLTAGE: '66/11 kV',
                  Instld_MVA: 60,
                  Firm_MVA: 30,
                  Year: 2024,
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ features: [] }), { status: 200 });
    }) as unknown as typeof fetch;

    const result = await queryGridCapacity(
      { coordinates: [18.47, -33.98] },
      { fetchImpl: mockFetch },
    );

    assert.equal(result.evidenceTier, 'TIER_1_OFFICIAL_GRID_CAPACITY');
    assert.equal(result.distributionZones.length, 1);
    assert.equal(result.distributionZones[0].mainSubstation, 'Claremont Main');
    assert.equal(result.supplyAuthority, 'UNKNOWN');
    assert.ok(result.provenance.partialWarning, 'partialWarning must explain supply authority outage');
    assert.match(result.provenance.partialWarning ?? '', /supply authority/i);
  });

  it('evaluates deterministic wheeling eligibility across ELIGIBLE, CONDITIONAL, and INELIGIBLE states', () => {
    assert.equal(normalizeSupplyAuthority('CCT'), 'CCT');
    assert.equal(normalizeSupplyAuthority('City of Cape Town'), 'CCT');
    assert.equal(normalizeSupplyAuthority('Eskom'), 'ESKOM');
    assert.equal(normalizeSupplyAuthority(''), 'UNKNOWN');

    const eligible = evaluateWheelingEligibility({
      supplyAuthority: 'CCT',
      zoning: 'GI1',
      customerClass: 'MV_TOU',
      hasAmiMeter: true,
    });
    assert.equal(eligible.status, 'ELIGIBLE');
    assert.ok(eligible.criteria.every((c) => c.status === 'met'));

    const conditional = evaluateWheelingEligibility({
      supplyAuthority: 'CCT',
      zoning: 'GB5',
    });
    assert.equal(conditional.status, 'CONDITIONAL');
    assert.equal(conditional.amiMeterNote, WHEELING_AMI_PREREQUISITE_NOTE);

    const ineligibleEskom = evaluateWheelingEligibility({
      supplyAuthority: 'ESKOM',
      zoning: 'GI1',
      customerClass: 'HV_TOU',
      hasAmiMeter: true,
    });
    assert.equal(ineligibleEskom.status, 'INELIGIBLE');

    const ineligibleRes = evaluateWheelingEligibility({
      supplyAuthority: 'CCT',
      zoning: 'SR1',
    });
    assert.equal(ineligibleRes.status, 'INELIGIBLE');
  });

  it('computes nearest substation distance and rejects invalid coordinates', () => {
    assert.equal(findNearestSubstation([0, 0], []), null);
    assert.equal(formatSubstationDistance(450), '450 m');
    assert.equal(formatSubstationDistance(1460), '1.5 km');

    const nearest = findNearestSubstation([18.48, -33.92], [
      { attributes: { OBJECTID: 1, SUBSTATION_NAME: 'Far', VOLTAGE: 66 }, geometry: { x: 18.55, y: -33.95 } },
      { attributes: { OBJECTID: 2, SUBSTATION_NAME: 'Near', VOLTAGE: '132/11 kV' }, geometry: { x: 18.482, y: -33.921 } },
    ]);
    assert.ok(nearest);
    assert.equal(nearest?.name, 'Near');
    assert.equal(nearest?.voltageKv, 132);
    assert.ok((nearest?.distanceMeters ?? 0) < 400);
  });

  it('aggregates suburb supply authority as CCT, ESKOM, MIXED, or fail-closed UNKNOWN', async () => {
    assert.equal(summarizeSuburbSupplyAuthorities(['CCT', 'CCT']), 'CCT');
    assert.equal(summarizeSuburbSupplyAuthorities(['Eskom']), 'ESKOM');
    assert.equal(summarizeSuburbSupplyAuthorities(['CCT', 'Eskom']), 'MIXED');
    assert.equal(summarizeSuburbSupplyAuthorities([]), 'UNKNOWN');

    const mixedFetch = (async (input: RequestInfo | URL) => {
      const url = decodeURIComponent(String(input));
      if (url.includes('Valuations_Suburbs')) {
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                geometry: {
                  type: 'Polygon',
                  coordinates: [[[18.5, -33.85], [18.52, -33.85], [18.52, -33.83], [18.5, -33.83], [18.5, -33.85]]],
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes('ODP_SPLIT_1/FeatureServer/3')) {
        return new Response(
          JSON.stringify({
            features: [
              { attributes: { OBJECTID: 1, SUPPLY_AUTHORITY: 'CCT' } },
              { attributes: { OBJECTID: 2, SUPPLY_AUTHORITY: 'Eskom' } },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes('ODP_SPLIT_12/FeatureServer/37')) {
        return new Response(
          JSON.stringify({
            features: [{ attributes: { OBJECTID: 10, MAINSUBSTATION: 'Montague Gardens', VOLTAGE: '132/11 kV' } }],
          }),
          { status: 200 },
        );
      }
      if (url.includes('ODP_SPLIT_12/FeatureServer/36')) {
        return new Response(
          JSON.stringify({
            features: [{ attributes: { OBJECTID: 11, Substation: 'Koeberg Road', Voltage_kV: 132 } }],
          }),
          { status: 200 },
        );
      }
      if (url.includes('ODP_SPLIT_1/FeatureServer/0')) {
        throw new Error('ODP_SPLIT_1/FeatureServer/0 must not be queried by querySuburbSupplyAuthority');
      }
      return new Response(JSON.stringify({ features: [] }), { status: 200 });
    }) as unknown as typeof fetch;

    const mixed = await querySuburbSupplyAuthority('Milnerton', { fetchImpl: mixedFetch });
    assert.equal(mixed.authority, 'MIXED');
    assert.equal(mixed.verified, true);
    assert.equal(mixed.substations[0]?.name, 'Montague Gardens');
    assert.equal(mixed.substations[0]?.voltageLabel, '132/11 kV');
    assert.equal(mixed.substations[1]?.name, 'Koeberg Road');
    assert.equal(mixed.substations[1]?.voltageLabel, '132 kV');

    const failingFetch = (async () => new Response('down', { status: 503 })) as unknown as typeof fetch;
    const failed = await querySuburbSupplyAuthority('Milnerton', { fetchImpl: failingFetch });
    assert.equal(failed.authority, 'UNKNOWN');
    assert.equal(failed.verified, false);
  });

  it('renders supply-authority badge, wheeling gate, AMI prerequisite note, and serving capacity zone in GridCapacityCard without claiming point distance', () => {
    const html = renderToStaticMarkup(
      React.createElement(GridCapacityCard, {
        zoning: 'GB5',
        result: {
          evidenceTier: 'TIER_1_OFFICIAL_GRID_CAPACITY',
          coordinates: [18.48, -33.92],
          parcelSg26: 'C0160007000204880000000000',
          supplyAuthority: 'CCT',
          supplyAuthorityRaw: 'CCT',
          servingSubstation: {
            objectId: 14,
            name: 'Maitland Main',
            voltageKv: 132,
            voltageLabel: '132/11 kV',
            sourceLayer: 'ODP_SPLIT_12/FeatureServer/37',
            zoneType: 'distribution',
          },
          nearestSubstation: null,
          transmissionZones: [],
          distributionZones: [
            {
              objectId: 14,
              mainSubstation: 'Maitland Main',
              voltageKv: 132,
              voltageLabel: '132/11 kV',
              installedMva: 80,
              firmMva: 40,
              firmNumeric: 40,
              spareCapacityFlag: 1,
              transformerCount: 2,
              spareBreakers: 3,
              txDxClass: 'DX',
              existingFault3phKa: 18.5,
              futureFault3phKa: 21.2,
              assessmentYear: 2024,
            },
          ],
          supplyAreaNote: 'Published polygons cover City of Cape Town switching stations.',
          statutoryNotice: 'Indicative planning snapshot only.',
          provenance: {
            dataset: 'Electricity Transmission & Distribution Capacity',
            datasetId: 'DATA-032',
            attribution: 'City of Cape Town Open Data Portal',
            licence: 'City of Cape Town Open Data Terms of Use',
            retrievedAt: '2026-12-31T06:00:00.000Z',
            sourcesQueried: [
              'ODP_SPLIT_12/FeatureServer/36',
              'ODP_SPLIT_12/FeatureServer/37',
              'ODP_SPLIT_1/FeatureServer/3',
            ],
          },
        },
      }),
    );

    assert.ok(html.includes('CoCT Supply (CCT)'), 'must render CCT supply authority badge');
    assert.ok(html.includes('Municipal Wheeling Eligibility Gate'), 'must render wheeling gate heading');
    assert.ok(html.includes('Wheeling Conditional'), 'commercial CCT parcel without AMI confirmation is conditional');
    assert.ok(html.includes('AMI interval meter'), 'must render AMI meter prerequisite');
    assert.ok(html.includes('Serving substation capacity zone:'), 'must label as serving substation capacity zone');
    assert.ok(html.includes('Maitland Main'), 'must render serving substation name');
    assert.ok(html.includes('132/11 kV'), 'must render serving substation voltage');
    assert.ok(html.includes('Distribution zone'), 'must render capacity zone type');
    assert.equal(html.includes('Nearest mapped substation:'), false, 'must not claim point-to-point nearest substation distance');
  });
});
