/**
 * ============================================================
 * FILE: src/server/middleware/requireAuthorizedTenant.test.ts
 * PURPOSE:
 *   Unit tests for the centralized tenant authorization middleware factory
 *   (createRequireAuthorizedTenant), shared resolution core
 *   (resolveAuthorizedTenantCore), getAuthorizedTenantId, and
 *   isValidTenantSegment in src/server/middleware/requireAuthorizedTenant.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify isValidTenantSegment rejects empty, >128-char, and slash values
 *   - Verify query, body, and header requested tenant extraction
 *   - Verify claim trimming, custom validators, and super-admin fallback paths
 *   - Verify cross-tenant rejection and validateRequestedBeforeCrossTenant ordering
 *   - Verify res.locals.authorizedTenantId assignment and next() invocation
 *   - Verify custom error envelopes ({ error }, { error, code }, { code, message })
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { NextFunction, Request, Response } from 'express';
import type { RequesterIdentity } from '../authGuard.ts';
import {
  createRequireAuthorizedTenant,
  getAuthorizedTenantId,
  isValidTenantSegment,
  resolveAuthorizedTenantCore,
  type TenantAuthFailureContext,
} from './requireAuthorizedTenant.ts';

interface MockResState {
  statusCode: number;
  body: unknown;
}

function makeMockRes(withLocals = true): { res: Response; state: MockResState } {
  const state: MockResState = {
    statusCode: 200,
    body: null,
  };
  const res: Record<string, unknown> = {
    status(code: number) {
      state.statusCode = code;
      return res;
    },
    json(payload: unknown) {
      state.body = payload;
      return res;
    },
  };
  if (withLocals) {
    res.locals = {};
  }
  return { res: res as unknown as Response, state };
}

function makeReq(opts: {
  identity?: RequesterIdentity | null;
  query?: Record<string, unknown>;
  body?: Record<string, unknown>;
  headers?: Record<string, string>;
}): Request {
  const req: Record<string, unknown> = {
    query: opts.query ?? {},
    body: opts.body ?? {},
    headers: opts.headers ?? {},
  };
  if (opts.identity !== undefined) {
    req.auth = opts.identity ? { identity: opts.identity, decodedToken: { uid: opts.identity.uid } } : {};
  }
  return req as unknown as Request;
}

const standardIdentity = (tenantId: string | null = 'tenant-a'): RequesterIdentity => ({
  uid: 'u-std',
  email: 'std@example.test',
  role: 'standard_user',
  isSuperAdmin: false,
  tenantId,
});

const superAdminIdentity = (tenantId: string | null = null): RequesterIdentity => ({
  uid: 'u-super',
  email: 'super@example.test',
  role: 'super_admin',
  isSuperAdmin: true,
  tenantId,
});

describe('isValidTenantSegment', () => {
  it('accepts non-empty segments up to 128 chars without slashes', () => {
    assert.equal(isValidTenantSegment('tenant-123_abc.v1'), true);
    assert.equal(isValidTenantSegment('a'.repeat(128)), true);
  });

  it('rejects empty strings, strings over 128 chars, and segments containing slashes', () => {
    assert.equal(isValidTenantSegment(''), false);
    assert.equal(isValidTenantSegment('a'.repeat(129)), false);
    assert.equal(isValidTenantSegment('tenant/other'), false);
    assert.equal(isValidTenantSegment('../escape'), false);
  });
});

describe('createRequireAuthorizedTenant', () => {
  it('extracts requested tenant from query, body, and header and attaches authorizedTenantId to res.locals', () => {
    const sources: Array<{
      name: string;
      extract: (req: Request) => unknown;
      req: Request;
    }> = [
      {
        name: 'query',
        extract: (req) => req.query?.tenantId,
        req: makeReq({ identity: superAdminIdentity(), query: { tenantId: 'tenant-query' } }),
      },
      {
        name: 'body',
        extract: (req) => req.body?.tenantId,
        req: makeReq({ identity: superAdminIdentity(), body: { tenantId: 'tenant-body' } }),
      },
      {
        name: 'header',
        extract: (req) => req.headers['x-tenant-id'],
        req: makeReq({ identity: superAdminIdentity(), headers: { 'x-tenant-id': 'tenant-header' } }),
      },
    ];

    for (const src of sources) {
      const mw = createRequireAuthorizedTenant({
        extractRequestedTenant: src.extract,
        validator: isValidTenantSegment,
        formatError: () => ({ status: 400, body: { error: 'unexpected' } }),
      });

      const { res, state } = makeMockRes();
      let nextCalled = false;
      const next: NextFunction = () => {
        nextCalled = true;
      };

      mw(src.req, res, next);
      assert.equal(nextCalled, true, `next() should be called for ${src.name}`);
      assert.equal(state.statusCode, 200);
      assert.equal(res.locals.authorizedTenantId, `tenant-${src.name}`);
      assert.equal(getAuthorizedTenantId(res), `tenant-${src.name}`);
    }
  });

  it('initializes res.locals if absent on a mock response', () => {
    const mw = createRequireAuthorizedTenant({
      extractRequestedTenant: () => undefined,
      formatError: () => ({ status: 403, body: { error: 'denied' } }),
    });
    const { res } = makeMockRes(false);
    let nextCalled = false;
    mw(makeReq({ identity: standardIdentity('tenant-a') }), res, () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, true);
    assert.equal(getAuthorizedTenantId(res), 'tenant-a');
  });

  it('rejects missing authentication with unauthenticated failure without calling next()', () => {
    const mw = createRequireAuthorizedTenant({
      extractRequestedTenant: () => undefined,
      formatError: (failure) => ({
        status: failure.reason === 'unauthenticated' ? 401 : 403,
        body: { error: 'Authentication required' },
      }),
    });

    const { res, state } = makeMockRes();
    let nextCalled = false;
    mw(makeReq({}), res, () => {
      nextCalled = true;
    });

    assert.equal(nextCalled, false);
    assert.equal(state.statusCode, 401);
    assert.deepEqual(state.body, { error: 'Authentication required' });
  });

  it('rejects cross-tenant requests from non-super-admins with configured { error, code } payload', () => {
    const mw = createRequireAuthorizedTenant({
      extractRequestedTenant: (req) => req.body?.tenantId,
      formatError: (failure) => {
        if (failure.reason === 'cross_tenant') {
          return { status: 403, body: { error: 'Cross-tenant billing access denied', code: 'TENANT_MISMATCH' } };
        }
        return { status: 403, body: { error: 'Tenant context required', code: 'TENANT_REQUIRED' } };
      },
    });

    const { res, state } = makeMockRes();
    let nextCalled = false;
    mw(
      makeReq({ identity: standardIdentity('tenant-a'), body: { tenantId: 'tenant-b' } }),
      res,
      () => {
        nextCalled = true;
      },
    );

    assert.equal(nextCalled, false);
    assert.equal(state.statusCode, 403);
    assert.deepEqual(state.body, {
      error: 'Cross-tenant billing access denied',
      code: 'TENANT_MISMATCH',
    });
  });

  it('validates requested tenant before cross-tenant check when validateRequestedBeforeCrossTenant is true', () => {
    const seenFailures: TenantAuthFailureContext[] = [];
    const mw = createRequireAuthorizedTenant({
      extractRequestedTenant: (req) => req.query?.tenantId,
      validator: (value) => /^[A-Za-z0-9_-]+$/.test(value),
      validateRequestedBeforeCrossTenant: true,
      formatError: (failure) => {
        seenFailures.push(failure);
        if (failure.reason === 'invalid_tenant' && failure.requestedTenant !== null) {
          return { status: 400, body: { code: 'INVALID_TENANT_ID', message: 'Requested tenantId is invalid.' } };
        }
        if (failure.reason === 'cross_tenant') {
          return { status: 403, body: { code: 'TENANT_FORBIDDEN', message: 'Access denied.' } };
        }
        return { status: 403, body: { code: 'TENANT_REQUIRED', message: 'Tenant required.' } };
      },
    });

    const { res, state } = makeMockRes();
    let nextCalled = false;
    mw(
      makeReq({ identity: standardIdentity('tenant-a'), query: { tenantId: '../bad' } }),
      res,
      () => {
        nextCalled = true;
      },
    );

    assert.equal(nextCalled, false);
    assert.equal(state.statusCode, 400);
    assert.deepEqual(state.body, {
      code: 'INVALID_TENANT_ID',
      message: 'Requested tenantId is invalid.',
    });
    assert.equal(seenFailures[0].reason, 'invalid_tenant');
  });

  it('applies superAdminFallbackTenantId only for super-admins when both requested and claim tenants are absent', () => {
    const mw = createRequireAuthorizedTenant({
      extractRequestedTenant: (req) => req.headers['x-tenant-id'],
      validator: (value) => /^[a-zA-Z0-9_-]+$/.test(value),
      superAdminFallbackTenantId: 'tenant_capewise_demo',
      formatError: (failure) => ({
        status: failure.reason === 'invalid_tenant' ? 400 : 403,
        body: { error: failure.reason },
      }),
    });

    // Super-admin with no requested and no claim tenant falls back
    const superRes = makeMockRes();
    let superNext = false;
    mw(makeReq({ identity: superAdminIdentity(null) }), superRes.res, () => {
      superNext = true;
    });
    assert.equal(superNext, true);
    assert.equal(getAuthorizedTenantId(superRes.res), 'tenant_capewise_demo');

    // Non-super-admin with no claim tenant does NOT receive fallback
    const stdRes = makeMockRes();
    let stdNext = false;
    mw(makeReq({ identity: standardIdentity(null) }), stdRes.res, () => {
      stdNext = true;
    });
    assert.equal(stdNext, false);
    assert.equal(stdRes.state.statusCode, 403);
    assert.deepEqual(stdRes.state.body, { error: 'missing_tenant' });
  });

  it('respects trimClaimTenant true vs false', () => {
    const trimmed = resolveAuthorizedTenantCore(standardIdentity('  tenant-trim  '), undefined, {
      trimClaimTenant: true,
      validator: isValidTenantSegment,
    });
    assert.equal(trimmed.ok, true);
    if (trimmed.ok) {
      assert.equal(trimmed.tenantId, 'tenant-trim');
    }

    const untrimmed = resolveAuthorizedTenantCore(standardIdentity('  tenant-raw  '), undefined, {
      trimClaimTenant: false,
      validator: (v) => /^[a-zA-Z0-9_-]+$/.test(v),
    });
    assert.equal(untrimmed.ok, false);
    if ('failure' in untrimmed) {
      assert.equal(untrimmed.failure.reason, 'invalid_tenant');
    }
  });

  it('throws from getAuthorizedTenantId when middleware was not mounted', () => {
    const { res } = makeMockRes();
    assert.throws(() => getAuthorizedTenantId(res), /authorizedTenantId missing/);
  });
});
