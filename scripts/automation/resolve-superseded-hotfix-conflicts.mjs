#!/usr/bin/env node
/**
 * ============================================================
 * FILE: scripts/automation/resolve-superseded-hotfix-conflicts.mjs
 * PURPOSE:
 *   Idempotent, zero-additional-cost local operator CLI for clearing open PRs
 *   that conflict solely on the superseded `vite/preload-helper` hotfix in
 *   `vite.config.ts`, and for generating a ranked secondary-hotspot wave plan
 *   for multi-file conflicting PRs.
 *
 * RESPONSIBILITIES:
 *   - Fetch all open PRs targeting `master` via paginated `gh api graphql` queries.
 *   - Skip drafts, forks, and PRs carrying `do-not-merge` or `no-autoupdate`.
 *   - Run `git merge-tree --write-tree --name-only --no-messages` in a bare
 *     temporary repo against `origin/master` without touching the user's
 *     working tree or stashes.
 *   - Verify every diff hunk in `vite.config.ts` on single-file conflicting PRs
 *     matches only the superseded `vite/preload-helper` / `vite/modulepreload-polyfill`
 *     patch (PR #1669 `f77a841d` / `01c74833`).
 *   - Default to `--dry-run`, printing the eligible single-file PR list, skipped
 *     counts, and a secondary-hotspot wave report for multi-file PRs.
 *   - Under `--apply` (with optional `--limit <N>`), merge `origin/master` in an
 *     isolated temporary worktree, take `origin/master`'s `vite.config.ts` blob,
 *     create a standard merge commit, and push without `--force`.
 *
 * ARCHITECTURE ROLE:
 *   Local maintainer automation script following the zero-cost operator model of
 *   `scripts/automation/jules-local-reconcile.ts`. Never runs write operations
 *   inside GitHub Actions.
 *
 * KEY ELEMENTS:
 *   - parseArgs(argv): CLI flag parser (`--dry-run`, `--apply`, `--limit`, `--base`, `--repo`, `--json`)
 *   - parseMergeTreeConflictFiles(stdout): extracts sorted unique conflicting paths
 *   - isSupersededPreloadHelperOnlyDiff(diffText): fail-closed hunk verifier
 *   - classifyPrCandidate(pr, conflictFiles, viteDiffText, repoOwner): disposition classifier
 *   - buildSecondaryHotspotWavePlan(multiFilePrs): ranked secondary-conflict wave report
 *   - fetchOpenPullRequests(repo, baseBranch): paginated GraphQL PR enumeration via `gh`
 *   - applyResolution(repoRoot, pr, baseBranch): isolated worktree merge + push
 *
 * DEPENDENCIES:
 *   - node:child_process, node:fs, node:os, node:path, node:url (Node built-ins only)
 *   - `gh` (authenticated GitHub CLI) and `git` (>= 2.38 for `merge-tree --write-tree`)
 *
 * DATA FLOW:
 *   Input:  GitHub open PRs via `gh api graphql --paginate`, Git refs via `git`
 *   Output: Dry-run / apply report to stdout (or JSON with `--json`); optional
 *           standard merge commits pushed to eligible PR branches under `--apply`
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created to clear the 81 single-file `vite.config.ts` PRs
 *     blocked after PR #1669 (`f77a841d`) and group the 120 multi-file PRs
 *     into a ranked secondary-hotspot wave plan.
 *
 * AI AGENT NOTES:
 *   - Never add `--force` or `--force-with-lease` pushes.
 *   - Always default to `--dry-run`; branch writes require explicit `--apply`.
 * ============================================================
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const TARGET_HOTFIX_FILE = 'vite.config.ts';
const BLOCKED_LABELS = new Set(['do-not-merge', 'no-autoupdate']);

const OPEN_PRS_GRAPHQL = `
query($owner: String!, $name: String!, $base: String!, $endCursor: String) {
  repository(owner: $owner, name: $name) {
    pullRequests(
      states: OPEN
      baseRefName: $base
      first: 100
      after: $endCursor
      orderBy: { field: UPDATED_AT, direction: DESC }
    ) {
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
        number
        title
        isDraft
        isCrossRepository
        headRefName
        headRefOid
        baseRefName
        mergeable
        mergeStateStatus
        headRepositoryOwner {
          login
        }
        labels(first: 50) {
          nodes {
            name
          }
        }
      }
    }
  }
}
`;

export function parseArgs(argv) {
  const opts = {
    apply: false,
    dryRun: true,
    limit: null,
    base: 'master',
    repo: null,
    json: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--apply') {
      opts.apply = true;
      opts.dryRun = false;
    } else if (arg === '--dry-run') {
      opts.apply = false;
      opts.dryRun = true;
    } else if (arg === '--json') {
      opts.json = true;
    } else if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg === '--limit') {
      const next = argv[i + 1];
      const parsed = Number.parseInt(next ?? '', 10);
      if (!Number.isInteger(parsed) || parsed < 1) {
        throw new Error(`Invalid --limit value: "${next ?? ''}" (expected positive integer).`);
      }
      opts.limit = parsed;
      i += 1;
    } else if (arg.startsWith('--limit=')) {
      const raw = arg.slice('--limit='.length);
      const parsed = Number.parseInt(raw, 10);
      if (!Number.isInteger(parsed) || parsed < 1) {
        throw new Error(`Invalid --limit value: "${raw}" (expected positive integer).`);
      }
      opts.limit = parsed;
    } else if (arg === '--base') {
      const next = argv[i + 1];
      if (!next) throw new Error('Missing value for --base.');
      opts.base = next;
      i += 1;
    } else if (arg.startsWith('--base=')) {
      opts.base = arg.slice('--base='.length);
    } else if (arg === '--repo') {
      const next = argv[i + 1];
      if (!next) throw new Error('Missing value for --repo.');
      opts.repo = next;
      i += 1;
    } else if (arg.startsWith('--repo=')) {
      opts.repo = arg.slice('--repo='.length);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return opts;
}

/**
 * Parse conflicted file paths from `git merge-tree --write-tree --name-only --no-messages`.
 * Line 1 is the resulting tree OID; lines 2..N (before any blank line) are conflicted paths.
 */
export function parseMergeTreeConflictFiles(stdout) {
  if (!stdout || typeof stdout !== 'string') return [];
  const lines = stdout.split(/\r?\n/);
  const files = new Set();
  for (let i = 1; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (!trimmed) break;
    files.add(trimmed);
  }
  return [...files].sort();
}

const PRELOAD_COMMENT_HINT_RE =
  /preload[- ]helper|modulepreload[- ]polyfill|vendor-motion|vendor-react|rolldown|2026-12-29|eager(?:ly)?\s+preload|dynamic[- ]import|static(?:ally)?\s+import|index-\*\.js/i;

const PRELOAD_CODE_LINE_RE =
  /vite\/preload-helper|vite\/modulepreload-polyfill|vendor-react/;

const VENDOR_REACT_TEST_REGEX_RE =
  /^\s*test:\s*\/.*(?:react|vite\\\/preload-helper).*\/,?\s*$/;

const PRELOAD_CONDITIONAL_FRAGMENT_RE =
  /^\s*(?:if\s*\(|return\s+['"]vendor-react['"];?|[{}(),]|name:\s*['"]vendor-react['"],?|priority:\s*\d+,?)\s*$/;

function isCommentOrBlankLine(content) {
  const trimmed = content.trim();
  return (
    trimmed === '' ||
    trimmed.startsWith('//') ||
    trimmed.startsWith('/*') ||
    trimmed.startsWith('*') ||
    trimmed.startsWith('*/')
  );
}

/**
 * Fail-closed verifier: returns `{ eligible, reason }` confirming that every
 * diff hunk in `vite.config.ts` modifies ONLY the superseded `vite/preload-helper`
 * (and optional `vite/modulepreload-polyfill`) pinning in `vendor-react`.
 */
export function isSupersededPreloadHelperOnlyDiff(diffText) {
  if (!diffText || !diffText.trim()) {
    return { eligible: false, reason: 'Empty vite.config.ts diff relative to merge-base' };
  }

  const lines = diffText.split(/\r?\n/);
  const addedLines = [];
  const removedLines = [];

  for (const line of lines) {
    if (
      line.startsWith('diff --git ') ||
      line.startsWith('index ') ||
      line.startsWith('--- ') ||
      line.startsWith('+++ ') ||
      line.startsWith('@@ ') ||
      line.startsWith('\\ No newline')
    ) {
      continue;
    }
    if (line.startsWith('+')) {
      addedLines.push(line.slice(1));
    } else if (line.startsWith('-')) {
      removedLines.push(line.slice(1));
    }
  }

  if (addedLines.length === 0) {
    return { eligible: false, reason: 'No added lines found in vite.config.ts diff' };
  }

  const mentionsPreloadHelper = addedLines.some((line) =>
    line.includes('vite/preload-helper') || line.includes('vite\\/preload-helper'),
  );
  if (!mentionsPreloadHelper) {
    return { eligible: false, reason: 'vite.config.ts diff does not reference vite/preload-helper' };
  }

  for (const line of addedLines) {
    if (isCommentOrBlankLine(line)) {
      if (line.trim() !== '' && !PRELOAD_COMMENT_HINT_RE.test(line)) {
        return {
          eligible: false,
          reason: `Unrelated comment added in vite.config.ts: ${line.trim().slice(0, 80)}`,
        };
      }
      continue;
    }
    if (
      PRELOAD_CODE_LINE_RE.test(line) ||
      VENDOR_REACT_TEST_REGEX_RE.test(line) ||
      PRELOAD_CONDITIONAL_FRAGMENT_RE.test(line)
    ) {
      continue;
    }
    return {
      eligible: false,
      reason: `Non-preload-helper code added in vite.config.ts: ${line.trim().slice(0, 80)}`,
    };
  }

  for (const line of removedLines) {
    if (isCommentOrBlankLine(line)) {
      continue;
    }
    if (
      VENDOR_REACT_TEST_REGEX_RE.test(line) ||
      PRELOAD_CODE_LINE_RE.test(line) ||
      PRELOAD_CONDITIONAL_FRAGMENT_RE.test(line)
    ) {
      continue;
    }
    return {
      eligible: false,
      reason: `Non-preload-helper code removed in vite.config.ts: ${line.trim().slice(0, 80)}`,
    };
  }

  return { eligible: true, reason: 'Only superseded vite/preload-helper hunks detected' };
}

/**
 * Classify a single open PR into one of:
 *   - 'clean'
 *   - 'skipped_guardrail' (draft, fork, do-not-merge, no-autoupdate)
 *   - 'eligible_single_file'
 *   - 'skipped_non_superseded_vite_diff'
 *   - 'multi_file_vite_conflict'
 *   - 'non_vite_conflict'
 */
export function classifyPrCandidate(pr, conflictFiles, viteDiffText, repoOwner) {
  const labelNames = (pr.labels ?? []).map((l) => (typeof l === 'string' ? l : l.name));

  if (pr.isDraft) {
    return { status: 'skipped_guardrail', reason: 'Draft PR', conflictFiles };
  }
  if (
    pr.isCrossRepository ||
    (repoOwner && pr.headRepositoryOwner?.login && pr.headRepositoryOwner.login !== repoOwner)
  ) {
    return { status: 'skipped_guardrail', reason: 'Fork / cross-repository PR', conflictFiles };
  }
  const blockingLabel = labelNames.find((name) => BLOCKED_LABELS.has(name));
  if (blockingLabel) {
    return { status: 'skipped_guardrail', reason: `Blocked by label "${blockingLabel}"`, conflictFiles };
  }

  if (!conflictFiles || conflictFiles.length === 0) {
    return { status: 'clean', reason: 'No merge-tree conflicts against base', conflictFiles: [] };
  }

  const hasViteConflict = conflictFiles.includes(TARGET_HOTFIX_FILE);
  if (!hasViteConflict) {
    return { status: 'non_vite_conflict', reason: 'Conflicts do not include vite.config.ts', conflictFiles };
  }

  if (conflictFiles.length > 1) {
    const secondaryFiles = conflictFiles.filter((f) => f !== TARGET_HOTFIX_FILE);
    return {
      status: 'multi_file_vite_conflict',
      reason: `Conflicts on vite.config.ts + ${secondaryFiles.length} other file(s)`,
      conflictFiles,
      secondaryFiles,
    };
  }

  const diffCheck = isSupersededPreloadHelperOnlyDiff(viteDiffText);
  if (!diffCheck.eligible) {
    return {
      status: 'skipped_non_superseded_vite_diff',
      reason: diffCheck.reason,
      conflictFiles,
    };
  }

  return {
    status: 'eligible_single_file',
    reason: diffCheck.reason,
    conflictFiles,
  };
}

/**
 * Group multi-file conflicting PRs into a ranked wave plan ordered by secondary
 * conflict hotspot frequency (descending). Each PR is assigned to its primary
 * (highest-frequency) secondary hotspot so every multi-file PR appears in
 * exactly one wave bucket.
 */
export function buildSecondaryHotspotWavePlan(multiFileItems) {
  const fileCounts = new Map();
  for (const item of multiFileItems) {
    const secondary = item.secondaryFiles ?? item.conflictFiles.filter((f) => f !== TARGET_HOTFIX_FILE);
    for (const file of secondary) {
      fileCounts.set(file, (fileCounts.get(file) ?? 0) + 1);
    }
  }

  const sortedHotspots = [...fileCounts.entries()].sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
  );
  const rankByFile = new Map(sortedHotspots.map(([file], idx) => [file, idx]));

  const buckets = new Map();
  for (const item of multiFileItems) {
    const secondary = item.secondaryFiles ?? item.conflictFiles.filter((f) => f !== TARGET_HOTFIX_FILE);
    const primaryHotspot =
      [...secondary].sort((a, b) => (rankByFile.get(a) ?? 9999) - (rankByFile.get(b) ?? 9999))[0] ??
      'other';
    if (!buckets.has(primaryHotspot)) {
      buckets.set(primaryHotspot, []);
    }
    buckets.get(primaryHotspot).push({
      number: item.pr.number,
      headRefName: item.pr.headRefName,
      title: item.pr.title,
      secondaryFiles: secondary,
    });
  }

  const waves = [...buckets.entries()]
    .map(([hotspot, prs]) => ({
      hotspot,
      prCount: prs.length,
      totalMentions: fileCounts.get(hotspot) ?? prs.length,
      prs: prs.sort((a, b) => a.number - b.number),
    }))
    .sort((a, b) => b.prCount - a.prCount || b.totalMentions - a.totalMentions || a.hotspot.localeCompare(b.hotspot))
    .map((wave, idx) => ({
      wave: idx + 1,
      ...wave,
    }));

  return {
    totalMultiFilePrs: multiFileItems.length,
    hotspotFrequencies: sortedHotspots.map(([file, count]) => ({ file, count })),
    waves,
  };
}

function runCmd(bin, args, opts = {}) {
  const res = spawnSync(bin, args, {
    encoding: 'utf8',
    maxBuffer: 50 * 1024 * 1024,
    ...opts,
  });
  if (res.error) throw res.error;
  return res;
}

function inferRepoSlug(repoRoot) {
  const ghRes = runCmd('gh', ['repo', 'view', '--json', 'nameWithOwner', '-q', '.nameWithOwner'], {
    cwd: repoRoot,
  });
  if (ghRes.status === 0 && ghRes.stdout.trim()) {
    return ghRes.stdout.trim();
  }
  const remoteUrl = execFileSync('git', ['remote', 'get-url', 'origin'], {
    cwd: repoRoot,
    encoding: 'utf8',
  }).trim();
  const match = /github\.com[:/]([^/]+\/[^/.]+?)(?:\.git)?$/.exec(remoteUrl);
  if (!match) {
    throw new Error(`Unable to infer owner/repo from origin remote "${remoteUrl}". Pass --repo owner/name.`);
  }
  return match[1];
}

function fetchOpenPullRequests(repoSlug, baseBranch) {
  const [owner, name] = repoSlug.split('/');
  if (!owner || !name) {
    throw new Error(`Invalid --repo "${repoSlug}" (expected owner/name).`);
  }

  const res = runCmd('gh', [
    'api',
    'graphql',
    '--paginate',
    '-f',
    `query=${OPEN_PRS_GRAPHQL}`,
    '-F',
    `owner=${owner}`,
    '-F',
    `name=${name}`,
    '-F',
    `base=${baseBranch}`,
    '--jq',
    '.data.repository.pullRequests.nodes[]',
  ]);

  if (res.status !== 0) {
    throw new Error(`gh api graphql failed (exit ${res.status}): ${res.stderr.trim()}`);
  }

  const prs = [];
  for (const line of res.stdout.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const node = JSON.parse(trimmed);
    prs.push({
      ...node,
      labels: (node.labels?.nodes ?? []).map((l) => l.name),
    });
  }
  return prs;
}

function inspectConflictsInBareRepo(repoRoot, baseBranch, candidatePrs) {
  const bareDir = mkdtempSync(join(tmpdir(), 'capewise-hotfix-triage-'));
  try {
    const remoteUrl = execFileSync('git', ['remote', 'get-url', 'origin'], {
      cwd: repoRoot,
      encoding: 'utf8',
    }).trim();

    execFileSync('git', ['-c', 'core.hooksPath=/dev/null', 'init', '--bare', '--quiet', bareDir], {
      encoding: 'utf8',
    });

    execFileSync(
      'git',
      [
        '-C',
        bareDir,
        '-c',
        'core.hooksPath=/dev/null',
        'fetch',
        '--quiet',
        '--no-tags',
        remoteUrl,
        `+refs/heads/${baseBranch}:refs/remotes/origin/${baseBranch}`,
      ],
      { encoding: 'utf8' },
    );

    const results = new Map();
    const baseRef = `refs/remotes/origin/${baseBranch}`;

    for (const pr of candidatePrs) {
      const prRef = `refs/remotes/origin/pr-${pr.number}`;
      const fetchRes = runCmd('git', [
        '-C',
        bareDir,
        '-c',
        'core.hooksPath=/dev/null',
        'fetch',
        '--quiet',
        '--no-tags',
        remoteUrl,
        `+refs/pull/${pr.number}/head:${prRef}`,
      ]);
      if (fetchRes.status !== 0) {
        results.set(pr.number, {
          conflictFiles: [],
          viteDiffText: '',
          fetchError: fetchRes.stderr.trim() || `Unable to fetch refs/pull/${pr.number}/head`,
        });
        continue;
      }

      const mergeTreeRes = runCmd('git', [
        '-C',
        bareDir,
        '-c',
        'core.hooksPath=/dev/null',
        'merge-tree',
        '--write-tree',
        '--name-only',
        '--no-messages',
        baseRef,
        prRef,
      ]);

      const conflictFiles =
        mergeTreeRes.status === 1 ? parseMergeTreeConflictFiles(mergeTreeRes.stdout) : [];

      let viteDiffText = '';
      if (conflictFiles.length === 1 && conflictFiles[0] === TARGET_HOTFIX_FILE) {
        const mbRes = runCmd('git', ['-C', bareDir, 'merge-base', baseRef, prRef]);
        if (mbRes.status === 0 && mbRes.stdout.trim()) {
          const mergeBase = mbRes.stdout.trim();
          const diffRes = runCmd('git', [
            '-C',
            bareDir,
            'diff',
            '--unified=0',
            mergeBase,
            prRef,
            '--',
            TARGET_HOTFIX_FILE,
          ]);
          if (diffRes.status === 0) {
            viteDiffText = diffRes.stdout;
          }
        }
      }

      results.set(pr.number, { conflictFiles, viteDiffText, fetchError: null });
    }

    return results;
  } finally {
    rmSync(bareDir, { recursive: true, force: true });
  }
}

function applySingleFileResolution(repoRoot, pr, baseBranch) {
  const worktreeDir = mkdtempSync(join(tmpdir(), `capewise-pr-${pr.number}-`));
  try {
    execFileSync('git', ['fetch', '--quiet', 'origin', baseBranch, pr.headRefName], {
      cwd: repoRoot,
      encoding: 'utf8',
    });

    execFileSync(
      'git',
      ['worktree', 'add', '--detach', worktreeDir, `refs/remotes/origin/${pr.headRefName}`],
      { cwd: repoRoot, encoding: 'utf8' },
    );

    const mergeRes = runCmd(
      'git',
      ['merge', '--no-commit', '--no-ff', `refs/remotes/origin/${baseBranch}`],
      { cwd: worktreeDir },
    );

    if (mergeRes.status === 0) {
      // Already merged cleanly (race condition or already resolved)
      execFileSync('git', ['merge', '--abort'], { cwd: worktreeDir, stdio: 'ignore' });
      return { applied: false, reason: 'Already clean on remote (no conflict)' };
    }

    const unmergedOut = execFileSync('git', ['diff', '--name-only', '--diff-filter=U'], {
      cwd: worktreeDir,
      encoding: 'utf8',
    });
    const unmergedFiles = unmergedOut
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean)
      .sort();

    if (unmergedFiles.length !== 1 || unmergedFiles[0] !== TARGET_HOTFIX_FILE) {
      runCmd('git', ['merge', '--abort'], { cwd: worktreeDir });
      return {
        applied: false,
        reason: `Aborted: unexpected unmerged files [${unmergedFiles.join(', ')}]`,
      };
    }

    execFileSync(
      'git',
      ['checkout', `refs/remotes/origin/${baseBranch}`, '--', TARGET_HOTFIX_FILE],
      { cwd: worktreeDir, encoding: 'utf8' },
    );
    execFileSync('git', ['add', TARGET_HOTFIX_FILE], { cwd: worktreeDir, encoding: 'utf8' });

    const commitMsg = `Merge branch '${baseBranch}' into ${pr.headRefName} (take trunk ${TARGET_HOTFIX_FILE})`;
    execFileSync('git', ['commit', '--no-verify', '-m', commitMsg], {
      cwd: worktreeDir,
      encoding: 'utf8',
    });

    // Standard fast-forward push only — never force-push.
    execFileSync('git', ['push', 'origin', `HEAD:refs/heads/${pr.headRefName}`], {
      cwd: worktreeDir,
      encoding: 'utf8',
    });

    return { applied: true, reason: `Merged origin/${baseBranch} taking trunk ${TARGET_HOTFIX_FILE}` };
  } finally {
    runCmd('git', ['worktree', 'remove', '--force', worktreeDir], { cwd: repoRoot });
    rmSync(worktreeDir, { recursive: true, force: true });
  }
}

function printHelp() {
  console.log(`Usage: node scripts/automation/resolve-superseded-hotfix-conflicts.mjs [options]

Options:
  --dry-run         Inspect open PRs and print eligible list + multi-file wave plan (default)
  --apply           Merge origin/<base> taking trunk vite.config.ts for eligible single-file PRs and push
  --limit <N>       Maximum number of eligible PRs to resolve in one --apply run
  --base <branch>   Base branch name (default: master)
  --repo <o/r>      GitHub repository slug (inferred from gh/git origin by default)
  --json            Emit machine-readable JSON summary
  -h, --help        Show this help text
`);
}

function printHumanReport(summary) {
  console.log('=== Superseded vite.config.ts Hotfix Conflict Triage ===');
  console.log(`Repository : ${summary.repo} (base: ${summary.base})`);
  console.log(`Mode       : ${summary.mode}`);
  console.log(`Open PRs   : ${summary.counts.totalOpen}`);
  console.log(`  Clean / non-conflicting           : ${summary.counts.clean}`);
  console.log(`  Eligible single-file vite.config  : ${summary.counts.eligibleSingleFile}`);
  console.log(`  Multi-file (vite.config + others) : ${summary.counts.multiFileViteConflict}`);
  console.log(`  Non-vite.config.ts conflicts      : ${summary.counts.nonViteConflict}`);
  console.log(`  Skipped (draft/fork/label)        : ${summary.counts.skippedGuardrail}`);
  console.log(`  Skipped (non-superseded vite diff): ${summary.counts.skippedNonSuperseded}`);
  console.log('');

  console.log(`--- Eligible Single-File PRs (${summary.eligibleSingleFile.length}) ---`);
  if (summary.eligibleSingleFile.length === 0) {
    console.log('  (none)');
  } else {
    for (const item of summary.eligibleSingleFile) {
      const lbl = item.labels.length > 0 ? ` [${item.labels.join(', ')}]` : '';
      console.log(`  #${item.number} (${item.headRefName}) — ${item.title}${lbl}`);
    }
  }
  console.log('');

  console.log(
    `--- Secondary-Hotspot Wave Plan for Multi-File PRs (${summary.wavePlan.totalMultiFilePrs}) ---`,
  );
  if (summary.wavePlan.waves.length === 0) {
    console.log('  (none)');
  } else {
    for (const wave of summary.wavePlan.waves) {
      const prNums = wave.prs.map((p) => `#${p.number}`).join(', ');
      console.log(
        `  Wave ${wave.wave}: ${wave.hotspot} (${wave.prCount} PRs primary / ${wave.totalMentions} total mentions) -> ${prNums}`,
      );
    }
  }

  if (summary.appliedResults.length > 0) {
    console.log('');
    console.log(`--- Apply Results (${summary.appliedResults.length}) ---`);
    for (const r of summary.appliedResults) {
      console.log(`  #${r.number} [${r.applied ? 'APPLIED' : 'SKIPPED'}]: ${r.reason}`);
    }
  }
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    process.exit(0);
  }

  const repoRoot = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
  const repoSlug = opts.repo ?? inferRepoSlug(repoRoot);
  const repoOwner = repoSlug.split('/')[0];

  const openPrs = fetchOpenPullRequests(repoSlug, opts.base);
  const candidatePrs = openPrs.filter(
    (pr) =>
      pr.mergeable === 'CONFLICTING' ||
      pr.mergeStateStatus === 'DIRTY' ||
      pr.mergeable === 'UNKNOWN',
  );

  const inspectionMap = inspectConflictsInBareRepo(repoRoot, opts.base, candidatePrs);

  const eligibleSingleFile = [];
  const multiFileItems = [];
  const nonViteConflict = [];
  const skippedGuardrail = [];
  const skippedNonSuperseded = [];
  let cleanCount = openPrs.length - candidatePrs.length;

  for (const pr of candidatePrs) {
    const inspected = inspectionMap.get(pr.number) ?? { conflictFiles: [], viteDiffText: '' };
    const result = classifyPrCandidate(
      pr,
      inspected.conflictFiles,
      inspected.viteDiffText,
      repoOwner,
    );

    if (result.status === 'clean') {
      cleanCount += 1;
    } else if (result.status === 'eligible_single_file') {
      eligibleSingleFile.push({
        number: pr.number,
        title: pr.title,
        headRefName: pr.headRefName,
        labels: pr.labels,
        reason: result.reason,
      });
    } else if (result.status === 'multi_file_vite_conflict') {
      multiFileItems.push({ pr, ...result });
    } else if (result.status === 'non_vite_conflict') {
      nonViteConflict.push({
        number: pr.number,
        title: pr.title,
        conflictFiles: result.conflictFiles,
      });
    } else if (result.status === 'skipped_guardrail') {
      skippedGuardrail.push({ number: pr.number, title: pr.title, reason: result.reason });
    } else if (result.status === 'skipped_non_superseded_vite_diff') {
      skippedNonSuperseded.push({ number: pr.number, title: pr.title, reason: result.reason });
    }
  }

  eligibleSingleFile.sort((a, b) => a.number - b.number);
  const wavePlan = buildSecondaryHotspotWavePlan(multiFileItems);

  const appliedResults = [];
  if (opts.apply) {
    const batch = opts.limit ? eligibleSingleFile.slice(0, opts.limit) : eligibleSingleFile;
    for (const pr of batch) {
      const outcome = applySingleFileResolution(repoRoot, pr, opts.base);
      appliedResults.push({ number: pr.number, headRefName: pr.headRefName, ...outcome });
    }
  }

  const summary = {
    repo: repoSlug,
    base: opts.base,
    mode: opts.apply ? 'apply' : 'dry-run',
    counts: {
      totalOpen: openPrs.length,
      clean: cleanCount,
      eligibleSingleFile: eligibleSingleFile.length,
      multiFileViteConflict: multiFileItems.length,
      nonViteConflict: nonViteConflict.length,
      skippedGuardrail: skippedGuardrail.length,
      skippedNonSuperseded: skippedNonSuperseded.length,
    },
    eligibleSingleFile,
    wavePlan,
    nonViteConflict,
    skippedGuardrail,
    skippedNonSuperseded,
    appliedResults,
  };

  if (opts.json) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    printHumanReport(summary);
  }
}

const isDirectRun =
  process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isDirectRun) {
  main();
}
