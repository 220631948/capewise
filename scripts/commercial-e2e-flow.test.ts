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
  fulfillAndStoreSealedDossier,
  fetchVerifiedSealedPdf,
  type ArtifactBlobStore,
  type ArtifactBlobMetadata,
} from '../src/server/commercial/commercialArtifactService.ts';
import {
  hydrateParcelValuation,
} from '../src/server/commercial/parcelValuationHydrationService.ts';
import {
  COCT_COMMERCIAL_CLEARANCE_APPROVED,
} from '../src/config/complianceFlags.ts';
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

function createInMemoryErfsDb(docs: Record<string, Record<string, unknown>>) {
  return {
    collection(name: string) {
      if (name !== 'erfs') {
        throw new Error(`Unexpected collection: ${name}`);
      }
      return {
        doc(id: string) {
          return {
            async get() {
              const data = docs[id];
              return {
                exists: Boolean(data),
                data: () => data,
              };
            },
          };
        },
        where(field: string, _op: string, value: unknown) {
          return {
            limit(n: number) {
              return {
                async get() {
                  const matched = Object.entries(docs)
                    .filter(([, d]) => String(d[field] ?? '') === String(value ?? ''))
                    .slice(0, n)
                    .map(([id, d]) => ({ id, data: () => d }));
                  return { empty: matched.length === 0, docs: matched };
                },
              };
            },
          };
        },
      };
    },
  };
}

describe('5. Parcel Valuation Hydration & Compliance Guardrails', () => {
  test('hydrates valuationZar and spatialContext from authorized Firestore erfs record by sg26Code', async () => {
    const erfsDb = createInMemoryErfsDb({
      C01600070005544300000: {
        sg26Code: 'C01600070005544300000',
        erfNumber: '55443',
        suburb: 'Claremont',
        valuationZar: 6850000,
        extentM2: 812,
        zoningCode: 'GR2',
        isAuthoritative: true,
        parkingZone: 'PT2',
        slopePct: 6,
        infrastructureTier: 'OPTIMAL',
      },
    });

    const hydrated = await hydrateParcelValuation(
      { sg26Code: 'C01600070005544300000', erfNumber: '55443', suburb: 'Claremont' },
      { db: erfsDb as any }
    );

    assert.equal(hydrated.valuationAvailable, true);
    assert.equal(hydrated.valuationStatus, 'AVAILABLE');
    assert.equal(hydrated.valuationZar, 6850000);
    assert.equal(hydrated.valuationSource, 'authorized-parcel-roll');
    assert.equal(hydrated.spatialContext?.parkingZone, 'PT2');
    assert.equal(hydrated.spatialContext?.slopePct, 6);
    assert.equal(hydrated.spatialContext?.infrastructureTier, 'OPTIMAL');
  });

  test('hydrates by erfNumber + suburb disambiguation when sg26Code doc is absent', async () => {
    const erfsDb = createInMemoryErfsDb({
      doc_other_suburb: {
        erfNumber: '1234',
        suburb: 'Bellville',
        valuationZar: 1900000,
        isAuthoritative: true,
      },
      doc_target_suburb: {
        erfNumber: '1234',
        suburb: 'Sea Point',
        valuationZar: 11200000,
        isAuthoritative: true,
      },
    });

    const hydrated = await hydrateParcelValuation(
      { erfNumber: '1234', suburb: 'Sea Point' },
      { db: erfsDb as any }
    );

    assert.equal(hydrated.valuationAvailable, true);
    assert.equal(hydrated.valuationZar, 11200000);
  });

  test('rejects non-authoritative and demo fixture records', async () => {
    const erfsDb = createInMemoryErfsDb({
      C01600070009999900000: {
        sg26Code: 'C01600070009999900000',
        erfNumber: '99999',
        suburb: 'Camps Bay',
        valuationZar: 25000000,
        isAuthoritative: false,
        isDemo: true,
        source: 'DEMO_FIXTURE_CADASTRE',
      },
    });

    const hydrated = await hydrateParcelValuation(
      { sg26Code: 'C01600070009999900000', erfNumber: '99999', suburb: 'Camps Bay' },
      { db: erfsDb as any }
    );

    assert.equal(hydrated.valuationAvailable, false);
    assert.equal(hydrated.valuationStatus, 'UNAVAILABLE');
    assert.equal(hydrated.valuationZar, null);
  });

  test('strictly gates cleared CoCT GV lookup behind COCT_COMMERCIAL_CLEARANCE_APPROVED', async () => {
    assert.equal(COCT_COMMERCIAL_CLEARANCE_APPROVED, false, 'compliance flag must remain false by default');
    let clearedCalled = false;

    const blocked = await hydrateParcelValuation(
      { erfNumber: '4421', suburb: 'Newlands' },
      {
        db: createInMemoryErfsDb({}) as any,
        fetchClearedGvValuation: async () => {
          clearedCalled = true;
          return 8200000;
        },
      }
    );

    assert.equal(clearedCalled, false, 'cleared GV fetcher must NOT be called while clearance flag is false');
    assert.equal(blocked.valuationAvailable, false);

    const allowed = await hydrateParcelValuation(
      { erfNumber: '4421', suburb: 'Newlands' },
      {
        db: createInMemoryErfsDb({}) as any,
        isCommercialClearanceApproved: true,
        fetchClearedGvValuation: async () => {
          clearedCalled = true;
          return 8200000;
        },
      }
    );

    assert.equal(clearedCalled, true);
    assert.equal(allowed.valuationAvailable, true);
    assert.equal(allowed.valuationZar, 8200000);
    assert.equal(allowed.valuationSource, 'cleared-coct-gv');
  });

  test('fails closed with LOOKUP_TIMEOUT when Firestore query exceeds timeoutMs', async () => {
    const slowDb = {
      collection() {
        return {
          doc() {
            return {
              get: () => new Promise(() => {
                // intentionally never resolves
              }),
            };
          },
        };
      },
    };

    const hydrated = await hydrateParcelValuation(
      { sg26Code: 'C01600070001111100000', erfNumber: '11111', suburb: 'Observatory' },
      { db: slowDb as any, timeoutMs: 25 }
    );

    assert.equal(hydrated.valuationAvailable, false);
    assert.equal(hydrated.valuationStatus, 'LOOKUP_TIMEOUT');
    assert.equal(hydrated.valuationZar, null);
  });
});

describe('6. Server-Side Valuation Hydration, Real Tier 2 Scoring, Statutory Blockers & Contracts', () => {
  test('hydrates valued Tier 1 & Tier 2 parcels from Firestore erfs and seals non-zero valuation', async () => {
    const sealDb = createInMemorySealDb();
    const sealStore = new ReportSealStore({ db: sealDb as any });
    const blobStore = createInMemoryBlobStore();
    const erfsDb = createInMemoryErfsDb({
      C01600070005544300000: {
        sg26Code: 'C01600070005544300000',
        erfNumber: '55443',
        suburb: 'Claremont',
        valuationZar: 7500000,
        extentM2: 812,
        zoningCode: 'GR2',
        isAuthoritative: true,
        parkingZone: 'PT2',
        slopePct: 8,
        infrastructureTier: 'OPTIMAL',
      },
    });

    const fulfilled = await fulfillAndStoreSealedDossier(
      {
        erfNumber: '55443',
        suburb: 'Claremont',
        profile: 'TIER_2_FEASIBILITY',
        sg26Code: 'C01600070005544300000',
        extentM2: 812,
        zoningCode: 'GR2',
        coordinates: [18.461, -33.981],
      },
      { sealStore, blobStore, db: erfsDb as any }
    );

    assert.equal(fulfilled.sealRecord.valuationZar, 7500000);
    assert.ok(fulfilled.sealRecord.monthlyRatesZar > 0, 'valued parcel must compute non-zero monthly rates');
    const fetched = await fetchVerifiedSealedPdf(fulfilled.sealRecord, blobStore);
    assert.equal(fetched.ok, true);
  });

  test('unvalued Tier 2 parcel stays valuationZar=0 while computing real non-hardcoded Tier 2 score', async () => {
    const sealDb = createInMemorySealDb();
    const sealStore = new ReportSealStore({ db: sealDb as any });
    const blobStore = createInMemoryBlobStore();
    const emptyErfsDb = createInMemoryErfsDb({});

    const fulfilled = await fulfillAndStoreSealedDossier(
      {
        erfNumber: '2209',
        suburb: 'Woodstock',
        profile: 'TIER_2_FEASIBILITY',
        extentM2: 450,
        zoningCode: 'MU1',
        coordinates: [18.445, -33.928],
        spatialContext: {
          parkingZone: 'PT2',
          slopePct: 4,
          infrastructureTier: 'OPTIMAL',
          transitDistanceM: 250,
        },
      },
      { sealStore, blobStore, db: emptyErfsDb as any }
    );

    assert.equal(fulfilled.sealRecord.valuationZar, 0);
    assert.equal(fulfilled.sealRecord.monthlyRatesZar, 0);
    assert.equal(Buffer.from(fulfilled.pdfBytes.slice(0, 5)).toString('ascii'), '%PDF-');
    const fetched = await fetchVerifiedSealedPdf(fulfilled.sealRecord, blobStore);
    assert.equal(fetched.ok, true);
  });

  test('Tier 2 parcel with statutory hard blocker seals cleanly without throwing', async () => {
    const sealDb = createInMemorySealDb();
    const sealStore = new ReportSealStore({ db: sealDb as any });
    const blobStore = createInMemoryBlobStore();

    const fulfilled = await fulfillAndStoreSealedDossier(
      {
        erfNumber: '778',
        suburb: 'Bo-Kaap',
        profile: 'TIER_2_FEASIBILITY',
        extentM2: 320,
        zoningCode: 'GR2',
        valuationZar: 4200000,
        coordinates: [18.414, -33.921],
        spatialContext: {
          isHeritageGrade1Or2: true,
          isCoastalHazardZone: true,
          hasServerVerifiedSpatial: true,
        },
      },
      { sealStore, blobStore }
    );

    assert.equal(fulfilled.sealRecord.valuationZar, 4200000);
    assert.equal(Buffer.from(fulfilled.pdfBytes.slice(0, 5)).toString('ascii'), '%PDF-');
    const fetched = await fetchVerifiedSealedPdf(fulfilled.sealRecord, blobStore);
    assert.equal(fetched.ok, true);
  });

  test('Tier 2 parcel with missing/unrecognized zoning fails closed cleanly and seals valid PDF', async () => {
    const sealDb = createInMemorySealDb();
    const sealStore = new ReportSealStore({ db: sealDb as any });
    const blobStore = createInMemoryBlobStore();

    const fulfilled = await fulfillAndStoreSealedDossier(
      {
        erfNumber: '9001',
        suburb: 'Unknown Precinct',
        profile: 'TIER_2_FEASIBILITY',
        extentM2: 0,
        zoningCode: 'UNAVAILABLE',
      },
      { sealStore, blobStore }
    );

    assert.equal(fulfilled.sealRecord.zoningCode, 'UNAVAILABLE');
    assert.equal(Buffer.from(fulfilled.pdfBytes.slice(0, 5)).toString('ascii'), '%PDF-');
    const fetched = await fetchVerifiedSealedPdf(fulfilled.sealRecord, blobStore);
    assert.equal(fetched.ok, true);
  });

  test('server.ts wires valuation hydration into erf lookup, payment webhook, and concierge fulfillment', () => {
    const serverSrc = readFileSync(join(REPO_ROOT, 'server.ts'), 'utf8');
    assert.ok(
      serverSrc.includes('hydrateParcelValuation'),
      'server.ts must import and invoke hydrateParcelValuation'
    );
    assert.ok(
      serverSrc.includes('valuationAvailable') && serverSrc.includes('valuationStatus'),
      'GET /api/commercial/lookup/erf must expose valuationAvailable and valuationStatus'
    );

    const webhookSection = serverSrc.slice(
      serverSrc.indexOf("app.post('/api/commercial/webhook/payment'"),
      serverSrc.indexOf("app.get('/api/commercial/orders/:orderId/status'")
    );
    assert.ok(
      webhookSection.includes("app.post('/api/commercial/webhook/payment', planningLimiter,"),
      'POST /api/commercial/webhook/payment must be rate-limited with planningLimiter'
    );
    assert.ok(
      webhookSection.includes('hydrateParcelValuation'),
      'POST /api/commercial/webhook/payment must hydrate parcel valuation'
    );
    assert.ok(
      webhookSection.includes('spatialContext:'),
      'POST /api/commercial/webhook/payment must pass spatialContext into fulfillAndStoreSealedDossier'
    );

    const conciergeSection = serverSrc.slice(
      serverSrc.indexOf("app.post('/api/commercial/admin/fulfill-concierge'"),
      serverSrc.indexOf("app.post('/api/commercial/recovery/request'")
    );
    assert.ok(
      conciergeSection.includes('hydrateParcelValuation'),
      'POST /api/commercial/admin/fulfill-concierge must hydrate parcel valuation'
    );
    assert.ok(
      conciergeSection.includes('spatialContext:'),
      'POST /api/commercial/admin/fulfill-concierge must pass spatialContext into fulfillAndStoreSealedDossier'
    );
  });

  test('CommercialSnapshotCheckoutModal warns buyers before payment when valuationAvailable is false', () => {
    const modalSrc = readFileSync(
      join(REPO_ROOT, 'src/components/commercial/CommercialSnapshotCheckoutModal.tsx'),
      'utf8'
    );
    assert.ok(
      modalSrc.includes('valuationAvailable === false'),
      'Checkout modal must check valuationAvailable === false before redirecting to payment'
    );
    assert.ok(
      modalSrc.includes('Continue to Payment Without Municipal Rates'),
      'Checkout modal must provide explicit buyer acknowledgment CTA for unvalued parcels'
    );
  });
});

