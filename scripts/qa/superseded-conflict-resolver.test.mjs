#!/usr/bin/env node
/**
 * ============================================================
 * FILE: scripts/qa/superseded-conflict-resolver.test.mjs
 * PURPOSE:
 *   Unit and bare-Git integration tests for:
 *     - .github/scripts/verify-superseded-diff.py
 *     - .github/scripts/resolve-superseded-conflicts.sh
 *     - .github/workflows/auto-rebase-and-merge.yml invariants
 *     - .github/workflows/jules-pr-reconcile.yml pagination & dynamic hotspots
 *
 * RESPONSIBILITIES:
 *   - Verify 100% line-level diff signature verification (accepting real
 *     `vite/preload-helper` variants and failing closed on any extra edit)
 *   - Verify bare-Git plumbing resolution against local bare Git remotes
 *     (dry-run, live fast-forward merge commit, preserving unrelated PR edits,
 *     rejecting multi-file / non-allowlisted / signature-mismatch PRs,
 *     enforcing bounded --max-batch, and failing closed without APP_TOKEN)
 *   - Verify dynamic hotspot detection (>= 5 colliding PRs + critical files)
 *   - Verify workflow security invariants (no `--limit 100`, no `--force`,
 *     `.github/sensitive-paths.txt` preserves `vite.config`)
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered by `npm run test:discover` (`scripts/qa/run-discovered-tests.mjs`)
 *   and executed in CI `jobs.tests`.
 *
 * DEPENDENCIES:
 *   - node:assert/strict, node:child_process, node:fs, node:os, node:path, node:test
 *   - git, bash, jq, python3
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created alongside bare-Git superseded conflict resolver
 *     and dynamic conflict triage workflows.
 * ============================================================
 */

import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = resolve(dirname(__filename), '..', '..');
const VERIFIER_PY = join(REPO_ROOT, '.github', 'scripts', 'verify-superseded-diff.py');
const RESOLVER_SH = join(REPO_ROOT, '.github', 'scripts', 'resolve-superseded-conflicts.sh');
const AUTO_REBASE_YML = join(REPO_ROOT, '.github', 'workflows', 'auto-rebase-and-merge.yml');
const RECONCILE_YML = join(REPO_ROOT, '.github', 'workflows', 'jules-pr-reconcile.yml');
const SENSITIVE_PATHS_TXT = join(REPO_ROOT, '.github', 'sensitive-paths.txt');

const BASE_VITE_CONFIG = `/**
 * ============================================================
 * FILE: vite.config.ts
 * CHANGE NOTES:
 *   - 2026-12-23: Removed static vendor-icons manualChunk.
 * ============================================================
 */
import react from '@vitejs/plugin-react';
import {defineConfig} from 'vite';

function manualChunks(id: string): string | undefined {
  // ── React core & router (vendor-react) ─────────────────────────────────────
  if (
    id.includes('/node_modules/react/') ||
    id.includes('/node_modules/react-dom/')
  ) {
    return 'vendor-react';
  }
  if (
    id.includes('/@radix-ui/react-slot/') ||
    id.includes('/node_modules/tslib/')
  ) {
    return 'vendor-react';
  }
  return undefined;
}

export default defineConfig(() => ({
  plugins: [react()],
  build: {
    chunkSizeWarningLimit: 2500,
    rollupOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'vendor-react',
              test: /\\/node_modules\\/(?:react|react-dom|tslib)(?:\\/|$)/,
              priority: 20,
            },
            { name: manualChunks, debugName: 'manual-chunks' },
          ],
        },
      },
    },
  },
}));
`;

const MASTER_VITE_CONFIG = `/**
 * ============================================================
 * FILE: vite.config.ts
 * CHANGE NOTES:
 *   - 2026-12-23: Removed static vendor-icons manualChunk.
 *   - 2026-12-29: Pinned \`\\0vite/preload-helper.js\` into \`vendor-react\` so Vite 8
 *     Rolldown never assigns it to \`vendor-motion\`.
 * ============================================================
 */
import react from '@vitejs/plugin-react';
import {defineConfig} from 'vite';

function manualChunks(id: string): string | undefined {
  // ── React core, router & Vite preload helper (vendor-react) ────────────────
  if (
    id.includes('vite/preload-helper') ||
    id.includes('/node_modules/react/') ||
    id.includes('/node_modules/react-dom/')
  ) {
    return 'vendor-react';
  }
  if (
    id.includes('/@radix-ui/react-slot/') ||
    id.includes('/node_modules/tslib/')
  ) {
    return 'vendor-react';
  }
  return undefined;
}

export default defineConfig(() => ({
  plugins: [react()],
  build: {
    chunkSizeWarningLimit: 2500,
    rollupOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'vendor-react',
              test: /(?:\\0?vite\\/preload-helper(?:\\.js)?$|\\/node_modules\\/(?:react|react-dom|tslib)(?:\\/|$))/,
              priority: 20,
            },
            { name: manualChunks, debugName: 'manual-chunks' },
          ],
        },
      },
    },
  },
}));
`;

// Independent PR variant of the same vite/preload-helper patch (collides with MASTER_VITE_CONFIG).
const PR_SUPERSEDED_VITE_CONFIG = `/**
 * ============================================================
 * FILE: vite.config.ts
 * CHANGE NOTES:
 *   - 2026-12-23: Removed static vendor-icons manualChunk.
 *   - 2026-12-29: Pin vite/preload-helper into vendor-react to prevent eager vendor-motion preload.
 * ============================================================
 */
import react from '@vitejs/plugin-react';
import {defineConfig} from 'vite';

function manualChunks(id: string): string | undefined {
  // ── React core & router (vendor-react) ─────────────────────────────────────
  if (
    id === '\\0vite/preload-helper.js' ||
    id.includes('/node_modules/react/') ||
    id.includes('/node_modules/react-dom/')
  ) {
    return 'vendor-react';
  }
  if (
    id.includes('/@radix-ui/react-slot/') ||
    id.includes('/node_modules/tslib/') ||
    id.includes('vite/modulepreload-polyfill')
  ) {
    return 'vendor-react';
  }
  return undefined;
}

export default defineConfig(() => ({
  plugins: [react()],
  build: {
    chunkSizeWarningLimit: 2500,
    rollupOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'vendor-react',
              test: /(?:^\\0vite\\/preload-helper\\.js$|\\/node_modules\\/(?:react|react-dom|tslib)(?:\\/|$))/,
              priority: 20,
            },
            { name: manualChunks, debugName: 'manual-chunks' },
          ],
        },
      },
    },
  },
}));
`;

// PR variant with an extra unrelated edit in vite.config.ts (MUST be rejected!).
const PR_EXTRA_EDIT_VITE_CONFIG = PR_SUPERSEDED_VITE_CONFIG.replace(
  'chunkSizeWarningLimit: 2500,',
  'chunkSizeWarningLimit: 3000,',
);

function git(cwd, args, extraEnv = {}) {
  return execFileSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test Author',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test Committer',
      GIT_COMMITTER_EMAIL: 'test@example.com',
      ...extraEnv,
    },
  }).trim();
}

function runVerifier(file, masterContent, diffText) {
  const dir = mkdtempSync(join(tmpdir(), 'verify-diff-test-'));
  try {
    const masterFile = join(dir, 'master.txt');
    const diffFile = join(dir, 'pr.diff');
    writeFileSync(masterFile, masterContent, 'utf8');
    writeFileSync(diffFile, diffText, 'utf8');
    return spawnSync('python3', [VERIFIER_PY, '--file', file, '--master-file', masterFile, '--diff-file', diffFile], {
      encoding: 'utf8',
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('verify-superseded-diff.py', () => {
  it('accepts valid vite/preload-helper superseded patch diffs', () => {
    const diff = `diff --git a/vite.config.ts b/vite.config.ts
index 1111111..2222222 100644
--- a/vite.config.ts
+++ b/vite.config.ts
@@ -5,0 +6 @@
+ *   - 2026-12-29: Pin vite/preload-helper into vendor-react.
@@ -13,0 +15 @@ function manualChunks(id: string): string | undefined {
+    id === '\\0vite/preload-helper.js' ||
@@ -21 +23,2 @@ function manualChunks(id: string): string | undefined {
-    id.includes('/node_modules/tslib/')
+    id.includes('/node_modules/tslib/') ||
+    id.includes('vite/modulepreload-polyfill')
@@ -36 +39 @@ export default defineConfig(() => ({
-              test: /\\/node_modules\\/(?:react|react-dom|tslib)(?:\\/|$)/,
+              test: /(?:^\\0vite\\/preload-helper\\.js$|\\/node_modules\\/(?:react|react-dom|tslib)(?:\\/|$))/,
`;
    const res = runVerifier('vite.config.ts', MASTER_VITE_CONFIG, diff);
    assert.equal(res.status, 0, `expected exit 0, got ${res.status}: ${res.stdout} ${res.stderr}`);
    assert.match(res.stdout, /MATCH:/);
  });

  it('accepts standalone if-block and standalone codeSplitting group for vite/preload-helper', () => {
    const diff = `diff --git a/vite.config.ts b/vite.config.ts
--- a/vite.config.ts
+++ b/vite.config.ts
@@ -12,0 +13,3 @@ function manualChunks(id: string): string | undefined {
+  if (id.includes('vite/preload-helper')) {
+    return 'vendor-react';
+  }
@@ -35,0 +39 @@ export default defineConfig(() => ({
+            { name: 'vendor-react', test: /\\0?vite\\/preload-helper/, priority: 25 },
`;
    const res = runVerifier('vite.config.ts', MASTER_VITE_CONFIG, diff);
    assert.equal(res.status, 0, `expected exit 0, got ${res.status}: ${res.stdout} ${res.stderr}`);
  });

  it('rejects PR diff with an extra unrelated edit in vite.config.ts', () => {
    const diff = `diff --git a/vite.config.ts b/vite.config.ts
--- a/vite.config.ts
+++ b/vite.config.ts
@@ -13,0 +14 @@ function manualChunks(id: string): string | undefined {
+    id.includes('vite/preload-helper') ||
@@ -30 +31 @@ export default defineConfig(() => ({
-    chunkSizeWarningLimit: 2500,
+    chunkSizeWarningLimit: 3000,
`;
    const res = runVerifier('vite.config.ts', MASTER_VITE_CONFIG, diff);
    assert.equal(res.status, 1);
    assert.match(res.stdout, /REJECT:/);
  });

  it('rejects PR diff adding an unrelated chunk rule in manualChunks', () => {
    const diff = `diff --git a/vite.config.ts b/vite.config.ts
--- a/vite.config.ts
+++ b/vite.config.ts
@@ -13,0 +14,2 @@ function manualChunks(id: string): string | undefined {
+    id.includes('vite/preload-helper') ||
+    id.includes('/node_modules/lodash/') ||
`;
    const res = runVerifier('vite.config.ts', MASTER_VITE_CONFIG, diff);
    assert.equal(res.status, 1);
    assert.match(res.stdout, /REJECT:/);
  });

  it('rejects empty diff, non-allowlisted file, and missing master marker', () => {
    assert.equal(runVerifier('vite.config.ts', MASTER_VITE_CONFIG, '').status, 1);
    assert.equal(runVerifier('server.ts', MASTER_VITE_CONFIG, '+console.log(1);\n').status, 1);
    const validDiff = `@@ -13,0 +14 @@\n+    id.includes('vite/preload-helper') ||\n`;
    assert.equal(runVerifier('vite.config.ts', BASE_VITE_CONFIG, validDiff).status, 1);
  });
});

describe('resolve-superseded-conflicts.sh (bare-Git integration)', () => {
  function createFixtureRepo() {
    const root = mkdtempSync(join(tmpdir(), 'superseded-resolver-fixture-'));
    const remoteBare = join(root, 'remote.git');
    const work = join(root, 'work');

    git(root, ['init', '--bare', '--initial-branch=master', remoteBare]);
    git(root, ['clone', remoteBare, work]);

    // Base commit (merge-base for all PRs)
    writeFileSync(join(work, 'vite.config.ts'), BASE_VITE_CONFIG, 'utf8');
    writeFileSync(join(work, 'server.ts'), 'export const VERSION = 1;\n', 'utf8');
    git(work, ['add', '.']);
    git(work, ['commit', '-m', 'base commit']);
    const baseSha = git(work, ['rev-parse', 'HEAD']);
    git(work, ['push', '-u', 'origin', 'master']);

    // Advance master with PR #1669 vite/preload-helper + server.ts change + master-only file
    writeFileSync(join(work, 'vite.config.ts'), MASTER_VITE_CONFIG, 'utf8');
    writeFileSync(join(work, 'server.ts'), 'export const VERSION = 2;\nexport const MASTER = true;\n', 'utf8');
    writeFileSync(join(work, 'master-only.txt'), 'from master\n', 'utf8');
    git(work, ['add', '.']);
    git(work, ['commit', '-m', 'master: land vite/preload-helper + server.ts']);
    const masterSha = git(work, ['rev-parse', 'HEAD']);
    git(work, ['push', 'origin', 'master']);

    const makeBranch = (name, files) => {
      git(work, ['checkout', '-B', name, baseSha]);
      for (const [rel, content] of Object.entries(files)) {
        writeFileSync(join(work, rel), content, 'utf8');
      }
      git(work, ['add', '.']);
      git(work, ['commit', '-m', `branch ${name}`]);
      const sha = git(work, ['rev-parse', 'HEAD']);
      git(work, ['push', 'origin', `${name}:refs/heads/${name}`]);
      return sha;
    };

    // PR #101: single-file vite.config.ts superseded conflict + clean PR feature file
    const pr101Sha = makeBranch('pr-101-single', {
      'vite.config.ts': PR_SUPERSEDED_VITE_CONFIG,
      'pr101-feature.txt': 'important PR feature work\n',
    });

    // PR #102: multi-file conflict (vite.config.ts + server.ts)
    const pr102Sha = makeBranch('pr-102-multi', {
      'vite.config.ts': PR_SUPERSEDED_VITE_CONFIG,
      'server.ts': 'export const VERSION = 99;\n',
    });

    // PR #103: non-vite.config.ts conflict (server.ts only)
    const pr103Sha = makeBranch('pr-103-non-vite', {
      'server.ts': 'export const VERSION = 42;\n',
    });

    // PR #104: vite.config.ts conflict WITH extra unrelated edit (chunkSizeWarningLimit)
    const pr104Sha = makeBranch('pr-104-extra-edit', {
      'vite.config.ts': PR_EXTRA_EDIT_VITE_CONFIG,
    });

    // PR #105: second single-file eligible PR (for --max-batch testing)
    const pr105Sha = makeBranch('pr-105-single-2', {
      'vite.config.ts': PR_SUPERSEDED_VITE_CONFIG,
      'pr105-feature.txt': 'second PR feature\n',
    });

    const prs = [
      {
        number: 101,
        state: 'OPEN',
        baseRefName: 'master',
        headRefName: 'pr-101-single',
        headRefOid: pr101Sha,
        isDraft: false,
        isCrossRepository: false,
        mergeable: 'CONFLICTING',
        mergeStateStatus: 'DIRTY',
        labels: [{ name: 'manual-review' }],
      },
      {
        number: 102,
        state: 'OPEN',
        baseRefName: 'master',
        headRefName: 'pr-102-multi',
        headRefOid: pr102Sha,
        isDraft: false,
        isCrossRepository: false,
        mergeable: 'CONFLICTING',
        mergeStateStatus: 'DIRTY',
        labels: [],
      },
      {
        number: 103,
        state: 'OPEN',
        baseRefName: 'master',
        headRefName: 'pr-103-non-vite',
        headRefOid: pr103Sha,
        isDraft: false,
        isCrossRepository: false,
        mergeable: 'CONFLICTING',
        mergeStateStatus: 'DIRTY',
        labels: [],
      },
      {
        number: 104,
        state: 'OPEN',
        baseRefName: 'master',
        headRefName: 'pr-104-extra-edit',
        headRefOid: pr104Sha,
        isDraft: false,
        isCrossRepository: false,
        mergeable: 'CONFLICTING',
        mergeStateStatus: 'DIRTY',
        labels: [],
      },
      {
        number: 105,
        state: 'OPEN',
        baseRefName: 'master',
        headRefName: 'pr-105-single-2',
        headRefOid: pr105Sha,
        isDraft: false,
        isCrossRepository: false,
        mergeable: 'CONFLICTING',
        mergeStateStatus: 'DIRTY',
        labels: [],
      },
      {
        number: 106,
        state: 'OPEN',
        baseRefName: 'master',
        headRefName: 'pr-101-single',
        headRefOid: pr101Sha,
        isDraft: true,
        isCrossRepository: false,
        mergeable: 'CONFLICTING',
        mergeStateStatus: 'DIRTY',
        labels: [],
      },
      {
        number: 107,
        state: 'OPEN',
        baseRefName: 'master',
        headRefName: 'pr-101-single',
        headRefOid: pr101Sha,
        isDraft: false,
        isCrossRepository: false,
        mergeable: 'CONFLICTING',
        mergeStateStatus: 'DIRTY',
        labels: [{ name: 'do-not-merge' }],
      },
      {
        number: 108,
        state: 'OPEN',
        baseRefName: 'master',
        headRefName: 'pr-101-single',
        headRefOid: pr101Sha,
        isDraft: false,
        isCrossRepository: true,
        mergeable: 'CONFLICTING',
        mergeStateStatus: 'DIRTY',
        labels: [],
      },
    ];

    const prsFile = join(root, 'prs.json');
    writeFileSync(prsFile, JSON.stringify(prs, null, 2), 'utf8');

    return { root, remoteBare, prsFile, masterSha, pr101Sha, pr102Sha, pr103Sha, pr104Sha, pr105Sha };
  }

  it('classifies backlog accurately in --dry-run mode without mutating any branch', () => {
    const fx = createFixtureRepo();
    try {
      const outJson = join(fx.root, 'dry-run-report.json');
      const summaryMd = join(fx.root, 'summary.md');

      const res = spawnSync(
        'bash',
        [
          RESOLVER_SH,
          '--prs-file',
          fx.prsFile,
          '--remote-url',
          fx.remoteBare,
          '--base-ref',
          'master',
          '--dry-run',
          '--output-json',
          outJson,
          '--summary-file',
          summaryMd,
        ],
        { encoding: 'utf8' },
      );

      assert.equal(res.status, 0, `dry-run failed: ${res.stdout}\n${res.stderr}`);
      const report = JSON.parse(readFileSync(outJson, 'utf8'));
      assert.equal(report.mode, 'Dry-run');
      assert.equal(report.counts.eligible_dry_run, 2); // #101, #105
      assert.equal(report.counts.resolved, 0);
      assert.equal(report.counts.skipped_multi_file, 1); // #102
      assert.equal(report.counts.skipped_non_allowlisted, 1); // #103
      assert.equal(report.counts.skipped_signature_mismatch, 1); // #104
      assert.equal(report.counts.skipped_ineligible, 3); // #106, #107, #108
      assert.equal(report.counts.errors, 0);

      // Confirm zero branches were mutated.
      assert.equal(git(fx.remoteBare, ['rev-parse', 'refs/heads/pr-101-single']), fx.pr101Sha);
      assert.equal(git(fx.remoteBare, ['rev-parse', 'refs/heads/pr-105-single-2']), fx.pr105Sha);
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  });

  it('resolves eligible single-file PR via bare-Git plumbing, preserves unrelated edits, respects --max-batch, and leaves rejected PRs untouched', () => {
    const fx = createFixtureRepo();
    try {
      const outJson = join(fx.root, 'live-report.json');
      const summaryMd = join(fx.root, 'live-summary.md');

      const livePrs = JSON.parse(readFileSync(fx.prsFile, 'utf8'));
      const orderedLivePrs = [
        ...livePrs.filter((p) => [102, 103, 104, 106, 107, 108].includes(p.number)),
        ...livePrs.filter((p) => [101, 105].includes(p.number)),
      ];
      const livePrsFile = join(fx.root, 'live-prs.json');
      writeFileSync(livePrsFile, JSON.stringify(orderedLivePrs, null, 2), 'utf8');

      const res = spawnSync(
        'bash',
        [
          RESOLVER_SH,
          '--prs-file',
          livePrsFile,
          '--remote-url',
          fx.remoteBare,
          '--base-ref',
          'master',
          '--max-batch',
          '1',
          '--output-json',
          outJson,
          '--summary-file',
          summaryMd,
        ],
        { encoding: 'utf8' },
      );

      assert.equal(res.status, 0, `live run failed: ${res.stdout}\n${res.stderr}`);
      const report = JSON.parse(readFileSync(outJson, 'utf8'));
      assert.equal(report.mode, 'Live');
      assert.equal(report.counts.resolved, 1); // #101
      assert.equal(report.counts.skipped_batch_limit, 1); // #105 capped by --max-batch 1
      assert.equal(report.counts.skipped_multi_file, 1); // #102
      assert.equal(report.counts.skipped_non_allowlisted, 1); // #103
      assert.equal(report.counts.skipped_signature_mismatch, 1); // #104
      assert.equal(report.counts.errors, 0);

      // Verify PR #101 now has a 2-parent merge commit advancing pr-101-single.
      const newPr101Sha = git(fx.remoteBare, ['rev-parse', 'refs/heads/pr-101-single']);
      assert.notEqual(newPr101Sha, fx.pr101Sha);
      const parents = git(fx.remoteBare, ['show', '-s', '--format=%P', newPr101Sha]).split(' ');
      assert.deepEqual(parents, [fx.pr101Sha, fx.masterSha]);

      // Verify unrelated PR feature file AND master-only file are both present.
      assert.equal(
        git(fx.remoteBare, ['show', `${newPr101Sha}:pr101-feature.txt`]),
        'important PR feature work',
      );
      assert.equal(
        git(fx.remoteBare, ['show', `${newPr101Sha}:master-only.txt`]),
        'from master',
      );

      // Verify vite.config.ts blob is byte-for-byte identical to master's blob.
      const masterBlob = git(fx.remoteBare, ['rev-parse', `${fx.masterSha}:vite.config.ts`]);
      const resolvedBlob = git(fx.remoteBare, ['rev-parse', `${newPr101Sha}:vite.config.ts`]);
      assert.equal(resolvedBlob, masterBlob);

      // Verify conflict state is cleared (merge-tree exits 0).
      const mt = spawnSync(
        'git',
        ['-C', fx.remoteBare, '-c', 'core.hooksPath=/dev/null', 'merge-tree', '--write-tree', fx.masterSha, newPr101Sha],
        { encoding: 'utf8' },
      );
      assert.equal(mt.status, 0, 'resolved PR branch must merge cleanly into master');

      // Verify rejected PR #104 (extra edit), #102 (multi-file), #103 (non-allowlisted), and #105 (batch limit) are untouched.
      assert.equal(git(fx.remoteBare, ['rev-parse', 'refs/heads/pr-104-extra-edit']), fx.pr104Sha);
      assert.equal(git(fx.remoteBare, ['rev-parse', 'refs/heads/pr-102-multi']), fx.pr102Sha);
      assert.equal(git(fx.remoteBare, ['rev-parse', 'refs/heads/pr-103-non-vite']), fx.pr103Sha);
      assert.equal(git(fx.remoteBare, ['rev-parse', 'refs/heads/pr-105-single-2']), fx.pr105Sha);

      // Verify Markdown summary was written.
      const summaryText = readFileSync(summaryMd, 'utf8');
      assert.match(summaryText, /Superseded Conflict Resolver \(Live\)/);
      assert.match(summaryText, /Resolved & pushed: 1/);
      assert.match(summaryText, /Skipped \(multi-file conflict\): 1/);
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  });
});

describe('workflow security and pagination invariants', () => {
  const stripYamlComments = (content) =>
    content
      .split('\n')
      .filter((line) => !line.trimStart().startsWith('#'))
      .join('\n');

  it('removes --limit 100 from auto-rebase-and-merge.yml and jules-pr-reconcile.yml', () => {
    const autoRebase = stripYamlComments(readFileSync(AUTO_REBASE_YML, 'utf8'));
    const reconcile = stripYamlComments(readFileSync(RECONCILE_YML, 'utf8'));

    assert.doesNotMatch(autoRebase, /--limit\s+100/);
    assert.doesNotMatch(reconcile, /--limit\s+100/);
    assert.match(autoRebase, /gh api graphql --paginate/);
    assert.match(reconcile, /gh api graphql --paginate/);
  });

  it('preserves workflow safety guardrails and vite.config sensitive path', () => {
    const autoRebase = stripYamlComments(readFileSync(AUTO_REBASE_YML, 'utf8'));
    const reconcile = stripYamlComments(readFileSync(RECONCILE_YML, 'utf8'));
    const resolver = stripYamlComments(readFileSync(RESOLVER_SH, 'utf8'));
    const sensitive = readFileSync(SENSITIVE_PATHS_TXT, 'utf8');

    assert.doesNotMatch(autoRebase, /pull_request_target/);
    assert.doesNotMatch(reconcile, /pull_request_target/);
    assert.doesNotMatch(resolver, /--force/);
    assert.match(resolver, /core\.hooksPath=\/dev\/null/);
    assert.match(reconcile, /conflict:vite-config/);
    assert.match(reconcile, /Dynamic Conflict Hotspots/);
    assert.match(sensitive, /^vite\.config$/m);
  });

  it('dynamically detects hotspots colliding across >= 5 PRs in jules-pr-reconcile.yml jq logic', () => {
    const rows = [];
    for (let i = 1; i <= 6; i++) {
      rows.push({
        number: i,
        base: 'master',
        head_ref: `feat/pr-${i}`,
        changed_files: 3,
        total_conflicts: i <= 5 ? 3 : 2,
        conflicting_files:
          i <= 5
            ? ['vite.config.ts', 'server.ts', 'src/components/SectionalUnitsTab.tsx']
            : ['vite.config.ts', 'src/rare.ts'],
      });
    }
    const jsonl = rows.map((r) => JSON.stringify(r)).join('\n') + '\n';
    const reconcile = readFileSync(RECONCILE_YML, 'utf8');
    const jqMatch = reconcile.match(/jq -s --argjson threshold "\$HOTSPOT_THRESHOLD" '([\s\S]*?)' "\$RAW_ROWS_FILE"/);
    assert.ok(jqMatch, 'expected dynamic hotspot jq program in jules-pr-reconcile.yml');

    const res = spawnSync('jq', ['-s', '--argjson', 'threshold', '5', jqMatch[1]], {
      input: jsonl,
      encoding: 'utf8',
    });
    assert.equal(res.status, 0, `jq failed: ${res.stderr}`);
    const parsed = JSON.parse(res.stdout);

    const hotspotFiles = parsed.hotspots.map((h) => h.file);
    assert.deepEqual(hotspotFiles, [
      'vite.config.ts',
      'server.ts',
      'src/components/SectionalUnitsTab.tsx',
    ]);
    assert.equal(parsed.hotspots[0].tag, 'conflict:vite-config');
    assert.equal(parsed.hotspots[1].tag, 'conflict:server-ts');
    assert.equal(parsed.hotspots[2].tag, 'conflict:sectionalunitstab-tsx');
    assert.equal(parsed.hotspots[2].is_dynamic_hotspot, true);
    assert.equal(parsed.hotspots[2].is_critical, false);

    // PR #1 should have all 3 tags; PR #6 should only have conflict:vite-config (src/rare.ts has count=1 < 5).
    assert.deepEqual(parsed.triage_map['1'].hot_tags, [
      'conflict:sectionalunitstab-tsx',
      'conflict:server-ts',
      'conflict:vite-config',
    ]);
    assert.deepEqual(parsed.triage_map['6'].hot_tags, ['conflict:vite-config']);
  });
});
