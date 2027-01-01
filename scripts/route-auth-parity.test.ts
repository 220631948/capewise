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
import path from 'node:path';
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
    { method: 'post', path: '/api/schemes/reconcile' },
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
    { method: 'post', path: '/api/reports/verify/artifact' },
    { method: 'get', path: '/api/planning/dossier/verify/:sha256' },
    { method: 'get', path: '/api/layers/udz' },
    { method: 'get', path: '/api/context/weather' },
    { method: 'get', path: '/api/context/air-quality' },
    { method: 'post', path: '/api/support/tickets' },
    { method: 'get', path: '/api/invite/preview' },
    { method: 'get', path: '/api/planning/heritage/:parcelId' },
    { method: 'get', path: '/api/planning/heritage' },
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

test('Public heritage screening routes must remain guest-reachable under planningLimiter while statutory dossiers stay authenticated', () => {
  for (const routePath of ['/api/planning/heritage/:parcelId', '/api/planning/heritage']) {
    const middlewareChain = extractRouteRegistration('get', routePath);
    assert.ok(middlewareChain !== null, `Route GET ${routePath} must exist in server.ts`);
    assert.ok(
      middlewareChain.includes('planningLimiter'),
      `GET ${routePath} must be guarded by planningLimiter. Got: ${middlewareChain.trim()}`
    );
    assert.ok(
      !middlewareChain.includes('requireAuth(') && !middlewareChain.includes('adminRequireRole('),
      `GET ${routePath} must remain guest-reachable. Got: ${middlewareChain.trim()}`
    );
  }

  for (const ep of [
    { method: 'get', path: '/api/projects/:projectId/statutory-dossiers' },
    { method: 'get', path: '/api/projects/:projectId/statutory-dossiers/:dossierId' },
    { method: 'post', path: '/api/projects/:projectId/statutory-dossiers' },
  ]) {
    const middlewareChain = extractRouteRegistration(ep.method, ep.path);
    assert.ok(middlewareChain !== null, `Route ${ep.method.toUpperCase()} ${ep.path} must exist in server.ts`);
    assert.ok(
      middlewareChain.includes('requireAuth('),
      `${ep.method.toUpperCase()} ${ep.path} must require authentication. Got: ${middlewareChain.trim()}`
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

test('Admin invite and force-password-reset routes must apply rate limiting before authorization middleware (CodeQL js/missing-rate-limiting)', () => {
  const adminRoutes = [
    { method: 'post', path: '/api/admin/invite', authPrefix: 'adminRequireRole(' },
    { method: 'post', path: '/api/admin/force-password-reset', authPrefix: 'adminRequireRole(' },
  ];

  for (const route of adminRoutes) {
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



