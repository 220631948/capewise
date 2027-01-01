/**
 * ============================================================
 * FILE: src/server/commercial/__tests__/singleParcelWebhookFulfillment.unit.test.ts
 * PURPOSE:
 *   Unit tests for the shared single-parcel webhook fulfillment pipeline
 *   (parseSingleParcelWebhookPayload, normalizeSingleParcelErfNumber,
 *   fulfillSingleParcelWebhookPayment).
 *
 * RESPONSIBILITIES:
 *   - Verify PayFast custom_str1..custom_str5 parsing and erfNumber normalization.
 *   - Verify fail-closed 400 (PAYMENT_NOT_COMPLETE, MISSING_PSP_REFERENCE) and
 *     503 (SEAL_STORE_UNAVAILABLE, ARTIFACT_STORAGE_UNAVAILABLE) responses.
 *   - Verify PDF sealing + blob upload + /report_seals write happen before
 *     marking commercial_transactions PAID and dispatching receipt email.
 *   - Verify duplicate ITN deliveries return existing entitlementToken & sealId
 *     idempotently without regenerating PDFs or sending duplicate emails.
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite for src/server/commercial/singleParcelWebhookFulfillment.ts.
 *
 * KEY ELEMENTS:
 *   - normalizeSingleParcelErfNumber
 *   - parseSingleParcelWebhookPayload
 *   - fulfillSingleParcelWebhookPayment
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../singleParcelWebhookFulfillment.ts
 *   - ../../../services/commercial/PaymentGatewayService.ts
 *
 * DATA FLOW:
 *   Input: Synthetic PayFast ITN payloads and in-memory Firestore/blob stubs
 *   Output: Assertions on HTTP status, stored records, entitlement lookup, and emails
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created with the unified single-parcel webhook fulfillment pipeline.
 *
 * AI AGENT NOTES:
 *   - Uses in-memory stubs only; never performs network calls or uses live credentials.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  fulfillSingleParcelWebhookPayment,
  normalizeSingleParcelErfNumber,
  parseSingleParcelWebhookPayload,
  type DispatchReceiptEmailParams,
} from '../singleParcelWebhookFulfillment.ts';
import type { ArtifactBlobStore } from '../commercialArtifactService.ts';
import {
  MockPaymentProvider,
  PaymentGatewayService,
} from '../../../services/commercial/PaymentGatewayService.ts';

function makeInMemoryDb() {
  const docs = new Map<string, Record<string, any>>();
  const createQuery = (colName: string, filters: Array<[string, string, any]> = []) => ({
    where: (field: string, op: string, val: any) => createQuery(colName, [...filters, [field, op, val]]),
    limit: () => createQuery(colName, filters),
    get: async () => {
      const matched = Array.from(docs.entries())
        .filter(([key]) => key.startsWith(`${colName}/`))
        .map(([key, data]) => ({
          id: key.slice(colName.length + 1),
          data: () => data,
        }))
        .filter((doc) => {
          const d = doc.data();
          return filters.every(([f, op, v]) => (op === '==' ? d[f] === v : true));
        });
      return { empty: matched.length === 0, docs: matched };
    },
  });

  return {
    docs,
    collection: (colName: string) => ({
      doc: (docId: string) => ({
        get: async () => ({
          exists: docs.has(`${colName}/${docId}`),
          data: () => docs.get(`${colName}/${docId}`),
        }),
        set: async (data: Record<string, any>, opts?: { merge?: boolean }) => {
          const key = `${colName}/${docId}`;
          if (opts?.merge && docs.has(key)) {
            docs.set(key, { ...docs.get(key), ...data });
          } else {
            docs.set(key, data);
          }
        },
        create: async (data: Record<string, any>) => {
          const key = `${colName}/${docId}`;
          if (docs.has(key)) {
            const err: any = new Error('ALREADY_EXISTS');
            err.code = 6;
            throw err;
          }
          docs.set(key, data);
        },
      }),
      where: (field: string, op: string, val: any) => createQuery(colName, [[field, op, val]]),
    }),
    runTransaction: async <T>(fn: (tx: any) => Promise<T>) =>
      fn({
        get: async (ref: any) => ref.get(),
        set: async (ref: any, data: Record<string, any>) => ref.set(data),
      }),
  };
}

function makeInMemoryBlobStore(): ArtifactBlobStore & { blobs: Map<string, Buffer> } {
  const blobs = new Map<string, Buffer>();
  return {
    blobs,
    uploadPdf: async (sealId, pdfBytes) => {
      blobs.set(sealId, Buffer.from(pdfBytes));
      return `commercial-dossiers/${sealId}.pdf`;
    },
    downloadPdf: async (sealId) => blobs.get(sealId) ?? null,
  };
}

describe('singleParcelWebhookFulfillment', () => {
  test('normalizeSingleParcelErfNumber strips Erf prefix and whitespace', () => {
    assert.equal(normalizeSingleParcelErfNumber('Erf 55443'), '55443');
    assert.equal(normalizeSingleParcelErfNumber('  ERF   1029 '), '1029');
    assert.equal(normalizeSingleParcelErfNumber('55443'), '55443');
  });

  test('parseSingleParcelWebhookPayload maps custom_str1..custom_str5 consistently', () => {
    const parsed = parseSingleParcelWebhookPayload({
      payment_status: 'COMPLETE',
      pf_payment_id: '9000123',
      m_payment_id: 'ord_abcdef123456',
      amount_gross: '450.00',
      email_address: 'buyer@example.com',
      custom_str1: 'Erf 55443',
      custom_str2: 'Claremont',
      custom_str3: 'TIER_2_FEASIBILITY',
      custom_str4: 'C01600070005544300000',
      custom_str5: 'uid_buyer_99',
    });

    assert.equal(parsed.normalizedStatus, 'COMPLETE');
    assert.equal(parsed.pspReference, '9000123');
    assert.equal(parsed.sessionId, 'pf_ord_abcdef123456');
    assert.equal(parsed.amountZar, 450);
    assert.equal(parsed.buyerEmail, 'buyer@example.com');
    assert.equal(parsed.erfNumber, '55443');
    assert.equal(parsed.suburb, 'Claremont');
    assert.equal(parsed.profile, 'TIER_2_FEASIBILITY');
    assert.equal(parsed.sg26, 'C01600070005544300000');
    assert.equal(parsed.uid, 'uid_buyer_99');
  });

  test('seals PDF, uploads blob, persists /report_seals + commercial_transactions + uid entitlement, and stays idempotent on replay', async () => {
    const db = makeInMemoryDb();
    const blobStore = makeInMemoryBlobStore();
    const gateway = new PaymentGatewayService({
      provider: new MockPaymentProvider(),
      db: db as any,
      secretKey: 'unit-test-hmac-secret',
    });
    const dispatchedEmails: DispatchReceiptEmailParams[] = [];

    const rawBody = {
      payment_status: 'COMPLETE',
      pf_payment_id: 'pf_unified_001',
      m_payment_id: 'ord_unified_001',
      amount_gross: '199.00',
      email_address: 'buyer@example.com',
      custom_str1: '55443',
      custom_str2: 'Claremont',
      custom_str3: 'TIER_1_FACTUAL',
      custom_str4: 'C01600070005544300000',
      custom_str5: 'uid_buyer_42',
    };

    const first = await fulfillSingleParcelWebhookPayment(rawBody, {
      db,
      gateway,
      blobStore,
      lookupCoctErf: async () => ({ status: 'not_found' }) as any,
      dispatchReceiptEmail: async (params) => {
        dispatchedEmails.push(params);
      },
    });

    assert.equal(first.status, 200);
    assert.equal(first.body.received, true);
    assert.equal(first.body.success, true);
    assert.equal(first.body.alreadyProcessed, false);
    const sealId = String(first.body.sealId || '');
    assert.ok(sealId.length > 0);
    assert.ok(blobStore.blobs.has(sealId), 'sealed PDF bytes must be uploaded to blob store');
    assert.ok(db.docs.has(`report_seals/${sealId}`), 'report_seals document must be persisted');

    const txDoc = db.docs.get('commercial_transactions/pf_unified_001');
    assert.ok(txDoc);
    assert.equal(txDoc.status, 'PAID');
    assert.equal(txDoc.sealId, sealId);
    assert.equal(txDoc.erfNumber, '55443');
    assert.equal(txDoc.suburb, 'Claremont');
    assert.equal(txDoc.sg26, 'C01600070005544300000');
    assert.equal(txDoc.uid, 'uid_buyer_42');

    // Buyer 24-hour entitlement lookup succeeds for uid + sg26
    const entitlement = await gateway.checkEntitlement({
      uid: 'uid_buyer_42',
      sg26: 'C01600070005544300000',
      profile: 'TIER_1_FACTUAL',
    });
    assert.equal(entitlement.entitled, true);
    assert.equal(entitlement.token, first.body.entitlementToken);

    // Exactly one receipt email dispatched with real sealId & shortCode
    assert.equal(dispatchedEmails.length, 1);
    assert.equal(dispatchedEmails[0].sealId, sealId);
    assert.equal(dispatchedEmails[0].erfNumber, '55443');
    assert.equal(dispatchedEmails[0].suburb, 'Claremont');

    // Duplicate replay short-circuits without regenerating PDF or re-sending email
    const blobCountBeforeReplay = blobStore.blobs.size;
    const replay = await fulfillSingleParcelWebhookPayment(rawBody, {
      db,
      gateway,
      blobStore,
      lookupCoctErf: async () => ({ status: 'not_found' }) as any,
      dispatchReceiptEmail: async (params) => {
        dispatchedEmails.push(params);
      },
    });
    assert.equal(replay.status, 200);
    assert.equal(replay.body.alreadyProcessed, true);
    assert.equal(replay.body.sealId, sealId);
    assert.equal(replay.body.entitlementToken, first.body.entitlementToken);
    assert.equal(blobStore.blobs.size, blobCountBeforeReplay);
    assert.equal(dispatchedEmails.length, 1);
  });

  test('returns 503 ARTIFACT_STORAGE_UNAVAILABLE when blobStore is null and writes nothing', async () => {
    const db = makeInMemoryDb();
    const gateway = new PaymentGatewayService({
      provider: new MockPaymentProvider(),
      db: db as any,
      secretKey: 'unit-test-hmac-secret',
    });

    const result = await fulfillSingleParcelWebhookPayment(
      {
        payment_status: 'COMPLETE',
        pf_payment_id: 'pf_no_blob_001',
        amount_gross: '199.00',
        email_address: 'buyer@example.com',
        custom_str1: '55443',
        custom_str2: 'Claremont',
        custom_str3: 'TIER_1_FACTUAL',
      },
      {
        db,
        gateway,
        blobStore: null,
        dispatchReceiptEmail: async () => {
          throw new Error('must not dispatch receipt email');
        },
      }
    );

    assert.equal(result.status, 503);
    assert.equal(result.body.code, 'ARTIFACT_STORAGE_UNAVAILABLE');
    assert.equal(db.docs.size, 0);
  });

  test('returns 503 SEAL_STORE_UNAVAILABLE when db is null or times out', async () => {
    const blobStore = makeInMemoryBlobStore();
    const gateway = new PaymentGatewayService({
      provider: new MockPaymentProvider(),
      db: makeInMemoryDb() as any,
      secretKey: 'unit-test-hmac-secret',
    });

    const nullDbResult = await fulfillSingleParcelWebhookPayment(
      {
        payment_status: 'COMPLETE',
        pf_payment_id: 'pf_no_db_001',
        amount_gross: '199.00',
      },
      {
        db: null,
        gateway,
        blobStore,
        dispatchReceiptEmail: async () => {},
      }
    );
    assert.equal(nullDbResult.status, 503);
    assert.equal(nullDbResult.body.code, 'SEAL_STORE_UNAVAILABLE');

    const hangingDb = {
      collection: () => ({
        doc: () => ({
          get: () => new Promise(() => {}),
        }),
      }),
    };
    const timeoutResult = await fulfillSingleParcelWebhookPayment(
      {
        payment_status: 'COMPLETE',
        pf_payment_id: 'pf_timeout_001',
        amount_gross: '199.00',
      },
      {
        db: hangingDb,
        gateway,
        blobStore,
        firestoreTimeoutMs: 25,
        dispatchReceiptEmail: async () => {},
      }
    );
    assert.equal(timeoutResult.status, 503);
    assert.equal(timeoutResult.body.code, 'SEAL_STORE_UNAVAILABLE');
  });

  test('parses and fulfills Stripe checkout.session.completed single-parcel events idempotently', async () => {
    const db = makeInMemoryDb();
    const blobStore = makeInMemoryBlobStore();
    const gateway = new PaymentGatewayService({
      provider: new MockPaymentProvider(),
      db: db as any,
      secretKey: 'unit-test-hmac-secret',
    });
    const dispatchedEmails: DispatchReceiptEmailParams[] = [];

    const stripeEvent = {
      id: 'evt_stripe_parcel_001',
      object: 'event',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_test_parcel_12345678',
          mode: 'payment',
          payment_status: 'paid',
          payment_intent: 'pi_stripe_parcel_001',
          amount_total: 45000,
          currency: 'zar',
          customer_details: { email: 'stripe-buyer@example.com' },
          metadata: {
            erfNumber: 'Erf 1029',
            suburb: 'Camps Bay',
            profile: 'TIER_2_FEASIBILITY',
            sg26: 'C01600070000102900000',
            uid: 'uid_stripe_88',
          },
        },
      },
    };

    const parsed = parseSingleParcelWebhookPayload(stripeEvent);
    assert.equal(parsed.normalizedStatus, 'COMPLETE');
    assert.equal(parsed.pspReference, 'pi_stripe_parcel_001');
    assert.equal(parsed.sessionId, 'cs_test_parcel_12345678');
    assert.equal(parsed.amountZar, 450);
    assert.equal(parsed.buyerEmail, 'stripe-buyer@example.com');
    assert.equal(parsed.erfNumber, '1029');
    assert.equal(parsed.suburb, 'Camps Bay');
    assert.equal(parsed.profile, 'TIER_2_FEASIBILITY');
    assert.equal(parsed.sg26, 'C01600070000102900000');
    assert.equal(parsed.uid, 'uid_stripe_88');

    const first = await fulfillSingleParcelWebhookPayment(stripeEvent, {
      db,
      gateway,
      blobStore,
      lookupCoctErf: async () => ({ status: 'not_found' }) as any,
      dispatchReceiptEmail: async (params) => {
        dispatchedEmails.push(params);
      },
    });
    assert.equal(first.status, 200);
    assert.equal(first.body.received, true);
    assert.equal(first.body.success, true);
    assert.equal(first.body.alreadyProcessed, false);
    assert.ok(typeof first.body.entitlementToken === 'string' && first.body.entitlementToken.length > 0);
    assert.equal(dispatchedEmails.length, 1);

    const replay = await fulfillSingleParcelWebhookPayment(stripeEvent, {
      db,
      gateway,
      blobStore,
      lookupCoctErf: async () => ({ status: 'not_found' }) as any,
      dispatchReceiptEmail: async (params) => {
        dispatchedEmails.push(params);
      },
    });
    assert.equal(replay.status, 200);
    assert.equal(replay.body.alreadyProcessed, true);
    assert.equal(replay.body.entitlementToken, first.body.entitlementToken);
    assert.equal(dispatchedEmails.length, 1);
  });

  test('acknowledges verified non-fulfillment Stripe event types with HTTP 200 without writing', async () => {
    const db = makeInMemoryDb();
    const blobStore = makeInMemoryBlobStore();
    const gateway = new PaymentGatewayService({
      provider: new MockPaymentProvider(),
      db: db as any,
      secretKey: 'unit-test-hmac-secret',
    });

    const result = await fulfillSingleParcelWebhookPayment(
      {
        id: 'evt_stripe_ignored_001',
        object: 'event',
        type: 'payment_intent.created',
        data: { object: { id: 'pi_ignored_001' } },
      },
      {
        db,
        gateway,
        blobStore,
        dispatchReceiptEmail: async () => {
          throw new Error('must not dispatch receipt email');
        },
      }
    );

    assert.equal(result.status, 200);
    assert.equal(result.body.received, true);
    assert.equal(result.body.ignored, true);
    assert.equal(result.body.eventType, 'payment_intent.created');
    assert.equal(db.docs.size, 0);
  });

  test('fulfills TIER_3_LIQUOR_SITING webhook payment using stored session liquor metadata and persists liquor_siting_dossier seal', async () => {
    const db = makeInMemoryDb();
    const blobStore = makeInMemoryBlobStore();
    const gateway = new PaymentGatewayService({
      provider: new MockPaymentProvider(),
      db: db as unknown as ConstructorParameters<typeof PaymentGatewayService>[0]['db'],
      secretKey: 'unit-test-hmac-secret',
    });

    // Seed stored checkout session metadata (as persisted by createCheckoutSession)
    await db.collection('commercial_checkout_sessions').doc('pf_ord_liquor_001').set({
      sessionId: 'pf_ord_liquor_001',
      profile: 'TIER_3_LIQUOR_SITING',
      erfNumber: '1029',
      suburb: 'Sea Point',
      metadata: {
        licenceType: 'on_consumption',
        venueSubtype: 'restaurant_bar',
        closingHour24: 23,
        sundayTradingRequested: true,
      },
    });

    const dispatchedEmails: DispatchReceiptEmailParams[] = [];
    const result = await fulfillSingleParcelWebhookPayment(
      {
        payment_status: 'COMPLETE',
        pf_payment_id: 'pf_liquor_001',
        m_payment_id: 'ord_liquor_001',
        amount_gross: '550.00',
        email_address: 'operator@bistro.co.za',
        custom_str1: '1029',
        custom_str2: 'Sea Point',
        custom_str3: 'TIER_3_LIQUOR_SITING',
        custom_str4: 'C01600070000102900000',
        custom_str5: 'uid_liquor_buyer',
      },
      {
        db,
        gateway,
        blobStore,
        lookupCoctErf: async () =>
          ({
            status: 'found',
            parcel: {
              erfNumber: '1029',
              suburb: 'Sea Point',
              zoning: 'GB1',
              extentM2: 450,
              address: '100 Main Road, Sea Point',
              coordinates: [18.3892, -33.9178],
            },
          }) as unknown as Awaited<
            ReturnType<NonNullable<Parameters<typeof fulfillSingleParcelWebhookPayment>[1]['lookupCoctErf']>>
          >,
        dispatchReceiptEmail: async (params) => {
          dispatchedEmails.push(params);
        },
      },
    );

    assert.equal(result.status, 200);
    assert.equal(result.body.success, true);
    const sealId = String(result.body.sealId || '');
    assert.ok(sealId.length > 0);
    assert.ok(blobStore.blobs.has(sealId), 'sealed WCLA PDF must be uploaded to blob store');
    const pdfHeader = blobStore.blobs.get(sealId)!.subarray(0, 5).toString('latin1');
    assert.equal(pdfHeader, '%PDF-');

    const sealDoc = db.docs.get(`report_seals/${sealId}`);
    assert.ok(sealDoc, 'report_seals document must be persisted');
    assert.equal(sealDoc.reportType, 'liquor_siting_dossier');
    assert.equal(dispatchedEmails.length, 1);
  });
});
