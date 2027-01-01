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

  test('11. Site Creation & PATCH /api/solar/sites/:siteId persist and validate radiation & breaker attributes with tenant isolation', async () => {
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

    // 1. Create with valid breaker rating & radiation
    const createRes = mockRes();
    await handleCreateSolarSiteRequest(
      {
        auth: { identity: { tenantId: 'tenant_attr' } },
        body: {
          name: 'Attr Site',
          centerCoordinate: [18.4241, -33.9249],
          mainCircuitBreakerRatingKva: 13.8,
          solarRadiationKwhM2Year: 1920,
          roofCaptures: [{ name: 'Main Roof', coordinates: [validClosedCapeTownRing] }],
        },
      } as unknown as Request,
      createRes as Response,
      service
    );
    assert.equal(createRes.statusCode, 201);
    assert.equal(createRes.body.site.mainCircuitBreakerRatingKva, 13.8);
    assert.equal(createRes.body.site.solarRadiationKwhM2Year, 1920);
    const siteId = createRes.body.site.id;

    // 2. GET /api/solar/sites returns persisted attributes
    const listRes = mockRes();
    await handleListSolarSitesRequest(
      { auth: { identity: { tenantId: 'tenant_attr' } } } as unknown as Request,
      listRes as Response,
      service
    );
    assert.equal(listRes.statusCode, 200);
    assert.equal(listRes.body.sites[0].mainCircuitBreakerRatingKva, 13.8);
    assert.equal(listRes.body.sites[0].solarRadiationKwhM2Year, 1920);

    // 3. Create with out-of-range breaker rating -> 400
    const badCreateRes = mockRes();
    await handleCreateSolarSiteRequest(
      {
        auth: { identity: { tenantId: 'tenant_attr' } },
        body: {
          name: 'Bad Breaker Site',
          centerCoordinate: [18.4241, -33.9249],
          mainCircuitBreakerRatingKva: 0,
        },
      } as unknown as Request,
      badCreateRes as Response,
      service
    );
    assert.equal(badCreateRes.statusCode, 400);
    assert.equal(badCreateRes.body.code, 'INVALID_BREAKER_RATING');

    // 4. PATCH owning tenant updates attributes without altering roof geometry
    const patchRes = mockRes();
    await handleUpdateSolarSiteRequest(
      {
        auth: { identity: { tenantId: 'tenant_attr' } },
        params: { siteId },
        body: { mainCircuitBreakerRatingKva: 20, solarRadiationKwhM2Year: 1875 },
      } as unknown as Request,
      patchRes as Response,
      service
    );
    assert.equal(patchRes.statusCode, 200);
    assert.equal(patchRes.body.site.mainCircuitBreakerRatingKva, 20);
    assert.equal(patchRes.body.site.solarRadiationKwhM2Year, 1875);
    assert.equal(patchRes.body.site.roofCaptures.length, 1);

    // 5. PATCH out-of-range radiation -> 400
    const badPatchRes = mockRes();
    await handleUpdateSolarSiteRequest(
      {
        auth: { identity: { tenantId: 'tenant_attr' } },
        params: { siteId },
        body: { solarRadiationKwhM2Year: 50 },
      } as unknown as Request,
      badPatchRes as Response,
      service
    );
    assert.equal(badPatchRes.statusCode, 400);
    assert.equal(badPatchRes.body.code, 'INVALID_SOLAR_RADIATION');

    // 6. PATCH cross-tenant -> 404 NOT_FOUND
    const crossTenantPatchRes = mockRes();
    await handleUpdateSolarSiteRequest(
      {
        auth: { identity: { tenantId: 'tenant_intruder' } },
        params: { siteId },
        body: { mainCircuitBreakerRatingKva: 30 },
      } as unknown as Request,
      crossTenantPatchRes as Response,
      service
    );
    assert.equal(crossTenantPatchRes.statusCode, 404);
    assert.equal(crossTenantPatchRes.body.code, 'NOT_FOUND');

    // Confirm original tenant's site was untouched by cross-tenant PATCH
    const verifySite = await service.getSite('tenant_attr', siteId);
    assert.equal(verifySite?.mainCircuitBreakerRatingKva, 20);
  });
});
