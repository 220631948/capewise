/**
 * ============================================================
 * FILE: src/services/permitwise/__tests__/permitwiseRouteHelpers.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying the shared PermitWise SG26 validation,
 *   parcelsStore lookup modes, and MISSING_PARCEL_FACTS response helpers
 *   in permitwiseRouteHelpers.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify validatePermitwiseSg26Param defaults, normalization, and all
 *     per-route options (allowDemoFixtureId, includeSuccessField, code, error)
 *   - Verify findParcelInStore across all four matching modes
 *     (legacyErfFallback, exactSpatial, caseInsensitiveCore, caseInsensitiveFull)
 *   - Verify partial erfNumber collision rejection in caseInsensitiveFull
 *   - Verify sendMissingParcelFactsResponse HTTP 400 payload shape
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for shared PermitWise route-boundary helpers.
 *
 * KEY ELEMENTS:
 *   - validatePermitwiseSg26Param tests
 *   - findParcelInStore mode tests
 *   - sendMissingParcelFactsResponse tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../permitwiseRouteHelpers
 *
 * DATA FLOW:
 *   Input: Synthetic req/res mocks and parcel store fixtures
 *   Output: Node test runner pass/fail assertions
 *
 * CHANGE NOTES:
 *   - Runs without Firebase credentials or live Express server.
 *
 * AI AGENT NOTES:
 *   - Keep tests free of top-level Firebase initialization.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  validatePermitwiseSg26Param,
  findParcelInStore,
  sendMissingParcelFactsResponse,
  type PermitwiseRouteJsonResponse,
} from '../permitwiseRouteHelpers';

function createMockRes() {
  let statusCode = 0;
  let body: Record<string, unknown> | null = null;
  const res: PermitwiseRouteJsonResponse = {
    status(code: number) {
      statusCode = code;
      return {
        json(payload: Record<string, unknown>) {
          body = payload;
          return payload;
        },
      };
    },
  };
  return {
    res,
    getStatus: () => statusCode,
    getBody: () => body,
  };
}

describe('validatePermitwiseSg26Param', () => {
  it('returns normalized SG26 when valid and leaves response untouched', () => {
    const mock = createMockRes();
    const result = validatePermitwiseSg26Param(
      { params: { sg26: '  c01600070000102900000  ' } },
      mock.res
    );

    assert.deepStrictEqual(result, { ok: true, sg26: 'C01600070000102900000' });
    assert.strictEqual(mock.getStatus(), 0);
    assert.strictEqual(mock.getBody(), null);
  });

  it('writes default 400 INVALID_SG26_CODE payload with success: false on invalid or missing SG26', () => {
    const invalidMock = createMockRes();
    const invalidResult = validatePermitwiseSg26Param(
      { params: { sg26: 'BAD' } },
      invalidMock.res
    );

    assert.deepStrictEqual(invalidResult, { ok: false });
    assert.strictEqual(invalidMock.getStatus(), 400);
    assert.deepStrictEqual(invalidMock.getBody(), {
      success: false,
      error:
        'Invalid SG26 cadastral key. Expected 18-26 alphanumeric characters (e.g. C01600070000102900000).',
      code: 'INVALID_SG26_CODE',
    });

    const missingMock = createMockRes();
    const missingResult = validatePermitwiseSg26Param({}, missingMock.res);
    assert.deepStrictEqual(missingResult, { ok: false });
    assert.strictEqual(missingMock.getStatus(), 400);
    assert.strictEqual(missingMock.getBody()?.code, 'INVALID_SG26_CODE');
  });

  it('supports allowDemoFixtureId opt-in without enabling it by default', () => {
    const defaultMock = createMockRes();
    const defaultResult = validatePermitwiseSg26Param(
      { params: { sg26: 'WCGP-123' } },
      defaultMock.res
    );
    assert.deepStrictEqual(defaultResult, { ok: false });
    assert.strictEqual(defaultMock.getStatus(), 400);

    const optInMock = createMockRes();
    const optInResult = validatePermitwiseSg26Param(
      { params: { sg26: '  wcgp-123  ' } },
      optInMock.res,
      { allowDemoFixtureId: true }
    );
    assert.deepStrictEqual(optInResult, { ok: true, sg26: 'WCGP-123' });
    assert.strictEqual(optInMock.getStatus(), 0);
  });

  it('omits success field when includeSuccessField is false and supports static error string', () => {
    const mock = createMockRes();
    const result = validatePermitwiseSg26Param(
      { params: { sg26: 'SHORT' } },
      mock.res,
      {
        includeSuccessField: false,
        error: 'SG26 code must be 26 alphanumeric characters',
      }
    );

    assert.deepStrictEqual(result, { ok: false });
    assert.strictEqual(mock.getStatus(), 400);
    assert.deepStrictEqual(mock.getBody(), {
      error: 'SG26 code must be 26 alphanumeric characters',
      code: 'INVALID_SG26_CODE',
    });
    assert.strictEqual('success' in (mock.getBody() ?? {}), false);
  });

  it('supports custom code and dynamic error formatter receiving raw SG26', () => {
    const mock = createMockRes();
    const result = validatePermitwiseSg26Param(
      { params: { sg26: 'bad-id!' } },
      mock.res,
      {
        allowDemoFixtureId: true,
        code: 'INVALID_SG26',
        error: (raw) =>
          `Invalid 26-character SG code: "${raw}". Must match standard South African Surveyor-General cadastre formatting.`,
      }
    );

    assert.deepStrictEqual(result, { ok: false });
    assert.strictEqual(mock.getStatus(), 400);
    assert.deepStrictEqual(mock.getBody(), {
      success: false,
      code: 'INVALID_SG26',
      error:
        'Invalid 26-character SG code: "bad-id!". Must match standard South African Surveyor-General cadastre formatting.',
    });
  });
});

describe('findParcelInStore', () => {
  const validSg26 = 'C01600070000102900000';

  it('returns undefined for missing, non-array, empty store, or empty SG26', () => {
    assert.strictEqual(findParcelInStore(undefined, validSg26, 'legacyErfFallback'), undefined);
    assert.strictEqual(findParcelInStore(null, validSg26, 'exactSpatial'), undefined);
    assert.strictEqual(findParcelInStore([], validSg26, 'caseInsensitiveCore'), undefined);
    assert.strictEqual(
      findParcelInStore([{ id: validSg26 }], '', 'caseInsensitiveFull'),
      undefined
    );
  });

  it('legacyErfFallback matches exact id, exact sg26Code, or erfNumber substring', () => {
    const byId = { id: validSg26, label: 'id' };
    const bySg26Code = { sg26Code: validSg26, label: 'sg26Code' };
    const byErf = { id: 'OTHER', erfNumber: 1029, label: 'erf' };
    const lowerOnly = { id: validSg26.toLowerCase(), label: 'lower' };

    assert.strictEqual(findParcelInStore([byId], validSg26, 'legacyErfFallback'), byId);
    assert.strictEqual(findParcelInStore([bySg26Code], validSg26, 'legacyErfFallback'), bySg26Code);
    assert.strictEqual(findParcelInStore([byErf], validSg26, 'legacyErfFallback'), byErf);
    assert.strictEqual(findParcelInStore([lowerOnly], validSg26, 'legacyErfFallback'), undefined);
  });

  it('exactSpatial matches exact sg26, id, or properties.SG26 only', () => {
    const bySg26 = { sg26: validSg26 };
    const byId = { id: validSg26 };
    const byProp = { properties: { SG26: validSg26 } };
    const bySg26Code = { sg26Code: validSg26 };
    const byLowerProp = { properties: { SG26: validSg26.toLowerCase() } };

    assert.strictEqual(findParcelInStore([bySg26], validSg26, 'exactSpatial'), bySg26);
    assert.strictEqual(findParcelInStore([byId], validSg26, 'exactSpatial'), byId);
    assert.strictEqual(findParcelInStore([byProp], validSg26, 'exactSpatial'), byProp);
    assert.strictEqual(findParcelInStore([bySg26Code], validSg26, 'exactSpatial'), undefined);
    assert.strictEqual(findParcelInStore([byLowerProp], validSg26, 'exactSpatial'), undefined);
  });

  it('caseInsensitiveCore matches trimmed uppercase sg26Code, id, or sg26', () => {
    const bySg26Code = { sg26Code: `  ${validSg26.toLowerCase()}  ` };
    const byId = { id: ` ${validSg26.toLowerCase()} ` };
    const bySg26 = { sg26: validSg26.toLowerCase() };
    const byPropOnly = { properties: { SG26: validSg26 } };

    assert.strictEqual(
      findParcelInStore([bySg26Code], ` ${validSg26.toLowerCase()} `, 'caseInsensitiveCore'),
      bySg26Code
    );
    assert.strictEqual(findParcelInStore([byId], validSg26, 'caseInsensitiveCore'), byId);
    assert.strictEqual(findParcelInStore([bySg26], validSg26, 'caseInsensitiveCore'), bySg26);
    assert.strictEqual(
      findParcelInStore([byPropOnly], validSg26, 'caseInsensitiveCore'),
      undefined
    );
  });

  it('caseInsensitiveFull matches uppercase id, sg26Code, sg26, or properties.SG26 and rejects partial erfNumber collisions', () => {
    const byId = { id: validSg26.toLowerCase() };
    const bySg26Code = { sg26Code: validSg26.toLowerCase() };
    const bySg26 = { sg26: validSg26.toLowerCase() };
    const byProp = { properties: { SG26: validSg26.toLowerCase() } };
    const partialErfCollision = { id: 'OTHER_PARCEL', erfNumber: 1029 };

    assert.strictEqual(findParcelInStore([byId], validSg26, 'caseInsensitiveFull'), byId);
    assert.strictEqual(
      findParcelInStore([bySg26Code], validSg26, 'caseInsensitiveFull'),
      bySg26Code
    );
    assert.strictEqual(findParcelInStore([bySg26], validSg26, 'caseInsensitiveFull'), bySg26);
    assert.strictEqual(findParcelInStore([byProp], validSg26, 'caseInsensitiveFull'), byProp);
    assert.strictEqual(
      findParcelInStore([partialErfCollision], validSg26, 'caseInsensitiveFull'),
      undefined
    );
  });
});

describe('sendMissingParcelFactsResponse', () => {
  it('writes HTTP 400 with success: false, MISSING_PARCEL_FACTS code, and configured error', () => {
    const mock = createMockRes();
    const message =
      'Zoning code for parcel "C01600070000102900000" is not available. Supply a zoning code explicitly, or select a parcel indexed with a DMS zoning code.';

    sendMissingParcelFactsResponse(mock.res, message);

    assert.strictEqual(mock.getStatus(), 400);
    assert.deepStrictEqual(mock.getBody(), {
      success: false,
      code: 'MISSING_PARCEL_FACTS',
      error: message,
    });
  });
});
