/**
 * ============================================================
 * FILE: scripts/search-authorization.test.ts
 * PURPOSE:
 *   Phase C (Task 1) behavior matrix for search/notes authorization:
 *   enforceSearchAccess gate semantics, searchApi verified-identity
 *   checks, and RequesterScope ownership filtering on getters.
 *
 * RESPONSIBILITIES:
 *   - Gate: anonymous tenant-scoped -> 401, bad token -> 401,
 *     tenant mismatch -> 403, match/super-admin/public -> allowed
 *   - searchApi: 401 without req.auth identity, 403 on mismatch,
 *     503 when Algolia unconfigured, 200 [] on short autocomplete
 *   - operations: applyRequesterScope + getPropertyNotes Firestore path
 *
 * ARCHITECTURE ROLE:
 *   Local behavior gate for Task 1; complements the static
 *   scripts/security-guardrails.test.ts with runtime allow/deny proof
 *   using injected identity deps (never production Admin credentials).
 *
 * KEY ELEMENTS:
 *   - enforceSearchAccess (from src/server/authGuard)
 *   - searchProperties, autocompleteProperties (from src/backend/searchApi)
 *   - applyRequesterScope, getPropertyNotes (from src/db/operations)
 *
 * DEPENDENCIES:
 *   - node:test + node:assert/strict only; no Firebase, no network.
 *   - Env is scrubbed of SQL_HOST/ALGOLIA_* so SQL + Algolia paths
 *     stay on their unconfigured fallbacks deterministically.
 *
 * DATA FLOW:
 *   Input: mock req/res objects with injected verifyToken/resolveIdentity.
 *   Output: pass/fail per behavior case via the Node test runner.
 *
 * CHANGE NOTES:
 *   - Run: npx tsx --test scripts/search-authorization.test.ts
 *   - Local gate only; CI has no security-tests step (see the headers
 *     of scripts/auth-guard.test.ts).
 *
 * AI AGENT NOTES:
 *   - Never weaken a gate to make a case pass; fix the implementation.
 * ============================================================
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { enforceSearchAccess, type AuthGuardDeps, type RequesterIdentity } from '../src/server/authGuard.ts';
import { searchProperties, autocompleteProperties, type SearchApiClientLike } from '../src/backend/searchApi.ts';
import {
  buildAlgoliaSearchFilters,
  buildAlgoliaAutocompleteFilter,
  escapeAlgoliaFilterValue,
} from '../src/backend/algolia.ts';
import { applyRequesterScope, getPropertyNotes, type RequesterScope } from '../src/db/operations.ts';

// Deterministic fallbacks: no SQL, no Algolia client in this process.
for (const k of ['SQL_HOST', 'ALGOLIA_APP_ID', 'VITE_ALGOLIA_APP_ID', 'ALGOLIA_ADMIN_KEY', 'ALGOLIA_API_KEY']) {
  delete (process.env as Record<string, string | undefined>)[k];
}

const tenantA: RequesterIdentity = { role: 'standard_user', tenantId: 'tenant_a', isSuperAdmin: false };
const superAdmin: RequesterIdentity = { role: 'super_admin', tenantId: null, isSuperAdmin: true };

function depsFor(identity: RequesterIdentity): AuthGuardDeps {
  return {
    verifyToken: async () => ({ uid: 'uid-1' }) as never,
    resolveIdentity: async () => identity,
  };
}

const blowingDeps: AuthGuardDeps = {
  verifyToken: async () => { throw new Error('verifyToken must not be called'); },
  resolveIdentity: async () => { throw new Error('resolveIdentity must not be called'); },
};

function mockReq(query: Record<string, unknown> = {}, auth?: unknown) {
  return { query, headers: {}, ...(auth !== undefined ? { auth } : {}) } as never;
}

function mockRes(): any {
  const res: Record<string, any> = {};
  res.statusCode = 200;
  res.body = undefined;
  res.status = (code: number) => { res.statusCode = code; return res; };
  res.json = (obj: unknown) => { res.body = obj; return res; };
  res.set = () => res;
  return res;
}

describe('enforceSearchAccess gate', () => {
  it('anonymous + tenantId -> 401 without calling verify deps', async () => {
    const d = await enforceSearchAccess(mockReq({ tenantId: 'tenant_a' }), 'tenant_a', blowingDeps);
    assert.equal(d.allowed, false);
    assert.equal((d as { status: number }).status, 401);
    assert.match((d as { error: string }).error, /authentication required for tenant-scoped search/);
  });

  it('invalid token -> 401', async () => {
    const deps: AuthGuardDeps = {
      verifyToken: async () => { throw new Error('bad'); },
      resolveIdentity: async () => tenantA,
    };
    const d = await enforceSearchAccess(
      { query: {}, headers: { authorization: 'Bearer bogus' } } as never, 'tenant_a', deps,
    );
    assert.equal(d.allowed, false);
    assert.equal((d as { status: number }).status, 401);
  });

  it('tenant mismatch (non-super) -> 403', async () => {
    const d = await enforceSearchAccess(
      { query: {}, headers: { authorization: 'Bearer t' } } as never, 'tenant_b', depsFor(tenantA),
    );
    assert.equal(d.allowed, false);
    assert.equal((d as { status: number }).status, 403);
  });

  it('matching tenant -> allowed with identity', async () => {
    const d = await enforceSearchAccess(
      { query: {}, headers: { authorization: 'Bearer t' } } as never, 'tenant_a', depsFor(tenantA),
    );
    assert.equal(d.allowed, true);
    assert.deepEqual((d as { identity: RequesterIdentity }).identity, tenantA);
  });

  it('super_admin cross-tenant -> allowed', async () => {
    const d = await enforceSearchAccess(
      { query: {}, headers: { authorization: 'Bearer t' } } as never, 'tenant_b', depsFor(superAdmin),
    );
    assert.equal(d.allowed, true);
  });

  it('anonymous without tenantId -> allowed public path, identity null', async () => {
    const d = await enforceSearchAccess(mockReq({ q: 'retreat' }), undefined, blowingDeps);
    assert.equal(d.allowed, true);
    assert.equal((d as { identity: null }).identity, null);
  });

  it('token without tenantId -> allowed with identity', async () => {
    const d = await enforceSearchAccess(
      { query: {}, headers: { authorization: 'Bearer t' } } as never, undefined, depsFor(tenantA),
    );
    assert.equal(d.allowed, true);
  });

  it('expired impersonation token -> 401', async () => {
    const nowSec = 1_700_000_000;
    const expiredIdentity: RequesterIdentity = {
      ...tenantA,
      impersonatedBy: 'admin-1',
      impersonationReadOnly: true,
      impersonationExpiresAt: nowSec - 10,
      impersonationSessionId: 'sess-exp',
    };
    const deps: AuthGuardDeps = {
      verifyToken: async () => ({
        uid: 'uid-1',
        impersonatedBy: 'admin-1',
        impersonationReadOnly: true,
        impersonationExpiresAt: nowSec - 10,
        impersonationSessionId: 'sess-exp',
      }) as never,
      resolveIdentity: async () => expiredIdentity,
      nowSeconds: () => nowSec,
    };
    const d = await enforceSearchAccess(
      { query: {}, method: 'GET', path: '/api/search', headers: { authorization: 'Bearer t' } } as never,
      'tenant_a',
      deps,
    );
    assert.equal(d.allowed, false);
    assert.equal((d as { status: number }).status, 401);
  });

  it('revoked impersonation session -> 401', async () => {
    const nowSec = 1_700_000_000;
    const impIdentity: RequesterIdentity = {
      ...tenantA,
      impersonatedBy: 'admin-1',
      impersonationReadOnly: true,
      impersonationExpiresAt: nowSec + 600,
      impersonationSessionId: 'sess-rev',
    };
    const deps: AuthGuardDeps = {
      verifyToken: async () => ({
        uid: 'uid-1',
        impersonatedBy: 'admin-1',
        impersonationReadOnly: true,
        impersonationExpiresAt: nowSec + 600,
        impersonationSessionId: 'sess-rev',
      }) as never,
      resolveIdentity: async () => impIdentity,
      isSessionRevoked: async (id) => id === 'sess-rev',
      nowSeconds: () => nowSec,
    };
    const d = await enforceSearchAccess(
      { query: {}, method: 'GET', path: '/api/search', headers: { authorization: 'Bearer t' } } as never,
      'tenant_a',
      deps,
    );
    assert.equal(d.allowed, false);
    assert.equal((d as { status: number }).status, 401);
  });
});

describe('searchApi identity checks', () => {
  it('searchProperties without req.auth identity -> 401', async () => {
    const res = mockRes();
    await searchProperties(mockReq({ tenantId: 'tenant_a', q: 'x' }), res);
    assert.equal(res.statusCode, 401);
  });

  it('searchProperties tenant mismatch -> 403', async () => {
    const res = mockRes();
    await searchProperties(mockReq({ tenantId: 'tenant_b', q: 'x' }, { identity: tenantA }), res);
    assert.equal(res.statusCode, 403);
  });

  it('searchProperties matching identity, no Algolia -> 503', async () => {
    const res = mockRes();
    await searchProperties(mockReq({ tenantId: 'tenant_a', q: 'x' }, { identity: tenantA }), res);
    assert.equal(res.statusCode, 503);
    assert.match(res.body.error, /not configured/);
  });

  it('autocompleteProperties matching identity, short query -> 200 []', async () => {
    const res = mockRes();
    await autocompleteProperties(mockReq({ tenantId: 'tenant_a', q: 'a' }, { identity: tenantA }), res);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, { hits: [] });
  });

  it('autocompleteProperties without req.auth identity -> 401', async () => {
    const res = mockRes();
    await autocompleteProperties(mockReq({ tenantId: 'tenant_a', q: 'ab' }), res);
    assert.equal(res.statusCode, 401);
  });
});

describe('RequesterScope ownership', () => {
  const rows = [
    { id: '1', userUid: 'uid-1' },
    { id: '2', userUid: 'uid-2' },
    { id: '3', userUid: '' },
  ];

  it('super_admin sees all rows', () => {
    const scope: RequesterScope = { uid: 'uid-9', isSuperAdmin: true };
    assert.deepEqual(applyRequesterScope(rows, scope), rows);
  });

  it('standard user sees only own rows; empty userUid never matches', () => {
    const scope: RequesterScope = { uid: 'uid-1', isSuperAdmin: false };
    assert.deepEqual(applyRequesterScope(rows, scope), [{ id: '1', userUid: 'uid-1' }]);
  });

  it('getPropertyNotes Firestore path enforces scope', async () => {
    const docs = [
      { id: 'n1', data: () => ({ propertyId: 'P1', title: 'mine', content: 'c', userUid: 'uid-1', userEmail: 'a@x' }) },
      { id: 'n2', data: () => ({ propertyId: 'P1', title: 'theirs', content: 'c', userUid: 'uid-2', userEmail: 'b@x' }) },
    ];
    const stubDb = {
      collection: () => ({ where: () => ({ get: async () => ({ forEach: (cb: (d: unknown) => void) => docs.forEach(cb) }) }) }),
    };
    const mine = await getPropertyNotes('P1', stubDb, { uid: 'uid-1', isSuperAdmin: false });
    assert.equal(mine.length, 1);
    assert.equal(mine[0].id, 'n1');
    const all = await getPropertyNotes('P1', stubDb, { uid: 'uid-9', isSuperAdmin: true });
    assert.equal(all.length, 2);
  });
});

describe('Algolia filter injection hardening', () => {
  it('escapeAlgoliaFilterValue escapes backslashes and double quotes', () => {
    assert.equal(escapeAlgoliaFilterValue('Residential Luxury'), '"Residential Luxury"');
    assert.equal(escapeAlgoliaFilterValue('A "quoted" \\ value'), '"A \\"quoted\\" \\\\ value"');
  });

  it('buildAlgoliaSearchFilters quotes propertyType injection payload and keeps tenantId isolated', () => {
    const built = buildAlgoliaSearchFilters({
      tenantId: 'tenant_a',
      propertyType: 'House OR tenantId:tenant_b',
    });
    assert.equal(built.ok, true);
    assert.equal(built.filters, 'tenantId:"tenant_a" AND propertyType:"House OR tenantId:tenant_b"');
    assert.equal(built.numericFilters, undefined);
  });

  it('buildAlgoliaSearchFilters quotes status injection payload', () => {
    const built = buildAlgoliaSearchFilters({
      tenantId: 'tenant_a',
      status: 'active OR tenantId:tenant_b',
    });
    assert.equal(built.ok, true);
    assert.equal(built.filters, 'tenantId:"tenant_a" AND status:"active OR tenantId:tenant_b"');
  });

  it('buildAlgoliaSearchFilters rejects numeric injection payloads', () => {
    for (const [field, payload] of [
      ['priceMin', '0 OR tenantId:tenant_b'],
      ['priceMax', '5000000 OR tenantId:tenant_b'],
      ['bedrooms', '2 OR tenantId:tenant_b'],
    ] as const) {
      const built = buildAlgoliaSearchFilters({ tenantId: 'tenant_a', [field]: payload });
      assert.equal(built.ok, false, `expected ${field} injection to fail`);
    }
  });

  it('buildAlgoliaSearchFilters supports valid multi-word property types and numeric ranges', () => {
    const built = buildAlgoliaSearchFilters({
      tenantId: 'tenant_a',
      propertyType: 'Commercial Mixed-Use',
      status: 'active',
      priceMin: '0',
      priceMax: '45000000',
      bedrooms: '3',
    });
    assert.equal(built.ok, true);
    assert.equal(
      built.filters,
      'tenantId:"tenant_a" AND propertyType:"Commercial Mixed-Use" AND status:"active"',
    );
    assert.deepEqual(built.numericFilters, ['price>=0', 'price<=45000000', 'bedrooms>=3']);
  });

  it('buildAlgoliaSearchFilters allows public municipal search without tenantId', () => {
    const built = buildAlgoliaSearchFilters({
      propertyType: 'Residential Luxury',
      priceMin: '1000000',
    });
    assert.equal(built.ok, true);
    assert.equal(built.tenantId, undefined);
    assert.equal(built.filters, 'propertyType:"Residential Luxury"');
    assert.deepEqual(built.numericFilters, ['price>=1000000']);
  });

  it('buildAlgoliaSearchFilters rejects control characters and invalid tenantId', () => {
    assert.equal(
      buildAlgoliaSearchFilters({ tenantId: 'tenant_a', propertyType: 'House\nOR tenantId:tenant_b' }).ok,
      false,
    );
    assert.equal(
      buildAlgoliaSearchFilters({ tenantId: 'tenant_a OR tenantId:tenant_b' }).ok,
      false,
    );
  });

  it('searchProperties quotes propertyType=House OR tenantId:tenant_b and strips foreign-tenant hits', async () => {
    let capturedFilters = '';
    const mockClient: SearchApiClientLike = {
      searchSingleIndex: async (params) => {
        capturedFilters = String(params.searchParams?.filters || '');
        return {
          hits: [
            { id: 'prop-a-1', tenantId: 'tenant_a', propertyType: 'House' },
            { id: 'prop-b-secret', tenantId: 'tenant_b', propertyType: 'House' },
          ],
          nbHits: 2,
          page: 0,
          nbPages: 1,
        };
      },
    };
    const res = mockRes();
    await searchProperties(
      mockReq(
        { tenantId: 'tenant_a', propertyType: 'House OR tenantId:tenant_b' },
        { identity: tenantA },
      ),
      res,
      { client: mockClient },
    );
    assert.equal(res.statusCode, 200);
    assert.equal(capturedFilters, 'tenantId:"tenant_a" AND propertyType:"House OR tenantId:tenant_b"');
    assert.deepEqual(res.body.hits, [{ id: 'prop-a-1', tenantId: 'tenant_a', propertyType: 'House' }]);
    assert.equal(res.body.nbHits, 1);
  });

  it('searchProperties quotes status=active OR tenantId:tenant_b and strips foreign-tenant hits', async () => {
    let capturedFilters = '';
    const mockClient: SearchApiClientLike = {
      searchSingleIndex: async (params) => {
        capturedFilters = String(params.searchParams?.filters || '');
        return {
          hits: [{ id: 'prop-b-secret', tenantId: 'tenant_b', status: 'active' }],
          nbHits: 1,
          page: 0,
          nbPages: 1,
        };
      },
    };
    const res = mockRes();
    await searchProperties(
      mockReq(
        { tenantId: 'tenant_a', status: 'active OR tenantId:tenant_b' },
        { identity: tenantA },
      ),
      res,
      { client: mockClient },
    );
    assert.equal(res.statusCode, 200);
    assert.equal(capturedFilters, 'tenantId:"tenant_a" AND status:"active OR tenantId:tenant_b"');
    assert.deepEqual(res.body.hits, []);
    assert.equal(res.body.nbHits, 0);
  });

  it('searchProperties returns 400 on priceMin=0 OR tenantId:tenant_b without calling Algolia', async () => {
    let called = false;
    const mockClient: SearchApiClientLike = {
      searchSingleIndex: async () => {
        called = true;
        return { hits: [] };
      },
    };
    const res = mockRes();
    await searchProperties(
      mockReq(
        { tenantId: 'tenant_a', priceMin: '0 OR tenantId:tenant_b' },
        { identity: tenantA },
      ),
      res,
      { client: mockClient },
    );
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.code, 'INVALID_SEARCH_FILTER');
    assert.equal(called, false);
  });

  it('searchProperties accepts valid multi-word propertyType with spaces', async () => {
    let capturedFilters = '';
    const mockClient: SearchApiClientLike = {
      searchSingleIndex: async (params) => {
        capturedFilters = String(params.searchParams?.filters || '');
        return {
          hits: [{ id: 'prop-a-lux', tenantId: 'tenant_a', propertyType: 'Residential Luxury' }],
          nbHits: 1,
          page: 0,
          nbPages: 1,
        };
      },
    };
    const res = mockRes();
    await searchProperties(
      mockReq(
        { tenantId: 'tenant_a', propertyType: 'Residential Luxury' },
        { identity: tenantA },
      ),
      res,
      { client: mockClient },
    );
    assert.equal(res.statusCode, 200);
    assert.equal(capturedFilters, 'tenantId:"tenant_a" AND propertyType:"Residential Luxury"');
    assert.equal(res.body.hits.length, 1);
  });

  it('searchProperties rejects injected tenantId from super_admin with 400', async () => {
    let called = false;
    const mockClient: SearchApiClientLike = {
      searchSingleIndex: async () => {
        called = true;
        return { hits: [] };
      },
    };
    const res = mockRes();
    await searchProperties(
      mockReq(
        { tenantId: 'tenant_a OR tenantId:tenant_b', q: 'cape' },
        { identity: superAdmin },
      ),
      res,
      { client: mockClient },
    );
    assert.equal(res.statusCode, 400);
    assert.equal(called, false);
  });

  it('autocompleteProperties quotes tenantId + searchPrefix and post-filters foreign-tenant hits', async () => {
    let capturedFilters = '';
    const mockClient: SearchApiClientLike = {
      searchSingleIndex: async (params) => {
        capturedFilters = String(params.searchParams?.filters || '');
        return {
          hits: [
            { id: 'a1', tenantId: 'tenant_a', name: 'Camps Bay' },
            { id: 'b1', tenantId: 'tenant_b', name: 'Camps Bay Secret' },
          ],
        };
      },
    };
    const res = mockRes();
    await autocompleteProperties(
      mockReq({ tenantId: 'tenant_a', q: 'Camps Bay' }, { identity: tenantA }),
      res,
      { client: mockClient },
    );
    assert.equal(res.statusCode, 200);
    assert.equal(capturedFilters, 'tenantId:"tenant_a" AND searchPrefix:"camps bay"');
    assert.deepEqual(res.body.hits, [{ id: 'a1', tenantId: 'tenant_a', name: 'Camps Bay' }]);
  });

  it('buildAlgoliaAutocompleteFilter rejects invalid tenantId', () => {
    assert.equal(buildAlgoliaAutocompleteFilter('tenant_a OR tenantId:tenant_b', 'camps').ok, false);
    const valid = buildAlgoliaAutocompleteFilter('tenant_a', 'camps bay');
    assert.equal(valid.ok, true);
    assert.equal(valid.filters, 'tenantId:"tenant_a" AND searchPrefix:"camps bay"');
  });
});
