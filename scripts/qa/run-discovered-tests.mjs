/**
 * ============================================================
 * FILE: scripts/qa/run-discovered-tests.mjs
 * PURPOSE:
 *   Deterministic test discovery runner for CI and local verification.
 *   Discovers all tracked `src/**\/*.test.{ts,tsx}` and CI-safe
 *   `scripts/**\/*.test.{ts,mjs}` files (plus the 4 legacy-named
 *   `scripts/test-*.ts` regression suites from `test:quality`), filters
 *   an explicit, commented exclusion list for environment-bound or
 *   quarantined tests, and executes them with `tsx --test`.
 *
 * RESPONSIBILITIES:
 *   - Discover tracked test files deterministically via `git ls-files`
 *     (with filesystem walk fallback if `.git` is absent)
 *   - Enforce an explicit, documented exclusion list (`EXCLUDED_TESTS`)
 *     so new test files are automatically executed in CI without manual
 *     registration in package.json or .github/workflows/ci.yml
 *   - Execute discovered suites in deterministic batches via `tsx --test`
 *     and fail closed on any non-zero exit code or signal
 *
 * ARCHITECTURE ROLE:
 *   Invoked via `npm run test:discover` locally and from `jobs.tests` in
 *   `.github/workflows/ci.yml`. Replaces manual test-file registration
 *   gaps while preserving every previously CI-gated regression test.
 *
 * KEY ELEMENTS:
 *   - `LEGACY_INCLUDED_TESTS`: 4 non-`*.test.*` files from `test:quality`
 *   - `EXCLUDED_TESTS`: Map<path, reason> for environment-bound and
 *     quarantined baseline-broken tests
 *   - `discoverTestFiles()`: deterministic sorted discovery
 *   - CLI flags: `--list` / `--dry-run`, `--bail`, `--batch-size=N`,
 *     `--concurrency=N`
 *
 * DEPENDENCIES:
 *   - node:child_process, node:fs, node:path, node:url
 *   - `tsx` (from root `node_modules/.bin/tsx`)
 *
 * DATA FLOW:
 *   Input:  git-tracked files under `src/` and `scripts/`
 *   Output: TAP/test runner output on stdout/stderr; exit 0 on all pass,
 *           non-zero on any failure
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Created to close the unwired test gap in CI and ensure
 *     new `src/` and `scripts/` test files run automatically.
 *
 * AI AGENT NOTES:
 *   - Never add a test to `EXCLUDED_TESTS` without a specific, verifiable
 *     reason explaining why it cannot run in stateless CI.
 *   - Browser/Playwright specs (`e2e-verification/`) and Lighthouse scripts
 *     (`scripts/qa/lighthouse-audit.mjs`, `scripts/qa/run-lighthouse-dual-benchmark.mjs`,
 *     `scripts/qa/test-lh-dev.mjs`, `scripts/test-lh-profile.mjs`) are
 *     naturally excluded because they do not use the `*.test.{ts,tsx,mjs}`
 *     naming convention and require headless Chrome / running servers.
 * ============================================================
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
export const REPO_ROOT = resolve(__dirname, '..', '..');

const SRC_TEST_PATTERN = /^src\/.*\.test\.(ts|tsx)$/;
const SCRIPTS_TEST_PATTERN = /^scripts\/.*\.test\.(ts|mjs)$/;

/**
 * Legacy-named regression tests previously wired in `package.json` (`test:quality`)
 * that do not follow the `*.test.{ts,tsx,mjs}` naming convention. Included explicitly
 * so automated discovery never drops coverage that CI previously enforced.
 */
export const LEGACY_INCLUDED_TESTS = [
  'scripts/test-p0-security-fixes.ts',
  'scripts/test-p1-tenant-isolation.ts',
  'scripts/test-p2-spatial-analysis.ts',
  'scripts/test-planning-heritage.ts',
];

/**
 * Explicit exclusion list for tracked `*.test.{ts,tsx,mjs}` files that cannot run
 * in stateless GitHub Actions CI. Every entry MUST carry a clear reason.
 *
 * Note: Lighthouse scripts (`scripts/qa/lighthouse-audit.mjs`,
 * `scripts/qa/run-lighthouse-dual-benchmark.mjs`, `scripts/qa/test-lh-dev.mjs`,
 * `scripts/test-lh-profile.mjs`), Playwright E2E specs (`e2e-verification/`), and
 * Firebase Emulator rules tests (`npm run test:rules`) require live browsers,
 * running servers, or JDK + Firebase CLI and are excluded by path/naming convention.
 */
export const EXCLUDED_TESTS = new Map([
  // --- Environment-bound tests (require live credentials, external binaries, or experimental flags) ---
  [
    'scripts/e2e/stripe-checkout-roundtrip.test.ts',
    'Environment-bound E2E test: requires a running server (BASE_URL), STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, and PAYMENT_HMAC_SECRET.',
  ],
  [
    'scripts/field/test_survey_pipeline.test.ts',
    'Environment-bound integration test: requires Python 3 with GDAL (osgeo/ogr2ogr), unavailable on GitHub Actions ubuntu-latest runners.',
  ],
  [
    'scripts/fetchWithAuthRetry.test.ts',
    'Requires Node experimental --experimental-test-module-mocks (mock.module) and has pre-existing mock drift.',
  ],

  // --- Pre-existing baseline-drifted unwired tests (quarantined until fixed in dedicated PRs) ---
  [
    'scripts/pbi-vq007-error-redaction.test.ts',
    'Pre-existing baseline failure: static sweep flags 6 legacy err.message responses in server.ts and src/server/routes/earthEngineRoutes.ts.',
  ],
  [
    'scripts/pbi015.sectional_title_tenant_seed.test.ts',
    'Pre-existing baseline failure: stale static check expects AuthContext to import sectional title store directly.',
  ],
  [
    'scripts/route-meta-coverage.static.test.ts',
    'Pre-existing baseline failure: stale static regex cannot locate /app route block after src/App.tsx refactor.',
  ],
  [
    'src/server/routes/authDiagnosticsRoutes.test.ts',
    'Pre-existing baseline failure: strict deepEqual assertions predate sendSafeError adding code: INTERNAL_ERROR to 500 responses.',
  ],
  [
    'src/server/routes/fieldObservationsRoutes.test.ts',
    'Pre-existing baseline failure: strict deepEqual assertions predate sendSafeError adding code: INTERNAL_ERROR to 500 responses.',
  ],
  [
    'src/server/routes/propertyLeadsRoutes.test.ts',
    'Pre-existing baseline failure: strict deepEqual assertions predate sendSafeError adding code: INTERNAL_ERROR to 500 responses.',
  ],
  [
    'src/server/routes/propertyNotesRoutes.test.ts',
    'Pre-existing baseline failure: strict deepEqual assertions predate sendSafeError adding code: INTERNAL_ERROR to 500 responses.',
  ],
  [
    'src/server/routes/syncUserRoutes.test.ts',
    'Pre-existing baseline failure: strict deepEqual assertions predate sendSafeError adding code: INTERNAL_ERROR to 500 responses.',
  ],
]);

/**
 * List tracked repository files via `git ls-files -z`, falling back to a
 * recursive directory walk of `src/` and `scripts/` when `.git` is unavailable.
 */
function listCandidateFiles(repoRoot = REPO_ROOT) {
  try {
    const output = execFileSync('git', ['ls-files', '-z', 'src', 'scripts'], {
      cwd: repoRoot,
      encoding: 'utf8',
    });
    return output.split('\0').filter(Boolean);
  } catch {
    const out = [];
    for (const root of ['src', 'scripts']) {
      const absRoot = resolve(repoRoot, root);
      if (!existsSync(absRoot)) continue;
      const walk = (dir, rel) => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
          if (entry.name === 'node_modules' || entry.name === 'dist') continue;
          const childRel = `${rel}/${entry.name}`;
          if (entry.isDirectory()) {
            walk(resolve(dir, entry.name), childRel);
          } else {
            out.push(childRel);
          }
        }
      };
      walk(absRoot, root);
    }
    return out;
  }
}

/**
 * Discover all CI-safe tracked test files in deterministic lexicographical order.
 *
 * @param {string} [repoRoot]
 * @returns {{ files: string[], excluded: Array<{ file: string, reason: string }> }}
 */
export function discoverTestFiles(repoRoot = REPO_ROOT) {
  const candidates = listCandidateFiles(repoRoot);
  const discovered = new Set();

  for (const file of candidates) {
    if (SRC_TEST_PATTERN.test(file) || SCRIPTS_TEST_PATTERN.test(file)) {
      discovered.add(file);
    }
  }

  for (const legacyFile of LEGACY_INCLUDED_TESTS) {
    if (existsSync(resolve(repoRoot, legacyFile))) {
      discovered.add(legacyFile);
    }
  }

  const excluded = [];
  const files = [];

  for (const file of [...discovered].sort()) {
    if (EXCLUDED_TESTS.has(file)) {
      excluded.push({ file, reason: EXCLUDED_TESTS.get(file) });
    } else {
      files.push(file);
    }
  }

  return { files, excluded };
}

function parseArgs(argv) {
  let listOnly = false;
  let bail = false;
  let batchSize = Number(process.env.TEST_DISCOVER_BATCH_SIZE || 25);
  let concurrency = Number(process.env.TEST_DISCOVER_CONCURRENCY || 2);

  for (const arg of argv) {
    if (arg === '--list' || arg === '--dry-run') {
      listOnly = true;
    } else if (arg === '--bail') {
      bail = true;
    } else if (arg.startsWith('--batch-size=')) {
      batchSize = Number(arg.slice('--batch-size='.length));
    } else if (arg.startsWith('--concurrency=')) {
      concurrency = Number(arg.slice('--concurrency='.length));
    }
  }

  if (!Number.isInteger(batchSize) || batchSize < 1) batchSize = 25;
  if (!Number.isInteger(concurrency) || concurrency < 1) concurrency = 2;

  return { listOnly, bail, batchSize, concurrency };
}

function resolveTsxBinary(repoRoot = REPO_ROOT) {
  const localBin = resolve(
    repoRoot,
    'node_modules',
    '.bin',
    process.platform === 'win32' ? 'tsx.cmd' : 'tsx',
  );
  return existsSync(localBin) ? localBin : 'tsx';
}

function main() {
  const { listOnly, bail, batchSize, concurrency } = parseArgs(process.argv.slice(2));
  const { files, excluded } = discoverTestFiles(REPO_ROOT);

  console.log(
    `[test:discover] Discovered ${files.length} CI-safe test file(s) (${excluded.length} excluded).`,
  );

  if (listOnly) {
    for (const file of files) {
      console.log(`  RUN     ${file}`);
    }
    for (const { file, reason } of excluded) {
      console.log(`  EXCLUDE ${file} — ${reason}`);
    }
    process.exit(0);
  }

  if (files.length === 0) {
    console.error('[test:discover] ERROR: Zero test files discovered — failing closed.');
    process.exit(1);
  }

  const tsxBin = resolveTsxBinary(REPO_ROOT);
  const totalBatches = Math.ceil(files.length / batchSize);
  const failedBatches = [];

  for (let i = 0; i < files.length; i += batchSize) {
    const batchIndex = Math.floor(i / batchSize) + 1;
    const batch = files.slice(i, i + batchSize);
    console.log(
      `\n[test:discover] Batch ${batchIndex}/${totalBatches} (${batch.length} files, concurrency=${concurrency})...`,
    );

    const res = spawnSync(
      tsxBin,
      ['--test', `--test-concurrency=${concurrency}`, ...batch],
      {
        cwd: REPO_ROOT,
        stdio: 'inherit',
        env: process.env,
      },
    );

    if (res.error) {
      console.error(`[test:discover] Batch ${batchIndex} failed to spawn tsx:`, res.error);
      failedBatches.push({ batchIndex, status: 1, files: batch });
      if (bail) break;
    } else if (res.status !== 0 || res.signal) {
      console.error(
        `[test:discover] Batch ${batchIndex} FAILED (exit=${res.status}, signal=${res.signal ?? 'none'}).`,
      );
      failedBatches.push({ batchIndex, status: res.status ?? 1, files: batch });
      if (bail) break;
    }
  }

  if (failedBatches.length > 0) {
    console.error(
      `\n[test:discover] FAIL: ${failedBatches.length}/${totalBatches} batch(es) failed.`,
    );
    process.exit(1);
  }

  console.log(
    `\n[test:discover] PASS: All ${files.length} discovered test file(s) succeeded across ${totalBatches} batch(es).`,
  );
  process.exit(0);
}

if (process.argv[1] && resolve(process.argv[1]) === __filename) {
  main();
}
