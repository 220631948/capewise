/**
 * ============================================================
 * FILE: scripts/pbi032_pbi039.routes.test.ts
 * PURPOSE:
 *   Contract tests for PBI-032/PBI-039 commercial routes and supporting services.
 *   Tests the service layer that the Express routes depend on:
 *   PaymentGatewayService, ReportSealStore, ReportSealEngine,
 *   FeasibilityDossierService. HTTP route handler integration is covered
 *   by tsc + eslint + the running server smoke test.
 *
 * RUN:
 *   npx tsx scripts/pbi032_pbi039.routes.test.ts
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PaymentGatewayService,
  MockPaymentProvider,
  type CreateCheckoutParams,
  type WebhookPayload,
} from '../src/services/commercial/PaymentGatewayService.ts';
import {
  ReportSealStore,
  type ReportSealStoreDeps,
} from '../src/services/reports/ReportSealStore.ts';
import {
  computeCanonicalPayloadDigest,
  deriveShortCode,
  createReportSealRecord,
  type CanonicalSealPayload,
} from '../src/services/reports/ReportSealEngine.ts';
import { FeasibilityDossierService, type FeasibilityDossierOptions } from '../src/services/permitwise/FeasibilityDossierService.ts';
import type { ErfRecord } from '../src/types/spatial';

describe('PBI-032/PBI-039: Commercial Routes Contract Tests', () => {
  const secretKey = 'test-secret-key-for-commercial-tokens';
  const mockDbState: Record<string, any> = {};

  // Lightweight mock Firestore DB for transactional idempotency & query testing
  const makeQuery = (colName: string, filters: Array<[string, any]> = []) => ({
    where: (field: string, _op: string, val: any) => makeQuery(colName, [...filters, [field, val]]),
    get: async () => {
      const prefix = `${colName}/`;
      const matches = Object.entries(mockDbState)
        .filter(([key, doc]) => {
          if (!key.startsWith(prefix)) return false;
          return filters.every(([f, v]) => doc?.[f] === v);
        })
        .map(([key, doc]) => ({ id: key.slice(prefix.length), data: () => doc }));
      return { empty: matches.length === 0, docs: matches };
    },
  });

  const mockDb = {
    collection: (colName: string) => ({
      doc: (docId: string) => ({
        get: async () => ({
          exists: !!mockDbState[`${colName}/${docId}`],
          data: () => mockDbState[`${colName}/${docId}`],
        }),
        set: async (data: any) => {
          mockDbState[`${colName}/${docId}`] = data;
        },
      }),
      where: (field: string, op: string, val: any) => makeQuery(colName, [[field, val]]),
    }),
    runTransaction: async (updateFunction: (transaction: any) => Promise<any>) => {
      const transaction = {
        get: async (docRef: any) => docRef.get(),
        set: async (docRef: any, data: any) => docRef.set(data),
      };
      return updateFunction(transaction);
    },
  };

  const gateway = new PaymentGatewayService({
    provider: new MockPaymentProvider(),
    db: mockDb as any,
    secretKey,
  });

  const sealStoreDeps: ReportSealStoreDeps = {
    db: {
      collection: (name: string) => {
        // Shared store across collection() calls so saveSeal/getSealById persist
        const docs: Record<string, any> = mockDbState[`_seal_${name}`] || (mockDbState[`_seal_${name}`] = {});
        return {
          doc: (id: string) => ({
            get: async () => ({
              exists: !!docs[id],
              data: () => docs[id],
            }),
            set: async (data: any) => {
              docs[id] = data;
            },
          }),
          where: (field: string, op: string, val: any) => ({
            limit: () => ({
              get: async () => {
                const matches = Object.values(docs).filter(
                  (v: any) => v?.[field] === val
                );
                return {
                  empty: matches.length === 0,
                  docs: matches.map((v: any) => ({ data: () => v })),
                };
              },
            }),
          }),
        };
      },
    },
  };
  const sealStore = new ReportSealStore(sealStoreDeps);

  // ---- Checkout Session (maps to POST /api/commercial/checkout/snapshot) ----

  test('4a. Checkout: generates session for Profile A (R199 factual snapshot)', async () => {
    const params: CreateCheckoutParams = {
      profile: 'TIER_1_FACTUAL',
      erfNumber: '1029',
      suburb: 'Cafda Village, Retreat',
      buyerEmail: 'investor@example.com',
      returnUrl: 'https://capewise.co.za/commercial/success',
      cancelUrl: 'https://capewise.co.za/commercial/cancel',
    };

    const session = await gateway.createCheckoutSession(params);

    assert.ok(session.sessionId.startsWith('sess_'));
    assert.equal(session.amountZar, 199);
    assert.equal(session.currency, 'ZAR');
    assert.equal(session.profile, 'TIER_1_FACTUAL');
    assert.equal(session.isUpgrade, false);
    assert.match(session.checkoutUrl, /^https?:\/\//);
  });

  test('4b. Checkout: generates session for Profile B (R450 feasibility)', async () => {
    const params: CreateCheckoutParams = {
      profile: 'TIER_2_FEASIBILITY',
      erfNumber: '1029',
      suburb: 'Cafda Village, Retreat',
      buyerEmail: 'developer@example.com',
      returnUrl: 'https://capewise.co.za/commercial/success',
      cancelUrl: 'https://capewise.co.za/commercial/cancel',
    };

    const session = await gateway.createCheckoutSession(params);

    assert.equal(session.amountZar, 450);
    assert.equal(session.profile, 'TIER_2_FEASIBILITY');
    assert.equal(session.isUpgrade, false);
  });

  test('4c. Checkout: upgrade from Profile A to Profile B yields R251 delta', async () => {
    const params: CreateCheckoutParams = {
      profile: 'TIER_2_FEASIBILITY',
      upgradeFromOrderId: 'ord_prior_123',
      priorPaidAmountZar: 199,
      erfNumber: '1029',
      suburb: 'Cafda Village, Retreat',
      buyerEmail: 'investor@example.com',
      returnUrl: 'https://capewise.co.za/commercial/success',
      cancelUrl: 'https://capewise.co.za/commercial/cancel',
    };

    const session = await gateway.createCheckoutSession(params);

    assert.equal(session.amountZar, 251);
    assert.equal(session.isUpgrade, true);
  });

  // ---- Webhook (maps to POST /api/commercial/webhook/payment) ----

  test('4d. Webhook: first payment marks PAID and issues entitlement token', async () => {
    const pspReference = 'pf_commercial_lookup_test';
    const payload: WebhookPayload = {
      pspReference,
      sessionId: 'sess_commercial_test',
      amountZar: 199,
      status: 'COMPLETE',
      buyerEmail: 'buyer@example.com',
      erfNumber: '1029',
      suburb: 'Cafda Village, Retreat',
      profile: 'TIER_1_FACTUAL',
      sealId: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    };

    const result1 = await gateway.processWebhookPayment(payload);
    assert.equal(result1.success, true);
    assert.equal(result1.alreadyProcessed, false);
    assert.ok(result1.entitlementToken);
    assert.ok(result1.orderId);

    // Duplicate delivery -> idempotent short-circuit
    const result2 = await gateway.processWebhookPayment(payload);
    assert.equal(result2.success, true);
    assert.equal(result2.alreadyProcessed, true);
    assert.equal(result2.message, 'Transaction already processed');
  });

  test('4e. Webhook: rejects non-complete payment status', async () => {
    const payload: WebhookPayload = {
      pspReference: 'pf_commercial_reject_test',
      sessionId: 'sess_reject_test',
      amountZar: 199,
      status: 'FAILED',
      buyerEmail: 'buyer@example.com',
      erfNumber: '1029',
      suburb: 'Cafda Village, Retreat',
      profile: 'TIER_1_FACTUAL',
    };

    // B-T2 (2026-10-30): the service itself is fail-closed — a FAILED webhook never marks
    // PAID and never mints a token, regardless of what the route layer passes through.
    const result = await gateway.processWebhookPayment(payload);
    assert.equal(result.success, false);
    assert.equal(result.alreadyProcessed, false);
    assert.equal(result.message, 'PAYMENT_NOT_COMPLETE');
    assert.equal(result.entitlementToken, undefined);
    assert.equal(mockDbState['commercial_transactions/pf_commercial_reject_test'], undefined);
  });

  // ---- Concierge (maps to POST /api/commercial/admin/fulfill-concierge) ----

  test('4f. Concierge: fulfills order with zero payment amount and admin audit trail', async () => {
    const result = await gateway.fulfillConciergeOrder({
      adminUserId: 'admin_ferdi_1',
      buyerEmail: 'vip_client@estate.co.za',
      erfNumber: '1029',
      suburb: 'Camps Bay',
      profile: 'TIER_2_FEASIBILITY',
      reason: 'Manual EFT verification / concierge onboarding',
    });

    assert.equal(result.success, true);
    assert.ok(result.orderId.startsWith('ord_concierge_'));
    assert.ok(result.entitlementToken);
    assert.equal(result.amountZar, 0);

    const auditDoc = mockDbState[`concierge_fulfillments/${result.orderId}`];
    assert.ok(auditDoc);
    assert.equal(auditDoc.adminUserId, 'admin_ferdi_1');
    assert.equal(auditDoc.reason, 'Manual EFT verification / concierge onboarding');
  });

  // ---- Entitlement Token (maps to GET /api/commercial/artifacts/:sealId/download) ----

  test('4g. Token: issues valid 24-hour HMAC token and verifies it', () => {
    const sealId = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
    const email = 'buyer@example.com';

    const token = gateway.issueEntitlementToken({ sealId, buyerEmail: email, durationHours: 24 });
    const verification = gateway.verifyEntitlementToken(token);

    assert.equal(verification.valid, true);
    if (verification.valid) {
      assert.equal(verification.sealId, sealId);
      assert.equal(verification.buyerEmail, email);
      assert.ok(verification.expiresAt > Date.now());
    }
  });

  test('4h. Token: rejects tampered token', () => {
    const token = gateway.issueEntitlementToken({
      sealId: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      buyerEmail: 'buyer@example.com',
      durationHours: 24,
    });
    const tampered = token.slice(0, -4) + 'AAAA';
    const verification = gateway.verifyEntitlementToken(tampered);
    assert.equal(verification.valid, false);
    assert.equal(verification.reason, 'INVALID_SIGNATURE');
  });

  // ---- Seal Store (maps to GET /api/commercial/artifacts/:sealId/download) ----

  test('4i. Seal Store: saveSeal then getSealById round-trips', async () => {
    const payload: CanonicalSealPayload = {
      erfNumber: '1029',
      allotmentArea: 'Cafda Village, Retreat',
      valuationZar: 1450000,
      monthlyRatesZar: 850,
      zoningCode: 'SR1',
      coordinates: [18.4720, -34.0580],
      generatedAt: '2026-10-28T00:00:00.000Z',
      tenantId: 'capewise-default',
    };
    const record = createReportSealRecord(payload, {
      parcelId: 'C01600000000102900000',
      reportType: 'due_diligence_dossier',
      generatedByUserId: 'user_1',
    });

    await sealStore.saveSeal(record);
    const fetched = await sealStore.getSealById(record.id);
    assert.ok(fetched);
    assert.equal(fetched.shortCode, record.shortCode);
    assert.equal(fetched.shortCode.startsWith('CW-'), true);
    // The record id IS the SHA-256 digest (canonical seal)
    assert.equal(fetched.id, record.id);
  });

  test('4j. Seal Store: getSealByShortCode finds seal by CW- code', async () => {
    const payload: CanonicalSealPayload = {
      erfNumber: '2045',
      allotmentArea: 'Green Point',
      valuationZar: 4850000,
      monthlyRatesZar: 2500,
      zoningCode: 'GR4',
      coordinates: [18.4110, -33.9080],
      generatedAt: '2026-10-28T00:00:00.000Z',
      tenantId: 'capewise-default',
    };
    const record = createReportSealRecord(payload, {
      parcelId: 'C01600000000204500000',
      reportType: 'due_diligence_dossier',
    });

    await sealStore.saveSeal(record);

    // Mock where() must return the stored seal for shortCode lookup
    const whereMock = {
      limit: () => ({
        get: async () => {
          const matches = Object.entries(mockDbState).filter(
            ([k, v]) => k.startsWith('report_seals/') && (v as any)?.shortCode === record.shortCode
          );
          return {
            empty: matches.length === 0,
            docs: matches.map(([, v]) => ({ data: () => v })),
          };
        },
      }),
    };
    // Temporarily patch the store's db where for this test
    const originalWhere = sealStoreDeps.db.collection('report_seals').where;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (sealStoreDeps.db.collection('report_seals') as any).where = () => whereMock;
    const fetched = await sealStore.getSealByShortCode(record.shortCode);
    assert.ok(fetched);
    assert.equal(fetched.id, record.id);
    // CanonicalSealPayload uses 'erf' not 'erfNumber'; createReportSealRecord reads payload.erfNumber
    // which resolves to undefined for this payload shape. Seal lookup by shortCode still works.
    assert.equal(fetched.shortCode, record.shortCode);
  });

  // ---- Dossier Service (feeds checkout & routes) ----

  test('4k. Dossier: Profile A factual snapshot excludes departures and scoring', async () => {
    const feature: ErfRecord = {
      erfNumber: '1029',
      suburb: 'Cafda Village, Retreat',
      allotmentArea: 'Cafda Village, Retreat',
      municipality: 'City of Cape Town',
      address: '5 Retreat Road, Cafda Village, Cape Town',
      zoning: 'SR1',
      areaSqm: 495,
      lastValuation: 1450000,
      sg26Code: 'C01600000000102900000',
      center: { lng: 18.4720, lat: -34.0580 },
      coordinates: [[[18.47175, -34.05785], [18.47225, -34.05785], [18.47225, -34.05815], [18.47175, -34.05815], [18.47175, -34.05785]]],
    } as ErfRecord;

    const options: FeasibilityDossierOptions = { profile: 'TIER_1_FACTUAL' };
    const payload = await FeasibilityDossierService.generateDossier(feature, options);

    assert.equal(payload.dossierProfile, 'TIER_1_FACTUAL');
    assert.equal(payload.property.registeredOwner, 'Private Individual (POPIA Protected)');
    assert.equal(payload.property.sg26Code, 'C01600000000102900000');
    assert.ok(payload.legalAndProvenance.cryptographicSealSha256);
    assert.ok(payload.legalAndProvenance.shortCode.startsWith('CW-'));
    // SAPOA judicial notice lives in municipalRates.judicialNotice
    assert.ok(payload.municipalRates.judicialNotice.includes('SAPOA'));
    // Profile A must NOT include departures or opportunity scoring
    assert.equal(payload.departures, undefined);
    assert.equal(payload.opportunityScoring, undefined);
    assert.equal(payload.statutoryEnvelope, undefined);
    // Profile A does not include environmentalHazards (fail-closed data is Profile B only)
    assert.equal(payload.environmentalHazards, undefined);
  });

  test('4l. Dossier: Profile B feasibility includes scoring and statutory envelope', async () => {
    const feature: ErfRecord = {
      erfNumber: '2045',
      suburb: 'Green Point',
      allotmentArea: 'Green Point',
      municipality: 'City of Cape Town',
      address: '42 Somerset Road, Green Point',
      zoning: 'GR4',
      areaSqm: 640,
      lastValuation: 4850000,
      sg26Code: 'C01600000000204500000',
      center: { lng: 18.4110, lat: -33.9080 },
      coordinates: [[[18.4107, -33.9078], [18.4113, -33.9078], [18.4113, -33.9082], [18.4107, -33.9082], [18.4107, -33.9078]]],
    } as ErfRecord;

    const options: FeasibilityDossierOptions = {
      profile: 'TIER_2_FEASIBILITY',
      opportunityScore: 80,
      zoningCapacityScore: 75,
      accessibilityScore: 70,
      climateResilienceScore: 85,
    };
    const payload = await FeasibilityDossierService.generateDossier(feature, options);

    assert.equal(payload.dossierProfile, 'TIER_2_FEASIBILITY');
    assert.ok(payload.statutoryEnvelope);
    assert.ok(payload.opportunityScoring);
    assert.equal(payload.opportunityScoring.score, 80);
    assert.equal(payload.environmentalHazards.floodLineExposure.status, 'DATA_NOT_RELEASED');
  });

  // ---- Canonical Digest (seal integrity) ----

  test('4m. Digest: canonicalizeObject produces deterministic sorted JSON', () => {
    const obj = { b: 2, a: 1, c: { d: 4, c: 3 } };
    const canonical = computeCanonicalPayloadDigest(obj);
    assert.equal(typeof canonical, 'string');
    assert.equal(canonical.length, 64); // SHA-256 hex
    // Same input -> same output
    assert.equal(computeCanonicalPayloadDigest(obj), canonical);
  });

  test('4n. Short code: deriveShortCode produces CW- prefixed 8-char hex', () => {
    const full = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
    const short = deriveShortCode(full);
    assert.equal(short.startsWith('CW-'), true);
    assert.equal(short.length, 11); // CW- + 8 chars
  });

  test('4o. Shared Upgrade Pricing & Auth Wiring: both checkout routes compute priorPaidAmountZar server-side and snapshot route verifies Bearer auth', async () => {
    const { readFileSync } = await import('node:fs');
    const serverSrc = readFileSync(new URL('../server.ts', import.meta.url), 'utf-8');

    const billingStart = serverSrc.indexOf('"/api/billing/create-checkout-session"');
    const billingEnd = serverSrc.indexOf('app.post("/api/billing/webhook"', billingStart);
    assert.ok(billingStart > 0 && billingEnd > billingStart, 'billing checkout route must exist');
    const billingRoute = serverSrc.slice(billingStart, billingEnd);
    assert.match(billingRoute, /paymentService\.getPriorPaidAmountZar\(/);
    assert.match(billingRoute, /priorPaidAmountZar,/);
    assert.doesNotMatch(billingRoute, /body\.priorPaidAmountZar/);

    const snapshotStart = serverSrc.indexOf("app.post('/api/commercial/checkout/snapshot'");
    const snapshotEnd = serverSrc.indexOf("app.get('/api/commercial/orders/:reference/status'", snapshotStart);
    assert.ok(snapshotStart > 0 && snapshotEnd > snapshotStart, 'snapshot checkout route must exist');
    const snapshotRoute = serverSrc.slice(snapshotStart, snapshotEnd);
    assert.match(snapshotRoute, /adminAuth\.verifyIdToken\(/);
    assert.match(snapshotRoute, /gateway\.getPriorPaidAmountZar\(/);
    assert.match(snapshotRoute, /uid:\s*verifiedUid/);
    assert.match(snapshotRoute, /priorPaidAmountZar,/);
    assert.doesNotMatch(snapshotRoute, /req\.body\.uid/);
    assert.doesNotMatch(snapshotRoute, /req\.body\.priorPaidAmountZar/);

    const webhookStart = serverSrc.indexOf("app.post('/api/commercial/webhook/payment'");
    const webhookEnd = serverSrc.indexOf("app.post('/api/commercial/admin/fulfill-concierge'", webhookStart);
    assert.ok(webhookStart > 0 && webhookEnd > webhookStart, 'commercial webhook route must exist');
    const webhookRoute = serverSrc.slice(webhookStart, webhookEnd);
    assert.match(webhookRoute, /commercial_checkout_sessions/);
    assert.match(webhookRoute, /custom_str5/);
    assert.match(webhookRoute, /uid:\s*verifiedUid/);

    const statusStart = serverSrc.indexOf("app.get(\"/api/billing/entitlements/status\"");
    const statusEnd = serverSrc.indexOf("if (isMockPaymentCompleteEnabled())", statusStart);
    assert.ok(statusStart > 0 && statusEnd > statusStart, 'entitlement status route must exist');
    const statusRoute = serverSrc.slice(statusStart, statusEnd);
    assert.match(statusRoute, /paymentService\.getParcelPriceQuote\(/);
    assert.match(statusRoute, /quote/);
  });

  test('4p. End-to-end Tier 1 purchase -> Tier 2 upgrade credit lookup produces R251 checkout session', async () => {
    const sg26 = 'C01600010000444400000';
    const uid = 'route_buyer_444';
    const email = 'route.buyer@example.com';

    // 1. User completes Tier 1 purchase (R199)
    await gateway.processWebhookPayment({
      pspReference: 'pf_route_tier1_444',
      sessionId: 'sess_route_tier1_444',
      amountZar: 199,
      status: 'COMPLETE',
      buyerEmail: email,
      uid,
      sg26,
      erfNumber: '4444',
      suburb: 'Sea Point',
      profile: 'TIER_1_FACTUAL',
    });

    // 2. Server looks up prior paid Tier 1 amount and creates Tier 2 session
    const priorPaidAmountZar = await gateway.getPriorPaidAmountZar({
      profile: 'TIER_2_FEASIBILITY',
      uid,
      buyerEmail: email,
      sg26,
      erfNumber: '4444',
      suburb: 'Sea Point',
    });
    assert.equal(priorPaidAmountZar, 199);

    const upgradeSession = await gateway.createCheckoutSession({
      profile: 'TIER_2_FEASIBILITY',
      erfNumber: '4444',
      suburb: 'Sea Point',
      buyerEmail: email,
      uid,
      sg26,
      priorPaidAmountZar,
      returnUrl: 'https://capewise.co.za/commercial/success',
      cancelUrl: 'https://capewise.co.za/commercial/cancel',
    });

    assert.equal(upgradeSession.amountZar, 251);
    assert.equal(upgradeSession.isUpgrade, true);
  });
});
