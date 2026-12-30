/**
 * ============================================================
 * FILE: scripts/commercial-e2e-flow.test.ts
 * PURPOSE:
 *   End-to-end unit and contract tests for live City of Cape Town erf lookup,
 *   PayFast checkout & webhook signature verification, sealed PDF generation,
 *   Azure Blob Storage upload/download, cryptographic seal verification,
 *   concierge fulfillment, and mounted commercial return/recovery routes.
 *
 * RUN:
 *   npx tsx --test scripts/commercial-e2e-flow.test.ts
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  lookupLiveCoctErf,
  CoctCadastreUnavailableError,
} from '../src/server/commercial/coctErfLookupService.ts';
import {
  AzureArtifactBlobStore,
  fulfillAndStoreSealedDossier,
  fetchVerifiedSealedPdf,
  type ArtifactBlobStore,
  type ArtifactBlobMetadata,
  type AzureArtifactStorageBlobModuleLike,
} from '../src/server/commercial/commercialArtifactService.ts';
import {
  PayFastPaymentProvider,
  PaymentGatewayService,
  resolvePaymentProvider,
} from '../src/services/commercial/PaymentGatewayService.ts';
import { ReportSealStore } from '../src/services/reports/ReportSealStore.ts';

const REPO_ROOT = join(new URL(import.meta.url).pathname, '..', '..');

function createInMemorySealDb() {
  const docs = new Map<string, Record<string, any>>();
  return {
    docs,
    collection: (colName: string) => ({
      doc: (id: string) => ({
        set: async (data: Record<string, any>) => {
          docs.set(`${colName}/${id}`, data);
        },
        get: async () => {
          const val = docs.get(`${colName}/${id}`);
          return { exists: !!val, data: () => val };
        },
      }),
      where: (field: string, op: string, val: any) => ({
        limit: (_n: number) => ({
          get: async () => {
            const matched = [...docs.entries()]
              .filter(([k, d]) => k.startsWith(`${colName}/`) && op === '==' && d[field] === val)
              .map(([k, d]) => ({ id: k.split('/')[1], data: () => d }));
            return { empty: matched.length === 0, docs: matched };
          },
        }),
      }),
    }),
    runTransaction: async <T>(fn: (tx: any) => Promise<T>): Promise<T> => {
      const tx = {
        get: async (docRef: any) => docRef.get(),
        set: async (docRef: any, data: any) => docRef.set(data),
      };
      return fn(tx);
    },
  };
}

function createInMemoryBlobStore(): ArtifactBlobStore & { blobs: Map<string, { bytes: Buffer; metadata: ArtifactBlobMetadata }> } {
  const blobs = new Map<string, { bytes: Buffer; metadata: ArtifactBlobMetadata }>();
  return {
    blobs,
    async uploadPdf(sealId: string, pdfBytes: Uint8Array, metadata: ArtifactBlobMetadata): Promise<string> {
      const key = `commercial-dossiers/${sealId.toLowerCase()}.pdf`;
      blobs.set(key, { bytes: Buffer.from(pdfBytes), metadata });
      return key;
    },
    async downloadPdf(sealId: string): Promise<Buffer | null> {
      const key = `commercial-dossiers/${sealId.toLowerCase()}.pdf`;
      return blobs.get(key)?.bytes ?? null;
    },
  };
}

describe('1. Live CoCT Cadastre Erf Lookup & Suburb Disambiguation', () => {
  test('resolves a real City of Cape Town erf with zoning enrichment and EPSG:4326 centroid', async () => {
    const mockFetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/Property/FeatureServer/0/query')) {
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                geometry: {
                  type: 'Polygon',
                  coordinates: [
                    [
                      [18.46, -33.98],
                      [18.462, -33.98],
                      [18.462, -33.982],
                      [18.46, -33.982],
                      [18.46, -33.98],
                    ],
                  ],
                },
                properties: {
                  OBJECTID: 99123,
                  SG26_CODE: 'C01600070005544300000',
                  SL_LAND_PRCL_KEY: 'LPK-55443',
                  PRTY_NMBR: '55443',
                  OFC_SBRB_NAME: 'CLAREMONT',
                  ADR_NO: '12',
                  STR_NAME: 'GROVE',
                  LU_STR_NAME_TYPE: 'AVENUE',
                  Shape__Area: 812.4,
                  ZONING: '',
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/Zoning/FeatureServer/0/query')) {
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                properties: {
                  SL_LAND_PRCL_KEY: 'LPK-55443',
                  INT_ZONE_CODE: 'GR2',
                  INT_ZONE_DESC: 'General Residential Subzone GR2',
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch;

    const result = await lookupLiveCoctErf('55443', undefined, { fetchFn: mockFetch });
    assert.equal(result.status, 'found');
    if (result.status !== 'found') return;
    assert.equal(result.parcel.erfNumber, '55443');
    assert.equal(result.parcel.suburb, 'CLAREMONT');
    assert.equal(result.parcel.sg26Code, 'C01600070005544300000');
    assert.equal(result.parcel.extentM2, 812);
    assert.equal(result.parcel.zoning, 'GR2');
    assert.equal(result.parcel.address, '12 GROVE AVENUE, CLAREMONT');
    assert.ok(result.parcel.coordinates);
    assert.ok(result.parcel.coordinates[0] > 18 && result.parcel.coordinates[1] < -33);
  });

  test('returns ambiguous status with sorted suburbs when multiple suburbs match', async () => {
    const mockFetch = (async () =>
      new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            { properties: { PRTY_NMBR: '1029', OFC_SBRB_NAME: 'SEA POINT' }, geometry: null },
            { properties: { PRTY_NMBR: '1029', OFC_SBRB_NAME: 'CAMPS BAY' }, geometry: null },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    const result = await lookupLiveCoctErf('1029', undefined, { fetchFn: mockFetch });
    assert.equal(result.status, 'ambiguous');
    if (result.status !== 'ambiguous') return;
    assert.deepEqual(result.suburbs, ['CAMPS BAY', 'SEA POINT']);
  });

  test('fails closed with CoctCadastreUnavailableError on upstream outage (never falls back to demo fixtures)', async () => {
    const mockFetch = (async () => new Response('Service Unavailable', { status: 503 })) as typeof fetch;

    await assert.rejects(
      () => lookupLiveCoctErf('1029', 'CAMPS BAY', { fetchFn: mockFetch }),
      (err: any) => err instanceof CoctCadastreUnavailableError && err.code === 'COCT_CADASTRE_UNAVAILABLE'
    );
  });

  test('pushes suburb filter to ArcGIS SQL with escaping and resultRecordCount=5', async () => {
    const capturedUrls: URL[] = [];
    const mockFetch = (async (input: RequestInfo | URL) => {
      const parsed = new URL(String(input));
      capturedUrls.push(parsed);
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              geometry: {
                type: 'Point',
                coordinates: [18.4233, -33.9188],
              },
              properties: {
                OBJECTID: 4410,
                SG26_CODE: 'C01600070000102900000',
                SL_LAND_PRCL_KEY: 'LPK-1029',
                PRTY_NMBR: '1029',
                OFC_SBRB_NAME: "O'CONNOR RIDGE",
                ZONING: 'SR1',
                Shape__Area: 640,
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    const result = await lookupLiveCoctErf('1029', "O'Connor Ridge", { fetchFn: mockFetch });
    assert.equal(result.status, 'found');
    assert.equal(capturedUrls.length, 1, 'suburb-filtered lookup with ZONING present should issue 1 request');

    const params = capturedUrls[0].searchParams;
    assert.equal(
      params.get('where'),
      "PRTY_NMBR = '1029' AND (UPPER(OFC_SBRB_NAME) = 'O''CONNOR RIDGE' OR UPPER(ALT_NAME) = 'O''CONNOR RIDGE')"
    );
    assert.equal(params.get('resultRecordCount'), '5');
    assert.equal(params.get('returnGeometry'), 'true');

    // Empty result on a suburb-filtered query returns not_found_in_suburb
    const emptyFetch = (async () =>
      new Response(JSON.stringify({ type: 'FeatureCollection', features: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;
    const missingInSuburb = await lookupLiveCoctErf('1029', 'CAMPS BAY', { fetchFn: emptyFetch });
    assert.equal(missingInSuburb.status, 'not_found_in_suburb');
  });

  test('requests returnGeometry=false on un-suburbed ambiguous lookup without a second request', async () => {
    const capturedUrls: URL[] = [];
    const mockFetch = (async (input: RequestInfo | URL) => {
      capturedUrls.push(new URL(String(input)));
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            { properties: { OBJECTID: 1, PRTY_NMBR: '1029', OFC_SBRB_NAME: 'SEA POINT' }, geometry: null },
            { properties: { OBJECTID: 2, PRTY_NMBR: '1029', OFC_SBRB_NAME: 'CAMPS BAY' }, geometry: null },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    const result = await lookupLiveCoctErf('1029', undefined, { fetchFn: mockFetch });
    assert.equal(result.status, 'ambiguous');
    if (result.status !== 'ambiguous') return;
    assert.deepEqual(result.suburbs, ['CAMPS BAY', 'SEA POINT']);
    assert.equal(capturedUrls.length, 1, 'ambiguous lookup must not issue a second upstream request');
    assert.equal(capturedUrls[0].searchParams.get('returnGeometry'), 'false');
    assert.equal(capturedUrls[0].searchParams.get('resultRecordCount'), '50');
  });

  test('runs geometry and zoning fetches concurrently via Promise.all for un-suburbed single match with SL_LAND_PRCL_KEY', async () => {
    const capturedUrls: URL[] = [];
    let enrichmentInFlight = 0;
    let maxEnrichmentConcurrency = 0;

    let releaseGeometry!: () => void;
    let releaseZoning!: () => void;
    const geometryGate = new Promise<void>((resolve) => {
      releaseGeometry = resolve;
    });
    const zoningGate = new Promise<void>((resolve) => {
      releaseZoning = resolve;
    });

    const mockFetch = (async (input: RequestInfo | URL) => {
      const parsed = new URL(String(input));
      capturedUrls.push(parsed);
      const where = parsed.searchParams.get('where') || '';

      if (parsed.pathname.includes('/Property/FeatureServer/0/query') && where.startsWith('PRTY_NMBR')) {
        assert.equal(parsed.searchParams.get('returnGeometry'), 'false');
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                geometry: null,
                properties: {
                  OBJECTID: 77889,
                  SG26_CODE: 'C01600070007788900000',
                  SL_LAND_PRCL_KEY: 'LPK-77889',
                  PRTY_NMBR: '77889',
                  OFC_SBRB_NAME: 'RONDEBOSCH',
                  ZONING: '',
                  Shape__Area: 520,
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (parsed.pathname.includes('/Property/FeatureServer/0/query') && where === 'OBJECTID = 77889') {
        assert.equal(parsed.searchParams.get('returnGeometry'), 'true');
        assert.equal(parsed.searchParams.get('resultRecordCount'), '1');
        enrichmentInFlight += 1;
        maxEnrichmentConcurrency = Math.max(maxEnrichmentConcurrency, enrichmentInFlight);
        if (enrichmentInFlight === 2) {
          releaseGeometry();
          releaseZoning();
        }
        await geometryGate;
        enrichmentInFlight -= 1;
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                geometry: {
                  type: 'Polygon',
                  coordinates: [
                    [
                      [18.47, -33.96],
                      [18.472, -33.96],
                      [18.472, -33.962],
                      [18.47, -33.962],
                      [18.47, -33.96],
                    ],
                  ],
                },
                properties: { OBJECTID: 77889 },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (parsed.pathname.includes('/Zoning/FeatureServer/0/query')) {
        assert.equal(where, "SL_LAND_PRCL_KEY = 'LPK-77889'");
        enrichmentInFlight += 1;
        maxEnrichmentConcurrency = Math.max(maxEnrichmentConcurrency, enrichmentInFlight);
        if (enrichmentInFlight === 2) {
          releaseGeometry();
          releaseZoning();
        }
        await zoningGate;
        enrichmentInFlight -= 1;
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [{ type: 'Feature', properties: { INT_ZONE_CODE: 'SR1' } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response('{}', { status: 404 });
    }) as typeof fetch;

    const result = await lookupLiveCoctErf('77889', undefined, { fetchFn: mockFetch, timeoutMs: 2000 });
    assert.equal(result.status, 'found');
    if (result.status !== 'found') return;
    assert.equal(maxEnrichmentConcurrency, 2, 'geometry and zoning enrichment must run concurrently');
    assert.equal(result.parcel.zoning, 'SR1');
    assert.ok(result.parcel.coordinates);
    assert.equal(capturedUrls.length, 3);
  });

  test('falls back to centroid point-intersection zoning query when SL_LAND_PRCL_KEY is absent', async () => {
    const capturedUrls: URL[] = [];
    const mockFetch = (async (input: RequestInfo | URL) => {
      const parsed = new URL(String(input));
      capturedUrls.push(parsed);
      const where = parsed.searchParams.get('where') || '';

      if (parsed.pathname.includes('/Property/FeatureServer/0/query') && where.startsWith('PRTY_NMBR')) {
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                geometry: null,
                properties: {
                  OBJECTID: 33210,
                  SG26_CODE: 'C01600070003321000000',
                  PRTY_NMBR: '33210',
                  OFC_SBRB_NAME: 'NEWLANDS',
                  ZONING: '',
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (parsed.pathname.includes('/Property/FeatureServer/0/query') && where === 'OBJECTID = 33210') {
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                geometry: { type: 'Point', coordinates: [18.4567, -33.9755] },
                properties: { OBJECTID: 33210 },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (parsed.pathname.includes('/Zoning/FeatureServer/0/query')) {
        assert.equal(parsed.searchParams.get('geometryType'), 'esriGeometryPoint');
        assert.equal(parsed.searchParams.get('spatialRel'), 'esriSpatialRelIntersects');
        assert.equal(parsed.searchParams.get('inSR'), '4326');
        const geom = JSON.parse(parsed.searchParams.get('geometry') || '{}');
        assert.equal(geom.x, 18.4567);
        assert.equal(geom.y, -33.9755);
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [{ type: 'Feature', properties: { INT_ZONE_CODE: 'GB1' } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response('{}', { status: 404 });
    }) as typeof fetch;

    const result = await lookupLiveCoctErf('33210', undefined, { fetchFn: mockFetch });
    assert.equal(result.status, 'found');
    if (result.status !== 'found') return;
    assert.equal(result.parcel.zoning, 'GB1');
    assert.deepEqual(result.parcel.coordinates, [18.4567, -33.9755]);
    assert.equal(capturedUrls.length, 3);
  });

  test('bounds total upstream wait time to a single shared timeoutMs budget', async () => {
    let zoningSignalAborted = false;
    const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/Property/FeatureServer/0/query')) {
        // Consume ~120ms of a 200ms budget
        await new Promise((resolve) => setTimeout(resolve, 120));
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                geometry: { type: 'Point', coordinates: [18.46, -33.98] },
                properties: {
                  OBJECTID: 55100,
                  SL_LAND_PRCL_KEY: 'LPK-55100',
                  PRTY_NMBR: '55100',
                  OFC_SBRB_NAME: 'CLAREMONT',
                  ZONING: '',
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/Zoning/FeatureServer/0/query')) {
        // Simulate a slow upstream zoning service that would otherwise wait 5000ms
        return await new Promise<Response>((resolve, reject) => {
          const signal = init?.signal;
          const timer = setTimeout(() => {
            resolve(
              new Response(
                JSON.stringify({
                  type: 'FeatureCollection',
                  features: [{ type: 'Feature', properties: { INT_ZONE_CODE: 'LATE' } }],
                }),
                { status: 200, headers: { 'Content-Type': 'application/json' } }
              )
            );
          }, 5000);

          const onAbort = () => {
            clearTimeout(timer);
            zoningSignalAborted = true;
            reject(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
          };

          if (signal?.aborted) {
            onAbort();
          } else {
            signal?.addEventListener('abort', onAbort, { once: true });
          }
        });
      }

      return new Response('{}', { status: 404 });
    }) as typeof fetch;

    const startedAt = Date.now();
    const result = await lookupLiveCoctErf('55100', 'CLAREMONT', {
      fetchFn: mockFetch,
      timeoutMs: 220,
    });
    const elapsedMs = Date.now() - startedAt;

    assert.equal(result.status, 'found');
    if (result.status !== 'found') return;
    assert.equal(zoningSignalAborted, true, 'zoning request must abort when shared timeout budget expires');
    assert.equal(result.parcel.zoning, '', 'aborted zoning enrichment degrades to blank zoning');
    assert.ok(elapsedMs < 600, `total elapsed time (${elapsedMs}ms) must stay bounded by shared timeoutMs budget`);
  });
});

describe('2. PayFast Provider Security & Production Guardrails', () => {
  test('never enables MockPaymentProvider when NODE_ENV=production even if MOCK_PAYFAST=true', () => {
    const provider = resolvePaymentProvider({
      NODE_ENV: 'production',
      MOCK_PAYFAST: 'true',
    });
    assert.equal(provider, null);
  });

  test('PayFastPaymentProvider verifies valid ITN MD5 signature and rejects unsigned or tampered payloads', async () => {
    const passphrase = 'production_payfast_passphrase';
    const provider = new PayFastPaymentProvider({
      merchantId: '10000100',
      merchantKey: '46f0cd694581a',
      passphrase,
      isSandbox: false,
    });

    const itnPayload: Record<string, string> = {
      m_payment_id: 'ord_live_001',
      pf_payment_id: '19876543',
      payment_status: 'COMPLETE',
      amount_gross: '199.00',
      email_address: 'buyer@example.com',
      custom_str1: '55443',
      custom_str2: 'CLAREMONT',
      custom_str3: 'TIER_1_FACTUAL',
    };

    const paramString =
      Object.keys(itnPayload)
        .map((k) => `${k}=${encodeURIComponent(itnPayload[k]).replace(/%20/g, '+')}`)
        .join('&') + `&passphrase=${encodeURIComponent(passphrase).replace(/%20/g, '+')}`;
    const validSignature = crypto.createHash('md5').update(paramString).digest('hex');

    assert.equal(
      await provider.verifyWebhook({}, { ...itnPayload, signature: validSignature }),
      true,
      'valid PayFast ITN signature must verify'
    );
    assert.equal(
      await provider.verifyWebhook({}, { ...itnPayload, amount_gross: '1.00', signature: validSignature }),
      false,
      'tampered amount must be rejected'
    );
    assert.equal(
      await provider.verifyWebhook({}, itnPayload),
      false,
      'missing signature must be rejected'
    );
  });
});

describe('3. Sealed PDF Generation, Seal Ledger Persistence & Azure Blob Delivery', () => {
  test('builds valid PDF bytes, stores exact bytes in blob store, and passes ReportSealStore integrity check', async () => {
    const db = createInMemorySealDb();
    const sealStore = new ReportSealStore({ db: db as any });
    const blobStore = createInMemoryBlobStore();

    const fulfilled = await fulfillAndStoreSealedDossier(
      {
        erfNumber: '55443',
        suburb: 'Claremont',
        profile: 'TIER_1_FACTUAL',
        sg26Code: 'C01600070005544300000',
        extentM2: 812,
        zoningCode: 'GR2',
        address: '12 Grove Avenue, Claremont',
        coordinates: [18.461, -33.981],
      },
      { sealStore, blobStore }
    );

    // Verify valid PDF header (%PDF-)
    const header = Buffer.from(fulfilled.pdfBytes.slice(0, 5)).toString('ascii');
    assert.equal(header, '%PDF-');

    // Verify seal was persisted in ReportSealStore with matching pdfBinarySha256
    const storedSeal = await sealStore.getSealById(fulfilled.sealRecord.id);
    assert.ok(storedSeal, 'seal must be persisted in ReportSealStore');
    assert.equal(storedSeal.pdfBinarySha256, fulfilled.pdfBinarySha256);

    // Verify stored blob bytes match seal SHA-256 so /verify/:sealId succeeds
    const fetched = await fetchVerifiedSealedPdf(storedSeal, blobStore);
    assert.equal(fetched.ok, true);
    if (!fetched.ok) return;

    const integrity = await sealStore.verifyArtifactIntegrity(storedSeal, fetched.pdfBytes);
    assert.equal(integrity.status, 'verified');

    // Verify concierge fulfillment can issue a valid token for the same sealed PDF
    const gateway = new PaymentGatewayService({
      db: db as any,
      secretKey: 'test-hmac-secret',
    });
    const concierge = await gateway.fulfillConciergeOrder({
      adminUserId: 'super_admin_1',
      buyerEmail: 'vip@example.com',
      erfNumber: storedSeal.erfNumber,
      suburb: storedSeal.allotmentArea,
      profile: 'TIER_1_FACTUAL',
      reason: 'EFT verified',
      sealId: storedSeal.id,
    });
    assert.equal(concierge.sealId, storedSeal.id);
    const conciergeTx = db.docs.get(`commercial_transactions/${concierge.orderId}`);
    assert.equal(conciergeTx?.sealId, storedSeal.id, 'concierge transaction must persist sealId for recovery');
    const verifiedToken = gateway.verifyEntitlementToken(concierge.entitlementToken);
    assert.equal(verifiedToken.valid, true);
    assert.equal(verifiedToken.sealId, storedSeal.id);
  });

  test('detects tampered blob bytes before streaming', async () => {
    const db = createInMemorySealDb();
    const sealStore = new ReportSealStore({ db: db as any });
    const blobStore = createInMemoryBlobStore();

    const fulfilled = await fulfillAndStoreSealedDossier(
      {
        erfNumber: '1029',
        suburb: 'Camps Bay',
        profile: 'TIER_2_FEASIBILITY',
        zoningCode: 'SR1',
        extentM2: 950,
        coordinates: [18.377, -33.951],
      },
      { sealStore, blobStore }
    );

    // Tamper with stored blob bytes
    const entry = blobStore.blobs.get(fulfilled.blobPath)!;
    entry.bytes = Buffer.concat([entry.bytes, Buffer.from('TAMPERED')]);

    const fetched = await fetchVerifiedSealedPdf(fulfilled.sealRecord, blobStore);
    assert.equal(fetched.ok, false);
    if (!fetched.ok) {
      assert.equal(fetched.code, 'ARTIFACT_INTEGRITY_MISMATCH');
    }
  });
});

describe('4. Mounted Commercial Routes & PricingSection Self-Serve Wiring', () => {
  test('App.tsx mounts /commercial/success, /commercial/cancel, and /support/report-recovery', () => {
    const appSrc = readFileSync(join(REPO_ROOT, 'src/App.tsx'), 'utf8');
    assert.ok(appSrc.includes('path="/commercial/success"'), 'App.tsx must mount /commercial/success');
    assert.ok(appSrc.includes('path="/commercial/cancel"'), 'App.tsx must mount /commercial/cancel');
    assert.ok(appSrc.includes('path="/support/report-recovery"'), 'App.tsx must mount /support/report-recovery');
    assert.ok(existsSync(join(REPO_ROOT, 'src/pages/CommercialSuccessPage.tsx')));
    assert.ok(existsSync(join(REPO_ROOT, 'src/pages/CommercialCancelPage.tsx')));
    assert.ok(existsSync(join(REPO_ROOT, 'src/pages/ReportRecoveryPage.tsx')));
  });

  test('PricingSection guest CTA opens CommercialSnapshotCheckoutModal instead of /pilot', () => {
    const pricingSrc = readFileSync(join(REPO_ROOT, 'src/components/landing/PricingSection.tsx'), 'utf8');
    assert.ok(
      pricingSrc.includes('CommercialSnapshotCheckoutModal'),
      'PricingSection must wire CommercialSnapshotCheckoutModal for self-serve checkout'
    );
    assert.ok(
      !/ctaLink:\s*"\/pilot"/.test(pricingSrc),
      'PricingSection guest CTA must no longer route to /pilot'
    );
  });
});

describe('5. AzureArtifactBlobStore Client Reuse & Single-Request Downloads', () => {
  const sampleMetadata: ArtifactBlobMetadata = {
    sealId: 'abcdef0123456789',
    shortCode: 'CW-TEST01',
    pdfBinarySha256: 'deadbeef',
    erfNumber: '55443',
    suburb: 'Claremont',
    profile: 'TIER_1_FACTUAL',
  };

  test('reuses a single SDK import, BlobServiceClient, and ContainerClient across concurrent and sequential calls', async () => {
    let sdkImportCount = 0;
    let serviceCreateCount = 0;
    let containerCreateCount = 0;
    let existsCallCount = 0;
    let downloadCallCount = 0;
    const stored = new Map<string, Buffer>();

    const mockSdk: AzureArtifactStorageBlobModuleLike = {
      BlobServiceClient: {
        fromConnectionString(_connStr: string) {
          serviceCreateCount += 1;
          return {
            getContainerClient(_container: string) {
              containerCreateCount += 1;
              return {
                getBlockBlobClient(blobPath: string) {
                  return {
                    async exists() {
                      existsCallCount += 1;
                      return stored.has(blobPath);
                    },
                    async uploadData(data: Buffer) {
                      stored.set(blobPath, Buffer.from(data));
                    },
                    async downloadToBuffer() {
                      downloadCallCount += 1;
                      const buf = stored.get(blobPath);
                      if (!buf) {
                        const err = new Error('BlobNotFound') as Error & { statusCode: number };
                        err.statusCode = 404;
                        throw err;
                      }
                      return buf;
                    },
                  } as any;
                },
              };
            },
          };
        },
      },
    };

    const store = new AzureArtifactBlobStore({
      connectionString: 'UseDevelopmentStorage=true',
      container: 'app-uploads',
      loadSdk: async () => {
        sdkImportCount += 1;
        await new Promise((r) => setTimeout(r, 10));
        return mockSdk;
      },
    });

    const pdfA = Buffer.from('%PDF-1.4-A');
    const pdfB = Buffer.from('%PDF-1.4-B');
    const pdfC = Buffer.from('%PDF-1.4-C');

    // Concurrent cold-start uploads share one in-flight containerClientPromise
    await Promise.all([
      store.uploadPdf('aaaa1111', pdfA, sampleMetadata),
      store.uploadPdf('bbbb2222', pdfB, sampleMetadata),
      store.uploadPdf('cccc3333', pdfC, sampleMetadata),
    ]);

    // Sequential downloads reuse the memoized container client and skip exists()
    const downloadedA = await store.downloadPdf('aaaa1111');
    const downloadedB = await store.downloadPdf('bbbb2222');

    assert.equal(sdkImportCount, 1, 'SDK should be imported once per store instance');
    assert.equal(serviceCreateCount, 1, 'BlobServiceClient should be constructed once per store instance');
    assert.equal(containerCreateCount, 1, 'ContainerClient should be constructed once per store instance');
    assert.equal(existsCallCount, 0, 'downloadPdf must not issue a preflight exists() HEAD request');
    assert.equal(downloadCallCount, 2);
    assert.deepEqual(downloadedA, pdfA);
    assert.deepEqual(downloadedB, pdfB);
  });

  test('clears cached containerClientPromise on init failure so later calls recover', async () => {
    let loadAttempts = 0;
    let shouldFail = true;
    const pdfBytes = Buffer.from('%PDF-1.4-recovered');

    const mockSdk: AzureArtifactStorageBlobModuleLike = {
      BlobServiceClient: {
        fromConnectionString() {
          return {
            getContainerClient() {
              return {
                getBlockBlobClient() {
                  return {
                    async uploadData() {},
                    async downloadToBuffer() {
                      return pdfBytes;
                    },
                  };
                },
              };
            },
          };
        },
      },
    };

    const store = new AzureArtifactBlobStore({
      connectionString: 'UseDevelopmentStorage=true',
      container: 'app-uploads',
      loadSdk: async () => {
        loadAttempts += 1;
        if (shouldFail) {
          shouldFail = false;
          throw new Error('transient SDK init failure');
        }
        return mockSdk;
      },
    });

    await assert.rejects(() => store.downloadPdf('abcd1234'), /transient SDK init failure/);

    const recovered = await store.downloadPdf('abcd1234');
    assert.deepEqual(recovered, pdfBytes);
    assert.equal(loadAttempts, 2, 'store should retry SDK initialization after a transient failure');

    // Subsequent call uses the now-cached client without re-importing
    await store.downloadPdf('abcd1234');
    assert.equal(loadAttempts, 2);
  });

  test('downloadPdf returns null on 404 or BlobNotFound and maps to ARTIFACT_NOT_FOUND', async () => {
    const notFoundErrors: unknown[] = [
      Object.assign(new Error('HTTP 404'), { statusCode: 404 }),
      Object.assign(new Error('Not found by code'), { code: 'BlobNotFound' }),
      Object.assign(new Error('Not found by details'), { details: { errorCode: 'BlobNotFound' } }),
    ];

    for (const errToThrow of notFoundErrors) {
      let existsCalled = false;
      const store = new AzureArtifactBlobStore({
        connectionString: 'UseDevelopmentStorage=true',
        container: 'app-uploads',
        loadSdk: async () => ({
          BlobServiceClient: {
            fromConnectionString: () => ({
              getContainerClient: () => ({
                getBlockBlobClient: () =>
                  ({
                    exists: async () => {
                      existsCalled = true;
                      return false;
                    },
                    uploadData: async () => {},
                    downloadToBuffer: async () => {
                      throw errToThrow;
                    },
                  }) as any,
              }),
            }),
          },
        }),
      });

      const result = await store.downloadPdf('deadbeef01');
      assert.equal(result, null);
      assert.equal(existsCalled, false);

      const verified = await fetchVerifiedSealedPdf(
        {
          id: 'deadbeef01',
          shortCode: 'CW-404',
          parcelId: 'C016',
          erfNumber: '55443',
          allotmentArea: 'Claremont',
          valuationZar: 0,
          monthlyRatesZar: 0,
          zoningCode: 'GR2',
          coordinates: [18.46, -33.98],
          tenantId: 'public',
          generatedAt: '2026-12-28T00:00:00Z',
          expiresAt: null,
          reportType: 'feasibility_dossier',
          canonicalJson: '{}',
          pdfBinarySha256: 'abc',
        },
        store
      );
      assert.equal(verified.ok, false);
      if (!verified.ok) {
        assert.equal(verified.code, 'ARTIFACT_NOT_FOUND');
      }
    }
  });

  test('downloadPdf rethrows non-404 errors (500, auth failure, network timeout) unchanged', async () => {
    const propagatedErrors = [
      Object.assign(new Error('Internal Server Error'), { statusCode: 500 }),
      Object.assign(new Error('AuthorizationFailure'), { statusCode: 403, code: 'AuthorizationFailure' }),
      Object.assign(new Error('AuthenticationFailed'), { statusCode: 401 }),
      Object.assign(new Error('ETIMEDOUT'), { code: 'ETIMEDOUT' }),
    ];

    for (const expectedErr of propagatedErrors) {
      const store = new AzureArtifactBlobStore({
        connectionString: 'UseDevelopmentStorage=true',
        container: 'app-uploads',
        loadSdk: async () => ({
          BlobServiceClient: {
            fromConnectionString: () => ({
              getContainerClient: () => ({
                getBlockBlobClient: () => ({
                  uploadData: async () => {},
                  downloadToBuffer: async () => {
                    throw expectedErr;
                  },
                }),
              }),
            }),
          },
        }),
      });

      await assert.rejects(
        () => store.downloadPdf('deadbeef02'),
        (actual: unknown) => actual === expectedErr
      );
    }
  });
});
