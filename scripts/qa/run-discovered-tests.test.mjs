/**
 * ============================================================
 * FILE: scripts/qa/run-discovered-tests.test.mjs
 * PURPOSE:
 *   Unit contract tests for `scripts/qa/run-discovered-tests.mjs`.
 *   Verifies deterministic ordering, documented exclusion reasons, and
 *   strict-superset coverage over existing package.json test suites
 *   (`test:quality`, `test:authz`, `test:domain`, `test:unit`,
 *   `test:health`, and `test:spatial`).
 *
 * RESPONSIBILITIES:
 *   - Assert discovery output is deterministic and lexicographically sorted
 *   - Assert every excluded test carries a non-empty documented reason
 *   - Lock ENV_EXCLUDED_TESTS to the 3 environment-blocked suites
 *   - Enforce the quarantine ratchet (QUARANTINED_TESTS.size <= MAX_QUARANTINED_TESTS)
 *   - Assert ENV_EXCLUDED_TESTS and QUARANTINED_TESTS are disjoint and exist on disk
 *   - Assert all tests in existing CI/route suites are covered by discovery
 *   - Assert environment-bound tests (Stripe E2E, GDAL survey) are excluded
 *   - Assert shard parsing fails closed on invalid arguments
 *   - Assert shards are disjoint, their union equals discoverTestFiles(), and
 *     ISOLATED_TIMING_TESTS runs on shard 1 only
 *   - Assert quarantine Markdown summary formatting and step-summary file appending
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered by `npm run test:discover` itself; imports only pure
 *   discovery helpers (never recursively executes the full test suite).
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:os, node:path, node:url
 *   - ./run-discovered-tests.mjs
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Created alongside run-discovered-tests.mjs.
 *   - 2026-12-25: Added unit tests for `--shard=<index>/<total>` parsing and
 *     deterministic shard partitioning (`parseShardArg`, `selectShardFiles`).
 *   - 2026-12-26: Added strict quarantine ratchet (`MAX_QUARANTINED_TESTS = 13`),
 *     locked `ENV_EXCLUDED_TESTS`, disjointness/on-disk checks, and unit tests
 *     for `formatQuarantineSummaryMarkdown` and `appendStepSummary`.
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  appendStepSummary,
  discoverTestFiles,
  ENV_EXCLUDED_TESTS,
  EXCLUDED_TESTS,
  formatQuarantineSummaryMarkdown,
  ISOLATED_TIMING_TESTS,
  parseShardArg,
  QUARANTINED_TESTS,
  selectShardFiles,
} from './run-discovered-tests.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * Ratchet ceiling for quarantined CI-safe test suites.
 * Never increase this constant; whenever a quarantined suite is fixed and
 * promoted back into blocking CI, remove it from `QUARANTINED_TESTS` and
 * decrement `MAX_QUARANTINED_TESTS` in the same PR.
 */
const MAX_QUARANTINED_TESTS = 13;

/**
 * Locked set of environment-blocked suites that cannot run on stateless GitHub
 * Actions runners. Any change to this list requires explicit review.
 */
const EXPECTED_ENV_EXCLUDED_TESTS = [
  'scripts/e2e/stripe-checkout-roundtrip.test.ts',
  'scripts/fetchWithAuthRetry.test.ts',
  'scripts/field/test_survey_pipeline.test.ts',
].sort();

test('discoverTestFiles returns a deterministic, lexicographically sorted list', () => {
  const first = discoverTestFiles(REPO_ROOT);
  const second = discoverTestFiles(REPO_ROOT);

  assert.deepStrictEqual(first.included, second.included);
  assert.deepStrictEqual(first.excluded, second.excluded);

  const sorted = [...first.included].sort();
  assert.deepStrictEqual(first.included, sorted);
  assert.ok(first.included.length > 200, `Expected >200 discovered tests, got ${first.included.length}`);
});

test('every excluded test has a non-empty documented reason', () => {
  assert.ok(EXCLUDED_TESTS.size > 0, 'Expected explicit exclusion list');
  for (const [file, reason] of EXCLUDED_TESTS.entries()) {
    assert.equal(typeof file, 'string');
    assert.equal(typeof reason, 'string');
    assert.ok(reason.trim().length >= 20, `Exclusion reason for ${file} is too brief: "${reason}"`);
  }

  const { included, excluded } = discoverTestFiles(REPO_ROOT);
  const includedSet = new Set(included);
  const excludedFiles = new Set(excluded.map((e) => e.file));

  assert.ok(
    excludedFiles.has('scripts/e2e/stripe-checkout-roundtrip.test.ts'),
    'Live Stripe E2E test must be excluded from stateless CI',
  );
  assert.ok(
    !includedSet.has('scripts/e2e/stripe-checkout-roundtrip.test.ts'),
    'Excluded tests must never appear in included list',
  );
  assert.ok(
    excludedFiles.has('scripts/field/test_survey_pipeline.test.ts'),
    'GDAL survey pipeline test must be excluded from stateless CI',
  );
});

test('discovery is a strict superset of test:quality, test:authz, test:domain, test:unit, test:health, and test:spatial', () => {
  const pkg = JSON.parse(readFileSync(resolve(REPO_ROOT, 'package.json'), 'utf8'));
  const { included } = discoverTestFiles(REPO_ROOT);
  const includedSet = new Set(included);

  const lanes = [
    'test:quality',
    'test:authz',
    'test:domain',
    'test:unit',
    'test:health',
    'test:spatial',
  ];

  const missing = [];
  for (const lane of lanes) {
    const script = pkg.scripts[lane];
    assert.ok(script, `Expected package.json script "${lane}" to exist`);
    const files = script
      .split(/\s+/)
      .filter((tok) => tok !== 'tsx' && tok !== '--test' && tok.length > 0);
    for (const file of files) {
      // Skip non-existent legacy probes if any were ever removed from disk
      if (!includedSet.has(file) && !EXCLUDED_TESTS.has(file)) {
        // Only flag files that are actually tracked on disk
        try {
          readFileSync(resolve(REPO_ROOT, file));
          missing.push(`${lane} -> ${file}`);
        } catch {
          // File does not exist on disk
        }
      }
    }
  }

  assert.deepStrictEqual(
    missing,
    [],
    `Discovery missed tracked test files from existing package.json lanes: ${missing.join(', ')}`,
  );
});

test('parseShardArg parses valid --shard flags and fails closed on invalid arguments', () => {
  assert.equal(parseShardArg([]), null);
  assert.equal(parseShardArg(['--list']), null);
  assert.deepStrictEqual(parseShardArg(['--shard=1/4']), { index: 1, total: 4 });
  assert.deepStrictEqual(parseShardArg(['--list', '--shard=4/4']), { index: 4, total: 4 });
  assert.deepStrictEqual(parseShardArg(['--shard', '2/3']), { index: 2, total: 3 });

  const invalidCases = [
    ['--shard=0/4'],
    ['--shard=5/4'],
    ['--shard=1/0'],
    ['--shard=-1/4'],
    ['--shard=1.5/4'],
    ['--shard=1/4/2'],
    ['--shard=abc/def'],
    ['--shard='],
    ['--shard'],
    ['--shard', '--list'],
    ['--shard=1/4', '--shard=2/4'],
  ];

  for (const args of invalidCases) {
    assert.throws(
      () => parseShardArg(args),
      Error,
      `Expected parseShardArg(${JSON.stringify(args)}) to fail closed`,
    );
  }
});

test('selectShardFiles produces disjoint shards whose union equals discoverTestFiles() and isolates timing tests to shard 1', () => {
  const { included } = discoverTestFiles(REPO_ROOT);
  const totalShards = 4;
  const seen = new Set();

  for (let shardIndex = 1; shardIndex <= totalShards; shardIndex += 1) {
    const { parallelBatch, isolatedBatch } = selectShardFiles(included, {
      index: shardIndex,
      total: totalShards,
    });

    assert.ok(parallelBatch.length > 0, `Expected shard ${shardIndex}/${totalShards} to run parallel tests`);

    for (const file of parallelBatch) {
      assert.ok(
        !ISOLATED_TIMING_TESTS.has(file),
        `Timing-sensitive test ${file} must not appear in parallelBatch of shard ${shardIndex}`,
      );
      assert.ok(!seen.has(file), `Test file ${file} duplicated across shards`);
      seen.add(file);
    }

    if (shardIndex === 1) {
      assert.deepStrictEqual(
        isolatedBatch,
        [...ISOLATED_TIMING_TESTS].filter((f) => included.includes(f)).sort(),
        'Shard 1 must run all discovered ISOLATED_TIMING_TESTS in isolatedBatch',
      );
      for (const file of isolatedBatch) {
        assert.ok(!seen.has(file), `Isolated test file ${file} duplicated across shards`);
        seen.add(file);
      }
    } else {
      assert.deepStrictEqual(
        isolatedBatch,
        [],
        `Shard ${shardIndex} must not run ISOLATED_TIMING_TESTS`,
      );
    }
  }

  assert.deepStrictEqual(
    [...seen].sort(),
    included,
    'Union of all 4 shards must equal discoverTestFiles().included',
  );
});

test('selectShardFiles returns all files when shard is null and rejects invalid shard specs', () => {
  const { included } = discoverTestFiles(REPO_ROOT);
  const { parallelBatch, isolatedBatch } = selectShardFiles(included, null);
  assert.deepStrictEqual([...parallelBatch, ...isolatedBatch].sort(), included);

  assert.throws(() => selectShardFiles(included, { index: 0, total: 4 }), Error);
  assert.throws(() => selectShardFiles(included, { index: 5, total: 4 }), Error);
  assert.throws(() => selectShardFiles(included, { index: 1, total: 0 }), Error);
});

test('ENV_EXCLUDED_TESTS is locked to the 3 environment-blocked suites and QUARANTINED_TESTS obeys the ratchet', () => {
  assert.deepStrictEqual(
    [...ENV_EXCLUDED_TESTS.keys()].sort(),
    EXPECTED_ENV_EXCLUDED_TESTS,
    'ENV_EXCLUDED_TESTS must stay locked to the 3 environment-blocked suites',
  );

  assert.ok(
    QUARANTINED_TESTS.size <= MAX_QUARANTINED_TESTS,
    `Quarantine ratchet exceeded: QUARANTINED_TESTS.size (${QUARANTINED_TESTS.size}) > MAX_QUARANTINED_TESTS (${MAX_QUARANTINED_TESTS}). Fix the failing suite instead of expanding quarantine.`,
  );

  for (const [file, reason] of ENV_EXCLUDED_TESTS.entries()) {
    assert.equal(typeof file, 'string');
    assert.equal(typeof reason, 'string');
    assert.ok(reason.trim().length >= 20, `ENV_EXCLUDED_TESTS reason for ${file} is too brief`);
    assert.ok(
      existsSync(resolve(REPO_ROOT, file)),
      `ENV_EXCLUDED_TESTS entry does not exist on disk: ${file}`,
    );
    assert.ok(
      !QUARANTINED_TESTS.has(file),
      `Suite "${file}" must not be duplicated between ENV_EXCLUDED_TESTS and QUARANTINED_TESTS`,
    );
  }

  for (const [file, reason] of QUARANTINED_TESTS.entries()) {
    assert.equal(typeof file, 'string');
    assert.equal(typeof reason, 'string');
    assert.ok(reason.trim().length >= 20, `QUARANTINED_TESTS reason for ${file} is too brief`);
    assert.ok(
      existsSync(resolve(REPO_ROOT, file)),
      `QUARANTINED_TESTS entry does not exist on disk: ${file}`,
    );
  }

  assert.equal(
    EXCLUDED_TESTS.size,
    ENV_EXCLUDED_TESTS.size + QUARANTINED_TESTS.size,
    'EXCLUDED_TESTS must be the disjoint union of ENV_EXCLUDED_TESTS and QUARANTINED_TESTS',
  );

  const { included, excluded, envExcluded, quarantined } = discoverTestFiles(REPO_ROOT);
  const includedSet = new Set(included);

  assert.deepStrictEqual(
    envExcluded.map((e) => e.file),
    EXPECTED_ENV_EXCLUDED_TESTS,
    'discoverTestFiles().envExcluded must match ENV_EXCLUDED_TESTS',
  );
  assert.deepStrictEqual(
    quarantined.map((e) => e.file),
    [...QUARANTINED_TESTS.keys()].sort(),
    'discoverTestFiles().quarantined must match QUARANTINED_TESTS',
  );
  assert.equal(
    excluded.length,
    envExcluded.length + quarantined.length,
    'discoverTestFiles().excluded must equal envExcluded + quarantined',
  );

  for (const { file } of [...envExcluded, ...quarantined]) {
    assert.ok(!includedSet.has(file), `Excluded/quarantined suite ${file} must not appear in included`);
  }
});

test('formatQuarantineSummaryMarkdown highlights promotion candidates and appendStepSummary writes to file', () => {
  const markdown = formatQuarantineSummaryMarkdown([
    {
      file: 'scripts/failing.test.ts',
      passed: false,
      exitCode: 1,
      durationMs: 1250,
    },
    {
      file: 'scripts/repaired.test.ts',
      passed: true,
      exitCode: 0,
      durationMs: 420,
    },
  ]);

  assert.match(markdown, /\*\*Total quarantined\*\*: 2/);
  assert.match(markdown, /\*\*Passed \(promotion candidates\)\*\*: 1/);
  assert.match(markdown, /\*\*Failing\*\*: 1/);
  assert.match(markdown, /`scripts\/failing\.test\.ts` \| FAIL \(exit 1\) \| 1\.3s \| Remains quarantined/);
  assert.match(markdown, /`scripts\/repaired\.test\.ts` \| PASS \| 0\.4s \| \*\*Promotion candidate\*\*/);
  assert.match(markdown, /### Promotion Candidates/);
  assert.match(markdown, /- `scripts\/repaired\.test\.ts`/);

  assert.equal(appendStepSummary(markdown, ''), false);
  assert.equal(appendStepSummary(markdown, undefined), false);

  const tempDir = mkdtempSync(join(tmpdir(), 'capewise-quarantine-summary-'));
  try {
    const summaryPath = join(tempDir, 'summary.md');
    assert.equal(appendStepSummary(markdown, summaryPath), true);
    const written = readFileSync(summaryPath, 'utf8');
    assert.ok(written.includes('## Quarantined Test Suites (Non-Blocking)'));
    assert.ok(written.includes('scripts/repaired.test.ts'));
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});
