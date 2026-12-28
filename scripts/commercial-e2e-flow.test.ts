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
import { inflateSync } from 'node:zlib';
import { PDFDocument, PDFRawStream } from 'pdf-lib';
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

  test('loads Enterprise tenant branding from Firestore and renders tenant title, color, and logo in sealed PDF', async () => {
    const valid1x1PngDataUrl =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const baseDb = createInMemorySealDb();
    const tenantDocs = new Map<string, Record<string, any>>([
      ['tenant-enterprise-comm', { name: 'Table Mountain Capital', tier: 'enterprise' }],
    ]);
    const subscriptionDocs = new Map<string, Record<string, any>>([
      ['tenant-enterprise-comm', { tenantId: 'tenant-enterprise-comm', planId: 'enterprise', status: 'active' }],
    ]);
    const brandingDocs = new Map<string, Record<string, any>>([
      [
        'tenant-enterprise-comm:branding',
        {
          tenantId: 'tenant-enterprise-comm',
          agencyName: 'Table Mountain Capital',
          primaryColorHex: '#059669',
          whiteLabeling: true,
          logoUrl: valid1x1PngDataUrl,
          updatedAt: '2026-12-26T00:00:00.000Z',
        },
      ],
    ]);

    const db: any = {
      ...baseDb,
      collection(colName: string) {
        if (colName === 'subscriptions') {
          return {
            doc: (id: string) => ({
              get: async () => {
                const data = subscriptionDocs.get(id);
                return { exists: Boolean(data), data: () => data };
              },
            }),
          };
        }
        if (colName === 'tenants') {
          return {
            doc: (tenantId: string) => ({
              get: async () => {
                const data = tenantDocs.get(tenantId);
                return { exists: Boolean(data), data: () => data };
              },
              collection: (sub: string) => ({
                doc: (settingId: string) => ({
                  get: async () => {
                    const data = sub === 'settings' ? brandingDocs.get(`${tenantId}:${settingId}`) : undefined;
                    return { exists: Boolean(data), data: () => data };
                  },
                }),
              }),
            }),
          };
        }
        return baseDb.collection(colName);
      },
    };

    const sealStore = new ReportSealStore({ db });
    const blobStore = createInMemoryBlobStore();

    const fulfilled = await fulfillAndStoreSealedDossier(
      {
        erfNumber: '1042',
        suburb: 'Sea Point',
        profile: 'TIER_1_FACTUAL',
        zoningCode: 'GR4',
        extentM2: 720,
        coordinates: [18.389, -33.918],
        tenantId: 'tenant-enterprise-comm',
      },
      { sealStore, blobStore, db }
    );

    const doc = await PDFDocument.load(fulfilled.pdfBytes);
    const streamTexts: string[] = [doc.getTitle() ?? '', doc.getAuthor() ?? ''];
    for (const [, obj] of doc.context.enumerateIndirectObjects()) {
      if (obj instanceof PDFRawStream) {
        const contents = obj.getContents();
        let text = '';
        try {
          text = inflateSync(Buffer.from(contents)).toString('latin1');
        } catch {
          text = Buffer.from(contents).toString('latin1');
        }
        streamTexts.push(text);
      }
    }
    const pdfSignals = streamTexts.join('\n');
    assert.ok(pdfSignals.includes('Table Mountain Capital'), 'Commercial PDF must render Enterprise agency title');
    assert.ok(pdfSignals.includes('0.588'), 'Commercial PDF must render Enterprise primary color');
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
