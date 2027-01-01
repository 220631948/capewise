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
  OVERPASS_MAX_ELEMENTS,
  OVERPASS_SENTINEL_LIMIT,
} from '../../geospatialProviders/OsmSensitiveSiteProvider';
import {
  screenLiquorSensitiveSites,
  WCLA_SECTION_34_1_E_I_RESIDENTS_CLAUSE,
} from '../LiquorSensitiveSiteScreener';
import {
  PermitWiseScreeningOrchestrator,
  type ParcelEvidenceAdapter,
} from '../PermitWiseScreeningOrchestrator';
import { resetCoctFailoverState } from '../../../registry/gisEndpoints';
import { haversineMeters } from '../../../utils/haversine';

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

  it('recomputes exact Haversine distances and 500m coverage for two parcels in the same 0.002-degree cache bucket without an extra Overpass fetch', async () => {
    // Both parcels snap to the same 0.002-degree bucket (18.4600, -33.9400)
    const parcelA: [number, number] = [18.4592, -33.9392];
    const parcelB: [number, number] = [18.4608, -33.9408];
    // Site 1: ~65m from parcelA, ~270m from parcelB
    const siteNearA: [number, number] = [18.4592, -33.9398];
    // Site 2: ~580m from parcelA (outside 500m+25m), ~360m from parcelB (inside 500m)
    const siteNearBOnly: [number, number] = [18.4608, -33.9440];

    let fetchCalls = 0;
    let capturedQuery = '';
    const mockFetch: typeof fetch = async (_input, init) => {
      fetchCalls += 1;
      const bodyStr = typeof init?.body === 'string' ? init.body : '';
      capturedQuery = decodeURIComponent(bodyStr.replace(/^data=/, ''));
      return makeJsonResponse({
        elements: [
          {
            type: 'node',
            id: 7101,
            lon: siteNearA[0],
            lat: siteNearA[1],
            tags: { building: 'church', name: 'Observatory Chapel' },
          },
          {
            type: 'node',
            id: 7102,
            lon: siteNearBOnly[0],
            lat: siteNearBOnly[1],
            tags: { 'healthcare:speciality': 'addiction', name: 'Southern Recovery Clinic' },
          },
        ],
      });
    };

    const provider = new OsmSensitiveSiteProvider({
      mirrors: ['https://mirror-cache.example/api'],
      fetchFn: mockFetch,
    });

    const first = await provider.getSensitiveSitesNearParcel(parcelA, 500);
    const second = await provider.getSensitiveSitesNearParcel(parcelB, 500);

    // Single Overpass request shared by both parcels in the same 0.002-degree bucket
    assert.equal(fetchCalls, 1);
    assert.equal(first.fromCache, false);
    assert.equal(second.fromCache, true);

    // Query was centered on the 0.002-degree cell (18.4600, -33.9400) with radius 500 + 160 = 660
    assert.match(capturedQuery, /around:660,-33\.94,18\.46/);

    // Parcel A sees only siteNearA with its exact Haversine distance
    assert.equal(first.data.sites.length, 1);
    assert.equal(first.data.sites[0].name, 'Observatory Chapel');
    assert.equal(
      first.data.sites[0].distanceMeters,
      Math.round(haversineMeters(parcelA[1], parcelA[0], siteNearA[1], siteNearA[0])),
    );
    assert.equal(first.data.counts.placeOfWorship, 1);
    assert.equal(first.data.counts.rehabilitationCentre, 0);

    // Parcel B sees BOTH sites with exact Haversine distances from parcelB
    assert.equal(second.data.sites.length, 2);
    const chapelForB = second.data.sites.find((s) => s.name === 'Observatory Chapel');
    const rehabForB = second.data.sites.find((s) => s.name === 'Southern Recovery Clinic');
    assert.ok(chapelForB, 'Expected Observatory Chapel in Parcel B results');
    assert.ok(rehabForB, 'Expected Southern Recovery Clinic within 500m of Parcel B');
    assert.equal(
      chapelForB.distanceMeters,
      Math.round(haversineMeters(parcelB[1], parcelB[0], siteNearA[1], siteNearA[0])),
    );
    assert.equal(
      rehabForB.distanceMeters,
      Math.round(haversineMeters(parcelB[1], parcelB[0], siteNearBOnly[1], siteNearBOnly[0])),
    );
    assert.notEqual(first.data.sites[0].distanceMeters, chapelForB.distanceMeters);
    assert.equal(second.data.counts.placeOfWorship, 1);
    assert.equal(second.data.counts.rehabilitationCentre, 1);
  });

  it('requests building worship tags, healthcare:speciality rehab tags, and 251-element sentinel cap in qlQuery', async () => {
    let capturedQuery = '';
    const mockFetch: typeof fetch = async (_input, init) => {
      const bodyStr = typeof init?.body === 'string' ? init.body : '';
      capturedQuery = decodeURIComponent(bodyStr.replace(/^data=/, ''));
      return makeJsonResponse({ elements: [] });
    };

    const provider = new OsmSensitiveSiteProvider({
      mirrors: ['https://mirror-ql.example/api'],
      fetchFn: mockFetch,
    });

    await provider.getSensitiveSitesNearParcel(CBD_COORDS, 500, { bypassCache: true });

    assert.match(capturedQuery, /"building"~"\^\(church\|mosque\|synagogue\|temple\)\$"/);
    assert.match(capturedQuery, /"healthcare:speciality"~"addiction\|rehabilitation"/);
    assert.match(capturedQuery, new RegExp(`out center ${OVERPASS_SENTINEL_LIMIT};`));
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

  it('renders INST_NAME for CoCT Community_Services/MapServer/6 schools instead of generic fallback', async () => {
    resetCoctFailoverState();
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('Community_Services/MapServer/6')) {
        assert.match(url, /resultRecordCount=200/);
        return makeJsonResponse({
          features: [
            {
              attributes: { OBJECTID: 42, INST_NAME: 'Jan van Riebeeck High School' },
              geometry: { x: 18.4250, y: -33.9248 },
            },
          ],
        });
      }
      if (url.includes('ODP_SPLIT_2/FeatureServer/13')) {
        return makeJsonResponse({ features: [] });
      }
      if (url.includes('ODP_SPLIT_5/FeatureServer/6')) {
        return makeJsonResponse({
          features: [{ attributes: { WARD_NAME: '115', SUB_CNCL_N: 'Subcouncil 16', OFC_SBRB_N: 'GARDENS' } }],
        });
      }
      return makeJsonResponse({ elements: [] });
    };

    const result = await screenLiquorSensitiveSites(CBD_COORDS, {
      radiusMeters: 500,
      fetchFn: mockFetch,
      bypassCache: true,
    });

    assert.equal(result.completenessStatus, 'COMPLETE');
    assert.equal(result.sites.length, 1);
    assert.equal(result.sites[0].name, 'Jan van Riebeeck High School');
    assert.notEqual(result.sites[0].name, 'Educational Facility');
  });

  it('fails over from esapqa.capetown.gov.za to citymaps.capetown.gov.za on HTTP 5xx and Esri error payloads', async () => {
    // 1. HTTP 503 failover
    resetCoctFailoverState();
    const seenHosts5xx: string[] = [];
    const mockFetch5xx: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('esapqa.capetown.gov.za')) {
        seenHosts5xx.push('esapqa');
        return new Response('Bad Gateway', { status: 502 });
      }
      if (url.includes('citymaps.capetown.gov.za')) {
        seenHosts5xx.push('citymaps');
        if (url.includes('Community_Services/MapServer/6')) {
          return makeJsonResponse({
            features: [
              {
                attributes: { OBJECTID: 7, INST_NAME: 'Good Hope Seminary' },
                geometry: { x: 18.4245, y: -33.9251 },
              },
            ],
          });
        }
        if (url.includes('ODP_SPLIT_5/FeatureServer/6')) {
          return makeJsonResponse({
            features: [{ attributes: { WARD_NAME: '115', SUB_CNCL_N: 'Subcouncil 16', OFC_SBRB_N: 'CBD' } }],
          });
        }
        return makeJsonResponse({ features: [] });
      }
      return makeJsonResponse({ elements: [] });
    };

    const res5xx = await screenLiquorSensitiveSites(CBD_COORDS, {
      radiusMeters: 500,
      fetchFn: mockFetch5xx,
      bypassCache: true,
    });
    assert.equal(res5xx.completenessStatus, 'COMPLETE');
    assert.ok(seenHosts5xx.includes('esapqa'), 'Expected initial attempt on esapqa');
    assert.ok(seenHosts5xx.includes('citymaps'), 'Expected failover to citymaps on HTTP 502');
    assert.equal(res5xx.sites[0]?.name, 'Good Hope Seminary');

    // 2. HTTP 200 Esri { error } payload failover
    resetCoctFailoverState();
    const seenHostsEsri: string[] = [];
    const mockFetchEsri: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('esapqa.capetown.gov.za')) {
        seenHostsEsri.push('esapqa');
        return makeJsonResponse({ error: { code: 500, message: 'ArcGIS service unavailable' } });
      }
      if (url.includes('citymaps.capetown.gov.za')) {
        seenHostsEsri.push('citymaps');
        if (url.includes('ODP_SPLIT_5/FeatureServer/6')) {
          return makeJsonResponse({
            features: [{ attributes: { WARD_NAME: '115', SUB_CNCL_N: 'Subcouncil 16', OFC_SBRB_N: 'CBD' } }],
          });
        }
        return makeJsonResponse({ features: [] });
      }
      return makeJsonResponse({ elements: [] });
    };

    const resEsri = await screenLiquorSensitiveSites(CBD_COORDS, {
      radiusMeters: 500,
      fetchFn: mockFetchEsri,
      bypassCache: true,
    });
    assert.equal(resEsri.completenessStatus, 'COMPLETE');
    assert.ok(seenHostsEsri.includes('esapqa'), 'Expected initial attempt on esapqa');
    assert.ok(seenHostsEsri.includes('citymaps'), 'Expected failover to citymaps on Esri error');
  });

  it('fails closed with UNKNOWN_COVERAGE and clearApprovalBlocked when CoCT ODP sets exceededTransferLimit or Overpass exceeds 250 elements', async () => {
    resetCoctFailoverState();
    const overflowElements = Array.from({ length: OVERPASS_MAX_ELEMENTS + 1 }, (_, idx) => ({
      type: 'node',
      id: 90000 + idx,
      lon: 18.4242,
      lat: -33.9250,
      tags: { amenity: 'place_of_worship', name: `Chapel ${idx}` },
    }));

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('Community_Services/MapServer/6')) {
        return makeJsonResponse({
          exceededTransferLimit: true,
          features: [
            {
              attributes: { OBJECTID: 1, INST_NAME: 'Truncated School' },
              geometry: { x: 18.4245, y: -33.9250 },
            },
          ],
        });
      }
      if (url.includes('ODP_SPLIT_2/FeatureServer/13')) {
        return makeJsonResponse({ features: [] });
      }
      if (url.includes('ODP_SPLIT_5/FeatureServer/6')) {
        return makeJsonResponse({
          features: [{ attributes: { WARD_NAME: '115', SUB_CNCL_N: 'Subcouncil 16', OFC_SBRB_N: 'CBD' } }],
        });
      }
      return makeJsonResponse({ elements: overflowElements });
    };

    const result = await screenLiquorSensitiveSites(CBD_COORDS, {
      radiusMeters: 500,
      fetchFn: mockFetch,
      bypassCache: true,
    });

    assert.equal(result.completenessStatus, 'PARTIAL_UNVERIFIED');
    assert.equal(result.clearApprovalBlocked, true);
    assert.equal(result.layers.schools.attested, false);
    assert.equal(result.layers.schools.status, 'UNKNOWN_COVERAGE');
    assert.equal(result.layers.overpassSensitiveSites.attested, false);
    assert.equal(result.layers.overpassSensitiveSites.status, 'UNKNOWN_COVERAGE');
    assert.equal(result.layers.health.status, 'ATTESTED');
    assert.equal(result.layers.suburbWards.status, 'ATTESTED');
    assert.match(result.blockedReason || '', /schools \(UNKNOWN_COVERAGE\)/);
    assert.match(result.blockedReason || '', /overpassSensitiveSites \(UNKNOWN_COVERAGE\)/);
  });
});
