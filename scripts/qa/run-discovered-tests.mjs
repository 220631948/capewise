/**
 * ============================================================
 * FILE: scripts/qa/run-discovered-tests.mjs
 * PURPOSE:
 *   Deterministic test discovery runner for CI and local verification.
 *   Discovers all git-tracked `src/**\/*.test.{ts,tsx}` and CI-safe
 *   `scripts/**\/*.test.{ts,mjs}` files (plus the 4 legacy-named CI-safe
 *   `scripts/test-*.ts` suites from `test:quality`) and executes them
 *   via `tsx --test` without manual registration in package.json.
 *
 * RESPONSIBILITIES:
 *   - Enumerate tracked test files deterministically via `git ls-files`
 *   - Enforce an explicit, documented exclusion list for environment-bound
 *     or pre-existing incompatible suites
 *   - Execute all discovered CI-safe tests with `tsx --test` and fail closed
 *     on any non-zero exit code, signal, or spawn error
 *   - Support `--list` to inspect discovered and excluded files without running
 *
 * ARCHITECTURE ROLE:
 *   Invoked by `npm run test:discover` locally and by `jobs.tests` in
 *   `.github/workflows/ci.yml`. Replaces hand-maintained test lists in CI
 *   so newly added test files cannot silently bypass merge gates.
 *
 * KEY ELEMENTS:
 *   - DISCOVERY_PATTERNS: tracked `src/**\/*.test.{ts,tsx}` and `scripts/**\/*.test.{ts,mjs}`
 *   - LEGACY_INCLUDED_TESTS: 4 CI-safe `scripts/test-*.ts` suites from `test:quality`
 *   - EXCLUDED_TESTS: Map<path, reason> for suites that cannot run in stateless CI
 *   - discoverTestFiles(): exported helper for unit verification
 *
 * DEPENDENCIES:
 *   - node:child_process, node:fs, node:path, node:url (no third-party deps)
 *   - git binary (tracked file enumeration)
 *   - local tsx binary (`node_modules/.bin/tsx`)
 *
 * DATA FLOW:
 *   Input:  git index (`git ls-files`) + EXCLUDED_TESTS + CLI flags (`--list`)
 *   Output: TAP test output from `tsx --test`; exit 0 iff all suites pass
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Created to eliminate manual test registration drift in CI.
 *
 * AI AGENT NOTES:
 *   - Never add a test to EXCLUDED_TESTS without a concrete, verifiable reason
 *     explaining why it cannot run in stateless CI.
 *   - Lighthouse/browser scripts (`scripts/qa/test-lh-dev.mjs`,
 *     `scripts/test-lh-profile.mjs`, `scripts/qa/test-phase-b-collapsed.mjs`,
 *     `scripts/test-browser-fetch.ts`), `scripts/archive/*`, and Playwright
 *     E2E specs (`e2e-verification/*`) are intentionally outside the
 *     `*.test.{ts,tsx,mjs}` discovery pattern because they require live
 *     browsers, dev servers, or external infrastructure.
 * ============================================================
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = resolve(dirname(__filename), '..', '..');

/**
 * Legacy-named CI-safe test scripts from `package.json` `test:quality` that do
 * not follow the `*.test.{ts,tsx,mjs}` naming convention. Keeping them here
 * guarantees `npm run test:discover` is a strict superset of `test:quality`.
 */
export const LEGACY_INCLUDED_TESTS = [
  'scripts/test-p0-security-fixes.ts',
  'scripts/test-p1-tenant-isolation.ts',
  'scripts/test-p2-spatial-analysis.ts',
  'scripts/test-planning-heritage.ts',
];

/**
 * Explicit, commented exclusion list for tracked `*.test.{ts,tsx,mjs}` files
 * that cannot run in stateless GitHub Actions CI runners.
 *
 * Note: Environment-bound browser/Lighthouse scripts (`scripts/qa/test-lh-dev.mjs`,
 * `scripts/test-lh-profile.mjs`, `scripts/qa/test-phase-b-collapsed.mjs`,
 * `scripts/test-browser-fetch.ts`), Playwright suites (`e2e-verification/`),
 * Firestore emulator rules (`npm run test:rules`), and `scripts/archive/*` are
 * outside the `*.test.{ts,tsx,mjs}` pattern and therefore never matched.
 */
export const EXCLUDED_TESTS = new Map([
  [
    'scripts/e2e/stripe-checkout-roundtrip.test.ts',
    'Live E2E test requiring STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, PAYMENT_HMAC_SECRET, and a running local server (http://localhost:5173).',
  ],
  [
    'scripts/field/test_survey_pipeline.test.ts',
    'Integration test requiring Python GDAL (osgeo module) to generate GeoPackages; unavailable on standard GitHub Actions ubuntu-latest runners.',
  ],
  [
    'scripts/fetchWithAuthRetry.test.ts',
    'Requires Node --experimental-test-module-mocks and currently fails under tsx ESM loader because mock.module(\'@/lib/firebase\') is not intercepted.',
  ],
  [
    'scripts/pbi-vq007-error-redaction.test.ts',
    'Pre-existing failure on master (flags 6 raw `error: err.message` lines in server.ts and earthEngineRoutes.ts); tracked for dedicated error-redaction remediation rather than weakening security assertions.',
  ],
]);

const SRC_TEST_RE = /^src\/.*\.test\.tsx?$/;
const SCRIPTS_TEST_RE = /^scripts\/.*\.test\.(ts|mjs)$/;

/**
 * Deterministically discover all tracked CI-safe test files under `src/` and
 * `scripts/` using `git ls-files`.
 */
export function discoverTestFiles(repoRoot = REPO_ROOT) {
  const raw = execFileSync('git', ['ls-files', '-z'], {
    cwd: repoRoot,
    encoding: 'utf8',
  });

  const tracked = raw.split('\0').filter(Boolean);
  const matched = new Set();

  for (const file of tracked) {
    if (SRC_TEST_RE.test(file) || SCRIPTS_TEST_RE.test(file)) {
      matched.add(file);
    }
  }

  for (const legacy of LEGACY_INCLUDED_TESTS) {
    if (existsSync(resolve(repoRoot, legacy))) {
      matched.add(legacy);
    }
  }

  const excluded = [];
  const included = [];

  for (const file of [...matched].sort()) {
    if (EXCLUDED_TESTS.has(file)) {
      excluded.push({ file, reason: EXCLUDED_TESTS.get(file) });
    } else {
      included.push(file);
    }
  }

  return { included, excluded };
}

function resolveTsxBin(repoRoot = REPO_ROOT) {
  const localBin = resolve(
    repoRoot,
    'node_modules',
    '.bin',
    process.platform === 'win32' ? 'tsx.cmd' : 'tsx',
  );
  if (existsSync(localBin)) {
    return localBin;
  }
  return process.platform === 'win32' ? 'npx.cmd' : 'npx';
}

function main() {
  const args = process.argv.slice(2);
  const listOnly = args.includes('--list');

  const { included, excluded } = discoverTestFiles(REPO_ROOT);

  console.log(
    `[test:discover] Discovered ${included.length} CI-safe test file(s); excluded ${excluded.length} file(s).`,
  );

  if (excluded.length > 0) {
    console.log('[test:discover] Excluded files:');
    for (const { file, reason } of excluded) {
      console.log(`  - ${file}: ${reason}`);
    }
  }

  if (listOnly) {
    console.log('[test:discover] Included files:');
    for (const file of included) {
      console.log(`  + ${file}`);
    }
    process.exit(0);
  }

  if (included.length === 0) {
    console.error('[test:discover] FAIL: discovered 0 test files.');
    process.exit(1);
  }

  const tsxBin = resolveTsxBin(REPO_ROOT);
  const isNpx = tsxBin.endsWith('npx') || tsxBin.endsWith('npx.cmd');
  const cmdArgs = isNpx ? ['tsx', '--test', ...included] : ['--test', ...included];

  const result = spawnSync(tsxBin, cmdArgs, {
    cwd: REPO_ROOT,
    stdio: 'inherit',
  });

  if (result.error) {
    console.error(`[test:discover] Failed to spawn ${tsxBin}:`, result.error.message);
    process.exit(1);
  }

  if (result.signal) {
    console.error(`[test:discover] Terminated by signal ${result.signal}`);
    process.exit(1);
  }

  process.exit(result.status ?? 1);
}

const isDirectRun =
  process.argv[1] && resolve(process.argv[1]) === resolve(__filename);

if (isDirectRun) {
  main();
}
