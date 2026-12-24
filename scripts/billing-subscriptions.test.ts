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
  isPaidPlanTier,
  listPublicPlans,
} from '../src/services/billing/planCatalog.ts';
import {
  PaymentGatewayService,
  PayFastPaymentProvider,
  buildPayFastApiSignature,
  resolvePaymentProvider,
} from '../src/services/commercial/PaymentGatewayService.ts';
import { SubscriptionWebhookProcessor } from '../src/services/billing/SubscriptionWebhookProcessor.ts';
import { SubscriptionStore } from '../src/services/billing/SubscriptionStore.ts';
import { TransactionLedger } from '../src/services/billing/TransactionLedger.ts';
import {
  generateTaxInvoicePdf,
  resolveSupplierBillingConfig,
  sanitizeInvoiceFilename,
} from '../src/services/billing/invoicePdfService.ts';
import {
  checkActiveSubscriptionCheckoutGuard,
  createCancelSubscriptionHandler,
  createChangePlanHandler,
  createInvoicePdfHandler,
  createUpdateBillingProfileHandler,
  type BillingAuditEvent,
} from '../src/server/routes/billingSubscriptionHandlers.ts';
import { InviteEmailService } from '../src/services/tenancy/InviteEmailService.ts';
import { canManageBilling } from '../src/lib/roles.ts';
import { PDFDocument } from 'pdf-lib';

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
    assert.ok(serverSrc.includes('"/api/billing/invoices/:invoiceId/pdf"'), 'server.ts must expose GET /api/billing/invoices/:invoiceId/pdf');
    assert.ok(serverSrc.includes('"/api/billing/profile"'), 'server.ts must expose PUT /api/billing/profile');
    assert.ok(serverSrc.includes('"/api/billing/subscription/cancel"'), 'server.ts must expose POST /api/billing/subscription/cancel');
    assert.ok(serverSrc.includes('"/api/billing/subscription/change-plan"'), 'server.ts must expose POST /api/billing/subscription/change-plan');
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

function createMockRes() {
  const res: any = {
    statusCode: 200,
    headers: {} as Record<string, string>,
    body: null as any,
    setHeader(name: string, value: string) {
      this.headers[name.toLowerCase()] = value;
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
  return res;
}

describe('PayFast Subscriptions API — Signatures, Cancel, Update & Sandbox Mode', () => {
  test('buildPayFastApiSignature sorts header, payload, and passphrase alphabetically and MD5-hashes', () => {
    const sig = buildPayFastApiSignature(
      {
        version: 'v1',
        'merchant-id': '10000100',
        timestamp: '2026-12-24T12:00:00+00:00',
        amount: 66000,
      },
      'my secret pass'
    );

    const expectedString =
      'amount=66000' +
      '&merchant-id=10000100' +
      '&passphrase=my+secret+pass' +
      '&timestamp=2026-12-24T12%3A00%3A00%2B00%3A00' +
      '&version=v1';
    const expectedSig = crypto.createHash('md5').update(expectedString).digest('hex');
    assert.equal(sig, expectedSig);
  });

  test('PayFastPaymentProvider.cancelSubscription sends signed PUT with ?testing=true in sandbox', async () => {
    let capturedUrl = '';
    let capturedInit: RequestInit | undefined;

    const provider = new PayFastPaymentProvider({
      merchantId: '10000100',
      merchantKey: '46f0cd694581a',
      passphrase: 'test_passphrase',
      isSandbox: true,
      fetchImpl: (async (url: any, init?: RequestInit) => {
        capturedUrl = String(url);
        capturedInit = init;
        return new Response(JSON.stringify({ code: 200, status: 'success', data: { response: true } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as typeof fetch,
    });

    const result = await provider.cancelSubscription({ token: 'tok_abc_123' });
    assert.equal(result.success, true);
    assert.equal(capturedUrl, 'https://api.payfast.co.za/subscriptions/tok_abc_123/cancel?testing=true');
    assert.equal(capturedInit?.method, 'PUT');

    const headers = capturedInit?.headers as Record<string, string>;
    assert.equal(headers['merchant-id'], '10000100');
    assert.equal(headers.version, 'v1');
    assert.ok(headers.timestamp);
    const expectedSig = buildPayFastApiSignature(
      {
        'merchant-id': headers['merchant-id'],
        version: headers.version,
        timestamp: headers.timestamp,
      },
      'test_passphrase'
    );
    assert.equal(headers.signature, expectedSig);
  });

  test('PayFastPaymentProvider.cancelSubscription treats already-canceled token as idempotent success', async () => {
    const provider = new PayFastPaymentProvider({
      merchantId: '10000100',
      merchantKey: '46f0cd694581a',
      passphrase: 'test_passphrase',
      isSandbox: false,
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({ code: 400, status: 'failed', data: { message: 'Subscription already cancelled' } }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        )) as typeof fetch,
    });

    const result = await provider.cancelSubscription({ token: 'tok_already_canceled' });
    assert.equal(result.success, true);
    assert.equal(result.alreadyCanceled, true);
  });

  test('PayFastPaymentProvider.updateSubscription sends signed PATCH with amount in cents', async () => {
    let capturedUrl = '';
    let capturedInit: RequestInit | undefined;

    const provider = new PayFastPaymentProvider({
      merchantId: '10000100',
      merchantKey: '46f0cd694581a',
      passphrase: 'test_passphrase',
      isSandbox: false,
      fetchImpl: (async (url: any, init?: RequestInit) => {
        capturedUrl = String(url);
        capturedInit = init;
        return new Response(JSON.stringify({ code: 200, status: 'success', data: { response: true } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as typeof fetch,
    });

    const result = await provider.updateSubscription({ token: 'tok_pro_1', amountZar: 660 });
    assert.equal(result.success, true);
    assert.equal(capturedUrl, 'https://api.payfast.co.za/subscriptions/tok_pro_1/update');
    assert.equal(capturedInit?.method, 'PATCH');

    const body = JSON.parse(String(capturedInit?.body));
    assert.equal(body.amount, 66000);

    const headers = capturedInit?.headers as Record<string, string>;
    const expectedSig = buildPayFastApiSignature(
      {
        'merchant-id': headers['merchant-id'],
        version: headers.version,
        timestamp: headers.timestamp,
        amount: 66000,
      },
      'test_passphrase'
    );
    assert.equal(headers.signature, expectedSig);
  });
});

describe('Billing Handlers — Fail-Closed Cancel, In-Place Plan Change & Checkout Guard', () => {
  test('POST /api/billing/subscription/cancel fails closed when PayFast rejects and leaves Firestore unchanged', async () => {
    const fakeDb = createFakeFirestore();
    const auditEvents: BillingAuditEvent[] = [];

    await fakeDb.collection('subscriptions').doc('tenant-fail').set({
      tenantId: 'tenant-fail',
      planId: 'pro',
      status: 'active',
      currentPeriodStart: '2026-12-01T00:00:00.000Z',
      currentPeriodEnd: '2027-01-01T00:00:00.000Z',
      exportQuota: 50,
      exportsUsed: 3,
      maxUsers: 5,
      monthlyPriceZar: 299,
      cancelAtPeriodEnd: false,
      canceledAt: null,
      gatewaySubscriptionToken: 'tok_live_999',
      updatedAt: '2026-12-01T00:00:00.000Z',
    });

    const failingProvider = new PayFastPaymentProvider({
      merchantId: '10000100',
      merchantKey: '46f0cd694581a',
      passphrase: 'secret',
      isSandbox: true,
      fetchImpl: (async () =>
        new Response(JSON.stringify({ status: 'failed', message: 'Upstream gateway error' }), {
          status: 502,
        })) as typeof fetch,
    });

    const handler = createCancelSubscriptionHandler({
      getDb: () => fakeDb,
      resolveAuthorizedTenant: () => 'tenant-fail',
      resolveProvider: () => failingProvider,
      logAuditEvent: async (ev) => {
        auditEvents.push(ev);
      },
      sendSafeError: (res) => res.status(500).json({ error: 'Internal error' }),
    });

    const req = { auth: { decodedToken: { uid: 'u1', email: 'admin@t.co.za' }, identity: { role: 'tenant_admin' } }, ip: '127.0.0.1' };
    const res = createMockRes();
    await handler(req, res);

    assert.equal(res.statusCode, 502);
    assert.equal(res.body.code, 'GATEWAY_CANCEL_FAILED');

    // Firestore must remain completely unchanged
    const stored = (await fakeDb.collection('subscriptions').doc('tenant-fail').get()).data();
    assert.equal(stored.cancelAtPeriodEnd, false);
    assert.equal(stored.canceledAt, null);
    assert.equal(auditEvents.length, 1);
    assert.equal(auditEvents[0].action, 'billing.subscription.cancel_failed');
  });

  test('POST /api/billing/subscription/cancel blocks legacy subscription missing gatewaySubscriptionToken and logs audit event', async () => {
    const fakeDb = createFakeFirestore();
    const auditEvents: BillingAuditEvent[] = [];

    await fakeDb.collection('subscriptions').doc('tenant-legacy').set({
      tenantId: 'tenant-legacy',
      planId: 'pro',
      status: 'active',
      currentPeriodStart: '2026-12-01T00:00:00.000Z',
      currentPeriodEnd: '2027-01-01T00:00:00.000Z',
      exportQuota: 50,
      exportsUsed: 0,
      maxUsers: 5,
      monthlyPriceZar: 299,
      cancelAtPeriodEnd: false,
      gatewaySubscriptionToken: null,
      updatedAt: '2026-12-01T00:00:00.000Z',
    });

    const handler = createCancelSubscriptionHandler({
      getDb: () => fakeDb,
      resolveAuthorizedTenant: () => 'tenant-legacy',
      resolveProvider: () => null,
      logAuditEvent: async (ev) => {
        auditEvents.push(ev);
      },
      sendSafeError: (res) => res.status(500).json({ error: 'Internal error' }),
    });

    const req = { auth: { decodedToken: { uid: 'u1' }, identity: { role: 'owner' } }, ip: '127.0.0.1' };
    const res = createMockRes();
    await handler(req, res);

    assert.equal(res.statusCode, 409);
    assert.equal(res.body.code, 'MISSING_SUBSCRIPTION_TOKEN');
    const stored = (await fakeDb.collection('subscriptions').doc('tenant-legacy').get()).data();
    assert.equal(stored.cancelAtPeriodEnd, false);
    assert.equal(auditEvents[0]?.action, 'billing.subscription.cancel_blocked_missing_token');
  });

  test('POST /api/billing/subscription/change-plan switches Pro to Team in place and guards checkout against duplicate tokens', async () => {
    const fakeDb = createFakeFirestore();
    const auditEvents: BillingAuditEvent[] = [];
    let updatedAmountCents = 0;

    await fakeDb.collection('tenants').doc('tenant-pro').set({
      id: 'tenant-pro',
      name: 'Table Bay Estates',
      currentUsers: 3,
      maxUsers: 5,
      status: 'active',
    });
    await fakeDb.collection('subscriptions').doc('tenant-pro').set({
      tenantId: 'tenant-pro',
      planId: 'pro',
      status: 'active',
      currentPeriodStart: '2026-12-01T00:00:00.000Z',
      currentPeriodEnd: '2027-01-01T00:00:00.000Z',
      exportQuota: 50,
      exportsUsed: 7,
      maxUsers: 5,
      monthlyPriceZar: 299,
      cancelAtPeriodEnd: false,
      gatewaySubscriptionToken: 'tok_pro_active_42',
      updatedAt: '2026-12-01T00:00:00.000Z',
    });

    // 1. Checkout guard blocks creating a parallel recurring checkout
    const guardRes = createMockRes();
    const blocked = await checkActiveSubscriptionCheckoutGuard(
      { body: { planId: 'team' }, auth: { decodedToken: { uid: 'u1' }, identity: { role: 'owner' } } },
      guardRes,
      'tenant-pro',
      {
        getDb: () => fakeDb,
        logAuditEvent: async (ev) => {
          auditEvents.push(ev);
        },
      }
    );
    assert.equal(blocked, true);
    assert.equal(guardRes.statusCode, 409);
    assert.equal(guardRes.body.code, 'ACTIVE_SUBSCRIPTION_EXISTS');

    // 2. In-place plan change updates existing PayFast token to R660 (66000 cents) and updates Firestore
    const provider = new PayFastPaymentProvider({
      merchantId: '10000100',
      merchantKey: '46f0cd694581a',
      passphrase: 'secret',
      isSandbox: true,
      fetchImpl: (async (_url: any, init?: RequestInit) => {
        const parsed = JSON.parse(String(init?.body || '{}'));
        updatedAmountCents = parsed.amount;
        return new Response(JSON.stringify({ code: 200, status: 'success', data: { response: true } }), {
          status: 200,
        });
      }) as typeof fetch,
    });

    const changeHandler = createChangePlanHandler({
      getDb: () => fakeDb,
      resolveAuthorizedTenant: () => 'tenant-pro',
      resolveProvider: () => provider,
      logAuditEvent: async (ev) => {
        auditEvents.push(ev);
      },
      sendSafeError: (res) => res.status(500).json({ error: 'Internal error' }),
    });

    const changeRes = createMockRes();
    await changeHandler(
      {
        body: { planId: 'team', amountZar: 1 }, // Client-supplied amount must be ignored!
        auth: { decodedToken: { uid: 'u1' }, identity: { role: 'owner' } },
        ip: '127.0.0.1',
      },
      changeRes
    );

    assert.equal(changeRes.statusCode, 200);
    assert.equal(updatedAmountCents, 66000);
    assert.equal(changeRes.body.subscription.planId, 'team');
    assert.equal(changeRes.body.subscription.exportQuota, 200);
    assert.equal(changeRes.body.subscription.maxUsers, 15);
    assert.equal(changeRes.body.subscription.exportsUsed, 7); // Preserves current cycle usage
    assert.equal(changeRes.body.subscription.hasGatewayToken, true);
    assert.equal('gatewaySubscriptionToken' in changeRes.body.subscription, false); // Never leaked to client

    const tenantAfter = (await fakeDb.collection('tenants').doc('tenant-pro').get()).data();
    assert.equal(tenantAfter.maxUsers, 15);
  });
});

describe('Webhook Processor Hardening — Token & Cancellation Preservation', () => {
  test('COMPLETE renewal ITN for a previously canceled token does NOT silently reset cancelAtPeriodEnd to false', async () => {
    const fakeDb = createFakeFirestore();
    await fakeDb.collection('subscriptions').doc('tenant-canceled').set({
      tenantId: 'tenant-canceled',
      planId: 'pro',
      status: 'active',
      currentPeriodStart: '2026-11-21T10:00:00.000Z',
      currentPeriodEnd: '2026-12-21T10:00:00.000Z',
      exportQuota: 50,
      exportsUsed: 4,
      maxUsers: 5,
      monthlyPriceZar: 299,
      cancelAtPeriodEnd: true,
      canceledAt: '2026-12-10T08:00:00.000Z',
      gatewaySubscriptionToken: 'tok_canceled_77',
      updatedAt: '2026-12-10T08:00:00.000Z',
    });

    const processor = new SubscriptionWebhookProcessor({ db: fakeDb as any });
    const res = await processor.process({
      tenantId: 'tenant-canceled',
      planId: 'pro',
      gatewayPaymentId: 'pf_late_renewal_77',
      gatewayId: 'payfast',
      status: 'COMPLETE',
      subscriptionToken: 'tok_canceled_77',
      now: new Date('2026-12-21T10:00:00.000Z'),
    });

    assert.equal(res.success, true);
    assert.equal(res.subscription?.cancelAtPeriodEnd, true);
    assert.equal(res.subscription?.canceledAt, '2026-12-10T08:00:00.000Z');
    assert.equal(res.subscription?.gatewaySubscriptionToken, 'tok_canceled_77');

    // A brand-new subscription token after cancellation DOES reactivate auto-renewal
    const reactivated = await processor.process({
      tenantId: 'tenant-canceled',
      planId: 'team',
      gatewayPaymentId: 'pf_new_sub_88',
      gatewayId: 'payfast',
      status: 'COMPLETE',
      subscriptionToken: 'tok_brand_new_88',
      now: new Date('2026-12-22T10:00:00.000Z'),
    });
    assert.equal(reactivated.success, true);
    assert.equal(reactivated.subscription?.cancelAtPeriodEnd, false);
    assert.equal(reactivated.subscription?.canceledAt, null);
    assert.equal(reactivated.subscription?.gatewaySubscriptionToken, 'tok_brand_new_88');
  });

  test('CANCELLED ITN preserves period-end access metadata when currentPeriodEnd is in the future', async () => {
    const fakeDb = createFakeFirestore();
    await fakeDb.collection('subscriptions').doc('tenant-cancel-itn').set({
      tenantId: 'tenant-cancel-itn',
      planId: 'team',
      status: 'active',
      currentPeriodStart: '2026-12-01T00:00:00.000Z',
      currentPeriodEnd: '2027-01-01T00:00:00.000Z',
      exportQuota: 200,
      exportsUsed: 15,
      maxUsers: 15,
      monthlyPriceZar: 660,
      cancelAtPeriodEnd: false,
      canceledAt: null,
      gatewaySubscriptionToken: 'tok_team_55',
      updatedAt: '2026-12-01T00:00:00.000Z',
    });

    const processor = new SubscriptionWebhookProcessor({ db: fakeDb as any });
    const res = await processor.process({
      tenantId: 'tenant-cancel-itn',
      planId: 'team',
      gatewayPaymentId: 'pf_cancel_itn_55',
      gatewayId: 'payfast',
      status: 'CANCELLED',
      subscriptionToken: 'tok_team_55',
      now: new Date('2026-12-15T10:00:00.000Z'),
    });

    assert.equal(res.success, true);
    assert.equal(res.subscription?.status, 'active'); // Still active until 2027-01-01
    assert.equal(res.subscription?.cancelAtPeriodEnd, true);
    assert.equal(res.subscription?.currentPeriodEnd, '2027-01-01T00:00:00.000Z');
    assert.equal(res.subscription?.gatewaySubscriptionToken, 'tok_team_55');
  });
});

describe('Server-Side PDF Tax Invoices & Tenant Billing Profile', () => {
  test('generateTaxInvoicePdf renders valid A4 PDF with SARS VAT breakdown, supplier & buyer details', async () => {
    const supplier = resolveSupplierBillingConfig({
      BILLING_SUPPLIER_LEGAL_NAME: 'CapeWise Intelligence (Pty) Ltd',
      BILLING_SUPPLIER_VAT_NUMBER: '4910283746',
      BILLING_SUPPLIER_ADDRESS: '100 Loop Street, Cape Town, 8001',
      BILLING_SUPPLIER_EMAIL: 'accounts@capewise.co.za',
    });

    const pdfBytes = await generateTaxInvoicePdf({
      transaction: {
        id: 'tx_pf_9001',
        gatewayPaymentId: 'pf_9001',
        tenantId: 'tenant-alpha',
        amountZar: 660,
        subtotalZar: 573.91,
        vatZar: 86.09,
        currency: 'ZAR',
        status: 'succeeded',
        gatewayId: 'payfast',
        planId: 'team',
        invoiceNumber: 'CW-202612-PF9001',
        description: 'CapeWise Team Monthly Subscription',
        createdAt: '2026-12-24T09:00:00.000Z',
      },
      workspaceName: 'Alpha Valuations',
      billingProfile: {
        companyName: 'Alpha Valuations (Pty) Ltd',
        vatNumber: '4123456789',
        billingAddress: '45 Bree Street, Cape Town',
        billingEmail: 'finance@alpha.co.za',
      },
      supplier,
    });

    assert.ok(pdfBytes.length > 1000, 'PDF byte length should be > 1KB');
    const header = Buffer.from(pdfBytes.slice(0, 5)).toString('ascii');
    assert.equal(header, '%PDF-');

    const loaded = await PDFDocument.load(pdfBytes);
    assert.equal(loaded.getPageCount(), 1);
    const { width, height } = loaded.getPage(0).getSize();
    assert.ok(Math.abs(width - 595.28) < 1 && Math.abs(height - 841.89) < 1, 'PDF must be A4 portrait');
    assert.equal(loaded.getTitle(), 'Tax Invoice CW-202612-PF9001');
    assert.equal(sanitizeInvoiceFilename('CW-202612/9001'), 'CW-202612_9001.pdf');
  });

  test('GET /api/billing/invoices/:invoiceId/pdf enforces tenant ownership and returns PDF bytes', async () => {
    const fakeDb = createFakeFirestore();
    await fakeDb.collection('tenants').doc('tenant-a').set({
      id: 'tenant-a',
      name: 'Tenant A Realty',
      billingProfile: {
        companyName: 'Tenant A Holdings (Pty) Ltd',
        vatNumber: '4888777666',
      },
    });
    await fakeDb.collection('transactions').doc('tx_100').set({
      id: 'tx_100',
      gatewayPaymentId: 'pf_100',
      tenantId: 'tenant-a',
      amountZar: 299,
      subtotalZar: 260,
      vatZar: 39,
      currency: 'ZAR',
      status: 'succeeded',
      gatewayId: 'payfast',
      planId: 'pro',
      invoiceNumber: 'CW-202612-000100',
      description: 'CapeWise Pro Monthly Subscription',
      createdAt: '2026-12-24T10:00:00.000Z',
    });

    // 1. Authorized tenant receives application/pdf
    const handlerA = createInvoicePdfHandler({
      getDb: () => fakeDb,
      resolveAuthorizedTenant: () => 'tenant-a',
      resolveProvider: () => null,
      logAuditEvent: async () => {},
      sendSafeError: (res) => res.status(500).json({ error: 'Internal error' }),
      env: { BILLING_SUPPLIER_VAT_NUMBER: '4910283746' },
    });

    const resA = createMockRes();
    await handlerA({ params: { invoiceId: 'tx_100' } }, resA);
    assert.equal(resA.statusCode, 200);
    assert.equal(resA.headers['content-type'], 'application/pdf');
    assert.match(resA.headers['content-disposition'], /CW-202612-000100\.pdf/);
    assert.equal(Buffer.isBuffer(resA.body), true);
    assert.equal(resA.body.slice(0, 5).toString('ascii'), '%PDF-');

    // 2. Cross-tenant request is blocked with 404
    const handlerB = createInvoicePdfHandler({
      getDb: () => fakeDb,
      resolveAuthorizedTenant: () => 'tenant-b',
      resolveProvider: () => null,
      logAuditEvent: async () => {},
      sendSafeError: (res) => res.status(500).json({ error: 'Internal error' }),
    });

    const resB = createMockRes();
    await handlerB({ params: { invoiceId: 'tx_100' } }, resB);
    assert.equal(resB.statusCode, 404);
    assert.equal(resB.body.code, 'INVOICE_NOT_FOUND');

    // 3. PUT /api/billing/profile saves optional buyer VAT profile
    const profileHandler = createUpdateBillingProfileHandler({
      getDb: () => fakeDb,
      resolveAuthorizedTenant: () => 'tenant-a',
      resolveProvider: () => null,
      logAuditEvent: async () => {},
      sendSafeError: (res) => res.status(500).json({ error: 'Internal error' }),
    });

    const profileRes = createMockRes();
    await profileHandler(
      {
        body: {
          companyName: 'Updated Realty (Pty) Ltd',
          vatNumber: '4555666777',
          billingEmail: 'accounts@updated.co.za',
          billingAddress: '1 Adderley Street, Cape Town',
        },
      },
      profileRes
    );
    assert.equal(profileRes.statusCode, 200);
    assert.equal(profileRes.body.billingProfile.vatNumber, '4555666777');
  });
});
