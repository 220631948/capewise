/**
 * ============================================================
 * FILE: scripts/billing-subscriptions.test.ts
 * PURPOSE:
 *   Comprehensive test suite for self-serve ZAR recurring PayFast subscriptions,
 *   atomic ITN webhook processing & idempotency, period-end cancellation,
 *   manage_billing authorization gating, and seat-enforced member invites.
 *
 * RUN:
 *   npx tsx --test scripts/billing-subscriptions.test.ts
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import {
  PLAN_CATALOG,
  calculateVatBreakdownZar,
  formatWatchlistQuota,
  isPaidPlanTier,
  isWatchlistCadenceAllowed,
  listPublicPlans,
} from '../src/services/billing/planCatalog.ts';
import {
  PaymentGatewayService,
  PayFastPaymentProvider,
  resolvePaymentProvider,
} from '../src/services/commercial/PaymentGatewayService.ts';
import { SubscriptionWebhookProcessor } from '../src/services/billing/SubscriptionWebhookProcessor.ts';
import { SubscriptionStore } from '../src/services/billing/SubscriptionStore.ts';
import { TransactionLedger } from '../src/services/billing/TransactionLedger.ts';
import { InviteEmailService } from '../src/services/tenancy/InviteEmailService.ts';
import { canManageBilling } from '../src/lib/roles.ts';

function createFakeFirestore() {
  const store = new Map<string, Record<string, any>>();

  const makeDocRef = (collName: string, docId: string) => {
    const key = `${collName}/${docId}`;
    return {
      _key: key,
      get: async () => ({
        exists: store.has(key),
        data: () => (store.has(key) ? { ...store.get(key) } : null),
      }),
      set: async (data: Record<string, any>, options?: { merge?: boolean }) => {
        if (options?.merge && store.has(key)) {
          store.set(key, { ...store.get(key), ...data });
        } else {
          store.set(key, { ...data });
        }
      },
    };
  };

  return {
    collection: (collName: string) => ({
      doc: (docId: string) => makeDocRef(collName, docId),
      where: (field: string, _op: string, val: any) => ({
        limit: (n: number) => ({
          get: async () => {
            const matches: any[] = [];
            for (const [key, doc] of store.entries()) {
              if (key.startsWith(`${collName}/`) && doc[field] === val) {
                matches.push({
                  id: key.slice(collName.length + 1),
                  data: () => ({ ...doc }),
                });
                if (matches.length >= n) break;
              }
            }
            return { docs: matches, empty: matches.length === 0 };
          },
        }),
      }),
    }),
    runTransaction: async <T>(fn: (tx: any) => Promise<T>): Promise<T> => {
      const pendingWrites: Array<{ ref: any; data: any; options?: any }> = [];
      const tx = {
        get: async (ref: any) => ref.get(),
        set: (ref: any, data: any, options?: any) => {
          pendingWrites.push({ ref, data, options });
        },
        update: (ref: any, data: any) => {
          pendingWrites.push({ ref, data, options: { merge: true } });
        },
      };
      const result = await fn(tx);
      for (const w of pendingWrites) {
        await w.ref.set(w.data, w.options);
      }
      return result;
    },
    _store: store,
  };
}

describe('Billing & Plans — Plan Catalog, PayFast Recurring Checkout & VAT', () => {
  test('PLAN_CATALOG defines transparent ZAR tiers and 15% SA VAT breakdown', () => {
    const plans = listPublicPlans();
    assert.deepEqual(
      plans.map((p) => p.id),
      ['free', 'pro', 'team', 'enterprise']
    );
    assert.equal(PLAN_CATALOG.free.monthlyPriceZar, 0);
    assert.equal(PLAN_CATALOG.pro.monthlyPriceZar, 299);
    assert.equal(PLAN_CATALOG.team.monthlyPriceZar, 660);
    assert.equal(PLAN_CATALOG.enterprise.monthlyPriceZar, 1990);
    assert.equal(isPaidPlanTier('free'), false);
    assert.equal(isPaidPlanTier('pro'), true);
    assert.equal(isPaidPlanTier('team'), true);
    assert.equal(isPaidPlanTier('enterprise'), true);

    const vat = calculateVatBreakdownZar(299);
    assert.equal(vat.grossZar, 299);
    assert.equal(vat.subtotalZar, 260);
    assert.equal(vat.vatZar, 39);
  });

  test('PLAN_CATALOG defines watchlist quotas, monitorCadence, and automated alert feature copy across all four tiers', () => {
    assert.equal(PLAN_CATALOG.free.maxWatchlists, 1);
    assert.equal(PLAN_CATALOG.free.monitorCadence, 'weekly');
    assert.equal(PLAN_CATALOG.pro.maxWatchlists, 10);
    assert.equal(PLAN_CATALOG.pro.monitorCadence, 'daily');
    assert.equal(PLAN_CATALOG.team.maxWatchlists, 50);
    assert.equal(PLAN_CATALOG.team.monitorCadence, 'daily');
    assert.equal(PLAN_CATALOG.enterprise.maxWatchlists, null);
    assert.equal(PLAN_CATALOG.enterprise.monitorCadence, 'daily');

    assert.equal(formatWatchlistQuota(PLAN_CATALOG.free.maxWatchlists), '1');
    assert.equal(formatWatchlistQuota(PLAN_CATALOG.pro.maxWatchlists), '10');
    assert.equal(formatWatchlistQuota(PLAN_CATALOG.enterprise.maxWatchlists), 'Unlimited');

    assert.equal(isWatchlistCadenceAllowed('free', 'paused'), true);
    assert.equal(isWatchlistCadenceAllowed('free', 'weekly'), true);
    assert.equal(isWatchlistCadenceAllowed('free', 'daily'), false);
    assert.equal(isWatchlistCadenceAllowed('pro', 'daily'), true);
    assert.equal(isWatchlistCadenceAllowed('team', 'daily'), true);
    assert.equal(isWatchlistCadenceAllowed('enterprise', 'daily'), true);

    assert.ok(
      PLAN_CATALOG.free.features.some((f) => /1 active watchlist/i.test(f)),
      'Free tier must document 1 active watchlist preview limit'
    );
    for (const tier of ['pro', 'team', 'enterprise'] as const) {
      const joined = PLAN_CATALOG[tier].features.join(' ');
      assert.ok(/building-plan/i.test(joined), `${tier} tier must advertise CoCT building-plan alerts`);
      assert.ok(/HPOZ/i.test(joined), `${tier} tier must advertise HPOZ gazette alerts`);
      assert.ok(/zoning/i.test(joined), `${tier} tier must advertise zoning alerts`);
      assert.ok(/daily/i.test(joined), `${tier} tier must advertise daily alerts`);
    }
  });

  test('PayFastPaymentProvider creates signed recurring monthly subscription checkout URL', async () => {
    const passphrase = 'test_payfast_passphrase';
    const provider = new PayFastPaymentProvider({
      merchantId: '10000100',
      merchantKey: '46f0cd694581a',
      passphrase,
      isSandbox: true,
    });
    const fakeDb = createFakeFirestore();
    const gateway = new PaymentGatewayService({
      provider,
      db: fakeDb as any,
      secretKey: 'hmac-secret',
    });

    const session = await gateway.createSubscriptionCheckoutSession({
      planId: 'team',
      tenantId: 'tenant-alpha',
      userId: 'user-owner-1',
      buyerEmail: 'owner@alpha.co.za',
      returnUrl: 'https://capewise.co.za/app/settings?tab=billing&billing=success',
      cancelUrl: 'https://capewise.co.za/app/settings?tab=billing&billing=cancelled',
      notifyUrl: 'https://api.capewise.co.za/api/billing/webhook',
    });

    assert.equal(session.amountZar, 660);
    assert.equal(session.currency, 'ZAR');
    assert.equal(session.planId, 'team');
    assert.equal(session.maxUsers, 15);
    assert.equal(session.exportQuota, 200);
    assert.equal(session.billingCycle, 'monthly');

    const url = new URL(session.checkoutUrl);
    assert.equal(url.origin, 'https://sandbox.payfast.co.za');
    assert.equal(url.searchParams.get('subscription_type'), '1');
    assert.equal(url.searchParams.get('frequency'), '3');
    assert.equal(url.searchParams.get('cycles'), '0');
    assert.equal(url.searchParams.get('amount'), '660.00');
    assert.equal(url.searchParams.get('recurring_amount'), '660.00');
    assert.equal(url.searchParams.get('custom_str1'), 'tenant-alpha');
    assert.equal(url.searchParams.get('custom_str2'), 'team');
    assert.equal(url.searchParams.get('custom_str3'), 'subscription');
    assert.equal(url.searchParams.get('notify_url'), 'https://api.capewise.co.za/api/billing/webhook');

    // Verify PayFast MD5 signature matches params + passphrase
    const providedSig = url.searchParams.get('signature');
    assert.ok(providedSig, 'PayFast recurring URL must include MD5 signature');
    const withoutSig = new URLSearchParams(url.searchParams);
    withoutSig.delete('signature');
    const expectedSig = crypto
      .createHash('md5')
      .update(`${withoutSig.toString()}&passphrase=${encodeURIComponent(passphrase)}`)
      .digest('hex');
    assert.equal(providedSig, expectedSig);
  });

  test('createSubscriptionCheckoutSession fails closed with PSP_NOT_CONFIGURED when provider is absent', async () => {
    const provider = resolvePaymentProvider({});
    assert.equal(provider, null);

    const gateway = new PaymentGatewayService({
      provider: undefined,
      db: createFakeFirestore() as any,
      secretKey: 'hmac-secret',
    });

    await assert.rejects(
      () =>
        gateway.createSubscriptionCheckoutSession({
          planId: 'pro',
          tenantId: 'tenant-1',
          userId: 'user-1',
          buyerEmail: 'owner@example.co.za',
          returnUrl: 'https://capewise.co.za/app/settings?tab=billing',
          cancelUrl: 'https://capewise.co.za/app/settings?tab=billing',
        }),
      /PSP_NOT_CONFIGURED/
    );
  });
});

describe('Billing & Plans — Atomic Webhook Processor, Idempotency & Cancellation', () => {
  test('Verified PayFast ITN updates SubscriptionStore, appends TransactionLedger receipt, and syncs tenant maxUsers atomically', async () => {
    const fakeDb = createFakeFirestore();
    await fakeDb.collection('tenants').doc('tenant-pilot').set({
      id: 'tenant-pilot',
      name: 'Pilot Realty',
      currentUsers: 2,
      maxUsers: 2,
      status: 'active',
    });

    const processor = new SubscriptionWebhookProcessor({ db: fakeDb as any });
    const fixedNow = new Date('2026-12-21T10:00:00.000Z');

    const res = await processor.process({
      tenantId: 'tenant-pilot',
      planId: 'pro',
      gatewayPaymentId: 'pf_itn_9001',
      gatewayId: 'payfast',
      status: 'COMPLETE',
      amountZar: 1, // Client/payload amount ignored in favor of server PLAN_CATALOG.pro (299)
      subscriptionToken: 'pf_sub_tok_abc',
      now: fixedNow,
    });

    assert.equal(res.success, true);
    assert.equal(res.alreadyProcessed, false);
    assert.equal(res.subscription?.planId, 'pro');
    assert.equal(res.subscription?.exportQuota, 50);
    assert.equal(res.subscription?.maxUsers, 5);
    assert.equal(res.transaction?.amountZar, 299);
    assert.equal(res.transaction?.vatZar, 39);

    // Verify SubscriptionStore state
    const subStore = new SubscriptionStore({ db: fakeDb as any });
    const storedSub = await subStore.getSubscription('tenant-pilot');
    assert.ok(storedSub);
    assert.equal(storedSub.planId, 'pro');
    assert.equal(storedSub.exportQuota, 50);
    assert.equal(storedSub.exportsUsed, 0);

    // Verify TransactionLedger state
    const ledger = new TransactionLedger({ db: fakeDb as any });
    const tenantReceipts = await ledger.listByTenant('tenant-pilot');
    assert.equal(tenantReceipts.length, 1);
    assert.equal(tenantReceipts[0].gatewayPaymentId, 'pf_itn_9001');
    assert.equal(tenantReceipts[0].amountZar, 299);

    // Verify tenant maxUsers synced atomically
    const tenantSnap = await fakeDb.collection('tenants').doc('tenant-pilot').get();
    assert.equal(tenantSnap.data()?.maxUsers, 5);

    // Record 1 export, then replay identical PayFast ITN — must be idempotent!
    const usage = await subStore.recordExportUsage('tenant-pilot');
    assert.equal(usage.allowed, true);
    assert.equal(usage.remaining, 49);

    const replay = await processor.process({
      tenantId: 'tenant-pilot',
      planId: 'pro',
      gatewayPaymentId: 'pf_itn_9001',
      gatewayId: 'payfast',
      status: 'COMPLETE',
      now: new Date('2026-12-21T10:05:00.000Z'),
    });

    assert.equal(replay.success, true);
    assert.equal(replay.alreadyProcessed, true);

    // Ledger still has exactly 1 entry and exportsUsed was NOT reset
    const receiptsAfterReplay = await ledger.listByTenant('tenant-pilot');
    assert.equal(receiptsAfterReplay.length, 1);
    const subAfterReplay = await subStore.getSubscription('tenant-pilot');
    assert.equal(subAfterReplay?.exportsUsed, 1);
  });

  test('SubscriptionStore.cancelSubscriptionAtPeriodEnd schedules cancellation without revoking current period', async () => {
    const fakeDb = createFakeFirestore();
    const subStore = new SubscriptionStore({ db: fakeDb as any });

    await subStore.upsertSubscription({
      tenantId: 'tenant-cancel',
      planId: 'team',
      status: 'active',
      currentPeriodStart: '2026-12-01T00:00:00.000Z',
      currentPeriodEnd: '2027-01-01T00:00:00.000Z',
      exportQuota: 200,
      exportsUsed: 12,
      maxUsers: 15,
      monthlyPriceZar: 660,
      cancelAtPeriodEnd: false,
      updatedAt: '2026-12-01T00:00:00.000Z',
    });

    const canceled = await subStore.cancelSubscriptionAtPeriodEnd('tenant-cancel');
    assert.ok(canceled);
    assert.equal(canceled.status, 'active');
    assert.equal(canceled.cancelAtPeriodEnd, true);
    assert.ok(canceled.canceledAt);
    assert.equal(canceled.currentPeriodEnd, '2027-01-01T00:00:00.000Z');
  });
});

describe('Billing & Invites — Permissions, Onboarding Email & Static Contracts', () => {
  test('canManageBilling gates billing controls strictly to tenant_admin/owner/super_admin with manage_billing', () => {
    assert.equal(canManageBilling('owner'), true);
    assert.equal(canManageBilling('tenant_admin'), true);
    assert.equal(canManageBilling('super_admin'), true);
    assert.equal(canManageBilling('standard_user'), false);
    assert.equal(canManageBilling('analyst'), false);
    assert.equal(canManageBilling('viewer'), false);
    assert.equal(canManageBilling('tenant_admin', ['read_map', 'manage_users']), false);
    assert.equal(canManageBilling('tenant_admin', ['read_map', 'manage_billing']), true);
  });

  test('InviteEmailService dispatches onboarding email with single-use claim link to Firestore mail outbox', async () => {
    const fakeDb = createFakeFirestore();
    const service = new InviteEmailService({ db: fakeDb as any, env: {} });

    const dispatch = await service.sendInviteEmail({
      inviteCode: 'INV-AABBCC112233',
      toEmail: 'analyst@capetown.co.za',
      tenantId: 'tenant-alpha',
      tenantName: 'Alpha Valuations',
      role: 'standard_user',
      claimUrl: 'https://capewise.co.za/join?invite=INV-AABBCC112233',
      invitedByEmail: 'owner@capetown.co.za',
      expiresAt: '2026-12-24T10:00:00.000Z',
    });

    assert.equal(dispatch.dispatched, true);
    assert.equal(dispatch.channel, 'firestore_mail_queue');

    const mailDoc = await fakeDb.collection('mail').doc(dispatch.outboxId).get();
    assert.equal(mailDoc.exists, true);
    assert.deepEqual(mailDoc.data()?.to, ['analyst@capetown.co.za']);
    assert.ok(String(mailDoc.data()?.message?.text).includes('INV-AABBCC112233'));
  });

  test('Static contract verification: no 503 billing portal stub, no placeholder user creation, and UI surfaces wired', () => {
    const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
    const tenancySrc = fs.readFileSync(path.resolve(process.cwd(), 'src/lib/tenancy.ts'), 'utf8');
    const settingsSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/app/TenantSettingsPage.tsx'), 'utf8');
    const addUserSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/app/TenantAddUserPage.tsx'), 'utf8');
    const supportSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/SupportPage.tsx'), 'utf8');

    assert.ok(!serverSrc.includes('PORTAL_NOT_CONFIGURED'), 'server.ts must not contain hardcoded 503 PORTAL_NOT_CONFIGURED stub');
    assert.ok(serverSrc.includes('"/api/billing/invoices"'), 'server.ts must expose GET /api/billing/invoices');
    assert.ok(serverSrc.includes('"/api/billing/subscription/cancel"'), 'server.ts must expose POST /api/billing/subscription/cancel');
    assert.ok(serverSrc.includes("'/api/tenants/invites'"), 'server.ts must expose POST /api/tenants/invites');
    assert.ok(serverSrc.includes('SEAT_LIMIT_REACHED'), 'server.ts must return structured SEAT_LIMIT_REACHED error');

    assert.ok(!tenancySrc.includes('Dynamically create user document on-the-fly'), 'tenancy.ts must not create placeholder user documents');
    assert.ok(tenancySrc.includes("'/api/tenants/invites'"), 'tenancy.ts addMemberToTenant must call /api/tenants/invites');

    assert.ok(settingsSrc.includes('BillingPlansTab'), 'TenantSettingsPage must mount BillingPlansTab');
    assert.ok(settingsSrc.includes("hasPermission('manage_billing')"), 'TenantSettingsPage must gate billing tab on manage_billing');
    assert.ok(settingsSrc.includes("selectTab('billing')"), 'Upgrade Workspace button must open Billing & Plans tab');

    assert.ok(addUserSrc.includes('SEAT_LIMIT_REACHED'), 'TenantAddUserPage must handle structured SEAT_LIMIT_REACHED error');
    assert.ok(addUserSrc.includes('seat-limit-upgrade-link'), 'TenantAddUserPage must render inline upgrade link');

    assert.ok(supportSrc.includes('/app/settings?tab=billing'), 'SupportPage pricing FAQ must link to live Billing & Plans tab');
  });
});
