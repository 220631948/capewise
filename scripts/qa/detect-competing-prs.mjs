/**
 * ============================================================
 * FILE: scripts/qa/detect-competing-prs.mjs
 * PURPOSE:
 *   Shared pairwise pull-request overlap and conflict detector for
 *   CapeWise GitHub Actions workflows. Enumerates all open PRs targeting
 *   `master` via paginated GraphQL queries, computes changed-file sets
 *   against `origin/master` in a hookless bare Git repository, confirms
 *   real pairwise merge conflicts via `git merge-tree --write-tree`,
 *   groups competing clusters (Jaccard >= 0.5), classifies duplicate
 *   candidates vs. overlapping feature PRs, and selects one deterministic
 *   auto-merge winner per conflicting cluster.
 *
 * RESPONSIBILITIES:
 *   - Paginate all open PRs targeting `master` without a 100-item cap
 *   - Inspect changed files and pairwise merge conflicts in a bare repo
 *     with `core.hooksPath=/dev/null` (never checking out PR code)
 *   - Run `git merge-tree --write-tree --name-only --no-messages` only
 *     on candidate pairs sharing at least one changed file
 *   - Compute Jaccard similarity, connected clusters, duplicate vs.
 *     distinct-feature classification, and deterministic winner ranking
 *   - Compute idempotent label sync plans (`pr:competing`,
 *     `pr:duplicate-candidate`) and stale-label removals
 *   - Support full-sweep mode, single-PR gate mode (`--pr <num>`),
 *     fixture mode (`--fixture <path>`), and `$GITHUB_STEP_SUMMARY` output
 *
 * ARCHITECTURE ROLE:
 *   Executed from the default branch by `.github/workflows/jules-pr-reconcile.yml`,
 *   `.github/workflows/auto-merge-jules.yml`, and
 *   `.github/workflows/auto-rebase-and-merge.yml`.
 *
 * DEPENDENCIES:
 *   - Node.js built-ins only (`node:child_process`, `node:fs`, `node:os`,
 *     `node:path`, `node:url`)
 *   - `git` and `gh` CLI (live mode only)
 *
 * DATA FLOW:
 *   Input:  Live GitHub repo (`--repo owner/repo`) or JSON fixture (`--fixture path`)
 *   Output: Compact bounded JSON analysis / single-PR gate decision on stdout,
 *           optional Markdown summary table appended to `--summary-file`
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Initial implementation of shared PR overlap detector
 *     and auto-merge conflict gate.
 *   - 2026-12-31: Parse task URLs with `new URL()` and validate exact
 *     hostnames/pathnames instead of substring matching (CodeQL
 *     `js/incomplete-url-substring-sanitization`).
 * ============================================================
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_BASE_BRANCH = 'master';
export const DEFAULT_JACCARD_THRESHOLD = 0.5;
export const DEFAULT_REQUIRED_CHECK_NAME = 'CI & Security Checks';
export const MAX_OUTPUT_FILES = 15;
export const MAX_COMMENT_FILES = 15;

export const LABEL_COMPETING = 'pr:competing';
export const LABEL_DUPLICATE_CANDIDATE = 'pr:duplicate-candidate';
export const COMPETING_TRIAGE_LABELS = [LABEL_COMPETING, LABEL_DUPLICATE_CANDIDATE];
export const BLOCKING_AUTOMERGE_LABELS = new Set([
  'do-not-merge',
  'manual-review',
  'no-automerge',
]);

export const COMPETING_COMMENT_MARKER = '<!-- jules-competing-pr-triage -->';
export const AUTOMERGE_BLOCK_COMMENT_MARKER = '<!-- jules-automerge-competing-block -->';

const TITLE_STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'into',
  'that',
  'this',
  'when',
  'over',
  'under',
  'only',
  'also',
  'make',
  'add',
  'fix',
  'update',
  'use',
]);

const OPEN_PRS_GRAPHQL_QUERY = `
query($owner: String!, $name: String!, $baseRef: String!, $endCursor: String) {
  repository(owner: $owner, name: $name) {
    pullRequests(
      first: 100
      states: OPEN
      baseRefName: $baseRef
      after: $endCursor
      orderBy: { field: CREATED_AT, direction: ASC }
    ) {
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
        number
        title
        body
        state
        isDraft
        headRefName
        baseRefName
        headRefOid
        mergeable
        mergeStateStatus
        changedFiles
        autoMergeRequest {
          enabledAt
        }
        labels(first: 50) {
          nodes {
            name
          }
        }
        commits(last: 1) {
          nodes {
            commit {
              oid
              statusCheckRollup {
                contexts(first: 100) {
                  nodes {
                    __typename
                    ... on CheckRun {
                      name
                      status
                      conclusion
                    }
                    ... on StatusContext {
                      context
                      state
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }
}
`;

/**
 * Normalize a raw PR record (from GraphQL or fixture) into a consistent shape.
 */
export function normalizePrRecord(raw, requiredCheckName = DEFAULT_REQUIRED_CHECK_NAME) {
  const rawLabels = Array.isArray(raw.labels)
    ? raw.labels
    : Array.isArray(raw.labels?.nodes)
      ? raw.labels.nodes
      : [];
  const labels = rawLabels
    .map((entry) => (typeof entry === 'string' ? entry : entry?.name))
    .filter((name) => typeof name === 'string' && name.length > 0);

  const hasAutoMerge =
    typeof raw.hasAutoMerge === 'boolean'
      ? raw.hasAutoMerge
      : raw.autoMergeRequest != null;

  let ciConclusion = typeof raw.ciConclusion === 'string' ? raw.ciConclusion.toLowerCase() : null;
  if (!ciConclusion) {
    const contexts =
      raw.commits?.nodes?.[0]?.commit?.statusCheckRollup?.contexts?.nodes ?? [];
    for (const ctx of contexts) {
      if (ctx?.__typename === 'CheckRun' && ctx.name === requiredCheckName) {
        if (ctx.conclusion) {
          ciConclusion = String(ctx.conclusion).toLowerCase();
        } else if (ctx.status) {
          ciConclusion = String(ctx.status).toLowerCase();
        }
        break;
      }
      if (ctx?.__typename === 'StatusContext' && ctx.context === requiredCheckName) {
        ciConclusion = String(ctx.state ?? '').toLowerCase();
        break;
      }
    }
  }

  const changedFileList = Array.isArray(raw.files)
    ? [...new Set(raw.files.filter((f) => typeof f === 'string' && f.length > 0))].sort()
    : null;

  return {
    number: Number(raw.number),
    title: String(raw.title ?? ''),
    body: String(raw.body ?? ''),
    state: String(raw.state ?? 'OPEN').toUpperCase(),
    isDraft: Boolean(raw.isDraft),
    headRefName: String(raw.headRefName ?? ''),
    baseRefName: String(raw.baseRefName ?? DEFAULT_BASE_BRANCH),
    headRefOid: String(raw.headRefOid ?? ''),
    mergeable: String(raw.mergeable ?? 'UNKNOWN').toUpperCase(),
    mergeStateStatus: String(raw.mergeStateStatus ?? 'UNKNOWN').toUpperCase(),
    changedFilesCount: Number.isFinite(Number(raw.changedFiles))
      ? Number(raw.changedFiles)
      : changedFileList
        ? changedFileList.length
        : 0,
    labels,
    hasAutoMerge,
    ciConclusion: ciConclusion || 'unknown',
    files: changedFileList,
  };
}

/**
 * Fetch all open PRs targeting `baseRef` using cursor-based GraphQL pagination.
 * Supports dependency injection (`fetchPage`) for unit testing.
 */
export function fetchOpenPullRequests({
  repo,
  baseRef = DEFAULT_BASE_BRANCH,
  requiredCheckName = DEFAULT_REQUIRED_CHECK_NAME,
  fetchPage,
}) {
  const [owner, name] = String(repo).split('/');
  if (!owner || !name) {
    throw new Error(`Invalid repository format "${repo}"; expected "owner/repo".`);
  }

  const defaultFetchPage = (cursor) => {
    const args = [
      'api',
      'graphql',
      '-f',
      `query=${OPEN_PRS_GRAPHQL_QUERY}`,
      '-f',
      `owner=${owner}`,
      '-f',
      `name=${name}`,
      '-f',
      `baseRef=${baseRef}`,
    ];
    if (cursor) {
      args.push('-f', `endCursor=${cursor}`);
    }
    const stdout = execFileSync('gh', args, {
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
    });
    return JSON.parse(stdout);
  };

  const pageLoader = fetchPage ?? defaultFetchPage;
  const allPrs = [];
  let cursor = null;
  let pagesFetched = 0;

  while (true) {
    const response = pageLoader(cursor);
    const connection = response?.data?.repository?.pullRequests;
    if (!connection || !Array.isArray(connection.nodes)) {
      throw new Error('Unexpected GraphQL response while paginating open pull requests.');
    }
    pagesFetched += 1;
    for (const node of connection.nodes) {
      allPrs.push(normalizePrRecord(node, requiredCheckName));
    }
    if (!connection.pageInfo?.hasNextPage) {
      break;
    }
    cursor = connection.pageInfo.endCursor;
    if (!cursor) {
      break;
    }
    if (pagesFetched > 100) {
      throw new Error('Pagination safety limit exceeded (>10,000 open PRs).');
    }
  }

  allPrs.sort((a, b) => a.number - b.number);
  return { prs: allPrs, pagesFetched };
}

/**
 * Compute Jaccard similarity between two arrays or sets of file paths.
 */
export function computeJaccard(filesA, filesB) {
  const setA = filesA instanceof Set ? filesA : new Set(filesA ?? []);
  const setB = filesB instanceof Set ? filesB : new Set(filesB ?? []);
  if (setA.size === 0 && setB.size === 0) {
    return 0;
  }
  let intersection = 0;
  for (const item of setA) {
    if (setB.has(item)) {
      intersection += 1;
    }
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : Number((intersection / union).toFixed(4));
}

/**
 * Compute sorted intersection of two file path collections.
 */
export function computeSharedFiles(filesA, filesB) {
  const setB = filesB instanceof Set ? filesB : new Set(filesB ?? []);
  const shared = [];
  const seen = new Set();
  for (const file of filesA ?? []) {
    if (setB.has(file) && !seen.has(file)) {
      seen.add(file);
      shared.push(file);
    }
  }
  shared.sort();
  return shared;
}

/**
 * Normalize a PR title for duplicate detection.
 */
export function normalizeTitle(title) {
  let cleaned = String(title ?? '').trim().toLowerCase();
  // Strip conventional commit prefix such as "feat(map): " or "fix: "
  const colonIdx = cleaned.indexOf(':');
  if (colonIdx > 0 && colonIdx <= 32) {
    const prefix = cleaned.slice(0, colonIdx);
    if (/^[a-z]+(?:\([a-z0-9._/-]+\))?!?$/.test(prefix)) {
      cleaned = cleaned.slice(colonIdx + 1).trim();
    }
  }
  return cleaned
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Tokenize a normalized title into meaningful words.
 */
export function tokenizeTitle(title) {
  const norm = normalizeTitle(title);
  if (!norm) return new Set();
  const tokens = new Set();
  for (const word of norm.split(' ')) {
    if (word.length >= 3 && !TITLE_STOP_WORDS.has(word)) {
      tokens.add(word);
    }
  }
  return tokens;
}

/**
 * Extract task/issue identifiers from PR body, title, and head branch name.
 */
export function extractTaskLinks(pr) {
  const links = new Set();
  const text = `${pr.title ?? ''}\n${pr.body ?? ''}`;

  // Issue references like "Fixes #123", "Closes #456", or standalone "#123"
  const issueRegex = /(?:\b(?:fixes|closes|resolves|refs|issue|task)\s+)?#([1-9][0-9]*)\b/gi;
  let match;
  while ((match = issueRegex.exec(text)) !== null) {
    const refNum = Number(match[1]);
    if (refNum !== pr.number) {
      links.add(`issue:#${refNum}`);
    }
  }

  // Ticket keys like PBI-048, CAP-123, JIRA-456
  const ticketRegex = /\b([A-Z]{2,8}-[0-9]{1,6})\b/g;
  while ((match = ticketRegex.exec(text)) !== null) {
    links.add(`ticket:${match[1].toUpperCase()}`);
  }

  // Task URLs (Linear, Jira, GitHub issues, Jules/Stitch sessions)
  const urlRegex = /https?:\/\/[^\s)>"']+/gi;
  while ((match = urlRegex.exec(text)) !== null) {
    const url = match[0].replace(/[.,;]+$/, '');
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      continue;
    }
    const hostname = parsed.hostname.toLowerCase();
    const pathname = parsed.pathname.toLowerCase();
    const isTaskUrl =
      pathname.includes('/issues/') ||
      hostname === 'linear.app' ||
      hostname.endsWith('.linear.app') ||
      ((hostname === 'atlassian.net' || hostname.endsWith('.atlassian.net')) &&
        pathname.startsWith('/browse/')) ||
      hostname === 'jules.google.com';
    if (isTaskUrl) {
      links.add(`url:${url.toLowerCase()}`);
    }
  }

  // Shared Stitch / Jules branch task slug (e.g. "stitch/<slug>-jm0-<uuid>")
  const headRef = String(pr.headRefName ?? '').trim().toLowerCase();
  if (headRef.startsWith('stitch/')) {
    const afterPrefix = headRef.slice('stitch/'.length);
    const jmIdx = afterPrefix.indexOf('-jm');
    if (jmIdx > 3) {
      links.add(`branch-slug:${afterPrefix.slice(0, jmIdx)}`);
    }
  }

  return links;
}

/**
 * Classify a conflicting PR pair as `duplicate-candidate` or `feature-overlap`
 * using title and task-link signals.
 */
export function classifyPair(prA, prB, jaccard, conflictingFiles = []) {
  const reasons = [];

  const linksA = extractTaskLinks(prA);
  const linksB = extractTaskLinks(prB);
  const sharedTaskLinks = [];
  for (const link of linksA) {
    if (linksB.has(link)) {
      sharedTaskLinks.push(link);
    }
  }
  sharedTaskLinks.sort();

  const normTitleA = normalizeTitle(prA.title);
  const normTitleB = normalizeTitle(prB.title);
  const exactTitleMatch = normTitleA.length > 0 && normTitleA === normTitleB;

  const titleTokensA = tokenizeTitle(prA.title);
  const titleTokensB = tokenizeTitle(prB.title);
  const titleSimilarity = computeJaccard(titleTokensA, titleTokensB);

  if (sharedTaskLinks.length > 0) {
    reasons.push(`shared-task-link:${sharedTaskLinks[0]}`);
  }
  if (exactTitleMatch) {
    reasons.push('exact-title-match');
  } else if (titleSimilarity >= 0.5) {
    reasons.push(`similar-title:${titleSimilarity}`);
  }
  if (jaccard >= DEFAULT_JACCARD_THRESHOLD) {
    reasons.push(`file-jaccard:${jaccard}`);
  }
  if (conflictingFiles.length > 0) {
    reasons.push(`conflicting-files:${conflictingFiles.length}`);
  }

  const isDuplicateCandidate =
    sharedTaskLinks.length > 0 ||
    exactTitleMatch ||
    (titleSimilarity >= 0.5 && jaccard >= DEFAULT_JACCARD_THRESHOLD);

  return {
    classification: isDuplicateCandidate ? 'duplicate-candidate' : 'feature-overlap',
    titleSimilarity,
    sharedTaskLinks,
    reasons,
  };
}

/**
 * Build candidate pairs sharing at least one changed file.
 */
export function findCandidatePairs(filesByPr) {
  const fileToPrs = new Map();
  for (const [prNum, files] of filesByPr.entries()) {
    for (const file of files) {
      let list = fileToPrs.get(file);
      if (!list) {
        list = [];
        fileToPrs.set(file, list);
      }
      list.push(prNum);
    }
  }

  const pairKeys = new Set();
  const candidatePairs = [];
  for (const prList of fileToPrs.values()) {
    if (prList.length < 2) continue;
    const sorted = [...new Set(prList)].sort((a, b) => a - b);
    for (let i = 0; i < sorted.length; i += 1) {
      for (let j = i + 1; j < sorted.length; j += 1) {
        const a = sorted[i];
        const b = sorted[j];
        const key = `${a}:${b}`;
        if (!pairKeys.has(key)) {
          pairKeys.add(key);
          candidatePairs.push([a, b]);
        }
      }
    }
  }

  candidatePairs.sort((p1, p2) => p1[0] - p2[0] || p1[1] - p2[1]);
  return candidatePairs;
}

/**
 * Filter candidate pairs to those in the connected file-overlap component
 * containing `targetPrNumber` (keeps single-PR gate mode fast and exact).
 */
export function filterPairsForTargetComponent(candidatePairs, targetPrNumber) {
  const adj = new Map();
  for (const [a, b] of candidatePairs) {
    if (!adj.has(a)) adj.set(a, []);
    if (!adj.has(b)) adj.set(b, []);
    adj.get(a).push(b);
    adj.get(b).push(a);
  }

  if (!adj.has(targetPrNumber)) {
    return [];
  }

  const visited = new Set([targetPrNumber]);
  const queue = [targetPrNumber];
  while (queue.length > 0) {
    const cur = queue.shift();
    for (const next of adj.get(cur) ?? []) {
      if (!visited.has(next)) {
        visited.add(next);
        queue.push(next);
      }
    }
  }

  return candidatePairs.filter(([a, b]) => visited.has(a) && visited.has(b));
}

/**
 * Run `git merge-tree --write-tree --name-only --no-messages` between two refs
 * inside a bare repository with `core.hooksPath=/dev/null`.
 */
export function runGitMergeTree(repoDir, refA, refB) {
  const result = spawnSync(
    'git',
    [
      '-C',
      repoDir,
      '-c',
      'core.hooksPath=/dev/null',
      'merge-tree',
      '--write-tree',
      '--name-only',
      '--no-messages',
      refA,
      refB,
    ],
    {
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
    },
  );

  if (result.error) {
    throw new Error(`Failed to execute git merge-tree: ${result.error.message}`);
  }

  if (result.status === 0) {
    return { hasConflict: false, conflictingFiles: [] };
  }

  if (result.status === 1) {
    const lines = String(result.stdout ?? '')
      .split(/\r?\n/)
      .slice(1)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    const conflictingFiles = [...new Set(lines)].sort();
    return { hasConflict: true, conflictingFiles };
  }

  throw new Error(
    `git merge-tree exited with status ${result.status} for ${refA} vs ${refB}: ${String(result.stderr ?? '').trim()}`,
  );
}

/**
 * Compute changed files against `baseRef` in a bare repository with hooks disabled.
 */
export function computeChangedFilesInBareRepo(repoDir, baseRef, prRef) {
  const stdout = execFileSync(
    'git',
    [
      '-C',
      repoDir,
      '-c',
      'core.hooksPath=/dev/null',
      'diff',
      '--name-only',
      `${baseRef}...${prRef}`,
    ],
    {
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
    },
  );
  return [
    ...new Set(
      stdout
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0),
    ),
  ].sort();
}

/**
 * Fetch `origin/master` and open PR heads into a temporary bare repository with
 * `core.hooksPath=/dev/null`, compute changed-file sets, and run pairwise
 * `git merge-tree` only on candidate pairs sharing at least one file.
 */
export function inspectLiveRepository({
  repo,
  prs,
  baseRef = DEFAULT_BASE_BRANCH,
  token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN || '',
  targetPrNumber = null,
}) {
  const bareDir = mkdtempSync(join(tmpdir(), 'pr-overlap-bare-'));
  const warnings = [];
  try {
    execFileSync('git', ['-c', 'core.hooksPath=/dev/null', 'init', '--bare', '--quiet', bareDir], {
      encoding: 'utf8',
    });

    const repoUrl = `https://github.com/${repo}.git`;
    const gitAuthArgs = token
      ? [
          '-c',
          `http.https://github.com/.extraheader=AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`,
        ]
      : [];

    const runFetch = (refspecs) =>
      spawnSync(
        'git',
        [
          '-C',
          bareDir,
          '-c',
          'core.hooksPath=/dev/null',
          ...gitAuthArgs,
          'fetch',
          '--quiet',
          '--no-tags',
          '--filter=blob:none',
          repoUrl,
          ...refspecs,
        ],
        {
          encoding: 'utf8',
          maxBuffer: 16 * 1024 * 1024,
        },
      );

    const baseFetch = runFetch([`+refs/heads/${baseRef}:refs/remotes/origin/${baseRef}`]);
    if (baseFetch.status !== 0) {
      throw new Error(
        `Unable to fetch base branch ${baseRef}: ${String(baseFetch.stderr ?? '').trim()}`,
      );
    }

    const fetchedPrs = new Set();
    const batchSize = 50;
    for (let i = 0; i < prs.length; i += batchSize) {
      const batch = prs.slice(i, i + batchSize);
      const refspecs = batch.map(
        (pr) => `+refs/pull/${pr.number}/head:refs/remotes/origin/pr-${pr.number}`,
      );
      const batchRes = runFetch(refspecs);
      if (batchRes.status === 0) {
        for (const pr of batch) fetchedPrs.add(pr.number);
      } else {
        // Fallback to individual fetch so one deleted/unreachable PR ref does not block others.
        for (const pr of batch) {
          const singleRes = runFetch([
            `+refs/pull/${pr.number}/head:refs/remotes/origin/pr-${pr.number}`,
          ]);
          if (singleRes.status === 0) {
            fetchedPrs.add(pr.number);
          } else {
            warnings.push(`Unable to fetch ref for PR #${pr.number}; skipping.`);
            if (targetPrNumber !== null && pr.number === targetPrNumber) {
              throw new Error(`Unable to fetch target PR #${targetPrNumber} head ref (fail-closed).`);
            }
          }
        }
      }
    }

    const filesByPr = new Map();
    const baseFullRef = `refs/remotes/origin/${baseRef}`;
    for (const pr of prs) {
      if (!fetchedPrs.has(pr.number)) continue;
      try {
        const files = computeChangedFilesInBareRepo(
          bareDir,
          baseFullRef,
          `refs/remotes/origin/pr-${pr.number}`,
        );
        filesByPr.set(pr.number, files);
      } catch (err) {
        warnings.push(`Unable to diff PR #${pr.number} against ${baseRef}: ${err.message}`);
        if (targetPrNumber !== null && pr.number === targetPrNumber) {
          throw new Error(`Unable to compute changed files for target PR #${targetPrNumber} (fail-closed).`);
        }
      }
    }

    let candidatePairs = findCandidatePairs(filesByPr);
    if (targetPrNumber !== null) {
      candidatePairs = filterPairsForTargetComponent(candidatePairs, targetPrNumber);
    }

    const pairConflicts = new Map();
    for (const [a, b] of candidatePairs) {
      try {
        const mergeResult = runGitMergeTree(
          bareDir,
          `refs/remotes/origin/pr-${a}`,
          `refs/remotes/origin/pr-${b}`,
        );
        pairConflicts.set(`${a}:${b}`, mergeResult);
      } catch (err) {
        warnings.push(`git merge-tree failed for #${a} vs #${b}: ${err.message}`);
        if (targetPrNumber !== null && (a === targetPrNumber || b === targetPrNumber)) {
          throw new Error(`Pairwise merge-tree check failed for target PR #${targetPrNumber} (fail-closed).`);
        }
      }
    }

    return { filesByPr, candidatePairs, pairConflicts, warnings };
  } finally {
    rmSync(bareDir, { recursive: true, force: true });
  }
}

/**
 * Determine whether a PR is eligible for native auto-merge.
 */
export function isPrEligibleForAutoMerge(pr) {
  if (pr.state !== 'OPEN') return false;
  if (pr.baseRefName !== DEFAULT_BASE_BRANCH) return false;
  if (pr.isDraft) return false;
  if (pr.mergeable === 'CONFLICTING') return false;
  const labelSet = new Set(pr.labels);
  if (!labelSet.has('auto-merge')) return false;
  for (const blocked of BLOCKING_AUTOMERGE_LABELS) {
    if (labelSet.has(blocked)) return false;
  }
  return true;
}

/**
 * Compute deterministic priority rank for an eligible PR.
 * Lower rank number wins:
 *   0: already-armed eligible PR with passing CI
 *   1: eligible PR with passing CI
 *   2: already-armed eligible PR (CI pending/unknown)
 *   3: eligible PR (not yet armed, CI not yet passed)
 * Tie-breaker: lowest PR number ascending.
 */
export function compareWinnerPriority(a, b) {
  const rank = (pr) => {
    const ciPassed = pr.ciConclusion === 'success';
    if (pr.hasAutoMerge && ciPassed) return 0;
    if (ciPassed) return 1;
    if (pr.hasAutoMerge) return 2;
    return 3;
  };
  const diff = rank(a) - rank(b);
  if (diff !== 0) return diff;
  return a.number - b.number;
}

/**
 * Select the single deterministic auto-merge winner for a conflicting cluster.
 */
export function selectClusterWinner(memberNumbers, prByNumber) {
  const eligible = memberNumbers
    .map((num) => prByNumber.get(num))
    .filter((pr) => pr && isPrEligibleForAutoMerge(pr));

  if (eligible.length === 0) {
    return { winner: null, eligibleMembers: [] };
  }

  eligible.sort(compareWinnerPriority);
  return {
    winner: eligible[0].number,
    eligibleMembers: eligible.map((pr) => pr.number),
  };
}

/**
 * Group pairs into deterministic connected components sorted by lowest member PR number.
 */
export function buildConnectedClusters(pairs) {
  const adj = new Map();
  for (const pair of pairs) {
    if (!adj.has(pair.prA)) adj.set(pair.prA, new Set());
    if (!adj.has(pair.prB)) adj.set(pair.prB, new Set());
    adj.get(pair.prA).add(pair.prB);
    adj.get(pair.prB).add(pair.prA);
  }

  const visited = new Set();
  const components = [];
  const allNodes = [...adj.keys()].sort((a, b) => a - b);

  for (const start of allNodes) {
    if (visited.has(start)) continue;
    const members = [];
    const queue = [start];
    visited.add(start);
    while (queue.length > 0) {
      const cur = queue.shift();
      members.push(cur);
      for (const next of adj.get(cur) ?? []) {
        if (!visited.has(next)) {
          visited.add(next);
          queue.push(next);
        }
      }
    }
    members.sort((a, b) => a - b);
    const memberSet = new Set(members);
    const componentPairs = pairs.filter(
      (p) => memberSet.has(p.prA) && memberSet.has(p.prB),
    );
    components.push({ members, pairs: componentPairs });
  }

  components.sort((c1, c2) => c1.members[0] - c2.members[0]);
  return components;
}

/**
 * Compute desired label additions and stale-label removals for `pr:competing`
 * and `pr:duplicate-candidate`.
 */
export function computeLabelSyncPlan(prs, competingClusters) {
  const desiredByPr = new Map();
  for (const cluster of competingClusters) {
    for (const prNum of cluster.members) {
      const desired = desiredByPr.get(prNum) ?? new Set();
      desired.add(LABEL_COMPETING);
      if (cluster.classification === 'duplicate-candidate') {
        desired.add(LABEL_DUPLICATE_CANDIDATE);
      }
      desiredByPr.set(prNum, desired);
    }
  }

  const plan = [];
  for (const pr of prs) {
    const existingCompeting = pr.labels.filter((l) =>
      COMPETING_TRIAGE_LABELS.includes(l),
    );
    const desired = desiredByPr.get(pr.number) ?? new Set();

    const add = [...desired].filter((l) => !existingCompeting.includes(l)).sort();
    const remove = existingCompeting.filter((l) => !desired.has(l)).sort();

    if (add.length > 0 || remove.length > 0) {
      plan.push({
        prNumber: pr.number,
        add,
        remove,
      });
    }
  }

  plan.sort((a, b) => a.prNumber - b.prNumber);
  return plan;
}

/**
 * Analyze open PRs given precomputed changed-file sets and pairwise merge-tree results.
 */
export function analyzeCompetingPrs({
  prs,
  filesByPr,
  pairConflicts,
  jaccardThreshold = DEFAULT_JACCARD_THRESHOLD,
}) {
  const normalizedPrs = prs.map((pr) =>
    pr.files !== undefined && pr.hasAutoMerge !== undefined && pr.ciConclusion !== undefined
      ? pr
      : normalizePrRecord(pr),
  );
  const prByNumber = new Map(normalizedPrs.map((pr) => [pr.number, pr]));

  const resolvedFilesByPr = filesByPr ?? new Map();
  if (!filesByPr) {
    for (const pr of normalizedPrs) {
      resolvedFilesByPr.set(pr.number, pr.files ?? []);
    }
  }

  const candidatePairs = findCandidatePairs(resolvedFilesByPr);
  const confirmedConflictPairs = [];
  const competingPairs = [];

  for (const [a, b] of candidatePairs) {
    const key = `${a}:${b}`;
    const conflictInfo = pairConflicts.get(key);
    if (!conflictInfo || !conflictInfo.hasConflict) {
      continue;
    }

    const prA = prByNumber.get(a);
    const prB = prByNumber.get(b);
    if (!prA || !prB) continue;

    const filesA = resolvedFilesByPr.get(a) ?? [];
    const filesB = resolvedFilesByPr.get(b) ?? [];
    const sharedFiles = computeSharedFiles(filesA, filesB);
    const jaccard = computeJaccard(filesA, filesB);
    const conflictingFiles = [...(conflictInfo.conflictingFiles ?? [])].sort();
    const { classification, titleSimilarity, sharedTaskLinks, reasons } = classifyPair(
      prA,
      prB,
      jaccard,
      conflictingFiles,
    );

    const pairRecord = {
      prA: a,
      prB: b,
      jaccard,
      sharedFilesCount: sharedFiles.length,
      sharedFiles: sharedFiles.slice(0, MAX_OUTPUT_FILES),
      conflictingFilesCount: conflictingFiles.length,
      conflictingFiles: conflictingFiles.slice(0, MAX_OUTPUT_FILES),
      classification,
      titleSimilarity,
      sharedTaskLinks,
      reasons,
      dualArmed: Boolean(prA.hasAutoMerge && prB.hasAutoMerge),
    };

    confirmedConflictPairs.push(pairRecord);
    if (jaccard >= jaccardThreshold) {
      competingPairs.push(pairRecord);
    }
  }

  const enrichClusters = (components, prefix) =>
    components.map((component, idx) => {
      const clusterId = `${prefix}-${idx + 1}`;
      const hasDuplicatePair = component.pairs.some(
        (p) => p.classification === 'duplicate-candidate',
      );
      const classification = hasDuplicatePair ? 'duplicate-candidate' : 'feature-overlap';
      const { winner, eligibleMembers } = selectClusterWinner(component.members, prByNumber);
      const armedMembers = component.members.filter((num) => prByNumber.get(num)?.hasAutoMerge);
      const maxJaccard = component.pairs.reduce((acc, p) => Math.max(acc, p.jaccard), 0);
      const allConflictingFiles = [
        ...new Set(component.pairs.flatMap((p) => p.conflictingFiles)),
      ].sort();
      const allSharedFiles = [
        ...new Set(component.pairs.flatMap((p) => p.sharedFiles)),
      ].sort();
      const blockedPeers =
        winner === null
          ? []
          : eligibleMembers.filter((num) => num !== winner);
      const dualArmedDisarmTargets =
        armedMembers.length > 1
          ? armedMembers.filter((num) => num !== winner)
          : [];

      return {
        id: clusterId,
        members: component.members,
        classification,
        maxJaccard,
        winner,
        eligibleMembers,
        armedMembers,
        dualArmed: armedMembers.length > 1,
        dualArmedDisarmTargets,
        blockedPeers,
        conflictingFilesCount: allConflictingFiles.length,
        conflictingFiles: allConflictingFiles.slice(0, MAX_OUTPUT_FILES),
        sharedFilesCount: allSharedFiles.length,
        sharedFiles: allSharedFiles.slice(0, MAX_OUTPUT_FILES),
        pairs: component.pairs,
      };
    });

  // Competing clusters: Jaccard >= threshold AND confirmed pairwise conflict (triage labels & comments)
  const competingClusters = enrichClusters(buildConnectedClusters(competingPairs), 'competing');

  // Conflict clusters: ALL confirmed pairwise conflicts (auto-merge serialization gate)
  const conflictClusters = enrichClusters(buildConnectedClusters(confirmedConflictPairs), 'conflict');

  const dualArmedPairs = confirmedConflictPairs.filter((p) => p.dualArmed);
  const labelSyncPlan = computeLabelSyncPlan(normalizedPrs, competingClusters);

  // Build compact per-PR lookup map for workflows
  const competingByPr = {};
  for (const cluster of competingClusters) {
    for (const prNum of cluster.members) {
      competingByPr[String(prNum)] = {
        clusterId: cluster.id,
        classification: cluster.classification,
        maxJaccard: cluster.maxJaccard,
        winner: cluster.winner,
        peers: cluster.members.filter((n) => n !== prNum),
        conflictingFilesCount: cluster.conflictingFilesCount,
        conflictingFiles: cluster.conflictingFiles,
      };
    }
  }

  const gateByPr = {};
  for (const cluster of conflictClusters) {
    for (const prNum of cluster.members) {
      const pr = prByNumber.get(prNum);
      const isWinner = cluster.winner === prNum;
      const blockedBy = cluster.winner !== null && !isWinner ? cluster.winner : null;
      const shouldDisarm =
        Boolean(pr?.hasAutoMerge) &&
        blockedBy !== null;

      gateByPr[String(prNum)] = {
        clusterId: cluster.id,
        classification: cluster.classification,
        winner: cluster.winner,
        blockedBy,
        decision: blockedBy !== null ? 'block' : 'allow',
        shouldDisarm,
        dualArmed: cluster.dualArmed,
        peers: cluster.members.filter((n) => n !== prNum),
        conflictingFilesCount: cluster.conflictingFilesCount,
        conflictingFiles: cluster.conflictingFiles,
      };
    }
  }

  return {
    totalOpenPrs: normalizedPrs.length,
    candidatePairCount: candidatePairs.length,
    confirmedConflictPairCount: confirmedConflictPairs.length,
    competingClusterCount: competingClusters.length,
    conflictClusterCount: conflictClusters.length,
    dualArmedPairCount: dualArmedPairs.length,
    dualArmedPairs,
    competingClusters,
    conflictClusters,
    competingByPr,
    gateByPr,
    labelSyncPlan,
  };
}

/**
 * Evaluate the auto-merge gate decision for a single PR number.
 */
export function evaluatePrGate(analysis, prNumber) {
  const num = Number(prNumber);
  const entry = analysis.gateByPr[String(num)];
  if (!entry) {
    return {
      prNumber: num,
      decision: 'allow',
      winner: num,
      blockedBy: null,
      shouldDisarm: false,
      clusterId: null,
      classification: null,
      peers: [],
      conflictingFilesCount: 0,
      conflictingFiles: [],
      reason: 'No conflicting open pull requests detected.',
    };
  }

  if (entry.decision === 'block') {
    return {
      prNumber: num,
      decision: 'block',
      winner: entry.winner,
      blockedBy: entry.blockedBy,
      shouldDisarm: entry.shouldDisarm,
      clusterId: entry.clusterId,
      classification: entry.classification,
      peers: entry.peers,
      conflictingFilesCount: entry.conflictingFilesCount,
      conflictingFiles: entry.conflictingFiles,
      reason: `Conflicts with higher-priority competing PR #${entry.blockedBy} (${entry.classification}).`,
    };
  }

  return {
    prNumber: num,
    decision: 'allow',
    winner: entry.winner,
    blockedBy: null,
    shouldDisarm: false,
    clusterId: entry.clusterId,
    classification: entry.classification,
    peers: entry.peers,
    conflictingFilesCount: entry.conflictingFilesCount,
    conflictingFiles: entry.conflictingFiles,
    reason:
      entry.winner === num
        ? `Selected as deterministic auto-merge winner for ${entry.clusterId}.`
        : 'No higher-priority eligible competing PR holds auto-merge.',
  };
}

/**
 * Format an idempotent triage comment for a PR in a competing cluster.
 */
export function formatClusterComment(cluster, prNumber) {
  const peers = cluster.members
    .filter((n) => n !== prNumber)
    .map((n) => `#${n}`)
    .join(', ');
  const classificationLabel =
    cluster.classification === 'duplicate-candidate'
      ? 'Duplicate candidate'
      : 'Overlapping feature PRs';
  const winnerText =
    cluster.winner === null
      ? 'None (no eligible `auto-merge` PR in cluster)'
      : cluster.winner === prNumber
        ? `**#${cluster.winner} (this PR)**`
        : `#${cluster.winner}`;

  const files = cluster.conflictingFiles.slice(0, MAX_COMMENT_FILES);
  const filesMd =
    files.length > 0
      ? files.map((f) => `- \`${f}\``).join('\n') +
        (cluster.conflictingFilesCount > files.length
          ? `\n- _...and ${cluster.conflictingFilesCount - files.length} more file(s)_`
          : '')
      : '- _Confirmed via `git merge-tree`._';

  return [
    COMPETING_COMMENT_MARKER,
    `⚠️ **Competing PR overlap detected (${classificationLabel})**`,
    '',
    `This PR has confirmed pairwise merge conflicts with open PR(s): ${peers}.`,
    '',
    `- **Cluster:** \`${cluster.id}\``,
    `- **Classification:** ${classificationLabel}`,
    `- **Max file Jaccard similarity:** ${cluster.maxJaccard.toFixed(2)}`,
    `- **Auto-merge priority winner:** ${winnerText}`,
    '',
    '**Conflicting files:**',
    filesMd,
    '',
    'Only the deterministic winner may hold native auto-merge until it merges or closes. To override priority, add `do-not-merge` or remove `auto-merge` on the unwanted PR.',
  ].join('\n');
}

/**
 * Format an idempotent notice comment when auto-merge is blocked for a PR.
 */
export function formatAutoMergeBlockComment(gateResult) {
  const files = (gateResult.conflictingFiles ?? []).slice(0, MAX_COMMENT_FILES);
  const filesMd =
    files.length > 0
      ? files.map((f) => `- \`${f}\``).join('\n') +
        (gateResult.conflictingFilesCount > files.length
          ? `\n- _...and ${gateResult.conflictingFilesCount - files.length} more file(s)_`
          : '')
      : '- _Confirmed via pairwise `git merge-tree`._';

  return [
    AUTOMERGE_BLOCK_COMMENT_MARKER,
    `⏸️ **Auto-merge deferred — competing PR conflict with #${gateResult.blockedBy}**`,
    '',
    `This PR conflicts with higher-priority competing PR #${gateResult.blockedBy} (\`${gateResult.classification ?? 'feature-overlap'}\`). Native auto-merge is serialized so only #${gateResult.blockedBy} stays armed until it merges or closes.`,
    '',
    '**Conflicting files:**',
    filesMd,
    '',
    `To merge this PR instead, add \`do-not-merge\` or remove \`auto-merge\` on #${gateResult.blockedBy}; the next workflow run will promote this PR automatically.`,
  ].join('\n');
}

/**
 * Format a Markdown summary table for `$GITHUB_STEP_SUMMARY`.
 */
export function formatStepSummaryMarkdown(analysis) {
  const lines = [
    '',
    '### Competing Open PR Overlap & Conflict Summary',
    '',
    `- Open PRs inspected: ${analysis.totalOpenPrs}`,
    `- Candidate overlapping pairs checked via \`git merge-tree\`: ${analysis.candidatePairCount}`,
    `- Confirmed pairwise conflicting pairs: ${analysis.confirmedConflictPairCount}`,
    `- Competing clusters (Jaccard >= 0.5 + confirmed conflict): ${analysis.competingClusterCount}`,
    `- Dual-armed auto-merge pairs detected: ${analysis.dualArmedPairCount}`,
    '',
  ];

  if (analysis.competingClusters.length === 0) {
    lines.push('No competing open PR clusters (Jaccard >= 0.5 with confirmed pairwise conflicts) detected.');
    return lines.join('\n');
  }

  lines.push('| Cluster | PRs | Classification | Max Jaccard | Winner | Dual-Armed | Conflicting Files |');
  lines.push('|---------|-----|----------------|-------------|--------|------------|-------------------|');

  for (const cluster of analysis.competingClusters) {
    const membersMd = cluster.members.map((n) => `#${n}`).join(', ');
    const winnerMd = cluster.winner === null ? 'none' : `#${cluster.winner}`;
    const dualMd = cluster.dualArmed ? '⚠️ Yes' : 'No';
    const previewFiles = cluster.conflictingFiles
      .slice(0, 4)
      .map((f) => `\`${f}\``)
      .join(', ');
    const more =
      cluster.conflictingFilesCount > 4
        ? ` (+${cluster.conflictingFilesCount - 4} more)`
        : '';
    lines.push(
      `| \`${cluster.id}\` | ${membersMd} | \`${cluster.classification}\` | ${cluster.maxJaccard.toFixed(2)} | ${winnerMd} | ${dualMd} | ${cluster.conflictingFilesCount}: ${previewFiles}${more} |`,
    );
  }

  return lines.join('\n');
}

/**
 * Load a JSON fixture for offline/unit-test execution.
 * Fixture shape:
 * {
 *   prs: [...],
 *   conflicts: [{ prA, prB, conflictingFiles: [...] }]
 * }
 */
export function analyzeFixtureObject(fixture, options = {}) {
  const prs = (fixture.prs ?? []).map((pr) => normalizePrRecord(pr));
  const filesByPr = new Map();
  for (const pr of prs) {
    filesByPr.set(pr.number, pr.files ?? []);
  }
  const pairConflicts = new Map();
  for (const entry of fixture.conflicts ?? []) {
    const a = Math.min(Number(entry.prA), Number(entry.prB));
    const b = Math.max(Number(entry.prA), Number(entry.prB));
    pairConflicts.set(`${a}:${b}`, {
      hasConflict: entry.hasConflict !== false,
      conflictingFiles: [...(entry.conflictingFiles ?? [])].sort(),
    });
  }
  return analyzeCompetingPrs({
    prs,
    filesByPr,
    pairConflicts,
    jaccardThreshold: options.jaccardThreshold ?? DEFAULT_JACCARD_THRESHOLD,
  });
}

function parseCliArgs(argv) {
  const opts = {
    repo: process.env.GITHUB_REPOSITORY || '',
    baseRef: DEFAULT_BASE_BRANCH,
    pr: null,
    fixture: null,
    summaryFile: null,
    format: 'json',
    compact: false,
    jaccardThreshold: DEFAULT_JACCARD_THRESHOLD,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--repo' && argv[i + 1]) {
      opts.repo = argv[++i];
    } else if (arg === '--base' && argv[i + 1]) {
      opts.baseRef = argv[++i];
    } else if (arg === '--pr' && argv[i + 1]) {
      const parsed = Number(argv[++i]);
      if (!Number.isInteger(parsed) || parsed <= 0) {
        throw new Error(`Invalid --pr value: ${argv[i]}`);
      }
      opts.pr = parsed;
    } else if (arg === '--fixture' && argv[i + 1]) {
      opts.fixture = argv[++i];
    } else if (arg === '--summary-file' && argv[i + 1]) {
      opts.summaryFile = argv[++i];
    } else if (arg === '--format' && argv[i + 1]) {
      opts.format = argv[++i];
    } else if (arg === '--compact') {
      opts.compact = true;
    } else if (arg === '--jaccard-threshold' && argv[i + 1]) {
      const val = Number(argv[++i]);
      if (!Number.isFinite(val) || val < 0 || val > 1) {
        throw new Error(`Invalid --jaccard-threshold value: ${argv[i]}`);
      }
      opts.jaccardThreshold = val;
    } else if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else {
      throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }
  return opts;
}

function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  if (opts.help) {
    process.stdout.write(
      'Usage: node scripts/qa/detect-competing-prs.mjs [--repo owner/repo | --fixture path.json] [--pr N] [--base master] [--summary-file path] [--format json|markdown]\n',
    );
    return;
  }

  let analysis;
  let warnings = [];

  if (opts.fixture) {
    const raw = JSON.parse(readFileSync(resolve(opts.fixture), 'utf8'));
    analysis = analyzeFixtureObject(raw, { jaccardThreshold: opts.jaccardThreshold });
  } else {
    if (!opts.repo) {
      throw new Error('Missing --repo <owner/repo> (or GITHUB_REPOSITORY env var).');
    }
    const { prs, pagesFetched } = fetchOpenPullRequests({
      repo: opts.repo,
      baseRef: opts.baseRef,
    });
    const inspected = inspectLiveRepository({
      repo: opts.repo,
      prs,
      baseRef: opts.baseRef,
      targetPrNumber: opts.pr,
    });
    warnings = inspected.warnings;
    analysis = analyzeCompetingPrs({
      prs,
      filesByPr: inspected.filesByPr,
      pairConflicts: inspected.pairConflicts,
      jaccardThreshold: opts.jaccardThreshold,
    });
    analysis.pagesFetched = pagesFetched;
  }

  if (warnings.length > 0) {
    for (const warning of warnings) {
      process.stderr.write(`::warning::${warning}\n`);
    }
  }

  if (opts.summaryFile) {
    appendFileSync(opts.summaryFile, `${formatStepSummaryMarkdown(analysis)}\n`, 'utf8');
  }

  if (opts.pr !== null) {
    const gate = evaluatePrGate(analysis, opts.pr);
    gate.blockCommentBody =
      gate.decision === 'block' ? formatAutoMergeBlockComment(gate) : null;
    if (opts.format === 'markdown') {
      process.stdout.write(`${gate.blockCommentBody ?? gate.reason}\n`);
    } else {
      process.stdout.write(`${JSON.stringify(gate)}\n`);
    }
    return;
  }

  if (opts.format === 'markdown') {
    process.stdout.write(`${formatStepSummaryMarkdown(analysis)}\n`);
    return;
  }

  // Emit compact bounded JSON suitable for GitHub Actions workflow outputs.
  const output = {
    totalOpenPrs: analysis.totalOpenPrs,
    pagesFetched: analysis.pagesFetched ?? 1,
    candidatePairCount: analysis.candidatePairCount,
    confirmedConflictPairCount: analysis.confirmedConflictPairCount,
    competingClusterCount: analysis.competingClusterCount,
    conflictClusterCount: analysis.conflictClusterCount,
    dualArmedPairCount: analysis.dualArmedPairCount,
    competingByPr: analysis.competingByPr,
    gateByPr: analysis.gateByPr,
    labelSyncPlan: analysis.labelSyncPlan,
  };
  if (!opts.compact) {
    const clusterComments = {};
    for (const cluster of analysis.competingClusters) {
      for (const prNum of cluster.members) {
        clusterComments[String(prNum)] = formatClusterComment(cluster, prNum);
      }
    }
    output.clusterComments = clusterComments;
  }
  process.stdout.write(`${JSON.stringify(output)}\n`);
}

const isMainModule =
  process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
  try {
    main();
  } catch (err) {
    process.stderr.write(`::error::detect-competing-prs failed: ${err?.message ?? String(err)}\n`);
    process.exit(1);
  }
}
