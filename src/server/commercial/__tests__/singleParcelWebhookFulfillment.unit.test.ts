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
 *   - Verify FAILED and CANCELLED ITNs persist minimal terminal-status records,
 *     return HTTP 200 without granting entitlements, stay idempotent on replay,
 *     never overwrite PAID/PROCESSING records, and allow later COMPLETE recovery.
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
 *   - 2027-01-02: Added unit tests for FAILED and CANCELLED terminal webhook statuses.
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

    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ features: [], elements: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;

    const dispatchedEmails: DispatchReceiptEmailParams[] = [];
    let result: Awaited<ReturnType<typeof fulfillSingleParcelWebhookPayment>>;
    try {
      result = await fulfillSingleParcelWebhookPayment(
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
    } finally {
      globalThis.fetch = originalFetch;
    }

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

  test('persists minimal FAILED record without entitlement or seal fields and returns HTTP 200 even when blobStore is null', async () => {
    const db = makeInMemoryDb();
    const gateway = new PaymentGatewayService({
      provider: new MockPaymentProvider(),
      db: db as unknown as ConstructorParameters<typeof PaymentGatewayService>[0]['db'],
      secretKey: 'unit-test-hmac-secret',
    });

    const result = await fulfillSingleParcelWebhookPayment(
      {
        payment_status: 'FAILED',
        pf_payment_id: 'pf_failed_001',
        m_payment_id: 'ord_failed_001',
        amount_gross: '199.00',
        email_address: 'buyer@example.com',
        custom_str1: 'Erf 55443',
        custom_str2: 'Claremont',
        custom_str3: 'TIER_1_FACTUAL',
        custom_str4: 'C01600070005544300000',
        custom_str5: 'uid_buyer_42',
      },
      {
        db,
        gateway,
        blobStore: null,
        lookupCoctErf: async () => {
          throw new Error('must not perform CoCT lookup on FAILED');
        },
        fulfillDossier: async () => {
          throw new Error('must not seal PDF on FAILED');
        },
        dispatchReceiptEmail: async () => {
          throw new Error('must not dispatch receipt email on FAILED');
        },
      }
    );

    assert.equal(result.status, 200);
    assert.deepEqual(result.body, {
      received: true,
      success: false,
      alreadyProcessed: false,
      status: 'FAILED',
      orderId: 'pf_failed_001',
    });

    const txDoc = db.docs.get('commercial_transactions/pf_failed_001');
    assert.ok(txDoc, 'FAILED commercial_transactions document must be persisted');
    assert.equal(txDoc.pspReference, 'pf_failed_001');
    assert.equal(txDoc.sessionId, 'pf_ord_failed_001');
    assert.equal(txDoc.status, 'FAILED');
    assert.equal(txDoc.amountZar, 199);
    assert.equal(txDoc.erfNumber, '55443');
    assert.equal(txDoc.suburb, 'Claremont');
    assert.equal(txDoc.profile, 'TIER_1_FACTUAL');
    assert.equal(txDoc.sg26, 'C01600070005544300000');
    assert.equal(txDoc.uid, 'uid_buyer_42');
    assert.equal(typeof txDoc.createdAt, 'string');
    assert.equal(typeof txDoc.updatedAt, 'string');
    assert.equal('entitlementToken' in txDoc, false);
    assert.equal('sealId' in txDoc, false);
    assert.equal('shortCode' in txDoc, false);
    assert.equal('expiresAt' in txDoc, false);
    assert.equal(db.docs.size, 1, 'must not write report_seals or ledger entries on FAILED');

    const entitlement = await gateway.checkEntitlement({
      uid: 'uid_buyer_42',
      sg26: 'C01600070005544300000',
      profile: 'TIER_1_FACTUAL',
    });
    assert.equal(entitlement.entitled, false);
  });

  test('persists minimal CANCELLED record with pspReference fallback for sessionId and omits optional sg26/uid when absent', async () => {
    const db = makeInMemoryDb();
    const gateway = new PaymentGatewayService({
      provider: new MockPaymentProvider(),
      db: db as unknown as ConstructorParameters<typeof PaymentGatewayService>[0]['db'],
      secretKey: 'unit-test-hmac-secret',
    });

    const result = await fulfillSingleParcelWebhookPayment(
      {
        payment_status: 'CANCELLED',
        pf_payment_id: 'pf_cancelled_001',
        amount_gross: '450.00',
        custom_str1: '1029',
        custom_str2: 'Sea Point',
        custom_str3: 'TIER_2_FEASIBILITY',
      },
      {
        db,
        gateway,
        blobStore: null,
        lookupCoctErf: async () => {
          throw new Error('must not perform CoCT lookup on CANCELLED');
        },
        dispatchReceiptEmail: async () => {
          throw new Error('must not dispatch receipt email on CANCELLED');
        },
      }
    );

    assert.equal(result.status, 200);
    assert.deepEqual(result.body, {
      received: true,
      success: false,
      alreadyProcessed: false,
      status: 'CANCELLED',
      orderId: 'pf_cancelled_001',
    });

    const txDoc = db.docs.get('commercial_transactions/pf_cancelled_001');
    assert.ok(txDoc, 'CANCELLED commercial_transactions document must be persisted');
    assert.equal(txDoc.pspReference, 'pf_cancelled_001');
    assert.equal(txDoc.sessionId, 'pf_cancelled_001');
    assert.equal(txDoc.status, 'CANCELLED');
    assert.equal(txDoc.amountZar, 450);
    assert.equal(txDoc.erfNumber, '1029');
    assert.equal(txDoc.suburb, 'Sea Point');
    assert.equal(txDoc.profile, 'TIER_2_FEASIBILITY');
    assert.equal('sg26' in txDoc, false);
    assert.equal('uid' in txDoc, false);
    assert.equal('entitlementToken' in txDoc, false);
    assert.equal('sealId' in txDoc, false);
    assert.equal('shortCode' in txDoc, false);
    assert.equal('expiresAt' in txDoc, false);
  });

  test('short-circuits duplicate FAILED and CANCELLED ITNs idempotently without redundant writes', async () => {
    const baseDb = makeInMemoryDb();
    let setCalls = 0;
    const db = {
      ...baseDb,
      collection: (colName: string) => {
        const col = baseDb.collection(colName);
        return {
          ...col,
          doc: (docId: string) => {
            const docRef = col.doc(docId);
            return {
              ...docRef,
              set: async (data: Record<string, unknown>, opts?: { merge?: boolean }) => {
                setCalls += 1;
                return docRef.set(data, opts);
              },
            };
          },
        };
      },
    };
    const gateway = new PaymentGatewayService({
      provider: new MockPaymentProvider(),
      db: db as unknown as ConstructorParameters<typeof PaymentGatewayService>[0]['db'],
      secretKey: 'unit-test-hmac-secret',
    });

    const payload = {
      payment_status: 'FAILED',
      pf_payment_id: 'pf_dup_failed_001',
      m_payment_id: 'ord_dup_failed_001',
      amount_gross: '199.00',
      custom_str1: '55443',
      custom_str2: 'Claremont',
      custom_str3: 'TIER_1_FACTUAL',
    };

    const first = await fulfillSingleParcelWebhookPayment(payload, {
      db,
      gateway,
      blobStore: null,
      dispatchReceiptEmail: async () => {},
    });
    assert.equal(first.status, 200);
    assert.equal(first.body.alreadyProcessed, false);
    assert.equal(setCalls, 1);

    const replay = await fulfillSingleParcelWebhookPayment(payload, {
      db,
      gateway,
      blobStore: null,
      dispatchReceiptEmail: async () => {},
    });
    assert.equal(replay.status, 200);
    assert.equal(replay.body.received, true);
    assert.equal(replay.body.success, false);
    assert.equal(replay.body.alreadyProcessed, true);
    assert.equal(replay.body.status, 'FAILED');
    assert.equal(replay.body.orderId, 'pf_dup_failed_001');
    assert.equal(setCalls, 1, 'duplicate FAILED delivery must not perform a redundant write');
  });

  test('ignores out-of-order FAILED or CANCELLED ITN when transaction is already PAID or PROCESSING', async () => {
    const db = makeInMemoryDb();
    const gateway = new PaymentGatewayService({
      provider: new MockPaymentProvider(),
      db: db as unknown as ConstructorParameters<typeof PaymentGatewayService>[0]['db'],
      secretKey: 'unit-test-hmac-secret',
    });

    await db.collection('commercial_transactions').doc('pf_already_paid_001').set({
      pspReference: 'pf_already_paid_001',
      sessionId: 'pf_ord_already_paid_001',
      status: 'PAID',
      entitlementToken: 'ent_existing_token',
      sealId: 'seal_existing_001',
      shortCode: 'CW-1234',
      erfNumber: '55443',
      suburb: 'Claremont',
      profile: 'TIER_1_FACTUAL',
    });

    const lateFailed = await fulfillSingleParcelWebhookPayment(
      {
        payment_status: 'FAILED',
        pf_payment_id: 'pf_already_paid_001',
        m_payment_id: 'ord_already_paid_001',
        amount_gross: '199.00',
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

    assert.equal(lateFailed.status, 200);
    assert.equal(lateFailed.body.alreadyProcessed, true);
    const paidDoc = db.docs.get('commercial_transactions/pf_already_paid_001');
    assert.equal(paidDoc?.status, 'PAID');
    assert.equal(paidDoc?.entitlementToken, 'ent_existing_token');
    assert.equal(paidDoc?.sealId, 'seal_existing_001');

    await db.collection('commercial_transactions').doc('pf_processing_001').set({
      pspReference: 'pf_processing_001',
      sessionId: 'pf_ord_processing_001',
      status: 'PROCESSING',
      erfNumber: '55443',
      suburb: 'Claremont',
      profile: 'TIER_1_FACTUAL',
    });

    const lateCancelled = await fulfillSingleParcelWebhookPayment(
      {
        payment_status: 'CANCELLED',
        pf_payment_id: 'pf_processing_001',
        m_payment_id: 'ord_processing_001',
        amount_gross: '199.00',
      },
      {
        db,
        gateway,
        blobStore: null,
        dispatchReceiptEmail: async () => {},
      }
    );

    assert.equal(lateCancelled.status, 200);
    assert.equal(lateCancelled.body.alreadyProcessed, true);
    assert.equal(db.docs.get('commercial_transactions/pf_processing_001')?.status, 'PROCESSING');
  });

  test('allows a subsequent COMPLETE ITN to fulfill normally after an earlier FAILED ITN', async () => {
    const db = makeInMemoryDb();
    const blobStore = makeInMemoryBlobStore();
    const gateway = new PaymentGatewayService({
      provider: new MockPaymentProvider(),
      db: db as unknown as ConstructorParameters<typeof PaymentGatewayService>[0]['db'],
      secretKey: 'unit-test-hmac-secret',
    });
    const dispatchedEmails: DispatchReceiptEmailParams[] = [];
    const notFoundLookup = async () =>
      ({ status: 'not_found' }) as unknown as Awaited<
        ReturnType<NonNullable<Parameters<typeof fulfillSingleParcelWebhookPayment>[1]['lookupCoctErf']>>
      >;

    const failedResult = await fulfillSingleParcelWebhookPayment(
      {
        payment_status: 'FAILED',
        pf_payment_id: 'pf_recover_001',
        m_payment_id: 'ord_recover_001',
        amount_gross: '199.00',
        email_address: 'buyer@example.com',
        custom_str1: '55443',
        custom_str2: 'Claremont',
        custom_str3: 'TIER_1_FACTUAL',
        custom_str4: 'C01600070005544300000',
        custom_str5: 'uid_buyer_42',
      },
      {
        db,
        gateway,
        blobStore,
        lookupCoctErf: notFoundLookup,
        dispatchReceiptEmail: async (params) => {
          dispatchedEmails.push(params);
        },
      }
    );
    assert.equal(failedResult.status, 200);
    assert.equal(db.docs.get('commercial_transactions/pf_recover_001')?.status, 'FAILED');
    assert.equal(dispatchedEmails.length, 0);

    const completeResult = await fulfillSingleParcelWebhookPayment(
      {
        payment_status: 'COMPLETE',
        pf_payment_id: 'pf_recover_001',
        m_payment_id: 'ord_recover_001',
        amount_gross: '199.00',
        email_address: 'buyer@example.com',
        custom_str1: '55443',
        custom_str2: 'Claremont',
        custom_str3: 'TIER_1_FACTUAL',
        custom_str4: 'C01600070005544300000',
        custom_str5: 'uid_buyer_42',
      },
      {
        db,
        gateway,
        blobStore,
        lookupCoctErf: notFoundLookup,
        dispatchReceiptEmail: async (params) => {
          dispatchedEmails.push(params);
        },
      }
    );

    assert.equal(completeResult.status, 200);
    assert.equal(completeResult.body.success, true);
    assert.equal(completeResult.body.alreadyProcessed, false);
    const sealId = String(completeResult.body.sealId || '');
    assert.ok(sealId.length > 0);
    assert.ok(blobStore.blobs.has(sealId));
    assert.equal(db.docs.get('commercial_transactions/pf_recover_001')?.status, 'PAID');
    assert.equal(db.docs.get('commercial_transactions/pf_recover_001')?.sealId, sealId);
    assert.equal(dispatchedEmails.length, 1);
  });

  test('rejects unknown or empty payment_status with HTTP 400 PAYMENT_NOT_COMPLETE and writes nothing', async () => {
    const db = makeInMemoryDb();
    const gateway = new PaymentGatewayService({
      provider: new MockPaymentProvider(),
      db: db as unknown as ConstructorParameters<typeof PaymentGatewayService>[0]['db'],
      secretKey: 'unit-test-hmac-secret',
    });

    for (const status of ['', 'PENDING', 'UNKNOWN_STATE']) {
      const result = await fulfillSingleParcelWebhookPayment(
        {
          payment_status: status,
          pf_payment_id: 'pf_unknown_001',
          amount_gross: '199.00',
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

      assert.equal(result.status, 400);
      assert.equal(result.body.code, 'PAYMENT_NOT_COMPLETE');
    }
    assert.equal(db.docs.size, 0);
  });

  test('returns 400 MISSING_PSP_REFERENCE and 503 SEAL_STORE_UNAVAILABLE for FAILED/CANCELLED ITNs', async () => {
    const db = makeInMemoryDb();
    const gateway = new PaymentGatewayService({
      provider: new MockPaymentProvider(),
      db: db as unknown as ConstructorParameters<typeof PaymentGatewayService>[0]['db'],
      secretKey: 'unit-test-hmac-secret',
    });

    const missingRef = await fulfillSingleParcelWebhookPayment(
      {
        payment_status: 'FAILED',
        amount_gross: '199.00',
      },
      {
        db,
        gateway,
        blobStore: null,
        dispatchReceiptEmail: async () => {},
      }
    );
    assert.equal(missingRef.status, 400);
    assert.equal(missingRef.body.code, 'MISSING_PSP_REFERENCE');

    const nullDbFailed = await fulfillSingleParcelWebhookPayment(
      {
        payment_status: 'FAILED',
        pf_payment_id: 'pf_no_db_failed_001',
        amount_gross: '199.00',
      },
      {
        db: null,
        gateway,
        blobStore: null,
        dispatchReceiptEmail: async () => {},
      }
    );
    assert.equal(nullDbFailed.status, 503);
    assert.equal(nullDbFailed.body.code, 'SEAL_STORE_UNAVAILABLE');

    const nullDbCancelled = await fulfillSingleParcelWebhookPayment(
      {
        payment_status: 'CANCELLED',
        pf_payment_id: 'pf_no_db_cancelled_001',
        amount_gross: '199.00',
      },
      {
        db: null,
        gateway,
        blobStore: null,
        dispatchReceiptEmail: async () => {},
      }
    );
    assert.equal(nullDbCancelled.status, 503);
    assert.equal(nullDbCancelled.body.code, 'SEAL_STORE_UNAVAILABLE');
  });
});
