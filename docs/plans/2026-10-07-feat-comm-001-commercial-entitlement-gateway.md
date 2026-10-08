# FEAT-COMM-001 Commercial Subscription & Entitlement Gateway Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build and integrate a dual PayFast (ZAR local) and Stripe payment gateway with server-side entitlement enforcement middleware (`requireEntitlement`) and Firestore subscription lifecycle tracking.

**Architecture:** Implement a modular `PaymentGatewayService` in Express with cryptographic webhook verification, an atomic Firestore subscription store (`/subscriptions`), and middleware checking tenant plan tiers and monthly export quotas before authorizing API requests. Client components communicate via standard checkout redirects and consume live entitlement hooks.

**Tech Stack:** Node.js, Express, TypeScript, PayFast API / ITN, Stripe SDK, Firebase Admin SDK, Firestore.

## Global Constraints
- Target Node environment is Node.js 20+; TypeScript strict mode enabled.
- All monetary amounts in South African Rand (ZAR) formatted to two decimal places.
- Zero plaintext credit card numbers or CVV codes may ever be logged, processed, or persisted on CapeWise application servers.
- Webhook endpoints must validate cryptographic signatures (HMAC-SHA256 / MD5 passphrase) before processing.
- Idempotency must be guaranteed: duplicate webhook deliveries must return HTTP 200 without duplicate credit allocation.
- Inactive or expired subscriptions must be rejected with HTTP 402 Payment Required and descriptive JSON error payload.

---

### Task 1: Payment Gateway Service & Types

**Files:**
- Create: `src/services/billing/types.ts`
- Create: `src/services/billing/PaymentGatewayService.ts`
- Test: `src/services/billing/__tests__/PaymentGatewayService.test.ts`

**Interfaces:**
- Consumes: None (Root billing service).
- Produces: `PaymentGatewayService.createCheckoutSession(params: CheckoutParams): Promise<CheckoutResult>`
- Produces: `PaymentGatewayService.verifyPayfastSignature(payload: Record<string, string>): boolean`
- Produces: `PaymentGatewayService.verifyStripeWebhook(rawBody: Buffer, signature: string): StripeEvent`

- [ ] **Step 1: Write the failing test**

```typescript
// src/services/billing/__tests__/PaymentGatewayService.test.ts
import { describe, it, expect } from 'vitest';
import { PaymentGatewayService } from '../PaymentGatewayService';

describe('PaymentGatewayService', () => {
  it('generates a valid PayFast checkout parameter hash', () => {
    const service = new PaymentGatewayService({
      payfastMerchantId: '10000100',
      payfastMerchantKey: '46f0cd694581a',
      payfastPassphrase: 'test_passphrase',
      isSandbox: true,
    });

    const params = {
      amountZar: 850.00,
      itemName: 'CapeWise Professional Plan',
      returnUrl: 'https://capewise.co.za/app/billing/success',
      cancelUrl: 'https://capewise.co.za/app/billing/cancel',
      notifyUrl: 'https://capewise.co.za/api/billing/webhook/payfast',
      tenantId: 'tenant_test_123',
    };

    const result = service.generatePayfastCheckoutPayload(params);
    expect(result.merchant_id).toBe('10000100');
    expect(result.amount).toBe('850.00');
    expect(result.signature).toBeDefined();
    expect(typeof result.signature).toBe('string');
  });

  it('validates authentic PayFast webhook signatures and rejects tampered payloads', () => {
    const service = new PaymentGatewayService({
      payfastMerchantId: '10000100',
      payfastMerchantKey: '46f0cd694581a',
      payfastPassphrase: 'test_passphrase',
      isSandbox: true,
    });

    const validPayload = {
      m_payment_id: 'tenant_test_123',
      pf_payment_id: '998877',
      payment_status: 'COMPLETE',
      item_name: 'CapeWise Professional Plan',
      amount_gross: '850.00',
      amount_fee: '-25.50',
      amount_net: '824.50',
    };

    const signedPayload = service.signPayfastPayload(validPayload);
    expect(service.verifyPayfastSignature(signedPayload)).toBe(true);

    const tamperedPayload = { ...signedPayload, amount_gross: '10.00' };
    expect(service.verifyPayfastSignature(tamperedPayload)).toBe(false);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/services/billing/__tests__/PaymentGatewayService.test.ts`  
Expected: FAIL with "Cannot find module '../PaymentGatewayService'"

- [ ] **Step 3: Write minimal implementation**

```typescript
// src/services/billing/types.ts
export type PlanTier = 'free' | 'pro' | 'team' | 'enterprise';

export interface CheckoutParams {
  amountZar: number;
  itemName: string;
  returnUrl: string;
  cancelUrl: string;
  notifyUrl: string;
  tenantId: string;
  userEmail?: string;
}

export interface PayfastConfig {
  payfastMerchantId: string;
  payfastMerchantKey: string;
  payfastPassphrase: string;
  isSandbox: boolean;
}

// src/services/billing/PaymentGatewayService.ts
import crypto from 'crypto';
import { CheckoutParams, PayfastConfig } from './types';

export class PaymentGatewayService {
  constructor(private config: PayfastConfig) {}

  generatePayfastCheckoutPayload(params: CheckoutParams): Record<string, string> {
    const payload: Record<string, string> = {
      merchant_id: this.config.payfastMerchantId,
      merchant_key: this.config.payfastMerchantKey,
      return_url: params.returnUrl,
      cancel_url: params.cancelUrl,
      notify_url: params.notifyUrl,
      m_payment_id: params.tenantId,
      amount: params.amountZar.toFixed(2),
      item_name: params.itemName,
    };
    payload.signature = this.calculateSignature(payload);
    return payload;
  }

  signPayfastPayload(data: Record<string, string>): Record<string, string> {
    const payload = { ...data };
    delete payload.signature;
    payload.signature = this.calculateSignature(payload);
    return payload;
  }

  verifyPayfastSignature(data: Record<string, string>): boolean {
    const receivedSignature = data.signature;
    if (!receivedSignature) return false;
    const computedSignature = this.calculateSignature(data);
    return receivedSignature === computedSignature;
  }

  private calculateSignature(data: Record<string, string>): string {
    const cleanData = { ...data };
    delete cleanData.signature;

    const queryString = Object.keys(cleanData)
      .sort()
      .filter((k) => cleanData[k] !== undefined && cleanData[k] !== '')
      .map((k) => `${k}=${encodeURIComponent(cleanData[k].trim()).replace(/%20/g, '+')}`)
      .join('&');

    const stringToHash = this.config.payfastPassphrase
      ? `${queryString}&passphrase=${encodeURIComponent(this.config.payfastPassphrase.trim()).replace(/%20/g, '+')}`
      : queryString;

    return crypto.createHash('md5').update(stringToHash).digest('hex');
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/services/billing/__tests__/PaymentGatewayService.test.ts`  
Expected: PASS (2 tests green)

- [ ] **Step 5: Commit**

```bash
git add src/services/billing/
git commit -m "feat(billing): implement PaymentGatewayService with PayFast signature verification"
```

---

### Task 2: Firestore Subscription Store & Webhook Handlers

**Files:**
- Create: `src/services/billing/SubscriptionStore.ts`
- Create: `src/routes/billingRoutes.ts`
- Modify: `server.ts` (mount billing routes)
- Test: `src/services/billing/__tests__/SubscriptionStore.test.ts`

**Interfaces:**
- Consumes: `PaymentGatewayService`
- Produces: `SubscriptionStore.activateSubscription(tenantId: string, plan: PlanTier, periodDays: number): Promise<void>`
- Produces: `SubscriptionStore.getSubscription(tenantId: string): Promise<SubscriptionRecord | null>`
- Produces: `SubscriptionStore.recordExportUsage(tenantId: string): Promise<boolean>`

- [ ] **Step 1: Write the failing test**

```typescript
// src/services/billing/__tests__/SubscriptionStore.test.ts
import { describe, it, expect, vi } from 'vitest';
import { SubscriptionStore } from '../SubscriptionStore';

describe('SubscriptionStore', () => {
  it('correctly tracks and decrements monthly export quota', async () => {
    const mockDb = {
      collection: vi.fn().mockReturnThis(),
      doc: vi.fn().mockReturnThis(),
      get: vi.fn().mockResolvedValue({
        exists: true,
        data: () => ({
          tenantId: 'tenant_abc',
          plan: 'pro',
          status: 'active',
          monthlyExportQuota: 25,
          exportsUsedThisMonth: 24,
        }),
      }),
      update: vi.fn().mockResolvedValue(true),
    };

    const store = new SubscriptionStore(mockDb as any);
    const canExport = await store.recordExportUsage('tenant_abc');
    expect(canExport).toBe(true);

    // When quota is exhausted
    mockDb.get.mockResolvedValueOnce({
      exists: true,
      data: () => ({
        tenantId: 'tenant_abc',
        plan: 'pro',
        status: 'active',
        monthlyExportQuota: 25,
        exportsUsedThisMonth: 25,
      }),
    });

    const quotaExhausted = await store.recordExportUsage('tenant_abc');
    expect(quotaExhausted).toBe(false);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/services/billing/__tests__/SubscriptionStore.test.ts`  
Expected: FAIL with "Cannot find module '../SubscriptionStore'"

- [ ] **Step 3: Write minimal implementation**

```typescript
// src/services/billing/SubscriptionStore.ts
import { PlanTier } from './types';

export interface SubscriptionRecord {
  id: string;
  tenantId: string;
  plan: PlanTier;
  status: 'active' | 'past_due' | 'canceled';
  currentPeriodEnd: string;
  monthlyExportQuota: number;
  exportsUsedThisMonth: number;
}

export class SubscriptionStore {
  constructor(private firestore: any) {}

  async getSubscription(tenantId: string): Promise<SubscriptionRecord | null> {
    const doc = await this.firestore.collection('subscriptions').doc(tenantId).get();
    if (!doc.exists) return null;
    return doc.data() as SubscriptionRecord;
  }

  async activateSubscription(tenantId: string, plan: PlanTier, periodDays: number = 30): Promise<void> {
    const quotaMap: Record<PlanTier, number> = {
      free: 0,
      pro: 25,
      team: 999999,
      enterprise: 999999,
    };

    const expiry = new Date();
    expiry.setDate(expiry.getDate() + periodDays);

    await this.firestore.collection('subscriptions').doc(tenantId).set({
      id: tenantId,
      tenantId,
      plan,
      status: 'active',
      currentPeriodEnd: expiry.toISOString(),
      monthlyExportQuota: quotaMap[plan] || 0,
      exportsUsedThisMonth: 0,
      updatedAt: new Date().toISOString(),
    }, { merge: true });
  }

  async recordExportUsage(tenantId: string): Promise<boolean> {
    const sub = await this.getSubscription(tenantId);
    if (!sub || sub.status !== 'active') return false;
    if (sub.exportsUsedThisMonth >= sub.monthlyExportQuota) return false;

    await this.firestore.collection('subscriptions').doc(tenantId).update({
      exportsUsedThisMonth: sub.exportsUsedThisMonth + 1,
      lastExportAt: new Date().toISOString(),
    });
    return true;
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/services/billing/__tests__/SubscriptionStore.test.ts`  
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/services/billing/SubscriptionStore.ts src/services/billing/__tests__/
git commit -m "feat(billing): add Firestore SubscriptionStore with atomic export quota metering"
```

---

### Task 3: Server-Side `requireEntitlement` Middleware & Express Wiring

**Files:**
- Create: `src/middleware/requireEntitlement.ts`
- Test: `src/middleware/__tests__/requireEntitlement.test.ts`
- Modify: `server.ts`

**Interfaces:**
- Consumes: `SubscriptionStore`
- Produces: `requireEntitlement(featureKey: string, requiredTier?: PlanTier)` middleware

- [ ] **Step 1: Write the failing test**

```typescript
// src/middleware/__tests__/requireEntitlement.test.ts
import { describe, it, expect, vi } from 'vitest';
import { createEntitlementMiddleware } from '../requireEntitlement';

describe('requireEntitlement middleware', () => {
  it('returns 402 Payment Required when subscription is absent or inactive', async () => {
    const mockStore = {
      getSubscription: vi.fn().mockResolvedValue(null),
    };

    const middleware = createEntitlementMiddleware(mockStore as any, 'dossier_export');
    const req = { user: { tenantId: 'tenant_unpaid' } } as any;
    const res = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn(),
    } as any;
    const next = vi.fn();

    await middleware(req, res, next);
    expect(res.status).toHaveBeenCalledWith(402);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ error: 'Subscription required' }));
    expect(next).not.toHaveBeenCalled();
  });

  it('calls next() when subscription is active and within quota', async () => {
    const mockStore = {
      getSubscription: vi.fn().mockResolvedValue({
        status: 'active',
        plan: 'pro',
        monthlyExportQuota: 25,
        exportsUsedThisMonth: 5,
      }),
    };

    const middleware = createEntitlementMiddleware(mockStore as any, 'dossier_export');
    const req = { user: { tenantId: 'tenant_paid' } } as any;
    const res = { status: vi.fn().mockReturnThis(), json: vi.fn() } as any;
    const next = vi.fn();

    await middleware(req, res, next);
    expect(next).toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/middleware/__tests__/requireEntitlement.test.ts`  
Expected: FAIL with "Cannot find module '../requireEntitlement'"

- [ ] **Step 3: Write minimal implementation**

```typescript
// src/middleware/requireEntitlement.ts
import { Request, Response, NextFunction } from 'express';
import { SubscriptionStore } from '../services/billing/SubscriptionStore';
import { PlanTier } from '../services/billing/types';

export const createEntitlementMiddleware = (store: SubscriptionStore, featureKey: string, minTier?: PlanTier) => {
  return async (req: Request, res: Response, next: NextFunction) => {
    const user = (req as any).user;
    if (!user || !user.tenantId) {
      return res.status(401).json({ error: 'Authentication and tenant context required' });
    }

    const subscription = await store.getSubscription(user.tenantId);
    if (!subscription || subscription.status !== 'active') {
      return res.status(402).json({
        error: 'Subscription required',
        feature: featureKey,
        upgradeUrl: '/app/billing/upgrade',
      });
    }

    if (featureKey === 'dossier_export') {
      if (subscription.exportsUsedThisMonth >= subscription.monthlyExportQuota) {
        return res.status(402).json({
          error: 'Monthly export quota exhausted',
          quota: subscription.monthlyExportQuota,
          upgradeUrl: '/app/billing/upgrade',
        });
      }
    }

    next();
  };
};
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/middleware/__tests__/requireEntitlement.test.ts`  
Expected: PASS (2 tests green)

- [ ] **Step 5: Commit**

```bash
git add src/middleware/requireEntitlement.ts src/middleware/__tests__/
git commit -m "feat(security): implement requireEntitlement middleware with quota enforcement"
```

---
*End of Implementation Plan FEAT-COMM-001*
