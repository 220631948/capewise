/**
 * ============================================================
 * FILE: scripts/qa/merge-eligibility-gate.test.mjs
 * PURPOSE:
 *   Deterministic unit tests for `.github/scripts/check-merge-eligibility.sh`
 *   and structural contract checks for `.github/workflows/merge-eligibility-gate.yml`,
 *   `.github/workflows/auto-rebase-and-merge.yml`, `.github/workflows/auto-merge-jules.yml`,
 *   and `.github/workflows/pr-labeler.yml`.
 *
 * RESPONSIBILITIES:
 *   - Verify fail-closed enforcement for `do-not-merge`, `no-automerge` +
 *     `autoMergeRequest`, `manual-review`, and sensitive-path changes
 *   - Verify approval paths: non-author `APPROVED` review on current head SHA
 *     and human-applied `manual-review-approved` label after latest head commit
 *   - Verify bot approvals, author self-approvals, stale approvals, dismissed
 *     reviews, force-pushed commits, and `synchronize` events fail closed
 *   - Verify clean low-risk PRs pass immediately without human approval
 *   - Verify workflow triggers (`auto_merge_enabled`), pagination (no fixed
 *     `--limit 100`/`--limit 200`), default-branch checkout, and no `--admin`
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered by `npm run test:discover` (`scripts/qa/run-discovered-tests.mjs`)
 *   and run in CI `tests` shards to prevent regressions in merge gating.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:child_process, node:fs, node:os, node:path, node:url
 *   - bash, jq, date (GNU coreutils)
 *
 * CHANGE NOTES:
 *   - 2026-12-29: created alongside `.github/workflows/merge-eligibility-gate.yml`
 *     and `.github/scripts/check-merge-eligibility.sh`.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = resolve(dirname(__filename), '..', '..');
const GATE_SCRIPT = join(REPO_ROOT, '.github', 'scripts', 'check-merge-eligibility.sh');
const SENSITIVE_SCRIPT = join(REPO_ROOT, '.github', 'scripts', 'check-sensitive-paths.sh');

const HEAD_SHA = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const OLD_SHA = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

/**
 * Run `.github/scripts/check-merge-eligibility.sh` against a temporary fixture directory.
 */
function runGateFixture({
  pr,
  files = ['src/components/ExampleButton.tsx'],
  reviews = [],
  timeline = [],
  headCommitDate = '2026-12-29T10:00:00Z',
  event = { name: 'pull_request', action: 'opened' },
  omitFiles = false,
}) {
  const dir = mkdtempSync(join(tmpdir(), 'merge-eligibility-test-'));
  try {
    writeFileSync(join(dir, 'pr.json'), JSON.stringify(pr, null, 2));
    if (!omitFiles) {
      writeFileSync(join(dir, 'files.txt'), `${files.join('\n')}\n`);
    }
    writeFileSync(join(dir, 'reviews.json'), JSON.stringify(reviews, null, 2));
    writeFileSync(join(dir, 'timeline.json'), JSON.stringify(timeline, null, 2));
    writeFileSync(
      join(dir, 'head-commit.json'),
      JSON.stringify({ commit: { committer: { date: headCommitDate } } }, null, 2),
    );
    writeFileSync(join(dir, 'event.json'), JSON.stringify(event, null, 2));

    const result = spawnSync(
      'bash',
      [GATE_SCRIPT, '--evaluate-dir', dir, '--sensitive-script', SENSITIVE_SCRIPT],
      {
        encoding: 'utf8',
        env: { ...process.env, GITHUB_STEP_SUMMARY: '' },
      },
    );

    return {
      status: result.status,
      stdout: result.stdout ?? '',
      stderr: result.stderr ?? '',
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function makePr(overrides = {}) {
  return {
    number: 1524,
    state: 'OPEN',
    baseRefName: 'master',
    headRefOid: HEAD_SHA,
    author: { login: '220631948' },
    labels: [],
    autoMergeRequest: null,
    ...overrides,
  };
}

describe('check-merge-eligibility.sh', () => {
  it('passes clean non-sensitive PR with auto-merge label without human approval', () => {
    const res = runGateFixture({
      pr: makePr({
        labels: [{ name: 'auto-merge' }],
        autoMergeRequest: { mergeMethod: 'SQUASH' },
      }),
      files: ['src/components/map/MapStatusChip.tsx'],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.match(res.stdout, /Merge eligible/);
  });

  it('fails closed on do-not-merge even with valid human approval and manual-review-approved', () => {
    const res = runGateFixture({
      pr: makePr({
        labels: [{ name: 'do-not-merge' }, { name: 'manual-review-approved' }],
      }),
      reviews: [
        {
          id: 1,
          state: 'APPROVED',
          commit_id: HEAD_SHA,
          submitted_at: '2026-12-29T10:05:00Z',
          user: { login: 'reviewer-alice', type: 'User' },
        },
      ],
      timeline: [
        {
          event: 'labeled',
          label: { name: 'manual-review-approved' },
          actor: { login: '220631948', type: 'User' },
          created_at: '2026-12-29T10:05:00Z',
        },
      ],
    });
    assert.equal(res.status, 1);
    assert.match(res.stderr, /do-not-merge/);
  });

  it('fails closed on no-automerge when autoMergeRequest is enabled, but passes when disarmed', () => {
    const armed = runGateFixture({
      pr: makePr({
        labels: [{ name: 'no-automerge' }],
        autoMergeRequest: { mergeMethod: 'SQUASH' },
      }),
    });
    assert.equal(armed.status, 1);
    assert.match(armed.stderr, /no-automerge/);

    const disarmed = runGateFixture({
      pr: makePr({
        labels: [{ name: 'no-automerge' }],
        autoMergeRequest: null,
      }),
    });
    assert.equal(disarmed.status, 0, disarmed.stderr);
  });

  it('fails closed on manual-review PR without approval', () => {
    const res = runGateFixture({
      pr: makePr({
        labels: [{ name: 'manual-review' }],
        autoMergeRequest: { mergeMethod: 'SQUASH' },
      }),
    });
    assert.equal(res.status, 1);
    assert.match(res.stderr, /requires human approval/);
  });

  it('fails closed on sensitive-path PR (src/server) even without manual-review label', () => {
    const res = runGateFixture({
      pr: makePr({
        labels: [{ name: 'auto-merge' }],
        autoMergeRequest: { mergeMethod: 'SQUASH' },
      }),
      files: ['src/server/routes/valuationAppealPacket.ts'],
    });
    assert.equal(res.status, 1);
    assert.match(res.stderr, /src\/server/);
  });

  it('fails closed when changed file list is missing', () => {
    const res = runGateFixture({
      pr: makePr({ labels: [{ name: 'auto-merge' }] }),
      omitFiles: true,
    });
    assert.equal(res.status, 1);
    assert.match(res.stderr, /fail-closed/);
  });

  it('passes sensitive-path PR with non-author human APPROVED review on current head SHA', () => {
    const res = runGateFixture({
      pr: makePr({
        labels: [{ name: 'manual-review' }],
      }),
      files: ['src/server/routes/valuationAppealPacket.ts'],
      reviews: [
        {
          id: 10,
          state: 'APPROVED',
          commit_id: HEAD_SHA,
          submitted_at: '2026-12-29T10:05:00Z',
          user: { login: 'reviewer-bob', type: 'User' },
        },
        {
          id: 11,
          state: 'COMMENTED',
          commit_id: HEAD_SHA,
          submitted_at: '2026-12-29T10:06:00Z',
          user: { login: 'reviewer-bob', type: 'User' },
        },
      ],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.match(res.stdout, /approved by non-author reviewer 'reviewer-bob'/);
  });

  it('rejects author self-approval, bot approval, stale SHA approval, and dismissed/superseded reviews', () => {
    const res = runGateFixture({
      pr: makePr({
        labels: [{ name: 'manual-review' }],
      }),
      files: ['src/server/routes/valuationAppealPacket.ts'],
      reviews: [
        // Author self-approval
        {
          id: 1,
          state: 'APPROVED',
          commit_id: HEAD_SHA,
          submitted_at: '2026-12-29T10:01:00Z',
          user: { login: '220631948', type: 'User' },
        },
        // Bot approval
        {
          id: 2,
          state: 'APPROVED',
          commit_id: HEAD_SHA,
          submitted_at: '2026-12-29T10:02:00Z',
          user: { login: 'github-actions[bot]', type: 'Bot' },
        },
        // Stale commit approval
        {
          id: 3,
          state: 'APPROVED',
          commit_id: OLD_SHA,
          submitted_at: '2026-12-29T10:03:00Z',
          user: { login: 'reviewer-stale', type: 'User' },
        },
        // Approved then dismissed
        {
          id: 4,
          state: 'APPROVED',
          commit_id: HEAD_SHA,
          submitted_at: '2026-12-29T10:04:00Z',
          user: { login: 'reviewer-dismissed', type: 'User' },
        },
        {
          id: 5,
          state: 'DISMISSED',
          commit_id: HEAD_SHA,
          submitted_at: '2026-12-29T10:05:00Z',
          user: { login: 'reviewer-dismissed', type: 'User' },
        },
        // Approved then requested changes
        {
          id: 6,
          state: 'APPROVED',
          commit_id: HEAD_SHA,
          submitted_at: '2026-12-29T10:06:00Z',
          user: { login: 'reviewer-changed', type: 'User' },
        },
        {
          id: 7,
          state: 'CHANGES_REQUESTED',
          commit_id: HEAD_SHA,
          submitted_at: '2026-12-29T10:07:00Z',
          user: { login: 'reviewer-changed', type: 'User' },
        },
      ],
    });
    assert.equal(res.status, 1);
    assert.match(res.stderr, /requires human approval/);
  });

  it('passes sensitive-path PR with human-applied manual-review-approved label after latest head commit', () => {
    const res = runGateFixture({
      pr: makePr({
        labels: [{ name: 'manual-review' }, { name: 'manual-review-approved' }],
      }),
      files: ['src/server/routes/valuationAppealPacket.ts'],
      headCommitDate: '2026-12-29T10:00:00Z',
      timeline: [
        {
          event: 'labeled',
          label: { name: 'manual-review-approved' },
          actor: { login: '220631948', type: 'User' },
          created_at: '2026-12-29T10:01:00Z',
        },
      ],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.match(res.stdout, /manual-review-approved/);
  });

  it('rejects bot-applied manual-review-approved label', () => {
    const res = runGateFixture({
      pr: makePr({
        labels: [{ name: 'manual-review' }, { name: 'manual-review-approved' }],
      }),
      files: ['src/server/routes/valuationAppealPacket.ts'],
      headCommitDate: '2026-12-29T10:00:00Z',
      timeline: [
        {
          event: 'labeled',
          label: { name: 'manual-review-approved' },
          actor: { login: 'github-actions[bot]', type: 'Bot' },
          created_at: '2026-12-29T10:01:00Z',
        },
      ],
    });
    assert.equal(res.status, 1);
    assert.match(res.stderr, /non-human manual-review-approved/);
  });

  it('rejects stale manual-review-approved label applied before latest head commit or force-push', () => {
    const staleCommit = runGateFixture({
      pr: makePr({
        labels: [{ name: 'manual-review' }, { name: 'manual-review-approved' }],
      }),
      files: ['src/server/routes/valuationAppealPacket.ts'],
      headCommitDate: '2026-12-29T10:05:00Z',
      timeline: [
        {
          event: 'labeled',
          label: { name: 'manual-review-approved' },
          actor: { login: '220631948', type: 'User' },
          created_at: '2026-12-29T10:01:00Z',
        },
      ],
    });
    assert.equal(staleCommit.status, 1);
    assert.match(staleCommit.stderr, /Stale manual-review-approved/);

    const staleForcePush = runGateFixture({
      pr: makePr({
        labels: [{ name: 'manual-review' }, { name: 'manual-review-approved' }],
      }),
      files: ['src/server/routes/valuationAppealPacket.ts'],
      headCommitDate: '2026-12-29T10:00:00Z',
      timeline: [
        {
          event: 'labeled',
          label: { name: 'manual-review-approved' },
          actor: { login: '220631948', type: 'User' },
          created_at: '2026-12-29T10:01:00Z',
        },
        {
          event: 'head_ref_force_pushed',
          created_at: '2026-12-29T10:03:00Z',
        },
      ],
    });
    assert.equal(staleForcePush.status, 1);
    assert.match(staleForcePush.stderr, /Stale manual-review-approved/);
  });

  it('invalidates manual-review-approved on pull_request synchronize', () => {
    const res = runGateFixture({
      pr: makePr({
        labels: [{ name: 'manual-review' }, { name: 'manual-review-approved' }],
      }),
      files: ['src/server/routes/valuationAppealPacket.ts'],
      headCommitDate: '2026-12-29T10:00:00Z',
      event: { name: 'pull_request', action: 'synchronize' },
      timeline: [
        {
          event: 'labeled',
          label: { name: 'manual-review-approved' },
          actor: { login: '220631948', type: 'User' },
          created_at: '2026-12-29T10:01:00Z',
        },
      ],
    });
    assert.equal(res.status, 1);
    assert.match(res.stdout, /synchronize event invalidates 'manual-review-approved'/);
  });
});

describe('workflow merge-eligibility and disarm contracts', () => {
  const wfDir = join(REPO_ROOT, '.github', 'workflows');
  const stripComments = (yaml) =>
    yaml
      .split(/\r?\n/)
      .filter((line) => !line.trimStart().startsWith('#'))
      .join('\n');

  it('defines Merge Eligibility Gate with required triggers, master checkout, and no --admin', () => {
    const content = stripComments(readFileSync(join(wfDir, 'merge-eligibility-gate.yml'), 'utf8'));
    assert.match(content, /name:\s*Merge Eligibility Gate/);
    for (const evt of [
      'opened',
      'reopened',
      'synchronize',
      'ready_for_review',
      'labeled',
      'unlabeled',
      'auto_merge_enabled',
    ]) {
      assert.match(content, new RegExp(`-\\s*${evt}\\b`));
    }
    assert.match(content, /pull_request_review:/);
    assert.match(content, /submitted/);
    assert.match(content, /dismissed/);
    assert.match(content, /ref:\s*master/);
    assert.match(content, /contents:\s*read/);
    assert.doesNotMatch(content, /--admin/);
  });

  it('subscribes auto-rebase-and-merge, auto-merge-jules, and pr-labeler to auto_merge_enabled and paginates sweeps', () => {
    const rebaseWf = stripComments(readFileSync(join(wfDir, 'auto-rebase-and-merge.yml'), 'utf8'));
    const autoMergeWf = stripComments(readFileSync(join(wfDir, 'auto-merge-jules.yml'), 'utf8'));
    const labelerWf = stripComments(readFileSync(join(wfDir, 'pr-labeler.yml'), 'utf8'));

    assert.match(rebaseWf, /auto_merge_enabled/);
    assert.match(autoMergeWf, /auto_merge_enabled/);
    assert.match(labelerWf, /auto_merge_enabled/);

    assert.doesNotMatch(rebaseWf, /--limit\s+100/);
    assert.match(rebaseWf, /gh api graphql --paginate/);

    assert.doesNotMatch(labelerWf, /--limit\s+200/);
    assert.match(labelerWf, /gh api graphql --paginate/);

    assert.doesNotMatch(rebaseWf, /--admin/);
    assert.doesNotMatch(autoMergeWf, /--admin/);
    assert.doesNotMatch(labelerWf, /--admin/);
  });
});
