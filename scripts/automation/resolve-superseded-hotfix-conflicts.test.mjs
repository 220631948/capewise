/**
 * ============================================================
 * FILE: scripts/automation/resolve-superseded-hotfix-conflicts.test.mjs
 * PURPOSE:
 *   Unit tests for `scripts/automation/resolve-superseded-hotfix-conflicts.mjs`,
 *   verifying CLI argument parsing, merge-tree conflict output parsing,
 *   superseded `vite/preload-helper` diff hunk verification, safety guardrails
 *   (drafts, forks, labels), and secondary-hotspot wave grouping.
 *
 * RESPONSIBILITIES:
 *   - Test `parseArgs` defaults (`--dry-run`) and `--apply` / `--limit` flags.
 *   - Test `parseMergeTreeConflictFiles` output parsing.
 *   - Test `isSupersededPreloadHelperOnlyDiff` against positive and negative diffs.
 *   - Test `classifyPrCandidate` across single-file, multi-file, non-vite, and guardrail cases.
 *   - Test `buildSecondaryHotspotWavePlan` ranking and grouping.
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered by `npm run test:discover`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./resolve-superseded-hotfix-conflicts.mjs
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseArgs,
  parseMergeTreeConflictFiles,
  isSupersededPreloadHelperOnlyDiff,
  classifyPrCandidate,
  buildSecondaryHotspotWavePlan,
} from './resolve-superseded-hotfix-conflicts.mjs';

describe('resolve-superseded-hotfix-conflicts', () => {
  it('defaults to dry-run and parses --apply and --limit', () => {
    const def = parseArgs([]);
    assert.equal(def.dryRun, true);
    assert.equal(def.apply, false);
    assert.equal(def.limit, null);
    assert.equal(def.base, 'master');

    const applied = parseArgs(['--apply', '--limit', '5', '--base=master']);
    assert.equal(applied.dryRun, false);
    assert.equal(applied.apply, true);
    assert.equal(applied.limit, 5);
    assert.equal(applied.base, 'master');

    assert.throws(() => parseArgs(['--limit', '0']), /Invalid --limit/);
    assert.throws(() => parseArgs(['--unknown-flag']), /Unknown argument/);
  });

  it('parses git merge-tree --write-tree --name-only --no-messages output', () => {
    const stdout = [
      '4b825dc642cb6eb9a060e54bf8d69288fbee4904',
      'vite.config.ts',
      'server.ts',
      'vite.config.ts',
      '',
    ].join('\n');

    assert.deepEqual(parseMergeTreeConflictFiles(stdout), ['server.ts', 'vite.config.ts']);
    assert.deepEqual(parseMergeTreeConflictFiles('4b825dc642cb6eb9a060e54bf8d69288fbee4904\n'), []);
  });

  it('accepts pure vite/preload-helper superseded hunks in vite.config.ts', () => {
    const diff = `diff --git a/vite.config.ts b/vite.config.ts
index 0bdd59208..17338495d 100644
--- a/vite.config.ts
+++ b/vite.config.ts
@@ -86,0 +87,4 @@
+ *   - 2026-12-29: Pinned \`\\0vite/preload-helper.js\` into \`vendor-react\` so Vite 8
+ *     Rolldown never assigns the shared dynamic-import preload helper to the lazy
+ *     \`vendor-motion\` chunk (which otherwise forces \`index-*.js\` and \`index.html\`
+ *     to eagerly preload \`vendor-motion\`).
@@ -116,0 +121 @@
+    id.includes('vite/preload-helper') ||
@@ -254 +259 @@
-                test: /\\/node_modules\\/(?:react|react-dom|react-router)(?:\\/|$)/,
+                test: /(?:\\0?vite\\/preload-helper(?:\\.js)?$|\\/node_modules\\/(?:react|react-dom|react-router)(?:\\/|$))/,
`;
    const res = isSupersededPreloadHelperOnlyDiff(diff);
    assert.equal(res.eligible, true, res.reason);
  });

  it('rejects vite.config.ts diffs that also modify unrelated config lines', () => {
    const diff = `diff --git a/vite.config.ts b/vite.config.ts
--- a/vite.config.ts
+++ b/vite.config.ts
@@ -116,0 +121 @@
+    id.includes('vite/preload-helper') ||
@@ -320,0 +326 @@
+        '/api/custom-proxy': { target: 'http://localhost:4000' },
`;
    const res = isSupersededPreloadHelperOnlyDiff(diff);
    assert.equal(res.eligible, false);
    assert.match(res.reason, /Non-preload-helper code added/);
  });

  it('enforces draft, fork, do-not-merge, and no-autoupdate guardrails', () => {
    const validDiff = `+++ b/vite.config.ts\n+    id.includes('vite/preload-helper') ||\n`;

    const draft = classifyPrCandidate(
      { number: 1, isDraft: true, isCrossRepository: false, labels: [] },
      ['vite.config.ts'],
      validDiff,
      '220631948',
    );
    assert.equal(draft.status, 'skipped_guardrail');

    const fork = classifyPrCandidate(
      { number: 2, isDraft: false, isCrossRepository: true, labels: [] },
      ['vite.config.ts'],
      validDiff,
      '220631948',
    );
    assert.equal(fork.status, 'skipped_guardrail');

    const labeled = classifyPrCandidate(
      { number: 3, isDraft: false, isCrossRepository: false, labels: ['no-autoupdate'] },
      ['vite.config.ts'],
      validDiff,
      '220631948',
    );
    assert.equal(labeled.status, 'skipped_guardrail');

    const eligible = classifyPrCandidate(
      { number: 4, isDraft: false, isCrossRepository: false, labels: ['auto-merge'] },
      ['vite.config.ts'],
      validDiff,
      '220631948',
    );
    assert.equal(eligible.status, 'eligible_single_file');

    const multiFile = classifyPrCandidate(
      { number: 5, isDraft: false, isCrossRepository: false, labels: [] },
      ['server.ts', 'vite.config.ts'],
      validDiff,
      '220631948',
    );
    assert.equal(multiFile.status, 'multi_file_vite_conflict');
    assert.deepEqual(multiFile.secondaryFiles, ['server.ts']);

    const nonVite = classifyPrCandidate(
      { number: 6, isDraft: false, isCrossRepository: false, labels: [] },
      ['package.json'],
      '',
      '220631948',
    );
    assert.equal(nonVite.status, 'non_vite_conflict');
  });

  it('groups multi-file PRs into a ranked secondary-hotspot wave plan', () => {
    const plan = buildSecondaryHotspotWavePlan([
      {
        pr: { number: 10, headRefName: 'feat/a', title: 'A' },
        conflictFiles: ['vite.config.ts', 'server.ts'],
        secondaryFiles: ['server.ts'],
      },
      {
        pr: { number: 11, headRefName: 'feat/b', title: 'B' },
        conflictFiles: ['vite.config.ts', 'server.ts', 'package.json'],
        secondaryFiles: ['server.ts', 'package.json'],
      },
      {
        pr: { number: 12, headRefName: 'feat/c', title: 'C' },
        conflictFiles: ['vite.config.ts', 'package.json'],
        secondaryFiles: ['package.json'],
      },
      {
        pr: { number: 13, headRefName: 'feat/d', title: 'D' },
        conflictFiles: ['vite.config.ts', 'server.ts'],
        secondaryFiles: ['server.ts'],
      },
    ]);

    assert.equal(plan.totalMultiFilePrs, 4);
    assert.equal(plan.waves.length, 2);
    assert.equal(plan.waves[0].hotspot, 'server.ts');
    assert.equal(plan.waves[0].prCount, 3);
    assert.deepEqual(
      plan.waves[0].prs.map((p) => p.number),
      [10, 11, 13],
    );
    assert.equal(plan.waves[1].hotspot, 'package.json');
    assert.equal(plan.waves[1].prCount, 1);
  });
});
