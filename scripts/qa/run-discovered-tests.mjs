/**
 * ============================================================
 * FILE: scripts/qa/run-discovered-tests.mjs
 * PURPOSE:
 *   Deterministic test discovery runner for CI and local verification.
 *   Discovers tracked `src/**\/*.test.{ts,tsx}` and CI-safe
 *   `scripts/**\/*.test.{ts,mjs}` files via `git ls-files` and executes
 *   them with `tsx --test` so new test files cannot silently bypass CI.
 *
 * RESPONSIBILITIES:
 *   - Enumerate all tracked unit, route, domain, and regression test files
 *   - Include legacy-named CI test files previously wired in package.json
 *   - Exclude environment-bound tests only via an explicit, commented map
 *   - Execute the sorted test list with `tsx --test` and fail closed
 *
 * ARCHITECTURE ROLE:
 *   Invoked by `npm run test:discover` and `.github/workflows/ci.yml`
 *   (`jobs.validate`). Replaces manual test-file registration in CI while
 *   keeping focused npm scripts (`test:quality`, `test:health`, etc.) usable
 *   for local iteration.
 *
 * KEY ELEMENTS:
 *   - EXCLUDED_TESTS: explicit path -> reason map for stateless-CI exclusions
 *   - LEGACY_INCLUDED_TESTS: non-`*.test.*` CI-safe test scripts kept gated
 *   - discoverTestFiles(): deterministic, sorted file discovery
 *   - `--list`: prints discovered and excluded files without executing tests
 *
 * DEPENDENCIES:
 *   - node:child_process, node:fs, node:path, node:url (zero third-party deps)
 *   - git binary (tracked-file discovery) + local `tsx` binary
 *
 * DATA FLOW:
 *   Input:  git index (`git ls-files -z`) + CLI flags (`--list`)
 *   Output: TAP output from `tsx --test`; non-zero exit on any failure
 *
 * CHANGE NOTES:
 *   - 2026-12-21: created to close the 70-file CI test wiring gap and
 *     prevent future test files from bypassing CI.
 *
 * AI AGENT NOTES:
 *   - Never add a test to EXCLUDED_TESTS without a concrete, stateless-CI
 *     reason (live credentials, browser, external service, or runner flag).
 *   - New test files should follow `*.test.{ts,tsx,mjs}` so they are
 *     discovered automatically with zero config edits.
 * ============================================================
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * Pattern for tracked test files automatically discovered under `src/` and `scripts/`.
 *
 * Note on non-matching scripts under `scripts/`:
 * Environment-bound browser, Lighthouse, and live-deployment scripts do not use
 * the `*.test.{ts,tsx,mjs}` suffix and are intentionally excluded from stateless CI:
 *   - Lighthouse benchmarks (require headless Chrome + live dev/prod server):
 *     `scripts/qa/lighthouse-audit.mjs`, `scripts/qa/run-lighthouse-dual-benchmark.mjs`,
 *     `scripts/qa/test-lh-dev.mjs`, `scripts/test-lh-profile.mjs`
 *   - Live browser / deployment smoke checks (require live URL / credentials):
 *     `scripts/qa/verify-live-ui.mjs`, `scripts/qa/run-map-browser-qa.ts`,
 *     `scripts/smoke-test-deployment.ts`, `scripts/pmtiles-smoke-test.ts`
 *   - Legacy archived probes under `scripts/archive/`
 */
const SRC_TEST_PATTERN = /^src\/.*\.test\.(ts|tsx)$/;
const SCRIPTS_TEST_PATTERN = /^scripts\/.*\.test\.(ts|mjs)$/;

/**
 * Legacy-named CI-safe test scripts that were previously wired into `test:quality`
 * in `package.json` but do not match the `*.test.{ts,mjs}` naming convention.
 * Kept included so automated discovery is a strict superset of prior CI coverage.
 */
export const LEGACY_INCLUDED_TESTS = [
  'scripts/test-p0-security-fixes.ts',
  'scripts/test-p1-tenant-isolation.ts',
  'scripts/test-p2-spatial-analysis.ts',
  'scripts/test-planning-heritage.ts',
];

/**
 * Explicit exclusion list for files matching `*.test.{ts,tsx,mjs}` that cannot
 * run in stateless CI under `tsx --test`.
 *
 * Every entry MUST explain why it cannot run in stateless CI.
 */
export const EXCLUDED_TESTS = new Map([
  [
    'scripts/e2e/stripe-checkout-roundtrip.test.ts',
    'Live E2E Stripe checkout roundtrip requiring BASE_URL, Stripe API credentials, and a running server instance; cannot run in stateless CI.',
  ],
  [
    'scripts/fetchWithAuthRetry.test.ts',
    'Uses node:test mock.module() which requires Node --experimental-test-module-mocks (not supported by `tsx --test`) and fails to intercept `@/lib/firebase` through the tsx ESM alias loader on Node 22.',
  ],
  [
    'scripts/field/test_survey_pipeline.test.ts',
    'Requires GDAL/osgeo Python bindings (python3-gdal was removed from CI in #757) and integration infrastructure; cannot run in stateless CI.',
  ],
]);

/**
 * Discovers all tracked CI-safe test files in deterministic sorted order.
 *
 * @param {{ repoRoot?: string }} [options]
 * @returns {{ files: string[], excluded: Array<{ file: string, reason: string }> }}
 */
export function discoverTestFiles({ repoRoot = REPO_ROOT } = {}) {
  const raw = execFileSync('git', ['ls-files', '-z'], {
    cwd: repoRoot,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });

  const trackedFiles = raw.split('\0').filter(Boolean);
  const trackedSet = new Set(trackedFiles);

  const candidates = new Set();
  for (const file of trackedFiles) {
    if (SRC_TEST_PATTERN.test(file) || SCRIPTS_TEST_PATTERN.test(file)) {
      candidates.add(file);
    }
  }

  for (const legacyFile of LEGACY_INCLUDED_TESTS) {
    if (trackedSet.has(legacyFile)) {
      candidates.add(legacyFile);
    }
  }

  const files = [];
  const excluded = [];

  for (const file of [...candidates].sort()) {
    const reason = EXCLUDED_TESTS.get(file);
    if (reason) {
      excluded.push({ file, reason });
    } else {
      files.push(file);
    }
  }

  return { files, excluded };
}

function resolveTsxBinary(repoRoot) {
  const binName = process.platform === 'win32' ? 'tsx.cmd' : 'tsx';
  const localBin = resolve(repoRoot, 'node_modules', '.bin', binName);
  if (existsSync(localBin)) {
    return localBin;
  }
  return binName;
}

function main(argv = process.argv.slice(2)) {
  const listOnly = argv.includes('--list');
  const { files, excluded } = discoverTestFiles();

  if (files.length === 0) {
    console.error('FAIL - test discovery found 0 test files.');
    process.exit(1);
  }

  console.log(
    `Discovered ${files.length} CI-safe test file(s) (${excluded.length} excluded).`,
  );

  if (listOnly) {
    console.log('\nIncluded test files:');
    for (const file of files) {
      console.log(`  ${file}`);
    }
    console.log('\nExcluded test files:');
    for (const { file, reason } of excluded) {
      console.log(`  ${file} — ${reason}`);
    }
    process.exit(0);
  }

  const tsxBin = resolveTsxBinary(REPO_ROOT);
  const result = spawnSync(tsxBin, ['--test', ...files], {
    cwd: REPO_ROOT,
    stdio: 'inherit',
  });

  if (result.error) {
    console.error(`FAIL - unable to launch ${tsxBin}: ${result.error.message}`);
    process.exit(1);
  }

  if (result.signal) {
    console.error(`FAIL - test runner terminated by signal ${result.signal}`);
    process.exit(1);
  }

  process.exit(result.status ?? 1);
}

const isDirectRun =
  process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  main();
}
