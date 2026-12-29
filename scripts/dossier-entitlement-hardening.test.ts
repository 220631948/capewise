/**
 * ============================================================
 * FILE: scripts/dossier-entitlement-hardening.test.ts
 * PURPOSE:
 *   Unit and route contract tests verifying hardened entitlement enforcement,
 *   atomic quota deduction, fail-closed objection-pack middleware, and
 *   verified Solar seal tenant attribution across PermitWise, Solar, and
 *   MPRA objection-pack routes.
 *
 * RESPONSIBILITIES:
 *   - Verify extractDossierEntitlementTarget extracts sg26 and profile from
 *     route params, nested PermitWise payloads, and top-level body fields
 *     with route param precedence.
 *   - Verify createConditionalSolarEntitlementMiddleware gates SEALED tier
 *     (402 for unentitled/quota-exhausted) while allowing PLAIN tier.
 *   - Verify consumeSubscriptionExportQuota deducts quota for subscription
 *     callers, rejects exhausted accounts, and skips super_admin / token callers.
 *   - Verify handleDossierReassessmentRequest rejects with 402 QUOTA_EXHAUSTED
 *     before enqueuing a job when quota deduction fails, and increments quota
 *     once on accepted subscription reassessments.
 *   - Verify server.ts mounts dossierEntitlementMiddleware / conditional Solar
 *     entitlement middleware and fails closed (503) in objectionPackEntitlementMiddleware.
 *
 * ARCHITECTURE ROLE:
 *   CI-safe offline regression suite under scripts/ (runs via tsx --test).
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs
 *   - src/server/dossierEntitlementHelpers
 *   - src/services/permitwise/DossierReassessmentService
 *   - src/services/billing/SubscriptionStore
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  extractDossierEntitlementTarget,
  createConditionalSolarEntitlementMiddleware,
  consumeSubscriptionExportQuota,
} from '../src/server/dossierEntitlementHelpers';
import { handleDossierReassessmentRequest } from '../src/services/permitwise/DossierReassessmentService';
import { SubscriptionStore } from '../src/services/billing/SubscriptionStore';
import type { ReportSealRecord } from '../src/services/reports/types';

function createMockRes() {
  let statusCode = 200;
  let body: any = null;
  const res: any = {
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(payload: any) {
      body = payload;
      return res;
    },
  };
  return {
    res,
    getStatus: () => statusCode,
    getBody: () => body,
  };
}

function createInMemorySubscriptionDb(initial: Record<string, any>) {
  const store = new Map<string, any>(Object.entries(initial));
  const makeDocRef = (id: string) => ({
    id,
    get: async () => {
      const data = store.get(id);
      return { exists: data !== undefined, data: () => (data ? { ...data } : undefined) };
    },
    set: async (data: any, opts?: { merge?: boolean }) => {
      const prev = opts?.merge ? store.get(id) || {} : {};
      store.set(id, { ...prev, ...data });
    },
  });

  const db = {
    collection: (_name: string) => ({
      doc: (id: string) => makeDocRef(id),
    }),
    runTransaction: async <T>(fn: (tx: any) => Promise<T>): Promise<T> => {
      const tx = {
        get: async (ref: { id: string }) => {
          const data = store.get(ref.id);
          return { exists: data !== undefined, data: () => (data ? { ...data } : undefined) };
        },
        update: (ref: { id: string }, patch: Record<string, unknown>) => {
          const prev = store.get(ref.id) || {};
          store.set(ref.id, { ...prev, ...patch });
        },
      };
      return fn(tx);
    },
  };

  return { db, store };
}

describe('extractDossierEntitlementTarget', () => {
  it('prioritizes route params :sg26 over spoofed body.sg26 and extracts nested PermitWise profile', () => {
    const target = extractDossierEntitlementTarget({
      params: { sg26: 'C01600070000102900000' },
      body: {
        sg26: 'SPOOFED_PARCEL_ID',
        dossierPayload: {
          dossierProfile: 'TIER_2_FEASIBILITY',
          property: { sg26Code: 'C01600070000102900000' },
        },
      },
    });
    assert.equal(target.sg26, 'C01600070000102900000');
    assert.equal(target.profile, 'TIER_2_FEASIBILITY');
  });

  it('extracts sg26 from nested PermitWise payload when route param is absent', () => {
    const target = extractDossierEntitlementTarget({
      body: {
        dossierPayload: {
          property: { sg26Code: 'C01600070000205000000' },
        },
      },
    });
    assert.equal(target.sg26, 'C01600070000205000000');
    assert.equal(target.profile, 'TIER_1_FACTUAL');
  });

  it('extracts top-level sg26 and profile for planning dossier payloads', () => {
    const target = extractDossierEntitlementTarget({
      body: {
        sg26: 'C01600070000309900000',
        profile: 'TIER_2_FEASIBILITY',
      },
    });
    assert.equal(target.sg26, 'C01600070000309900000');
    assert.equal(target.profile, 'TIER_2_FEASIBILITY');
  });

  it('falls back to siteId for Solar dossier payloads', () => {
    const target = extractDossierEntitlementTarget({
      body: { siteId: 'solar-site-42', tier: 'SEALED' },
    });
    assert.equal(target.sg26, 'solar-site-42');
    assert.equal(target.profile, 'TIER_1_FACTUAL');
  });
});

describe('createConditionalSolarEntitlementMiddleware', () => {
  it('skips entitlement middleware for PLAIN and omitted tier', async () => {
    let entitlementInvoked = false;
    const guard = createConditionalSolarEntitlementMiddleware((_req, res) => {
      entitlementInvoked = true;
      res.status(402).json({ code: 'SUBSCRIPTION_REQUIRED' });
    });

    for (const body of [{ tier: 'PLAIN' }, {}, { tier: 'plain' }]) {
      let nextCalled = false;
      const { res, getStatus } = createMockRes();
      await guard({ body } as any, res, () => {
        nextCalled = true;
      });
      assert.equal(nextCalled, true);
      assert.equal(entitlementInvoked, false);
      assert.equal(getStatus(), 200);
    }
  });

  it('invokes entitlement middleware and returns 402 for SEALED tier when unentitled', async () => {
    let entitlementInvoked = false;
    const guard = createConditionalSolarEntitlementMiddleware((_req, res) => {
      entitlementInvoked = true;
      res.status(402).json({ code: 'SUBSCRIPTION_REQUIRED' });
    });

    let nextCalled = false;
    const { res, getStatus, getBody } = createMockRes();
    await guard({ body: { tier: 'SEALED', siteId: 'site-1' } } as any, res, () => {
      nextCalled = true;
    });

    assert.equal(entitlementInvoked, true);
    assert.equal(nextCalled, false);
    assert.equal(getStatus(), 402);
    assert.equal(getBody().code, 'SUBSCRIPTION_REQUIRED');
  });
});

describe('consumeSubscriptionExportQuota with SubscriptionStore', () => {
  it('increments exportsUsed and blocks once quota is exhausted', async () => {
    const { db, store } = createInMemorySubscriptionDb({
      'tenant-pro': {
        tenantId: 'tenant-pro',
        planId: 'pro',
        status: 'active',
        exportQuota: 1,
        exportsUsed: 0,
      },
    });
    const subStore = new SubscriptionStore({ db });

    const first = await consumeSubscriptionExportQuota({
      isSuperAdmin: false,
      isTokenEntitled: false,
      tenantId: 'tenant-pro',
      recordExportUsage: (tId) => subStore.recordExportUsage(tId),
    });
    assert.equal(first.allowed, true);
    assert.equal(first.deducted, true);
    assert.equal(first.remaining, 0);
    assert.equal(store.get('tenant-pro').exportsUsed, 1);

    const second = await consumeSubscriptionExportQuota({
      isSuperAdmin: false,
      isTokenEntitled: false,
      tenantId: 'tenant-pro',
      recordExportUsage: (tId) => subStore.recordExportUsage(tId),
    });
    assert.equal(second.allowed, false);
    assert.equal(second.deducted, false);
    assert.equal(store.get('tenant-pro').exportsUsed, 1);
  });

  it('skips quota deduction for super_admin and per_parcel_token callers', async () => {
    let calls = 0;
    const recordExportUsage = async () => {
      calls += 1;
      return { allowed: false, remaining: 0 };
    };

    const adminRes = await consumeSubscriptionExportQuota({
      isSuperAdmin: true,
      isTokenEntitled: false,
      tenantId: 'tenant-pro',
      recordExportUsage,
    });
    assert.equal(adminRes.allowed, true);
    assert.equal(adminRes.deducted, false);

    const tokenRes = await consumeSubscriptionExportQuota({
      isSuperAdmin: false,
      isTokenEntitled: true,
      tenantId: 'tenant-pro',
      recordExportUsage,
    });
    assert.equal(tokenRes.allowed, true);
    assert.equal(tokenRes.deducted, false);
    assert.equal(calls, 0);
  });
});

describe('PermitWise reassessment quota enforcement', () => {
  const baseSeal: ReportSealRecord = {
    id: 'a1b2c3d4e5f60000000000000000000000000000000000000000000000000099',
    shortCode: 'CW-REASS01',
    parcelId: 'C01600070000102900000',
    erfNumber: '1029',
    allotmentArea: 'Camps Bay',
    valuationZar: 4500000,
    monthlyRatesZar: 2100,
    zoningCode: 'SR1',
    coordinates: [18.378, -33.951],
    tenantId: 'tenant-reassess',
    generatedAt: '2026-01-01T00:00:00.000Z',
    expiresAt: null,
    reportType: 'feasibility_dossier',
    canonicalJson: '{}',
  };

  function createMockSealStore(seals: ReportSealRecord[]) {
    return {
      getSealByIdOrShortCode: async (q: string) =>
        seals.find((s) => s.id === q || s.shortCode === q) || null,
      getSupersedingSeal: async (id: string) =>
        seals.find((s) => s.supersedesSealId === id) || null,
    } as any;
  }

  it('rejects reassessment with HTTP 402 QUOTA_EXHAUSTED when recordExportUsage denies', async () => {
    const sealStore = createMockSealStore([baseSeal]);
    const { res, getStatus, getBody } = createMockRes();

    await handleDossierReassessmentRequest(
      {
        params: { sealId: 'CW-REASS01' },
        auth: {
          decodedToken: { uid: 'usr-quota' },
          identity: { uid: 'usr-quota', tenantId: 'tenant-reassess', isSuperAdmin: false },
        },
      },
      res,
      {
        sealStore,
        recordExportUsage: async () => ({ allowed: false, remaining: 0 }),
      },
    );

    assert.equal(getStatus(), 402);
    assert.equal(getBody().code, 'QUOTA_EXHAUSTED');
    assert.equal(getBody().data, undefined);
  });

  it('increments SubscriptionStore exportsUsed once and returns 202 when quota is available', async () => {
    const sealStore = createMockSealStore([baseSeal]);
    const { db, store } = createInMemorySubscriptionDb({
      'tenant-reassess': {
        tenantId: 'tenant-reassess',
        planId: 'pro',
        status: 'active',
        exportQuota: 5,
        exportsUsed: 2,
      },
    });
    const subStore = new SubscriptionStore({ db });
    const { res, getStatus, getBody } = createMockRes();

    await handleDossierReassessmentRequest(
      {
        params: { sealId: 'CW-REASS01' },
        auth: {
          decodedToken: { uid: 'usr-paid' },
          identity: { uid: 'usr-paid', tenantId: 'tenant-reassess', isSuperAdmin: false },
        },
      },
      res,
      {
        sealStore,
        recordExportUsage: (tId) => subStore.recordExportUsage(tId),
      },
    );

    assert.equal(getStatus(), 202);
    assert.equal(getBody().success, true);
    assert.ok(getBody().data.jobId);
    assert.equal(store.get('tenant-reassess').exportsUsed, 3);
  });

  it('does not deduct quota when seal is already superseded', async () => {
    const superseding: ReportSealRecord = {
      ...baseSeal,
      id: 'b2c3d4e5f6a10000000000000000000000000000000000000000000000000100',
      shortCode: 'CW-REASS02',
      supersedesSealId: baseSeal.id,
    };
    const sealStore = createMockSealStore([baseSeal, superseding]);
    let quotaCalls = 0;
    const { res, getStatus, getBody } = createMockRes();

    await handleDossierReassessmentRequest(
      {
        params: { sealId: 'CW-REASS01' },
        auth: {
          decodedToken: { uid: 'usr-paid' },
          identity: { uid: 'usr-paid', tenantId: 'tenant-reassess', isSuperAdmin: false },
        },
      },
      res,
      {
        sealStore,
        recordExportUsage: async () => {
          quotaCalls += 1;
          return { allowed: true, remaining: 1 };
        },
      },
    );

    assert.equal(getStatus(), 200);
    assert.equal(getBody().data.status, 'ALREADY_SUPERSEDED');
    assert.equal(quotaCalls, 0);
  });
});

describe('server.ts route mounting and fail-closed invariants', () => {
  const serverSrc = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');

  it('objectionPackEntitlementMiddleware fails closed with HTTP 503 ENTITLEMENT_SERVICE_UNAVAILABLE when !db', () => {
    const match = serverSrc.match(
      /const objectionPackEntitlementMiddleware[\s\S]*?const db = getDb\(\);\s*if \(!db\) \{([\s\S]*?)\}/
    );
    assert.ok(match, 'objectionPackEntitlementMiddleware must check !db');
    assert.match(match[1], /res\.status\(503\)/, 'must return HTTP 503 when Firestore is unavailable');
    assert.match(match[1], /ENTITLEMENT_SERVICE_UNAVAILABLE/, 'must return ENTITLEMENT_SERVICE_UNAVAILABLE code');
    assert.doesNotMatch(match[1], /return next\(\)/, 'must not fail open with next()');
  });

  it('mounts dossierEntitlementMiddleware and quota deduction on POST /api/permitwise/parcels/:sg26/dossier', () => {
    const idx = serverSrc.indexOf("app.post('/api/permitwise/parcels/:sg26/dossier'");
    assert.notEqual(idx, -1);
    const block = serverSrc.slice(idx, idx + 5000);
    const mountLine = serverSrc.slice(idx, serverSrc.indexOf('\n', idx));
    assert.ok(mountLine.includes('dossierEntitlementMiddleware'), 'must mount dossierEntitlementMiddleware');
    const quotaIdx = block.indexOf('consumeSubscriptionExportQuota');
    const saveIdx = block.indexOf('sealStore.saveSeal');
    assert.ok(quotaIdx !== -1, 'must deduct subscription export quota');
    assert.ok(saveIdx !== -1 && quotaIdx < saveIdx, 'quota deduction must happen before sealStore.saveSeal');
  });

  it('mounts dossierEntitlementMiddleware and recordExportUsage on POST /api/permitwise/dossiers/:sealId/reassess', () => {
    const idx = serverSrc.indexOf("app.post('/api/permitwise/dossiers/:sealId/reassess'");
    assert.notEqual(idx, -1);
    const mountLine = serverSrc.slice(idx, serverSrc.indexOf('\n', idx));
    const block = serverSrc.slice(idx, idx + 450);
    assert.ok(mountLine.includes('dossierEntitlementMiddleware'), 'must mount dossierEntitlementMiddleware');
    assert.ok(block.includes('recordExportUsage'), 'must pass recordExportUsage to handleDossierReassessmentRequest');
  });

  it('mounts solarDossierEntitlementMiddleware and recordExportUsage on POST /api/solar/reports/dossier', () => {
    const idx = serverSrc.indexOf("app.post('/api/solar/reports/dossier'");
    assert.notEqual(idx, -1);
    const mountLine = serverSrc.slice(idx, serverSrc.indexOf('\n', idx));
    assert.ok(
      mountLine.includes('solarDossierEntitlementMiddleware'),
      'must mount conditional solarDossierEntitlementMiddleware'
    );
    const handlerIdx = serverSrc.indexOf('createSolarDossierHandler({');
    assert.notEqual(handlerIdx, -1);
    const handlerBlock = serverSrc.slice(handlerIdx, handlerIdx + 400);
    assert.ok(handlerBlock.includes('recordExportUsage'), 'must wire recordExportUsage into createSolarDossierHandler');
  });
});
