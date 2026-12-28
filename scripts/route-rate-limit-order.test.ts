/**
 * ============================================================
 * FILE: scripts/route-rate-limit-order.test.ts
 * PURPOSE:
 *   Static TypeScript AST regression guard verifying that server.ts mounts
 *   the centralized /api baseline rate limiter right after /api CORS and that
 *   every /api route mounts route-level rate limiters BEFORE requireAuth(),
 *   adminRequireRole(), or requireMapsMediaAuth() (CodeQL js/missing-rate-limiting).
 *
 * RESPONSIBILITIES:
 *   - Assert app.use('/api', apiBaselineLimiter) is mounted after /api CORS
 *     and before /api route registrations
 *   - Assert every authenticated /api route in server.ts mounts a *Limiter
 *     middleware before its authentication/authorization guard
 *   - Assert no /api route in server.ts mounts any *Limiter after an auth guard
 *   - Verify AST validator catches both missing and post-auth limiter regressions
 *
 * ARCHITECTURE ROLE:
 *   Executed alongside scripts/route-auth-parity.test.ts in npm run test:authz
 *   and auto-discovered by npm run test:discover in CI.
 *
 * KEY ELEMENTS:
 *   - auditApiRouteRateLimitOrder: TypeScript AST scanner for app.<method> calls
 *   - findBaselineLimiterMountOrder: verifies /api CORS -> apiBaselineLimiter ordering
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, typescript
 *
 * DATA FLOW:
 *   Input: server.ts source text
 *   Output: TAP assertions failing on any missing or post-auth rate limiter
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

const AUTH_MIDDLEWARE_RE = /^(?:requireAuth|adminRequireRole|requireMapsMediaAuth)\s*\(/;
const LIMITER_MIDDLEWARE_RE = /(?:^|\.)[A-Za-z0-9_]*Limiter\b/;

export interface RouteRateLimitAuditIssue {
  line: number;
  method: string;
  routePath: string;
  kind: 'limiter-after-auth' | 'auth-without-pre-auth-limiter';
  middlewares: string[];
}

export function auditApiRouteRateLimitOrder(
  sourceText: string,
  fileName = 'server.ts',
): RouteRateLimitAuditIssue[] {
  const sourceFile = ts.createSourceFile(
    fileName,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  const issues: RouteRateLimitAuditIssue[] = [];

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
      let routePath = '';
      if (ts.isStringLiteral(firstArg) || ts.isNoSubstitutionTemplateLiteral(firstArg)) {
        routePath = firstArg.text;
      } else if (ts.isArrayLiteralExpression(firstArg)) {
        routePath = firstArg.getText(sourceFile);
      }

      if (routePath.includes('/api')) {
        const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
        const method = node.expression.name.text.toUpperCase();
        // Exclude path arg (index 0) and final route handler (last arg)
        const middlewares = node.arguments
          .slice(1, -1)
          .map((arg) => arg.getText(sourceFile).replace(/\s+/g, ' ').trim());

        const authIndices = middlewares
          .map((mw, idx) => (AUTH_MIDDLEWARE_RE.test(mw) ? idx : -1))
          .filter((idx) => idx !== -1);
        const limiterIndices = middlewares
          .map((mw, idx) => (LIMITER_MIDDLEWARE_RE.test(mw) ? idx : -1))
          .filter((idx) => idx !== -1);

        if (authIndices.length > 0) {
          const firstAuthIdx = authIndices[0];
          const hasLimiterAfterAuth = limiterIndices.some((idx) => idx > firstAuthIdx);
          const hasLimiterBeforeAuth = limiterIndices.some((idx) => idx < firstAuthIdx);

          if (hasLimiterAfterAuth) {
            issues.push({
              line,
              method,
              routePath,
              kind: 'limiter-after-auth',
              middlewares,
            });
          } else if (!hasLimiterBeforeAuth) {
            issues.push({
              line,
              method,
              routePath,
              kind: 'auth-without-pre-auth-limiter',
              middlewares,
            });
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return issues;
}

test('server.ts mounts apiBaselineLimiter on /api right after /api CORS and before /api routes', () => {
  const sourceFile = ts.createSourceFile(
    'server.ts',
    serverContent,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );

  let corsLine = -1;
  let baselineLimiterLine = -1;
  let firstApiRouteLine = -1;

  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      ts.isIdentifier(node.expression.expression) &&
      node.expression.expression.text === 'app' &&
      node.arguments.length >= 2
    ) {
      const method = node.expression.name.text;
      const firstArg = node.arguments[0];
      const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;

      if (
        method === 'use' &&
        (ts.isStringLiteral(firstArg) || ts.isNoSubstitutionTemplateLiteral(firstArg)) &&
        firstArg.text === '/api'
      ) {
        const secondArgText = node.arguments[1].getText(sourceFile);
        if (secondArgText.startsWith('cors(') && corsLine === -1) {
          corsLine = line;
        }
        if (secondArgText === 'apiBaselineLimiter' && baselineLimiterLine === -1) {
          baselineLimiterLine = line;
        }
      }

      if (
        EXPRESS_HTTP_METHODS.has(method) &&
        (ts.isStringLiteral(firstArg) || ts.isNoSubstitutionTemplateLiteral(firstArg)) &&
        firstArg.text.startsWith('/api') &&
        firstApiRouteLine === -1
      ) {
        firstApiRouteLine = line;
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(sourceFile);

  assert.ok(corsLine > 0, 'app.use("/api", cors(...)) must exist in server.ts');
  assert.ok(
    baselineLimiterLine > 0,
    'app.use("/api", apiBaselineLimiter) must be mounted in server.ts',
  );
  assert.ok(
    baselineLimiterLine > corsLine,
    `apiBaselineLimiter (line ${baselineLimiterLine}) must run after /api CORS (line ${corsLine})`,
  );
  assert.ok(
    firstApiRouteLine > baselineLimiterLine,
    `apiBaselineLimiter (line ${baselineLimiterLine}) must run before first /api route (line ${firstApiRouteLine})`,
  );
});

test('Every authenticated /api route in server.ts mounts a rate limiter before requireAuth/adminRequireRole/requireMapsMediaAuth', () => {
  const issues = auditApiRouteRateLimitOrder(serverContent, 'server.ts');
  assert.equal(
    issues.length,
    0,
    `Found ${issues.length} /api route rate-limit ordering violation(s) in server.ts:\n${issues
      .map(
        (issue) =>
          `  - L${issue.line} ${issue.method} ${issue.routePath} [${issue.kind}]: (${issue.middlewares.join(', ')})`,
      )
      .join('\n')}`,
  );
});

test('Payment webhook routes mount webhookLimiter explicitly before handlers', () => {
  const sourceFile = ts.createSourceFile(
    'server.ts',
    serverContent,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  const webhookRoutes = new Set(['/api/billing/webhook', '/api/commercial/webhook/payment']);
  const matchedRoutes = new Map<string, string[]>();

  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      ts.isIdentifier(node.expression.expression) &&
      node.expression.expression.text === 'app' &&
      node.expression.name.text === 'post' &&
      node.arguments.length >= 2
    ) {
      const firstArg = node.arguments[0];
      if (
        (ts.isStringLiteral(firstArg) || ts.isNoSubstitutionTemplateLiteral(firstArg)) &&
        webhookRoutes.has(firstArg.text)
      ) {
        const middlewares = node.arguments
          .slice(1, -1)
          .map((arg) => arg.getText(sourceFile).replace(/\s+/g, ' ').trim());
        matchedRoutes.set(firstArg.text, middlewares);
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(sourceFile);

  for (const routePath of webhookRoutes) {
    const middlewares = matchedRoutes.get(routePath);
    assert.ok(middlewares, `POST ${routePath} route registration must exist in server.ts`);
    assert.ok(
      middlewares.includes('webhookLimiter'),
      `POST ${routePath} must mount webhookLimiter before its handler (found middlewares: [${middlewares.join(', ')}])`,
    );
  }
});

test('AST rate-limit order guard detects post-auth limiters and missing pre-auth limiters', () => {
  const sampleSource = [
    "app.post('/api/good', adminWriteLimiter, adminRequireRole(['super_admin']), handler);",
    "app.post('/api/bad-order', requireAuth(), adminWriteLimiter, handler);",
    "app.post('/api/missing-limiter', requireAuth(), handler);",
    "app.get('/api/public-ok', handler);",
  ].join('\n');

  const issues = auditApiRouteRateLimitOrder(sampleSource, 'sample-server.ts');
  assert.deepEqual(
    issues.map((i) => ({ line: i.line, routePath: i.routePath, kind: i.kind })),
    [
      { line: 2, routePath: '/api/bad-order', kind: 'limiter-after-auth' },
      { line: 3, routePath: '/api/missing-limiter', kind: 'auth-without-pre-auth-limiter' },
    ],
  );
});
