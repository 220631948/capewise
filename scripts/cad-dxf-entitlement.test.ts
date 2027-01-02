/**
 * ============================================================
 * FILE: scripts/cad-dxf-entitlement.test.ts
 * PURPOSE:
 *   Authorization and entitlement test suite for POST /api/cad/dxf/massing
 *   dual-path gating (paid workspace subscription + quota via
 *   createRequireEntitlement OR parcel-bound 24-hour HMAC Site Pack token via
 *   PaymentGatewayService) and PLAN_CATALOG 3D DXF entitlement declarations.
 *
 * RESPONSIBILITIES:
 *   - Verify PLAN_CATALOG declares cad3dDxfMassing=false on free Pilot and true on pro/team/enterprise.
 *   - Verify POST /api/cad/dxf/preview stays public and omits 3D massing layer.
 *   - Verify POST /api/cad/dxf/massing returns 401 when unauthenticated without a token.
 *   - Verify POST /api/cad/dxf/massing returns 402 for Pilot (free), missing subscription, and exhausted quota.
 *   - Verify POST /api/cad/dxf/massing returns 200 application/dxf and records export usage for pro/team/enterprise.
 *   - Verify POST /api/cad/dxf/massing returns 200 application/dxf for valid parcel-bound HMAC Site Pack tokens.
 *   - Verify expired, forged, parcel-mismatched, and requester-mismatched tokens fail closed.
 *
 * ARCHITECTURE ROLE:
 *   Authorization suite included in `npm run test:authz` and `npm run test:discover`.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import express, { type Request, type Response, type NextFunction } from 'express';
import { createCadDxfRouter, type CadDxfEntitlementDeps } from '../src/server/routes/cadDxfRoutes.ts';
import { PLAN_CATALOG, planIncludes3dDxfMassing } from '../src/services/billing/planCatalog.ts';
import { PaymentGatewayService } from '../src/services/commercial/PaymentGatewayService.ts';
import type { SubscriptionRecord } from '../src/services/billing/types.ts';
import { DXF_LAYER_MASSING } from '../src/services/cad/dxfEnvelopeExporter.ts';

const TEST_SECRET = 'test_cad_dxf_hmac_secret_32_bytes_minimum_value';
const FUTURE_PERIOD_END = '2099-01-01T00:00:00Z';
const SAMPLE_SG26 = 'C01600070000102900000';
const OTHER_SG26 = 'C01600070000999900000';
const SAMPLE_RING: [number, number][] = [
  [18.4718, -34.0578],
  [18.4721, -34.0578],
  [18.4721, -34.0581],
  [18.4718, -34.0581],
  [18.4718, -34.0578],
];

const noopDb = {
  collection: () => ({ doc: () => ({}) }),
  runTransaction: async <T>(fn: (tx: any) => Promise<T>) => fn({}),
};

const paymentService = new PaymentGatewayService({
  provider: null,
  db: noopDb,
  secretKey: TEST_SECRET,
});

interface MockUser {
  uid: string;
  email: string;
  tenantId: string;
  role?: string;
  isSuperAdmin?: boolean;
}

function createMockRequireAuth(userByToken: Record<string, MockUser>) {
  return (req: Request, res: Response, next: NextFunction) => {
    const header = req.headers.authorization;
    const match = typeof header === 'string' ? /^Bearer\s+(\S+)$/i.exec(header.trim()) : null;
    const token = match?.[1];
    if (!token || !userByToken[token]) {
      res.status(401).json({ error: 'Authentication required', code: 'UNAUTHENTICATED' });
      return;
    }
    const user = userByToken[token];
    (req as any).auth = {
      decodedToken: { uid: user.uid, email: user.email },
      identity: {
        uid: user.uid,
        email: user.email,
        tenantId: user.tenantId,
        role: user.role ?? 'standard_user',
        isSuperAdmin: Boolean(user.isSuperAdmin),
      },
    };
    next();
  };
}

async function withServer(
  requireAuth: express.RequestHandler,
  deps: CadDxfEntitlementDeps | undefined,
  fn: (baseUrl: string) => Promise<void>,
) {
  const app = express();
  app.use(express.json());
  app.use(createCadDxfRouter(requireAuth, undefined, deps));
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  }
}

describe('PLAN_CATALOG 3D DXF massing entitlements', () => {
  it('restricts Pilot (free) to 2D previews and grants 3D massing DXF on paid tiers', () => {
    assert.equal(PLAN_CATALOG.free.cad3dDxfMassing, false);
    assert.equal(PLAN_CATALOG.pro.cad3dDxfMassing, true);
    assert.equal(PLAN_CATALOG.team.cad3dDxfMassing, true);
    assert.equal(PLAN_CATALOG.enterprise.cad3dDxfMassing, true);

    assert.equal(planIncludes3dDxfMassing('free'), false);
    assert.equal(planIncludes3dDxfMassing('pro'), true);
    assert.equal(planIncludes3dDxfMassing('team'), true);
    assert.equal(planIncludes3dDxfMassing('enterprise'), true);
    assert.equal(planIncludes3dDxfMassing('unknown'), false);
  });
});

describe('POST /api/cad/dxf/massing dual-path authorization', () => {
  const users: Record<string, MockUser> = {
    'pilot-token': { uid: 'u-pilot', email: 'pilot@example.com', tenantId: 't-pilot' },
    'nosub-token': { uid: 'u-nosub', email: 'nosub@example.com', tenantId: 't-nosub' },
    'pro-token': { uid: 'u-pro', email: 'pro@example.com', tenantId: 't-pro' },
    'exhausted-token': { uid: 'u-ex', email: 'ex@example.com', tenantId: 't-exhausted' },
  };

  const periodStart = new Date(Date.now() - 86_400_000).toISOString();
  const periodEnd = new Date(Date.now() + 30 * 86_400_000).toISOString();

  const subs: Record<string, SubscriptionRecord | null> = {
    't-pilot': {
      tenantId: 't-pilot',
      planId: 'free',
      status: 'active',
      currentPeriodStart: periodStart,
      currentPeriodEnd: periodEnd,
      exportQuota: 5,
      exportsUsed: 0,
      updatedAt: periodStart,
    },
    't-nosub': null,
    't-pro': {
      tenantId: 't-pro',
      planId: 'pro',
      status: 'active',
      currentPeriodStart: periodStart,
      currentPeriodEnd: periodEnd,
      exportQuota: 50,
      exportsUsed: 3,
      updatedAt: periodStart,
    },
    't-exhausted': {
      tenantId: 't-exhausted',
      planId: 'pro',
      status: 'active',
      currentPeriodStart: periodStart,
      currentPeriodEnd: periodEnd,
      exportQuota: 50,
      exportsUsed: 50,
      updatedAt: periodStart,
    },
  };

  it('keeps POST /api/cad/dxf/preview public and rejects unauthenticated massing with 401', async () => {
    let usageCalls = 0;
    const deps: CadDxfEntitlementDeps = {
      getSubscription: async (tId) => subs[tId] ?? null,
      recordExportUsage: async () => {
        usageCalls += 1;
        return { allowed: true, remaining: 46, exportsUsed: 4, exportQuota: 50 };
      },
      verifyEntitlementToken: (t) => paymentService.verifyEntitlementToken(t),
    };

    await withServer(createMockRequireAuth(users), deps, async (baseUrl) => {
      const previewRes = await fetch(`${baseUrl}/api/cad/dxf/preview`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ring: SAMPLE_RING, zoningCode: 'SR1', erfNumber: '1029' }),
      });
      assert.equal(previewRes.status, 200);
      const previewJson = (await previewRes.json()) as { data: { dxf: string } };
      assert.ok(!previewJson.data.dxf.includes(DXF_LAYER_MASSING));

      const massingRes = await fetch(`${baseUrl}/api/cad/dxf/massing`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ring: SAMPLE_RING, zoningCode: 'SR1', erfNumber: '1029', sg26Code: SAMPLE_SG26 }),
      });
      assert.equal(massingRes.status, 401);
      assert.equal(usageCalls, 0);
    });
  });

  it('rejects Pilot (free), missing subscription, and quota-exhausted workspaces with HTTP 402', async () => {
    let usageCalls = 0;
    const deps: CadDxfEntitlementDeps = {
      getSubscription: async (tId) => subs[tId] ?? null,
      recordExportUsage: async () => {
        usageCalls += 1;
        return { allowed: true, remaining: 46, exportsUsed: 4, exportQuota: 50 };
      },
      verifyEntitlementToken: (t) => paymentService.verifyEntitlementToken(t),
    };

    await withServer(createMockRequireAuth(users), deps, async (baseUrl) => {
      // Pilot (free) tier -> 402 TIER_UPGRADE_REQUIRED
      const pilotRes = await fetch(`${baseUrl}/api/cad/dxf/massing`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer pilot-token',
        },
        body: JSON.stringify({ ring: SAMPLE_RING, zoningCode: 'SR1', sg26Code: SAMPLE_SG26 }),
      });
      assert.equal(pilotRes.status, 402);
      const pilotJson = (await pilotRes.json()) as { code: string };
      assert.equal(pilotJson.code, 'TIER_UPGRADE_REQUIRED');

      // Missing subscription -> 402 SUBSCRIPTION_REQUIRED
      const noSubRes = await fetch(`${baseUrl}/api/cad/dxf/massing`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer nosub-token',
        },
        body: JSON.stringify({ ring: SAMPLE_RING, zoningCode: 'SR1', sg26Code: SAMPLE_SG26 }),
      });
      assert.equal(noSubRes.status, 402);
      const noSubJson = (await noSubRes.json()) as { code: string };
      assert.equal(noSubJson.code, 'SUBSCRIPTION_REQUIRED');

      // Exhausted quota -> 402 QUOTA_EXHAUSTED
      const exRes = await fetch(`${baseUrl}/api/cad/dxf/massing`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer exhausted-token',
        },
        body: JSON.stringify({ ring: SAMPLE_RING, zoningCode: 'SR1', sg26Code: SAMPLE_SG26 }),
      });
      assert.equal(exRes.status, 402);
      const exJson = (await exRes.json()) as { code: string };
      assert.equal(exJson.code, 'QUOTA_EXHAUSTED');

      assert.equal(usageCalls, 0);
    });
  });

  it('allows active Pro subscriber within quota and increments workspace export usage once', async () => {
    const recordedTenants: string[] = [];
    const deps: CadDxfEntitlementDeps = {
      getSubscription: async (tId) => subs[tId] ?? null,
      recordExportUsage: async (tId) => {
        recordedTenants.push(tId);
        return { allowed: true, remaining: 46, exportsUsed: 4, exportQuota: 50 };
      },
      verifyEntitlementToken: (t) => paymentService.verifyEntitlementToken(t),
    };

    await withServer(createMockRequireAuth(users), deps, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/cad/dxf/massing`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer pro-token',
        },
        body: JSON.stringify({
          ring: SAMPLE_RING,
          zoningCode: 'GR4',
          erfNumber: '1029',
          sg26Code: SAMPLE_SG26,
          coordinateMode: 'georeferenced_lo19',
        }),
      });
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('content-type'), 'application/dxf; charset=utf-8');
      const dxf = await res.text();
      assert.ok(dxf.includes(DXF_LAYER_MASSING));
      assert.ok(dxf.includes('3DFACE'));
      assert.ok(dxf.includes('Planning Profession Act 36 of 2002 Section 16'));
      assert.ok(dxf.includes('Consumer Protection Act 68 of 2008 Section 41'));
      assert.ok(!dxf.includes('Planning Profession Act Section 41'));
      assert.deepEqual(recordedTenants, ['t-pro']);
    });
  });

  it('allows guest with valid parcel-bound 24h HMAC Site Pack token and rejects mismatched/expired/invalid tokens', async () => {
    let usageCalls = 0;
    const deps: CadDxfEntitlementDeps = {
      getSubscription: async (tId) => subs[tId] ?? null,
      recordExportUsage: async () => {
        usageCalls += 1;
        return { allowed: true, remaining: 46, exportsUsed: 4, exportQuota: 50 };
      },
      verifyEntitlementToken: (t) => paymentService.verifyEntitlementToken(t),
    };

    const validGuestToken = paymentService.issueEntitlementToken({
      sealId: 'seal-1029',
      buyerEmail: 'architect@studio.co.za',
      sg26: SAMPLE_SG26,
      profile: 'TIER_1_FACTUAL',
      ttlHours: 24,
    });

    const expiredPayload = Buffer.from(
      JSON.stringify({
        sealId: 'seal-expired',
        buyerEmail: 'architect@studio.co.za',
        sg26: SAMPLE_SG26,
        profile: 'TIER_1_FACTUAL',
        expiresAt: Date.now() - 60_000,
      }),
    ).toString('base64url');
    const expiredSig = crypto
      .createHmac('sha256', TEST_SECRET)
      .update(expiredPayload)
      .digest('base64url');
    const expiredGuestToken = `${expiredPayload}.${expiredSig}`;

    await withServer(createMockRequireAuth(users), deps, async (baseUrl) => {
      // Valid parcel-bound guest token via X-Entitlement-Token header -> 200 application/dxf
      const okRes = await fetch(`${baseUrl}/api/cad/dxf/massing`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Entitlement-Token': validGuestToken,
          'X-Buyer-Email': 'architect@studio.co.za',
        },
        body: JSON.stringify({
          ring: SAMPLE_RING,
          zoningCode: 'SR1',
          erfNumber: '1029',
          sg26Code: SAMPLE_SG26,
        }),
      });
      assert.equal(okRes.status, 200);
      assert.equal(okRes.headers.get('content-type'), 'application/dxf; charset=utf-8');
      const dxf = await okRes.text();
      assert.ok(dxf.includes(DXF_LAYER_MASSING));
      assert.equal(usageCalls, 0, 'Site Pack token must not decrement workspace subscription quota');

      // Token bound to SAMPLE_SG26 replayed against OTHER_SG26 -> 403 ENTITLEMENT_TOKEN_MISMATCH
      const mismatchParcelRes = await fetch(`${baseUrl}/api/cad/dxf/massing`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Entitlement-Token': validGuestToken,
          'X-Buyer-Email': 'architect@studio.co.za',
        },
        body: JSON.stringify({
          ring: SAMPLE_RING,
          zoningCode: 'SR1',
          erfNumber: '9999',
          sg26Code: OTHER_SG26,
        }),
      });
      assert.equal(mismatchParcelRes.status, 403);
      const mismatchParcelJson = (await mismatchParcelRes.json()) as { code: string };
      assert.equal(mismatchParcelJson.code, 'ENTITLEMENT_TOKEN_MISMATCH');

      // Token bound to architect@studio.co.za replayed by another email -> 403 ENTITLEMENT_TOKEN_MISMATCH
      const mismatchBuyerRes = await fetch(`${baseUrl}/api/cad/dxf/massing`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Entitlement-Token': validGuestToken,
          'X-Buyer-Email': 'other@studio.co.za',
        },
        body: JSON.stringify({
          ring: SAMPLE_RING,
          zoningCode: 'SR1',
          erfNumber: '1029',
          sg26Code: SAMPLE_SG26,
        }),
      });
      assert.equal(mismatchBuyerRes.status, 403);

      // Expired token -> 401 TOKEN_EXPIRED
      const expiredRes = await fetch(`${baseUrl}/api/cad/dxf/massing`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Entitlement-Token': expiredGuestToken,
          'X-Buyer-Email': 'architect@studio.co.za',
        },
        body: JSON.stringify({
          ring: SAMPLE_RING,
          zoningCode: 'SR1',
          sg26Code: SAMPLE_SG26,
        }),
      });
      assert.equal(expiredRes.status, 401);
      const expiredJson = (await expiredRes.json()) as { code: string };
      assert.equal(expiredJson.code, 'TOKEN_EXPIRED');

      // Malformed / forged token -> 401 INVALID_ENTITLEMENT_TOKEN
      const forgedRes = await fetch(`${baseUrl}/api/cad/dxf/massing`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Entitlement-Token': 'forged.signature',
          'X-Buyer-Email': 'architect@studio.co.za',
        },
        body: JSON.stringify({
          ring: SAMPLE_RING,
          zoningCode: 'SR1',
          sg26Code: SAMPLE_SG26,
        }),
      });
      assert.equal(forgedRes.status, 401);
      const forgedJson = (await forgedRes.json()) as { code: string };
      assert.equal(forgedJson.code, 'INVALID_ENTITLEMENT_TOKEN');
    });
  });

  it('fails closed with HTTP 503 when entitlement verification deps are unconfigured', async () => {
    await withServer(createMockRequireAuth(users), undefined, async (baseUrl) => {
      const tokenRes = await fetch(`${baseUrl}/api/cad/dxf/massing`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Entitlement-Token': 'some.token',
        },
        body: JSON.stringify({ ring: SAMPLE_RING, zoningCode: 'SR1', sg26Code: SAMPLE_SG26 }),
      });
      assert.equal(tokenRes.status, 503);

      const subRes = await fetch(`${baseUrl}/api/cad/dxf/massing`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer pro-token',
        },
        body: JSON.stringify({ ring: SAMPLE_RING, zoningCode: 'SR1', sg26Code: SAMPLE_SG26 }),
      });
      assert.equal(subRes.status, 503);
    });
  });
});
