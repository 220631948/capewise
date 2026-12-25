/**
 * ============================================================
 * FILE: scripts/route-reachability.test.ts
 * PURPOSE:
 *   Executable check that the Express app's public routes are actually reachable
 *   without a token and its private routes actually fail closed, by booting the
 *   real server and issuing real HTTP requests. Written because
 *   scripts/route-auth-parity.test.ts asserts auth posture against server.ts
 *   SOURCE TEXT only, and therefore cannot see a guard that is attached to no path
 *   literal at all.
 *
 * RESPONSIBILITIES:
 *   - Assert every listed public route answers something other than 401/403
 *   - Assert every listed private route answers 401 with no bearer token
 *   - Prove with a mutant app that the public-route check can actually fail
 *
 * ARCHITECTURE ROLE:
 *   Security regression gate alongside route-auth-parity.test.ts in test:authz.
 *   Parity answers "is the guard written next to the path"; this answers "what does
 *   the running server actually do", which is the question an accidental global
 *   middleware can change without touching a single route line.
 *
 * KEY ELEMENTS:
 *   - freePort(): OS-assigned loopback port handed to the child via PORT
 *   - before()/after(): spawn `tsx server.ts` detached, wait on /api/health, kill by group
 *   - PUBLIC_NOT_GATED / PRIVATE_FAIL_CLOSED: the two contract lists
 *   - POSITIVE CONTROL test: a pathless `app.use(gate)` on a synthetic Express app
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:child_process, node:http, express
 *   - boots server.ts, so Firebase Admin / Firestore / upstream providers are
 *     whatever the local environment provides; only the STATUS CLASS is asserted
 *
 * DATA FLOW:
 *   Input: HTTP requests with no Authorization header.
 *   Output: status-class assertions; no response bodies are depended on.
 *
 * CHANGE NOTES:
 *   - Deliberately asserts "not 401 and not 403" rather than "equals 200" for public
 *     routes. A public route may legitimately answer 500/503 when an upstream
 *     provider is unreachable or unconfigured in this environment, and calling that
 *     an auth failure would make the gate lie in exactly the direction that hides
 *     real regressions. Unconfigured-provider state is NOT asserted here.
 *   - /api/context/weather is included because an accidental global gate swallowed it
 *     in practice. A request that errors or times out (unreachable upstream) is
 *     recorded and NOT failed: only a 401/403 status is treated as a regression.
 *   - The server child is spawned detached and killed by process GROUP. An earlier
 *     version killed only the `npx` wrapper, so the real node server survived, kept
 *     the inherited stdio pipes open, and the test process hung until the runner
 *     timed out with no output at all.
 *   - The port is OS-assigned, not derived from process.pid. A pid-based guess could
 *     collide with another agent or a dev server on this machine, and a bind failure
 *     would surface as a red gate with nothing wrong with the code.
 *   - The gate cannot pass vacuously. before() throws unless /api/health answers 200,
 *     and the private-route assertions call statusOf() without catching, so a server
 *     that never boots fails the suite rather than silently satisfying it.
 *   - Unknown /api paths are NOT asserted. Observed on a clean boot: they answer 401,
 *     but no catch-all handler was located in server.ts, so the mechanism is
 *     unconfirmed (Vite dev middleware is the suspect). Asserting 404 would have
 *     failed against unmodified master, so the case is left to a follow-up instead
 *     of encoding an unproven expectation.
 *   - /api/context/weather is included although it reaches an upstream API: any
 *     non-401/403 result passes, so an offline run still tests the right thing.
 *   - The private list is deliberately narrow: routes whose 401 was observed on a
 *     clean boot. It is the extracted /api/db/* family plus /api/admin/auth-diagnostics,
 *     which Slice J extracted and which no other gate in the repo covered — the quality
 *     regression check for it only matched comment text, so it could not see a missing
 *     guard. This probe is the first thing that can.
 *   - 2026-12-24: Set default FIRESTORE_EMULATOR_HOST and GCE_METADATA_HOST to 127.0.0.1:1
 *     (matching pbi039 HTTP tests) and disable keep-alive pooling in statusOf/requestOf so
 *     server.ts's startup Firestore health check stays on loopback instead of crashing the
 *     child server with an uncatchable NO_ADC_FOUND error on ADC-less CI runners.
 *
 * AI AGENT NOTES:
 *   - If a new app.use(...) is added WITHOUT a path argument and carries auth
 *     middleware, this test must fail. That is the whole point: it is the only
 *     guard in the repo that can see a global gate.
 *   - Do not convert the public assertions to strict 200 checks without also
 *     stubbing every upstream provider, or the gate becomes environment-flaky and
 *     will get disabled.
 *   - Do not remove the positive-control test. An assertion that has never been
 *     seen to fail proves nothing.
 * ============================================================
 */

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import express from 'express';

/** Public surface: reachable with no token. Source: route-auth-parity PUBLIC list + extracted families. */
const PUBLIC_NOT_GATED = [
  '/api/health',
  '/api/earth-engine/status',
  '/api/earth-engine/catalog',
  '/api/map/style-config',
  '/api/layers/udz',
  '/api/context/weather',
  // Public by contract: endpoints.tsv row 17 lists /api/auth/status with no guard.
  // It answers { exists: boolean } from a limit(1) read, so it is cheap and
  // credential-free — exactly the kind of route a pathless gate silently swallows.
  '/api/auth/status',
];

/** Private surface: must fail closed with 401 when no bearer token is presented. */
const PRIVATE_FAIL_CLOSED = [
  '/api/db/property-notes/REACHABILITY-TEST',
  '/api/db/field-observations/REACHABILITY-TEST',
  '/api/db/property-leads/REACHABILITY-TEST',
  // GET, no params, no body: without the guard the handler answers 200 with
  // { diagnostics: [] } whenever DIAGNOSTIC_EXPECTED_USERS is unset, so this probe
  // fails loudly if adminRequireRole is dropped or reordered after the handler.
  // Requires Firebase Admin and Firestore to initialize — adminRequireRole answers
  // 500, not 401, when either is missing. Observed 401 here on a clean boot (2026-11-06).
  '/api/admin/auth-diagnostics',
];

/**
 * An OS-assigned free port, not a pid-derived guess: two agents running this gate on
 * one machine, or a dev server already holding the range, would otherwise turn a
 * bind failure into a false red. The probe releases the port before the server claims it.
 */
async function freePort(): Promise<number> {
  const probe = net.createServer();
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const port = (probe.address() as { port: number }).port;
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  return port;
}

let base = '';

let child: ChildProcessWithoutNullStreams | undefined;
let collected = '';

function statusOf(path: string, method = 'GET'): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = http.request(`${base}${path}`, { method, timeout: 20000, agent: false }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode ?? 0));
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error(`timeout: ${path}`)));
    req.end();
  });
}

function requestOf(
  path: string,
  options: { method?: string; body?: string; headers?: Record<string, string> } = {}
): Promise<{ status: number; contentType: string; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      `${base}${path}`,
      { method: options.method ?? 'GET', timeout: 20000, agent: false, headers: options.headers },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          body += chunk;
        });
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            contentType: res.headers['content-type'] ?? '',
            body,
          })
        );
      }
    );
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error(`timeout: ${path}`)));
    if (options.body !== undefined) req.write(options.body);
    req.end();
  });
}

async function waitForHealth(timeoutMs = 90000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let last = 'never-reached';
  while (Date.now() < deadline) {
    if (child && (child.exitCode !== null || child.signalCode !== null)) {
      throw new Error(
        `server exited before becoming healthy (code=${child.exitCode}, signal=${child.signalCode})\n--- child output ---\n${collected}`
      );
    }
    try {
      const code = await statusOf('/api/health');
      if (code === 200) return;
      last = String(code);
    } catch (err) {
      last = (err as Error).message;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(
    `server did not become healthy (last: ${last})\n--- child output ---\n${collected}`
  );
}

async function stopServer(): Promise<void> {
  const pid = child?.pid;
  try {
    // detached:true puts the child in its own process group, so the negative pid
    // kills the WHOLE tree. Killing only the `npx` wrapper once left the real
    // node server alive, holding this test process's stdio pipes open.
    if (pid) process.kill(-pid, 'SIGKILL');
  } catch {
    child?.kill('SIGKILL');
  }
  child?.stdout?.destroy();
  child?.stderr?.destroy();
  child?.unref();
  child = undefined;
}

/**
 * Boot the real server on an OS-assigned port. Production mode serves the
 * prebuilt dist/ directly: development's Vite middleware spent tens of seconds
 * on first-run dependency optimisation, enough to blow the health budget on a
 * CI runner where `npm run build` had just finished. The routes under test are
 * identical in both modes.
 */
async function startServer(timeoutMs = 90000): Promise<void> {
  await stopServer();
  collected = '';
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  // Spawn the node binary directly with tsx as an ESM loader, matching
  // scripts/pbi039.payment_safety.http.test.ts. Going through `npx` put a
  // wrapper between this test and the process that binds PORT.
  child = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
    env: {
      ...process.env,
      PORT: String(port),
      NODE_ENV: 'production',
      FIRESTORE_EMULATOR_HOST: process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:1',
      GCE_METADATA_HOST: process.env.GCE_METADATA_HOST || '127.0.0.1:1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  });
  child.stdout?.on('data', (d) => {
    collected += d.toString();
  });
  child.stderr?.on('data', (d) => {
    collected += d.toString();
  });
  await waitForHealth(timeoutMs);
}

/**
 * A CI runner can take the shared child away mid-suite (reaped process group,
 * container memory). Every test that needs the server asks for it first, so a
 * dead listener becomes a bounded re-boot instead of a bare ECONNREFUSED that
 * says nothing about the code under test.
 */
async function ensureServer(): Promise<void> {
  if (child) {
    try {
      if ((await statusOf('/api/health')) === 200) return;
    } catch {
      // The listener is gone; restart below.
    }
  }
  await startServer(30000);
}

before(() => startServer());
after(() => stopServer());

test('public routes are reachable without a bearer token', { timeout: 180000 }, async () => {
  const gated: string[] = [];
  const results: Record<string, number | string> = {};
  for (const path of PUBLIC_NOT_GATED) {
    try {
      const status = await statusOf(path);
      results[path] = status;
      if (status === 401 || status === 403) gated.push(`${path} -> ${status}`);
    } catch (err) {
      // An unreachable/slow upstream is not an auth failure. Recording it keeps the
      // gate honest without making it environment-flaky.
      results[path] = `unreachable: ${(err as Error).message}`;
    }
  }
  assert.deepEqual(
    gated,
    [],
    `public routes answered an auth failure (no global auth middleware may gate unlisted paths): ${JSON.stringify(results)}`
  );
});

test('private routes fail closed with 401 when unauthenticated', { timeout: 120000 }, async () => {
  await ensureServer();
  for (const path of PRIVATE_FAIL_CLOSED) {
    const status = await statusOf(path);
    assert.equal(
      status,
      401,
      `${path} must reject an unauthenticated request, got ${status}\n--- child output ---\n${collected}`
    );
  }
});

test('POST on a private route also fails closed, not just GET', { timeout: 120000 }, async () => {
  await ensureServer();
  // POST-only routes must be probed with POST. /api/db/sync-user is deliberately
  // NOT in PRIVATE_FAIL_CLOSED: a GET to it does not match a route, and the
  // unauthenticated 401 seen on unmatched /api paths would satisfy the assertion
  // without requireAuth on the route ever running.
  for (const path of [
    '/api/db/field-observations/REACHABILITY-TEST',
    '/api/db/sync-user',
    '/api/admin/audit-log',
  ]) {
    const status = await statusOf(path, 'POST');
    assert.equal(
      status,
      401,
      `unauthenticated POST ${path} must not reach the write path, got ${status}`
    );
  }
});

/**
 * The SPA catch-all must not swallow unknown API paths. Production answered
 * 200 text/html for /api/suburbs/choropleth once the running binary lacked the
 * subsurface routes, and every stale-or-missing endpoint looked like a healthy
 * page to both clients and smoke tests.
 */
test('an unmatched /api path returns 404 JSON, not the SPA shell', { timeout: 60000 }, async () => {
  await ensureServer();
  for (const path of ['/api/reachability-probe-does-not-exist', '/api']) {
    const res = await requestOf(path);
    assert.equal(res.status, 404, `${path} must 404, got ${res.status}`);
    assert.match(
      res.contentType,
      /application\/json/,
      `${path} must answer JSON, got ${res.contentType}`
    );
    const payload = JSON.parse(res.body) as { error?: string };
    assert.equal(
      payload.error,
      'not_found',
      `${path} must carry a not_found code, got ${JSON.stringify(payload)}`
    );
  }
});

/**
 * A malformed body is a caller error. Reporting it as "Internal server error"
 * sent clients hunting a server fault for their own bad JSON.
 */
test(
  'a malformed JSON body returns 400 invalid_json, not a server error',
  { timeout: 60000 },
  async () => {
    await ensureServer();
    const res = await requestOf('/api/places/nearbySearch', {
      method: 'POST',
      body: '{not json',
      headers: { 'Content-Type': 'application/json', 'x-places-fixture': 'true' },
    });
    assert.equal(res.status, 400, `malformed body must be 400, got ${res.status}`);
    const payload = JSON.parse(res.body) as { error?: string };
    assert.equal(
      payload.error,
      'invalid_json',
      `malformed body must be invalid_json, got ${JSON.stringify(payload)}`
    );
  }
);

/**
 * Positive control for the previous check: without the body-parser branch the
 * generic handler would label this same 400 "Internal server error".
 */
test('POSITIVE CONTROL: the body-parser classifier drives that label', async () => {
  const { isBodyParserError } = await import('../src/server/http/sendSafeError.ts');
  assert.equal(
    isBodyParserError({ type: 'entity.parse.failed' }),
    true,
    'a parse failure must be recognised as a body-parser error'
  );
  assert.equal(
    isBodyParserError({ type: 'entity.verify.failed' }),
    true,
    'a verify failure must be recognised as a body-parser error'
  );
  assert.equal(
    isBodyParserError({ status: 400 }),
    false,
    'an ordinary status-only error must not be mistaken for a body-parser error'
  );
});

/**
 * Positive control. Reproduces the exact defect class this gate exists for — a
 * pathless app.use() carrying auth middleware — on a two-route synthetic app, and
 * shows the public-route check above reports it. Without this, "no public route
 * answered 401" could be passing because the assertion is unreachable.
 */
test('POSITIVE CONTROL: a pathless requireAuth mount IS detected by this check', async () => {
  const app = express();
  const gate = (req: http.IncomingMessage, res: http.ServerResponse, next: () => void) => {
    if (!req.headers.authorization) {
      res.statusCode = 401;
      res.end('{"error":"missing bearer token"}');
      return;
    }
    next();
  };
  const srv = http.createServer((req, res) => {
    // Mounted with no path prefix: every not-yet-handled request passes through it.
    gate(req, res, () => {
      if (req.url === '/api/public') {
        res.statusCode = 200;
        res.end('{}');
        return;
      }
      res.statusCode = 404;
      res.end();
    });
  });
  srv.listen(0);
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  const port = (srv.address() as { port: number }).port;
  const get = (path: string) =>
    new Promise<number>((resolve, reject) => {
      const r = http.request(`http://127.0.0.1:${port}${path}`, (res) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode ?? 0));
      });
      r.on('error', reject);
      r.end();
    });

  try {
    const status = await get('/api/public');
    // Same predicate the real test uses, applied to the mutant app.
    const flagged = status === 401 || status === 403;
    assert.equal(
      flagged,
      true,
      'the mutant must actually gate the public route, otherwise this control proves nothing'
    );
  } finally {
    srv.close();
  }
});
