/**
 * ============================================================
 * FILE: scripts/auth-guard.test.ts
 * PURPOSE:
 *   Unit tests for the Phase 1 shared auth guard
 *   (src/server/authGuard.ts). Proves the guard's 401/403 semantics and
 *   its delegation to an injected claims-first resolver using fakes, so
 *   no Firebase credentials, emulator, or network are required.
 *
 * RESPONSIBILITIES:
 *   - Assert Bearer extraction rejects missing/malformed headers
 *   - Assert 401 on missing token and on failed token verification
 *   - Assert req.auth is attached exactly on the success path
 *   - Assert role allow-list 403 semantics incl. isSuperAdmin bypass
 *   - Assert resolver failures forward to Express error handling
 *
 * ARCHITECTURE ROLE:
 *   Executed by the local security gate (npm run test:security) alongside
 *   scripts/security-guardrails.test.ts; Node built-in test runner via tsx.
 *
 * KEY ELEMENTS:
 *   - makeReq / makeRes / runGuard: minimal Express request/response fakes
 *   - extractBearerToken, requireAuth, requireRole behaviour cases
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, src/server/authGuard.ts (type-only
 *     express/firebase-admin imports inside, zero runtime deps)
 *
 * DATA FLOW:
 *   Input: synthetic Authorization headers, fake verify/resolve functions
 *   Output: TAP assertions; non-zero exit on any failed invariant
 *
 * CHANGE NOTES:
 *   - Fakes cast through unknown to satisfy Express types; the guard is
 *     runtime-import free, so this file never initialises Firebase.
 *   - If AuthGuardDeps signatures change, update the fake factories first.
 *
 * AI AGENT NOTES:
 *   - Every guard semantic added later must land a matching case here;
 *     test:security is the gate CI runs (ci.yml step "Run security tests").
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Request, Response } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import {
  extractBearerToken,
  createRequireAuth,
  createRequireRole,
  type AuthGuardDeps,
  type AuthRejectedAuditEvent,
  type AuthedRequest,
} from '../src/server/authGuard.ts';
import {
  AuditLogService,
  InMemoryAuditLogStore,
} from '../src/services/audit/AuditLogService.ts';

const DECODED = { uid: 'u1', email: 'analyst@example.com' } as unknown as DecodedIdToken;

function makeReq(headers: Record<string, string> = {}): Request {
  return { headers } as unknown as Request;
}

interface FakeRes {
  statusCode: number;
  body: unknown;
  headersSent: boolean;
  status(code: number): FakeRes;
  json(payload: unknown): FakeRes;
}

function makeRes(): FakeRes {
  const res: FakeRes = {
    statusCode: 0,
    body: undefined,
    headersSent: false,
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    json(payload: unknown) {
      res.body = payload;
      res.headersSent = true;
      return res;
    },
  };
  return res;
}

interface RunResult {
  status: number | null;
  body: unknown;
  auth: AuthedRequest['auth'] | undefined;
  nextErr: unknown;
  nextCalled: boolean;
}

async function runGuard(
  handler: (req: Request, res: Response, next: (err?: unknown) => void) => unknown,
  headers: Record<string, string>
): Promise<RunResult> {
  const req = makeReq(headers);
  const res = makeRes();
  let nextCalled = false;
  let nextErr: unknown;
  let finish!: () => void;
  const done = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const originalJson = res.json.bind(res);
  res.json = (payload: unknown) => {
    originalJson(payload);
    finish();
    return res;
  };
  const next = (err?: unknown) => {
    nextCalled = true;
    nextErr = err;
    finish();
  };
  const result = handler(req, res as unknown as Response, next);
  if (result instanceof Promise) {
    result.then(
      () => finish(),
      () => finish()
    );
  }
  await done;
  return {
    status: res.headersSent ? res.statusCode : null,
    body: res.body,
    auth: (req as AuthedRequest).auth,
    nextErr,
    nextCalled,
  };
}

const goodDeps: AuthGuardDeps = {
  verifyToken: async (token) => {
    if (token !== 'good-token') throw new Error('bad token');
    return DECODED;
  },
  resolveIdentity: async () => ({
    role: 'standard_user',
    isSuperAdmin: false,
    tenantId: 'tenant-a',
  }),
};

test('extractBearerToken accepts a well-formed Bearer header', () => {
  assert.equal(extractBearerToken(makeReq({ authorization: 'Bearer abc.def' })), 'abc.def');
});

test('extractBearerToken rejects missing, non-Bearer, and empty headers', () => {
  assert.equal(extractBearerToken(makeReq()), null);
  assert.equal(extractBearerToken(makeReq({ authorization: 'Basic dXNlcg==' })), null);
  assert.equal(extractBearerToken(makeReq({ authorization: 'Bearer' })), null);
});

test('requireAuth returns 401 when the Authorization header is missing', async () => {
  let verified = false;
  const handler = createRequireAuth({
    ...goodDeps,
    verifyToken: async (t) => {
      verified = true;
      return goodDeps.verifyToken(t);
    },
  });
  const out = await runGuard(handler, {});
  assert.equal(out.status, 401);
  assert.equal(verified, false, 'verifyToken must not run without a token');
  assert.equal(out.nextCalled, false);
});

test('requireAuth returns 401 when token verification throws', async () => {
  let resolved = false;
  const handler = createRequireAuth({
    ...goodDeps,
    resolveIdentity: async () => {
      resolved = true;
      return goodDeps.resolveIdentity(DECODED);
    },
  });
  const out = await runGuard(handler, { authorization: 'Bearer forged-token' });
  assert.equal(out.status, 401);
  assert.equal(resolved, false, 'identity must not resolve for an invalid token');
});

test('requireAuth attaches decodedToken and identity, then calls next', async () => {
  const out = await runGuard(createRequireAuth(goodDeps), {
    authorization: 'Bearer good-token',
  });
  assert.equal(out.status, null, 'no response should be sent on success');
  assert.equal(out.nextCalled, true);
  assert.equal(out.nextErr, undefined);
  assert.ok(out.auth, 'req.auth must be attached');
  assert.equal(out.auth.decodedToken, DECODED);
  assert.equal(out.auth.identity.role, 'standard_user');
  assert.equal(out.auth.identity.tenantId, 'tenant-a');
});

test('requireAuth forwards resolver failures to Express error handling', async () => {
  const handler = createRequireAuth({
    ...goodDeps,
    resolveIdentity: async () => {
      throw new Error('profile store unavailable');
    },
  });
  const out = await runGuard(handler, { authorization: 'Bearer good-token' });
  assert.equal(out.status, null, '500s are Express error middleware territory');
  assert.equal(out.nextCalled, true);
  assert.match(String((out.nextErr as Error).message), /profile store unavailable/);
});

test('requireRole allows a role inside the allow-list', async () => {
  const out = await runGuard(createRequireRole(['standard_user'], goodDeps), {
    authorization: 'Bearer good-token',
  });
  assert.equal(out.nextCalled, true);
  assert.equal(out.nextErr, undefined);
  assert.equal(out.status, null);
});

test('requireRole returns 403 for a role outside the allow-list', async () => {
  const out = await runGuard(createRequireRole(['tenant_admin'], goodDeps), {
    authorization: 'Bearer good-token',
  });
  assert.equal(out.status, 403);
  assert.equal(out.nextCalled, false);
});

test('requireRole lets a verified super-admin through any allow-list', async () => {
  const handler = createRequireRole(['tenant_admin'], {
    ...goodDeps,
    resolveIdentity: async () => ({ role: 'standard_user', isSuperAdmin: true }),
  });
  const out = await runGuard(handler, { authorization: 'Bearer good-token' });
  assert.equal(out.nextCalled, true);
  assert.equal(out.status, null);
});

test('guard delegates to the injected resolver with the verified token', async () => {
  const seen: DecodedIdToken[] = [];
  const handler = createRequireAuth({
    ...goodDeps,
    resolveIdentity: async (decoded) => {
      seen.push(decoded);
      return goodDeps.resolveIdentity(decoded);
    },
  });
  await runGuard(handler, { authorization: 'Bearer good-token' });
  assert.equal(seen.length, 1);
  assert.equal(seen[0], DECODED, 'resolver must receive the verified decoded token');
});

test('requireAuth and requireRole emit auth.rejected audit entries via onAccessDenied on 401 and 403 denials', async () => {
  const store = new InMemoryAuditLogStore();
  const auditService = new AuditLogService(store, 'unit-test-salt');
  const recordedEvents: AuthRejectedAuditEvent[] = [];

  const auditedDeps: AuthGuardDeps = {
    ...goodDeps,
    onAccessDenied: async (event) => {
      recordedEvents.push(event);
      await auditService.logEvent(
        {
          tenantId: event.tenantId || 'platform',
          action: 'auth.rejected',
          outcome: 'denied',
          actor: {
            uid: event.actorUid || 'anonymous',
            email: event.actorEmail || undefined,
            role: event.actorRole || undefined,
            rawIp: '196.25.1.10',
          },
          resourceType: 'http_route',
          resourceId: '/api/protected',
          metadata: { status: event.status, reason: event.reason },
        },
        { strict: false },
      );
    },
  };

  // 1. Missing bearer token -> 401
  const missingOut = await runGuard(createRequireAuth(auditedDeps), {});
  assert.equal(missingOut.status, 401);

  // 2. Invalid bearer token -> 401
  const invalidOut = await runGuard(createRequireAuth(auditedDeps), {
    authorization: 'Bearer forged-credential',
  });
  assert.equal(invalidOut.status, 401);

  // 3. Insufficient role -> 403
  const forbiddenOut = await runGuard(createRequireRole(['tenant_admin'], auditedDeps), {
    authorization: 'Bearer good-token',
  });
  assert.equal(forbiddenOut.status, 403);

  assert.equal(recordedEvents.length, 3);
  assert.deepEqual(
    recordedEvents.map((e) => [e.status, e.reason]),
    [
      [401, 'missing_bearer_token'],
      [401, 'invalid_or_expired_token'],
      [403, 'insufficient_role'],
    ],
  );

  const platformEntries = await store.queryEntries({ scope: 'platform', action: 'auth.rejected' });
  const tenantEntries = await store.queryEntries({ tenantId: 'tenant-a', action: 'auth.rejected' });
  assert.equal(platformEntries.length, 2);
  assert.equal(tenantEntries.length, 1);
  assert.equal(tenantEntries[0].outcome, 'denied');
  assert.equal(tenantEntries[0].actor.email, 'a***@example.com');
  assert.equal(tenantEntries[0].actor.ipHash?.length, 32);
});

test('failing onAccessDenied callback never turns a 401 or 403 denial into a 500 error', async () => {
  const failingAuditDeps: AuthGuardDeps = {
    ...goodDeps,
    onAccessDenied: async () => {
      throw new Error('audit store unavailable');
    },
  };

  const out401 = await runGuard(createRequireAuth(failingAuditDeps), {});
  assert.equal(out401.status, 401);
  assert.equal(out401.nextErr, undefined);

  const out403 = await runGuard(createRequireRole(['tenant_admin'], failingAuditDeps), {
    authorization: 'Bearer good-token',
  });
  assert.equal(out403.status, 403);
  assert.equal(out403.nextErr, undefined);
});
