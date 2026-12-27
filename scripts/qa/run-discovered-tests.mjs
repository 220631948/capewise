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
 *   - Enforce explicit, separated lists for environment-blocked suites
 *     (`ENV_EXCLUDED_TESTS`) and quarantined failing CI-safe suites
 *     (`QUARANTINED_TESTS`)
 *   - Execute all discovered CI-safe tests with `tsx --test` and fail closed
 *     on any non-zero exit code, signal, or spawn error
 *   - Support `--list` to inspect discovered, environment-excluded, and
 *     quarantined files without running
 *   - Support `--shard=<index>/<total>` for deterministic CI matrix sharding
 *   - Emit a concise Markdown quarantine banner to `$GITHUB_STEP_SUMMARY` on
 *     unsharded runs and shard 1/N when running in CI
 *   - Support `--quarantined` to run quarantined suites individually, highlight
 *     promotion candidates, append a Markdown status table to `$GITHUB_STEP_SUMMARY`,
 *     and optionally `--fail-on-promotion` to fail CI when any quarantined suite passes
 *
 * ARCHITECTURE ROLE:
 *   Invoked by `npm run test:discover` locally and by `jobs.tests` in
 *   `.github/workflows/ci.yml` (4-leg parallel shard matrix), and by
 *   `npm run test:quarantine` / `jobs.tests-quarantine` (non-blocking).
 *   Replaces hand-maintained test lists in CI so newly added test files cannot
 *   silently bypass merge gates.
 *
 * KEY ELEMENTS:
 *   - DISCOVERY_PATTERNS: tracked `src/**\/*.test.{ts,tsx}` and `scripts/**\/*.test.{ts,mjs}`
 *   - LEGACY_INCLUDED_TESTS: 4 CI-safe `scripts/test-*.ts` suites from `test:quality`
 *   - ENV_EXCLUDED_TESTS: Map<path, reason> for suites blocked by stateless CI environment
 *   - QUARANTINED_TESTS: Map<path, reason> for pre-existing failing CI-safe suites (ratchet-capped)
 *   - EXCLUDED_TESTS: combined Map<path, reason> of ENV_EXCLUDED_TESTS + QUARANTINED_TESTS
 *   - ISOLATED_TIMING_TESTS: Set<path> of microbenchmark suites executed in a
 *     dedicated sequential phase after the parallel batch (shard 1 only when sharded)
 *     to prevent CPU contention flakes
 *   - discoverTestFiles(): exported helper returning `{ included, excluded, envExcluded, quarantined }`
 *   - parseShardArg(): exported `--shard=<index>/<total>` parser (fails closed)
 *   - selectShardFiles(): exported deterministic shard partitioner
 *   - formatQuarantineSummary() / writeStepSummary(): exported `$GITHUB_STEP_SUMMARY` banner helpers
 *   - formatQuarantineSummaryMarkdown() / appendStepSummary(): per-suite `--quarantined` summary helpers
 *   - getQuarantineExitCode(): exported exit-code helper supporting default and `--fail-on-promotion` modes
 *
 * DEPENDENCIES:
 *   - node:child_process, node:fs, node:path, node:url (no third-party deps)
 *   - git binary (tracked file enumeration)
 *   - local tsx binary (`node_modules/.bin/tsx`)
 *
 * DATA FLOW:
 *   Input:  git index (`git ls-files`) + ENV_EXCLUDED_TESTS + QUARANTINED_TESTS + CLI flags (`--list`, `--shard=<index>/<total>`, `--quarantined`, `--fail-on-promotion`)
 *   Output: TAP test output from `tsx --test`; optional `$GITHUB_STEP_SUMMARY` Markdown banner/table and GitHub Actions `::error` annotations; exit 0 iff all selected suites pass (or, in `--quarantined --fail-on-promotion`, iff 0 quarantined suites pass)
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Created to eliminate manual test registration drift in CI.
 *   - 2026-12-24: Run ISOLATED_TIMING_TESTS (`offlineCadastreService.test.ts`) in
 *     an isolated sequential phase after the parallel batch so strict <5ms latency
 *     assertions do not flake under concurrent Vite build / worker CPU contention.
 *   - 2026-12-25: Added deterministic `--shard=<index>/<total>` support (`parseShardArg`,
 *     `selectShardFiles`) for 4-leg parallel CI execution, keeping `ISOLATED_TIMING_TESTS`
 *     isolated on shard 1 only, and documented 12 pre-existing failing unwired suites on
 *     master in `EXCLUDED_TESTS` for dedicated follow-up remediation.
 *   - 2026-12-26: Split `EXCLUDED_TESTS` into `ENV_EXCLUDED_TESTS` (3) and
 *     `QUARANTINED_TESTS` (13), returned both separately from `discoverTestFiles()`,
 *     added `$GITHUB_STEP_SUMMARY` quarantine banner emission on unsharded and
 *     shard 1/N runs, and added `--quarantined` mode with per-suite reporting,
 *     promotion-candidate highlighting, and `$GITHUB_STEP_SUMMARY` Markdown output.
 *   - 2026-12-27: Promoted `scripts/pbi-vq007-error-redaction.test.ts` and
 *     `src/components/map/drawer/__tests__/drawerLazyImportDiscipline.test.ts`
 *     back into blocking discovery (reducing `QUARANTINED_TESTS` to 11), added
 *     `--fail-on-promotion` mode with exported `getQuarantineExitCode()`, and
 *     emitted GitHub Actions `::error` annotations for passing quarantined suites.
 *
 * AI AGENT NOTES:
 *   - Never add a test to `ENV_EXCLUDED_TESTS` or `QUARANTINED_TESTS` without
 *     a concrete, verifiable reason. `scripts/qa/run-discovered-tests.test.mjs`
 *     locks `ENV_EXCLUDED_TESTS` and enforces a strict ratchet ceiling on
 *     `QUARANTINED_TESTS` (`MAX_QUARANTINED_TESTS`).
 *   - Lighthouse/browser scripts (`scripts/qa/test-lh-dev.mjs`,
 *     `scripts/test-lh-profile.mjs`, `scripts/qa/test-phase-b-collapsed.mjs`,
 *     `scripts/test-browser-fetch.ts`), `scripts/archive/*`, and Playwright
 *     E2E specs (`e2e-verification/*`) are intentionally outside the
 *     `*.test.{ts,tsx,mjs}` discovery pattern because they require live
 *     browsers, dev servers, or external infrastructure.
 * ============================================================
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync } from 'node:fs';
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
 * Explicit, locked exclusion list for tracked `*.test.{ts,tsx,mjs}` files
 * that cannot run in stateless GitHub Actions CI runners due to external
 * infrastructure or loader constraints.
 *
 * Note: Environment-bound browser/Lighthouse scripts (`scripts/qa/test-lh-dev.mjs`,
 * `scripts/test-lh-profile.mjs`, `scripts/qa/test-phase-b-collapsed.mjs`,
 * `scripts/test-browser-fetch.ts`), Playwright suites (`e2e-verification/`),
 * Firestore emulator rules (`npm run test:rules`), and `scripts/archive/*` are
 * outside the `*.test.{ts,tsx,mjs}` pattern and therefore never matched.
 */
export const ENV_EXCLUDED_TESTS = new Map([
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
]);

/**
 * Ratchet-capped quarantine list for pre-existing failing CI-safe suites.
 * Enforced by `scripts/qa/run-discovered-tests.test.mjs` so no new failing
 * suites can silently enter quarantine without failing the contract test.
 * Executed in non-blocking CI via `npm run test:quarantine` (`jobs.tests-quarantine`).
 *
 * Promotion workflow: when a suite passes under `npm run test:quarantine`,
 * remove it from this map and decrement `MAX_QUARANTINED_TESTS` in
 * `scripts/qa/run-discovered-tests.test.mjs`.
 */
export const QUARANTINED_TESTS = new Map([
  [
    'scripts/qa/verify-focus-reveal-and-tooltips.test.mjs',
    'Pre-existing failure on master (src/layouts/AppRouteShell.tsx no longer renders <TooltipProvider>); tracked for dedicated tooltip-provider remediation rather than weakening assertions.',
  ],
  [
    'src/components/map/__tests__/FilterPanel.unit.test.tsx',
    'Pre-existing failure on master (activeCount badge and parcel-type click assertions drifted from FilterPanel.tsx while unwired from CI); tracked for dedicated remediation.',
  ],
  [
    'src/components/ui/__tests__/AccessibleReorderResizeIntegrations.unit.test.tsx',
    'Pre-existing failure on master (ui barrel export type mismatch and TasksPage no longer renders ReorderControls); tracked for dedicated accessibility remediation.',
  ],
  [
    'src/components/ui/__tests__/TooltipAccessibility.unit.test.tsx',
    'Pre-existing failure on master (Radix aria-hidden.ts throws ERR_INVALID_THIS EventTarget in Node 24 JSDOM when opening StreetViewCard dialog); tracked for dedicated JSDOM harness remediation.',
  ],
  [
    'src/contexts/__tests__/DestructiveActionContext.unit.test.tsx',
    'Pre-existing failure on master (Radix toast aria-hidden.ts throws ERR_INVALID_THIS EventTarget in Node 24 JSDOM); tracked for dedicated JSDOM harness remediation.',
  ],
  [
    'src/hooks/__tests__/mapFilterEngine.unit.test.ts',
    'Pre-existing failure on master (URL search-param round-trip returns [] instead of [Commercial, Industrial]); tracked for dedicated filter-engine remediation.',
  ],
  [
    'src/pages/app/__tests__/ErrorRecoveryContracts.unit.test.tsx',
    'Pre-existing failure on master (BillingPlansTab renders empty state on invoice error and ImportPage requires AuthProvider via useProjects); tracked for dedicated error-recovery remediation.',
  ],
  [
    'src/pages/app/__tests__/Map3DPage.camera.unit.test.tsx',
    'Pre-existing failure on master (Map3DPage renders react-router Link without Router context in unit harness); tracked for dedicated test-harness remediation.',
  ],
  [
    'src/pages/app/__tests__/MapPageFocusErfGuard.unit.test.ts',
    'Pre-existing failure on master (MapPage.tsx refactored !state?.targetCoordinates && !state?.queryErfNumber guard); tracked for dedicated MapPage guard remediation.',
  ],
  [
    'src/pages/app/__tests__/ParcelDetailActionsAndSuburbs.unit.test.ts',
    'Pre-existing failure on master (src/App.tsx no longer defines projects/new route); tracked for dedicated route-contract remediation.',
  ],
  [
    'src/pages/app/map/__tests__/mapChromeConsolidation.unit.test.tsx',
    'Pre-existing failure on master (MapSearchZone now renders AI Command button in idle mode instead of empty markup); tracked for dedicated map-chrome remediation.',
  ],
]);

/**
 * Combined exclusion map preserving backwards compatibility for consumers that
 * inspect all suites omitted from blocking `npm run test:discover` runs.
 */
export const EXCLUDED_TESTS = new Map([
  ...ENV_EXCLUDED_TESTS.entries(),
  ...QUARANTINED_TESTS.entries(),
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

  const envExcluded = [];
  const quarantined = [];
  const excluded = [];
  const included = [];

  for (const file of [...matched].sort()) {
    if (ENV_EXCLUDED_TESTS.has(file)) {
      const entry = { file, reason: ENV_EXCLUDED_TESTS.get(file), category: 'env' };
      envExcluded.push(entry);
      excluded.push(entry);
    } else if (QUARANTINED_TESTS.has(file)) {
      const entry = { file, reason: QUARANTINED_TESTS.get(file), category: 'quarantined' };
      quarantined.push(entry);
      excluded.push(entry);
    } else {
      included.push(file);
    }
  }

  return { included, excluded, envExcluded, quarantined };
}

const SHARD_SPEC_RE = /^([1-9]\d*)\/([1-9]\d*)$/;

/**
 * Parse an optional `--shard=<index>/<total>` (or `--shard <index>/<total>`)
 * CLI argument. Returns `null` when omitted, `{ index, total }` when valid,
 * and throws an Error on malformed, out-of-range, or duplicate shard flags.
 */
export function parseShardArg(args = []) {
  let rawSpec = null;

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--shard') {
      if (rawSpec !== null) {
        throw new Error('Duplicate --shard flag provided.');
      }
      const next = args[i + 1];
      if (next === undefined || next.startsWith('-')) {
        throw new Error('Missing value for --shard (expected --shard=<index>/<total>).');
      }
      rawSpec = next;
      i += 1;
    } else if (arg.startsWith('--shard=')) {
      if (rawSpec !== null) {
        throw new Error('Duplicate --shard flag provided.');
      }
      rawSpec = arg.slice('--shard='.length);
    }
  }

  if (rawSpec === null) {
    return null;
  }

  const match = SHARD_SPEC_RE.exec(rawSpec);
  if (!match) {
    throw new Error(
      `Invalid --shard value "${rawSpec}" (expected "<index>/<total>" with positive integers, e.g. "1/4").`,
    );
  }

  const index = Number(match[1]);
  const total = Number(match[2]);
  if (!Number.isSafeInteger(index) || !Number.isSafeInteger(total) || index < 1 || index > total) {
    throw new Error(
      `Invalid --shard range "${rawSpec}" (index must satisfy 1 <= index <= total).`,
    );
  }

  return { index, total };
}

/**
 * Deterministically partition discovered test files into parallel and isolated
 * batches for an optional `{ index, total }` shard.
 *
 * - Parallel-safe files are assigned round-robin by index modulo `total` so
 *   every shard receives a balanced slice and the union equals all parallel files.
 * - `isolatedTimingTests` are assigned exclusively to shard 1 (or the single
 *   unsharded run when `shard` is `null`) so timing-sensitive microbenchmarks
 *   never duplicate across shards and always run in isolation.
 */
export function selectShardFiles(included, shard = null, isolatedTimingTests = ISOLATED_TIMING_TESTS) {
  const parallelAll = included.filter((file) => !isolatedTimingTests.has(file));
  const isolatedAll = included.filter((file) => isolatedTimingTests.has(file));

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
      `Invalid shard specification (${index}/${total}): index and total must satisfy 1 <= index <= total.`,
    );
  }

  const parallelBatch = parallelAll.filter((_, i) => i % total === index - 1);
  const isolatedBatch = index === 1 ? isolatedAll : [];

  return { parallelBatch, isolatedBatch };
}

function escapeMarkdownTableCell(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

/**
 * Format a concise Markdown quarantine banner for `$GITHUB_STEP_SUMMARY`
 * separating quarantined failing CI-safe suites from environment-blocked suites.
 */
export function formatQuarantineSummary({ includedCount, envExcluded, quarantined, shard = null }) {
  const scopeLabel = shard ? `shard ${shard.index}/${shard.total}` : 'unsharded run';
  const lines = [
    '### Test Discovery Quarantine Summary',
    '',
    `> **Notice (${scopeLabel}):** ${includedCount} CI-safe suite(s) discovered; **${quarantined.length} quarantined failing suite(s)** skipped; **${envExcluded.length} environment-excluded suite(s)** skipped.`,
    '',
  ];

  lines.push(`#### Quarantined failing suites (${quarantined.length})`, '');
  if (quarantined.length === 0) {
    lines.push('None — all discovered CI-safe suites are active.', '');
  } else {
    lines.push('| Suite | Reason |', '| --- | --- |');
    for (const { file, reason } of quarantined) {
      lines.push(`| \`${escapeMarkdownTableCell(file)}\` | ${escapeMarkdownTableCell(reason)} |`);
    }
    lines.push('');
  }

  lines.push(`#### Environment-excluded suites (${envExcluded.length})`, '');
  if (envExcluded.length === 0) {
    lines.push('None.', '');
  } else {
    lines.push('| Suite | Reason |', '| --- | --- |');
    for (const { file, reason } of envExcluded) {
      lines.push(`| \`${escapeMarkdownTableCell(file)}\` | ${escapeMarkdownTableCell(reason)} |`);
    }
    lines.push('');
  }

  return `${lines.join('\n')}\n`;
}

/**
 * Append the quarantine summary banner to `$GITHUB_STEP_SUMMARY` on unsharded
 * runs and on shard 1/N only, avoiding duplicate banners across CI shards and
 * remaining a safe no-op when the environment variable is unset or empty.
 */
export function writeStepSummary({
  includedCount,
  envExcluded,
  quarantined,
  shard = null,
  summaryPath = process.env.GITHUB_STEP_SUMMARY,
}) {
  if (shard && shard.index !== 1) {
    return false;
  }
  if (typeof summaryPath !== 'string' || summaryPath.trim().length === 0) {
    return false;
  }

  const markdown = formatQuarantineSummary({ includedCount, envExcluded, quarantined, shard });
  appendFileSync(summaryPath, markdown, 'utf8');
  return true;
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

function escapeMarkdownCodeSpan(value) {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/\|/g, '\\|')
    .replace(/`/g, '\\`')
    .replace(/\r?\n/g, ' ');
}

function formatDurationMs(durationMs) {
  if (!Number.isFinite(durationMs) || durationMs < 0) {
    return '0.0s';
  }
  return `${(durationMs / 1000).toFixed(1)}s`;
}

/**
 * Format per-suite quarantined execution results into a Markdown summary table
 * suitable for `$GITHUB_STEP_SUMMARY`. Passing suites are explicitly flagged
 * as promotion candidates so maintainers remove them from `QUARANTINED_TESTS`
 * and decrement `MAX_QUARANTINED_TESTS`.
 */
export function formatQuarantineSummaryMarkdown(results) {
  const passed = results.filter((r) => r.passed);
  const failed = results.filter((r) => !r.passed);

  const lines = [
    '## Quarantined Test Suites (Non-Blocking)',
    '',
    `- **Total quarantined**: ${results.length}`,
    `- **Passed (promotion candidates)**: ${passed.length}`,
    `- **Failing**: ${failed.length}`,
    '',
    '| Suite | Status | Duration | Action |',
    '| --- | --- | --- | --- |',
  ];

  for (const result of results) {
    const suiteCell = `\`${escapeMarkdownCodeSpan(result.file)}\``;
    const statusCell = result.passed
      ? 'PASS'
      : `FAIL (exit ${Number.isInteger(result.exitCode) ? result.exitCode : 1})`;
    const durationCell = formatDurationMs(result.durationMs);
    const actionCell = result.passed
      ? '**Promotion candidate** — remove from `QUARANTINED_TESTS` and decrement `MAX_QUARANTINED_TESTS`'
      : 'Remains quarantined';
    lines.push(`| ${suiteCell} | ${statusCell} | ${durationCell} | ${actionCell} |`);
  }

  if (passed.length > 0) {
    lines.push('');
    lines.push('### Promotion Candidates');
    lines.push(
      'The following quarantined suite(s) passed and are ready to be promoted back into blocking CI (`remove from QUARANTINED_TESTS` and decrement `MAX_QUARANTINED_TESTS` in `scripts/qa/run-discovered-tests.test.mjs`):',
    );
    lines.push('');
    for (const result of passed) {
      lines.push(`- \`${escapeMarkdownCodeSpan(result.file)}\``);
    }
  }

  return `${lines.join('\n')}\n`;
}

/**
 * Append Markdown content directly to `$GITHUB_STEP_SUMMARY` using Node.js fs
 * APIs (never shell interpolation). Returns `true` when written, `false` when
 * no summary path is configured.
 */
export function appendStepSummary(markdown, summaryPath = process.env.GITHUB_STEP_SUMMARY) {
  if (typeof summaryPath !== 'string' || summaryPath.trim().length === 0) {
    return false;
  }
  appendFileSync(summaryPath, `${markdown.trimEnd()}\n\n`, 'utf8');
  return true;
}

/**
 * Determine the exit code for `--quarantined` runs.
 * - In `--fail-on-promotion` mode (used by CI `tests-quarantine`), exits `1`
 *   whenever any quarantined suite passes so promotion candidates are surfaced
 *   and promoted promptly, and exits `0` when all quarantined suites still fail
 *   or when the quarantine list is empty.
 * - In default `--quarantined` mode, preserves `failed.length === 0 ? 0 : 1`.
 */
export function getQuarantineExitCode(results, { failOnPromotion = false } = {}) {
  const passed = results.filter((r) => r.passed);
  const failed = results.filter((r) => !r.passed);

  if (failOnPromotion) {
    return passed.length > 0 ? 1 : 0;
  }

  return failed.length === 0 ? 0 : 1;
}

function runQuarantinedSuites(listOnly, failOnPromotion = false) {
  const entries = [...QUARANTINED_TESTS.entries()].sort(([a], [b]) => a.localeCompare(b));

  console.log(`[test:quarantine] Found ${entries.length} quarantined test suite(s).`);

  if (listOnly) {
    for (const [file, reason] of entries) {
      console.log(`  - ${file}: ${reason}`);
    }
    process.exit(0);
  }

  const tsxBin = resolveTsxBin(REPO_ROOT);
  const results = [];

  for (const [file, reason] of entries) {
    console.log(`\n[test:quarantine] Running ${file}`);
    const startedAt = Date.now();
    const exitCode = runTsxTestBatch(tsxBin, [file]);
    const durationMs = Date.now() - startedAt;
    results.push({
      file,
      reason,
      passed: exitCode === 0,
      exitCode,
      durationMs,
    });
  }

  const passed = results.filter((r) => r.passed);
  const failed = results.filter((r) => !r.passed);

  console.log('\n[test:quarantine] Summary:');
  console.log(
    `[test:quarantine] Total: ${results.length} | Passed (promotion candidates): ${passed.length} | Failing: ${failed.length}`,
  );
  for (const result of results) {
    const statusLabel = result.passed ? 'PASS (PROMOTE)' : `FAIL (exit ${result.exitCode})`;
    console.log(
      `  [${statusLabel}] ${result.file} (${formatDurationMs(result.durationMs)})`,
    );
  }

  if (passed.length > 0) {
    console.log('\n[test:quarantine] Promotion candidates detected:');
    for (const result of passed) {
      const message = `${result.file} — remove from QUARANTINED_TESTS and decrement MAX_QUARANTINED_TESTS in scripts/qa/run-discovered-tests.test.mjs`;
      console.log(`  * ${message}`);
      if (process.env.GITHUB_ACTIONS === 'true') {
        console.log(
          `::error file=${result.file},title=Quarantined suite ready for promotion::${message}`,
        );
      }
    }
  }

  const markdown = formatQuarantineSummaryMarkdown(results);
  const wroteSummary = appendStepSummary(markdown);
  if (wroteSummary) {
    console.log('[test:quarantine] Appended Markdown status table to $GITHUB_STEP_SUMMARY.');
  }

  const exitCode = getQuarantineExitCode(results, { failOnPromotion });
  if (failOnPromotion) {
    if (exitCode !== 0) {
      console.error(
        `[test:quarantine] FAIL (--fail-on-promotion): ${passed.length} quarantined suite(s) passed and must be promoted out of QUARANTINED_TESTS.`,
      );
    } else {
      console.log(
        `[test:quarantine] PASS (--fail-on-promotion): 0 promotion candidates detected (${failed.length} suite(s) still failing).`,
      );
    }
  }

  process.exit(exitCode);
}

function main() {
  const args = process.argv.slice(2);
  const listOnly = args.includes('--list');
  const quarantinedMode = args.includes('--quarantined');
  const failOnPromotion = args.includes('--fail-on-promotion');

  let shard;
  try {
    shard = parseShardArg(args);
  } catch (err) {
    console.error(`[test:discover] FAIL: ${err.message}`);
    process.exit(1);
  }

  if (failOnPromotion && !quarantinedMode) {
    console.error('[test:discover] FAIL: --fail-on-promotion requires --quarantined.');
    process.exit(1);
  }

  if (quarantinedMode) {
    if (shard) {
      console.error('[test:quarantine] FAIL: --quarantined cannot be combined with --shard.');
      process.exit(1);
    }
    runQuarantinedSuites(listOnly, failOnPromotion);
    return;
  }

  const { included, excluded, envExcluded, quarantined } = discoverTestFiles(REPO_ROOT);

  console.log(
    `[test:discover] Discovered ${included.length} CI-safe test file(s); ${envExcluded.length} environment-excluded; ${quarantined.length} quarantined (${excluded.length} total excluded).`,
  );

  if (envExcluded.length > 0) {
    console.log(`[test:discover] Environment-excluded files (${envExcluded.length}):`);
    for (const { file, reason } of envExcluded) {
      console.log(`  - ${file}: ${reason}`);
    }
  }

  if (quarantined.length > 0) {
    console.log(`[test:discover] Quarantined failing files (${quarantined.length}):`);
    for (const { file, reason } of quarantined) {
      console.log(`  - ${file}: ${reason}`);
    }
  }

  if (included.length === 0) {
    console.error('[test:discover] FAIL: discovered 0 test files.');
    process.exit(1);
  }

  writeStepSummary({
    includedCount: included.length,
    envExcluded,
    quarantined,
    shard,
  });

  const { parallelBatch, isolatedBatch } = selectShardFiles(included, shard);
  const selectedFiles = [...parallelBatch, ...isolatedBatch];

  if (shard) {
    console.log(
      `[test:discover] Shard ${shard.index}/${shard.total}: selected ${selectedFiles.length} test file(s) (${parallelBatch.length} parallel, ${isolatedBatch.length} isolated).`,
    );
  }

  if (listOnly) {
    console.log(
      shard
        ? `[test:discover] Included files for shard ${shard.index}/${shard.total}:`
        : '[test:discover] Included files:',
    );
    for (const file of selectedFiles) {
      console.log(`  + ${file}`);
    }
    process.exit(0);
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
