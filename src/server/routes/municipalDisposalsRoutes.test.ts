/**
 * ============================================================
 * FILE: src/server/routes/municipalDisposalsRoutes.test.ts
 * PURPOSE:
 *   Integration tests for GET /api/disposals,
 *   GET /api/disposals/:id/underwriting, and
 *   POST /api/disposals/:id/bid-brief/seal.
 *
 * RESPONSIBILITIES:
 *   - Verify fail-closed HTTP 401 when unauthenticated
 *   - Verify tenant isolation derives tenantId strictly from req.auth
 *   - Verify cadastre join (MATCHED vs UNMATCHED_CADASTRE), Null-Island
 *     rejection, MyCiTi/parking/UDZ spatial joins, DevelopmentRightsService,
 *     and coctFY2025() tariff delegation
 *   - Verify COCT_COMMERCIAL_CLEARANCE_APPROVED commercial derivative gate
 *   - Verify cryptographic sealing via ReportSealEngine + ReportSealStore
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import type { Firestore } from 'firebase-admin/firestore';
import { createRequireAuth } from '../authGuard.ts';
import type { ReportSealRecord } from '../../services/reports/types.ts';
import type { ReportSealStore } from '../../services/reports/ReportSealStore.ts';
import {
  DISPOSAL_UPSTREAMS,
  resetMunicipalDisposalsCacheForTest,
  createMunicipalDisposalsListHandler,
  createMunicipalDisposalUnderwritingHandler,
  createMunicipalDisposalSealHandler,
  type MunicipalDisposalsDependencies,
} from './municipalDisposalsRoutes.ts';
import type {
  DisposalUnderwritingDetailResponse,
  MatrBidBriefSealResponse,
  MunicipalDisposalsResponse,
} from '../../types/disposals.ts';

const FIXED_DATE = new Date('2026-12-29T10:00:00.000Z');

// Valid Cape Town parcel polygon in Woodstock (inside Salt River/Woodstock UDZ)
const WOODSTOCK_PARCEL_RING = [
  [18.445, -33.927],
  [18.4455, -33.927],
  [18.4455, -33.9274],
  [18.445, -33.9274],
  [18.445, -33.927],
];

// PT2 parking zone polygon covering Woodstock parcel
const PT2_ZONE_RING = [
  [18.44, -33.92],
  [18.45, -33.92],
  [18.45, -33.93],
  [18.44, -33.93],
  [18.44, -33.92],
];

function createMockFetch(): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString();

    // 1. Property Disposals non-spatial table
    if (url.includes('Property_Disposals')) {
      return new Response(
        JSON.stringify({
          features: [
            {
              attributes: {
                OBJECTID: 1,
                ERF_NO: '14820',
                SUBURB: 'WOODSTOCK',
                DISPOSAL_METHOD: 'Public Tender',
                RESERVE_PRICE_ZAR: 5000000,
                TENDER_REF: 'T-2026-041',
                ADDRESS: '42 Victoria Road, Woodstock',
                EXTENT_SQM: 1000,
              },
            },
            {
              attributes: {
                OBJECTID: 2,
                ERF_NO: '999999',
                SUBURB: 'PAROW',
                DISPOSAL_METHOD: 'Public Auction',
                RESERVE_PRICE_ZAR: 1800000,
                TENDER_REF: 'A-2026-019',
              },
            },
            {
              attributes: {
                OBJECTID: 3,
                ERF_NO: '77777',
                SUBURB: 'BELLVILLE',
                DISPOSAL_METHOD: 'Direct Negotiation',
                RESERVE_PRICE_ZAR: 950000,
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    // 2. Cadastre Land Parcels (ArcGIS f=json format)
    if (url.includes('Land_Parcels') || url.includes('/Property/FeatureServer')) {
      return new Response(
        JSON.stringify({
          features: [
            {
              attributes: {
                OBJECTID: 501,
                PRTY_NMBR: '14820',
                OFC_SBRB_NAME: 'WOODSTOCK',
                ADR_NO: '42',
                STR_NAME: 'Victoria Road',
                ZONING: 'MU2',
                Shape__Area: 1000,
              },
              geometry: { rings: [WOODSTOCK_PARCEL_RING] },
            },
            // Null Island parcel for ERF 77777 — must be rejected fail-closed!
            {
              attributes: {
                OBJECTID: 502,
                PRTY_NMBR: '77777',
                OFC_SBRB_NAME: 'BELLVILLE',
                ZONING: 'GR4',
                Shape__Area: 800,
              },
              geometry: { x: 0, y: 0 },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    // 3. MyCiTi stations (ArcGIS f=json format)
    if (url.startsWith(DISPOSAL_UPSTREAMS.mycitiStations)) {
      return new Response(
        JSON.stringify({
          features: [
            {
              attributes: { STOP_NAME: 'Woodstock MyCiTi Stop' },
              geometry: { x: 18.4465, y: -33.9272 },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    // 4. Parking zones (ArcGIS f=json format)
    if (url.startsWith(DISPOSAL_UPSTREAMS.parkingZones)) {
      return new Response(
        JSON.stringify({
          features: [
            {
              attributes: { ZONE_NAME: 'PT2 Transit Area', TARIFF_TIER: 'PT2' },
              geometry: { rings: [PT2_ZONE_RING] },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    return new Response(JSON.stringify({ type: 'FeatureCollection', features: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;
}

async function withServer(
  deps: MunicipalDisposalsDependencies,
  run: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const app = express();
  app.use(express.json({ limit: '5mb' }));

  const limiter = rateLimit({
    windowMs: 60_000,
    max: 1000,
    standardHeaders: true,
    legacyHeaders: false,
  });

  const requireAuth = createRequireAuth({
    verifyToken: async (token: string) => {
      if (token === 'valid-tenant-a') {
        return {
          uid: 'uid-alice',
          tenantId: 'tenant-alpha',
          role: 'analyst',
        } as unknown as import('firebase-admin/auth').DecodedIdToken;
      }
      if (token === 'valid-tenant-b') {
        return {
          uid: 'uid-bob',
          tenantId: 'tenant-beta',
          role: 'analyst',
        } as unknown as import('firebase-admin/auth').DecodedIdToken;
      }
      throw new Error('Invalid token');
    },
    resolveIdentity: async (decoded) => ({
      uid: decoded.uid,
      email: `${decoded.uid}@capewise.test`,
      role: 'analyst',
      tenantId: String((decoded as Record<string, unknown>).tenantId ?? ''),
      isSuperAdmin: false,
      roles: ['analyst'],
      workspaceRole: 'admin',
    }),
  });

  app.get('/api/disposals', limiter, requireAuth, createMunicipalDisposalsListHandler(deps));
  app.get(
    '/api/disposals/:id/underwriting',
    limiter,
    requireAuth,
    createMunicipalDisposalUnderwritingHandler(deps),
  );
  app.post(
    '/api/disposals/:id/bid-brief/seal',
    limiter,
    requireAuth,
    createMunicipalDisposalSealHandler(deps),
  );

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    await run(baseUrl);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  }
}

afterEach(() => {
  resetMunicipalDisposalsCacheForTest();
});

describe('Municipal Disposals API routes', () => {
  it('enforces HTTP 401 when unauthenticated', async () => {
    const deps: MunicipalDisposalsDependencies = {
      getDb: () => ({} as Firestore),
      fetchImpl: createMockFetch(),
      now: () => FIXED_DATE,
    };

    await withServer(deps, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/disposals`);
      assert.equal(res.status, 401);

      const detailRes = await fetch(`${baseUrl}/api/disposals/disposal-1/underwriting`);
      assert.equal(detailRes.status, 401);

      const sealRes = await fetch(`${baseUrl}/api/disposals/disposal-1/bid-brief/seal`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(sealRes.status, 401);
    });
  });

  it('joins cadastre, MyCiTi, parking, UDZ, and development rights while failing closed on unmatched & Null-Island rows', async () => {
    const deps: MunicipalDisposalsDependencies = {
      getDb: () => ({} as Firestore),
      fetchImpl: createMockFetch(),
      now: () => FIXED_DATE,
      isCommercialClearanceApproved: () => false,
    };

    await withServer(deps, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/disposals?tenantId=spoofed-tenant`, {
        headers: { Authorization: 'Bearer valid-tenant-a' },
      });
      assert.equal(res.status, 200);
      const body = (await res.json()) as MunicipalDisposalsResponse;

      // Tenant isolation: provenance.tenantId must come strictly from req.auth
      assert.equal(body.provenance.tenantId, 'tenant-alpha');
      assert.equal(body.commercialClearance.approved, false);
      assert.equal(body.commercialClearance.status, 'gated');

      // 3 total rows: 1 matched (Woodstock 14820), 2 unmatched (Parow 999999 + Null Island Bellville 77777)
      assert.equal(body.summary.totalRecords, 3);
      assert.equal(body.summary.matchedCount, 1);
      assert.equal(body.summary.unmatchedCount, 2);
      assert.equal(body.geojson.features.length, 1);

      const matched = body.items.find((i) => i.erfNumber === '14820');
      assert.ok(matched, 'Matched Woodstock erf 14820 must be returned');
      assert.equal(matched.cadastreMatchStatus, 'MATCHED');
      assert.ok(matched.geometry !== null);
      assert.ok(matched.centroid !== null);
      assert.equal(matched.zoningCode, 'MU2');
      assert.ok(
        (matched.underwriting.maxGfaSqm ?? 0) > 0,
        'Must compute maxGfaSqm via DevelopmentRightsService',
      );
      assert.ok(
        (matched.underwriting.reservePricePerBulkSqmZar ?? 0) > 0,
        'Must compute reservePricePerBulkSqmZar',
      );
      assert.ok(
        (matched.underwriting.ratesEstimate?.monthlyPropertyRatesZar ?? 0) > 0,
        'Must compute monthly rates via coctFY2025()',
      );
      assert.equal(matched.spatialContext.parkingZone, 'PT2');
      assert.ok(
        matched.spatialContext.nearestTransitDistanceM !== null &&
          matched.spatialContext.nearestTransitDistanceM < 500,
        'Must compute nearest MyCiTi stop distance',
      );
      assert.ok(matched.spatialContext.udz !== null, 'Must evaluate UDZ eligibility');

      // Unmatched row fails closed
      const unmatched = body.items.find((i) => i.erfNumber === '999999');
      assert.ok(unmatched);
      assert.equal(unmatched.cadastreMatchStatus, 'UNMATCHED_CADASTRE');
      assert.equal(unmatched.geometry, null);
      assert.equal(unmatched.centroid, null);
      assert.equal(unmatched.underwriting.maxGfaSqm, null);
      assert.equal(unmatched.underwriting.reservePricePerBulkSqmZar, null);

      // Null-Island row also fails closed as UNMATCHED_CADASTRE
      const nullIslandRow = body.items.find((i) => i.erfNumber === '77777');
      assert.ok(nullIslandRow);
      assert.equal(nullIslandRow.cadastreMatchStatus, 'UNMATCHED_CADASTRE');
      assert.equal(nullIslandRow.geometry, null);
      assert.equal(nullIslandRow.centroid, null);

      // Detail endpoint for matched item
      const detailRes = await fetch(
        `${baseUrl}/api/disposals/${encodeURIComponent(matched.id)}/underwriting`,
        { headers: { Authorization: 'Bearer valid-tenant-b' } },
      );
      assert.equal(detailRes.status, 200);
      const detail = (await detailRes.json()) as DisposalUnderwritingDetailResponse;
      assert.equal(detail.item.id, matched.id);
      assert.equal(detail.provenance.tenantId, 'tenant-beta');
      assert.ok(detail.feature !== null);

      // Unknown id returns 404
      const missingRes = await fetch(`${baseUrl}/api/disposals/does-not-exist/underwriting`, {
        headers: { Authorization: 'Bearer valid-tenant-a' },
      });
      assert.equal(missingRes.status, 404);
    });
  });

  it('seals a valid MATR bid brief PDF artifact via ReportSealEngine and rejects Null Island or invalid PDFs', async () => {
    const savedSeals: ReportSealRecord[] = [];
    const deps: MunicipalDisposalsDependencies = {
      getDb: () => ({} as Firestore),
      fetchImpl: createMockFetch(),
      now: () => FIXED_DATE,
      isCommercialClearanceApproved: () => true,
      sealStoreFactory: () =>
        ({
          saveSeal: async (record: ReportSealRecord) => {
            savedSeals.push(record);
          },
        }) as unknown as ReportSealStore,
    };

    await withServer(deps, async (baseUrl) => {
      const samplePdfBase64 = Buffer.from('%PDF-1.7\n%CapeWise MATR Test\n%%EOF').toString(
        'base64',
      );

      // Reject Null Island [0, 0]
      const badCoordRes = await fetch(`${baseUrl}/api/disposals/disposal-1/bid-brief/seal`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer valid-tenant-a',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          erfNumber: '14820',
          allotmentArea: 'WOODSTOCK',
          zoningCode: 'MU2',
          valuationZar: 5000000,
          coordinates: [0, 0],
          pdfBase64: samplePdfBase64,
        }),
      });
      assert.equal(badCoordRes.status, 400);

      // Reject non-PDF bytes
      const badPdfRes = await fetch(`${baseUrl}/api/disposals/disposal-1/bid-brief/seal`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer valid-tenant-a',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          erfNumber: '14820',
          allotmentArea: 'WOODSTOCK',
          zoningCode: 'MU2',
          valuationZar: 5000000,
          coordinates: [18.4452, -33.9272],
          pdfBase64: Buffer.from('NOT-A-PDF').toString('base64'),
        }),
      });
      assert.equal(badPdfRes.status, 400);

      // Valid seal request
      const okRes = await fetch(`${baseUrl}/api/disposals/disposal-1/bid-brief/seal`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer valid-tenant-a',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          erfNumber: '14820',
          allotmentArea: 'WOODSTOCK',
          zoningCode: 'MU2',
          valuationZar: 5000000,
          coordinates: [18.4452, -33.9272],
          pdfBase64: samplePdfBase64,
        }),
      });
      assert.equal(okRes.status, 200);
      const sealed = (await okRes.json()) as MatrBidBriefSealResponse;
      assert.equal(sealed.status, 'sealed');
      assert.ok(sealed.shortCode.startsWith('CW-'));
      assert.equal(sealed.verificationPath, `/verify/${sealed.shortCode}`);
      assert.equal(sealed.pdfBinarySha256.length, 64);
      assert.equal(sealed.commercialClearance.approved, true);
      assert.equal(sealed.commercialClearance.status, 'approved');

      assert.equal(savedSeals.length, 1);
      assert.equal(savedSeals[0].reportType, 'matr_bid_brief');
      assert.equal(savedSeals[0].tenantId, 'tenant-alpha');
      assert.equal(savedSeals[0].generatedByUserId, 'uid-alice');
      assert.equal(savedSeals[0].shortCode, sealed.shortCode);
    });
  });
});
