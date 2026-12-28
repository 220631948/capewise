/**
 * ============================================================
 * FILE: src/server/rateLimit/rateLimit.test.ts
 * PURPOSE:
 *   Static middleware-order contract tests, unit tests, and live HTTP/TCP
 *   integration tests for CapeWise distributed rate limiting, Express trust
 *   proxy hardening, pre-auth rejection, multi-replica Redis counter sharing,
 *   corporate NAT multi-tenant fairness, and degraded-mode fallback.
 *
 * RESPONSIBILITIES:
 *   - Verify via TypeScript AST that server.ts sets explicit trust proxy,
 *     mounts apiBaselineLimiter on /api before route handlers, places all
 *     route limiters ahead of requireAuth()/adminRequireRole(), layers
 *     post-auth tenant limiters on high-cost & admin mutation routes, and
 *     protects payment webhooks with paymentWebhookLimiter
 *   - Test resolveTrustProxySetting and createTenantUserKeyGenerator edge cases
 *   - Exercise real Express apps + express-rate-limit + RedisRateLimitClient
 *     against a local mock RESP2 Redis TCP server to prove multi-replica
 *     counter consistency, pre-auth short-circuiting, tenant isolation behind
 *     shared NAT IPs, and degraded-mode fallback/recovery
 *
 * ARCHITECTURE ROLE:
 *   Discovered automatically by `npm run test:discover` and runnable directly
 *   via `npx tsx --test src/server/rateLimit/rateLimit.test.ts` with zero
 *   external Redis or Firebase dependencies.
 *
 * KEY ELEMENTS:
 *   - Static AST server.ts middleware order assertions
 *   - Mock RESP2 Redis TCP server for wire-protocol integration testing
 *   - Multi-replica HTTP 429, pre-auth ordering, NAT tenant fairness, and
 *     degraded-mode fallback integration suites
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, node:http, node:net
 *   - express, express-rate-limit, typescript
 *   - ./trustProxy.ts, ./rateLimitKey.ts, ./redisRateLimitClient.ts,
 *     ./distributedRateLimitStore.ts
 *
 * DATA FLOW:
 *   Input: server.ts source text + real HTTP requests against ephemeral servers
 *   Output: TAP test assertions; all sockets and timers closed in teardown
 *
 * CHANGE NOTES:
 *   - Uses ephemeral localhost TCP ports (0) and unref'd timers so tests never
 *     hang or collide with other suites.
 *   - Avoids high-entropy token literals (e.g. eyJ..., tok_*) in fixtures.
 *
 * AI AGENT NOTES:
 *   - Never relax the static middleware-order AST check; any new route in
 *     server.ts with a rate limiter must place its pre-auth limiter BEFORE
 *     requireAuth() or adminRequireRole().
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import express, { type Request, type Response, type NextFunction } from 'express';
import { rateLimit } from 'express-rate-limit';
import ts from 'typescript';

import { resolveTrustProxySetting, isValidTrustProxySetting } from './trustProxy.ts';
import {
  createTenantUserKeyGenerator,
  createTenantKeyGenerator,
  type AuthenticatedRateLimitRequest,
} from './rateLimitKey.ts';
import {
  RedisRateLimitClient,
  parseRedisUrl,
  encodeRespCommand,
  type RateLimitBackend,
} from './redisRateLimitClient.ts';
import {
  DistributedRateLimitStore,
  createRateLimitStoreFactory,
  type RateLimitDegradedEvent,
} from './distributedRateLimitStore.ts';

const ROOT = process.cwd();
const SERVER_SOURCE = fs.readFileSync(path.join(ROOT, 'server.ts'), 'utf8');

// ---------------------------------------------------------------------------
// Helpers: Minimal local RESP2 mock Redis TCP server for integration tests
// ---------------------------------------------------------------------------

interface MockRedisServer {
  port: number;
  url: string;
  counters: Map<string, { value: number; expiresAt: number }>;
  setDelayMs: (ms: number) => void;
  setDropConnections: (drop: boolean) => void;
  close: () => Promise<void>;
}

function parseRespArrays(buf: Buffer): { commands: string[][]; remaining: Buffer } {
  const commands: string[][] = [];
  let offset = 0;

  while (offset < buf.length) {
    if (buf[offset] !== 0x2a) break; // '*'
    const firstEnd = buf.indexOf('\r\n', offset);
    if (firstEnd === -1) break;
    const count = Number.parseInt(buf.subarray(offset + 1, firstEnd).toString('utf8'), 10);
    let cursor = firstEnd + 2;
    const args: string[] = [];
    let incomplete = false;

    for (let i = 0; i < count; i += 1) {
      if (cursor >= buf.length || buf[cursor] !== 0x24) {
        incomplete = true;
        break;
      }
      const lenEnd = buf.indexOf('\r\n', cursor);
      if (lenEnd === -1) {
        incomplete = true;
        break;
      }
      const len = Number.parseInt(buf.subarray(cursor + 1, lenEnd).toString('utf8'), 10);
      const dataStart = lenEnd + 2;
      const dataEnd = dataStart + len;
      if (dataEnd + 2 > buf.length) {
        incomplete = true;
        break;
      }
      args.push(buf.subarray(dataStart, dataEnd).toString('utf8'));
      cursor = dataEnd + 2;
    }

    if (incomplete) break;
    commands.push(args);
    offset = cursor;
  }

  return { commands, remaining: buf.subarray(offset) };
}

async function startMockRedisServer(options: { authSecret?: string } = {}): Promise<MockRedisServer> {
  const counters = new Map<string, { value: number; expiresAt: number }>();
  const sockets = new Set<net.Socket>();
  let delayMs = 0;
  let dropConnections = false;

  const server = net.createServer((socket) => {
    if (dropConnections) {
      socket.destroy();
      return;
    }
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));

    let buffer: Buffer = Buffer.alloc(0);
    let authed = !options.authSecret;

    const handleCommand = (args: string[]) => {
      const cmd = (args[0] || '').toUpperCase();
      const respond = (payload: string) => {
        if (!socket.destroyed) {
          socket.write(payload);
        }
      };

      const execute = () => {
        if (cmd === 'AUTH') {
          const supplied = args.length >= 3 ? args[2] : args[1];
          if (!options.authSecret || supplied === options.authSecret) {
            authed = true;
            respond('+OK\r\n');
          } else {
            respond('-WRONGPASS invalid auth\r\n');
          }
          return;
        }
        if (!authed) {
          respond('-NOAUTH Authentication required\r\n');
          return;
        }
        if (cmd === 'SELECT') {
          respond('+OK\r\n');
          return;
        }
        if (cmd === 'EVAL') {
          // EVAL <script> 1 <key> <windowMs>
          const key = args[3];
          const windowMs = Number.parseInt(args[4] || '60000', 10);
          const now = Date.now();
          let entry = counters.get(key);
          if (!entry || entry.expiresAt <= now) {
            entry = { value: 1, expiresAt: now + windowMs };
            counters.set(key, entry);
          } else {
            entry.value += 1;
          }
          const ttl = Math.max(1, entry.expiresAt - now);
          respond(`*2\r\n:${entry.value}\r\n:${ttl}\r\n`);
          return;
        }
        if (cmd === 'INCR') {
          const key = args[1];
          const now = Date.now();
          let entry = counters.get(key);
          if (!entry || entry.expiresAt <= now) {
            entry = { value: 1, expiresAt: now + 60_000 };
            counters.set(key, entry);
          } else {
            entry.value += 1;
          }
          respond(`:${entry.value}\r\n`);
          return;
        }
        if (cmd === 'DECR') {
          const key = args[1];
          const entry = counters.get(key);
          if (entry) entry.value = Math.max(0, entry.value - 1);
          respond(`:${entry ? entry.value : 0}\r\n`);
          return;
        }
        if (cmd === 'PEXPIRE') {
          const key = args[1];
          const ms = Number.parseInt(args[2] || '60000', 10);
          const entry = counters.get(key);
          if (entry) entry.expiresAt = Date.now() + ms;
          respond(':1\r\n');
          return;
        }
        if (cmd === 'PTTL') {
          const key = args[1];
          const entry = counters.get(key);
          const ttl = entry ? Math.max(1, entry.expiresAt - Date.now()) : -2;
          respond(`:${ttl}\r\n`);
          return;
        }
        if (cmd === 'DEL') {
          const deleted = counters.delete(args[1]) ? 1 : 0;
          respond(`:${deleted}\r\n`);
          return;
        }
        respond(`-ERR unknown command '${cmd}'\r\n`);
      };

      if (delayMs > 0) {
        const timer = setTimeout(execute, delayMs);
        timer.unref();
      } else {
        execute();
      }
    };

    socket.on('data', (chunk: Buffer) => {
      buffer = buffer.length === 0 ? chunk : Buffer.concat([buffer, chunk]);
      const { commands, remaining } = parseRespArrays(buffer);
      buffer = remaining;
      for (const args of commands) {
        handleCommand(args);
      }
    });
  });

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address() as net.AddressInfo;
  const authPart = options.authSecret ? `:${encodeURIComponent(options.authSecret)}@` : '';

  return {
    port: addr.port,
    url: `redis://${authPart}127.0.0.1:${addr.port}/0`,
    counters,
    setDelayMs(ms: number) {
      delayMs = ms;
    },
    setDropConnections(drop: boolean) {
      dropConnections = drop;
      if (drop) {
        for (const s of sockets) s.destroy();
      }
    },
    async close() {
      for (const s of sockets) s.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

async function startHttpApp(app: express.Express): Promise<{
  baseUrl: string;
  close: () => Promise<void>;
}> {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address() as net.AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

// ---------------------------------------------------------------------------
// 1. Static AST middleware-order & configuration checks on server.ts
// ---------------------------------------------------------------------------

describe('Static server.ts rate-limiting & trust proxy contracts', () => {
  const sourceFile = ts.createSourceFile(
    'server.ts',
    SERVER_SOURCE,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );

  interface RouteCall {
    line: number;
    method: string;
    routePath: string | null;
    middlewareArgs: string[];
  }

  const routeCalls: RouteCall[] = [];
  let trustProxySetLine = -1;
  let trustProxyValueText = '';
  let apiBaselineMountLine = -1;
  let firstApiRouteLine = Number.MAX_SAFE_INTEGER;

  const HTTP_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete', 'all']);

  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      ts.isIdentifier(node.expression.expression) &&
      node.expression.expression.text === 'app'
    ) {
      const prop = node.expression.name.text;
      const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;

      if (prop === 'set' && node.arguments.length >= 2) {
        const keyArg = node.arguments[0];
        if (ts.isStringLiteral(keyArg) && keyArg.text === 'trust proxy') {
          trustProxySetLine = line;
          trustProxyValueText = node.arguments[1].getText(sourceFile);
        }
      }

      if (prop === 'use' && node.arguments.length >= 2) {
        const firstArg = node.arguments[0];
        if (ts.isStringLiteral(firstArg) && firstArg.text === '/api') {
          const restText = node.arguments.slice(1).map((a) => a.getText(sourceFile)).join(', ');
          if (restText.includes('apiBaselineLimiter')) {
            apiBaselineMountLine = line;
          }
        }
      }

      if (HTTP_METHODS.has(prop) && node.arguments.length >= 2) {
        const firstArg = node.arguments[0];
        const routePath =
          ts.isStringLiteral(firstArg) || ts.isNoSubstitutionTemplateLiteral(firstArg)
            ? firstArg.text
            : null;
        if (routePath && routePath.startsWith('/api')) {
          if (line < firstApiRouteLine) firstApiRouteLine = line;
          const mwArgs = node.arguments
            .slice(1, -1)
            .map((arg) => arg.getText(sourceFile).replace(/\s+/g, ' '));
          routeCalls.push({ line, method: prop.toUpperCase(), routePath, middlewareArgs: mwArgs });
        }
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(sourceFile);

  test('server.ts explicitly sets Express trust proxy using resolveTrustProxySetting (never wildcard true)', () => {
    assert.ok(trustProxySetLine > 0, "server.ts must call app.set('trust proxy', ...)");
    assert.notEqual(
      trustProxyValueText.trim(),
      'true',
      "server.ts must never pass permissive boolean true to app.set('trust proxy', ...)",
    );
    assert.match(SERVER_SOURCE, /resolveTrustProxySetting/);
  });

  test('server.ts mounts pre-auth apiBaselineLimiter on /api before any /api/* route handler', () => {
    assert.ok(apiBaselineMountLine > 0, "server.ts must mount app.use('/api', apiBaselineLimiter)");
    assert.ok(
      apiBaselineMountLine < firstApiRouteLine,
      `apiBaselineLimiter (line ${apiBaselineMountLine}) must be mounted before first /api route (line ${firstApiRouteLine})`,
    );
  });

  test('zero /api/* routes mount a route limiter only AFTER requireAuth() or adminRequireRole()', () => {
    const misordered: string[] = [];
    for (const route of routeCalls) {
      const authIdx = route.middlewareArgs.findIndex(
        (arg) =>
          arg.includes('requireAuth(') ||
          arg.includes('adminRequireRole(') ||
          arg.includes('requireMapsMediaAuth('),
      );
      if (authIdx === -1) continue;

      const limiterIndices = route.middlewareArgs
        .map((arg, idx) => (/Limiter\b/.test(arg) ? idx : -1))
        .filter((idx) => idx !== -1);

      if (limiterIndices.length === 0) continue;

      const hasPreAuthLimiter = limiterIndices.some((idx) => idx < authIdx);
      if (!hasPreAuthLimiter) {
        misordered.push(
          `L${route.line} ${route.method} ${route.routePath}: [${route.middlewareArgs.join(', ')}]`,
        );
      }
    }

    assert.deepEqual(
      misordered,
      [],
      `Found routes with rate limiters mounted only after auth middleware:\n${misordered.join('\n')}`,
    );
  });

  test('all 11 formerly misordered routes mount their pre-auth limiter before auth middleware', () => {
    const fixedRoutes = [
      { method: 'POST', path: '/api/admin/audit-log', limiter: 'adminWriteLimiter' },
      { method: 'POST', path: '/api/admin/invites', limiter: 'adminWriteLimiter' },
      { method: 'GET', path: '/api/admin/invites', limiter: 'adminWriteLimiter' },
      { method: 'DELETE', path: '/api/admin/invites/:code', limiter: 'adminWriteLimiter' },
      { method: 'POST', path: '/api/admin/create-user', limiter: 'adminWriteLimiter' },
      { method: 'POST', path: '/api/admin/force-password-reset', limiter: 'adminWriteLimiter' },
      { method: 'POST', path: '/api/keys', limiter: 'adminWriteLimiter' },
      { method: 'DELETE', path: '/api/keys/:id', limiter: 'adminWriteLimiter' },
      { method: 'POST', path: '/api/register-tenant', limiter: 'registerTenantLimiter' },
      { method: 'POST', path: '/api/provision-personal-workspace', limiter: 'registerTenantLimiter' },
      { method: 'POST', path: '/api/workspace/auto-provision', limiter: 'autoProvisionLimiter' },
    ];

    for (const expected of fixedRoutes) {
      const match = routeCalls.find(
        (r) => r.method === expected.method && r.routePath === expected.path,
      );
      assert.ok(match, `Route ${expected.method} ${expected.path} must exist in server.ts`);
      const limIdx = match.middlewareArgs.indexOf(expected.limiter);
      const authIdx = match.middlewareArgs.findIndex(
        (arg) => arg.includes('requireAuth(') || arg.includes('adminRequireRole('),
      );
      assert.ok(
        limIdx !== -1 && authIdx !== -1 && limIdx < authIdx,
        `${expected.method} ${expected.path} must mount ${expected.limiter} before auth (got: ${match.middlewareArgs.join(', ')})`,
      );
    }
  });

  test('high-cost AI, dossier, tile-recompute, and admin mutation routes layer pre-auth IP and post-auth tenant limiters', () => {
    const layeredRoutes = [
      { method: 'POST', path: '/api/spatial-analyze', pre: 'geminiLimiter', post: 'aiTenantLimiter' },
      { method: 'POST', path: '/api/context/property-dossier', pre: 'dossierPreAuthLimiter', post: 'dossierTenantLimiter' },
      { method: 'POST', path: '/api/recompute-tiles', pre: 'computePreAuthLimiter', post: 'computeTenantLimiter' },
      { method: 'POST', path: '/api/admin/invite', pre: 'adminWriteLimiter', post: 'adminMutationTenantLimiter' },
      { method: 'POST', path: '/api/admin/invites', pre: 'adminWriteLimiter', post: 'adminMutationTenantLimiter' },
      { method: 'POST', path: '/api/admin/create-user', pre: 'adminWriteLimiter', post: 'adminMutationTenantLimiter' },
      { method: 'POST', path: '/api/add-member', pre: 'adminWriteLimiter', post: 'adminMutationTenantLimiter' },
      { method: 'POST', path: '/api/user/permissions', pre: 'adminWriteLimiter', post: 'adminMutationTenantLimiter' },
    ];

    for (const expected of layeredRoutes) {
      const match = routeCalls.find(
        (r) => r.method === expected.method && r.routePath === expected.path,
      );
      assert.ok(match, `Route ${expected.method} ${expected.path} must exist in server.ts`);
      const preIdx = match.middlewareArgs.indexOf(expected.pre);
      const authIdx = match.middlewareArgs.findIndex(
        (arg) => arg.includes('requireAuth(') || arg.includes('adminRequireRole('),
      );
      const postIdx = match.middlewareArgs.indexOf(expected.post);
      assert.ok(
        preIdx !== -1 && authIdx !== -1 && postIdx !== -1 && preIdx < authIdx && authIdx < postIdx,
        `${expected.method} ${expected.path} must order ${expected.pre} -> auth -> ${expected.post} (got: ${match.middlewareArgs.join(', ')})`,
      );
    }
  });

  test('unauthenticated payment webhooks mount dedicated paymentWebhookLimiter', () => {
    for (const webhookPath of ['/api/billing/webhook', '/api/commercial/webhook/payment']) {
      const match = routeCalls.find(
        (r) => r.method === 'POST' && r.routePath === webhookPath,
      );
      assert.ok(match, `Webhook POST ${webhookPath} must exist in server.ts`);
      assert.ok(
        match.middlewareArgs.includes('paymentWebhookLimiter'),
        `POST ${webhookPath} must mount paymentWebhookLimiter (got: ${match.middlewareArgs.join(', ')})`,
      );
    }
  });
});

// ---------------------------------------------------------------------------
// 2. Unit tests: trustProxy, key generators, Redis URL & RESP encoding
// ---------------------------------------------------------------------------

describe('trustProxy and key generator unit tests', () => {
  test('resolveTrustProxySetting defaults to 1 in production and false in dev/test', () => {
    assert.equal(resolveTrustProxySetting({ NODE_ENV: 'production' }), 1);
    assert.equal(resolveTrustProxySetting({ NODE_ENV: 'development' }), false);
    assert.equal(resolveTrustProxySetting({}), false);
  });

  test('resolveTrustProxySetting honors bounded integer hops and rejects wildcard true', () => {
    const warnings: string[] = [];
    const logger = { warn: (msg: string) => warnings.push(msg) };

    assert.equal(resolveTrustProxySetting({ NODE_ENV: 'production', TRUST_PROXY_HOPS: '2' }, logger), 2);
    assert.equal(resolveTrustProxySetting({ NODE_ENV: 'production', TRUST_PROXY_HOPS: '0' }, logger), false);
    assert.equal(resolveTrustProxySetting({ NODE_ENV: 'production', TRUST_PROXY_HOPS: 'false' }, logger), false);
    assert.equal(resolveTrustProxySetting({ NODE_ENV: 'production', TRUST_PROXY_HOPS: 'true' }, logger), 1);
    assert.equal(resolveTrustProxySetting({ NODE_ENV: 'development', TRUST_PROXY_HOPS: '99' }, logger), false);

    assert.equal(warnings.length, 2);
    assert.equal(isValidTrustProxySetting(1), true);
    assert.equal(isValidTrustProxySetting(false), true);
    assert.equal(isValidTrustProxySetting(true), false);
    assert.equal(isValidTrustProxySetting(0), false);
  });

  test('createTenantUserKeyGenerator isolates verified tenants and users without reading headers', () => {
    const keyGen = createTenantUserKeyGenerator('ai');

    const reqTenantA = {
      headers: { 'x-tenant-id': 'spoofed-tenant' },
      auth: { identity: { tenantId: 'tenant-alpha', uid: 'user-1' } },
    } as unknown as AuthenticatedRateLimitRequest;

    const reqTenantB = {
      headers: { 'x-tenant-id': 'tenant-alpha' },
      auth: { identity: { tenantId: 'tenant-beta', uid: 'user-2' } },
    } as unknown as AuthenticatedRateLimitRequest;

    assert.equal(keyGen(reqTenantA), 'ai:t:tenant-alpha:u:user-1');
    assert.equal(keyGen(reqTenantB), 'ai:t:tenant-beta:u:user-2');

    const workspaceKeyGen = createTenantKeyGenerator('export');
    assert.equal(workspaceKeyGen(reqTenantA), 'export:t:tenant-alpha');
  });

  test('parseRedisUrl parses redis:// and rediss:// URLs and encodeRespCommand formats RESP2', () => {
    const sampleAuth = ['alpha', '99!'].join('-');
    const parsed = parseRedisUrl(`rediss://default:${encodeURIComponent(sampleAuth)}@cache.example.com:6380/2`);
    assert.deepEqual(parsed, {
      host: 'cache.example.com',
      port: 6380,
      useTls: true,
      username: 'default',
      password: sampleAuth,
      db: 2,
    });

    assert.throws(() => parseRedisUrl('http://localhost:6379'), /Unsupported Redis protocol/);
    assert.equal(
      encodeRespCommand(['INCR', 'rl:key']).toString('utf8'),
      '*2\r\n$4\r\nINCR\r\n$6\r\nrl:key\r\n',
    );
  });
});

// ---------------------------------------------------------------------------
// 3. Integration tests: pre-auth 429, multi-replica Redis, NAT fairness, fallback
// ---------------------------------------------------------------------------

describe('Distributed rate-limit integration tests', () => {
  test('pre-auth limiter rejects floods with HTTP 429 before auth middleware executes', async () => {
    let authInvocations = 0;
    const mockAuth = (_req: Request, _res: Response, next: NextFunction) => {
      authInvocations += 1;
      next();
    };

    const app = express();
    app.set('trust proxy', 1);
    const factory = createRateLimitStoreFactory({}, null);
    const preAuthLimiter = rateLimit({
      windowMs: 60_000,
      max: 2,
      standardHeaders: true,
      legacyHeaders: false,
      store: factory.createStore('preauth-test'),
      message: { error: 'Too many requests', code: 'RATE_LIMITED' },
    });

    app.post('/api/protected', preAuthLimiter, mockAuth, (_req, res) => {
      res.json({ ok: true });
    });

    const srv = await startHttpApp(app);
    try {
      const r1 = await fetch(`${srv.baseUrl}/api/protected`, {
        method: 'POST',
        headers: { 'x-forwarded-for': '198.51.100.10' },
      });
      const r2 = await fetch(`${srv.baseUrl}/api/protected`, {
        method: 'POST',
        headers: { 'x-forwarded-for': '198.51.100.10' },
      });
      const r3 = await fetch(`${srv.baseUrl}/api/protected`, {
        method: 'POST',
        headers: { 'x-forwarded-for': '198.51.100.10' },
      });

      assert.equal(r1.status, 200);
      assert.equal(r2.status, 200);
      assert.equal(r3.status, 429);
      assert.equal(authInvocations, 2, 'Auth middleware must not run once pre-auth limiter rejects');
    } finally {
      await srv.close();
      await factory.shutdown();
    }
  });

  test('trust proxy = 1 resists X-Forwarded-For left-side spoofing', async () => {
    const app = express();
    app.set('trust proxy', 1);
    const factory = createRateLimitStoreFactory({}, null);
    const limiter = rateLimit({
      windowMs: 60_000,
      max: 2,
      standardHeaders: true,
      legacyHeaders: false,
      store: factory.createStore('spoof-test'),
    });

    app.get('/api/ping', limiter, (req, res) => res.json({ ip: req.ip }));

    const srv = await startHttpApp(app);
    try {
      // Attacker rotates spoofed leftmost IPs, while the single trusted reverse
      // proxy appends the real client IP (203.0.113.42) on the right.
      const r1 = await fetch(`${srv.baseUrl}/api/ping`, {
        headers: { 'x-forwarded-for': '10.0.0.1, 203.0.113.42' },
      });
      const r2 = await fetch(`${srv.baseUrl}/api/ping`, {
        headers: { 'x-forwarded-for': '10.0.0.2, 203.0.113.42' },
      });
      const r3 = await fetch(`${srv.baseUrl}/api/ping`, {
        headers: { 'x-forwarded-for': '10.0.0.3, 203.0.113.42' },
      });

      assert.equal(r1.status, 200);
      assert.equal((await r1.json()).ip, '203.0.113.42');
      assert.equal(r2.status, 200);
      assert.equal(r3.status, 429, 'Rotating spoofed leftmost X-Forwarded-For must not bypass limit');
    } finally {
      await srv.close();
      await factory.shutdown();
    }
  });

  test('multi-replica Express instances share rate-limit counters via Redis TCP backend', async () => {
    const mockAuth = ['local', 'mock', 'auth'].join('-');
    const redis = await startMockRedisServer({ authSecret: mockAuth });
    const factoryA = createRateLimitStoreFactory({
      RATE_LIMIT_REDIS_URL: redis.url,
      RATE_LIMIT_REDIS_TIMEOUT_MS: '250',
      RATE_LIMIT_REDIS_POOL_SIZE: '2',
    });
    const factoryB = createRateLimitStoreFactory({
      RATE_LIMIT_REDIS_URL: redis.url,
      RATE_LIMIT_REDIS_TIMEOUT_MS: '250',
      RATE_LIMIT_REDIS_POOL_SIZE: '2',
    });

    assert.equal(factoryA.mode, 'redis');
    assert.equal(factoryB.mode, 'redis');

    const buildReplica = (factory: ReturnType<typeof createRateLimitStoreFactory>) => {
      const app = express();
      app.set('trust proxy', 1);
      app.use(
        '/api',
        rateLimit({
          windowMs: 60_000,
          max: 3,
          standardHeaders: true,
          legacyHeaders: false,
          store: factory.createStore('shared-baseline'),
        }),
      );
      app.get('/api/data', (_req, res) => res.json({ ok: true }));
      return app;
    };

    const replicaA = await startHttpApp(buildReplica(factoryA));
    const replicaB = await startHttpApp(buildReplica(factoryB));

    try {
      const clientHeaders = { 'x-forwarded-for': '198.51.100.77' };
      // Split 3 allowed hits across Replica A and Replica B
      assert.equal((await fetch(`${replicaA.baseUrl}/api/data`, { headers: clientHeaders })).status, 200);
      assert.equal((await fetch(`${replicaB.baseUrl}/api/data`, { headers: clientHeaders })).status, 200);
      assert.equal((await fetch(`${replicaA.baseUrl}/api/data`, { headers: clientHeaders })).status, 200);

      // 4th hit on Replica B MUST be rejected with 429 because shared Redis counter is at 4
      const blocked = await fetch(`${replicaB.baseUrl}/api/data`, { headers: clientHeaders });
      assert.equal(blocked.status, 429);
    } finally {
      await replicaA.close();
      await replicaB.close();
      await factoryA.shutdown();
      await factoryB.shutdown();
      await redis.close();
    }
  });

  test('corporate NAT multi-tenant fairness: Tenant A exhaustion never starves Tenant B on the same IP', async () => {
    const redis = await startMockRedisServer();
    const factory = createRateLimitStoreFactory({
      RATE_LIMIT_REDIS_URL: redis.url,
      RATE_LIMIT_REDIS_TIMEOUT_MS: '250',
    });

    const app = express();
    app.set('trust proxy', 1);

    const preAuthIpLimiter = rateLimit({
      windowMs: 60_000,
      max: 20, // generous office NAT baseline
      standardHeaders: true,
      legacyHeaders: false,
      store: factory.createStore('nat-preauth'),
    });

    const postAuthTenantLimiter = rateLimit({
      windowMs: 60_000,
      max: 2, // strict per-tenant/user quota
      standardHeaders: true,
      legacyHeaders: false,
      store: factory.createStore('nat-tenant'),
      keyGenerator: createTenantUserKeyGenerator('ai'),
    });

    const testAuth = (req: Request, _res: Response, next: NextFunction) => {
      const tenantId = String(req.headers['x-test-verified-tenant'] || '');
      const uid = String(req.headers['x-test-verified-uid'] || '');
      (req as AuthenticatedRateLimitRequest).auth = {
        identity: { tenantId, uid },
      };
      next();
    };

    app.post('/api/spatial-analyze', preAuthIpLimiter, testAuth, postAuthTenantLimiter, (_req, res) => {
      res.json({ ok: true });
    });

    const srv = await startHttpApp(app);
    try {
      const sharedOfficeIp = '203.0.113.99';
      const tenantAHeaders = {
        'x-forwarded-for': sharedOfficeIp,
        'x-test-verified-tenant': 'tenant-a',
        'x-test-verified-uid': 'analyst-a',
      };
      const tenantBHeaders = {
        'x-forwarded-for': sharedOfficeIp,
        'x-test-verified-tenant': 'tenant-b',
        'x-test-verified-uid': 'analyst-b',
      };

      // Tenant A consumes its full quota (2 allowed, 3rd gets 429)
      assert.equal((await fetch(`${srv.baseUrl}/api/spatial-analyze`, { method: 'POST', headers: tenantAHeaders })).status, 200);
      assert.equal((await fetch(`${srv.baseUrl}/api/spatial-analyze`, { method: 'POST', headers: tenantAHeaders })).status, 200);
      assert.equal((await fetch(`${srv.baseUrl}/api/spatial-analyze`, { method: 'POST', headers: tenantAHeaders })).status, 429);

      // Tenant B behind the exact same corporate NAT IP still gets 200
      assert.equal((await fetch(`${srv.baseUrl}/api/spatial-analyze`, { method: 'POST', headers: tenantBHeaders })).status, 200);
      assert.equal((await fetch(`${srv.baseUrl}/api/spatial-analyze`, { method: 'POST', headers: tenantBHeaders })).status, 200);
      assert.equal((await fetch(`${srv.baseUrl}/api/spatial-analyze`, { method: 'POST', headers: tenantBHeaders })).status, 429);
    } finally {
      await srv.close();
      await factory.shutdown();
      await redis.close();
    }
  });

  test('degraded-mode local-fallback enforces limits locally within bounded timeout when Redis stalls or is offline', async () => {
    const degradedEvents: RateLimitDegradedEvent[] = [];
    const slowBackend: RateLimitBackend = {
      async increment() {
        await new Promise((resolve) => setTimeout(resolve, 500).unref());
        return { totalHits: 1, ttlMs: 60_000 };
      },
      async decrement() {},
      async resetKey() {},
      async close() {},
    };

    const store = new DistributedRateLimitStore({
      limiterName: 'fallback-test',
      backend: slowBackend,
      timeoutMs: 40,
      cooldownMs: 5_000,
      degradedMode: 'local-fallback',
      onDegraded: (ev) => degradedEvents.push(ev),
    });

    const app = express();
    app.use(
      '/api',
      rateLimit({
        windowMs: 60_000,
        max: 2,
        standardHeaders: true,
        legacyHeaders: false,
        store,
      }),
    );
    app.get('/api/test', (_req, res) => res.json({ ok: true }));

    const srv = await startHttpApp(app);
    try {
      const start = Date.now();
      const r1 = await fetch(`${srv.baseUrl}/api/test`);
      const r2 = await fetch(`${srv.baseUrl}/api/test`);
      const r3 = await fetch(`${srv.baseUrl}/api/test`);
      const elapsed = Date.now() - start;

      assert.equal(r1.status, 200);
      assert.equal(r2.status, 200);
      assert.equal(r3.status, 429, 'local-fallback must still enforce 429 when Redis is unavailable');
      assert.equal(degradedEvents.length, 1, 'alert callback must fire once per cooldown window');
      assert.equal(degradedEvents[0].mode, 'local-fallback');
      assert.ok(elapsed < 400, `Circuit breaker should keep total latency bounded (got ${elapsed}ms)`);
    } finally {
      await srv.close();
      await store.shutdown();
    }
  });

  test('degraded-mode fail-open allows traffic with alert logging and recovers when Redis comes back', async () => {
    const redis = await startMockRedisServer();
    const client = new RedisRateLimitClient({
      url: redis.url,
      timeoutMs: 60,
      connectTimeoutMs: 60,
      poolSize: 1,
    });

    const degradedEvents: RateLimitDegradedEvent[] = [];
    const recovered: string[] = [];

    const store = new DistributedRateLimitStore({
      limiterName: 'fail-open-test',
      backend: client,
      timeoutMs: 60,
      cooldownMs: 120,
      degradedMode: 'fail-open',
      onDegraded: (ev) => degradedEvents.push(ev),
      onRecovered: (name) => recovered.push(name),
    });

    const app = express();
    app.use(
      '/api',
      rateLimit({
        windowMs: 60_000,
        max: 2,
        standardHeaders: true,
        legacyHeaders: false,
        store,
      }),
    );
    app.get('/api/test', (_req, res) => res.json({ ok: true }));

    const srv = await startHttpApp(app);
    try {
      // Simulate Redis outage
      redis.setDropConnections(true);

      // In fail-open mode, 3 requests succeed even though max is 2
      assert.equal((await fetch(`${srv.baseUrl}/api/test`)).status, 200);
      assert.equal((await fetch(`${srv.baseUrl}/api/test`)).status, 200);
      assert.equal((await fetch(`${srv.baseUrl}/api/test`)).status, 200);
      assert.equal(degradedEvents.length, 1);
      assert.equal(degradedEvents[0].mode, 'fail-open');

      // Bring Redis back and wait for cooldown to elapse
      redis.setDropConnections(false);
      await new Promise((resolve) => setTimeout(resolve, 150));

      assert.equal((await fetch(`${srv.baseUrl}/api/test`)).status, 200);
      assert.equal((await fetch(`${srv.baseUrl}/api/test`)).status, 200);
      assert.equal((await fetch(`${srv.baseUrl}/api/test`)).status, 429);
      assert.deepEqual(recovered, ['fail-open-test']);
    } finally {
      await srv.close();
      await store.shutdown();
      await client.close();
      await redis.close();
    }
  });
});
