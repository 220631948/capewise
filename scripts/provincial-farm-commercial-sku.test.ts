/**
 * ============================================================
 * FILE: scripts/provincial-farm-commercial-sku.test.ts
 * PURPOSE:
 *   Unit and integration tests for the PROVINCIAL_FARM commercial guest SKU:
 *   server-authoritative ZAR pricing, PayFast/Mock checkout session generation,
 *   entitlement profile isolation, buildAndSealProvincialFarmDossier fulfillment,
 *   CW-FARM-* seal storage & verification, and compile-time compliance flags.
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DOSSIER_PROFILE_PRICE_ZAR,
  MockPaymentProvider,
  PayFastPaymentProvider,
  PaymentGatewayService,
  doesProfileCover,
} from '../src/services/commercial/PaymentGatewayService.ts';
import {
  fulfillAndStoreSealedDossier,
  fetchVerifiedSealedPdf,
  type ArtifactBlobMetadata,
  type ArtifactBlobStore,
} from '../src/server/commercial/commercialArtifactService.ts';
import { ReportSealStore } from '../src/services/reports/ReportSealStore.ts';
import {
  handleReportVerification,
  isValidSealIdentifier,
  normalizeSealIdentifier,
} from '../src/services/reports/ReportVerificationService.ts';
import { computeArtifactDigest } from '../src/services/reports/ReportSealEngine.ts';
import {
  ANNEXURE6_FIXED_UTILITIES_VERIFIED,
  COCT_COMMERCIAL_CLEARANCE_APPROVED,
  WD_STAT_01_NO_PI_CLEARED,
} from '../src/config/complianceFlags.ts';

function createInMemoryDb() {
  const collections = new Map<string, Map<string, any>>();
  const getCol = (name: string) => {
    if (!collections.has(name)) collections.set(name, new Map());
    return collections.get(name)!;
  };

  return {
    collection: (name: string) => {
      const store = getCol(name);
      return {
        doc: (id: string) => ({
          get: async () => ({
            exists: store.has(id),
            data: () => store.get(id),
          }),
          set: async (data: any) => {
            store.set(id, data);
          },
        }),
        where: (field: string, _op: string, val: any) => ({
          limit: (_n: number) => ({
            get: async () => {
              const matched: any[] = [];
              for (const docData of store.values()) {
                if (docData && docData[field] === val) {
                  matched.push({ data: () => docData });
                }
              }
              return {
                empty: matched.length === 0,
                docs: matched,
              };
            },
          }),
        }),
      };
    },
    runTransaction: async <T,>(fn: (tx: any) => Promise<T>): Promise<T> => {
      const tx = {
        get: async (ref: any) => ref.get(),
        set: (ref: any, data: any) => ref.set(data),
      };
      return fn(tx);
    },
  };
}

function createInMemoryBlobStore(): ArtifactBlobStore & {
  blobs: Map<string, { bytes: Buffer; metadata: ArtifactBlobMetadata }>;
} {
  const blobs = new Map<string, { bytes: Buffer; metadata: ArtifactBlobMetadata }>();
  return {
    blobs,
    async uploadPdf(sealId, pdfBytes, metadata) {
      blobs.set(sealId, { bytes: Buffer.from(pdfBytes), metadata });
      return `commercial-dossiers/${sealId.toLowerCase()}.pdf`;
    },
    async downloadPdf(sealId) {
      return blobs.get(sealId)?.bytes ?? null;
    },
  };
}

test('PROVINCIAL_FARM commercial SKU pricing, checkout, fulfillment, and verification', async (t) => {
  await t.test('compile-time compliance flags remain false', () => {
    assert.strictEqual(COCT_COMMERCIAL_CLEARANCE_APPROVED, false);
    assert.strictEqual(ANNEXURE6_FIXED_UTILITIES_VERIFIED, false);
    assert.strictEqual(WD_STAT_01_NO_PI_CLEARED, false);
  });

  await t.test('server-authoritative pricing keeps urban tiers unchanged and prices PROVINCIAL_FARM at R350', () => {
    const db = createInMemoryDb();
    const gateway = new PaymentGatewayService({
      provider: new MockPaymentProvider(),
      db,
      secretKey: 'test-hmac-secret-provincial-farm',
    });

    assert.strictEqual(DOSSIER_PROFILE_PRICE_ZAR.TIER_1_FACTUAL, 199);
    assert.strictEqual(DOSSIER_PROFILE_PRICE_ZAR.TIER_2_FEASIBILITY, 450);
    assert.strictEqual(DOSSIER_PROFILE_PRICE_ZAR.PROVINCIAL_FARM, 350);

    assert.deepStrictEqual(gateway.calculatePriceZar('TIER_1_FACTUAL'), {
      amountZar: 199,
      isUpgrade: false,
    });
    assert.deepStrictEqual(gateway.calculatePriceZar('TIER_2_FEASIBILITY'), {
      amountZar: 450,
      isUpgrade: false,
    });
    assert.deepStrictEqual(gateway.calculatePriceZar('TIER_2_FEASIBILITY', 199), {
      amountZar: 251,
      isUpgrade: true,
    });
    assert.deepStrictEqual(gateway.calculatePriceZar('PROVINCIAL_FARM'), {
      amountZar: 350,
      isUpgrade: false,
    });
    // PROVINCIAL_FARM does not apply urban upgrade deltas
    assert.deepStrictEqual(gateway.calculatePriceZar('PROVINCIAL_FARM', 199), {
      amountZar: 350,
      isUpgrade: false,
    });
  });

  await t.test('doesProfileCover isolates PROVINCIAL_FARM from urban Cape Town tiers', () => {
    assert.strictEqual(doesProfileCover('PROVINCIAL_FARM', 'PROVINCIAL_FARM'), true);
    assert.strictEqual(doesProfileCover('PROVINCIAL_FARM', 'TIER_1_FACTUAL'), false);
    assert.strictEqual(doesProfileCover('PROVINCIAL_FARM', 'TIER_2_FEASIBILITY'), false);
    assert.strictEqual(doesProfileCover('TIER_2_FEASIBILITY', 'PROVINCIAL_FARM'), false);
    assert.strictEqual(doesProfileCover('TIER_1_FACTUAL', 'PROVINCIAL_FARM'), false);
    assert.strictEqual(doesProfileCover('TIER_2_FEASIBILITY', 'TIER_1_FACTUAL'), true);
  });

  await t.test('PayFast checkout session encodes PROVINCIAL_FARM R350 and PRCL_KEY and rejects disallowed redirects', async () => {
    const db = createInMemoryDb();
    const payfast = new PayFastPaymentProvider({
      merchantId: '10000100',
      merchantKey: '46f0cd694581a',
      passphrase: 'test-passphrase-provincial',
      isSandbox: true,
    });
    const gateway = new PaymentGatewayService({
      provider: payfast,
      db,
      secretKey: 'test-hmac-secret-provincial-farm',
    });

    const session = await gateway.createCheckoutSession({
      profile: 'PROVINCIAL_FARM',
      erfNumber: '44/162',
      suburb: 'Beaufort West',
      buyerEmail: 'buyer@winelandsfarms.co.za',
      returnUrl: 'http://localhost:3000/commercial/success',
      cancelUrl: 'http://localhost:3000/commercial/cancel?profile=PROVINCIAL_FARM',
      sg26: 'W053C009000000000162000440',
      metadata: {
        farmName: 'BEAUFORT WEST Farm',
        portionNo: '44/162',
        district: 'Central Karoo',
        municipality: 'Beaufort West',
      },
    });

    assert.strictEqual(session.amountZar, 350);
    assert.strictEqual(session.profile, 'PROVINCIAL_FARM');
    assert.strictEqual(session.isUpgrade, false);

    const parsedUrl = new URL(session.checkoutUrl);
    assert.strictEqual(parsedUrl.searchParams.get('amount'), '350.00');
    assert.strictEqual(parsedUrl.searchParams.get('custom_str3'), 'PROVINCIAL_FARM');
    assert.strictEqual(parsedUrl.searchParams.get('custom_str4'), 'W053C009000000000162000440');
    assert.ok(parsedUrl.searchParams.get('item_name')?.includes('Provincial Farm'));

    await assert.rejects(
      () =>
        gateway.createCheckoutSession({
          profile: 'PROVINCIAL_FARM',
          erfNumber: '44/162',
          suburb: 'Beaufort West',
          buyerEmail: 'buyer@winelandsfarms.co.za',
          returnUrl: 'https://evil.example.com/phish',
          cancelUrl: 'http://localhost:3000/commercial/cancel',
          sg26: 'W053C009000000000162000440',
        }),
      /INVALID_REDIRECT_URL/
    );
  });

  await t.test('fulfillAndStoreSealedDossier generates CW-FARM-* sealed PDF, stores in blob+seal stores, and verifies publicly', async () => {
    const db = createInMemoryDb();
    const sealStore = new ReportSealStore({ db });
    const blobStore = createInMemoryBlobStore();

    const fulfilled = await fulfillAndStoreSealedDossier(
      {
        erfNumber: '44/162',
        suburb: 'Beaufort West',
        profile: 'PROVINCIAL_FARM',
        prclKey: 'W053C009000000000162000440',
        farmName: 'BEAUFORT WEST Farm',
        portionNo: '44/162',
        district: 'Central Karoo',
        municipality: 'Beaufort West',
        tenantId: 'public',
        fixedTimestamp: '2026-12-29T10:00:00.000Z',
      },
      { sealStore, blobStore }
    );

    // Valid PDF header
    assert.strictEqual(Buffer.from(fulfilled.pdfBytes.slice(0, 5)).toString('ascii'), '%PDF-');
    assert.ok(fulfilled.pdfBytes.byteLength > 1000);

    // CW-FARM-* seal record persisted with fail-closed monthlyRatesZar: 0
    assert.match(fulfilled.sealRecord.shortCode, /^CW-FARM-[A-F0-9]{8}$/);
    assert.match(fulfilled.sealRecord.id, /^[a-f0-9]{64}$/);
    assert.strictEqual(fulfilled.sealRecord.monthlyRatesZar, 0);
    assert.strictEqual(fulfilled.sealRecord.parcelId, 'W053C009000000000162000440');
    assert.strictEqual(
      fulfilled.sealRecord.pdfBinarySha256,
      computeArtifactDigest(fulfilled.pdfBytes)
    );

    // Artifact blob retrieval verifies exact SHA-256 integrity
    const fetched = await fetchVerifiedSealedPdf(fulfilled.sealRecord, blobStore);
    assert.strictEqual(fetched.ok, true);
    if (fetched.ok) {
      assert.strictEqual(fetched.sha256, fulfilled.pdfBinarySha256);
    }

    // ReportVerificationService accepts CW-FARM-* shortCode and full SHA-256
    assert.strictEqual(isValidSealIdentifier(fulfilled.sealRecord.shortCode), true);
    assert.deepStrictEqual(normalizeSealIdentifier(fulfilled.sealRecord.shortCode), {
      type: 'SHORT_CODE',
      value: fulfilled.sealRecord.shortCode,
    });

    const invokeVerify = async (sealParam: string) => {
      let statusCode = 200;
      let jsonBody: any = null;
      const req: any = { params: { sealId: sealParam }, query: {} };
      const res: any = {
        status(code: number) {
          statusCode = code;
          return this;
        },
        json(body: any) {
          jsonBody = body;
          return this;
        },
      };
      await handleReportVerification(req, res, {
        getSeal: (q) => sealStore.getSealByIdOrShortCode(q),
      });
      return { statusCode, body: jsonBody };
    };

    const verifiedByShortCode = await invokeVerify(fulfilled.sealRecord.shortCode);
    assert.strictEqual(verifiedByShortCode.statusCode, 200);
    assert.strictEqual(verifiedByShortCode.body.status, 'verified');
    assert.strictEqual(verifiedByShortCode.body.profileType, 'PROVINCIAL_FARM');
    assert.strictEqual(verifiedByShortCode.body.shortCode, fulfilled.sealRecord.shortCode);
    assert.ok(verifiedByShortCode.body.claims.sourceTruthClaim.includes('Western Cape'));

    const verifiedByDigest = await invokeVerify(fulfilled.sealRecord.id);
    assert.strictEqual(verifiedByDigest.statusCode, 200);
    assert.strictEqual(verifiedByDigest.body.status, 'verified');
    assert.strictEqual(verifiedByDigest.body.profileType, 'PROVINCIAL_FARM');
  });
});
