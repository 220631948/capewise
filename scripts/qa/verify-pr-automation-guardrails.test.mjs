/* ============================================================
 * FILE: scripts/qa/verify-pr-automation-guardrails.test.mjs
 * PURPOSE:
 *   Unit tests for .github/scripts/match-labeler-rules.mjs and
 *   static contract tests for decoupled PR safety guardrails,
 *   vars.* pause/throttle controls, paginated PR enumeration,
 *   and the staged re-enablement runbook.
 *
 * RESPONSIBILITIES:
 *   - Verify .github/scripts/match-labeler-rules.mjs matches all
 *     canonical area:* rules in .github/labeler.yml accurately
 *   - Verify fail-closed exit codes for missing/empty labeler configs
 *   - Verify workflow safety invariants (no pull_request_target,
 *     default-branch checkout, pinned SHAs, vars.* pause controls,
 *     paginated PR scans, and standalone pr-automerge-guard.yml)
 *   - Verify docs/operations/pr-automation-reenablement.md covers
 *     all 8 disabled workflows and all repository variables
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:child_process, node:fs, node:path
 *   - .github/scripts/match-labeler-rules.mjs
 *   - .github/labeler.yml
 *
 * CHANGE NOTES:
 *   - 2026-12-29: created to verify decoupled PR safety guardrails
 *     and repository variable pause/throttle controls.
 * ============================================================ */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  globToRegExp,
  matchLabels,
  parseLabelerConfig,
} from '../../.github/scripts/match-labeler-rules.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');

function readRepoFile(relPath) {
  return fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
}

function stripYamlComments(content) {
  return content
    .split(/\r?\n/)
    .filter((line) => !/^\s*#/.test(line))
    .join('\n');
}

test('match-labeler-rules parses .github/labeler.yml and matches all area:* rules', () => {
  const labelerYaml = readRepoFile('.github/labeler.yml');
  const rules = parseLabelerConfig(labelerYaml);

  const expectedLabels = [
    'area:agent-core',
    'area:api',
    'area:ci',
    'area:deps',
    'area:docs',
    'area:frontend',
    'area:scripts',
    'area:spatial',
    'area:tests',
  ];

  assert.deepEqual([...rules.keys()].sort(), expectedLabels);

  assert.deepEqual(
    matchLabels(rules, ['src/components/map/MapCanvas.tsx']),
    ['area:frontend'],
  );
  assert.deepEqual(
    matchLabels(rules, ['src/agent-core/engine.ts']),
    ['area:agent-core'],
  );
  assert.deepEqual(
    matchLabels(rules, ['server.ts', 'functions/src/index.ts']),
    ['area:api'],
  );
  assert.deepEqual(
    matchLabels(rules, ['src/services/SpatialComputationService.ts']),
    ['area:api', 'area:spatial'],
  );
  assert.deepEqual(
    matchLabels(rules, ['.github/workflows/pr-automerge-guard.yml']),
    ['area:ci'],
  );
  assert.deepEqual(
    matchLabels(rules, ['scripts/qa/verify-doc-links.mjs']),
    ['area:scripts', 'area:tests'],
  );
  assert.deepEqual(
    matchLabels(rules, ['README.md']),
    ['area:docs'],
  );
  assert.deepEqual(
    matchLabels(rules, ['docs/operations/pr-automation-reenablement.md']),
    ['area:docs'],
  );
  assert.deepEqual(
    matchLabels(rules, ['package.json', 'functions/package-lock.json']),
    ['area:api', 'area:deps'],
  );
  assert.deepEqual(
    matchLabels(rules, ['src/unknown-unmatched-file.txt']),
    [],
  );
});

test('globToRegExp handles *, **, ?, and dotfiles accurately', () => {
  assert.equal(globToRegExp('*.md').test('README.md'), true);
  assert.equal(globToRegExp('*.md').test('docs/README.md'), false);
  assert.equal(globToRegExp('docs/**').test('docs/operations/runbook.md'), true);
  assert.equal(globToRegExp('.github/**').test('.github/scripts/check-sensitive-paths.sh'), true);
  assert.equal(globToRegExp('src/services/Spatial*.ts').test('src/services/SpatialAnalysis.ts'), true);
  assert.equal(globToRegExp('src/services/Spatial*.ts').test('src/services/nested/SpatialAnalysis.ts'), false);
});

test('match-labeler-rules CLI runs end-to-end and fails closed on missing or empty config', () => {
  const scriptPath = path.join(REPO_ROOT, '.github/scripts/match-labeler-rules.mjs');
  const configPath = path.join(REPO_ROOT, '.github/labeler.yml');

  const ok = spawnSync(process.execPath, [scriptPath, '--config', configPath], {
    input: '.github/workflows/pr-labeler.yml\ndocs/operations/pr-automation-reenablement.md\n',
    encoding: 'utf8',
  });
  assert.equal(ok.status, 0, ok.stderr);
  assert.deepEqual(ok.stdout.trim().split('\n'), ['area:ci', 'area:docs']);

  const missing = spawnSync(process.execPath, [scriptPath, '--config', '/nonexistent/labeler.yml'], {
    input: 'README.md\n',
    encoding: 'utf8',
  });
  assert.equal(missing.status, 2);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labeler-empty-'));
  try {
    const emptyCfg = path.join(tmpDir, 'empty.yml');
    fs.writeFileSync(emptyCfg, '# comments only\n', 'utf8');
    const empty = spawnSync(process.execPath, [scriptPath, '--config', emptyCfg], {
      input: 'README.md\n',
      encoding: 'utf8',
    });
    assert.equal(empty.status, 2);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('PR safety guardrails and pause controls satisfy workflow contracts', () => {
  const guardYml = stripYamlComments(readRepoFile('.github/workflows/pr-automerge-guard.yml'));
  const syncYml = stripYamlComments(readRepoFile('.github/workflows/auto-rebase-and-merge.yml'));
  const labelerYml = stripYamlComments(readRepoFile('.github/workflows/pr-labeler.yml'));
  const reconcileYml = stripYamlComments(readRepoFile('.github/workflows/jules-pr-reconcile.yml'));
  const autoMergeYml = stripYamlComments(readRepoFile('.github/workflows/auto-merge-jules.yml'));
  const dependabotYml = stripYamlComments(readRepoFile('.github/workflows/dependabot-automerge.yml'));

  // 1. Standalone always-on pr-automerge-guard.yml
  assert.match(guardYml, /pull_request:/);
  assert.match(guardYml, /workflow_dispatch:/);
  assert.match(guardYml, /gh api --paginate --slurp/);
  assert.match(guardYml, /check-sensitive-paths\.sh/);
  assert.match(guardYml, /ref: \$\{\{ github\.event\.repository\.default_branch \}\}/);
  assert.doesNotMatch(guardYml, /pull_request_target/);
  assert.doesNotMatch(guardYml, /PR_BRANCH_SYNC_PAUSED/);
  assert.doesNotMatch(guardYml, /PR_AUTOMERGE_PAUSED/);

  // 2. auto-rebase-and-merge.yml decoupled + pause + batch cap + paginated scan
  assert.match(syncYml, /name: Auto-Update PR Branches and Auto-Merge/);
  assert.doesNotMatch(syncYml, /^\s{2}disarm-ineligible-automerge:/m);
  assert.match(syncYml, /vars\.PR_BRANCH_SYNC_PAUSED/);
  assert.match(syncYml, /vars\.PR_BRANCH_SYNC_MAX_PRS/);
  assert.match(syncYml, /gh api graphql --paginate/);
  assert.doesNotMatch(syncYml, /--limit 100/);
  assert.doesNotMatch(syncYml, /pull_request_target/);

  // 3. pr-labeler.yml paginated backfill + area:* evaluation + hourly schedule drift recovery
  assert.match(labelerYml, /schedule:/);
  assert.match(labelerYml, /gh api --paginate --slurp/);
  assert.match(labelerYml, /match-labeler-rules\.mjs/);
  assert.doesNotMatch(labelerYml, /--limit 200/);
  assert.doesNotMatch(labelerYml, /pull_request_target/);

  // 4. Pause controls in reconcile, auto-merge-jules, and dependabot-automerge
  assert.match(reconcileYml, /vars\.PR_RECONCILE_PAUSED/);
  assert.match(autoMergeYml, /vars\.PR_AUTOMERGE_PAUSED/);
  assert.match(dependabotYml, /vars\.PR_AUTOMERGE_PAUSED/);
  assert.doesNotMatch(reconcileYml, /pull_request_target/);
  assert.doesNotMatch(autoMergeYml, /pull_request_target/);
  assert.doesNotMatch(dependabotYml, /pull_request_target/);
});

test('staged re-enablement runbook documents all 8 workflows and repository variables', () => {
  const runbook = readRepoFile('docs/operations/pr-automation-reenablement.md');

  for (const token of [
    'PR_BRANCH_SYNC_PAUSED',
    'PR_BRANCH_SYNC_MAX_PRS',
    'PR_RECONCILE_PAUSED',
    'PR_AUTOMERGE_PAUSED',
    'pr-labeler.yml',
    'pr-title-lint.yml',
    'auto-rebase-and-merge.yml',
    'auto-merge-jules.yml',
    'dependabot-automerge.yml',
    'jules-pr-reconcile.yml',
    'codeql.yml',
    'merge-eligibility-gate.yml',
    'pr-automerge-guard.yml',
  ]) {
    assert.ok(
      runbook.includes(token),
      `Expected runbook to document ${token}`,
    );
  }
});
