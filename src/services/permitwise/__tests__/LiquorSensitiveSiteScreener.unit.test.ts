/**
 * ============================================================
 * FILE: src/services/permitwise/__tests__/LiquorSensitiveSiteScreener.unit.test.ts
 * PURPOSE:
 *   Unit tests for 500m WCLA Section 34(1)(e) sensitive-site spatial buffer
 *   screening, ward-boundary resolution, OsmSensitiveSiteProvider multi-mirror
 *   failover + DataGovernor caching, Null Island rejection, and fail-closed
 *   UNVERIFIED / TIMED_OUT layer attestations in PermitWiseScreeningOrchestrator.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  classifySensitiveSiteOsmTags,
  OsmSensitiveSiteProvider,
} from '../../geospatialProviders/OsmSensitiveSiteProvider';
import {
  screenLiquorSensitiveSites,
  WCLA_SECTION_34_1_E_I_RESIDENTS_CLAUSE,
} from '../LiquorSensitiveSiteScreener';
import {
  PermitWiseScreeningOrchestrator,
  type ParcelEvidenceAdapter,
} from '../PermitWiseScreeningOrchestrator';

// Cape Town CBD test parcel [lng, lat]
const CBD_COORDS: [number, number] = [18.4241, -33.9249];

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('OsmSensitiveSiteProvider — classification, failover, and Null Island guard', () => {
  it('classifies religious, aged-care, and rehabilitation OSM tags strictly', () => {
    assert.equal(classifySensitiveSiteOsmTags({ amenity: 'place_of_worship' }), 'place_of_worship');
    assert.equal(classifySensitiveSiteOsmTags({ social_facility: 'nursing_home' }), 'aged_care');
    assert.equal(classifySensitiveSiteOsmTags({ healthcare: 'rehabilitation' }), 'rehabilitation_centre');
    assert.equal(classifySensitiveSiteOsmTags({ highway: 'bus_stop' }), null);
  });

  it('rejects Null Island [0, 0] coordinates', async () => {
    const provider = new OsmSensitiveSiteProvider();
    await assert.rejects(
      () => provider.getSensitiveSitesNearParcel([0, 0], 500, { bypassCache: true }),
      /Null Island/i,
    );
  });

  it('fails over across Overpass mirrors when the first mirror returns HTTP 503', async () => {
    let calls = 0;
    const mockFetch: typeof fetch = async (input) => {
      calls += 1;
      const url = String(input);
      if (url.includes('mirror-1')) {
        return new Response('Service Unavailable', { status: 503 });
      }
      return makeJsonResponse({
        elements: [
          {
            type: 'node',
            id: 101,
            lon: 18.4250,
            lat: -33.9255,
            tags: { amenity: 'place_of_worship', name: 'St George Cathedral' },
          },
          {
            type: 'way',
            id: 202,
            center: { lon: 18.4235, lat: -33.9260 },
            tags: { social_facility: 'nursing_home', name: 'Gardens Frail Care' },
          },
        ],
      });
    };

    const provider = new OsmSensitiveSiteProvider({
      mirrors: ['https://mirror-1.example/api', 'https://mirror-2.example/api'],
      fetchFn: mockFetch,
    });

    const governed = await provider.getSensitiveSitesNearParcel(CBD_COORDS, 500, { bypassCache: true });
    assert.equal(calls, 2);
    assert.equal(governed.data.mirrorUsed, 'https://mirror-2.example/api');
    assert.equal(governed.data.sites.length, 2);
    assert.equal(governed.data.counts.placeOfWorship, 1);
    assert.equal(governed.data.counts.agedCare, 1);
    assert.ok(governed.data.sites[0].distanceMeters <= governed.data.sites[1].distanceMeters);
  });

  it('enforces timeoutMs as a total budget across multiple hanging mirrors without DataGovernor retry multiplication', async () => {
    const abortableHangFetch: typeof fetch = (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal;
        // Keep the Node event loop ref'd while waiting for AbortSignal.timeout (which is unref'd in Node).
        const keepAlive = setTimeout(() => {
          reject(new Error('Safety timeout reached before AbortSignal fired'));
        }, 2_000);
        const onAbort = () => {
          clearTimeout(keepAlive);
          const err = new Error('The operation was aborted due to timeout');
          err.name = 'TimeoutError';
          reject(err);
        };
        if (signal?.aborted) {
          onAbort();
          return;
        }
        signal?.addEventListener('abort', onAbort, { once: true });
      });

    const provider = new OsmSensitiveSiteProvider({
      mirrors: [
        'https://mirror-1.example/api',
        'https://mirror-2.example/api',
        'https://mirror-3.example/api',
      ],
      timeoutMs: 180,
      fetchFn: abortableHangFetch,
    });

    // Test through DataGovernor (bypassCache: false) with a unique coordinate to verify maxRetries: 0
    const started = Date.now();
    const governed = await provider.getSensitiveSitesNearParcel([18.4912, -33.9812], 500);
    const elapsedMs = Date.now() - started;
    assert.equal(governed.data, null);
    assert.equal(governed.state, 'UNAVAILABLE');
    assert.match(governed.error || '', /Overpass sensitive-site query failed across all mirrors/i);
    assert.ok(
      elapsedMs < 400,
      `Expected total multi-mirror governed timeout to stay within budget (~180ms), took ${elapsedMs}ms`,
    );
  });
});

describe('LiquorSensitiveSiteScreener — 500m spatial buffer, ward resolution & fail-closed attestations', () => {
  it('rejects Null Island coordinates and marks all 4 layers UNVERIFIED (blocking clear approval)', async () => {
    const res = await screenLiquorSensitiveSites([0, 0]);
    assert.equal(res.completenessStatus, 'UNVERIFIED');
    assert.equal(res.clearApprovalBlocked, true);
    assert.equal(res.layers.schools.status, 'UNVERIFIED');
    assert.equal(res.layers.health.status, 'UNVERIFIED');
    assert.equal(res.layers.suburbWards.status, 'UNVERIFIED');
    assert.equal(res.layers.overpassSensitiveSites.status, 'UNVERIFIED');
  });

  it('computes 500m distances, resolves ward boundary, and attests all 4 layers when upstream succeeds', async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('Community_Services/MapServer/6')) {
        return makeJsonResponse({
          features: [
            {
              attributes: { OBJECTID: 1, SCHOOL_NAME: 'Cape Town Primary School' },
              geometry: { x: 18.4252, y: -33.9245 }, // ~110m east
            },
          ],
        });
      }
      if (url.includes('ODP_SPLIT_2/FeatureServer/13')) {
        return makeJsonResponse({
          features: [
            {
              attributes: { OBJECTID: 2, FACILITY_NAME: 'City Centre Clinic' },
              geometry: { x: 18.4220, y: -33.9250 }, // ~195m west
            },
          ],
        });
      }
      if (url.includes('ODP_SPLIT_5/FeatureServer/6')) {
        return makeJsonResponse({
          features: [
            {
              attributes: {
                WARD_NAME: '115',
                SUB_CNCL_N: 'Subcouncil 16',
                OFC_SBRB_N: 'CAPE TOWN CITY CENTRE',
              },
            },
          ],
        });
      }
      // Overpass mock
      return makeJsonResponse({
        elements: [
          {
            type: 'node',
            id: 505,
            lon: 18.4245,
            lat: -33.9270, // ~236m south
            tags: { healthcare: 'rehabilitation', name: 'Cape Recovery Centre' },
          },
          {
            type: 'node',
            id: 506,
            lon: 18.4260,
            lat: -33.9275,
            tags: { amenity: 'place_of_worship', name: 'St George Cathedral' },
          },
          {
            type: 'node',
            id: 507,
            lon: 18.4270,
            lat: -33.9278,
            tags: { social_facility: 'nursing_home', name: 'Gardens Aged Care' },
          },
        ],
      });
    };

    const result = await screenLiquorSensitiveSites(CBD_COORDS, {
      radiusMeters: 500,
      fetchFn: mockFetch,
      bypassCache: true,
    });

    assert.equal(result.completenessStatus, 'COMPLETE');
    assert.equal(result.clearApprovalBlocked, false);
    assert.equal(result.layers.schools.status, 'ATTESTED');
    assert.equal(result.layers.health.status, 'ATTESTED');
    assert.equal(result.layers.suburbWards.status, 'ATTESTED');
    assert.equal(result.layers.overpassSensitiveSites.status, 'ATTESTED');

    assert.equal(result.wardBoundary?.wardNumber, '115');
    assert.equal(result.wardBoundary?.subcouncil, 'Subcouncil 16');
    assert.equal(result.summaryCounts.total, 5);
    assert.equal(result.summaryCounts.schools, 1);
    assert.equal(result.summaryCounts.healthFacilities, 1);
    assert.equal(result.summaryCounts.rehabilitationCentres, 1);
    assert.equal(result.summaryCounts.placesOfWorship, 1);
    assert.equal(result.summaryCounts.agedCare, 1);
    assert.ok(result.sites[0].distanceMeters <= result.sites[1].distanceMeters);
    assert.ok(result.sites[1].distanceMeters <= result.sites[2].distanceMeters);

    // Verify exact post-2010 WCLA Section 34(1)(e)(i)-(v) and Section 34(1)(a) clauses
    const byCategory = new Map(result.sites.map((s) => [s.category, s.wclaClause]));
    assert.match(byCategory.get('aged_care') || '', /Section 34\(1\)\(e\)\(ii\)/);
    assert.match(byCategory.get('school') || '', /Section 34\(1\)\(e\)\(iii\)/);
    assert.match(byCategory.get('rehabilitation_centre') || '', /Section 34\(1\)\(e\)\(iv\)/);
    assert.match(byCategory.get('place_of_worship') || '', /Section 34\(1\)\(e\)\(v\)/);
    assert.match(byCategory.get('health_facility') || '', /Section 34\(1\)\(a\)/);
    assert.match(WCLA_SECTION_34_1_E_I_RESIDENTS_CLAUSE, /Section 34\(1\)\(e\)\(i\)/);
  });

  it('degrades to PARTIAL_UNVERIFIED and blocks clear approval when Overpass times out or ODP fails', async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('Community_Services/MapServer/6')) {
        const err = new Error('The operation timed out');
        err.name = 'TimeoutError';
        throw err;
      }
      if (url.includes('ODP_SPLIT_2/FeatureServer/13')) {
        return makeJsonResponse({ features: [] });
      }
      if (url.includes('ODP_SPLIT_5/FeatureServer/6')) {
        return makeJsonResponse({
          features: [{ attributes: { WARD_NAME: '77', SUB_CNCL_N: 'Subcouncil 16', OFC_SBRB_N: 'GARDENS' } }],
        });
      }
      // Overpass returns 503 on all mirrors
      return new Response('Overloaded', { status: 503 });
    };

    const result = await screenLiquorSensitiveSites(CBD_COORDS, {
      radiusMeters: 500,
      fetchFn: mockFetch,
      bypassCache: true,
    });

    assert.equal(result.completenessStatus, 'PARTIAL_UNVERIFIED');
    assert.equal(result.clearApprovalBlocked, true);
    assert.equal(result.layers.schools.status, 'TIMED_OUT');
    assert.equal(result.layers.schools.attested, false);
    assert.equal(result.layers.health.status, 'ATTESTED');
    assert.equal(result.layers.suburbWards.status, 'ATTESTED');
    assert.equal(result.layers.overpassSensitiveSites.status, 'ERROR');
    assert.equal(result.layers.overpassSensitiveSites.attested, false);
    assert.match(result.blockedReason || '', /schools \(TIMED_OUT\)/);
  });

  it('PermitWiseScreeningOrchestrator propagates schools, health, suburbWards, and overpassSensitiveSites attestations', async () => {
    const adapter: ParcelEvidenceAdapter = {
      resolveParcel: () => ({
        sg26: 'C0160007000010420000000000',
        zoningCode: 'GB1',
        areaSqm: 850,
        coordinates: CBD_COORDS,
        provenance: 'SERVER_VERIFIED_SPATIAL',
        spatialFlags: {},
      }),
    };

    const orchestrator = new PermitWiseScreeningOrchestrator({
      adapter,
      screenHeritage: async () =>
        ({
          verdict: 'OUTSIDE_MAPPED_HPOZ',
          isProtected: false,
          grade: null,
          hpozName: null,
          isStructureAge60Plus: null,
          structureAgeYears: null,
          dataSource: 'mock-heritage',
          datasetId: 'mock',
          checkedAt: new Date().toISOString(),
        }) as any,
      screenEnvironmental: async () =>
        ({
          verdict: 'NO_MAPPED_INTERSECTION',
          hazards: [],
          checkedAt: new Date().toISOString(),
        }) as any,
      screenLiquorSensitiveSites: async () => ({
        layers: {
          schools: { layer: 'schools', attested: true, status: 'ATTESTED', provenance: 'SERVER_VERIFIED_SPATIAL' },
          health: { layer: 'health', attested: true, status: 'ATTESTED', provenance: 'SERVER_VERIFIED_SPATIAL' },
          suburbWards: { layer: 'suburbWards', attested: true, status: 'ATTESTED', provenance: 'SERVER_VERIFIED_SPATIAL' },
          overpassSensitiveSites: {
            layer: 'overpassSensitiveSites',
            attested: false,
            status: 'TIMED_OUT',
            provenance: 'SERVER_VERIFIED_SPATIAL',
            reason: 'Overpass timed out',
          },
        },
      }),
    });

    const evidence = await orchestrator.screenParcel('C0160007000010420000000000', {
      includeLiquorSensitiveLayers: true,
    });

    assert.equal(evidence.layers.schools?.status, 'ATTESTED');
    assert.equal(evidence.layers.health?.status, 'ATTESTED');
    assert.equal(evidence.layers.suburbWards?.status, 'ATTESTED');
    assert.equal(evidence.layers.overpassSensitiveSites?.status, 'TIMED_OUT');
    assert.equal(evidence.layers.overpassSensitiveSites?.attested, false);
  });
});
