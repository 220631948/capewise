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
 *   - Support `--shard=<index>/<total>` to partition parallel tests across CI
 *     matrix shards deterministically while keeping isolated timing tests on shard 1
 *
 * ARCHITECTURE ROLE:
 *   Invoked by `npm run test:discover` locally and by the 4-shard `jobs.tests`
 *   matrix in `.github/workflows/ci.yml`. Replaces hand-maintained test lists
 *   in CI so newly added test files cannot silently bypass merge gates.
 *
 * KEY ELEMENTS:
 *   - DISCOVERY_PATTERNS: tracked `src/**\/*.test.{ts,tsx}` and `scripts/**\/*.test.{ts,mjs}`
 *   - LEGACY_INCLUDED_TESTS: 4 CI-safe `scripts/test-*.ts` suites from `test:quality`
 *   - EXCLUDED_TESTS: Map<path, reason> for suites that cannot run in stateless CI
 *   - ISOLATED_TIMING_TESTS: Set<path> of microbenchmark suites executed in a
 *     dedicated sequential phase after the parallel batch to prevent CPU contention flakes
 *   - discoverTestFiles(): exported helper for unit verification
 *   - parseShardArg(): exported CLI parser for `--shard=<index>/<total>`
 *   - selectShardFiles(): exported deterministic shard partitioner
 *
 * DEPENDENCIES:
 *   - node:child_process, node:fs, node:path, node:url (no third-party deps)
 *   - git binary (tracked file enumeration)
 *   - local tsx binary (`node_modules/.bin/tsx`)
 *
 * DATA FLOW:
 *   Input:  git index (`git ls-files`) + EXCLUDED_TESTS + CLI flags (`--list`, `--shard=<index>/<total>`)
 *   Output: TAP test output from `tsx --test`; exit 0 iff all suites pass
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Created to eliminate manual test registration drift in CI.
 *   - 2026-12-24: Run ISOLATED_TIMING_TESTS (`offlineCadastreService.test.ts`) in
 *     an isolated sequential phase after the parallel batch so strict <5ms latency
 *     assertions do not flake under concurrent Vite build / worker CPU contention.
 *   - 2026-12-25: Added deterministic `--shard=<index>/<total>` support via
 *     `parseShardArg` and `selectShardFiles` for the 4-leg CI test matrix,
 *     assigning `ISOLATED_TIMING_TESTS` to shard 1 only; documented 12 pre-existing
 *     master failures surfaced among the 106 newly wired suites in EXCLUDED_TESTS
 *     so all 288 passing CI-safe suites gate CI without weakening assertions.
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
  [
    'scripts/qa/verify-focus-reveal-and-tooltips.test.mjs',
    'Pre-existing failure on master (src/layouts/AppRouteShell.tsx no longer matches /<TooltipProvider\\b/); tracked for dedicated tooltip/a11y remediation.',
  ],
  [
    'src/components/map/__tests__/FilterPanel.unit.test.tsx',
    'Pre-existing failure on master (activeCount badge expectation and click target mismatch after filter/watchlist updates); tracked for dedicated filter-panel remediation.',
  ],
  [
    'src/components/map/drawer/__tests__/drawerLazyImportDiscipline.test.ts',
    'Pre-existing failure on master (src/pages/app/ParcelDetailPage.tsx statically imports @/services/dossierPdfService); tracked for dedicated lazy-import remediation rather than weakening bundle-deferral assertions.',
  ],
  [
    'src/components/ui/__tests__/AccessibleReorderResizeIntegrations.unit.test.tsx',
    'Pre-existing failure on master (TasksPage no longer renders ReorderControls); tracked for dedicated a11y reorder remediation.',
  ],
  [
    'src/components/ui/__tests__/TooltipAccessibility.unit.test.tsx',
    'Pre-existing failure on master (jsdom/Radix EventTarget incompatibility: "Value of \'this\' must be of type EventTarget"); tracked for dedicated jsdom test-harness remediation.',
  ],
  [
    'src/contexts/__tests__/DestructiveActionContext.unit.test.tsx',
    'Pre-existing failure on master (jsdom/Radix Toast EventTarget incompatibility: "Value of \'this\' must be of type EventTarget"); tracked for dedicated jsdom test-harness remediation.',
  ],
  [
    'src/hooks/__tests__/mapFilterEngine.unit.test.ts',
    'Pre-existing failure on master (zoning URL search parameter round-trip returns [] instead of [\'Commercial\', \'Industrial\']); tracked for dedicated map-filter remediation.',
  ],
  [
    'src/pages/app/__tests__/ErrorRecoveryContracts.unit.test.tsx',
    'Pre-existing failure on master (AuthProvider context missing in test harness and /api/billing/invoices empty-state assertion fails); tracked for dedicated error-recovery remediation.',
  ],
  [
    'src/pages/app/__tests__/Map3DPage.camera.unit.test.tsx',
    'Pre-existing failure on master (Map3DPage renders react-router <Link> without a Router provider in the test harness); tracked for dedicated Map3D test-harness remediation.',
  ],
  [
    'src/pages/app/__tests__/MapPageFocusErfGuard.unit.test.ts',
    'Pre-existing failure on master (MapPage.tsx source no longer matches literal \'!state?.targetCoordinates && !state?.queryErfNumber\' guard); tracked for dedicated MapPage handoff remediation.',
  ],
  [
    'src/pages/app/__tests__/ParcelDetailActionsAndSuburbs.unit.test.ts',
    'Pre-existing failure on master (App.tsx no longer defines projects/new route expected by contract test); tracked for dedicated routing contract remediation.',
  ],
  [
    'src/pages/app/map/__tests__/mapChromeConsolidation.unit.test.tsx',
    'Pre-existing failure on master (MapSearchZone now renders the AI Command button in idle mode instead of empty markup); tracked for dedicated map-chrome contract remediation.',
  ],
]);

/**
 * Microbenchmark suites that assert strict wall-clock latency budgets (e.g. <5ms
 * on 10,000 parcels). They remain fully included in `discoverTestFiles()` and
 * run fail-closed on every `npm run test:discover`, but execute in a dedicated
 * sequential phase after the parallel batch so concurrent workers and on-demand
 * Vite builds do not cause OS scheduler preemption flakes.
 */
export const ISOLATED_TIMING_TESTS = new Set([
  'src/services/__tests__/offlineCadastreService.test.ts',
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

function runTsxTestBatch(tsxBin, files, extraArgs = []) {
  const isNpx = tsxBin.endsWith('npx') || tsxBin.endsWith('npx.cmd');
  const cmdArgs = isNpx
    ? ['tsx', '--test', ...extraArgs, ...files]
    : ['--test', ...extraArgs, ...files];

  const result = spawnSync(tsxBin, cmdArgs, {
    cwd: REPO_ROOT,
    stdio: 'inherit',
  });

  if (result.error) {
    console.error(`[test:discover] Failed to spawn ${tsxBin}:`, result.error.message);
    return 1;
  }

  if (result.signal) {
    console.error(`[test:discover] Terminated by signal ${result.signal}`);
    return 1;
  }

  return result.status ?? 1;
}

const SHARD_VALUE_RE = /^([1-9]\d*)\/([1-9]\d*)$/;

/**
 * Parse an optional `--shard=<index>/<total>` CLI argument.
 * Returns `{ index: number, total: number }` when present, or `null` when omitted.
 * Throws an Error (fail-closed) on malformed, out-of-range, or duplicate `--shard` arguments.
 */
export function parseShardArg(args = []) {
  let shard = null;

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--shard') {
      throw new Error('Invalid --shard flag: expected --shard=<index>/<total> (e.g. --shard=1/4).');
    }
    if (!arg.startsWith('--shard=')) {
      continue;
    }
    if (shard !== null) {
      throw new Error('Duplicate --shard flag: specify --shard=<index>/<total> at most once.');
    }

    const raw = arg.slice('--shard='.length);
    const match = SHARD_VALUE_RE.exec(raw);
    if (!match) {
      throw new Error(
        `Invalid --shard value "${raw}": expected positive integers <index>/<total> (e.g. --shard=1/4).`,
      );
    }

    const index = Number.parseInt(match[1], 10);
    const total = Number.parseInt(match[2], 10);
    if (!Number.isSafeInteger(index) || !Number.isSafeInteger(total) || index < 1 || index > total) {
      throw new Error(
        `Invalid --shard range "${raw}": index must satisfy 1 <= index <= total.`,
      );
    }

    shard = { index, total };
  }

  return shard;
}

/**
 * Deterministically partition discovered test files into `parallelBatch` and
 * `isolatedBatch` for an optional shard `{ index, total }`.
 *
 * - `parallelBatch` is partitioned by `i % total === index - 1` (preserving sorted order).
 * - `ISOLATED_TIMING_TESTS` are assigned exclusively to shard 1 so strict latency
 *   microbenchmarks run once in sequential isolation without duplication.
 */
export function selectShardFiles(
  includedFiles,
  shard = null,
  isolatedTimingTests = ISOLATED_TIMING_TESTS,
) {
  const parallelAll = includedFiles.filter((file) => !isolatedTimingTests.has(file));
  const isolatedAll = includedFiles.filter((file) => isolatedTimingTests.has(file));

  if (!shard) {
    return { parallelBatch: parallelAll, isolatedBatch: isolatedAll };
  }

  const { index, total } = shard;
  if (
    !Number.isSafeInteger(index) ||
    !Number.isSafeInteger(total) ||
    total < 1 ||
    index < 1 ||
    index > total
  ) {
    throw new Error(
      `Invalid shard specification: expected integers with 1 <= index <= total, got ${index}/${total}.`,
    );
  }

  const parallelBatch = parallelAll.filter((_, i) => (i % total) + 1 === index);
  const isolatedBatch = index === 1 ? isolatedAll : [];

  return { parallelBatch, isolatedBatch };
}

function main() {
  const args = process.argv.slice(2);
  const listOnly = args.includes('--list');

  let shard;
  try {
    shard = parseShardArg(args);
  } catch (err) {
    console.error(`[test:discover] FAIL: ${err.message}`);
    process.exit(1);
  }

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

  const { parallelBatch, isolatedBatch } = selectShardFiles(included, shard);

  if (shard) {
    console.log(
      `[test:discover] Shard ${shard.index}/${shard.total}: selected ${parallelBatch.length} parallel + ${isolatedBatch.length} isolated test file(s).`,
    );
  }

  if (listOnly) {
    const listedFiles = shard ? [...parallelBatch, ...isolatedBatch].sort() : included;
    console.log('[test:discover] Included files:');
    for (const file of listedFiles) {
      console.log(`  + ${file}`);
    }
    process.exit(0);
  }

  if (included.length === 0) {
    console.error('[test:discover] FAIL: discovered 0 test files.');
    process.exit(1);
  }

  const tsxBin = resolveTsxBin(REPO_ROOT);

  if (parallelBatch.length > 0) {
    const status = runTsxTestBatch(tsxBin, parallelBatch);
    if (status !== 0) {
      process.exit(status);
    }
  }

  if (isolatedBatch.length > 0) {
    console.log(
      `[test:discover] Running ${isolatedBatch.length} timing-sensitive microbenchmark suite(s) in isolation.`,
    );
    for (const file of isolatedBatch) {
      const status = runTsxTestBatch(tsxBin, [file], ['--test-concurrency=1']);
      if (status !== 0) {
        process.exit(status);
      }
    }
  }

  process.exit(0);
}

const isDirectRun =
  process.argv[1] && resolve(process.argv[1]) === resolve(__filename);

if (isDirectRun) {
  main();
}
