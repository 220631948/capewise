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
 *   - Assert every environment-excluded and quarantined test carries a non-empty
 *     documented reason and exists on disk
 *   - Lock `ENV_EXCLUDED_TESTS` to the 12 environment-blocked and duplicate-shim suites
 *   - Enforce `QUARANTINED_TESTS.size <= MAX_QUARANTINED_TESTS` ratchet ceiling
 *     and disjoint keys between `ENV_EXCLUDED_TESTS` and `QUARANTINED_TESTS`
 *   - Assert zero tracked `scripts/test_*.ts` or `scripts/test-*.ts` files outside
 *     `scripts/archive/` are orphaned from discovery, while keeping `scripts/archive/*`
 *     and browser `.mjs` scripts outside blocking discovery
 *   - Assert all tests in existing CI/route suites are covered by discovery
 *   - Assert shard parsing fails closed on invalid arguments
 *   - Assert shards are disjoint, their union equals discoverTestFiles(), and
 *     ISOLATED_TIMING_TESTS runs on shard 1 only
 *   - Assert quarantine Markdown summary formatting and step-summary file appending
 *   - Assert `$GITHUB_STEP_SUMMARY` banner writes once on unsharded/shard-1 runs
 *     and never duplicates on shards 2..N
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered by `npm run test:discover` itself; imports only pure
 *   discovery helpers (never recursively executes the full test suite).
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:child_process, node:fs, node:os, node:path, node:url
 *   - ./run-discovered-tests.mjs
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Created alongside run-discovered-tests.mjs.
 *   - 2026-12-25: Added unit tests for `--shard=<index>/<total>` parsing and
 *     deterministic shard partitioning (`parseShardArg`, `selectShardFiles`).
 *   - 2026-12-26: Locked `ENV_EXCLUDED_TESTS`, added `QUARANTINED_TESTS` ratchet
 *     cap (`MAX_QUARANTINED_TESTS = 13`), disjointness + disk-existence assertions,
 *     `$GITHUB_STEP_SUMMARY` banner tests, and unit tests for
 *     `formatQuarantineSummaryMarkdown` and `appendStepSummary`.
 *   - 2026-12-27: Expanded locked `ENV_EXCLUDED_TESTS` to 12 (8 Playwright scripts +
 *     1 duplicate bridge shim), updated `MAX_QUARANTINED_TESTS` ratchet to 17 (4 newly
 *     discovered failing legacy suites), and added zero-orphan `scripts/test[-_]*.ts`
 *     contract test.
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  appendStepSummary,
  discoverTestFiles,
  ENV_EXCLUDED_TESTS,
  EXCLUDED_TESTS,
  formatQuarantineSummary,
  formatQuarantineSummaryMarkdown,
  ISOLATED_TIMING_TESTS,
  parseShardArg,
  QUARANTINED_TESTS,
  selectShardFiles,
  writeStepSummary,
} from './run-discovered-tests.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * Ratchet ceiling for quarantined CI-safe test suites.
 * Never increase this constant; whenever a quarantined suite is fixed and
 * promoted back into blocking CI, remove it from `QUARANTINED_TESTS` and
 * decrement `MAX_QUARANTINED_TESTS` in the same PR.
 */
const MAX_QUARANTINED_TESTS = 17;

/**
 * Locked set of environment-blocked and duplicate-shim suites that cannot run
 * on stateless GitHub Actions runners. Any change to this list requires explicit review.
 */
const EXPECTED_ENV_EXCLUDED_FILES = [
  'scripts/e2e/stripe-checkout-roundtrip.test.ts',
  'scripts/fetchWithAuthRetry.test.ts',
  'scripts/field/test_survey_pipeline.test.ts',
  'scripts/test-browser-fetch.ts',
  'scripts/test-direct-render.ts',
  'scripts/test-map-layer-rendering.ts',
  'scripts/test-parcel-fetch.ts',
  'scripts/test-touch-targets-mobile.ts',
  'scripts/test-zoom-interaction.ts',
  'scripts/test-zoom-timing.ts',
  'scripts/test-zoom14-cadastre.ts',
  'scripts/test_pbi001_route_auth_parity.ts',
].sort();

test('discoverTestFiles returns a deterministic, lexicographically sorted list', () => {
  const first = discoverTestFiles(REPO_ROOT);
  const second = discoverTestFiles(REPO_ROOT);

  assert.deepStrictEqual(first.included, second.included);
  assert.deepStrictEqual(first.envExcluded, second.envExcluded);
  assert.deepStrictEqual(first.quarantined, second.quarantined);

  const sorted = [...first.included].sort();
  assert.deepStrictEqual(first.included, sorted);
  assert.deepStrictEqual(
    first.envExcluded.map((e) => e.file),
    [...first.envExcluded.map((e) => e.file)].sort(),
  );
  assert.deepStrictEqual(
    first.quarantined.map((e) => e.file),
    [...first.quarantined.map((e) => e.file)].sort(),
  );
  assert.ok(first.included.length > 200, `Expected >200 discovered tests, got ${first.included.length}`);
});

test('every environment-excluded and quarantined test has a documented reason and exists on disk', () => {
  assert.ok(ENV_EXCLUDED_TESTS.size > 0, 'Expected explicit environment exclusion list');
  for (const [mapName, map] of [
    ['ENV_EXCLUDED_TESTS', ENV_EXCLUDED_TESTS],
    ['QUARANTINED_TESTS', QUARANTINED_TESTS],
  ]) {
    for (const [file, reason] of map.entries()) {
      assert.equal(typeof file, 'string');
      assert.equal(typeof reason, 'string');
      assert.ok(
        reason.trim().length >= 20,
        `${mapName} reason for ${file} is too brief: "${reason}"`,
      );
      assert.ok(
        existsSync(resolve(REPO_ROOT, file)),
        `${mapName} entry does not exist on disk: ${file}`,
      );
    }
  }

  const { included, envExcluded, quarantined } = discoverTestFiles(REPO_ROOT);
  const includedSet = new Set(included);
  const envExcludedFiles = new Set(envExcluded.map((e) => e.file));
  const quarantinedFiles = new Set(quarantined.map((e) => e.file));

  assert.ok(
    envExcludedFiles.has('scripts/e2e/stripe-checkout-roundtrip.test.ts'),
    'Live Stripe E2E test must be excluded from stateless CI',
  );
  assert.ok(
    !includedSet.has('scripts/e2e/stripe-checkout-roundtrip.test.ts'),
    'Excluded tests must never appear in included list',
  );
  assert.ok(
    envExcludedFiles.has('scripts/field/test_survey_pipeline.test.ts'),
    'GDAL survey pipeline test must be excluded from stateless CI',
  );
  for (const file of [...envExcludedFiles, ...quarantinedFiles]) {
    assert.ok(!includedSet.has(file), `Skipped test ${file} must never appear in included list`);
  }
});

test('ENV_EXCLUDED_TESTS is locked to the 12 environment-blocked and duplicate-shim suites', () => {
  assert.equal(
    ENV_EXCLUDED_TESTS.size,
    EXPECTED_ENV_EXCLUDED_FILES.length,
    `ENV_EXCLUDED_TESTS must stay locked at ${EXPECTED_ENV_EXCLUDED_FILES.length} suites`,
  );
  assert.deepStrictEqual(
    [...ENV_EXCLUDED_TESTS.keys()].sort(),
    EXPECTED_ENV_EXCLUDED_FILES,
    'ENV_EXCLUDED_TESTS changed without authorization',
  );

  const { envExcluded } = discoverTestFiles(REPO_ROOT);
  assert.deepStrictEqual(
    envExcluded.map((e) => e.file),
    EXPECTED_ENV_EXCLUDED_FILES,
    'discoverTestFiles().envExcluded must match ENV_EXCLUDED_TESTS exactly',
  );
});

test('QUARANTINED_TESTS enforces strict ratchet cap and disjoint keys from ENV_EXCLUDED_TESTS', () => {
  assert.ok(
    QUARANTINED_TESTS.size <= MAX_QUARANTINED_TESTS,
    `QUARANTINED_TESTS grew to ${QUARANTINED_TESTS.size}, exceeding ratchet ceiling ${MAX_QUARANTINED_TESTS}. Fix failing suites instead of expanding quarantine.`,
  );

  for (const file of QUARANTINED_TESTS.keys()) {
    assert.ok(
      !ENV_EXCLUDED_TESTS.has(file),
      `Key overlap between ENV_EXCLUDED_TESTS and QUARANTINED_TESTS: ${file}`,
    );
  }
  for (const file of ENV_EXCLUDED_TESTS.keys()) {
    assert.ok(
      !QUARANTINED_TESTS.has(file),
      `Key overlap between QUARANTINED_TESTS and ENV_EXCLUDED_TESTS: ${file}`,
    );
  }

  const { quarantined } = discoverTestFiles(REPO_ROOT);
  assert.equal(
    quarantined.length,
    QUARANTINED_TESTS.size,
    'Every entry in QUARANTINED_TESTS must correspond to a tracked discovered test file',
  );
});

test('every tracked scripts/test_*.ts and scripts/test-*.ts outside scripts/archive/ is accounted for', () => {
  const raw = execFileSync('git', ['ls-files', '-z'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  });
  const tracked = raw.split('\0').filter(Boolean);
  const legacyScriptTests = tracked
    .filter((file) => !file.startsWith('scripts/archive/') && /^scripts\/test[-_][^/]+\.ts$/.test(file))
    .sort();

  assert.ok(
    legacyScriptTests.length > 0,
    'Expected tracked legacy scripts/test_*.ts or scripts/test-*.ts files',
  );

  const { included, envExcluded, quarantined } = discoverTestFiles(REPO_ROOT);
  const includedSet = new Set(included);
  const envExcludedSet = new Set(envExcluded.map((e) => e.file));
  const quarantinedSet = new Set(quarantined.map((e) => e.file));

  const orphaned = legacyScriptTests.filter(
    (file) => !includedSet.has(file) && !envExcludedSet.has(file) && !quarantinedSet.has(file),
  );
  assert.deepStrictEqual(
    orphaned,
    [],
    `Tracked legacy script tests outside scripts/archive/ were orphaned from discovery: ${orphaned.join(', ')}`,
  );

  for (const excludedPath of [
    'scripts/qa/test-lh-dev.mjs',
    'scripts/test-lh-profile.mjs',
    'scripts/qa/test-phase-b-collapsed.mjs',
  ]) {
    assert.ok(
      !includedSet.has(excludedPath),
      `Browser/Lighthouse script must remain outside blocking CI discovery: ${excludedPath}`,
    );
  }
  for (const file of included) {
    assert.ok(
      !file.startsWith('scripts/archive/'),
      `Archived script must never enter blocking CI discovery: ${file}`,
    );
  }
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
      if (!includedSet.has(file) && !ENV_EXCLUDED_TESTS.has(file) && !QUARANTINED_TESTS.has(file)) {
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

test('EXCLUDED_TESTS is the disjoint union of ENV_EXCLUDED_TESTS and QUARANTINED_TESTS', () => {
  assert.equal(
    EXCLUDED_TESTS.size,
    ENV_EXCLUDED_TESTS.size + QUARANTINED_TESTS.size,
    'EXCLUDED_TESTS must be the disjoint union of ENV_EXCLUDED_TESTS and QUARANTINED_TESTS',
  );

  const { excluded, envExcluded, quarantined } = discoverTestFiles(REPO_ROOT);
  assert.equal(
    excluded.length,
    envExcluded.length + quarantined.length,
    'discoverTestFiles().excluded must equal envExcluded + quarantined',
  );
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
  assert.equal(appendStepSummary(markdown, '   '), false);
  assert.equal(appendStepSummary(markdown, null), false);

  const prevStepSummary = process.env.GITHUB_STEP_SUMMARY;
  delete process.env.GITHUB_STEP_SUMMARY;
  try {
    assert.equal(appendStepSummary(markdown, undefined), false);
    assert.equal(appendStepSummary(markdown), false);
  } finally {
    if (prevStepSummary === undefined) {
      delete process.env.GITHUB_STEP_SUMMARY;
    } else {
      process.env.GITHUB_STEP_SUMMARY = prevStepSummary;
    }
  }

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

  const escapedMarkdown = formatQuarantineSummaryMarkdown([
    {
      file: 'scripts/a\\|b`c\nd.test.ts',
      passed: true,
      exitCode: 0,
      durationMs: 100,
    },
  ]);
  const expectedEscapedCell = '`scripts/a\\\\\\|b\\`c d.test.ts`';
  assert.ok(
    escapedMarkdown.includes(`| ${expectedEscapedCell} | PASS |`),
    `Expected backslashes, pipes, backticks, and newlines to be escaped in table row, got:\n${escapedMarkdown}`,
  );
  assert.ok(
    escapedMarkdown.includes(`- ${expectedEscapedCell}`),
    `Expected backslashes, pipes, backticks, and newlines to be escaped in promotion list, got:\n${escapedMarkdown}`,
  );
});

test('writeStepSummary writes quarantine banner on unsharded runs and shard 1 only', () => {
  const { included, envExcluded, quarantined } = discoverTestFiles(REPO_ROOT);
  const tempDir = mkdtempSync(join(tmpdir(), 'capewise-step-summary-'));
  try {
    const unshardedPath = join(tempDir, 'unsharded.md');
    assert.equal(
      writeStepSummary({
        includedCount: included.length,
        envExcluded,
        quarantined,
        shard: null,
        summaryPath: '',
      }),
      false,
      'Empty summaryPath must be a no-op',
    );
    assert.equal(
      writeStepSummary({
        includedCount: included.length,
        envExcluded,
        quarantined,
        shard: null,
        summaryPath: unshardedPath,
      }),
      true,
      'Unsharded run with summaryPath must write banner',
    );

    const unshardedContent = readFileSync(unshardedPath, 'utf8');
    assert.match(unshardedContent, /Quarantined failing suites \(17\)/);
    assert.match(unshardedContent, /Environment-excluded suites \(12\)/);
    for (const file of QUARANTINED_TESTS.keys()) {
      assert.ok(
        unshardedContent.includes(file),
        `Expected quarantined suite ${file} in step summary banner`,
      );
    }
    for (const file of ENV_EXCLUDED_TESTS.keys()) {
      assert.ok(
        unshardedContent.includes(file),
        `Expected environment-excluded suite ${file} in step summary banner`,
      );
    }

    const shardedPath = join(tempDir, 'sharded.md');
    assert.equal(
      writeStepSummary({
        includedCount: included.length,
        envExcluded,
        quarantined,
        shard: { index: 1, total: 4 },
        summaryPath: shardedPath,
      }),
      true,
      'Shard 1/4 must write banner',
    );
    for (const shardIndex of [2, 3, 4]) {
      assert.equal(
        writeStepSummary({
          includedCount: included.length,
          envExcluded,
          quarantined,
          shard: { index: shardIndex, total: 4 },
          summaryPath: shardedPath,
        }),
        false,
        `Shard ${shardIndex}/4 must not duplicate banner`,
      );
    }

    const shardedContent = readFileSync(shardedPath, 'utf8');
    const headingMatches = shardedContent.match(/### Test Discovery Quarantine Summary/g) ?? [];
    assert.equal(headingMatches.length, 1, 'Banner must appear exactly once across shards 1..4');

    const emptyBanner = formatQuarantineSummary({
      includedCount: 10,
      envExcluded: [],
      quarantined: [],
      shard: null,
    });
    assert.match(emptyBanner, /Quarantined failing suites \(0\)/);

    const escapedBanner = formatQuarantineSummary({
      includedCount: 1,
      envExcluded: [],
      quarantined: [
        {
          file: 'scripts/a\\|b.test.ts',
          reason: 'Escapes \\, |, and \\| across\nlines',
        },
      ],
      shard: null,
    });
    assert.ok(
      escapedBanner.includes('| `scripts/a\\\\\\|b.test.ts` | Escapes \\\\, \\|, and \\\\\\| across lines |'),
      `Expected backslashes, pipes, and newlines to be escaped cleanly, got:\n${escapedBanner}`,
    );
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('CLI appends GITHUB_STEP_SUMMARY on shard 1 and unsharded runs without duplicating on shards 2..4', () => {
  const tempDir = mkdtempSync(join(tmpdir(), 'capewise-cli-summary-'));
  const runnerPath = resolve(REPO_ROOT, 'scripts/qa/run-discovered-tests.mjs');
  try {
    const shardedSummary = join(tempDir, 'ci-shards.md');
    for (const shard of ['1/4', '2/4', '3/4', '4/4']) {
      execFileSync(process.execPath, [runnerPath, '--list', `--shard=${shard}`], {
        cwd: REPO_ROOT,
        env: { ...process.env, GITHUB_STEP_SUMMARY: shardedSummary },
        encoding: 'utf8',
      });
    }
    const shardedText = readFileSync(shardedSummary, 'utf8');
    const headings = shardedText.match(/### Test Discovery Quarantine Summary/g) ?? [];
    assert.equal(headings.length, 1, 'CLI must append summary banner once for shards 1..4');
    for (const file of QUARANTINED_TESTS.keys()) {
      assert.ok(shardedText.includes(file), `CLI summary missing quarantined suite: ${file}`);
    }

    const unshardedSummary = join(tempDir, 'unsharded.md');
    execFileSync(process.execPath, [runnerPath, '--list'], {
      cwd: REPO_ROOT,
      env: { ...process.env, GITHUB_STEP_SUMMARY: unshardedSummary },
      encoding: 'utf8',
    });
    const unshardedText = readFileSync(unshardedSummary, 'utf8');
    assert.match(unshardedText, /### Test Discovery Quarantine Summary/);
    assert.match(unshardedText, /unsharded run/);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});
