/**
 * ============================================================
 * FILE: scripts/agriculture-workbench.test.ts
 * PURPOSE:
 *   Unit, authorization, and HTTP integration test suite for the Western Cape
 *   Agricultural Workbench: provincial GIS ingestion fallback & provenance,
 *   3-year Sentinel-2 NDVI worker, geodesic CapeNature WUI distance, spatial
 *   DWS quaternary catchment lookup, tenant-isolated SALA/WARMS evidence
 *   controls, PII scrubbing, and multi-page sealed A4 PDF dossiers.
 *
 * RESPONSIBILITIES:
 *   - Verify fail-closed degradation when upstream WCG/CapeNature/DWS or
 *     STAC/TiTiler portals are offline
 *   - Verify geodesic wuiDistanceMeters calculation and null fallback
 *   - Verify spatial DWS catchment lookup and Null Island rejection
 *   - Verify strict tenant isolation and role authorization on /api/agriculture/*
 *   - Verify multi-page A4 PDF generation and SHA-256 artifact sealing
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered CI test suite executed by `npm run test:discover` and
 *   `npm run gates`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:http, express
 *   - ProvincialIngestionService, FarmNdviWorker, wildfireRiskService,
 *     riskService, createAgricultureRouter, ReportSealStore
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express, { type NextFunction, type Request, type Response } from 'express';
import { ProvincialIngestionService } from '../src/services/agriculture/provincialIngestionService.ts';
import { FarmNdviWorker } from '../src/services/earthObservation/farmNdviWorker.ts';
import { NdviStacService } from '../src/services/earthObservation/ndviService.ts';
import {
  computeWuiDistanceMeters,
  queryWildfireRisk,
} from '../src/services/environmental/wildfireRiskService.ts';
import {
  evaluateFloodAndWaterTableRisk,
  evaluateRuralCatchmentAndGroundwaterRisk,
} from '../src/services/riskService.ts';
import { createAgricultureRouter } from '../src/server/routes/agricultureRoutes.ts';
import { AgricultureComplianceStore } from '../src/services/agriculture/agricultureComplianceStore.ts';
import { ReportSealStore } from '../src/services/reports/ReportSealStore.ts';
import type { AuthedRequest } from '../src/server/authGuard.ts';

function createInMemorySealStore(): ReportSealStore {
  const docs = new Map<string, Record<string, unknown>>();
  return new ReportSealStore({
    db: {
      collection: () => ({
        doc: (id: string) => ({
          set: async (data: Record<string, unknown>) => {
            docs.set(id, data);
          },
          get: async () => ({
            exists: docs.has(id),
            data: () => docs.get(id),
          }),
        }),
        where: (field: string, _op: string, val: unknown) => ({
          limit: () => ({
            get: async () => {
              const matched = Array.from(docs.values()).filter((d) => d[field] === val);
              return {
                empty: matched.length === 0,
                docs: matched.map((d) => ({ data: () => d })),
              };
            },
          }),
        }),
      }),
    },
  });
}

async function withTestServer(
  router: express.Router,
  run: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const app = express();
  app.use(express.json());
  app.use(router);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    await run(baseUrl);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('Provincial GIS Ingestion & Fallback Provenance', () => {
  it('syncs live provincial GeoJSON features and records verifiable provenance timestamps', async () => {
    const fixedNow = new Date('2026-12-29T10:00:00.000Z');
    const mockFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              geometry: {
                type: 'Polygon',
                coordinates: [
                  [
                    [18.90, -33.92],
                    [18.91, -33.92],
                    [18.91, -33.91],
                    [18.90, -33.91],
                    [18.90, -33.92],
                  ],
                ],
              },
              properties: {
                PRCL_KEY: 'C06700000000099900001',
                FARM_NAME: 'DEVON VALLEY LIVE FARM',
                PORTION_NO: '1/999',
                RD_name: 'STELLENBOSCH',
                DISTRICT: 'Cape Winelands',
                MUNICNAME: 'Stellenbosch',
                AREA_M2: 125000,
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/geo+json' } },
      );

    const service = new ProvincialIngestionService({
      fetchImpl: mockFetch,
      now: () => fixedNow,
      persistToSql: false,
    });

    const run = await service.syncFeed('wcg-farm-cadastre');
    assert.equal(run.status, 'succeeded');
    assert.equal(run.recordsUpserted, 1);

    const farm = service.getFarmByPrclKey('C06700000000099900001');
    assert.ok(farm);
    assert.equal(farm.farmName, 'DEVON VALLEY LIVE FARM');
    assert.equal(farm.provenanceStatus, 'live');
    assert.equal(farm.fetchedAt, fixedNow.toISOString());
  });

  it('degrades gracefully to degraded_offline when upstream provincial portals return HTTP 503', async () => {
    const mockFetch: typeof fetch = async () =>
      new Response('Service Unavailable', { status: 503 });

    const service = new ProvincialIngestionService({
      fetchImpl: mockFetch,
      persistToSql: false,
    });

    const run = await service.syncFeed('capenature-protected-areas');
    assert.equal(run.status, 'degraded_offline');
    assert.equal(run.recordsUpserted, 0);
    assert.match(run.errorMessage ?? '', /503/);

    const feed = service
      .getFeedProvenance()
      .find((f) => f.feedId === 'capenature-protected-areas');
    assert.ok(feed);
    assert.equal(feed.status, 'degraded_offline');
    assert.ok(service.getProtectedAreas().length > 0, 'Preserves mirrored seed boundaries');
  });
});

describe('3-Year Sentinel-2 NDVI Background Worker', () => {
  it('computes 12 seasonal NDVI metrics when STAC and TiTiler respond', async () => {
    const fixedNow = new Date('2026-12-15T00:00:00.000Z');
    const stacService = new NdviStacService({
      search: async () => [
        {
          id: 'S2A_STELLENBOSCH_2026Q4',
          datetime: '2026-11-10T08:30:00.000Z',
          cloudCoverPercent: 4.2,
          assets: {
            redUrl: 'https://sentinel-cogs.s3.us-west-2.amazonaws.com/sentinel-s2-l2a-cogs/B04.tif',
            nirUrl: 'https://sentinel-cogs.s3.us-west-2.amazonaws.com/sentinel-s2-l2a-cogs/B08.tif',
          },
        },
        {
          id: 'S2A_STELLENBOSCH_2024Q1',
          datetime: '2024-02-10T08:30:00.000Z',
          cloudCoverPercent: 6.1,
          assets: {
            redUrl: 'https://sentinel-cogs.s3.us-west-2.amazonaws.com/sentinel-s2-l2a-cogs/B04.tif',
            nirUrl: 'https://sentinel-cogs.s3.us-west-2.amazonaws.com/sentinel-s2-l2a-cogs/B08.tif',
          },
        },
      ],
    });

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      assert.ok(url.includes('/cog/statistics'));
      return new Response(
        JSON.stringify({ b1: { mean: 0.612, min: 0.24, max: 0.84 } }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    };

    const worker = new FarmNdviWorker({
      stacService,
      titilerUrl: 'https://titiler.example.test',
      fetchImpl: mockFetch,
      now: () => fixedNow,
    });

    const series = await worker.computeThreeYearSeries(
      'C06700000000041200002',
      [18.912, -33.918, 18.919, -33.913],
    );

    assert.equal(series.yearsCovered, 3);
    assert.equal(series.points.length, 12);
    assert.equal(series.dataAvailability, 'partial');
    assert.equal(series.averageNdvi, 0.612);
  });

  it('fails closed with unavailable status when TiTiler is not configured', async () => {
    const stacService = new NdviStacService({
      search: async () => [],
    });
    const worker = new FarmNdviWorker({
      stacService,
      titilerUrl: '',
    });

    const series = await worker.computeThreeYearSeries(
      'C06700000000041200002',
      [18.912, -33.918, 18.919, -33.913],
    );

    assert.equal(series.dataAvailability, 'unavailable');
    assert.equal(series.averageNdvi, null);
    assert.equal(series.trend, 'unavailable');
    assert.ok(series.unavailableReason);
  });
});

describe('Geodesic CapeNature WUI Distance & Spatial DWS Catchments', () => {
  it('computes real geodesic wuiDistanceMeters against CapeNature polygons and keeps null fallback when absent', async () => {
    const ingestion = new ProvincialIngestionService({ persistToSql: false });
    const protectedAreas = ingestion.getProtectedAreas();

    // Inside Jonkershoek Nature Reserve -> 0m
    const insideDistance = computeWuiDistanceMeters([18.95, -33.95], protectedAreas);
    assert.equal(insideDistance, 0);

    // Just outside Jonkershoek Nature Reserve (Helshoogte Pass) -> positive meters
    const outsideDistance = computeWuiDistanceMeters([18.915, -33.915], protectedAreas);
    assert.ok(outsideDistance !== null && outsideDistance > 100 && outsideDistance < 5000);

    // Absent geometry -> fail-closed null
    assert.equal(computeWuiDistanceMeters([18.915, -33.915], []), null);

    // queryWildfireRisk populates wuiDistanceMeters when protectedAreas are supplied
    const wildfireResult = await queryWildfireRisk(
      { parcelSg26: 'C06700000000041200002', coordinates: [18.915, -33.915] },
      {
        fetchImpl: async () =>
          new Response(JSON.stringify({ type: 'FeatureCollection', features: [] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        protectedAreas,
      },
    );
    assert.equal(wildfireResult.wuiDistanceMeters, outsideDistance);
  });

  it('resolves rural Western Cape farms against DWS quaternary catchments and rejects Null Island', () => {
    const ingestion = new ProvincialIngestionService({ persistToSql: false });
    const catchments = ingestion.getCatchments();

    const rural = evaluateRuralCatchmentAndGroundwaterRisk([18.915, -33.915], catchments);
    assert.equal(rural.matched, true);
    assert.equal(rural.quaternaryCode, 'G22E');
    assert.equal(rural.waterManagementArea, 'Berg-Olifants');

    const nullIsland = evaluateRuralCatchmentAndGroundwaterRisk([0, 0], catchments);
    assert.equal(nullIsland.matched, false);
    assert.equal(nullIsland.waterStressTier, 'Unavailable');

    const floodEvalRural = evaluateFloodAndWaterTableRisk(
      'Helshoogte Pass, Stellenbosch',
      240,
      false,
      [18.915, -33.915],
      catchments,
    );
    assert.match(floodEvalRural.catchmentName, /G22E/);
    assert.equal(floodEvalRural.quaternaryCode, 'G22E');

    // Urban Cape Flats behavior preserved
    const floodEvalUrban = evaluateFloodAndWaterTableRisk('Philippi', 10, false);
    assert.equal(floodEvalUrban.catchmentName, 'Cape Flats Aquifer & Lotus River Basin');
  });
});

describe('/api/agriculture/* Authorization, Tenant Isolation, PII Scrubbing & Sealed PDF', () => {
  it('enforces tenant isolation, role checks, PII scrubbing, and verifiable SHA-256 PDF sealing', async () => {
    const ingestionService = new ProvincialIngestionService({
      persistToSql: false,
      fetchImpl: async () => new Response('Offline', { status: 503 }),
    });
    const ndviWorker = new FarmNdviWorker({
      stacService: new NdviStacService({ search: async () => [] }),
      titilerUrl: '',
    });
    const complianceStore = new AgricultureComplianceStore();
    const sealStore = createInMemorySealStore();

    // Test auth middleware reading test headers to simulate verified Firebase ID token claims
    const mockAuth = (req: Request, res: Response, next: NextFunction) => {
      const uid = req.headers['x-test-uid'];
      const tenantId = req.headers['x-test-tenant'];
      const role = req.headers['x-test-role'];
      if (typeof uid !== 'string' || typeof role !== 'string') {
        res.status(401).json({ error: 'Unauthenticated' });
        return;
      }
      (req as AuthedRequest).auth = {
        decodedToken: { uid } as never,
        identity: {
          uid,
          email: `${uid}@test.local`,
          role: role as 'super_admin' | 'tenant_admin' | 'standard_user',
          tenantId: typeof tenantId === 'string' ? tenantId : null,
          isSuperAdmin: role === 'super_admin',
        },
      };
      next();
    };

    const router = createAgricultureRouter(mockAuth, {
      ingestionService,
      ndviWorker,
      complianceStore,
      sealStore,
      mintAzureSasUrl: async ({ blobPath }) => ({
        uploadUrl: `https://capewisefddev.blob.core.windows.net/app-uploads/${blobPath}?sig=mock`,
        expiresAt: '2026-12-29T12:00:00.000Z',
      }),
    });

    await withTestServer(router, async (baseUrl) => {
      const tenantAHeaders = {
        'content-type': 'application/json',
        'x-test-uid': 'broker-a',
        'x-test-tenant': 'tenant-winelands-a',
        'x-test-role': 'standard_user',
      };
      const tenantBHeaders = {
        'content-type': 'application/json',
        'x-test-uid': 'broker-b',
        'x-test-tenant': 'tenant-winelands-b',
        'x-test-role': 'standard_user',
      };
      const adminHeaders = {
        'content-type': 'application/json',
        'x-test-uid': 'admin-a',
        'x-test-tenant': 'tenant-winelands-a',
        'x-test-role': 'tenant_admin',
      };

      // 1. Unauthenticated request rejected with 401
      const unauthRes = await fetch(`${baseUrl}/api/agriculture/farms`);
      assert.equal(unauthRes.status, 401);

      // 2. Search farms by PRCL_KEY / RD_name
      const searchRes = await fetch(
        `${baseUrl}/api/agriculture/farms?q=STELLENBOSCH`,
        { headers: tenantAHeaders },
      );
      assert.equal(searchRes.status, 200);
      const searchJson = (await searchRes.json()) as { farms: Array<{ prclKey: string }> };
      assert.ok(searchJson.farms.length >= 2);
      const targetPrclKey = 'C06700000000041200002';

      // 3. Tenant A attaches SALA evidence document
      const sasRes = await fetch(
        `${baseUrl}/api/agriculture/compliance/${targetPrclKey}/evidence/sas`,
        {
          method: 'POST',
          headers: tenantAHeaders,
          body: JSON.stringify({
            fileName: 'sala-consent-412.pdf',
            contentType: 'application/pdf',
            sizeBytes: 18432,
            category: 'sala_consent',
          }),
        },
      );
      assert.equal(sasRes.status, 201);
      const sasJson = (await sasRes.json()) as { blobPath: string };
      assert.ok(sasJson.blobPath.includes('tenants/tenant-winelands-a/agriculture/'));

      // 4. Cross-tenant access blocked (403) and Tenant B sees zero Tenant A files
      const crossTenantRes = await fetch(
        `${baseUrl}/api/agriculture/compliance/${targetPrclKey}/evidence?tenantId=tenant-winelands-a`,
        { headers: tenantBHeaders },
      );
      assert.equal(crossTenantRes.status, 403);

      const tenantBEvidenceRes = await fetch(
        `${baseUrl}/api/agriculture/compliance/${targetPrclKey}/evidence`,
        { headers: tenantBHeaders },
      );
      assert.equal(tenantBEvidenceRes.status, 200);
      const tenantBEvidence = (await tenantBEvidenceRes.json()) as { count: number };
      assert.equal(tenantBEvidence.count, 0);

      // 5. Role check: standard_user blocked from ingestion sync; tenant_admin allowed
      const standardSyncRes = await fetch(`${baseUrl}/api/agriculture/ingestion/sync`, {
        method: 'POST',
        headers: tenantAHeaders,
        body: JSON.stringify({ feedId: 'wcg-farm-cadastre' }),
      });
      assert.equal(standardSyncRes.status, 403);

      const adminSyncRes = await fetch(`${baseUrl}/api/agriculture/ingestion/sync`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ feedId: 'wcg-farm-cadastre' }),
      });
      assert.equal(adminSyncRes.status, 200);

      // 6. PII scrubbed before LLM summarization
      const summaryRes = await fetch(`${baseUrl}/api/agriculture/summary`, {
        method: 'POST',
        headers: tenantAHeaders,
        body: JSON.stringify({
          prclKey: targetPrclKey,
          ownerName: 'Johannes van der Merwe',
          ownerEmail: 'johannes@estate.co.za',
          ownerPhone: '+27 82 555 0199',
        }),
      });
      assert.equal(summaryRes.status, 200);
      const summaryJson = (await summaryRes.json()) as {
        scrubbedPayload: Record<string, unknown>;
      };
      assert.equal(summaryJson.scrubbedPayload.ownerName, undefined);
      assert.equal(summaryJson.scrubbedPayload.ownerEmail, undefined);
      assert.equal(summaryJson.scrubbedPayload.ownerPhone, undefined);

      // 7. Export sealed multi-page A4 PDF dossier & verify SHA-256 artifact seal
      const exportRes = await fetch(`${baseUrl}/api/agriculture/dossier/export`, {
        method: 'POST',
        headers: tenantAHeaders,
        body: JSON.stringify({
          prclKey: targetPrclKey,
          dealId: 'deal-5509',
          brokerNotes: 'Priority Winelands vineyard acquisition screening.',
        }),
      });
      assert.equal(exportRes.status, 200);
      const exportJson = (await exportRes.json()) as {
        pageCount: number;
        shortCode: string;
        sealId: string;
        pdfBinarySha256: string;
        pdfBase64: string;
      };
      assert.ok(exportJson.pageCount >= 2, 'Agricultural dossier must be multi-page');
      assert.match(exportJson.shortCode, /^CW-[0-9A-F]{8}$/);
      assert.equal(exportJson.pdfBinarySha256.length, 64);

      const pdfBytes = Buffer.from(exportJson.pdfBase64, 'base64');
      assert.equal(pdfBytes.subarray(0, 5).toString('ascii'), '%PDF-');

      const storedSeal = await sealStore.getSealByShortCode(exportJson.shortCode);
      assert.ok(storedSeal, 'Seal must be persisted in ReportSealStore for /verify');
      assert.equal(storedSeal.reportType, 'agricultural_due_diligence_dossier');
      assert.equal(storedSeal.pdfBinarySha256, exportJson.pdfBinarySha256);
    });
  });
});
