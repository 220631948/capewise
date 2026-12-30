/**
 * ============================================================
 * FILE: scripts/qa/verify-codeql-workflow.test.mjs
 * PURPOSE:
 *   Automated regression test for `.github/workflows/codeql.yml`.
 *   Verifies that CodeQL cancels superseded `push` and `pull_request`
 *   runs per workflow and ref, isolates `schedule` and `workflow_dispatch`
 *   runs by `github.run_id` without cancellation, skips non-code paths
 *   via `paths-ignore`, and preserves the full `security-extended,security-and-quality`
 *   query suite, native SARIF upload (`upload: always`), and fail-closed
 *   non-empty SARIF verification.
 *
 * RESPONSIBILITIES:
 *   - Parse `.github/workflows/codeql.yml` triggers, concurrency, and analyze steps
 *   - Assert branch-scoped concurrency cancellation for `push` and `pull_request`
 *     and run-scoped non-cancelling isolation for `schedule` and `workflow_dispatch`
 *   - Assert `paths-ignore` filters under both `on.push` and `on.pull_request`
 *   - Assert `queries: security-extended,security-and-quality`, `upload: always`,
 *     `output: sarif-results`, and fail-closed non-empty SARIF verification
 *   - Prove fail-closed detection via negative fixture tests
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered by `npm run test:discover` (`scripts/qa/run-discovered-tests.mjs`).
 *   Guards `.github/workflows/codeql.yml` against concurrency, trigger, or SARIF
 *   upload regressions.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, node:url (built-in only)
 *
 * DATA FLOW:
 *   Input:  `.github/workflows/codeql.yml` (and synthetic negative fixtures)
 *   Output: TAP test assertions; fails closed on any policy regression
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created to guard hardened CodeQL concurrency, paths-ignore,
 *     query suite, and SARIF upload/verification invariants.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CODEQL_WORKFLOW_PATH = resolve(REPO_ROOT, '.github/workflows/codeql.yml');

const REQUIRED_PATHS_IGNORE = [
  '**/*.md',
  'docs/**',
  'qa_artifacts/**',
  'artifacts/**',
  'research/**',
  'planning/**',
  'e2e-verification/**',
];

/**
 * Strip full-line YAML comments while preserving indentation.
 */
function stripComments(yamlText) {
  return yamlText
    .split(/\r?\n/)
    .filter((line) => !/^\s*#/.test(line))
    .join('\n');
}

/**
 * Extract a top-level YAML block (e.g., `on:`, `concurrency:`, `jobs:`)
 * up to the next column-0 key.
 */
function extractTopLevelBlock(yamlText, key) {
  const lines = stripComments(yamlText).split('\n');
  const startIdx = lines.findIndex((line) => new RegExp(`^${key}:\\s*$`).test(line));
  if (startIdx === -1) return null;

  const blockLines = [];
  for (let i = startIdx + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^\S/.test(line)) break;
    blockLines.push(line);
  }
  return blockLines.join('\n');
}

/**
 * Extract an indented child block within a YAML section (e.g. `push:` inside `on:`).
 */
function extractChildBlock(sectionText, key, indentSpaces = 2) {
  if (!sectionText) return null;
  const lines = sectionText.split('\n');
  const prefix = ' '.repeat(indentSpaces);
  const startRe = new RegExp(`^${prefix}${key}:\\s*$`);
  const siblingRe = new RegExp(`^ {0,${indentSpaces}}\\S`);

  const startIdx = lines.findIndex((line) => startRe.test(line));
  if (startIdx === -1) return null;

  const blockLines = [];
  for (let i = startIdx + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.trim() !== '' && siblingRe.test(line)) break;
    blockLines.push(line);
  }
  return blockLines.join('\n');
}

/**
 * Parse a YAML string list under `listKey:` within a block.
 */
function extractYamlList(blockText, listKey) {
  if (!blockText) return [];
  const lines = blockText.split('\n');
  const startIdx = lines.findIndex((line) => new RegExp(`^\\s*${listKey}:\\s*$`).test(line));
  if (startIdx === -1) return [];

  const keyIndent = lines[startIdx].match(/^(\s*)/)[1].length;
  const items = [];
  for (let i = startIdx + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.trim() === '') continue;
    const indent = line.match(/^(\s*)/)[1].length;
    if (indent <= keyIndent) break;
    const itemMatch = line.match(/^\s*-\s+(.+?)\s*$/);
    if (itemMatch) {
      items.push(itemMatch[1].replace(/^['"]|['"]$/g, ''));
    }
  }
  return items;
}

/**
 * Evaluate a GitHub Actions boolean/string concurrency expression for a given
 * `github` context so precedence bugs in `&&` / `||` are caught directly.
 */
function evaluateGhaExpression(template, githubCtx) {
  const trimmed = template.trim();

  function evalExpr(expr) {
    // Support only the safe subset of GitHub Actions expressions used in concurrency blocks.
    const tokens = expr
      .replace(/\bgithub\.workflow\b/g, JSON.stringify(githubCtx.workflow))
      .replace(/\bgithub\.ref\b/g, JSON.stringify(githubCtx.ref))
      .replace(/\bgithub\.run_id\b/g, JSON.stringify(githubCtx.run_id))
      .replace(/\bgithub\.event_name\b/g, JSON.stringify(githubCtx.event_name));

    if (!/^[\s()|&='"a-zA-Z0-9_./-]+$/.test(tokens)) {
      throw new Error(`Unsupported token in GitHub Actions expression: ${expr}`);
    }

    // Parse recursive-descent: OR -> AND -> PRIMARY (parentheses or equality or literal)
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

  // If the whole value is a single `${{ ... }}` expression, return its typed value.
  const singleMatch = trimmed.match(/^\$\{\{\s*([\s\S]+?)\s*\}\}$/);
  if (singleMatch && !singleMatch[1].includes('${{')) {
    return evalExpr(singleMatch[1]);
  }

  // Otherwise interpolate each `${{ ... }}` expression into a string.
  return trimmed.replace(/\$\{\{\s*([\s\S]+?)\s*\}\}/g, (_, inner) => String(evalExpr(inner)));
}

/**
 * Validate `.github/workflows/codeql.yml` content and return a list of violations.
 */
export function validateCodeqlWorkflow(yamlText) {
  const violations = [];
  const clean = stripComments(yamlText);

  // 1. Validate triggers (`on:`)
  const onBlock = extractTopLevelBlock(clean, 'on');
  if (!onBlock) {
    violations.push('Missing top-level `on:` trigger block.');
  } else {
    const pushBlock = extractChildBlock(onBlock, 'push', 2);
    const prBlock = extractChildBlock(onBlock, 'pull_request', 2);
    const scheduleBlock = extractChildBlock(onBlock, 'schedule', 2);

    if (!pushBlock) {
      violations.push('Missing `on.push` trigger.');
    } else {
      const pushPathsIgnore = extractYamlList(pushBlock, 'paths-ignore');
      for (const requiredPath of REQUIRED_PATHS_IGNORE) {
        if (!pushPathsIgnore.includes(requiredPath)) {
          violations.push(`on.push.paths-ignore is missing required pattern: ${requiredPath}`);
        }
      }
    }

    if (!prBlock) {
      violations.push('Missing `on.pull_request` trigger.');
    } else {
      const prPathsIgnore = extractYamlList(prBlock, 'paths-ignore');
      for (const requiredPath of REQUIRED_PATHS_IGNORE) {
        if (!prPathsIgnore.includes(requiredPath)) {
          violations.push(`on.pull_request.paths-ignore is missing required pattern: ${requiredPath}`);
        }
      }
    }

    if (!scheduleBlock || !/cron:\s*['"]0 6 \* \* 1['"]/.test(scheduleBlock)) {
      violations.push('Missing weekly `on.schedule` cron trigger (`0 6 * * 1`).');
    }

    if (!/^ {2}workflow_dispatch:\s*$/m.test(onBlock)) {
      violations.push('Missing `on.workflow_dispatch` manual trigger.');
    }
  }

  // 2. Validate concurrency block
  const concurrencyBlock = extractTopLevelBlock(clean, 'concurrency');
  if (!concurrencyBlock) {
    violations.push('Missing top-level `concurrency:` block.');
  } else {
    const groupMatch = concurrencyBlock.match(/^\s*group:\s*(.+?)\s*$/m);
    const cancelMatch = concurrencyBlock.match(/^\s*cancel-in-progress:\s*(.+?)\s*$/m);

    if (!groupMatch) {
      violations.push('Missing `concurrency.group`.');
    }
    if (!cancelMatch) {
      violations.push('Missing `concurrency.cancel-in-progress`.');
    }

    if (groupMatch && cancelMatch) {
      const groupExpr = groupMatch[1];
      const cancelExpr = cancelMatch[1];

      const events = [
        {
          event_name: 'push',
          expectedGroup: 'CodeQL Security Analysis-refs/heads/master',
          expectedCancel: true,
        },
        {
          event_name: 'pull_request',
          expectedGroup: 'CodeQL Security Analysis-refs/pull/123/merge',
          expectedCancel: true,
        },
        {
          event_name: 'schedule',
          expectedGroup: 'CodeQL Security Analysis-987654321',
          expectedCancel: false,
        },
        {
          event_name: 'workflow_dispatch',
          expectedGroup: 'CodeQL Security Analysis-987654321',
          expectedCancel: false,
        },
      ];

      for (const scenario of events) {
        const ctx = {
          workflow: 'CodeQL Security Analysis',
          ref: scenario.event_name === 'pull_request' ? 'refs/pull/123/merge' : 'refs/heads/master',
          run_id: '987654321',
          event_name: scenario.event_name,
        };
        try {
          const actualGroup = evaluateGhaExpression(groupExpr, ctx);
          const actualCancel = evaluateGhaExpression(cancelExpr, ctx);
          if (actualGroup !== scenario.expectedGroup) {
            violations.push(
              `concurrency.group for ${scenario.event_name} resolved to "${actualGroup}", expected "${scenario.expectedGroup}".`,
            );
          }
          if (actualCancel !== scenario.expectedCancel) {
            violations.push(
              `concurrency.cancel-in-progress for ${scenario.event_name} resolved to ${JSON.stringify(actualCancel)}, expected ${scenario.expectedCancel}.`,
            );
          }
        } catch (err) {
          violations.push(`Failed to evaluate concurrency expression for ${scenario.event_name}: ${err.message}`);
        }
      }
    }
  }

  // 3. Validate CodeQL query suite, SARIF upload, and fail-closed non-empty SARIF check
  const jobsBlock = extractTopLevelBlock(clean, 'jobs');
  if (!jobsBlock) {
    violations.push('Missing top-level `jobs:` block.');
  } else {
    if (!/^\s*queries:\s*['"]?security-extended,security-and-quality['"]?\s*$/m.test(jobsBlock)) {
      violations.push('Missing full `queries: security-extended,security-and-quality` configuration.');
    }
    if (!/^\s*output:\s*['"]?sarif-results['"]?\s*$/m.test(jobsBlock)) {
      violations.push('Missing `output: sarif-results` on CodeQL analyze step.');
    }
    if (!/^\s*upload:\s*['"]?always['"]?\s*$/m.test(jobsBlock)) {
      violations.push('Missing `upload: always` on CodeQL analyze step.');
    }
    if (
      !/Verify non-empty SARIF output/.test(jobsBlock) ||
      !/find\s+sarif-results\s+-type\s+f\s+-name\s+'\*\.sarif'\s+-size\s+\+0c/.test(jobsBlock) ||
      !/exit\s+1/.test(jobsBlock)
    ) {
      violations.push('Missing fail-closed non-empty SARIF verification step checking `sarif-results/*.sarif` with `-size +0c`.');
    }
  }

  return violations;
}

test('live .github/workflows/codeql.yml satisfies hardened concurrency, paths-ignore, query suite, and SARIF upload contracts', () => {
  const workflowText = readFileSync(CODEQL_WORKFLOW_PATH, 'utf8');
  const violations = validateCodeqlWorkflow(workflowText);
  assert.deepEqual(violations, [], `CodeQL workflow contract violations:\n${violations.join('\n')}`);
});

test('validateCodeqlWorkflow fails closed if push concurrency cancellation regresses', () => {
  const workflowText = readFileSync(CODEQL_WORKFLOW_PATH, 'utf8');
  const regressed = workflowText
    .replace(
      /group:\s*.+/,
      "group: ${{ github.workflow }}-${{ github.event_name == 'pull_request' && github.ref || github.run_id }}",
    )
    .replace(/cancel-in-progress:\s*.+/, "cancel-in-progress: ${{ github.event_name == 'pull_request' }}");

  const violations = validateCodeqlWorkflow(regressed);
  assert.ok(violations.some((v) => v.includes('concurrency.group for push')));
  assert.ok(violations.some((v) => v.includes('concurrency.cancel-in-progress for push')));
});

test('validateCodeqlWorkflow fails closed if schedule or workflow_dispatch would be cancelled', () => {
  const workflowText = readFileSync(CODEQL_WORKFLOW_PATH, 'utf8');
  const regressed = workflowText
    .replace(/group:\s*.+/, 'group: ${{ github.workflow }}-${{ github.ref }}')
    .replace(/cancel-in-progress:\s*.+/, 'cancel-in-progress: true');

  const violations = validateCodeqlWorkflow(regressed);
  assert.ok(violations.some((v) => v.includes('concurrency.group for schedule')));
  assert.ok(violations.some((v) => v.includes('concurrency.cancel-in-progress for schedule')));
  assert.ok(violations.some((v) => v.includes('concurrency.group for workflow_dispatch')));
  assert.ok(violations.some((v) => v.includes('concurrency.cancel-in-progress for workflow_dispatch')));
});

test('validateCodeqlWorkflow fails closed if paths-ignore omits required non-code paths', () => {
  const workflowText = readFileSync(CODEQL_WORKFLOW_PATH, 'utf8');
  const regressed = workflowText.replaceAll("      - 'docs/**'\n", '');

  const violations = validateCodeqlWorkflow(regressed);
  assert.ok(violations.some((v) => v.includes('on.push.paths-ignore is missing required pattern: docs/**')));
  assert.ok(violations.some((v) => v.includes('on.pull_request.paths-ignore is missing required pattern: docs/**')));
});

test('validateCodeqlWorkflow fails closed if upload: always or non-empty SARIF verification regresses', () => {
  const workflowText = readFileSync(CODEQL_WORKFLOW_PATH, 'utf8');
  const regressedUpload = workflowText.replace(/^(\s*)upload:\s*always\s*$/m, '$1upload: false');
  assert.ok(validateCodeqlWorkflow(regressedUpload).some((v) => v.includes('upload: always')));

  const regressedSarif = workflowText.replace("find sarif-results -type f -name '*.sarif' -size +0c", 'true');
  assert.ok(validateCodeqlWorkflow(regressedSarif).some((v) => v.includes('non-empty SARIF verification')));
});
