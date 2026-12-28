/**
 * ============================================================
 * FILE: scripts/route-auth-parity.test.ts
 * PURPOSE:
 *   Contract and verification test suite for Express Route Authorization Parity (PBI-001).
 *   Audits server.ts route registrations against the security baseline in endpoints.tsv
 *   and ensures all private data, valuation, spatial analytics, and mutations require
 *   inline requireAuth() or adminRequireRole() guards, while public paths remain open.
 *
 * ACCEPTANCE CRITERIA (PBI-001):
 *   - All private data and computational endpoints have requireAuth() or adminRequireRole().
 *   - Specific high-value endpoints (/api/valuation/appeal/generate-packet,
 *     /api/valuation/anomaly-scan, /api/property/enrichment/:propertyId,
 *     /api/property/context/enrich, /api/context/property-dossier, /api/spatial-analyze,
 *     /api/gisAgent, /api/agent/run, /api/agent/stream, /api/analytics/area-summary,
 *     /api/analytics/bigquery, /api/db/property-notes/:noteId) are strictly guarded.
 *   - Public routes (/api/health, /api/search, /api/reports/verify/:sealId,
 *     /api/planning/dossier/verify/:sha256, /api/tiles/traffic/*, /api/layers/udz,
 *     /api/places/*, /api/context/weather,
 *     /api/context/air-quality, /api/context/fires, /api/context/seismic,
 *     /api/context/earth-observation) remain public with appropriate rate limiting.
 *   - Paid Google Maps / Street View JSON proxies require requireAuth(), and the
 *     3 binary media routes (/api/streetview/static, /api/maps/tiles/*,
 *     /api/maps/places/photo/*) require requireMapsMediaAuth() (Bearer or HMAC).
 *   - Tenant-owned vector tile routes (/api/tiles/properties/*,
 *     /api/tiles/:layerId/*) require requireAuth() and enforce tenant-scoped
 *     access (R1/R2 security fixes, 2026-11-06).
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import ts from 'typescript';

const serverPath = path.resolve(process.cwd(), 'server.ts');
const serverContent = fs.readFileSync(serverPath, 'utf8');

const EXPRESS_HTTP_METHODS = new Set([
  'get',
  'post',
  'put',
  'patch',
  'delete',
  'head',
  'options',
  'all',
]);

interface DuplicateRouteRegistration {
  method: string;
  path: string;
  lines: number[];
}

function findDuplicateStaticRoutes(
  sourceText: string,
  fileName = 'server.ts',
): DuplicateRouteRegistration[] {
  const sourceFile = ts.createSourceFile(
    fileName,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  const registrations = new Map<string, DuplicateRouteRegistration>();

  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      ts.isIdentifier(node.expression.expression) &&
      node.expression.expression.text === 'app' &&
      EXPRESS_HTTP_METHODS.has(node.expression.name.text) &&
      node.arguments.length >= 2
    ) {
      const firstArg = node.arguments[0];
      if (ts.isStringLiteral(firstArg) || ts.isNoSubstitutionTemplateLiteral(firstArg)) {
        const method = node.expression.name.text.toUpperCase();
        const routePath = firstArg.text;
        const key = `${method} ${routePath}`;
        const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
        const existing = registrations.get(key);
        if (existing) {
          existing.lines.push(line);
        } else {
          registrations.set(key, { method, path: routePath, lines: [line] });
        }
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(sourceFile);

  return Array.from(registrations.values()).filter((entry) => entry.lines.length > 1);
}

function extractRouteRegistration(method: string, routePath: string): string | null {
  const escapedPath = routePath.replace(/\//g, '\\/').replace(/:[a-zA-Z0-9_]+/g, ':[a-zA-Z0-9_]+');
  const regex = new RegExp(`app\\.${method}\\(\\s*['"]${escapedPath}['"]([\\s\\S]*?)(?:=>|function)`);
  const match = regex.exec(serverContent);
  return match ? match[1] : null;
}

test('PBI-001: Private endpoints must have inline requireAuth() or adminRequireRole() guards', () => {
  const privateEndpointsToGuard = [
    { method: 'post', path: '/api/valuation/appeal/generate-packet' },
    { method: 'post', path: '/api/valuation/anomaly-scan' },
    { method: 'post', path: '/api/property/context/enrich' },
    { method: 'post', path: '/api/context/property-dossier' },
    { method: 'get', path: '/api/property/enrichment/:propertyId' },
    { method: 'delete', path: '/api/db/property-notes/:noteId' },
    { method: 'post', path: '/api/spatial-analyze' },
    { method: 'post', path: '/api/gisAgent' },
    { method: 'post', path: '/api/agent/run' },
    { method: 'post', path: '/api/agent/stream' },
    { method: 'post', path: '/api/analytics/area-summary' },
    { method: 'post', path: '/api/analytics/bigquery' },
    { method: 'post', path: '/api/maps/media-token' },
    { method: 'post', path: '/api/maps/session' },
    { method: 'get', path: '/api/property/streetview-availability' },
    { method: 'get', path: '/api/streetview/metadata' },
    { method: 'post', path: '/api/maps/solar' },
    { method: 'all', path: '/api/maps/elevation' },
    { method: 'post', path: '/api/maps/placesNearby' },
    { method: 'post', path: '/api/maps/autocomplete' },
    { method: 'post', path: '/api/maps/addressvalidation' },
    { method: 'post', path: '/api/maps/places' },
    { method: 'get', path: '/api/maps/places/:placeId' },
    { method: 'post', path: '/api/maps/routes' },
    { method: 'get', path: '/api/admin/audit-logs' },
    { method: 'post', path: '/api/admin/audit-log' },
    { method: 'post', path: '/api/admin/invites' },
    { method: 'get', path: '/api/admin/invites' },
    { method: 'delete', path: '/api/admin/invites/:code' },
    { method: 'post', path: '/api/invite/validate' },
    { method: 'get', path: '/api/planning/heritage/:parcelId' },
    { method: 'get', path: '/api/planning/workspace' },
    { method: 'post', path: '/api/planning/community' },
    { method: 'post', path: '/api/planning/community/:id/upvote' },
    { method: 'patch', path: '/api/planning/change-observations/:id' },
    { method: 'post', path: '/api/planning/workspace/report' },
    { method: 'get', path: '/api/parcels/:parcelId/sectional-scheme' },
    { method: 'get', path: '/api/schemes/by-coordinate' },
    { method: 'get', path: '/api/schemes/:schemeId' },
    { method: 'get', path: '/api/schemes/:schemeId/units' },
    { method: 'post', path: '/api/schemes/ingest' },
    { method: 'get', path: '/api/parcels/detail/:identifier' },
    { method: 'post', path: '/api/quota/maps/increment' },
    { method: 'get', path: '/api/keys' },
    { method: 'post', path: '/api/keys' },
    { method: 'delete', path: '/api/keys/:id' },
  ];

  for (const ep of privateEndpointsToGuard) {
    const middlewareChain = extractRouteRegistration(ep.method, ep.path);
    assert.ok(
      middlewareChain !== null,
      `Route ${ep.method.toUpperCase()} ${ep.path} must exist in server.ts`
    );
    const hasGuard = middlewareChain.includes('requireAuth(') || middlewareChain.includes('adminRequireRole(');
    assert.ok(
      hasGuard,
      `Endpoint ${ep.method.toUpperCase()} ${ep.path} must be registered with requireAuth() or adminRequireRole() guard. Got middleware chain: ${middlewareChain.trim()}`
    );
  }
});

test('Maps binary media proxy routes must mount mapsLimiter and requireMapsMediaAuth()', () => {
  const binaryMediaEndpoints = [
    { method: 'get', path: '/api/streetview/static', scope: 'streetview:static' },
    { method: 'get', path: '/api/maps/tiles/:session/:z/:x/:y', scope: 'maps:tiles' },
    { method: 'get', path: '/api/maps/places/photo/:photoName', scope: 'maps:places:photo' },
  ];

  for (const ep of binaryMediaEndpoints) {
    const middlewareChain = extractRouteRegistration(ep.method, ep.path);
    assert.ok(
      middlewareChain !== null,
      `Binary media route ${ep.method.toUpperCase()} ${ep.path} must exist in server.ts`
    );
    assert.ok(
      middlewareChain.includes('mapsLimiter'),
      `Binary media route ${ep.method.toUpperCase()} ${ep.path} must mount mapsLimiter. Got: ${middlewareChain.trim()}`
    );
    assert.ok(
      middlewareChain.includes(`requireMapsMediaAuth('${ep.scope}')`),
      `Binary media route ${ep.method.toUpperCase()} ${ep.path} must mount requireMapsMediaAuth('${ep.scope}'). Got: ${middlewareChain.trim()}`
    );
  }
});

test('PBI-001: Public endpoints must remain accessible without requireAuth()', () => {
  // NOTE: GET /api/health was extracted to src/server/routes/healthRoute.ts
  // (registerHealthRoute). Its public/no-auth contract is covered by the
  // behavioral characterization test in src/server/routes/healthRoute.test.ts,
  // so it is intentionally absent from this source-text scanner which can only
  // see registrations still inline in server.ts.
  const publicEndpoints = [
    { method: 'get', path: '/api/search' },
    { method: 'get', path: '/api/reports/verify/:sealId' },
    { method: 'get', path: '/api/planning/dossier/verify/:sha256' },
    { method: 'get', path: '/api/layers/udz' },
    { method: 'get', path: '/api/context/weather' },
    { method: 'get', path: '/api/context/air-quality' },
    { method: 'post', path: '/api/support/tickets' },
    { method: 'get', path: '/api/invite/preview' },
  ];

  for (const ep of publicEndpoints) {
    const middlewareChain = extractRouteRegistration(ep.method, ep.path);
    assert.ok(
      middlewareChain !== null,
      `Public route ${ep.method.toUpperCase()} ${ep.path} must exist in server.ts`
    );
    const hasGuard = middlewareChain.includes('requireAuth(') || middlewareChain.includes('adminRequireRole(');
    assert.ok(
      !hasGuard,
      `Public route ${ep.method.toUpperCase()} ${ep.path} must not require authentication. Got middleware chain: ${middlewareChain.trim()}`
    );
  }
});

test('Public support ticket intake must remain guest-reachable and rate-limited', () => {
  const middlewareChain = extractRouteRegistration('post', '/api/support/tickets');
  assert.ok(middlewareChain !== null, 'Route POST /api/support/tickets must exist in server.ts');
  assert.ok(
    middlewareChain.includes('supportLimiter'),
    `POST /api/support/tickets must be guarded by supportLimiter. Got: ${middlewareChain.trim()}`
  );
  assert.ok(
    !middlewareChain.includes('requireAuth(') && !middlewareChain.includes('adminRequireRole('),
    `POST /api/support/tickets must remain guest-reachable. Got: ${middlewareChain.trim()}`
  );
});

test('SEC-008: POST /api/maps/session must not use VITE_GOOGLE_MAPS_* client keys on server', () => {
  const match = serverContent.match(/app\.post\(\s*['"]\/api\/maps\/session['"][\s\S]*?(?=app\.(?:get|post|put|delete|use)|$)/);
  assert.ok(match, 'POST /api/maps/session route block must exist in server.ts');
  const handlerBlock = match[0];
  assert.ok(
    !handlerBlock.includes('VITE_GOOGLE_MAPS_API_KEY'),
    'POST /api/maps/session must not use process.env.VITE_GOOGLE_MAPS_API_KEY'
  );
  assert.ok(
    !handlerBlock.includes('VITE_GOOGLE_MAPS_PLATFORM_KEY'),
    'POST /api/maps/session must not use process.env.VITE_GOOGLE_MAPS_PLATFORM_KEY'
  );
});

test('PBI-015: Administrative scheme ingestion must require adminRequireRole', () => {
  const middlewareChain = extractRouteRegistration('post', '/api/schemes/ingest');
  assert.ok(middlewareChain !== null, 'Route POST /api/schemes/ingest must exist in server.ts');
  assert.ok(
    middlewareChain.includes('adminRequireRole('),
    `POST /api/schemes/ingest must have adminRequireRole guard. Got: ${middlewareChain.trim()}`
  );
});

test('Express static route registrations in server.ts must be unique (no shadowed duplicate routes)', () => {
  const duplicates = findDuplicateStaticRoutes(serverContent, 'server.ts');
  assert.equal(
    duplicates.length,
    0,
    `Duplicate static Express route registrations found in server.ts:\n${duplicates
      .map((d) => `  - ${d.method} ${d.path} (lines ${d.lines.join(', ')})`)
      .join('\n')}`
  );
});

test('AST duplicate-route guard detects duplicate static app.<method> registrations with line numbers', () => {
  const sampleSource = [
    "app.post('/api/example', handlerA);",
    "app.get('/api/example', handlerB);",
    "app.get('trust proxy');",
    "app.post('/api/example', handlerC);",
  ].join('\n');

  const duplicates = findDuplicateStaticRoutes(sampleSource, 'sample-server.ts');
  assert.deepEqual(duplicates, [
    { method: 'POST', path: '/api/example', lines: [1, 4] },
  ]);
});

function getRouteMiddlewareArgs(
  sourceText: string,
  method: string,
  routePath: string,
): string[] | null {
  const sourceFile = ts.createSourceFile(
    'server.ts',
    sourceText,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  let matchedArgs: string[] | null = null;

  const visit = (node: ts.Node): void => {
    if (matchedArgs !== null) return;
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      ts.isIdentifier(node.expression.expression) &&
      node.expression.expression.text === 'app' &&
      node.expression.name.text === method &&
      node.arguments.length >= 2
    ) {
      const firstArg = node.arguments[0];
      if (
        (ts.isStringLiteral(firstArg) || ts.isNoSubstitutionTemplateLiteral(firstArg)) &&
        firstArg.text === routePath
      ) {
        matchedArgs = node.arguments.slice(1).map((arg) => arg.getText(sourceFile));
        return;
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return matchedArgs;
}

test('Tenant branding routes must apply rate limiting before authorization middleware (CodeQL js/missing-rate-limiting)', () => {
  const brandingRoutes = [
    { method: 'get', path: '/api/tenants/branding', authPrefix: 'requireAuth(' },
    { method: 'put', path: '/api/tenants/branding', authPrefix: 'adminRequireRole(' },
  ];

  for (const route of brandingRoutes) {
    const args = getRouteMiddlewareArgs(serverContent, route.method, route.path);
    assert.ok(args !== null, `Route ${route.method.toUpperCase()} ${route.path} must exist in server.ts`);

    const authIdx = args.findIndex((arg) => arg.startsWith(route.authPrefix));
    assert.ok(
      authIdx >= 0,
      `${route.method.toUpperCase()} ${route.path} must include ${route.authPrefix} middleware. Got: ${args.join(', ')}`
    );

    const limiterIdx = args.findIndex((arg) => /Limiter$/.test(arg));
    assert.ok(
      limiterIdx >= 0 && limiterIdx < authIdx,
      `${route.method.toUpperCase()} ${route.path} must apply a rate limiter before ${route.authPrefix} (limiterIdx=${limiterIdx}, authIdx=${authIdx}). Got: ${args.join(', ')}`
    );
  }
});

test('Global /api baseline limiter is mounted after /api CORS, before all /api routes, and skips /api/health', () => {
  assert.match(
    serverContent,
    /const\s+apiBaselineLimiter\s*=\s*rateLimit\s*\(/,
    'server.ts must define apiBaselineLimiter with express-rate-limit'
  );

  // Ensure apiBaselineLimiter defines a skip predicate for /health.
  const defStart = serverContent.indexOf('const apiBaselineLimiter = rateLimit(');
  assert.ok(defStart >= 0, 'apiBaselineLimiter definition must exist');
  const defSnippet = serverContent.slice(defStart, defStart + 800);
  assert.match(
    defSnippet,
    /skip\s*:\s*\([^)]*\)\s*=>[\s\S]*?['"]\/health['"]/,
    'apiBaselineLimiter must skip /api/health probes'
  );

  const corsIdx = serverContent.indexOf("app.use('/api', cors(");
  const baselineMountIdx = serverContent.indexOf("app.use('/api', apiBaselineLimiter)");
  assert.ok(corsIdx >= 0, "app.use('/api', cors(...)) must exist in server.ts");
  assert.ok(
    baselineMountIdx > corsIdx,
    "app.use('/api', apiBaselineLimiter) must be mounted immediately after /api CORS middleware"
  );

  // Verify the mount occurs before the first registered /api/* route handler.
  const firstApiRouteMatch = /app\.(?:get|post|put|patch|delete|all)\(\s*['"]\/api\//.exec(serverContent);
  assert.ok(firstApiRouteMatch, 'server.ts must register /api/* routes');
  assert.ok(
    baselineMountIdx < firstApiRouteMatch.index,
    "app.use('/api', apiBaselineLimiter) must be mounted before all /api/* route registrations"
  );
});

test('High-risk and previously misordered routes run rate limiters before auth middleware (CodeQL js/missing-rate-limiting)', () => {
  const preAuthRateLimitedRoutes = [
    // 4 high-risk routes reusing existing strict limiters
    { method: 'post', path: '/api/spatial-analyze', limiter: 'geminiLimiter', authPrefix: 'requireAuth(' },
    { method: 'post', path: '/api/admin/invite', limiter: 'adminWriteLimiter', authPrefix: 'adminRequireRole(' },
    { method: 'post', path: '/api/add-member', limiter: 'adminWriteLimiter', authPrefix: 'requireAuth(' },
    { method: 'post', path: '/api/user/permissions', limiter: 'adminWriteLimiter', authPrefix: 'requireAuth(' },
    // 11 reordered routes where limiter now runs before auth
    { method: 'post', path: '/api/admin/audit-log', limiter: 'adminWriteLimiter', authPrefix: 'requireAuth(' },
    { method: 'post', path: '/api/admin/invites', limiter: 'adminWriteLimiter', authPrefix: 'adminRequireRole(' },
    { method: 'get', path: '/api/admin/invites', limiter: 'adminWriteLimiter', authPrefix: 'adminRequireRole(' },
    { method: 'delete', path: '/api/admin/invites/:code', limiter: 'adminWriteLimiter', authPrefix: 'adminRequireRole(' },
    { method: 'post', path: '/api/admin/create-user', limiter: 'adminWriteLimiter', authPrefix: 'adminRequireRole(' },
    { method: 'post', path: '/api/admin/force-password-reset', limiter: 'adminWriteLimiter', authPrefix: 'adminRequireRole(' },
    { method: 'post', path: '/api/keys', limiter: 'adminWriteLimiter', authPrefix: 'requireAuth(' },
    { method: 'delete', path: '/api/keys/:id', limiter: 'adminWriteLimiter', authPrefix: 'requireAuth(' },
    { method: 'post', path: '/api/register-tenant', limiter: 'registerTenantLimiter', authPrefix: 'requireAuth(' },
    { method: 'post', path: '/api/provision-personal-workspace', limiter: 'registerTenantLimiter', authPrefix: 'requireAuth(' },
    { method: 'post', path: '/api/workspace/auto-provision', limiter: 'autoProvisionLimiter', authPrefix: 'requireAuth(' },
  ];

  for (const route of preAuthRateLimitedRoutes) {
    const args = getRouteMiddlewareArgs(serverContent, route.method, route.path);
    assert.ok(args !== null, `Route ${route.method.toUpperCase()} ${route.path} must exist in server.ts`);

    const limiterIdx = args.findIndex((arg) => arg === route.limiter);
    const authIdx = args.findIndex((arg) => arg.startsWith(route.authPrefix));
    assert.ok(
      limiterIdx >= 0,
      `${route.method.toUpperCase()} ${route.path} must mount ${route.limiter}. Got: ${args.join(', ')}`
    );
    assert.ok(
      authIdx >= 0,
      `${route.method.toUpperCase()} ${route.path} must mount ${route.authPrefix}. Got: ${args.join(', ')}`
    );
    assert.ok(
      limiterIdx < authIdx,
      `${route.method.toUpperCase()} ${route.path} must run ${route.limiter} before ${route.authPrefix} (limiterIdx=${limiterIdx}, authIdx=${authIdx}). Got: ${args.join(', ')}`
    );
  }

  // Global invariant: no Express route in server.ts may place a *Limiter after requireAuth() or adminRequireRole().
  const sourceFile = ts.createSourceFile('server.ts', serverContent, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const misordered: string[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      ts.isIdentifier(node.expression.expression) &&
      node.expression.expression.text === 'app' &&
      EXPRESS_HTTP_METHODS.has(node.expression.name.text) &&
      node.arguments.length >= 3
    ) {
      const firstArg = node.arguments[0];
      const routeLabel =
        ts.isStringLiteral(firstArg) || ts.isNoSubstitutionTemplateLiteral(firstArg)
          ? `${node.expression.name.text.toUpperCase()} ${firstArg.text}`
          : node.expression.name.text.toUpperCase();
      const args = node.arguments.slice(1).map((a) => a.getText(sourceFile));
      const authIdx = args.findIndex((a) => a.startsWith('requireAuth(') || a.startsWith('adminRequireRole('));
      const postAuthLimiter = args.findIndex((a, idx) => idx > authIdx && /Limiter$/.test(a));
      if (authIdx >= 0 && postAuthLimiter >= 0) {
        const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
        misordered.push(`${routeLabel} (line ${line}): ${args[postAuthLimiter]} after ${args[authIdx]}`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);

  assert.deepEqual(
    misordered,
    [],
    `Found routes with rate limiters registered after auth middleware:\n${misordered.join('\n')}`
  );
});

test('HTTP behavioral regression: /api baseline limiter returns 429, skips /api/health, and pre-auth route limiter blocks bursts before auth executes', async () => {
  const testApp = express();
  let authCalls = 0;

  const baselineLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 5,
    standardHeaders: true,
    legacyHeaders: false,
    skip: (req) => {
      const normalizedPath = req.path.replace(/\/+$/, '');
      return normalizedPath === '/health' || normalizedPath === '/api/health';
    },
    message: { success: false, error: 'Too many API requests, please try again later.', code: 'RATE_LIMITED' },
    validate: { trustProxy: false, forwardedHeader: false },
  });

  const strictRouteLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 2,
    message: { success: false, error: 'Too many admin write requests, try again later.', code: 'RATE_LIMITED' },
    validate: { trustProxy: false, forwardedHeader: false },
  });

  const spyRequireAuth: express.RequestHandler = (_req, res) => {
    authCalls += 1;
    res.status(401).json({ error: 'Unauthorized' });
  };

  testApp.use('/api', baselineLimiter);
  testApp.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });
  testApp.post('/api/admin/audit-log', strictRouteLimiter, spyRequireAuth, (_req, res) => {
    res.json({ ok: true });
  });
  testApp.post('/api/billing/webhook', (_req, res) => {
    res.json({ received: true });
  });

  const server = await new Promise<http.Server>((resolve) => {
    const s = testApp.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const address = server.address();
    assert.ok(address && typeof address === 'object', 'ephemeral server must bind to a port');
    const baseUrl = `http://127.0.0.1:${address.port}`;

    // 1. /api/health must never be throttled even beyond the baseline limit (max=5)
    for (let i = 0; i < 7; i++) {
      const res = await fetch(`${baseUrl}/api/health`);
      assert.equal(res.status, 200, `/api/health request #${i + 1} must bypass baseline limiter`);
    }

    // 2. Unauthenticated burst to a reordered route: first 2 reach auth (401), 3rd returns 429 before auth runs
    const r1 = await fetch(`${baseUrl}/api/admin/audit-log`, { method: 'POST' });
    const r2 = await fetch(`${baseUrl}/api/admin/audit-log`, { method: 'POST' });
    const r3 = await fetch(`${baseUrl}/api/admin/audit-log`, { method: 'POST' });
    assert.equal(r1.status, 401);
    assert.equal(r2.status, 401);
    assert.equal(r3.status, 429, '3rd request to reordered route must return 429 from route limiter');
    assert.equal(authCalls, 2, 'auth middleware must not execute once route limiter trips');

    // 3. Baseline limiter protects routes without a dedicated limiter (3 requests already consumed above: r1, r2, r3)
    const w1 = await fetch(`${baseUrl}/api/billing/webhook`, { method: 'POST' });
    const w2 = await fetch(`${baseUrl}/api/billing/webhook`, { method: 'POST' });
    const w3 = await fetch(`${baseUrl}/api/billing/webhook`, { method: 'POST' });
    assert.equal(w1.status, 200);
    assert.equal(w2.status, 200);
    assert.equal(w3.status, 429, 'exceeding /api baseline limit must return HTTP 429');

    // 4. Even after baseline limiter is tripped, /api/health must still return 200
    const healthAfterTrip = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthAfterTrip.status, 200, '/api/health must still return 200 after /api baseline limiter trips');
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
});



