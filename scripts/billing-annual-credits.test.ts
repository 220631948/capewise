/**
 * ============================================================
 * FILE: scripts/billing-annual-credits.test.ts
 * PURPOSE:
 *   Unit & integration tests covering:
 *     1. Server-authoritative annual pricing (25% off) & prepaid credit packs in planCatalog.ts
 *     2. PayFast checkout session generation for monthly (frequency=3), annual (frequency=6),
 *        and one-off credit packs (custom_str3='credit_pack')
 *     3. SubscriptionWebhookProcessor 12-month annual renewal & idempotency
 *     4. CreditBalanceStore atomic reservation, consumption, failure reversal,
 *        idempotent ITN grants, and cross-tenant isolation
 *     5. BillingEntitlementResolver 'credit_pack' fallback when monthly quota is exhausted
 *     6. Planning dossier handler automatic credit consumption & failure reversal
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import {
  PLAN_CATALOG,
  CREDIT_PACK_CATALOG,
  getPlanPriceZar,
  getAnnualSavingsZar,
  getCreditPackDefinition,
  listCreditPacks,
  calculateVatBreakdownZar,
} from '../src/services/billing/planCatalog';
import {
  PaymentGatewayService,
  PayFastPaymentProvider,
} from '../src/services/commercial/PaymentGatewayService';
import { SubscriptionWebhookProcessor } from '../src/services/billing/SubscriptionWebhookProcessor';
import { CreditBalanceStore } from '../src/services/billing/CreditBalanceStore';
import { BillingEntitlementResolver } from '../src/services/billing/BillingEntitlementResolver';
import { createPlanningDossierHandler } from '../src/server/routes/planningDossierRoutes';

/**
 * Minimal in-memory Firestore mock supporting collections, docs, where() queries,
 * and serialized runTransaction() with snapshot isolation for concurrency testing.
 */
function createInMemoryFirestore() {
  const store = new Map<string, Record<string, any>>();
  let txChain = Promise.resolve();

  function clone<T>(val: T): T {
    return val === undefined ? val : JSON.parse(JSON.stringify(val));
  }

  function makeDocRef(colPath: string, docId: string) {
    const key = `${colPath}/${docId}`;
    return {
      id: docId,
      path: key,
      async get() {
        const exists = store.has(key);
        return {
          exists,
          id: docId,
          data: () => (exists ? clone(store.get(key)) : undefined),
        };
      },
      async set(data: Record<string, any>, opts?: { merge?: boolean }) {
        if (opts?.merge && store.has(key)) {
          store.set(key, { ...store.get(key), ...clone(data) });
        } else {
          store.set(key, clone(data));
        }
      },
      async update(data: Record<string, any>) {
        if (!store.has(key)) throw new Error(`Document ${key} not found`);
        store.set(key, { ...store.get(key), ...clone(data) });
      },
    };
  }

  const db: any = {
    _store: store,
    collection(colPath: string) {
      return {
        doc(docId?: string) {
          return makeDocRef(colPath, docId || `auto_${crypto.randomBytes(6).toString('hex')}`);
        },
        where(field: string, op: string, value: any) {
          const filters = [{ field, op, value }];
          const query: any = {
            where(f2: string, o2: string, v2: any) {
              filters.push({ field: f2, op: o2, value: v2 });
              return query;
            },
            orderBy() {
              return query;
            },
            limit(n: number) {
              query._limit = n;
              return query;
            },
            async get() {
              const docs: any[] = [];
              for (const [k, v] of store.entries()) {
                if (!k.startsWith(`${colPath}/`)) continue;
                const matches = filters.every((flt) => flt.op === '==' && v[flt.field] === flt.value);
                if (matches) {
                  docs.push({
                    id: k.slice(colPath.length + 1),
                    data: () => clone(v),
                  });
                }
              }
              const sliced = query._limit ? docs.slice(0, query._limit) : docs;
              return { docs: sliced, empty: sliced.length === 0 };
            },
          };
          return query;
        },
      };
    },
    async runTransaction<T>(fn: (tx: any) => Promise<T>): Promise<T> {
      const execute = async () => {
        const pendingWrites: Array<{ key: string; data: Record<string, any>; merge?: boolean }> = [];
        const tx = {
          async get(docRef: any) {
            const exists = store.has(docRef.path);
            return {
              exists,
              id: docRef.id,
              data: () => (exists ? clone(store.get(docRef.path)) : undefined),
            };
          },
          set(docRef: any, data: Record<string, any>, opts?: { merge?: boolean }) {
            pendingWrites.push({ key: docRef.path, data: clone(data), merge: opts?.merge });
          },
          update(docRef: any, data: Record<string, any>) {
            pendingWrites.push({ key: docRef.path, data: clone(data), merge: true });
          },
        };

        const result = await fn(tx);
        for (const w of pendingWrites) {
          if (w.merge && store.has(w.key)) {
            store.set(w.key, { ...store.get(w.key), ...w.data });
          } else {
            store.set(w.key, w.data);
          }
        }
        return result;
      };

      const next = txChain.then(execute, execute);
      txChain = next.then(
        () => undefined,
        () => undefined
      );
      return next;
    },
  };

  return db;
}

describe('planCatalog annual billing & credit packs', () => {
  it('computes 25% discounted annual ZAR prices and savings for paid tiers', () => {
    assert.strictEqual(getPlanPriceZar('free', 'monthly'), 0);
    assert.strictEqual(getPlanPriceZar('free', 'annual'), 0);

    assert.strictEqual(getPlanPriceZar('pro', 'monthly'), 299);
    assert.strictEqual(getPlanPriceZar('pro', 'annual'), 2691);
    assert.strictEqual(getAnnualSavingsZar('pro').savingsZar, 299 * 12 - 2691);

    assert.strictEqual(getPlanPriceZar('team', 'monthly'), 660);
    assert.strictEqual(getPlanPriceZar('team', 'annual'), 5940);
    assert.strictEqual(getAnnualSavingsZar('team').savingsZar, 660 * 12 - 5940);

    assert.strictEqual(getPlanPriceZar('enterprise', 'monthly'), 1990);
    assert.strictEqual(getPlanPriceZar('enterprise', 'annual'), 17910);
    assert.strictEqual(getAnnualSavingsZar('enterprise').savingsZar, 1990 * 12 - 17910);

    for (const id of ['pro', 'team', 'enterprise'] as const) {
      assert.deepStrictEqual(PLAN_CATALOG[id].supportedBillingCycles, ['monthly', 'annual']);
    }
  });

  it('exposes canonical prepaid credit packs with authoritative ZAR pricing and 15% SA VAT', () => {
    const packs = listCreditPacks();
    assert.strictEqual(packs.length, 3);
    assert.strictEqual(CREDIT_PACK_CATALOG.pack_5.credits, 5);
    assert.strictEqual(CREDIT_PACK_CATALOG.pack_5.priceZar, 495);
    assert.strictEqual(CREDIT_PACK_CATALOG.pack_15.credits, 15);
    assert.strictEqual(CREDIT_PACK_CATALOG.pack_15.priceZar, 1185);
    assert.strictEqual(CREDIT_PACK_CATALOG.pack_50.credits, 50);
    assert.strictEqual(CREDIT_PACK_CATALOG.pack_50.priceZar, 2950);

    const pack15 = getCreditPackDefinition('pack_15');
    assert.ok(pack15);
    const vat = calculateVatBreakdownZar(pack15.priceZar);
    assert.strictEqual(vat.grossZar, 1185);
    assert.strictEqual(vat.vatRate, 0.15);
    assert.strictEqual(Math.round((vat.subtotalZar + vat.vatZar) * 100) / 100, 1185);
  });
});

describe('PaymentGatewayService annual & credit-pack checkouts', () => {
  const provider = new PayFastPaymentProvider({
    merchantId: '10000100',
    merchantKey: '46f0cd694581a',
    passphrase: 'test-passphrase-123',
    sandbox: true,
    returnUrl: 'https://capewise.co.za/app/settings?tab=billing&billing=success',
    cancelUrl: 'https://capewise.co.za/app/settings?tab=billing&billing=cancelled',
    notifyUrl: 'https://capewise.co.za/api/billing/webhook',
  });
  const gateway = new PaymentGatewayService({
    provider,
    db: null,
    secretKey: 'test-signing-secret',
  });

  it('sets frequency=3 for monthly subscriptions and frequency=6 + annual ZAR total for annual subscriptions', async () => {
    const monthly = await gateway.createSubscriptionCheckoutSession({
      tenantId: 'tenant-1',
      planId: 'pro',
      billingCycle: 'monthly',
      buyerEmail: 'admin@firm.co.za',
      returnUrl: 'https://capewise.co.za/app/settings?tab=billing&billing=success',
      cancelUrl: 'https://capewise.co.za/app/settings?tab=billing&billing=cancelled',
    });
    const monthlyParams = new URL(monthly.checkoutUrl).searchParams;
    assert.strictEqual(monthlyParams.get('frequency'), '3');
    assert.strictEqual(monthlyParams.get('amount'), '299.00');
    assert.strictEqual(monthlyParams.get('recurring_amount'), '299.00');
    assert.strictEqual(monthlyParams.get('custom_str3'), 'subscription');
    assert.strictEqual(monthlyParams.get('custom_str4'), 'monthly');

    const annual = await gateway.createSubscriptionCheckoutSession({
      tenantId: 'tenant-1',
      planId: 'pro',
      billingCycle: 'annual',
      buyerEmail: 'admin@firm.co.za',
      returnUrl: 'https://capewise.co.za/app/settings?tab=billing&billing=success',
      cancelUrl: 'https://capewise.co.za/app/settings?tab=billing&billing=cancelled',
    });
    const annualParams = new URL(annual.checkoutUrl).searchParams;
    assert.strictEqual(annualParams.get('frequency'), '6');
    assert.strictEqual(annualParams.get('amount'), '2691.00');
    assert.strictEqual(annualParams.get('recurring_amount'), '2691.00');
    assert.strictEqual(annualParams.get('custom_str3'), 'subscription');
    assert.strictEqual(annualParams.get('custom_str4'), 'annual');
  });

  it('creates one-off credit-pack checkout sessions tagged custom_str3=credit_pack with server-authoritative price', async () => {
    const session = await gateway.createCreditPackCheckoutSession({
      tenantId: 'tenant-1',
      packId: 'pack_15',
      buyerEmail: 'admin@firm.co.za',
      returnUrl: 'https://capewise.co.za/app/settings?tab=billing&billing=credits_success',
      cancelUrl: 'https://capewise.co.za/app/settings?tab=billing&billing=cancelled',
    });
    const params = new URL(session.checkoutUrl).searchParams;
    assert.strictEqual(params.get('amount'), '1185.00');
    assert.strictEqual(params.get('subscription_type'), null);
    assert.strictEqual(params.get('custom_str1'), 'tenant-1');
    assert.strictEqual(params.get('custom_str2'), 'pack_15');
    assert.strictEqual(params.get('custom_str3'), 'credit_pack');
    assert.strictEqual(params.get('custom_str4'), '15');
    assert.ok(params.get('signature'), 'PayFast signature must be generated');
  });
});

describe('SubscriptionWebhookProcessor annual renewal & idempotency', () => {
  it('activates a 12-month annual subscription period and ignores duplicate pf_payment_id ITNs', async () => {
    const db = createInMemoryFirestore();
    const processor = new SubscriptionWebhookProcessor({ db });

    const first = await processor.process({
      tenantId: 'tenant-annual',
      planId: 'team',
      billingCycle: 'annual',
      status: 'COMPLETE',
      gatewayPaymentId: 'pf_annual_001',
      gatewayId: 'payfast',
      gatewayToken: 'tok_annual_1',
    });

    assert.strictEqual(first.success, true);
    assert.strictEqual(first.alreadyProcessed, false);
    assert.strictEqual(first.subscription?.billingCycle, 'annual');
    assert.strictEqual(first.subscription?.annualPriceZar, 5940);

    const start = new Date(first.subscription!.currentPeriodStart);
    const end = new Date(first.subscription!.currentPeriodEnd);
    const diffDays = Math.round((end.getTime() - start.getTime()) / (24 * 60 * 60 * 1000));
    assert.ok(diffDays >= 364 && diffDays <= 366, `Expected ~365-day annual period, got ${diffDays} days`);

    // Duplicate ITN must be idempotent
    const duplicate = await processor.process({
      tenantId: 'tenant-annual',
      planId: 'team',
      billingCycle: 'annual',
      status: 'COMPLETE',
      gatewayPaymentId: 'pf_annual_001',
      gatewayId: 'payfast',
      gatewayToken: 'tok_annual_1',
    });
    assert.strictEqual(duplicate.success, true);
    assert.strictEqual(duplicate.alreadyProcessed, true);
  });
});

describe('CreditBalanceStore atomic ledger & cross-tenant isolation', () => {
  it('grants credits idempotently from verified PayFast ITNs and records VAT receipt', async () => {
    const db = createInMemoryFirestore();
    const creditStore = new CreditBalanceStore({ db });

    const first = await creditStore.grantCreditsFromPayment({
      tenantId: 'tenant-a',
      packId: 'pack_5',
      gatewayPaymentId: 'pf_pack_001',
      gatewayId: 'payfast',
      status: 'COMPLETE',
      amountZar: 495,
    });
    assert.strictEqual(first.success, true);
    assert.strictEqual(first.alreadyProcessed, false);
    assert.strictEqual(first.creditBalance?.balance, 5);
    assert.strictEqual(first.creditBalance?.lifetimeGranted, 5);
    assert.ok(first.ledgerEvent?.id);

    // Replay same pf_payment_id -> must not double-grant
    const replay = await creditStore.grantCreditsFromPayment({
      tenantId: 'tenant-a',
      packId: 'pack_5',
      gatewayPaymentId: 'pf_pack_001',
      gatewayId: 'payfast',
      status: 'COMPLETE',
      amountZar: 495,
    });
    assert.strictEqual(replay.alreadyProcessed, true);
    assert.strictEqual(replay.creditBalance?.balance, 5);

    const events = await creditStore.listUsageEvents('tenant-a');
    assert.strictEqual(events.length, 1);
    assert.strictEqual(events[0].eventType, 'ENTITLEMENT_GRANTED');
    assert.strictEqual(events[0].units, 5);
  });

  it('prevents double-spend under concurrent reservations and supports consume + reverse + cross-tenant guard', async () => {
    const db = createInMemoryFirestore();
    const creditStore = new CreditBalanceStore({ db });

    await creditStore.grantCreditsFromPayment({
      tenantId: 'tenant-race',
      packId: 'pack_5',
      gatewayPaymentId: 'pf_race_1',
      gatewayId: 'payfast',
      status: 'COMPLETE',
      amountZar: 495,
    });

    // Reserve & consume 4 credits first so only 1 remains
    for (let i = 0; i < 4; i++) {
      const opId = `req-init-${i}`;
      const r = await creditStore.reserveCredit({
        tenantId: 'tenant-race',
        operationId: opId,
        correlationId: opId,
      });
      assert.strictEqual(r.reserved, true);
      const c = await creditStore.consumeReservation({
        tenantId: 'tenant-race',
        operationId: opId,
      });
      assert.strictEqual(c.consumed, true);
    }

    const beforeRace = await creditStore.getBalance('tenant-race');
    assert.strictEqual(beforeRace.balance, 1);

    // Fire 2 concurrent reservations against the last remaining credit
    const [r1, r2] = await Promise.all([
      creditStore.reserveCredit({ tenantId: 'tenant-race', operationId: 'race-1', correlationId: 'race-1' }),
      creditStore.reserveCredit({ tenantId: 'tenant-race', operationId: 'race-2', correlationId: 'race-2' }),
    ]);

    const succeeded = [r1, r2].filter((r) => r.reserved);
    const denied = [r1, r2].filter((r) => !r.reserved);
    assert.strictEqual(succeeded.length, 1, 'Exactly one concurrent reservation must succeed');
    assert.strictEqual(denied.length, 1, 'Second concurrent reservation must fail');
    assert.strictEqual(denied[0].reason, 'INSUFFICIENT_CREDITS');

    const winningOpId = succeeded[0].operationId;

    // Cross-tenant consume/reverse must be rejected
    const hijackConsume = await creditStore.consumeReservation({
      tenantId: 'other-tenant',
      operationId: winningOpId,
    });
    assert.strictEqual(hijackConsume.consumed, false);
    assert.strictEqual(hijackConsume.reason, 'CROSS_TENANT_DENIED');

    const hijackReverse = await creditStore.reverseReservation({
      tenantId: 'other-tenant',
      operationId: winningOpId,
      reason: 'hijack',
    });
    assert.strictEqual(hijackReverse.reversed, false);
    assert.strictEqual(hijackReverse.reason, 'CROSS_TENANT_DENIED');

    // Reversing restores the 1 available credit and writes USAGE_REVERSED
    const reversed = await creditStore.reverseReservation({
      tenantId: 'tenant-race',
      operationId: winningOpId,
      reason: 'PDF_GENERATION_FAILED',
    });
    assert.strictEqual(reversed.reversed, true);
    assert.strictEqual(reversed.remainingBalance, 1);
    assert.strictEqual(reversed.reservedTotal, 0);

    const events = await creditStore.listUsageEvents('tenant-race', 50);
    const types = events.map((e) => e.eventType);
    assert.ok(types.includes('ENTITLEMENT_GRANTED'));
    assert.ok(types.includes('USAGE_RESERVED'));
    assert.ok(types.includes('USAGE_CONSUMED'));
    assert.ok(types.includes('USAGE_REVERSED'));
  });

  it('rejects underpaid, missing, zero, or negative amounts before writing to Firestore', async () => {
    const db = createInMemoryFirestore();
    const creditStore = new CreditBalanceStore({ db });

    const invalidAmounts = [1.0, 2949.98, 0, -100, Number.NaN, Number.POSITIVE_INFINITY, undefined as unknown as number];
    for (let i = 0; i < invalidAmounts.length; i++) {
      const res = await creditStore.grantCreditsFromPayment({
        tenantId: 'tenant-underpaid',
        packId: 'pack_50',
        gatewayPaymentId: `pf_underpaid_${i}`,
        gatewayId: 'payfast',
        status: 'COMPLETE',
        amountZar: invalidAmounts[i],
      });
      assert.strictEqual(res.success, false, `Expected failure for amountZar=${String(invalidAmounts[i])}`);
      assert.strictEqual(res.alreadyProcessed, false);
      assert.strictEqual(res.message, 'AMOUNT_MISMATCH');
    }

    const balanceAfterReject = await creditStore.getBalance('tenant-underpaid');
    assert.strictEqual(balanceAfterReject.balance, 0);
    assert.strictEqual(balanceAfterReject.lifetimeGranted, 0);
    assert.strictEqual((await creditStore.listUsageEvents('tenant-underpaid')).length, 0);

    // Within 0.01 ZAR tolerance (2949.99) and exact catalog price (2950.00) must succeed
    const withinTolerance = await creditStore.grantCreditsFromPayment({
      tenantId: 'tenant-underpaid',
      packId: 'pack_50',
      gatewayPaymentId: 'pf_tol_ok',
      gatewayId: 'payfast',
      status: 'COMPLETE',
      amountZar: 2949.99,
    });
    assert.strictEqual(withinTolerance.success, true);
    assert.strictEqual(withinTolerance.creditsGranted, 50);

    const exactPrice = await creditStore.grantCreditsFromPayment({
      tenantId: 'tenant-exact',
      packId: 'pack_50',
      gatewayPaymentId: 'pf_exact_ok',
      gatewayId: 'payfast',
      status: 'COMPLETE',
      amountZar: 2950.0,
    });
    assert.strictEqual(exactPrice.success, true);
    assert.strictEqual(exactPrice.creditsGranted, 50);
  });
});

describe('BillingEntitlementResolver credit_pack fallback', () => {
  it('falls back to credit_pack when monthly subscription quota is exhausted', async () => {
    const resolver = new BillingEntitlementResolver({
      getSubscription: async () => ({
        tenantId: 'tenant-1',
        planId: 'free',
        status: 'active',
        currentPeriodStart: new Date(Date.now() - 86_400_000).toISOString(),
        currentPeriodEnd: new Date(Date.now() + 29 * 86_400_000).toISOString(),
        exportQuota: 5,
        exportsUsed: 5,
        maxUsers: 1,
        monthlyPriceZar: 0,
        cancelAtPeriodEnd: false,
        updatedAt: new Date().toISOString(),
      }),
      getCreditBalance: async () => 3,
    });

    const result = await resolver.resolve({ tenantId: 'tenant-1' });
    assert.strictEqual(result.entitled, true);
    assert.strictEqual(result.entitlementSource, 'credit_pack');
    assert.strictEqual(result.creditBalance, 3);
  });

  it('denies when both monthly quota and prepaid credits are exhausted', async () => {
    const resolver = new BillingEntitlementResolver({
      getSubscription: async () => ({
        tenantId: 'tenant-1',
        planId: 'free',
        status: 'active',
        currentPeriodStart: new Date(Date.now() - 86_400_000).toISOString(),
        currentPeriodEnd: new Date(Date.now() + 29 * 86_400_000).toISOString(),
        exportQuota: 5,
        exportsUsed: 5,
        maxUsers: 1,
        monthlyPriceZar: 0,
        cancelAtPeriodEnd: false,
        updatedAt: new Date().toISOString(),
      }),
      getCreditBalance: async () => 0,
    });

    const result = await resolver.resolve({ tenantId: 'tenant-1' });
    assert.strictEqual(result.entitled, false);
    assert.strictEqual(result.reason, 'QUOTA_EXHAUSTED');
  });
});

describe('createPlanningDossierHandler prepaid credit lifecycle', () => {
  function makeMockResponse() {
    const res: any = {
      statusCode: 200,
      headers: {} as Record<string, string>,
      body: null as any,
      setHeader(k: string, v: string) {
        this.headers[k.toLowerCase()] = v;
      },
      status(code: number) {
        this.statusCode = code;
        return this;
      },
      json(payload: any) {
        this.body = payload;
        return this;
      },
      send(payload: any) {
        this.body = payload;
        return this;
      },
    };
    return res as Response & { statusCode: number; headers: Record<string, string>; body: any };
  }

  it('reserves and consumes a prepaid credit on successful dossier generation', async () => {
    const db = createInMemoryFirestore();
    const creditStore = new CreditBalanceStore({ db });
    await creditStore.grantCreditsFromPayment({
      tenantId: 'tenant-credit',
      packId: 'pack_5',
      gatewayPaymentId: 'pf_dossier_ok',
      gatewayId: 'payfast',
      status: 'COMPLETE',
      amountZar: 495,
    });

    const ledgerMap = new Map<string, any>();
    const handler = createPlanningDossierHandler({
      getDb: () => db,
      sanitizeAgentText: (v: string) => String(v ?? ''),
      clampInt: (v: unknown, fb: number) => (Number.isFinite(Number(v)) ? Math.round(Number(v)) : fb),
      planningError: (res: any, err: any) => res.status(500).json({ error: String(err?.message || err) }),
      resolvePlanningTenant: async () => ({ tenantId: 'tenant-credit' }),
      verificationLedger: {
        set: (k: string, v: any) => ledgerMap.set(k, v),
      },
    });

    const req = {
      body: {
        address: '12 Kloof St, Gardens, Cape Town',
        suburb: 'Gardens',
        coordinates: [18.412, -33.928],
        erfNumber: 'ERF 1234',
        zoningCode: 'GR2',
        extentM2: 450,
        valuationZar: 4200000,
      },
      auth: { identity: { uid: 'u1', email: 'planner@firm.co.za', role: 'tenant_member' } },
      entitlementSource: 'credit_pack',
    } as unknown as Request;

    const res = makeMockResponse();
    await handler(req, res);

    assert.strictEqual(res.statusCode, 200);
    const after = await creditStore.getBalance('tenant-credit');
    assert.strictEqual(after.balance, 4);
    assert.strictEqual(after.reserved, 0);
    assert.strictEqual(after.lifetimeConsumed, 1);
  });

  it('reverses the reserved prepaid credit automatically if dossier generation fails', async () => {
    const db = createInMemoryFirestore();
    const creditStore = new CreditBalanceStore({ db });
    await creditStore.grantCreditsFromPayment({
      tenantId: 'tenant-fail',
      packId: 'pack_5',
      gatewayPaymentId: 'pf_dossier_fail',
      gatewayId: 'payfast',
      status: 'COMPLETE',
      amountZar: 495,
    });

    const handler = createPlanningDossierHandler({
      getDb: () => db,
      sanitizeAgentText: (v: string) => String(v ?? ''),
      clampInt: (v: unknown, fb: number) => (Number.isFinite(Number(v)) ? Math.round(Number(v)) : fb),
      planningError: (res: any, err: any) => res.status(500).json({ error: String(err?.message || err) }),
      resolvePlanningTenant: async () => ({ tenantId: 'tenant-fail' }),
      verificationLedger: {
        set: () => {
          throw new Error('Simulated ledger persistence failure during dossier generation');
        },
      },
    });

    const req = {
      body: {
        address: '12 Kloof St, Gardens, Cape Town',
        suburb: 'Gardens',
        coordinates: [18.412, -33.928],
        erfNumber: 'ERF 1234',
        zoningCode: 'GR2',
        extentM2: 450,
        valuationZar: 4200000,
      },
      auth: { identity: { uid: 'u1', email: 'planner@firm.co.za', role: 'tenant_member' } },
      entitlementSource: 'credit_pack',
    } as unknown as Request;

    const res = makeMockResponse();
    await handler(req, res);

    assert.strictEqual(res.statusCode, 500);
    const after = await creditStore.getBalance('tenant-fail');
    assert.strictEqual(after.balance, 5, 'Failed dossier must automatically refund reserved credit');
    assert.strictEqual(after.reserved, 0);
    assert.strictEqual(after.lifetimeConsumed, 0);

    const events = await creditStore.listUsageEvents('tenant-fail', 20);
    assert.ok(events.some((e) => e.eventType === 'USAGE_REVERSED'), 'USAGE_REVERSED ledger entry must be written');
  });
});
