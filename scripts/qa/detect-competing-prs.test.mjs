/**
 * ============================================================
 * FILE: scripts/qa/detect-competing-prs.test.mjs
 * PURPOSE:
 *   Unit and bare-repository integration tests for the shared PR overlap
 *   detector and auto-merge conflict gate (`scripts/qa/detect-competing-prs.mjs`).
 *
 * RESPONSIBILITIES:
 *   - Verify Jaccard similarity math and 0.5 threshold boundary
 *   - Verify connected cluster construction and non-conflict exclusion
 *   - Verify duplicate-candidate vs. feature-overlap classification
 *   - Verify deterministic winner selection and maintainer overrides
 *   - Verify stale competing-label cleanup plans
 *   - Verify >100 PR GraphQL pagination and a 137-PR / 27-cluster / 6-dual-armed fixture
 *   - Verify real bare-repo `git merge-tree --write-tree` conflict detection
 *     with `core.hooksPath=/dev/null`
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered by `npm run test:discover` and executed directly via
 *   `node --test scripts/qa/detect-competing-prs.test.mjs`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:child_process, node:fs, node:os, node:path
 *   - ./detect-competing-prs.mjs
 *
 * DATA FLOW:
 *   Input:  Synthetic PR graphs, paginated mock responses, and temp bare Git repos
 *   Output: Pass/fail test assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Initial unit and bare-git test suite.
 *   - 2026-12-31: Added URL hostname validation tests for `extractTaskLinks`.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  AUTOMERGE_BLOCK_COMMENT_MARKER,
  COMPETING_COMMENT_MARKER,
  LABEL_COMPETING,
  LABEL_DUPLICATE_CANDIDATE,
  analyzeCompetingPrs,
  analyzeFixtureObject,
  buildConnectedClusters,
  classifyPair,
  computeChangedFilesInBareRepo,
  computeJaccard,
  computeLabelSyncPlan,
  evaluatePrGate,
  extractTaskLinks,
  fetchOpenPullRequests,
  findCandidatePairs,
  formatAutoMergeBlockComment,
  formatClusterComment,
  formatStepSummaryMarkdown,
  runGitMergeTree,
  selectClusterWinner,
} from './detect-competing-prs.mjs';

function makePr(overrides) {
  return {
    number: 100,
    title: 'feat: default PR',
    body: '',
    state: 'OPEN',
    isDraft: false,
    headRefName: 'feat/default',
    baseRefName: 'master',
    headRefOid: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    mergeable: 'MERGEABLE',
    mergeStateStatus: 'CLEAN',
    labels: ['auto-merge'],
    hasAutoMerge: false,
    ciConclusion: 'success',
    files: ['src/a.ts'],
    ...overrides,
  };
}

test('computeJaccard handles identical, partial, 0.5 boundary, disjoint, and empty sets', () => {
  assert.equal(computeJaccard(['a.ts', 'b.ts'], ['a.ts', 'b.ts']), 1);
  assert.equal(computeJaccard(['a.ts', 'b.ts'], ['b.ts', 'c.ts']), 0.3333);
  assert.equal(computeJaccard(['a.ts', 'b.ts'], ['a.ts']), 0.5);
  assert.equal(
    computeJaccard(
      ['a.ts', 'b.ts', 'c.ts', 'd.ts', 'e.ts', 'f.ts'],
      ['a.ts', 'b.ts', 'c.ts', 'd.ts', 'e.ts', 'g.ts', 'h.ts'],
    ),
    0.625,
  );
  assert.equal(computeJaccard(['a.ts'], ['b.ts']), 0);
  assert.equal(computeJaccard([], []), 0);
});

test('classifyPair distinguishes duplicate candidates from distinct feature overlaps', () => {
  // Scenario 1: Duplicate PRs (#1916 and #1920)
  const pr1916 = makePr({
    number: 1916,
    title: 'refactor(suburb): clean up suburb barrel exports',
    headRefName: 'stitch/suburb-barrel-cleanup-jm0-1111',
    files: ['src/components/suburb/index.ts', 'src/pages/app/SuburbIndexPage.tsx'],
  });
  const pr1920 = makePr({
    number: 1920,
    title: 'refactor(suburb): clean up suburb barrel exports',
    headRefName: 'stitch/suburb-barrel-cleanup-jm1-2222',
    files: ['src/components/suburb/index.ts', 'src/pages/app/SuburbIndexPage.tsx'],
  });
  const dupResult = classifyPair(pr1916, pr1920, 1.0, pr1916.files);
  assert.equal(dupResult.classification, 'duplicate-candidate');
  assert.ok(dupResult.reasons.includes('exact-title-match'));

  // Scenario 2: Competing designs for same task (#1884 and #1887)
  const pr1884 = makePr({
    number: 1884,
    title: 'feat(map): hoist useMapResilience into MapPage',
    body: 'Implements PBI-091 map resilience recovery.',
    headRefName: 'stitch/map-resilience-shell-jm0-aaaa',
  });
  const pr1887 = makePr({
    number: 1887,
    title: 'feat(map): wrap canvases in MapResilienceShell',
    body: 'Implements PBI-091 map resilience recovery.',
    headRefName: 'stitch/map-resilience-shell-jm1-bbbb',
  });
  const designResult = classifyPair(pr1884, pr1887, 0.625, ['src/pages/app/MapPage.tsx']);
  assert.equal(designResult.classification, 'duplicate-candidate');
  assert.ok(designResult.sharedTaskLinks.includes('ticket:PBI-091'));

  // Scenario 3: Distinct feature PRs conflicting in HeroCopy.tsx (#1881 and #1992)
  const pr1881 = makePr({
    number: 1881,
    title: 'feat(landing): add seasonal solar rebate banner CTA',
    body: 'Marketing conversion experiment.',
    headRefName: 'feat/solar-rebate-banner',
  });
  const pr1992 = makePr({
    number: 1992,
    title: 'a11y(hero): improve contrast on subtitle typography',
    body: 'WCAG AA contrast update.',
    headRefName: 'fix/hero-subtitle-contrast',
  });
  const featureResult = classifyPair(pr1881, pr1992, 0.5, [
    'src/components/landing/HeroCopy.tsx',
    'src/components/landing/HeroCopy.unit.test.tsx',
  ]);
  assert.equal(featureResult.classification, 'feature-overlap');
});

test('extractTaskLinks validates task URL hostnames and ignores spoofed hosts', () => {
  const pr = makePr({
    number: 2033,
    title: 'feat: task links check',
    body: [
      'Valid links:',
      'https://jules.google.com/task/abc-123',
      'https://linear.app/capewise/issue/CAP-42',
      'https://capewise.atlassian.net/browse/CAP-99',
      'https://github.com/220631948/capewise/issues/77',
      'Spoofed or malformed links:',
      'https://evil.example/jules.google.com/task/abc-123',
      'https://jules.google.com.evil.example/task/abc-123',
      'https://evil-linear.app/capewise/issue/CAP-42',
      'https://evil-atlassian.net/browse/CAP-99',
      'https://[::1',
    ].join('\n'),
  });

  const links = extractTaskLinks(pr);
  assert.ok(links.has('url:https://jules.google.com/task/abc-123'));
  assert.ok(links.has('url:https://linear.app/capewise/issue/cap-42'));
  assert.ok(links.has('url:https://capewise.atlassian.net/browse/cap-99'));
  assert.ok(links.has('url:https://github.com/220631948/capewise/issues/77'));

  assert.equal(links.has('url:https://evil.example/jules.google.com/task/abc-123'), false);
  assert.equal(links.has('url:https://jules.google.com.evil.example/task/abc-123'), false);
  assert.equal(links.has('url:https://evil-linear.app/capewise/issue/cap-42'), false);
  assert.equal(links.has('url:https://evil-atlassian.net/browse/cap-99'), false);
});

test('buildConnectedClusters groups transitive overlaps deterministically', () => {
  const clusters = buildConnectedClusters([
    { prA: 20, prB: 30 },
    { prA: 10, prB: 20 },
    { prA: 50, prB: 60 },
  ]);
  assert.equal(clusters.length, 2);
  assert.deepEqual(clusters[0].members, [10, 20, 30]);
  assert.deepEqual(clusters[1].members, [50, 60]);
});

test('selectClusterWinner prefers already-armed eligible PR with passing CI, then lowest PR number, and supports maintainer override', () => {
  // #1920 is already armed with passing CI; #1916 is unarmed with passing CI -> #1920 wins
  const prs1 = [
    makePr({ number: 1916, hasAutoMerge: false, ciConclusion: 'success' }),
    makePr({ number: 1920, hasAutoMerge: true, ciConclusion: 'success' }),
  ];
  const map1 = new Map(prs1.map((p) => [p.number, p]));
  assert.equal(selectClusterWinner([1916, 1920], map1).winner, 1920);

  // Both #1884 and #1887 are armed + passing CI -> lowest PR number (#1884) wins
  const prs2 = [
    makePr({ number: 1884, hasAutoMerge: true, ciConclusion: 'success' }),
    makePr({ number: 1887, hasAutoMerge: true, ciConclusion: 'success' }),
  ];
  const map2 = new Map(prs2.map((p) => [p.number, p]));
  assert.equal(selectClusterWinner([1884, 1887], map2).winner, 1884);

  // Maintainer override: adding do-not-merge to #1884 promotes #1887
  const prs3 = [
    makePr({
      number: 1884,
      labels: ['auto-merge', 'do-not-merge'],
      hasAutoMerge: true,
      ciConclusion: 'success',
    }),
    makePr({ number: 1887, labels: ['auto-merge'], hasAutoMerge: false, ciConclusion: 'success' }),
  ];
  const map3 = new Map(prs3.map((p) => [p.number, p]));
  assert.equal(selectClusterWinner([1884, 1887], map3).winner, 1887);

  // Maintainer override: removing auto-merge from #1884 promotes #1887
  const prs4 = [
    makePr({ number: 1884, labels: [], hasAutoMerge: false, ciConclusion: 'success' }),
    makePr({ number: 1887, labels: ['auto-merge'], hasAutoMerge: false, ciConclusion: 'pending' }),
  ];
  const map4 = new Map(prs4.map((p) => [p.number, p]));
  assert.equal(selectClusterWinner([1884, 1887], map4).winner, 1887);

  // No eligible PRs -> winner is null
  const prs5 = [
    makePr({ number: 1884, labels: ['manual-review'], hasAutoMerge: false }),
    makePr({ number: 1887, isDraft: true, labels: ['auto-merge'], hasAutoMerge: false }),
  ];
  const map5 = new Map(prs5.map((p) => [p.number, p]));
  assert.equal(selectClusterWinner([1884, 1887], map5).winner, null);
});

test('computeLabelSyncPlan adds competing/duplicate labels and clears stale labels when clusters dissolve', () => {
  const prs = [
    makePr({ number: 10, labels: ['auto-merge'] }),
    makePr({ number: 11, labels: ['auto-merge', LABEL_COMPETING] }),
    makePr({ number: 20, labels: ['auto-merge'] }),
    makePr({ number: 21, labels: ['auto-merge'] }),
    // Stale PR #30 whose competing peer closed/merged
    makePr({
      number: 30,
      labels: ['auto-merge', LABEL_COMPETING, LABEL_DUPLICATE_CANDIDATE],
    }),
  ];

  const competingClusters = [
    { id: 'competing-1', members: [10, 11], classification: 'duplicate-candidate' },
    { id: 'competing-2', members: [20, 21], classification: 'feature-overlap' },
  ];

  const plan = computeLabelSyncPlan(prs, competingClusters);
  assert.deepEqual(plan, [
    { prNumber: 10, add: [LABEL_COMPETING, LABEL_DUPLICATE_CANDIDATE], remove: [] },
    { prNumber: 11, add: [LABEL_DUPLICATE_CANDIDATE], remove: [] },
    { prNumber: 20, add: [LABEL_COMPETING], remove: [] },
    { prNumber: 21, add: [LABEL_COMPETING], remove: [] },
    { prNumber: 30, add: [], remove: [LABEL_COMPETING, LABEL_DUPLICATE_CANDIDATE] },
  ]);
});

test('low-Jaccard confirmed conflicts still serialize auto-merge without adding pr:competing label', () => {
  const prA = makePr({
    number: 1881,
    title: 'feat(landing): seasonal banner',
    files: ['HeroCopy.tsx', 'a.ts', 'b.ts', 'c.ts', 'd.ts'],
    hasAutoMerge: true,
    ciConclusion: 'success',
  });
  const prB = makePr({
    number: 1992,
    title: 'a11y(hero): subtitle contrast',
    files: ['HeroCopy.tsx', 'e.ts'],
    hasAutoMerge: true,
    ciConclusion: 'success',
  });
  const filesByPr = new Map([
    [1881, prA.files],
    [1992, prB.files],
  ]);
  const pairConflicts = new Map([
    ['1881:1992', { hasConflict: true, conflictingFiles: ['HeroCopy.tsx'] }],
  ]);

  const analysis = analyzeCompetingPrs({ prs: [prA, prB], filesByPr, pairConflicts });
  // Jaccard is 1/6 = 0.1667 (< 0.5), so not a competing triage cluster
  assert.equal(analysis.competingClusterCount, 0);
  // Still serialized in conflictClusters / gateByPr
  assert.equal(analysis.conflictClusterCount, 1);
  assert.equal(evaluatePrGate(analysis, 1881).decision, 'allow');
  const blockedGate = evaluatePrGate(analysis, 1992);
  assert.equal(blockedGate.decision, 'block');
  assert.equal(blockedGate.blockedBy, 1881);
  assert.equal(blockedGate.shouldDisarm, true);
});

test('fetchOpenPullRequests paginates all 137 open PRs across multiple pages and detects 27 competing clusters and 6 dual-armed pairs', () => {
  // Build a 137-PR fixture matching the audit: 27 competing clusters (61 PRs) + 76 disjoint PRs = 137 PRs, 6 dual-armed pairs.
  const allRawNodes = [];
  const conflicts = [];
  let nextPrNumber = 1800;

  // 20 clusters of size 2 (40 PRs) + 7 clusters of size 3 (21 PRs) = 27 clusters, 61 PRs
  for (let c = 0; c < 27; c += 1) {
    const size = c < 20 ? 2 : 3;
    const isDualArmed = c < 6;
    const sharedFileA = `src/cluster-${c}/sharedA.ts`;
    const sharedFileB = `src/cluster-${c}/sharedB.ts`;
    const clusterPrNums = [];

    for (let m = 0; m < size; m += 1) {
      const num = nextPrNumber++;
      clusterPrNums.push(num);
      const isArmed = isDualArmed && m < 2;
      allRawNodes.push({
        number: num,
        title: c % 2 === 0 ? `feat(cluster-${c}): shared task implementation` : `feat(c${c}-m${m}): distinct feature ${m}`,
        body: c % 2 === 0 ? `Refs PBI-${100 + c}` : `Independent change ${num}`,
        state: 'OPEN',
        isDraft: false,
        headRefName: c % 2 === 0 ? `stitch/cluster-${c}-jm${m}-abcd` : `feat/cluster-${c}-var-${m}`,
        baseRefName: 'master',
        headRefOid: String(num).padStart(40, '0'),
        mergeable: 'MERGEABLE',
        mergeStateStatus: 'CLEAN',
        changedFiles: 2,
        autoMergeRequest: isArmed ? { enabledAt: '2026-12-30T00:00:00Z' } : null,
        labels: { nodes: [{ name: 'auto-merge' }] },
        commits: {
          nodes: [
            {
              commit: {
                oid: String(num).padStart(40, '0'),
                statusCheckRollup: {
                  contexts: {
                    nodes: [
                      {
                        __typename: 'CheckRun',
                        name: 'CI & Security Checks',
                        status: 'COMPLETED',
                        conclusion: 'SUCCESS',
                      },
                    ],
                  },
                },
              },
            },
          ],
        },
        files: [sharedFileA, sharedFileB],
      });
    }

    for (let i = 0; i < clusterPrNums.length; i += 1) {
      for (let j = i + 1; j < clusterPrNums.length; j += 1) {
        conflicts.push({
          prA: clusterPrNums[i],
          prB: clusterPrNums[j],
          conflictingFiles: [sharedFileA],
        });
      }
    }
  }

  // Remaining 76 disjoint PRs (61 + 76 = 137)
  for (let d = 0; d < 76; d += 1) {
    const num = nextPrNumber++;
    allRawNodes.push({
      number: num,
      title: `chore(disjoint-${d}): isolated update`,
      body: '',
      state: 'OPEN',
      isDraft: false,
      headRefName: `chore/disjoint-${d}`,
      baseRefName: 'master',
      headRefOid: String(num).padStart(40, '0'),
      mergeable: 'MERGEABLE',
      mergeStateStatus: 'CLEAN',
      changedFiles: 1,
      autoMergeRequest: null,
      labels: { nodes: [{ name: 'auto-merge' }] },
      commits: { nodes: [] },
      files: [`src/disjoint/file-${d}.ts`],
    });
  }

  assert.equal(allRawNodes.length, 137);

  // Paginate 100 + 37 via mock GraphQL loader
  const { prs, pagesFetched } = fetchOpenPullRequests({
    repo: '220631948/capewise',
    fetchPage: (cursor) => {
      if (cursor === null) {
        return {
          data: {
            repository: {
              pullRequests: {
                pageInfo: { hasNextPage: true, endCursor: 'cursor-page-2' },
                nodes: allRawNodes.slice(0, 100),
              },
            },
          },
        };
      }
      assert.equal(cursor, 'cursor-page-2');
      return {
        data: {
          repository: {
            pullRequests: {
              pageInfo: { hasNextPage: false, endCursor: null },
              nodes: allRawNodes.slice(100),
            },
          },
        },
      };
    },
  });

  assert.equal(pagesFetched, 2);
  assert.equal(prs.length, 137);

  const analysis = analyzeFixtureObject({ prs, conflicts });
  assert.equal(analysis.totalOpenPrs, 137);
  assert.equal(analysis.competingClusterCount, 27);
  assert.equal(analysis.dualArmedPairCount, 6);

  // Verify every dual-armed cluster has exactly 1 winner and 1 disarm target
  const dualClusters = analysis.competingClusters.filter((c) => c.dualArmed);
  assert.equal(dualClusters.length, 6);
  for (const cluster of dualClusters) {
    assert.equal(cluster.winner, cluster.members[0]);
    assert.deepEqual(cluster.dualArmedDisarmTargets, [cluster.members[1]]);
    assert.equal(evaluatePrGate(analysis, cluster.members[0]).decision, 'allow');
    assert.equal(evaluatePrGate(analysis, cluster.members[1]).decision, 'block');
    assert.equal(evaluatePrGate(analysis, cluster.members[1]).shouldDisarm, true);
  }

  // Also verify CLI --fixture execution end-to-end
  const tmpDir = mkdtempSync(join(tmpdir(), 'pr-overlap-fixture-'));
  try {
    const fixturePath = join(tmpDir, 'fixture.json');
    const summaryPath = join(tmpDir, 'summary.md');
    writeFileSync(fixturePath, JSON.stringify({ prs, conflicts }), 'utf8');
    const cliStdout = execFileSync(
      process.execPath,
      [
        'scripts/qa/detect-competing-prs.mjs',
        '--fixture',
        fixturePath,
        '--summary-file',
        summaryPath,
        '--compact',
      ],
      { encoding: 'utf8' },
    );
    const parsed = JSON.parse(cliStdout);
    assert.equal(parsed.totalOpenPrs, 137);
    assert.equal(parsed.competingClusterCount, 27);
    assert.equal(parsed.dualArmedPairCount, 6);
    assert.equal(parsed.clusterComments, undefined);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('bare-repo git merge-tree confirms real pairwise conflicts with core.hooksPath=/dev/null', () => {
  const workDir = mkdtempSync(join(tmpdir(), 'pr-overlap-git-work-'));
  const bareDir = mkdtempSync(join(tmpdir(), 'pr-overlap-git-bare-'));

  const git = (cwd, args) =>
    execFileSync('git', ['-C', cwd, '-c', 'core.hooksPath=/dev/null', ...args], {
      encoding: 'utf8',
    });

  try {
    git(bareDir, ['init', '--bare', '--quiet']);
    git(workDir, ['init', '--quiet', '-b', 'master']);
    git(workDir, ['config', 'user.email', 'test@capewise.local']);
    git(workDir, ['config', 'user.name', 'CapeWise Test']);

    writeFileSync(join(workDir, 'HeroCopy.tsx'), 'export const TITLE = "CapeWise";\n', 'utf8');
    writeFileSync(join(workDir, 'Other.tsx'), 'export const OTHER = 1;\n', 'utf8');
    git(workDir, ['add', 'HeroCopy.tsx', 'Other.tsx']);
    git(workDir, ['commit', '--quiet', '-m', 'base commit']);
    git(workDir, ['push', '--quiet', bareDir, 'HEAD:refs/remotes/origin/master']);

    // PR 1: edits HeroCopy.tsx
    git(workDir, ['checkout', '--quiet', '-b', 'pr-1']);
    writeFileSync(join(workDir, 'HeroCopy.tsx'), 'export const TITLE = "Solar Rebate";\n', 'utf8');
    git(workDir, ['commit', '--quiet', '-am', 'pr 1 change']);
    git(workDir, ['push', '--quiet', bareDir, 'HEAD:refs/remotes/origin/pr-1']);

    // PR 2: edits same line of HeroCopy.tsx (conflicts with PR 1)
    git(workDir, ['checkout', '--quiet', '-b', 'pr-2', 'master']);
    writeFileSync(join(workDir, 'HeroCopy.tsx'), 'export const TITLE = "High Contrast";\n', 'utf8');
    git(workDir, ['commit', '--quiet', '-am', 'pr 2 change']);
    git(workDir, ['push', '--quiet', bareDir, 'HEAD:refs/remotes/origin/pr-2']);

    // PR 3: edits disjoint file Other.tsx (clean merge with PR 1 & PR 2)
    git(workDir, ['checkout', '--quiet', '-b', 'pr-3', 'master']);
    writeFileSync(join(workDir, 'Other.tsx'), 'export const OTHER = 2;\n', 'utf8');
    git(workDir, ['commit', '--quiet', '-am', 'pr 3 change']);
    git(workDir, ['push', '--quiet', bareDir, 'HEAD:refs/remotes/origin/pr-3']);

    const files1 = computeChangedFilesInBareRepo(
      bareDir,
      'refs/remotes/origin/master',
      'refs/remotes/origin/pr-1',
    );
    const files2 = computeChangedFilesInBareRepo(
      bareDir,
      'refs/remotes/origin/master',
      'refs/remotes/origin/pr-2',
    );
    const files3 = computeChangedFilesInBareRepo(
      bareDir,
      'refs/remotes/origin/master',
      'refs/remotes/origin/pr-3',
    );
    assert.deepEqual(files1, ['HeroCopy.tsx']);
    assert.deepEqual(files2, ['HeroCopy.tsx']);
    assert.deepEqual(files3, ['Other.tsx']);

    const candidates = findCandidatePairs(
      new Map([
        [1, files1],
        [2, files2],
        [3, files3],
      ]),
    );
    // Only [1, 2] share a file; PR 3 is never tested with merge-tree
    assert.deepEqual(candidates, [[1, 2]]);

    const conflict = runGitMergeTree(
      bareDir,
      'refs/remotes/origin/pr-1',
      'refs/remotes/origin/pr-2',
    );
    assert.equal(conflict.hasConflict, true);
    assert.deepEqual(conflict.conflictingFiles, ['HeroCopy.tsx']);

    const clean = runGitMergeTree(
      bareDir,
      'refs/remotes/origin/pr-1',
      'refs/remotes/origin/pr-3',
    );
    assert.equal(clean.hasConflict, false);
    assert.deepEqual(clean.conflictingFiles, []);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
    rmSync(bareDir, { recursive: true, force: true });
  }
});

test('markdown formatters emit deterministic idempotent markers and summary tables', () => {
  const cluster = {
    id: 'competing-1',
    members: [1916, 1920],
    classification: 'duplicate-candidate',
    maxJaccard: 1.0,
    winner: 1916,
    dualArmed: true,
    conflictingFilesCount: 2,
    conflictingFiles: ['src/a.ts', 'src/b.ts'],
  };

  const comment1 = formatClusterComment(cluster, 1920);
  const comment2 = formatClusterComment(cluster, 1920);
  assert.equal(comment1, comment2);
  assert.ok(comment1.startsWith(COMPETING_COMMENT_MARKER));
  assert.ok(comment1.includes('#1916'));

  const blockComment = formatAutoMergeBlockComment({
    blockedBy: 1916,
    classification: 'duplicate-candidate',
    conflictingFilesCount: 2,
    conflictingFiles: ['src/a.ts', 'src/b.ts'],
  });
  assert.ok(blockComment.startsWith(AUTOMERGE_BLOCK_COMMENT_MARKER));
  assert.ok(blockComment.includes('#1916'));

  const summary = formatStepSummaryMarkdown({
    totalOpenPrs: 2,
    candidatePairCount: 1,
    confirmedConflictPairCount: 1,
    competingClusterCount: 1,
    dualArmedPairCount: 1,
    competingClusters: [cluster],
  });
  assert.ok(summary.includes('| Cluster | PRs | Classification |'));
  assert.ok(summary.includes('#1916, #1920'));
});
