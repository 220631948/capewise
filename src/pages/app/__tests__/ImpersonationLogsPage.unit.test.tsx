/**
 * ============================================================
 * FILE: src/pages/app/__tests__/ImpersonationLogsPage.unit.test.tsx
 * PURPOSE:
 *   Unit and source-contract tests for ImpersonationLogsPage, AppScreensExplorer,
 *   and POST /api/recompute-tiles verifying honest error states, zero fabricated
 *   audit rows, and server-side admin role enforcement.
 *
 * RESPONSIBILITIES:
 *   - Verify ImpersonationLogsPage contains no hardcoded fallback rows or personal emails
 *   - Verify ImpersonationLogsPage renders an explicit role="alert" error banner with Retry
 *   - Verify AppScreensExplorer no longer links to /app/verification or claims 14-service Esri telemetry
 *   - Verify POST /api/recompute-tiles requires admin role and returns 501 without setTimeout simulation
 *
 * ARCHITECTURE ROLE:
 *   Regression unit test suite discovered by npm run test:discover.
 *
 * KEY ELEMENTS:
 *   - ImpersonationLogsPage contract and DOM error-state checks
 *   - AppScreensExplorer contract check
 *   - server.ts /api/recompute-tiles contract check
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *
 * DATA FLOW:
 *   Input: Source files for ImpersonationLogsPage, AppScreensExplorer, server.ts, App.tsx
 *   Output: TAP test assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created to lock in removal of hardcoded audit fallback rows,
 *     honest error/retry UI, AppScreensExplorer repointing, and 501 recompute-tiles.
 *
 * AI AGENT NOTES:
 *   - Keep assertions free of any personal email literals.
 * ============================================================
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const REPO_ROOT = path.resolve(process.cwd());

function readFile(relPath: string): string {
  return fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
}

describe('ImpersonationLogsPage error handling and zero-fabrication contract', () => {
  it('contains no hardcoded fallback rows or gmail addresses and renders an error alert with Retry', () => {
    const src = readFile('src/pages/app/ImpersonationLogsPage.tsx');

    assert.strictEqual(src.includes("'log-1'"), false, 'ImpersonationLogsPage must not include hardcoded log-1 fallback');
    assert.strictEqual(src.includes("'log-2'"), false, 'ImpersonationLogsPage must not include hardcoded log-2 fallback');
    assert.strictEqual(src.includes('@gmail.com'), false, 'ImpersonationLogsPage must not embed personal email addresses');
    assert.ok(src.includes('setLogs([])'), 'catch block must clear logs instead of fabricating fallback rows');
    assert.ok(src.includes('setError('), 'catch block must set explicit error state');
    assert.ok(src.includes('role="alert"'), 'error state must render an accessible role="alert" banner');
    assert.ok(src.includes('<span>Retry</span>'), 'error banner must render a Retry action button');
  });
});

describe('AppScreensExplorer honest capability copy contract', () => {
  it('repoints the diagnostics card to /app/data-status and removes 14-service Esri REST telemetry claims', () => {
    const src = readFile('src/components/landing/AppScreensExplorer.tsx');

    assert.strictEqual(src.includes('"/app/verification"'), false, 'AppScreensExplorer must not route to /app/verification');
    assert.ok(src.includes('route: "/app/data-status"'), 'AppScreensExplorer diagnostics card must route to /app/data-status');
    assert.strictEqual(src.includes('14 Upstream GIS Services'), false, 'AppScreensExplorer must not claim 14 upstream GIS services');
    assert.strictEqual(src.includes('200 OK (34ms)'), false, 'AppScreensExplorer must not show fabricated latency telemetry');
  });
});

describe('App.tsx dev-flag route gating contract', () => {
  it('gates verification_lab routes behind isVerificationLabEnabled() before rendering or redirecting', () => {
    const src = readFile('src/App.tsx');

    assert.ok(
      src.includes("isVerificationLabEnabled"),
      'src/App.tsx must import and check isVerificationLabEnabled',
    );
    assert.ok(
      src.includes("route.devFlag === 'verification_lab' && !isVerificationLabEnabled()"),
      'renderManifestRouteElement must block verification_lab routes when dev flag is off',
    );
  });
});

describe('POST /api/recompute-tiles server contract', () => {
  it('enforces adminRequireRole and returns HTTP 501 without setTimeout simulation', () => {
    const serverSrc = readFile('server.ts');
    const start = serverSrc.indexOf("app.post('/api/recompute-tiles'");
    assert.ok(start !== -1, 'POST /api/recompute-tiles must exist in server.ts');
    const end = serverSrc.indexOf('\n  });', start);
    const block = serverSrc.slice(start, end + 6);

    assert.ok(
      block.includes("adminRequireRole(['tenant_admin', 'super_admin'])"),
      'POST /api/recompute-tiles must require tenant_admin or super_admin role',
    );
    assert.ok(
      block.includes('res.status(501)'),
      'POST /api/recompute-tiles must return HTTP 501 Not Implemented',
    );
    assert.strictEqual(
      block.includes('setTimeout'),
      false,
      'POST /api/recompute-tiles must not simulate tile recomputation with setTimeout',
    );
    assert.strictEqual(
      block.includes('TILE_RECOMPUTED'),
      false,
      'POST /api/recompute-tiles must not write simulated TILE_RECOMPUTED events',
    );
  });
});
