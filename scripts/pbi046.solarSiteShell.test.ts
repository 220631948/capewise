/**
 * ============================================================
 * FILE: scripts/pbi046.solarSiteShell.test.ts
 * PURPOSE:
 *   Comprehensive test suite for PBI-046: /app/solar site shell,
 *   roof capture digitization, UTM Zone 34S metric area calculation,
 *   Cape Town boundary guards, and strict cross-tenant isolation.
 *
 * RUN:
 *   npx tsx --test scripts/pbi046.solarSiteShell.test.ts
 * ============================================================
 */

import { describe, test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  SolarSiteService,
  SolarValidationError,
  projectWgs84ToUtm34S,
  calculateUtm34SPlanarArea,
  calculateRoofAreaM2,
  handleCreateSolarSiteRequest,
  handleListSolarSitesRequest,
  handleGetSolarSiteRequest,
  handleUpdateSolarSiteRequest,
  handleDeleteSolarSiteRequest,
  handleAddRoofCaptureRequest,
} from '../src/services/solar/SolarSiteService.ts';
import {
  isWithinCapeTownBounds,
  CAPE_TOWN_BOUNDS,
  type Position2D,
} from '../src/types/solar.ts';
import { createRequireAuth, type AuthGuardDeps } from '../src/server/authGuard.ts';
import type { Request, Response } from 'express';

describe('PBI-046: Solar Site Shell, Roof Capture & CRS Architecture', () => {
  let service: SolarSiteService;

  // Realistic Cape Town rooftop coordinates in City Bowl (approx 10m x 20m = 200m2)
  const validClosedCapeTownRing: Position2D[] = [
    [18.4241, -33.9249],
    [18.4243, -33.9249],
    [18.4243, -33.9251],
    [18.4241, -33.9251],
    [18.4241, -33.9249], // Closure
  ];

  beforeEach(() => {
    service = new SolarSiteService();
  });

  test('1. Cape Town Coordinate Bounds Verification', () => {
    // Valid Cape Town City Bowl point
    assert.equal(isWithinCapeTownBounds([18.4241, -33.9249]), true);
    // Boundary extremes
    assert.equal(isWithinCapeTownBounds([CAPE_TOWN_BOUNDS.minLon, CAPE_TOWN_BOUNDS.minLat]), true);
    assert.equal(isWithinCapeTownBounds([CAPE_TOWN_BOUNDS.maxLon, CAPE_TOWN_BOUNDS.maxLat]), true);

    // Points outside Cape Town
    assert.equal(isWithinCapeTownBounds([28.0473, -26.2041]), false, 'Johannesburg should be rejected');
    assert.equal(isWithinCapeTownBounds([0, 0]), false, 'Null Island should be rejected');
    assert.equal(isWithinCapeTownBounds([18.199, -33.9249]), false, 'West of Cape Town bounds rejected');
    assert.equal(isWithinCapeTownBounds([19.201, -33.9249]), false, 'East of Cape Town bounds rejected');
  });

  test('2. Metric Area Projection in UTM Zone 34S (EPSG:32734)', () => {
    const projected = projectWgs84ToUtm34S([18.4241, -33.9249]);
    assert.ok(Array.isArray(projected) && projected.length === 2);
    // UTM Zone 34S Easting and Northing ranges in Cape Town
    assert.ok(projected[0] > 200000 && projected[0] < 400000, 'UTM Easting should be valid in Zone 34S');
    assert.ok(projected[1] > 6000000 && projected[1] < 7000000, 'UTM Northing should be valid in Zone 34S');

    const planarArea = calculateUtm34SPlanarArea(validClosedCapeTownRing);
    assert.ok(planarArea > 100 && planarArea < 1000, `Expected ~400-500m2, got ${planarArea}`);

    const metricArea = calculateRoofAreaM2([validClosedCapeTownRing]);
    assert.ok(metricArea > 100 && metricArea < 1000);
    assert.equal(metricArea, Math.round(planarArea * 100) / 100);
  });

  test('3. Site Creation with Valid Rooftop Capture & Area Summation', async () => {
    const site = await service.createSite('tenant_solar_co', {
      name: 'Kloof Street Commercial Centre',
      description: 'North-facing rooftop array',
      erfNumber: 'ERF 8921',
      centerCoordinate: [18.4241, -33.9249],
      primaryCrs: 'EPSG:32734',
      roofCaptures: [
        {
          name: 'Main North Pitch',
          coordinates: [validClosedCapeTownRing],
          pitchDegrees: 25,
          azimuthDegrees: 0,
          crs: 'EPSG:32734',
          provenance: 'USER_AUTHORED',
        },
      ],
    });

    assert.ok(site.id.startsWith('solar_site_'));
    assert.equal(site.tenantId, 'tenant_solar_co');
    assert.equal(site.name, 'Kloof Street Commercial Centre');
    assert.equal(site.primaryCrs, 'EPSG:32734');
    assert.equal(site.roofCaptures.length, 1);
    assert.ok(site.totalRoofAreaM2 > 5);
    assert.equal(site.roofCaptures[0].pitchDegrees, 25);
    assert.equal(site.roofCaptures[0].azimuthDegrees, 0);
  });

  test('4. Geometry Validation: Rejects Unclosed Polygons', () => {
    const unclosedRing: Position2D[] = [
      [18.4241, -33.9249],
      [18.4243, -33.9249],
      [18.4243, -33.9251],
      [18.4241, -33.9251], // Missing closure back to [18.4241, -33.9249]
    ];

    assert.throws(
      () => {
        service.validateRoofCapture({ coordinates: [unclosedRing] });
      },
      (err: any) => {
        assert.ok(err instanceof SolarValidationError);
        assert.equal(err.code, 'UNCLOSED_POLYGON');
        return true;
      }
    );
  });

  test('5. Geometry Validation: Rejects Polygons Outside Cape Town Bounds', () => {
    const jhbRing: Position2D[] = [
      [28.0473, -26.2041],
      [28.0483, -26.2041],
      [28.0483, -26.2051],
      [28.0473, -26.2051],
      [28.0473, -26.2041],
    ];

    assert.throws(
      () => {
        service.validateRoofCapture({ coordinates: [jhbRing] });
      },
      (err: any) => {
        assert.ok(err instanceof SolarValidationError);
        assert.equal(err.code, 'OUT_OF_BOUNDS');
        return true;
      }
    );
  });

  test('6. Geometry Validation: Rejects Tiny Roofs (< 5 m²)', () => {
    // 0.00001 deg ~ 1 meter width x 1 meter height = ~1 m²
    const tinyRing: Position2D[] = [
      [18.4241, -33.9249],
      [18.42411, -33.9249],
      [18.42411, -33.92491],
      [18.4241, -33.92491],
      [18.4241, -33.9249],
    ];

    assert.throws(
      () => {
        service.validateRoofCapture({ coordinates: [tinyRing] });
      },
      (err: any) => {
        assert.ok(err instanceof SolarValidationError);
        assert.equal(err.code, 'MIN_AREA_VIOLATION');
        return true;
      }
    );
  });

  test('7. Strict Cross-Tenant Isolation: Tenant B Cannot Access Tenant A Site', async () => {
    const siteA = await service.createSite('tenant_a', {
      name: 'Tenant A Secret Headquarters',
      centerCoordinate: [18.4241, -33.9249],
      roofCaptures: [
        {
          name: 'Main Roof',
          coordinates: [validClosedCapeTownRing],
        },
      ],
    });

    // Tenant A queries their own site
    const foundByA = await service.getSite('tenant_a', siteA.id);
    assert.ok(foundByA);
    assert.equal(foundByA?.id, siteA.id);

    // Tenant B attempts to access Tenant A's site ID
    const foundByB = await service.getSite('tenant_b', siteA.id);
    assert.equal(foundByB, null, 'Tenant B must receive null on cross-tenant site ID');

    // Tenant B listSites must NOT contain Tenant A's site
    const listB = await service.listSites('tenant_b');
    assert.equal(listB.some((s) => s.id === siteA.id), false);
  });

  test('8. Express Route Integration: POST /api/solar/sites & GET /api/solar/sites/:siteId', async () => {
    const mockRes = () => {
      const res: any = {
        statusCode: 200,
        body: null,
        status(code: number) {
          this.statusCode = code;
          return this;
        },
        json(data: any) {
          this.body = data;
          return this;
        },
      };
      return res;
    };

    // 1. Valid Creation Request
    const createReq: any = {
      auth: {
        identity: { tenantId: 'tenant_omega', role: 'standard_user' },
        decodedToken: { uid: 'user_omega' },
      },
      body: {
        name: 'Omega Solar Array',
        centerCoordinate: [18.4241, -33.9249],
        primaryCrs: 'EPSG:32734',
        roofCaptures: [
          {
            name: 'Pitch 1',
            coordinates: [validClosedCapeTownRing],
          },
        ],
      },
    };

    const res1 = mockRes();
    await handleCreateSolarSiteRequest(createReq as Request, res1 as Response, service);
    assert.equal(res1.statusCode, 201);
    assert.ok(res1.body.site);
    const createdSiteId = res1.body.site.id;

    // 2. Retrieval with matching tenant
    const getReqMatching: any = {
      auth: {
        identity: { tenantId: 'tenant_omega' },
      },
      params: { siteId: createdSiteId },
    };
    const res2 = mockRes();
    await handleGetSolarSiteRequest(getReqMatching as Request, res2 as Response, service);
    assert.equal(res2.statusCode, 200);
    assert.equal(res2.body.site.id, createdSiteId);

    // 3. Retrieval with alien tenant (must return 404 NOT_FOUND)
    const getReqAlien: any = {
      auth: {
        identity: { tenantId: 'tenant_alien' },
      },
      params: { siteId: createdSiteId },
    };
    const res3 = mockRes();
    await handleGetSolarSiteRequest(getReqAlien as Request, res3 as Response, service);
    assert.equal(res3.statusCode, 404);
    assert.equal(res3.body.code, 'NOT_FOUND');
  });

  test('9. Authentication Enforcement: 401 on Missing Bearer Token', async () => {
    const dummyDeps: AuthGuardDeps = {
      verifyToken: async () => {
        throw new Error('Not called');
      },
      resolveIdentity: async () => ({ role: 'standard_user', isSuperAdmin: false, tenantId: 'tenant_1' }),
    };

    const guard = createRequireAuth(dummyDeps, { structuredErrors: true });

    const req: any = { headers: {} };
    let respondedCode = 0;
    let responseJson: any = null;
    const res: any = {
      status(c: number) {
        respondedCode = c;
        return this;
      },
      json(d: any) {
        responseJson = d;
        return this;
      },
    };

    let nextCalled = false;
    await guard(req, res, () => {
      nextCalled = true;
    });

    assert.equal(nextCalled, false, 'Guard must not call next() without token');
    assert.equal(respondedCode, 401);
    assert.equal(responseJson.code, 'UNAUTHENTICATED');
  });

  test('10. Express Route Integration: GET /api/solar/sites tenant-scoped listing', async () => {
    const mockRes = () => {
      const res: any = {
        statusCode: 200,
        body: null,
        status(code: number) {
          this.statusCode = code;
          return this;
        },
        json(payload: any) {
          this.body = payload;
          return this;
        },
      };
      return res;
    };

    await service.createSite('tenant_alpha', {
      name: 'Alpha Rooftop',
      centerCoordinate: [18.4241, -33.9249],
      roofCaptures: [{ name: 'Plane A', coordinates: [validClosedCapeTownRing] }],
    });
    await service.createSite('tenant_beta', {
      name: 'Beta Rooftop',
      centerCoordinate: [18.4241, -33.9249],
      roofCaptures: [{ name: 'Plane B', coordinates: [validClosedCapeTownRing] }],
    });

    const alphaRes = mockRes();
    await handleListSolarSitesRequest(
      { auth: { identity: { tenantId: 'tenant_alpha' } } } as unknown as Request,
      alphaRes as Response,
      service
    );
    assert.equal(alphaRes.statusCode, 200);
    assert.equal(alphaRes.body.sites.length, 1);
    assert.equal(alphaRes.body.sites[0].name, 'Alpha Rooftop');

    const missingTenantRes = mockRes();
    await handleListSolarSitesRequest(
      { auth: { identity: {} } } as unknown as Request,
      missingTenantRes as Response,
      service
    );
    assert.equal(missingTenantRes.statusCode, 403);
    assert.equal(missingTenantRes.body.code, 'TENANT_REQUIRED');
  });

  test('11. Express Route Integration: PATCH /api/solar/sites/:siteId updates metadata, recomputes area, rejects invalid geometry, and isolates tenants', async () => {
    const mockRes = () => {
      const res: any = {
        statusCode: 200,
        body: null,
        status(code: number) {
          this.statusCode = code;
          return this;
        },
        json(payload: any) {
          this.body = payload;
          return this;
        },
      };
      return res;
    };

    const created = await service.createSite('tenant_edit', {
      name: 'Original Site',
      erfNumber: 'ERF 100',
      address: '10 Main Road, Cape Town',
      centerCoordinate: [18.4241, -33.9249],
      roofCaptures: [
        {
          name: 'Plane 1',
          coordinates: [validClosedCapeTownRing],
          pitchDegrees: 15,
          azimuthDegrees: 0,
        },
      ],
    });

    // Cross-tenant PATCH must return 404
    const alienRes = mockRes();
    await handleUpdateSolarSiteRequest(
      {
        auth: { identity: { tenantId: 'tenant_other' } },
        params: { siteId: created.id },
        body: { name: 'Hijacked' },
      } as unknown as Request,
      alienRes as Response,
      service
    );
    assert.equal(alienRes.statusCode, 404);
    assert.equal(alienRes.body.code, 'NOT_FOUND');

    // Null Island [0, 0] centerCoordinate must return 400
    const nullIslandRes = mockRes();
    await handleUpdateSolarSiteRequest(
      {
        auth: { identity: { tenantId: 'tenant_edit' } },
        params: { siteId: created.id },
        body: { centerCoordinate: [0, 0] },
      } as unknown as Request,
      nullIslandRes as Response,
      service
    );
    assert.equal(nullIslandRes.statusCode, 400);
    assert.equal(nullIslandRes.body.code, 'NULL_ISLAND_REJECTED');

    // Unclosed roof ring must return 400
    const unclosedRes = mockRes();
    await handleUpdateSolarSiteRequest(
      {
        auth: { identity: { tenantId: 'tenant_edit' } },
        params: { siteId: created.id },
        body: {
          roofCaptures: [
            {
              name: 'Bad Plane',
              coordinates: [validClosedCapeTownRing.slice(0, 4)],
            },
          ],
        },
      } as unknown as Request,
      unclosedRes as Response,
      service
    );
    assert.equal(unclosedRes.statusCode, 400);
    assert.equal(unclosedRes.body.code, 'UNCLOSED_POLYGON');

    // Out-of-bounds ring must return 400
    const oobRes = mockRes();
    await handleUpdateSolarSiteRequest(
      {
        auth: { identity: { tenantId: 'tenant_edit' } },
        params: { siteId: created.id },
        body: {
          roofCaptures: [
            {
              name: 'OOB Plane',
              coordinates: [
                [
                  [28.0473, -26.2041],
                  [28.0483, -26.2041],
                  [28.0483, -26.2051],
                  [28.0473, -26.2051],
                  [28.0473, -26.2041],
                ],
              ],
            },
          ],
        },
      } as unknown as Request,
      oobRes as Response,
      service
    );
    assert.equal(oobRes.statusCode, 400);
    assert.equal(oobRes.body.code, 'OUT_OF_BOUNDS');

    // Valid PATCH updates metadata and roof plane pitch/azimuth while preserving area
    const okRes = mockRes();
    await handleUpdateSolarSiteRequest(
      {
        auth: { identity: { tenantId: 'tenant_edit' } },
        params: { siteId: created.id },
        body: {
          name: 'Updated Site Name',
          erfNumber: 'ERF 200',
          roofCaptures: [
            {
              id: created.roofCaptures[0].id,
              name: 'Updated Plane 1',
              coordinates: [validClosedCapeTownRing],
              pitchDegrees: 28,
              azimuthDegrees: 35,
            },
          ],
        },
      } as unknown as Request,
      okRes as Response,
      service
    );
    assert.equal(okRes.statusCode, 200);
    assert.equal(okRes.body.site.name, 'Updated Site Name');
    assert.equal(okRes.body.site.erfNumber, 'ERF 200');
    assert.equal(okRes.body.site.roofCaptures[0].pitchDegrees, 28);
    assert.equal(okRes.body.site.roofCaptures[0].azimuthDegrees, 35);
    assert.equal(okRes.body.site.totalRoofAreaM2, created.totalRoofAreaM2);
  });

  test('12. Express Route Integration: POST /api/solar/sites/:siteId/roofs appends roof plane and recomputes totalRoofAreaM2', async () => {
    const mockRes = () => {
      const res: any = {
        statusCode: 200,
        body: null,
        status(code: number) {
          this.statusCode = code;
          return this;
        },
        json(payload: any) {
          this.body = payload;
          return this;
        },
      };
      return res;
    };

    const created = await service.createSite('tenant_planes', {
      name: 'Multi-Plane Site',
      centerCoordinate: [18.4241, -33.9249],
      roofCaptures: [
        {
          name: 'North Wing',
          coordinates: [validClosedCapeTownRing],
        },
      ],
    });
    const initialArea = created.totalRoofAreaM2;

    // Cross-tenant POST /roofs must return 404
    const alienRes = mockRes();
    await handleAddRoofCaptureRequest(
      {
        auth: { identity: { tenantId: 'tenant_intruder' } },
        params: { siteId: created.id },
        body: { name: 'Alien Wing', coordinates: [validClosedCapeTownRing] },
      } as unknown as Request,
      alienRes as Response,
      service
    );
    assert.equal(alienRes.statusCode, 404);
    assert.equal(alienRes.body.code, 'NOT_FOUND');

    // Null Island vertex in POST /roofs must return 400
    const nullIslandRes = mockRes();
    await handleAddRoofCaptureRequest(
      {
        auth: { identity: { tenantId: 'tenant_planes' } },
        params: { siteId: created.id },
        body: {
          name: 'Null Island Wing',
          coordinates: [
            [
              [0, 0],
              [18.4243, -33.9249],
              [18.4243, -33.9251],
              [0, 0],
            ],
          ],
        },
      } as unknown as Request,
      nullIslandRes as Response,
      service
    );
    assert.equal(nullIslandRes.statusCode, 400);
    assert.equal(nullIslandRes.body.code, 'NULL_ISLAND_REJECTED');

    // Valid POST /roofs appends plane and doubles totalRoofAreaM2 without creating a second site
    const addRes = mockRes();
    await handleAddRoofCaptureRequest(
      {
        auth: { identity: { tenantId: 'tenant_planes' } },
        params: { siteId: created.id },
        body: {
          name: 'East Wing',
          coordinates: [validClosedCapeTownRing],
          pitchDegrees: 22,
          azimuthDegrees: 90,
          provenance: 'USER_AUTHORED',
        },
      } as unknown as Request,
      addRes as Response,
      service
    );
    assert.equal(addRes.statusCode, 201);
    assert.equal(addRes.body.site.roofCaptures.length, 2);
    assert.equal(addRes.body.roofCapture.name, 'East Wing');
    assert.equal(addRes.body.site.totalRoofAreaM2, Math.round(initialArea * 2 * 100) / 100);
    assert.equal((await service.listSites('tenant_planes')).length, 1);
  });

  test('13. Express Route Integration: DELETE /api/solar/sites/:siteId enforces tenant isolation and removes site', async () => {
    const mockRes = () => {
      const res: any = {
        statusCode: 200,
        body: null,
        status(code: number) {
          this.statusCode = code;
          return this;
        },
        json(payload: any) {
          this.body = payload;
          return this;
        },
      };
      return res;
    };

    const created = await service.createSite('tenant_del', {
      name: 'Obsolete Test Site',
      centerCoordinate: [18.4241, -33.9249],
      roofCaptures: [{ name: 'Old Roof', coordinates: [validClosedCapeTownRing] }],
    });

    // Cross-tenant DELETE must return 404 and preserve owner's site
    const alienDelRes = mockRes();
    await handleDeleteSolarSiteRequest(
      {
        auth: { identity: { tenantId: 'tenant_other' } },
        params: { siteId: created.id },
      } as unknown as Request,
      alienDelRes as Response,
      service
    );
    assert.equal(alienDelRes.statusCode, 404);
    assert.ok(await service.getSite('tenant_del', created.id));

    // Owner DELETE returns 200 and removes site
    const ownerDelRes = mockRes();
    await handleDeleteSolarSiteRequest(
      {
        auth: { identity: { tenantId: 'tenant_del' } },
        params: { siteId: created.id },
      } as unknown as Request,
      ownerDelRes as Response,
      service
    );
    assert.equal(ownerDelRes.statusCode, 200);
    assert.equal(ownerDelRes.body.deleted, true);
    assert.equal(ownerDelRes.body.siteId, created.id);
    assert.equal(await service.getSite('tenant_del', created.id), null);
  });
});
