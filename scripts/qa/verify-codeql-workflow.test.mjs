/**
 * ============================================================
 * FILE: scripts/qa/verify-codeql-workflow.test.mjs
 * PURPOSE:
 *   Regression test suite for `.github/workflows/codeql.yml`.
 *   Verifies tiered PR vs trunk/nightly query suites, branch-scoped
 *   concurrency cancellation for `pull_request` and `push` (both
 *   structurally and via GitHub Actions expression evaluation),
 *   non-code path filtering (trigger-level `paths-ignore` on `push`
 *   only and in-job changed-files filter on `pull_request`), SARIF
 *   upload enforcement, and workflow security invariants.
 *
 * RESPONSIBILITIES:
 *   - Guard required check context name (`Analyze (JavaScript / TypeScript)`)
 *   - Verify concurrency groups `pull_request` and `push` by workflow+ref with
 *     `cancel-in-progress: true`, while isolating `schedule` and
 *     `workflow_dispatch` by `github.run_id` without cancellation
 *   - Evaluate GitHub Actions concurrency expressions across all 4 trigger
 *     events to catch `&&` / `||` operator-precedence regressions
 *   - Verify `pull_request` runs `security-extended` while `push`, daily
 *     `schedule` (`0 6 * * *`), and `workflow_dispatch` run
 *     `security-extended,security-and-quality`
 *   - Verify `paths-ignore` is present on `on.push` and absent on
 *     `on.pull_request`, and behaviorally test the in-job changed-files bash
 *     filter against synthetic git diffs
 *   - Verify `upload: always`, `output: sarif-results`, and non-empty SARIF
 *     verification remain enforced
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered by `npm run test:discover`; guards `.github/workflows/codeql.yml`
 *   against regressions that could stall required status checks or reintroduce
 *   runner bursts.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:child_process, node:fs, node:os,
 *     node:path, node:url (no third-party dependencies)
 *
 * DATA FLOW:
 *   Input:  `.github/workflows/codeql.yml` + temporary synthetic git repositories
 *   Output: pass/fail assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created alongside tiered CodeQL workflow updates.
 *   - 2027-01-01: Added GitHub Actions concurrency expression evaluator test
 *     covering `push`, `pull_request`, `schedule`, and `workflow_dispatch`.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CODEQL_WORKFLOW_PATH = resolve(REPO_ROOT, '.github/workflows/codeql.yml');
const CODEQL_YML = readFileSync(CODEQL_WORKFLOW_PATH, 'utf8');

const EXPECTED_IGNORED_PATHS = [
  '**/*.md',
  'docs/**',
  'qa_artifacts/**',
  'artifacts/**',
  'research/**',
  'planning/**',
  'e2e-verification/**',
];

/**
 * Extract the top-level YAML block for a given section name (e.g. `on`, `concurrency`).
 */
function extractTopLevelBlock(yaml, key) {
  const lines = yaml.split(/\r?\n/);
  const startIdx = lines.findIndex((line) => line === `${key}:`);
  assert.notEqual(startIdx, -1, `Expected top-level section "${key}:" in codeql.yml`);

  const collected = [];
  for (let i = startIdx + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.length > 0 && !line.startsWith(' ') && !line.startsWith('#')) {
      break;
    }
    collected.push(line);
  }
  return collected.join('\n');
}

/**
 * Evaluate a GitHub Actions boolean/string concurrency expression for a given
 * `github` context so precedence bugs in `&&` / `||` are caught directly.
 */
function evaluateGhaExpression(template, githubCtx) {
  const trimmed = template.trim();

  function evalExpr(expr) {
    const tokens = expr
      .replace(/\bgithub\.workflow\b/g, JSON.stringify(githubCtx.workflow))
      .replace(/\bgithub\.ref\b/g, JSON.stringify(githubCtx.ref))
      .replace(/\bgithub\.run_id\b/g, JSON.stringify(githubCtx.run_id))
      .replace(/\bgithub\.event_name\b/g, JSON.stringify(githubCtx.event_name));

    if (!/^[\s()|&='"a-zA-Z0-9_./-]+$/.test(tokens)) {
      throw new Error(`Unsupported token in GitHub Actions expression: ${expr}`);
    }

    let pos = 0;
    const skipWs = () => {
      while (pos < tokens.length && /\s/.test(tokens[pos])) pos += 1;
    };
    const parseString = () => {
      skipWs();
      const quote = tokens[pos];
      if (quote !== "'" && quote !== '"') return null;
      pos += 1;
      let out = '';
      while (pos < tokens.length && tokens[pos] !== quote) {
        out += tokens[pos];
        pos += 1;
      }
      if (tokens[pos] !== quote) throw new Error(`Unterminated string in expression: ${expr}`);
      pos += 1;
      return out;
    };
    const parsePrimary = () => {
      skipWs();
      if (tokens[pos] === '(') {
        pos += 1;
        const val = parseOr();
        skipWs();
        if (tokens[pos] !== ')') throw new Error(`Missing closing ')' in expression: ${expr}`);
        pos += 1;
        return val;
      }
      const left = parseString();
      if (left === null) {
        if (tokens.slice(pos, pos + 4) === 'true') {
          pos += 4;
          return true;
        }
        if (tokens.slice(pos, pos + 5) === 'false') {
          pos += 5;
          return false;
        }
        throw new Error(`Unexpected token at ${pos} in expression: ${expr}`);
      }
      skipWs();
      if (tokens.slice(pos, pos + 2) === '==') {
        pos += 2;
        const right = parseString();
        return left === right;
      }
      if (tokens.slice(pos, pos + 2) === '!=') {
        pos += 2;
        const right = parseString();
        return left !== right;
      }
      return left;
    };
    const parseAnd = () => {
      let left = parsePrimary();
      while (pos < tokens.length) {
        skipWs();
        if (tokens.slice(pos, pos + 2) === '&&') {
          pos += 2;
          const right = parsePrimary();
          left = left ? right : left;
        } else {
          break;
        }
      }
      return left;
    };
    const parseOr = () => {
      let left = parseAnd();
      while (pos < tokens.length) {
        skipWs();
        if (tokens.slice(pos, pos + 2) === '||') {
          pos += 2;
          const right = parseAnd();
          left = left ? left : right;
        } else {
          break;
        }
      }
      return left;
    };

    const result = parseOr();
    skipWs();
    if (pos !== tokens.length) {
      throw new Error(`Trailing characters at ${pos} in expression: ${expr}`);
    }
    return result;
  }

  const singleMatch = trimmed.match(/^\$\{\{\s*([\s\S]+?)\s*\}\}$/);
  if (singleMatch && !singleMatch[1].includes('${{')) {
    return evalExpr(singleMatch[1]);
  }

  return trimmed.replace(/\$\{\{\s*([\s\S]+?)\s*\}\}/g, (_, inner) => String(evalExpr(inner)));
}

/**
 * Extract the `run: |` bash script from the in-job `changed-files` step.
 */
function extractChangedFilesRunScript(yaml) {
  const lines = yaml.split(/\r?\n/);
  const idIdx = lines.findIndex((line) => /^\s+id:\s*changed-files\s*$/.test(line));
  assert.notEqual(idIdx, -1, 'Expected step with `id: changed-files` in codeql.yml');

  let runIdx = -1;
  for (let i = idIdx + 1; i < lines.length; i += 1) {
    if (/^\s+-\s+name:/.test(lines[i])) {
      break;
    }
    if (/^\s+run:\s*\|\s*$/.test(lines[i])) {
      runIdx = i;
      break;
    }
  }
  assert.notEqual(runIdx, -1, 'Expected multiline `run: |` block inside `changed-files` step');

  const bodyLines = [];
  let baseIndent = null;
  for (let i = runIdx + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.trim() === '') {
      bodyLines.push('');
      continue;
    }
    const indent = line.match(/^(\s*)/)[1].length;
    if (baseIndent === null) {
      baseIndent = indent;
    }
    if (indent < baseIndent) {
      break;
    }
    bodyLines.push(line.slice(baseIndent));
  }

  return bodyLines.join('\n');
}

/**
 * Run the extracted changed-files bash script inside a temporary git repo with
 * a base commit and PR head commit modifying the supplied files.
 */
function runChangedFilesFilter({ eventName, prFiles = [], omitShas = false }) {
  const workDir = mkdtempSync(join(tmpdir(), 'codeql-filter-test-'));
  const repoDir = join(workDir, 'repo');
  const outputFile = join(workDir, 'github_output.txt');
  mkdirSync(repoDir, { recursive: true });
  writeFileSync(outputFile, '', 'utf8');

  try {
    const git = (args) =>
      execFileSync('git', args, {
        cwd: repoDir,
        encoding: 'utf8',
        env: {
          ...process.env,
          GIT_AUTHOR_NAME: 'Test Bot',
          GIT_AUTHOR_EMAIL: 'test@example.com',
          GIT_COMMITTER_NAME: 'Test Bot',
          GIT_COMMITTER_EMAIL: 'test@example.com',
        },
      }).trim();

    git(['init', '-b', 'master']);
    writeFileSync(join(repoDir, 'README.md'), '# Base\n', 'utf8');
    git(['add', 'README.md']);
    git(['commit', '-m', 'chore: base commit']);
    const baseSha = git(['rev-parse', 'HEAD']);

    git(['checkout', '-b', 'pr-branch']);
    for (const relPath of prFiles) {
      const fullPath = join(repoDir, relPath);
      mkdirSync(dirname(fullPath), { recursive: true });
      writeFileSync(fullPath, `updated ${relPath}\n`, 'utf8');
    }
    if (prFiles.length > 0) {
      git(['add', '.']);
      git(['commit', '-m', 'chore: pr changes']);
    } else {
      git(['commit', '--allow-empty', '-m', 'chore: empty pr commit']);
    }
    const headSha = git(['rev-parse', 'HEAD']);

    const script = extractChangedFilesRunScript(CODEQL_YML);
    const stdout = execFileSync('bash', ['-c', script], {
      cwd: repoDir,
      encoding: 'utf8',
      env: {
        ...process.env,
        GITHUB_OUTPUT: outputFile,
        EVENT_NAME: eventName,
        PR_BASE_SHA: omitShas ? '' : baseSha,
        PR_HEAD_SHA: omitShas ? '' : headSha,
      },
    });

    const outputContents = readFileSync(outputFile, 'utf8');
    const match = outputContents.match(/^should_scan=(true|false)$/m);
    assert.ok(match, `Expected should_scan output in GITHUB_OUTPUT, got: ${JSON.stringify(outputContents)}`);
    return { shouldScan: match[1] === 'true', stdout };
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

test('codeql.yml preserves required check job name and SHA-pinned least-privilege security posture', () => {
  assert.match(CODEQL_YML, /^\s+name:\s*Analyze \(JavaScript \/ TypeScript\)\s*$/m);

  // Top-level permissions remain read-only; security-events: write is scoped to jobs.analyze.
  const topPermissions = extractTopLevelBlock(CODEQL_YML, 'permissions');
  assert.match(topPermissions, /^\s+contents:\s*read\s*$/m);
  assert.doesNotMatch(topPermissions, /security-events:\s*write/);

  // All external uses: lines must remain pinned to 40-char commit SHAs.
  const externalUses = [...CODEQL_YML.matchAll(/^\s*uses:\s*([^\s#]+)/gm)].map((m) => m[1]);
  assert.ok(externalUses.length >= 3, 'Expected checkout, init, and analyze action uses');
  for (const ref of externalUses) {
    assert.match(ref, /@[0-9a-f]{40}$/, `Action ${ref} must be pinned to a 40-char commit SHA`);
  }
  assert.match(CODEQL_YML, /persist-credentials:\s*false/);
});

test('codeql.yml configures branch-scoped concurrency cancellation for pull_request and push while isolating schedule and workflow_dispatch', () => {
  const concurrencyBlock = extractTopLevelBlock(CODEQL_YML, 'concurrency');

  assert.match(
    concurrencyBlock,
    /group:\s*\$\{\{\s*github\.workflow\s*\}\}-\$\{\{\s*\(github\.event_name == 'pull_request' \|\| github\.event_name == 'push'\)\s*&&\s*github\.ref\s*\|\|\s*github\.run_id\s*\}\}/,
    'concurrency.group must group pull_request and push by github.workflow-github.ref and isolate other events by github.run_id',
  );
  assert.match(
    concurrencyBlock,
    /cancel-in-progress:\s*\$\{\{\s*github\.event_name == 'pull_request' \|\| github\.event_name == 'push'\s*\}\}/,
    'concurrency.cancel-in-progress must be true for pull_request and push only',
  );

  // Evaluate the live GitHub Actions expressions across all 4 trigger events.
  const groupMatch = concurrencyBlock.match(/^\s*group:\s*(.+?)\s*$/m);
  const cancelMatch = concurrencyBlock.match(/^\s*cancel-in-progress:\s*(.+?)\s*$/m);
  assert.ok(groupMatch, 'Expected concurrency.group expression');
  assert.ok(cancelMatch, 'Expected concurrency.cancel-in-progress expression');

  const scenarios = [
    {
      event_name: 'push',
      ref: 'refs/heads/master',
      expectedGroup: 'CodeQL Security Analysis-refs/heads/master',
      expectedCancel: true,
    },
    {
      event_name: 'pull_request',
      ref: 'refs/pull/123/merge',
      expectedGroup: 'CodeQL Security Analysis-refs/pull/123/merge',
      expectedCancel: true,
    },
    {
      event_name: 'schedule',
      ref: 'refs/heads/master',
      expectedGroup: 'CodeQL Security Analysis-987654321',
      expectedCancel: false,
    },
    {
      event_name: 'workflow_dispatch',
      ref: 'refs/heads/master',
      expectedGroup: 'CodeQL Security Analysis-987654321',
      expectedCancel: false,
    },
  ];

  for (const scenario of scenarios) {
    const ctx = {
      workflow: 'CodeQL Security Analysis',
      ref: scenario.ref,
      run_id: '987654321',
      event_name: scenario.event_name,
    };
    assert.equal(
      evaluateGhaExpression(groupMatch[1], ctx),
      scenario.expectedGroup,
      `concurrency.group for ${scenario.event_name} evaluated unexpectedly`,
    );
    assert.equal(
      evaluateGhaExpression(cancelMatch[1], ctx),
      scenario.expectedCancel,
      `concurrency.cancel-in-progress for ${scenario.event_name} evaluated unexpectedly`,
    );
  }
});

test('codeql.yml configures tiered query suites and daily nightly schedule', () => {
  const onBlock = extractTopLevelBlock(CODEQL_YML, 'on');
  assert.match(onBlock, /cron:\s*['"]0 6 \* \* \*['"]/, 'schedule cron must run daily at 06:00 UTC');
  assert.doesNotMatch(onBlock, /cron:\s*['"]0 6 \* \* 1['"]/, 'weekly Monday cron must be replaced with daily cron');
  assert.match(onBlock, /^\s+workflow_dispatch:/m);

  assert.match(
    CODEQL_YML,
    /queries:\s*\$\{\{\s*github\.event_name == 'pull_request' && 'security-extended' \|\| 'security-extended,security-and-quality'\s*\}\}/,
    'Initialize CodeQL must run security-extended on pull_request and security-extended,security-and-quality on push/schedule/workflow_dispatch',
  );
});

test('codeql.yml keeps paths-ignore on push only and never on pull_request trigger', () => {
  const onBlock = extractTopLevelBlock(CODEQL_YML, 'on');
  const pushMatch = onBlock.match(/^\s{2}push:\n([\s\S]*?)(?=^\s{2}pull_request:)/m);
  assert.ok(pushMatch, 'Expected push trigger block before pull_request');
  const pushBlock = pushMatch[1];

  assert.match(pushBlock, /^\s{4}paths-ignore:/m, 'on.push must define paths-ignore');
  for (const pattern of EXPECTED_IGNORED_PATHS) {
    assert.ok(
      pushBlock.includes(`'${pattern}'`) || pushBlock.includes(`"${pattern}"`),
      `on.push.paths-ignore must include ${pattern}`,
    );
  }

  const prMatch = onBlock.match(/^\s{2}pull_request:\n([\s\S]*?)(?=^\s{2}schedule:)/m);
  assert.ok(prMatch, 'Expected pull_request trigger block before schedule');
  const prBlock = prMatch[1];
  assert.doesNotMatch(
    prBlock,
    /paths-ignore:/,
    'on.pull_request must never use trigger-level paths-ignore when Analyze (JavaScript / TypeScript) is a required status check',
  );
});

test('codeql.yml gates CodeQL steps on changed-files output and enforces SARIF upload and non-empty verification', () => {
  // All three CodeQL execution steps must be gated by steps.changed-files.outputs.should_scan == 'true'.
  const gatedStepNames = [
    'Initialize CodeQL',
    'Perform CodeQL Analysis',
    'Verify non-empty SARIF output',
  ];
  for (const stepName of gatedStepNames) {
    const stepPattern = new RegExp(
      `- name:\\s*${stepName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\n\\s+if:\\s*steps\\.changed-files\\.outputs\\.should_scan == 'true'`,
    );
    assert.match(
      CODEQL_YML,
      stepPattern,
      `Step "${stepName}" must be gated by steps.changed-files.outputs.should_scan == 'true'`,
    );
  }

  // SARIF output + upload enforcement must remain intact.
  assert.match(CODEQL_YML, /^\s+output:\s*sarif-results\s*$/m);
  assert.match(CODEQL_YML, /^\s+upload:\s*always\s*$/m);
  assert.match(CODEQL_YML, /find sarif-results -type f -name '\*\.sarif' -size \+0c/);
});

test('in-job changed-files filter skips CodeQL on docs/non-code-only PRs and runs on code PRs and non-PR events', () => {
  // Docs and non-code-only PR -> should_scan=false
  const docsOnly = runChangedFilesFilter({
    eventName: 'pull_request',
    prFiles: [
      'README.md',
      'src/components/README.md',
      'docs/engineering/guide.md',
      'docs/assets/diagram.svg',
      'qa_artifacts/report.json',
      'artifacts/summary.txt',
      'research/notes.txt',
      'planning/roadmap.txt',
      'e2e-verification/smoke.spec.ts',
    ],
  });
  assert.equal(docsOnly.shouldScan, false, 'Docs/non-code-only PR should skip CodeQL');

  // Mixed PR (docs + TypeScript) -> should_scan=true
  const mixedPr = runChangedFilesFilter({
    eventName: 'pull_request',
    prFiles: ['docs/guide.md', 'src/server/routes/health.ts'],
  });
  assert.equal(mixedPr.shouldScan, true, 'PR modifying code alongside docs must run CodeQL');

  // Workflow edit -> should_scan=true
  const workflowPr = runChangedFilesFilter({
    eventName: 'pull_request',
    prFiles: ['.github/workflows/codeql.yml'],
  });
  assert.equal(workflowPr.shouldScan, true, 'PR modifying workflow files must run CodeQL');

  // Prefix-collision path (docs-extra/) and .mdx -> should_scan=true
  const prefixCollision = runChangedFilesFilter({
    eventName: 'pull_request',
    prFiles: ['docs-extra/index.ts'],
  });
  assert.equal(prefixCollision.shouldScan, true, 'docs-extra/ must not match docs/* ignore rule');

  const mdxFile = runChangedFilesFilter({
    eventName: 'pull_request',
    prFiles: ['src/pages/Guide.mdx'],
  });
  assert.equal(mdxFile.shouldScan, true, '.mdx files must not match *.md ignore rule');

  // Non-PR events always scan
  for (const eventName of ['push', 'schedule', 'workflow_dispatch']) {
    const res = runChangedFilesFilter({
      eventName,
      prFiles: ['README.md'],
    });
    assert.equal(res.shouldScan, true, `Event ${eventName} must always run CodeQL`);
  }

  // Missing SHAs on pull_request fail closed to should_scan=true
  const missingShas = runChangedFilesFilter({
    eventName: 'pull_request',
    prFiles: ['README.md'],
    omitShas: true,
  });
  assert.equal(missingShas.shouldScan, true, 'Missing PR SHAs must fail closed to running CodeQL');
});
