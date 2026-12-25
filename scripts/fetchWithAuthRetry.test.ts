/**
 * ============================================================
 * FILE: scripts/fetchWithAuthRetry.test.ts
 * PURPOSE:
 *   Characterisation test for fetchWithAuthRetry (src/utils/apiConfig.ts), the
 *   ADM-002 fix for the stale-custom-claim 403 window. Proves the retry contract
 *   with fakes so no Firebase project, emulator, or network is required.
 *
 * RESPONSIBILITIES:
 *   - Assert the first attempt carries the cached ID token as a Bearer header
 *   - Assert 403 triggers exactly one force-refresh and exactly one retry
 *   - Assert 401 is treated identically to 403
 *   - Assert a non-401/403 status (5xx) is never retried
 *   - Assert a forced token identical to the cached one produces no retry
 *   - Assert the forceRefresh option suppresses the header on the first attempt
 *   - Assert a successful retry refreshes the shared ID-token cache
 *
 * ARCHITECTURE ROLE:
 *   Runs under Node's built-in runner WITH the module-mock flag:
 *   `node --experimental-test-module-mocks --import tsx --test scripts/fetchWithAuthRetry.test.ts`
 *   The flag is required because node:test gates mock.module behind it; without it
 *   the file dies with "mock.module is not a function" before a single case runs.
 *   There is no npm wrapper today, so the invocation above is canonical.
 *   Complements scripts/auth-guard.test.ts, which covers the server-side
 *   claims-first resolver this helper exists to satisfy.
 *
 * KEY ELEMENTS:
 *   - mock.module('@/lib/firebase') fake: getIdToken records its forceRefresh flag
 *   - globalThis.fetch fake: records Authorization headers and replays a queued
 *     Response list, so each attempt gets its own response object
 *   - loadFreshRetry(): imports apiConfig with a unique query string, giving every
 *     case a cold module-level idTokenCache instead of leaking state between cases
 *   - queueResponses / resetFakes helpers
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - src/utils/apiConfig.ts (fetchWithAuthRetry) through the '@/' tsconfig alias
 *
 * DATA FLOW:
 *   Input: queued Response objects plus a fake auth.currentUser.getIdToken
 *   Output: TAP assertions; non-zero exit on any violated retry invariant
 *
 * CHANGE NOTES:
 *   - mock.module must be called before any apiConfig call path runs: the fake is
 *     consumed by apiConfig's DYNAMIC import of '@/lib/firebase', which executes at
 *     call time, so ESM import hoisting is safe but registration is not optional.
 *   - The per-case query-string import is load-bearing, not defensive noise.
 *     fetchWithAuthRetry writes a force-refreshed token back into the module-level
 *     idTokenCache, so a shared instance would carry the previous case's credential
 *     forward and silently change what "first attempt" means.
 *
 * AI AGENT NOTES:
 *   - Retry on 401/403 only. If this ever starts retrying 5xx, the stale-claim
 *     fallback is masking real authorization failures; that is a regression.
 *   - Keep the "identical token -> no retry" case. It is the guard that stops a
 *     permanently-unauthenticated caller from turning every request into a pair.
 * ============================================================
 */
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';

// --- Fakes: Firebase auth ------------------------------------------------
// Registered before any apiConfig call path exists; apiConfig imports this module
// dynamically inside its functions, so a static import order cannot break it.
type TokenCall = { forceRefresh: boolean };
let tokenCalls: TokenCall[] = [];
let cachedToken: string | null = 'token-cached';
let forcedToken: string | null = 'token-forced';

mock.module('@/lib/firebase', {
  namedExports: {
    db: {},
    auth: {
      currentUser: {
        getIdToken: async (forceRefresh = false) => {
          tokenCalls.push({ forceRefresh });
          return forceRefresh ? forcedToken : cachedToken;
        },
      },
    },
  },
});

// --- Fakes: fetch ---------------------------------------------------------
type FetchCall = { input: unknown; authorization: string | null; hasHeader: boolean };
let fetchCalls: FetchCall[] = [];
let responseQueue: Response[] = [];

globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
  const headers = new Headers(init?.headers);
  const authorization = headers.get('authorization');
  fetchCalls.push({ input, authorization, hasHeader: headers.has('authorization') });
  const next = responseQueue.shift();
  if (!next) throw new Error('fetch fake: no response queued for this attempt');
  return next;
}) as typeof fetch;

// --- Isolation ------------------------------------------------------------
let caseCounter = 0;
type ApiConfigModule = typeof import('@/utils/apiConfig');

/**
 * Import apiConfig under a unique query string. Node treats the query as part of
 * the module URL, so each call yields a fresh instance with its own empty
 * idTokenCache - the same source file, evaluated independently.
 */
async function loadFreshRetry(): Promise<ApiConfigModule> {
  caseCounter += 1;
  return (await import(`@/utils/apiConfig?case=${caseCounter}`)) as ApiConfigModule;
}

// --- Helpers --------------------------------------------------------------
const ENDPOINT = '/api/admin/user-mismatch-report';

function queueResponses(...responses: Response[]): void {
  responseQueue = responses;
}

function resetFakes(): void {
  tokenCalls = [];
  fetchCalls = [];
  responseQueue = [];
}

function forcedRefreshCount(): number {
  return tokenCalls.filter((c) => c.forceRefresh).length;
}

function cachedReadCount(): number {
  return tokenCalls.filter((c) => !c.forceRefresh).length;
}

function ok(): Response {
  return new Response('{}', { status: 200 });
}

function status(code: number): Response {
  return new Response('{}', { status: code });
}

test('ADM-002: first attempt sends the cached ID token as a Bearer header', async () => {
  resetFakes();
  queueResponses(ok());
  const { fetchWithAuthRetry } = await loadFreshRetry();

  const res = await fetchWithAuthRetry(ENDPOINT);

  assert.equal(res.status, 200);
  assert.equal(fetchCalls.length, 1, 'no retry on success');
  assert.equal(fetchCalls[0].authorization, `Bearer ${cachedToken}`);
  assert.equal(fetchCalls[0].input, ENDPOINT);
  assert.deepEqual(tokenCalls, [{ forceRefresh: false }], 'one cached-token read, no force-refresh');
  assert.equal(forcedRefreshCount(), 0);
});

test('ADM-002: a 403 triggers exactly one force-refresh and exactly one retry', async () => {
  resetFakes();
  queueResponses(status(403), ok());
  const { fetchWithAuthRetry } = await loadFreshRetry();

  const res = await fetchWithAuthRetry(ENDPOINT);

  assert.equal(res.status, 200, 'the retried response is the one returned');
  assert.equal(fetchCalls.length, 2, 'exactly two attempts, not a loop');
  assert.equal(fetchCalls[0].authorization, `Bearer ${cachedToken}`);
  assert.equal(
    fetchCalls[1].authorization,
    `Bearer ${forcedToken}`,
    'retry must carry the FORCE-refreshed token',
  );
  assert.equal(cachedReadCount(), 1);
  assert.equal(forcedRefreshCount(), 1, 'exactly one force-refresh');
});

test('ADM-002: a 401 is handled identically to a 403', async () => {
  resetFakes();
  queueResponses(status(401), ok());
  const { fetchWithAuthRetry } = await loadFreshRetry();

  const res = await fetchWithAuthRetry(ENDPOINT);

  assert.equal(res.status, 200);
  assert.equal(fetchCalls.length, 2);
  assert.equal(fetchCalls[1].authorization, `Bearer ${forcedToken}`);
  assert.equal(forcedRefreshCount(), 1);
});

test('ADM-002: a 500 is not retried and is surfaced unchanged', async () => {
  resetFakes();
  queueResponses(status(500));
  const { fetchWithAuthRetry } = await loadFreshRetry();

  const res = await fetchWithAuthRetry(ENDPOINT);

  assert.equal(res.status, 500);
  assert.equal(fetchCalls.length, 1, 'a 5xx must not consume a token refresh');
  assert.equal(forcedRefreshCount(), 0, 'a 5xx must not consume a token refresh');
});

test('ADM-002: a forced token identical to the cached one does not retry', async () => {
  resetFakes();
  forcedToken = cachedToken; // no claim actually propagated
  queueResponses(status(403));
  const { fetchWithAuthRetry } = await loadFreshRetry();

  try {
    const res = await fetchWithAuthRetry(ENDPOINT);

    assert.equal(res.status, 403, 'a genuine authorization failure still surfaces');
    assert.equal(fetchCalls.length, 1);
    assert.equal(forcedRefreshCount(), 1, 'it did check, then stopped');
  } finally {
    forcedToken = 'token-forced';
  }
});

test('ADM-002: the forceRefresh option suppresses the header on the first attempt', async () => {
  resetFakes();
  queueResponses(ok());
  const { fetchWithAuthRetry } = await loadFreshRetry();

  const res = await fetchWithAuthRetry(ENDPOINT, { forceRefresh: true });

  assert.equal(res.status, 200);
  assert.equal(fetchCalls.length, 1);
  assert.equal(
    fetchCalls[0].hasHeader,
    false,
    'firstToken is null when forceRefresh is set, so no stale Bearer is sent',
  );
  assert.equal(fetchCalls[0].authorization, null);
  assert.equal(cachedReadCount(), 0, 'the option is the caller forcing, not the helper retrying');
  assert.equal(forcedRefreshCount(), 0);
});

test('ADM-002: a successful retry refreshes the shared ID-token cache', async () => {
  resetFakes();
  queueResponses(status(403), ok());
  const { fetchWithAuthRetry } = await loadFreshRetry();

  await fetchWithAuthRetry(ENDPOINT);
  assert.equal(fetchCalls.length, 2);
  assert.equal(forcedRefreshCount(), 1);

  // Same module instance, ordinary call. Without the cache write-back the second
  // call replays the stale token inside its 5-minute TTL and pays another 403.
  resetFakes();
  queueResponses(ok());
  await fetchWithAuthRetry('/api/admin/sync-user-roles', { method: 'POST' });

  assert.equal(fetchCalls.length, 1, 'no second recovery needed');
  assert.equal(fetchCalls[0].authorization, `Bearer ${forcedToken}`);
  assert.equal(cachedReadCount(), 0, 'the warm cache already holds the refreshed token');
  assert.equal(forcedRefreshCount(), 0);
});

test('getApiAuthHeaders: merges caller-provided headers without injecting Content-Type', async () => {
  resetFakes();
  const { getApiAuthHeaders } = await loadFreshRetry();

  const fromRecord = await getApiAuthHeaders({ Accept: 'application/json', 'X-Custom': '1' });
  assert.deepEqual(fromRecord, {
    Accept: 'application/json',
    'X-Custom': '1',
    Authorization: `Bearer ${cachedToken}`,
  });
  assert.equal('Content-Type' in fromRecord, false, 'must not inject Content-Type automatically');

  const fromHeaders = await getApiAuthHeaders(new Headers({ Accept: 'text/plain' }));
  assert.equal(fromHeaders['accept'], 'text/plain');
  assert.equal(fromHeaders['Authorization'], `Bearer ${cachedToken}`);
  assert.equal('content-type' in fromHeaders, false);

  const fromTuples = await getApiAuthHeaders([['X-Trace-Id', 'abc-123']]);
  assert.deepEqual(fromTuples, {
    'X-Trace-Id': 'abc-123',
    Authorization: `Bearer ${cachedToken}`,
  });
});

test('getApiAuthHeaders: omits Authorization when no token is available', async () => {
  resetFakes();
  cachedToken = null;
  try {
    const { getApiAuthHeaders } = await loadFreshRetry();

    const headers = await getApiAuthHeaders({ 'Content-Type': 'application/json' });
    assert.deepEqual(headers, { 'Content-Type': 'application/json' });
    assert.equal('Authorization' in headers, false);

    const emptyHeaders = await getApiAuthHeaders();
    assert.deepEqual(emptyHeaders, {});
  } finally {
    cachedToken = 'token-cached';
  }
});

test('getApiAuthHeaders: forceRefresh calls getIdToken(true) and updates the shared cache', async () => {
  resetFakes();
  const { getApiAuthHeaders, getCachedIdToken } = await loadFreshRetry();

  const headers = await getApiAuthHeaders(
    { 'Content-Type': 'application/json' },
    { forceRefresh: true },
  );
  assert.deepEqual(headers, {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${forcedToken}`,
  });
  assert.equal(forcedRefreshCount(), 1);
  assert.equal(cachedReadCount(), 0);

  // Subsequent getCachedIdToken() reuses the refreshed token without hitting Firebase again
  const nextToken = await getCachedIdToken();
  assert.equal(nextToken, forcedToken);
  assert.equal(tokenCalls.length, 1);
});

test('getApiAuthHeaders: explicit token option overrides Firebase lookup (string or null)', async () => {
  resetFakes();
  const { getApiAuthHeaders } = await loadFreshRetry();

  const withExplicit = await getApiAuthHeaders(
    { Accept: 'application/json' },
    { token: 'injected-token-xyz' },
  );
  assert.deepEqual(withExplicit, {
    Accept: 'application/json',
    Authorization: 'Bearer injected-token-xyz',
  });
  assert.equal(tokenCalls.length, 0, 'explicit token must not call Firebase getIdToken');

  const withExplicitNull = await getApiAuthHeaders(
    { Accept: 'application/json' },
    { token: null },
  );
  assert.deepEqual(withExplicitNull, { Accept: 'application/json' });
  assert.equal(tokenCalls.length, 0, 'explicit null token must not call Firebase getIdToken');
});

test('resolveApiIdToken and getCachedIdToken are exported and respect forceRefresh/cache', async () => {
  resetFakes();
  const { resolveApiIdToken, getCachedIdToken } = await loadFreshRetry();

  const first = await getCachedIdToken();
  const second = await getCachedIdToken();
  assert.equal(first, cachedToken);
  assert.equal(second, cachedToken);
  assert.equal(cachedReadCount(), 1, 'second call should hit 5-minute cache');

  const refreshed = await resolveApiIdToken(true);
  assert.equal(refreshed, forcedToken);
  assert.equal(forcedRefreshCount(), 1);
});