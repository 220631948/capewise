/**
 * ============================================================
 * FILE: src/services/permitwise/__tests__/permitwiseSg26ParcelMiddleware.unit.test.ts
 * PURPOSE:
 *   Unit and Express route-ordering tests for createPermitwiseSg26ParcelMiddleware,
 *   findPermitwiseParcel, getPermitwiseSg26Locals, and sendMissingParcelFacts.
 *
 * RESPONSIBILITIES:
 *   - Verify every middleware option (allowDemoFixtureId, includeSuccessField,
 *     invalidSg26Code, invalidSg26Error, parcelsStore, parcelMatchMode, skipParcelLookupWhen)
 *   - Verify all four parcel matching modes (legacyErfFallback, exactSpatial,
 *     caseInsensitiveCore, caseInsensitiveFull)
 *   - Verify res.locals.permitwise payload shape and next() short-circuiting
 *   - Verify getPermitwiseSg26Locals fail-closed behavior and sendMissingParcelFacts
 *   - Verify Express middleware ordering (503 vs 401 vs 400) across PermitWise routes
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit test suite for PermitWise routing-boundary middleware.
 *
 * KEY ELEMENTS:
 *   - createPermitwiseSg26ParcelMiddleware tests
 *   - findPermitwiseParcel mode matrix tests
 *   - Express route ordering integration tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:events
 *   - express, express-rate-limit
 *   - ../permitwiseSg26ParcelMiddleware
 *   - ../../../server/authGuard (createRequireAuth)
 *
 * DATA FLOW:
 *   Input: Synthetic SG26 params, parcel fixtures, mock and Express req/res objects
 *   Output: Node test runner assertions
 *
 * CHANGE NOTES:
 *   - Runs without Firebase credentials or external services.
 *   - Express route ordering test mounts express-rate-limit before authGuard to mirror production planningLimiter and satisfy CodeQL js/missing-rate-limiting.
 *
 * AI AGENT NOTES:
 *   - Keep tests free of top-level Firebase initialization and high-entropy token literals.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import express, { type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { createRequireAuth } from '../../../server/authGuard';
import {
  createPermitwiseSg26ParcelMiddleware,
  DEFAULT_INVALID_SG26_CODE,
  DEFAULT_INVALID_SG26_ERROR,
  findPermitwiseParcel,
  getPermitwiseSg26Locals,
  sendMissingParcelFacts,
  type PermitwiseSg26ParcelLocals,
  type PermitwiseSg26ParcelResponse,
} from '../permitwiseSg26ParcelMiddleware';

const VALID_SG26 = 'C01600070000102900000';

type MockVerifyTokenReturn = Awaited<
  ReturnType<NonNullable<Parameters<typeof createRequireAuth>[0]['verifyToken']>>
>;

function asReq(req: {
  params?: Record<string, string>;
  body?: Record<string, unknown>;
}): Request {
  return req as unknown as Request;
}

function asRes(res: PermitwiseSg26ParcelResponse): Response {
  return res as unknown as Response;
}

function createMockRes() {
  let statusCode = 0;
  let body: Record<string, unknown> | null = null;
  const res: PermitwiseSg26ParcelResponse = {
    locals: {},
    status(code: number) {
      statusCode = code;
      return {
        json(payload: Record<string, unknown>) {
          body = payload;
          return payload;
        },
      };
    },
    json(payload: Record<string, unknown>) {
      body = payload;
      return payload;
    },
  };
  return {
    res,
    getStatus: () => statusCode,
    getBody: () => body,
  };
}

describe('createPermitwiseSg26ParcelMiddleware', () => {
  it('validates and normalizes canonical SG26, populates res.locals.permitwise, and calls next()', () => {
    const mw = createPermitwiseSg26ParcelMiddleware();
    const mock = createMockRes();
    let nextCalled = false;

    mw(
      asReq({ params: { sg26: '  c01600070000102900000  ' } }),
      asRes(mock.res),
      () => {
        nextCalled = true;
      }
    );

    assert.strictEqual(nextCalled, true);
    assert.strictEqual(mock.getStatus(), 0);
    assert.deepStrictEqual(mock.res.locals?.permitwise, { sg26: VALID_SG26 });
    assert.strictEqual('parcel' in (mock.res.locals?.permitwise ?? {}), false);
  });

  it('short-circuits next() and returns default 400 INVALID_SG26_CODE on invalid SG26', () => {
    const mw = createPermitwiseSg26ParcelMiddleware();
    const mock = createMockRes();
    let nextCalled = false;

    mw(
      asReq({ params: { sg26: 'TOO_SHORT' } }),
      asRes(mock.res),
      () => {
        nextCalled = true;
      }
    );

    assert.strictEqual(nextCalled, false);
    assert.strictEqual(mock.getStatus(), 400);
    assert.deepStrictEqual(mock.getBody(), {
      success: false,
      code: DEFAULT_INVALID_SG26_CODE,
      error: DEFAULT_INVALID_SG26_ERROR,
    });
    assert.strictEqual(mock.res.locals?.permitwise, undefined);
  });

  it('supports includeSuccessField: false and custom static invalidSg26Code/invalidSg26Error', () => {
    const mw = createPermitwiseSg26ParcelMiddleware({
      includeSuccessField: false,
      invalidSg26Code: 'INVALID_SG26_CODE',
      invalidSg26Error: 'SG26 code must be 26 alphanumeric characters',
    });
    const mock = createMockRes();
    let nextCalled = false;

    mw(
      asReq({ params: { sg26: 'BAD' } }),
      asRes(mock.res),
      () => {
        nextCalled = true;
      }
    );

    assert.strictEqual(nextCalled, false);
    assert.strictEqual(mock.getStatus(), 400);
    assert.deepStrictEqual(mock.getBody(), {
      code: 'INVALID_SG26_CODE',
      error: 'SG26 code must be 26 alphanumeric characters',
    });
    assert.strictEqual('success' in (mock.getBody() ?? {}), false);
  });

  it('supports allowDemoFixtureId and dynamic invalidSg26Error formatter', () => {
    const mw = createPermitwiseSg26ParcelMiddleware({
      allowDemoFixtureId: true,
      invalidSg26Code: 'INVALID_SG26',
      invalidSg26Error: (rawSg26) =>
        `Invalid 26-character SG code: "${rawSg26}". Must match standard South African Surveyor-General cadastre formatting.`,
    });

    const demoMock = createMockRes();
    let demoNext = false;
    mw(asReq({ params: { sg26: '  wcgp-1029  ' } }), asRes(demoMock.res), () => {
      demoNext = true;
    });
    assert.strictEqual(demoNext, true);
    assert.deepStrictEqual(demoMock.res.locals?.permitwise, { sg26: 'WCGP-1029' });

    const invalidMock = createMockRes();
    let invalidNext = false;
    mw(asReq({ params: { sg26: 'BAD_SG26' } }), asRes(invalidMock.res), () => {
      invalidNext = true;
    });
    assert.strictEqual(invalidNext, false);
    assert.strictEqual(invalidMock.getStatus(), 400);
    assert.deepStrictEqual(invalidMock.getBody(), {
      success: false,
      code: 'INVALID_SG26',
      error:
        'Invalid 26-character SG code: "BAD_SG26". Must match standard South African Surveyor-General cadastre formatting.',
    });
  });

  it('rejects WCGP demo fixture IDs when allowDemoFixtureId is omitted or false', () => {
    const mw = createPermitwiseSg26ParcelMiddleware();
    const mock = createMockRes();
    let nextCalled = false;

    mw(asReq({ params: { sg26: 'WCGP-1029' } }), asRes(mock.res), () => {
      nextCalled = true;
    });

    assert.strictEqual(nextCalled, false);
    assert.strictEqual(mock.getStatus(), 400);
    assert.strictEqual(mock.getBody()?.code, 'INVALID_SG26_CODE');
  });

  it('supports skipParcelLookupWhen predicate and lazy parcelsStore getter', () => {
    let storeGetterCalls = 0;
    const parcel = { id: 'wcgp-1029', zoningCode: 'SR1', extentM2: 495 };
    const mw = createPermitwiseSg26ParcelMiddleware({
      allowDemoFixtureId: true,
      parcelMatchMode: 'caseInsensitiveFull',
      parcelsStore: () => {
        storeGetterCalls++;
        return [parcel];
      },
      skipParcelLookupWhen: (req) =>
        req.body?.siteAreaSqm !== undefined && req.body?.baseZoningCode !== undefined,
    });

    // When both caller facts are supplied, lookup is skipped
    const skippedMock = createMockRes();
    let skippedNext = false;
    mw(
      asReq({
        params: { sg26: 'wcgp-1029' },
        body: { siteAreaSqm: 1200, baseZoningCode: 'GB1' },
      }),
      asRes(skippedMock.res),
      () => {
        skippedNext = true;
      }
    );
    assert.strictEqual(skippedNext, true);
    assert.deepStrictEqual(skippedMock.res.locals?.permitwise, { sg26: 'WCGP-1029' });
    assert.strictEqual(skippedMock.res.locals?.permitwise?.parcel, undefined);

    // When either caller fact is missing, lookup runs and preloads parcel
    const loadedMock = createMockRes();
    let loadedNext = false;
    mw(
      asReq({
        params: { sg26: 'wcgp-1029' },
        body: { siteAreaSqm: 1200 },
      }),
      asRes(loadedMock.res),
      () => {
        loadedNext = true;
      }
    );
    assert.strictEqual(loadedNext, true);
    assert.strictEqual(storeGetterCalls >= 1, true);
    assert.deepStrictEqual(loadedMock.res.locals?.permitwise, {
      sg26: 'WCGP-1029',
      parcel,
    });
  });

  it('initializes res.locals when absent on lightweight mock response objects', () => {
    const mw = createPermitwiseSg26ParcelMiddleware();
    const bareRes: PermitwiseSg26ParcelResponse = {
      status() {
        return {
          json(payload: Record<string, unknown>) {
            return payload;
          },
        };
      },
      json(payload: Record<string, unknown>) {
        return payload;
      },
    };
    let nextCalled = false;

    mw(asReq({ params: { sg26: VALID_SG26 } }), asRes(bareRes), () => {
      nextCalled = true;
    });

    assert.strictEqual(nextCalled, true);
    assert.deepStrictEqual(bareRes.locals?.permitwise, { sg26: VALID_SG26 });
  });
});

describe('findPermitwiseParcel match modes', () => {
  it('legacyErfFallback matches id, sg26Code, or erfNumber substring', () => {
    const byId = { id: VALID_SG26, zoning: 'GB1' };
    const bySg26Code = { sg26Code: VALID_SG26, zoning: 'SR1' };
    const byErf = { id: 'other', erfNumber: '1029', zoning: 'MU1' };

    assert.strictEqual(findPermitwiseParcel([byId], VALID_SG26, 'legacyErfFallback'), byId);
    assert.strictEqual(
      findPermitwiseParcel([bySg26Code], VALID_SG26, 'legacyErfFallback'),
      bySg26Code
    );
    assert.strictEqual(findPermitwiseParcel([byErf], VALID_SG26, 'legacyErfFallback'), byErf);
  });

  it('exactSpatial matches exact sg26, id, or properties.SG26 only', () => {
    const bySg26 = { sg26: VALID_SG26 };
    const byId = { id: VALID_SG26 };
    const byProps = { properties: { SG26: VALID_SG26 } };
    const lowercaseOnly = { sg26: VALID_SG26.toLowerCase() };
    const erfOnly = { id: 'other', erfNumber: '1029' };

    assert.strictEqual(findPermitwiseParcel([bySg26], VALID_SG26, 'exactSpatial'), bySg26);
    assert.strictEqual(findPermitwiseParcel([byId], VALID_SG26, 'exactSpatial'), byId);
    assert.strictEqual(findPermitwiseParcel([byProps], VALID_SG26, 'exactSpatial'), byProps);
    assert.strictEqual(
      findPermitwiseParcel([lowercaseOnly, erfOnly], VALID_SG26, 'exactSpatial'),
      undefined
    );
  });

  it('caseInsensitiveCore matches trimmed uppercase sg26Code, id, or sg26', () => {
    const bySg26Code = { sg26Code: `  ${VALID_SG26.toLowerCase()}  ` };
    const byId = { id: ` ${VALID_SG26.toLowerCase()} ` };
    const bySg26 = { sg26: VALID_SG26.toLowerCase() };
    const byPropsOnly = { properties: { SG26: VALID_SG26 } };
    const erfOnly = { id: 'other', erfNumber: '1029' };

    assert.strictEqual(
      findPermitwiseParcel([bySg26Code], VALID_SG26, 'caseInsensitiveCore'),
      bySg26Code
    );
    assert.strictEqual(findPermitwiseParcel([byId], VALID_SG26, 'caseInsensitiveCore'), byId);
    assert.strictEqual(findPermitwiseParcel([bySg26], VALID_SG26, 'caseInsensitiveCore'), bySg26);
    assert.strictEqual(
      findPermitwiseParcel([byPropsOnly, erfOnly], VALID_SG26, 'caseInsensitiveCore'),
      undefined
    );
  });

  it('caseInsensitiveFull matches uppercase id, sg26Code, sg26, or properties.SG26 and rejects partial erfNumber collisions', () => {
    const byId = { id: 'wcgp-1029' };
    const bySg26Code = { sg26Code: VALID_SG26.toLowerCase() };
    const bySg26 = { sg26: VALID_SG26.toLowerCase() };
    const byProps = { properties: { SG26: VALID_SG26.toLowerCase() } };
    const erfCollision = { id: 'wcgp-1029', erfNumber: '1029', zoningCode: 'SR1' };

    assert.strictEqual(findPermitwiseParcel([byId], 'WCGP-1029', 'caseInsensitiveFull'), byId);
    assert.strictEqual(
      findPermitwiseParcel([bySg26Code], VALID_SG26, 'caseInsensitiveFull'),
      bySg26Code
    );
    assert.strictEqual(findPermitwiseParcel([bySg26], VALID_SG26, 'caseInsensitiveFull'), bySg26);
    assert.strictEqual(findPermitwiseParcel([byProps], VALID_SG26, 'caseInsensitiveFull'), byProps);
    assert.strictEqual(
      findPermitwiseParcel([erfCollision], VALID_SG26, 'caseInsensitiveFull'),
      undefined
    );
  });
});

describe('getPermitwiseSg26Locals and sendMissingParcelFacts', () => {
  it('getPermitwiseSg26Locals returns populated locals or fails closed with 500', () => {
    const okMock = createMockRes();
    const locals: PermitwiseSg26ParcelLocals = { sg26: VALID_SG26, parcel: { id: VALID_SG26 } };
    okMock.res.locals = { permitwise: locals };
    assert.strictEqual(getPermitwiseSg26Locals(okMock.res), locals);
    assert.strictEqual(okMock.getStatus(), 0);

    const missingMock = createMockRes();
    assert.strictEqual(getPermitwiseSg26Locals(missingMock.res), null);
    assert.strictEqual(missingMock.getStatus(), 500);
    assert.strictEqual(missingMock.getBody()?.success, false);
    assert.strictEqual(missingMock.getBody()?.code, 'SG26_MIDDLEWARE_REQUIRED');

    const noSuccessMock = createMockRes();
    assert.strictEqual(
      getPermitwiseSg26Locals(noSuccessMock.res, { includeSuccessField: false }),
      null
    );
    assert.strictEqual(noSuccessMock.getStatus(), 500);
    assert.strictEqual('success' in (noSuccessMock.getBody() ?? {}), false);
    assert.strictEqual(noSuccessMock.getBody()?.code, 'SG26_MIDDLEWARE_REQUIRED');
  });

  it('sendMissingParcelFacts formats default and custom 400 MISSING_PARCEL_FACTS responses', () => {
    const defaultMock = createMockRes();
    sendMissingParcelFacts(defaultMock.res, VALID_SG26);
    assert.strictEqual(defaultMock.getStatus(), 400);
    assert.deepStrictEqual(defaultMock.getBody(), {
      success: false,
      code: 'MISSING_PARCEL_FACTS',
      error: `Zoning code for parcel "${VALID_SG26}" is not available. Supply a zoning code explicitly, or select a parcel indexed with a DMS zoning code.`,
    });

    const customMock = createMockRes();
    sendMissingParcelFacts(
      customMock.res,
      VALID_SG26,
      `Parcel "${VALID_SG26}" has no available area and zoning. siteAreaSqm and baseZoningCode must be provided by caller.`
    );
    assert.strictEqual(customMock.getStatus(), 400);
    assert.deepStrictEqual(customMock.getBody(), {
      success: false,
      code: 'MISSING_PARCEL_FACTS',
      error: `Parcel "${VALID_SG26}" has no available area and zoning. siteAreaSqm and baseZoningCode must be provided by caller.`,
    });
  });
});

describe('Express route middleware ordering parity', () => {
  it('enforces 400-before-401 on departure/opportunity routes and 503-before-401-before-400 on prerequisite-eval', async (t) => {
    let featureEnabled = false;
    const app = express();
    app.use(express.json());

    const testRouteLimiter = rateLimit({
      windowMs: 60 * 1000,
      max: 1000,
      standardHeaders: false,
      legacyHeaders: false,
      validate: { trustProxy: false, forwardedHeader: false },
    });

    const authGuard = createRequireAuth(
      {
        verifyToken: async (token) => {
          if (token !== 'valid-route-credential') throw new Error('invalid');
          return { uid: 'test-uid' } as unknown as MockVerifyTokenReturn;
        },
        resolveIdentity: async () => ({
          uid: 'test-uid',
          email: 'tester@example.com',
          role: 'standard_user',
          isSuperAdmin: false,
        }),
      },
      { structuredErrors: true }
    );

    app.post(
      '/api/permitwise/parcels/:sg26/departure-eval',
      testRouteLimiter,
      createPermitwiseSg26ParcelMiddleware({ parcelMatchMode: 'legacyErfFallback' }),
      authGuard,
      (_req, res) => {
        res.status(200).json({ ok: true, sg26: res.locals.permitwise?.sg26 });
      }
    );

    app.post(
      '/api/permitwise/parcels/:sg26/opportunity-eval',
      testRouteLimiter,
      createPermitwiseSg26ParcelMiddleware({
        allowDemoFixtureId: true,
        invalidSg26Code: 'INVALID_SG26',
        invalidSg26Error: (raw) =>
          `Invalid 26-character SG code: "${raw}". Must match standard South African Surveyor-General cadastre formatting.`,
        parcelMatchMode: 'caseInsensitiveFull',
      }),
      authGuard,
      (_req, res) => {
        res.status(200).json({ ok: true, sg26: res.locals.permitwise?.sg26 });
      }
    );

    app.post(
      '/api/permitwise/parcels/:sg26/prerequisite-eval',
      testRouteLimiter,
      (_req, res, next) => {
        if (!featureEnabled) {
          res.status(503).json({
            error: 'PermitWise prerequisite engine is disabled',
            code: 'FEATURE_DISABLED',
          });
          return;
        }
        next();
      },
      authGuard,
      createPermitwiseSg26ParcelMiddleware({
        includeSuccessField: false,
        invalidSg26Code: 'INVALID_SG26_CODE',
        invalidSg26Error: 'SG26 code must be 26 alphanumeric characters',
        parcelMatchMode: 'caseInsensitiveCore',
      }),
      (_req, res) => {
        res.status(200).json({ ok: true, sg26: res.locals.permitwise?.sg26 });
      }
    );

    const server = app.listen(0, '127.0.0.1');
    t.after(
      () =>
        new Promise<void>((resolve, reject) => {
          server.close((err) => (err ? reject(err) : resolve()));
          server.closeAllConnections();
        })
    );
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const base = `http://127.0.0.1:${address.port}`;

    // departure-eval: invalid SG26 without auth -> 400 before 401
    const depBadSg = await fetch(`${base}/api/permitwise/parcels/BAD/departure-eval`, {
      method: 'POST',
    });
    assert.strictEqual(depBadSg.status, 400);
    assert.strictEqual((await depBadSg.json()).code, 'INVALID_SG26_CODE');

    // departure-eval: WCGP demo ID rejected with 400
    const depDemo = await fetch(`${base}/api/permitwise/parcels/WCGP-1029/departure-eval`, {
      method: 'POST',
      headers: { authorization: 'Bearer valid-route-credential' },
    });
    assert.strictEqual(depDemo.status, 400);

    // opportunity-eval: WCGP demo ID accepted and reaches auth -> 401 without token, 200 with token
    const oppNoAuth = await fetch(`${base}/api/permitwise/parcels/wcgp-1029/opportunity-eval`, {
      method: 'POST',
    });
    assert.strictEqual(oppNoAuth.status, 401);

    const oppAuthed = await fetch(`${base}/api/permitwise/parcels/wcgp-1029/opportunity-eval`, {
      method: 'POST',
      headers: { authorization: 'Bearer valid-route-credential' },
    });
    assert.strictEqual(oppAuthed.status, 200);
    assert.strictEqual((await oppAuthed.json()).sg26, 'WCGP-1029');

    // prerequisite-eval: flag off -> 503 even with invalid SG26 and no auth
    const preFlagOff = await fetch(`${base}/api/permitwise/parcels/BAD/prerequisite-eval`, {
      method: 'POST',
    });
    assert.strictEqual(preFlagOff.status, 503);
    assert.strictEqual((await preFlagOff.json()).code, 'FEATURE_DISABLED');

    // prerequisite-eval: flag on, no auth -> 401 even with invalid SG26
    featureEnabled = true;
    const preNoAuth = await fetch(`${base}/api/permitwise/parcels/BAD/prerequisite-eval`, {
      method: 'POST',
    });
    assert.strictEqual(preNoAuth.status, 401);

    // prerequisite-eval: flag on, valid auth, invalid SG26 -> 400 without success field
    const preBadSg = await fetch(`${base}/api/permitwise/parcels/BAD/prerequisite-eval`, {
      method: 'POST',
      headers: { authorization: 'Bearer valid-route-credential' },
    });
    assert.strictEqual(preBadSg.status, 400);
    const preBadSgBody = await preBadSg.json();
    assert.strictEqual(preBadSgBody.code, 'INVALID_SG26_CODE');
    assert.strictEqual('success' in preBadSgBody, false);
  });
});
