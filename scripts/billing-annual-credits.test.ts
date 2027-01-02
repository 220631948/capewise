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
import fs from 'node:fs';
import path from 'node:path';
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
  MockPaymentProvider,
  PaymentGatewayService,
  PayFastPaymentProvider,
} from '../src/services/commercial/PaymentGatewayService';
import { SubscriptionWebhookProcessor } from '../src/services/billing/SubscriptionWebhookProcessor';
import {
  SubscriptionStore,
  evaluateAnnualQuotaWindow,
  isQuotaWindowExpired,
} from '../src/services/billing/SubscriptionStore';
import { CreditBalanceStore } from '../src/services/billing/CreditBalanceStore';
import { BillingEntitlementResolver } from '../src/services/billing/BillingEntitlementResolver';
import { createRequireEntitlement } from '../src/server/requireEntitlement';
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

describe('Annual monthly quota rollover & legacy record compatibility', () => {
  function makeMockRes() {
    const res: any = {
      statusCode: 200,
      body: undefined as any,
      status(code: number) {
        this.statusCode = code;
        return this;
      },
      json(payload: any) {
        this.body = payload;
        return this;
      },
    };
    return res as Response & { statusCode: number; body: any };
  }

  it('initializes quotaPeriodEnd (+1 month) and clears activeReservations on annual renewal', async () => {
    const db = createInMemoryFirestore();
    const store = new SubscriptionStore({ db });
    const processor = new SubscriptionWebhookProcessor({ db });

    // Seed stale reservation before renewal
    await store.upsertSubscription({
      tenantId: 'tenant-annual-init',
      planId: 'pro',
      billingCycle: 'annual',
      status: 'active',
      currentPeriodStart: '2025-01-15T00:00:00.000Z',
      currentPeriodEnd: '2026-01-15T00:00:00.000Z',
      exportQuota: 50,
      exportsUsed: 50,
      activeReservations: {
        stale_res: {
          id: 'stale_res',
          createdAt: '2026-01-14T23:55:00.000Z',
          expiresAt: '2026-01-16T00:00:00.000Z',
        },
      },
      updatedAt: '2026-01-14T23:55:00.000Z',
    });

    const start = new Date('2026-01-15T00:00:00.000Z');
    const result = await processor.process({
      tenantId: 'tenant-annual-init',
      planId: 'pro',
      billingCycle: 'annual',
      status: 'COMPLETE',
      gatewayPaymentId: 'pf_annual_quota_001',
      gatewayId: 'payfast',
      subscriptionToken: 'pf-mandate-annual-001',
      now: start,
    });

    assert.strictEqual(result.success, true);
    assert.strictEqual(result.subscription?.currentPeriodStart, '2026-01-15T00:00:00.000Z');
    assert.strictEqual(result.subscription?.currentPeriodEnd, '2027-01-15T00:00:00.000Z');
    assert.strictEqual(result.subscription?.quotaPeriodEnd, '2026-02-15T00:00:00.000Z');
    assert.deepStrictEqual(result.subscription?.activeReservations, {});

    // Monthly subscription keeps quotaPeriodEnd = null
    const monthly = await processor.process({
      tenantId: 'tenant-monthly-init',
      planId: 'pro',
      billingCycle: 'monthly',
      status: 'COMPLETE',
      gatewayPaymentId: 'pf_monthly_quota_001',
      gatewayId: 'payfast',
      subscriptionToken: 'pf-mandate-monthly-001',
      now: start,
    });
    assert.strictEqual(monthly.success, true);
    assert.strictEqual(monthly.subscription?.quotaPeriodEnd, null);
  });

  it('enforces 402 QUOTA_EXHAUSTED within an active month and rolls over cleanly across monthly boundaries', async () => {
    const db = createInMemoryFirestore();
    const store = new SubscriptionStore({ db });
    const periodStart = '2026-01-15T00:00:00.000Z';
    const periodEnd = '2027-01-15T00:00:00.000Z';

    await store.upsertSubscription({
      tenantId: 'tenant-annual-rollover',
      planId: 'pro',
      billingCycle: 'annual',
      status: 'active',
      currentPeriodStart: periodStart,
      currentPeriodEnd: periodEnd,
      quotaPeriodEnd: '2026-02-15T00:00:00.000Z',
      exportQuota: 2,
      exportsUsed: 2,
      activeReservations: {
        old_res: {
          id: 'old_res',
          createdAt: '2026-02-14T23:55:00.000Z',
          expiresAt: '2026-02-16T00:00:00.000Z',
        },
      },
      updatedAt: '2026-02-14T23:55:00.000Z',
    });

    // 1. Within month 1: quota exhausted -> 402 QUOTA_EXHAUSTED
    const insideMonth1 = new Date('2026-02-10T12:00:00.000Z');
    const preCheck = await store.checkExportEntitlement('tenant-annual-rollover', { now: insideMonth1 });
    assert.strictEqual(preCheck.allowed, false);
    assert.strictEqual(preCheck.exportsUsed, 2);

    const mwMonth1 = createRequireEntitlement(
      {
        getSubscription: (tid) => store.getSubscription(tid),
        now: () => insideMonth1,
      },
      'dossier_export',
      { enforceQuota: true }
    );
    const resMonth1 = makeMockRes();
    let nextCalledMonth1 = false;
    await mwMonth1(
      { auth: { identity: { tenantId: 'tenant-annual-rollover', role: 'tenant_member' } } } as any,
      resMonth1,
      () => {
        nextCalledMonth1 = true;
      }
    );
    assert.strictEqual(nextCalledMonth1, false);
    assert.strictEqual(resMonth1.statusCode, 402);
    assert.strictEqual(resMonth1.body?.code, 'QUOTA_EXHAUSTED');

    // 2. Immediately after month 1 boundary: read paths report 0 exports used
    const month2 = new Date('2026-02-15T00:00:01.000Z');
    const readCheck = await store.checkExportEntitlement('tenant-annual-rollover', { now: month2 });
    assert.strictEqual(readCheck.allowed, true);
    assert.strictEqual(readCheck.exportsUsed, 0);
    assert.strictEqual(readCheck.remaining, 2);
    assert.strictEqual(readCheck.currentPeriodEnd, periodEnd);

    const resolver = new BillingEntitlementResolver({
      getSubscription: (tid) => store.getSubscription(tid),
      now: () => month2,
    });
    const resolved = await resolver.resolve({ tenantId: 'tenant-annual-rollover' });
    assert.strictEqual(resolved.entitled, true);
    assert.strictEqual(resolved.exportsUsed, 0);
    assert.strictEqual(resolved.currentPeriodEnd, periodEnd);

    const mwMonth2 = createRequireEntitlement(
      {
        getSubscription: (tid) => store.getSubscription(tid),
        now: () => month2,
      },
      'dossier_export',
      { enforceQuota: true }
    );
    const resMonth2 = makeMockRes();
    let nextCalledMonth2 = false;
    await mwMonth2(
      { auth: { identity: { tenantId: 'tenant-annual-rollover', role: 'tenant_member' } } } as any,
      resMonth2,
      () => {
        nextCalledMonth2 = true;
      }
    );
    assert.strictEqual(nextCalledMonth2, true);

    // 3. reserveExportQuota rolls over inside transaction, clears stale reservations, advances quotaPeriodEnd, preserves annual period
    const reserved = await store.reserveExportQuota('tenant-annual-rollover', {
      now: month2,
      reservationId: 'res_month2',
    });
    assert.strictEqual(reserved.allowed, true);
    assert.strictEqual(reserved.exportsUsed, 0);
    assert.strictEqual(reserved.reservedCount, 1);
    assert.strictEqual(reserved.currentPeriodEnd, periodEnd);

    const afterReserve = await store.getSubscription('tenant-annual-rollover');
    assert.strictEqual(afterReserve?.currentPeriodStart, periodStart);
    assert.strictEqual(afterReserve?.currentPeriodEnd, periodEnd);
    assert.strictEqual(afterReserve?.quotaPeriodEnd, '2026-03-15T00:00:00.000Z');
    assert.strictEqual(afterReserve?.exportsUsed, 0);
    assert.deepStrictEqual(Object.keys(afterReserve?.activeReservations || {}), ['res_month2']);

    // 4. Skipping ahead into month 12 advances quotaPeriodEnd and clamps to currentPeriodEnd
    const month12 = new Date('2026-12-20T00:00:00.000Z');
    const usageMonth12 = await store.recordExportUsage('tenant-annual-rollover', { now: month12 });
    assert.strictEqual(usageMonth12.allowed, true);
    assert.strictEqual(usageMonth12.exportsUsed, 1);
    assert.strictEqual(usageMonth12.currentPeriodEnd, periodEnd);

    const afterMonth12 = await store.getSubscription('tenant-annual-rollover');
    assert.strictEqual(afterMonth12?.currentPeriodStart, periodStart);
    assert.strictEqual(afterMonth12?.currentPeriodEnd, periodEnd);
    assert.strictEqual(afterMonth12?.quotaPeriodEnd, periodEnd);
    assert.deepStrictEqual(afterMonth12?.activeReservations, {});
  });

  it('supports legacy annual records without quotaPeriodEnd by deriving month 1 from currentPeriodStart', async () => {
    const db = createInMemoryFirestore();
    const store = new SubscriptionStore({ db });
    const periodStart = '2026-01-31T00:00:00.000Z';
    const periodEnd = '2027-01-31T00:00:00.000Z';

    await store.upsertSubscription({
      tenantId: 'tenant-annual-legacy',
      planId: 'team',
      billingCycle: 'annual',
      status: 'active',
      currentPeriodStart: periodStart,
      currentPeriodEnd: periodEnd,
      exportQuota: 200,
      exportsUsed: 200,
      updatedAt: '2026-02-15T00:00:00.000Z',
    });

    // Still inside month 1 (Feb 20 < Feb 28 clamped boundary): quota still exhausted
    const beforeBoundary = new Date('2026-02-20T00:00:00.000Z');
    const legacySub = (await store.getSubscription('tenant-annual-legacy'))!;
    assert.strictEqual(isQuotaWindowExpired(legacySub, beforeBoundary.getTime()), false);
    const blocked = await store.recordExportUsage('tenant-annual-legacy', { now: beforeBoundary });
    assert.strictEqual(blocked.allowed, false);
    assert.strictEqual(blocked.exportsUsed, 200);

    // After Feb 28 clamped boundary: rolls over and persists quotaPeriodEnd without changing annual period
    const afterBoundary = new Date('2026-03-01T00:00:00.000Z');
    const windowState = evaluateAnnualQuotaWindow(legacySub, afterBoundary.getTime());
    assert.strictEqual(windowState.expired, true);
    assert.strictEqual(windowState.currentQuotaPeriodEnd, '2026-02-28T00:00:00.000Z');
    assert.strictEqual(windowState.nextQuotaPeriodEnd, '2026-03-28T00:00:00.000Z');

    const rolled = await store.recordExportUsage('tenant-annual-legacy', { now: afterBoundary });
    assert.strictEqual(rolled.allowed, true);
    assert.strictEqual(rolled.exportsUsed, 1);
    assert.strictEqual(rolled.remaining, 199);

    const persisted = await store.getSubscription('tenant-annual-legacy');
    assert.strictEqual(persisted?.currentPeriodStart, periodStart);
    assert.strictEqual(persisted?.currentPeriodEnd, periodEnd);
    assert.strictEqual(persisted?.quotaPeriodEnd, '2026-03-28T00:00:00.000Z');
  });
});

describe('Hosted zero-charge PayFast payment method updates', () => {
  it('generates zero-charge PayFast hosted recurring update URLs for sandbox and live hosts', async () => {
    const returnUrl = 'https://capewise.co.za/app/settings?tab=billing&billing=card_updated';
    const mandateToken = 'pf-sub-mandate-998877';

    const sandboxGateway = new PaymentGatewayService({
      provider: new PayFastPaymentProvider({
        merchantId: '10000100',
        merchantKey: '46f0cd694581a',
        passphrase: 'test-passphrase-123',
        isSandbox: true,
      }),
      db: null as any,
      secretKey: 'test-signing-secret',
    });

    const sandboxSession = await sandboxGateway.createPaymentMethodUpdateSession({
      tenantId: 'tenant-1',
      subscriptionToken: mandateToken,
      returnUrl,
    });
    assert.strictEqual(sandboxSession.amountZar, 0);
    assert.strictEqual(sandboxSession.isCardUpdate, true);
    assert.strictEqual(sandboxSession.isMock, false);
    assert.strictEqual(
      sandboxSession.checkoutUrl,
      `https://sandbox.payfast.co.za/eng/recurring/update/${encodeURIComponent(mandateToken)}?return=${encodeURIComponent(returnUrl)}`
    );
    const sandboxUrl = new URL(sandboxSession.checkoutUrl);
    assert.strictEqual(sandboxUrl.searchParams.get('amount'), null);
    assert.strictEqual(sandboxUrl.searchParams.get('billing_date'), null);
    assert.strictEqual(sandboxUrl.searchParams.get('recurring_amount'), null);

    const liveGateway = new PaymentGatewayService({
      provider: new PayFastPaymentProvider({
        merchantId: '10000100',
        merchantKey: '46f0cd694581a',
        passphrase: 'test-passphrase-123',
        isSandbox: false,
      }),
      db: null as any,
      secretKey: 'test-signing-secret',
    });

    const liveSession = await liveGateway.createPaymentMethodUpdateSession({
      tenantId: 'tenant-1',
      subscriptionToken: mandateToken,
      returnUrl,
    });
    assert.strictEqual(liveSession.amountZar, 0);
    assert.strictEqual(
      liveSession.checkoutUrl,
      `https://www.payfast.co.za/eng/recurring/update/${encodeURIComponent(mandateToken)}?return=${encodeURIComponent(returnUrl)}`
    );
  });

  it('generates a zero-charge redirect URL for MockPaymentProvider and rejects missing tokens', async () => {
    const mockGateway = new PaymentGatewayService({
      provider: new MockPaymentProvider(),
      db: null as any,
      secretKey: 'test-signing-secret',
    });

    const session = await mockGateway.createPaymentMethodUpdateSession({
      tenantId: 'tenant-1',
      subscriptionToken: 'pf-sub-mandate-mock-1',
      returnUrl: 'https://capewise.co.za/app/settings?tab=billing&billing=card_updated',
    });
    assert.strictEqual(session.amountZar, 0);
    assert.strictEqual(session.isCardUpdate, true);
    assert.strictEqual(session.isMock, true);
    assert.match(session.checkoutUrl, /card_update=mock/);
    assert.doesNotMatch(session.checkoutUrl, /[?&]amount=/);

    await assert.rejects(
      () =>
        mockGateway.createPaymentMethodUpdateSession({
          tenantId: 'tenant-1',
          subscriptionToken: '   ',
          returnUrl: 'https://capewise.co.za/app/settings?tab=billing&billing=card_updated',
        }),
      /MISSING_SUBSCRIPTION_TOKEN/
    );
  });

  it('routes paymentMethodUpdate: true in server.ts to hosted card update and returns 409 without gatewaySubscriptionToken', () => {
    const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
    const cardUpdateBranchIdx = serverSrc.indexOf('if (body.paymentMethodUpdate === true)');
    const subCheckoutBranchIdx = serverSrc.indexOf('if (body.planId !== undefined)');
    assert.ok(cardUpdateBranchIdx > 0, 'server.ts must branch explicitly on body.paymentMethodUpdate === true');
    assert.ok(
      cardUpdateBranchIdx < subCheckoutBranchIdx,
      'paymentMethodUpdate branch must run before the full-price planId subscription checkout branch'
    );

    const cardUpdateBlock = serverSrc.slice(cardUpdateBranchIdx, subCheckoutBranchIdx);
    assert.match(cardUpdateBlock, /createPaymentMethodUpdateSession/);
    assert.match(cardUpdateBlock, /res\.status\(409\)/);
    assert.match(cardUpdateBlock, /SUBSCRIPTION_TOKEN_REQUIRED/);
    assert.doesNotMatch(cardUpdateBlock, /recordPendingPlanReplacement/);
    assert.doesNotMatch(cardUpdateBlock, /createSubscriptionCheckoutSession/);

    assert.match(serverSrc, /canUpdatePaymentMethod:\s*isPaidActive\s*&&\s*hasGatewayToken/);
  });
});
