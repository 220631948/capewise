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
 *   - 2027-01-01: Added tests for 20-PR GraphQL pagination, transient 502 retry
 *     with 3s/6s backoff, fail-closed retry exhaustion, repeated-cursor guard,
 *     lazy check-run winner ranking, opt-out/Dependabot/fork eligibility, and
 *     cross-workflow `.github/automerge-policy.json` parity.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  AUTOMERGE_BLOCK_COMMENT_MARKER,
  AUTOMERGE_POLICY,
  COMPETING_COMMENT_MARKER,
  DEFAULT_PAGE_SIZE,
  LABEL_COMPETING,
  LABEL_DUPLICATE_CANDIDATE,
  OPEN_PRS_GRAPHQL_QUERY,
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
  isPrEligibleForAutoMerge,
  isVerifiedDependabotPr,
  parseCliArgs,
  populateConflictClusterChecks,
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
    isCrossRepository: false,
    author: { isBot: false, login: 'contributor' },
    headRefName: 'feat/default',
    baseRefName: 'master',
    headRefOid: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    mergeable: 'MERGEABLE',
    mergeStateStatus: 'CLEAN',
    labels: [],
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
      labels: ['do-not-merge'],
      hasAutoMerge: true,
      ciConclusion: 'success',
    }),
    makePr({ number: 1887, labels: [], hasAutoMerge: false, ciConclusion: 'success' }),
  ];
  const map3 = new Map(prs3.map((p) => [p.number, p]));
  assert.equal(selectClusterWinner([1884, 1887], map3).winner, 1887);

  // Maintainer override: adding hold or no-automerge to #1884 promotes #1887 (no auto-merge label needed)
  for (const optOut of ['hold', 'no-automerge']) {
    const prs4 = [
      makePr({ number: 1884, labels: [optOut], hasAutoMerge: true, ciConclusion: 'success' }),
      makePr({ number: 1887, labels: [], hasAutoMerge: false, ciConclusion: 'pending' }),
    ];
    const map4 = new Map(prs4.map((p) => [p.number, p]));
    assert.equal(selectClusterWinner([1884, 1887], map4).winner, 1887);
  }

  // No eligible PRs -> winner is null (verified Dependabot with manual-review + draft)
  const prs5 = [
    makePr({
      number: 1884,
      labels: ['manual-review'],
      author: { __typename: 'Bot', login: 'dependabot' },
      hasAutoMerge: false,
    }),
    makePr({ number: 1887, isDraft: true, labels: [], hasAutoMerge: false }),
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
        labels: { nodes: [] },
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
      labels: { nodes: [] },
      commits: { nodes: [] },
      files: [`src/disjoint/file-${d}.ts`],
    });
  }

  assert.equal(allRawNodes.length, 137);

  // Paginate 137 PRs in default 20-PR pages (6 * 20 + 17 = 7 pages) via mock GraphQL loader
  const seenPageSizes = [];
  const { prs, pagesFetched } = fetchOpenPullRequests({
    repo: '220631948/capewise',
    fetchPage: (cursor, pageSize) => {
      seenPageSizes.push(pageSize);
      const offset = cursor === null ? 0 : Number(cursor.replace('cursor-offset-', ''));
      const slice = allRawNodes.slice(offset, offset + pageSize);
      const nextOffset = offset + slice.length;
      const hasNextPage = nextOffset < allRawNodes.length;
      return {
        data: {
          repository: {
            pullRequests: {
              pageInfo: {
                hasNextPage,
                endCursor: hasNextPage ? `cursor-offset-${nextOffset}` : null,
              },
              nodes: slice,
            },
          },
        },
      };
    },
  });

  assert.equal(DEFAULT_PAGE_SIZE, 20);
  assert.equal(pagesFetched, 7);
  assert.ok(seenPageSizes.every((size) => size === 20));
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
  assert.ok(comment1.includes('`do-not-merge`, `hold`, or `no-automerge`'));
  assert.equal(comment1.includes('`auto-merge`'), false);

  const noWinnerComment = formatClusterComment({ ...cluster, winner: null }, 1920);
  assert.equal(noWinnerComment.includes('`auto-merge`'), false);

  const blockComment = formatAutoMergeBlockComment({
    blockedBy: 1916,
    classification: 'duplicate-candidate',
    conflictingFilesCount: 2,
    conflictingFiles: ['src/a.ts', 'src/b.ts'],
  });
  assert.ok(blockComment.startsWith(AUTOMERGE_BLOCK_COMMENT_MARKER));
  assert.ok(blockComment.includes('#1916'));
  assert.ok(blockComment.includes('`do-not-merge`, `hold`, or `no-automerge`'));
  assert.equal(blockComment.includes('`auto-merge`'), false);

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

test('fetchOpenPullRequests retries transient 502 failures with 3s/6s backoff and recovers', () => {
  let attempts = 0;
  const sleeps = [];

  const { prs, pagesFetched } = fetchOpenPullRequests({
    repo: '220631948/capewise',
    sleep: (ms) => sleeps.push(ms),
    fetchPage: () => {
      attempts += 1;
      if (attempts < 3) {
        throw new Error(`gh: HTTP 502 Bad Gateway (attempt ${attempts})`);
      }
      return {
        data: {
          repository: {
            pullRequests: {
              pageInfo: { hasNextPage: false, endCursor: null },
              nodes: [
                {
                  number: 42,
                  title: 'feat: recovered PR',
                  state: 'OPEN',
                  isDraft: false,
                  isCrossRepository: false,
                  baseRefName: 'master',
                  headRefOid: '1'.repeat(40),
                  mergeable: 'MERGEABLE',
                  labels: { nodes: [] },
                },
              ],
            },
          },
        },
      };
    },
  });

  assert.equal(attempts, 3);
  assert.deepEqual(sleeps, [3000, 6000]);
  assert.equal(pagesFetched, 1);
  assert.equal(prs.length, 1);
  assert.equal(prs[0].number, 42);
});

test('fetchOpenPullRequests throws fail-closed after retry exhaustion on page 1 or later pages', () => {
  // Page 1 exhaustion
  const page1Sleeps = [];
  assert.throws(
    () =>
      fetchOpenPullRequests({
        repo: '220631948/capewise',
        sleep: (ms) => page1Sleeps.push(ms),
        fetchPage: () => {
          throw new Error('gh: HTTP 502 Bad Gateway');
        },
      }),
    /502/,
  );
  assert.deepEqual(page1Sleeps, [3000, 6000]);

  // Page 2 exhaustion must throw (never return partial PRs from page 1)
  const page2Sleeps = [];
  assert.throws(
    () =>
      fetchOpenPullRequests({
        repo: '220631948/capewise',
        sleep: (ms) => page2Sleeps.push(ms),
        fetchPage: (cursor) => {
          if (cursor === null) {
            return {
              data: {
                repository: {
                  pullRequests: {
                    pageInfo: { hasNextPage: true, endCursor: 'cursor-2' },
                    nodes: [
                      {
                        number: 10,
                        title: 'page 1 PR',
                        state: 'OPEN',
                        isDraft: false,
                        baseRefName: 'master',
                        labels: { nodes: [] },
                      },
                    ],
                  },
                },
              },
            };
          }
          throw new Error('gh: HTTP 503 Service Unavailable');
        },
      }),
    /503/,
  );
  assert.deepEqual(page2Sleeps, [3000, 6000]);
});

test('fetchOpenPullRequests stops cleanly when GitHub repeats an endCursor', () => {
  let calls = 0;
  const { prs, pagesFetched } = fetchOpenPullRequests({
    repo: '220631948/capewise',
    fetchPage: (cursor) => {
      calls += 1;
      if (calls === 1) {
        assert.equal(cursor, null);
        return {
          data: {
            repository: {
              pullRequests: {
                pageInfo: { hasNextPage: true, endCursor: 'stuck-cursor' },
                nodes: [
                  {
                    number: 1,
                    title: 'first',
                    state: 'OPEN',
                    baseRefName: 'master',
                    labels: { nodes: [] },
                  },
                ],
              },
            },
          },
        };
      }
      assert.equal(cursor, 'stuck-cursor');
      return {
        data: {
          repository: {
            pullRequests: {
              pageInfo: { hasNextPage: true, endCursor: 'stuck-cursor' },
              nodes: [
                {
                  number: 2,
                  title: 'second',
                  state: 'OPEN',
                  baseRefName: 'master',
                  labels: { nodes: [] },
                },
              ],
            },
          },
        },
      };
    },
  });

  assert.equal(pagesFetched, 2);
  assert.equal(prs.length, 2);
});

test('OPEN_PRS_GRAPHQL_QUERY uses $pageSize, labels(first: 30), author/isCrossRepository, and omits statusCheckRollup', () => {
  assert.ok(OPEN_PRS_GRAPHQL_QUERY.includes('$pageSize: Int!'));
  assert.ok(OPEN_PRS_GRAPHQL_QUERY.includes('first: $pageSize'));
  assert.ok(OPEN_PRS_GRAPHQL_QUERY.includes('labels(first: 30)'));
  assert.ok(OPEN_PRS_GRAPHQL_QUERY.includes('isCrossRepository'));
  assert.ok(OPEN_PRS_GRAPHQL_QUERY.includes('author {'));
  assert.equal(OPEN_PRS_GRAPHQL_QUERY.includes('statusCheckRollup'), false);
  assert.equal(OPEN_PRS_GRAPHQL_QUERY.includes('commits('), false);

  assert.equal(parseCliArgs([]).pageSize, 20);
  assert.equal(parseCliArgs(['--page-size', '35']).pageSize, 35);
  assert.throws(() => parseCliArgs(['--page-size', '0']), /Invalid --page-size/);
  assert.throws(() => parseCliArgs(['--page-size', '51']), /Invalid --page-size/);
});

test('populateConflictClusterChecks lazily fetches check-runs only for multi-eligible conflict clusters and degrades cleanly on error', () => {
  const prs = [
    // Cluster 1: two eligible PRs (#10 pending, #11 passing) -> both looked up, #11 wins
    makePr({ number: 10, headRefOid: 'a'.repeat(40), ciConclusion: 'unknown', files: ['src/x.ts'] }),
    makePr({ number: 11, headRefOid: 'b'.repeat(40), ciConclusion: 'unknown', files: ['src/x.ts'] }),
    // Cluster 2: only one eligible PR (#20 eligible, #21 draft) -> skipped (no lookup needed)
    makePr({ number: 20, headRefOid: 'c'.repeat(40), ciConclusion: 'unknown', files: ['src/y.ts'] }),
    makePr({ number: 21, isDraft: true, headRefOid: 'd'.repeat(40), ciConclusion: 'unknown', files: ['src/y.ts'] }),
    // Disjoint PR #30 -> skipped
    makePr({ number: 30, headRefOid: 'e'.repeat(40), ciConclusion: 'unknown', files: ['src/z.ts'] }),
  ];

  const pairConflicts = new Map([
    ['10:11', { hasConflict: true, conflictingFiles: ['src/x.ts'] }],
    ['20:21', { hasConflict: true, conflictingFiles: ['src/y.ts'] }],
  ]);

  const queriedShas = [];
  const { lookedUpPrs, warnings } = populateConflictClusterChecks({
    repo: '220631948/capewise',
    prs,
    pairConflicts,
    fetchCheckRuns: (sha) => {
      queriedShas.push(sha);
      if (sha === 'a'.repeat(40)) {
        return {
          check_runs: [{ name: 'CI & Security Checks', status: 'in_progress', conclusion: null }],
        };
      }
      if (sha === 'b'.repeat(40)) {
        return {
          check_runs: [{ name: 'CI & Security Checks', status: 'completed', conclusion: 'success' }],
        };
      }
      throw new Error(`Unexpected SHA lookup: ${sha}`);
    },
  });

  assert.deepEqual(lookedUpPrs, [10, 11]);
  assert.deepEqual(queriedShas, ['a'.repeat(40), 'b'.repeat(40)]);
  assert.equal(warnings.length, 0);
  assert.equal(prs[0].ciConclusion, 'in_progress');
  assert.equal(prs[1].ciConclusion, 'success');

  const analysis = analyzeCompetingPrs({ prs, pairConflicts });
  assert.equal(evaluatePrGate(analysis, 11).decision, 'allow');
  assert.equal(evaluatePrGate(analysis, 10).decision, 'block');
  assert.equal(evaluatePrGate(analysis, 10).blockedBy, 11);

  // Error fallback: lookup failure degrades to 'unknown' and falls back to lowest PR number
  const errPrs = [
    makePr({ number: 100, headRefOid: '1'.repeat(40), ciConclusion: 'unknown', files: ['src/f.ts'] }),
    makePr({ number: 101, headRefOid: '2'.repeat(40), ciConclusion: 'unknown', files: ['src/f.ts'] }),
  ];
  const errConflicts = new Map([
    ['100:101', { hasConflict: true, conflictingFiles: ['src/f.ts'] }],
  ]);
  const errRes = populateConflictClusterChecks({
    repo: '220631948/capewise',
    prs: errPrs,
    pairConflicts: errConflicts,
    fetchCheckRuns: () => {
      throw new Error('HTTP 502');
    },
  });
  assert.equal(errRes.warnings.length, 2);
  assert.equal(errPrs[0].ciConclusion, 'unknown');
  assert.equal(errPrs[1].ciConclusion, 'unknown');
  const errAnalysis = analyzeCompetingPrs({ prs: errPrs, pairConflicts: errConflicts });
  assert.equal(evaluatePrGate(errAnalysis, 100).decision, 'allow');
  assert.equal(evaluatePrGate(errAnalysis, 101).blockedBy, 100);
});

test('isPrEligibleForAutoMerge enforces opt-out labels, fork exclusion, and Dependabot-only manual-review blocking', () => {
  // Regular PR without auto-merge label is eligible
  assert.equal(isPrEligibleForAutoMerge(makePr({ labels: [] })), true);

  // All shared opt-out labels block eligibility
  for (const label of AUTOMERGE_POLICY.optOutLabels) {
    assert.equal(
      isPrEligibleForAutoMerge(makePr({ labels: [label] })),
      false,
      `Expected opt-out label "${label}" to block eligibility`,
    );
  }
  assert.ok(AUTOMERGE_POLICY.optOutLabels.includes('do-not-merge'));
  assert.ok(AUTOMERGE_POLICY.optOutLabels.includes('hold'));
  assert.ok(AUTOMERGE_POLICY.optOutLabels.includes('no-automerge'));

  // Fork PR is excluded
  assert.equal(isPrEligibleForAutoMerge(makePr({ isCrossRepository: true })), false);

  // Non-Dependabot PR with informational manual-review stays eligible
  assert.equal(
    isPrEligibleForAutoMerge(
      makePr({
        labels: ['manual-review'],
        author: { __typename: 'User', login: 'contributor' },
      }),
    ),
    true,
  );

  // Spoofed non-Bot user named dependabot is NOT treated as verified Dependabot
  assert.equal(
    isVerifiedDependabotPr(makePr({ author: { __typename: 'User', login: 'dependabot' } })),
    false,
  );
  assert.equal(
    isPrEligibleForAutoMerge(
      makePr({
        labels: ['manual-review'],
        author: { __typename: 'User', login: 'dependabot' },
      }),
    ),
    true,
  );

  // Verified Dependabot PR (GraphQL shape & REST shape) with manual-review is excluded
  for (const author of [
    { __typename: 'Bot', login: 'dependabot' },
    { is_bot: true, login: 'app/dependabot' },
  ]) {
    assert.equal(isVerifiedDependabotPr(makePr({ author })), true);
    assert.equal(
      isPrEligibleForAutoMerge(makePr({ labels: ['manual-review'], author })),
      false,
    );
    assert.equal(isPrEligibleForAutoMerge(makePr({ labels: [], author })), true);
  }
});

test('shared .github/automerge-policy.json stays in parity across all three PR automation workflows', () => {
  const policy = JSON.parse(readFileSync('.github/automerge-policy.json', 'utf8'));
  assert.deepEqual(policy.optOutLabels, ['do-not-merge', 'hold', 'no-automerge']);
  assert.deepEqual(policy.dependabotOnlyBlockingLabels, ['manual-review']);
  assert.equal(policy.competingTriageLabels.competing.name, LABEL_COMPETING);
  assert.equal(policy.competingTriageLabels.duplicateCandidate.name, LABEL_DUPLICATE_CANDIDATE);

  const workflows = [
    '.github/workflows/auto-rebase-and-merge.yml',
    '.github/workflows/auto-merge-jules.yml',
    '.github/workflows/jules-pr-reconcile.yml',
  ];

  for (const wfPath of workflows) {
    const content = readFileSync(wfPath, 'utf8');
    assert.ok(
      content.includes('.github/automerge-policy.json'),
      `${wfPath} must read opt-out policy from .github/automerge-policy.json`,
    );
    assert.equal(
      content.includes('.name == "do-not-merge" or .name == "hold" or .name == "no-automerge"'),
      false,
      `${wfPath} must not hardcode opt-out label list`,
    );
  }

  const reconcileYml = readFileSync('.github/workflows/jules-pr-reconcile.yml', 'utf8');
  const topPermissionsMatch = reconcileYml.match(/\npermissions:\n([\s\S]*?)\n\nconcurrency:/);
  assert.ok(topPermissionsMatch, 'Top-level permissions block must exist in jules-pr-reconcile.yml');
  assert.equal(
    topPermissionsMatch[1].includes('write'),
    false,
    'Top-level permissions in jules-pr-reconcile.yml must remain read-only',
  );
  assert.ok(
    reconcileYml.includes('issues: write'),
    'reconcile job in jules-pr-reconcile.yml must grant issues: write',
  );
  assert.ok(
    reconcileYml.includes('gh label create') && reconcileYml.includes('--force'),
    'jules-pr-reconcile.yml must bootstrap competing triage labels with gh label create --force',
  );
  assert.ok(
    reconcileYml.includes('::warning::PR #${PR_NUM}: failed to add label') &&
      reconcileYml.includes('::warning::PR #${PR_NUM}: failed to remove label'),
    'jules-pr-reconcile.yml must log ::warning:: on competing label edit failures',
  );
  assert.equal(
    reconcileYml.includes('remove `auto-merge`') ||
      reconcileYml.includes('remove \\`auto-merge\\`') ||
      reconcileYml.includes('no eligible \\`auto-merge\\` PR'),
    false,
    'jules-pr-reconcile.yml must not reference retired auto-merge label in PR comments',
  );
});
