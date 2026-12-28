/**
 * ============================================================
 * FILE: scripts/qa/verify-ci-gate-parity.test.mjs
 * PURPOSE:
 *   Unit tests for `scripts/qa/verify-ci-gate-parity.mjs`.
 *   Verifies that the CI gate parity check passes on aligned inputs and
 *   fails closed when a blocking CI gate is omitted from `package.json`
 *   `scripts.gates` or `AGENTS.md`, or when a banned obsolete pattern
 *   reappears in a live instruction surface or PR template.
 *
 * RESPONSIBILITIES:
 *   - Verify blocking CI gate parsing from `.github/workflows/ci.yml`
 *   - Verify fail-closed detection of omitted `package.json` `gates` entries
 *   - Verify fail-closed detection of omitted fast blocking gates in `.githooks/pre-push`
 *   - Verify slow blocking gate exemptions (`build`, `qa:lazy-chunks`, `test:discover`) in `.githooks/pre-push`
 *   - Verify fail-closed rejection of hardcoded `npx eslint` in `.githooks/pre-push`
 *   - Verify fail-closed detection of omitted `AGENTS.md` `## Quality gates` entries
 *   - Verify fail-closed detection of banned obsolete patterns (`npx eslint "src/" --quiet`,
 *     `origin main`, removed `validate` job)
 *   - Verify archive paths remain exempt
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered by `npm run test:discover`; guards `npm run qa:ci-parity`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, node:url
 *   - ./verify-ci-gate-parity.mjs
 *
 * DATA FLOW:
 *   Input:  synthetic CI workflow, package.json scripts, `.githooks/pre-push`,
 *           AGENTS.md, and instruction docs
 *   Output: pass/fail assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created alongside `scripts/qa/verify-ci-gate-parity.mjs`.
 *   - 2026-12-28: Added `.githooks/pre-push` parity, multi-level alias expansion,
 *     slow-gate exemption, and hardcoded `npx eslint` rejection test cases.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PRE_PUSH_EXEMPT,
  parseBlockingCiGates,
  verifyCiGateParity,
  discoverLiveInstructionSurfaces,
} from './verify-ci-gate-parity.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

const SAMPLE_CI_YML = `
name: CI & Security Checks
jobs:
  lint-typecheck-build:
    runs-on: ubuntu-latest
    steps:
      - uses: ./.github/actions/run-gates
      - run: npm run ui:tokens
      - run: npm run build
      - run: npm run qa:lazy-chunks
  tests:
    runs-on: ubuntu-latest
    steps:
      - run: npm run test:discover -- --shard="1/4"
  security-compliance:
    runs-on: ubuntu-latest
    steps:
      - run: node scripts/qa/verify-no-conflict-markers.mjs
      - run: npm run security:env-names
      - run: npm run qa:ci-parity
      - run: bash scripts/quality/security-gate.sh --dir .
  functions-build:
    runs-on: ubuntu-latest
    steps:
      - run: npm --prefix functions run build
  gate:
    name: CI & Security Checks
    needs: [lint-typecheck-build, tests, security-compliance, functions-build]
    runs-on: ubuntu-latest
    steps:
      - run: echo ok
`;

const SAMPLE_SCRIPTS = {
  lint: 'eslint --max-warnings=1879 src/ && npm run typecheck',
  'test:all': 'npm run test:discover',
  'gates:fast':
    'npm run lint && npm run ui:tokens && npm run qa:conflict-markers && npm run security:env-names && npm run qa:ci-parity && npm --prefix functions run build',
  gates:
    'npm run gates:fast && npm run test:all && node scripts/qa/verify-lazy-chunk-boundaries.mjs --if-built && npm run security:gate',
};

const SAMPLE_PRE_PUSH = `#!/usr/bin/env bash
set -euo pipefail
bash scripts/quality/security-gate.sh --full
npm run gates:fast
`;

const SAMPLE_AGENTS_MD = `
# Handbook

## Quality gates

\`\`\`bash
npm run typecheck
npx eslint --max-warnings=1879 src/
npm run ui:tokens
npm run build
npm run qa:lazy-chunks
npm run test:discover
npm run qa:conflict-markers
npm run security:env-names
npm run security:gate
npm run qa:ci-parity
npm --prefix functions run build
\`\`\`

## Completion protocol
`;

test('parseBlockingCiGates extracts npm run, direct script, run-gates, and functions build gates', () => {
  const gates = parseBlockingCiGates(SAMPLE_CI_YML);
  assert.deepEqual(gates, [
    'npm --prefix functions run build',
    'npm run build',
    'npm run lint',
    'npm run qa:ci-parity',
    'npm run qa:conflict-markers',
    'npm run qa:lazy-chunks',
    'npm run security:env-names',
    'npm run security:gate',
    'npm run test:discover',
    'npm run ui:tokens',
  ]);
});

test('verifyCiGateParity passes when CI, package.json gates, .githooks/pre-push, AGENTS.md, and docs are aligned', () => {
  const result = verifyCiGateParity({
    ciYmlContent: SAMPLE_CI_YML,
    packageJsonScripts: SAMPLE_SCRIPTS,
    agentsMdContent: SAMPLE_AGENTS_MD,
    prePushContent: SAMPLE_PRE_PUSH,
    instructionFiles: [
      { path: 'AGENTS.md', content: SAMPLE_AGENTS_MD },
      { path: '.github/copilot-instructions.md', content: 'npm run lint\nnpm run typecheck\n' },
    ],
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.missingInPackageGates, []);
  assert.deepEqual(result.missingInPrePush, []);
  assert.deepEqual(result.prePushViolations, []);
  assert.deepEqual(result.missingInAgentsMd, []);
  assert.deepEqual(result.bannedPatternViolations, []);
});

test('verifyCiGateParity fails closed when a blocking CI gate is missing from package.json gates', () => {
  const result = verifyCiGateParity({
    ciYmlContent: SAMPLE_CI_YML,
    packageJsonScripts: {
      'test:all': 'npm run test:discover',
      gates:
        'npm run lint && npm run test:all && node scripts/qa/verify-lazy-chunk-boundaries.mjs --if-built && npm run qa:ci-parity && npm run security:gate',
    },
    agentsMdContent: SAMPLE_AGENTS_MD,
    prePushContent: SAMPLE_PRE_PUSH,
    instructionFiles: [],
  });

  assert.equal(result.ok, false);
  assert.ok(result.missingInPackageGates.includes('npm run ui:tokens'));
  assert.ok(result.missingInPackageGates.includes('npm run qa:conflict-markers'));
  assert.ok(result.missingInPackageGates.includes('npm run security:env-names'));
  assert.ok(result.missingInPackageGates.includes('npm --prefix functions run build'));
});

test('verifyCiGateParity fails closed when a fast blocking CI gate is missing from .githooks/pre-push', () => {
  const result = verifyCiGateParity({
    ciYmlContent: SAMPLE_CI_YML,
    packageJsonScripts: {
      ...SAMPLE_SCRIPTS,
      'gates:fast': 'npm run lint && npm run ui:tokens && npm run security:env-names',
    },
    agentsMdContent: SAMPLE_AGENTS_MD,
    prePushContent: SAMPLE_PRE_PUSH,
    instructionFiles: [],
  });

  assert.equal(result.ok, false);
  assert.deepEqual(result.missingInPrePush, [
    'npm --prefix functions run build',
    'npm run qa:ci-parity',
    'npm run qa:conflict-markers',
  ]);
});

test('verifyCiGateParity exempts slow blocking CI gates (build, qa:lazy-chunks, test:discover) in .githooks/pre-push', () => {
  assert.deepEqual([...PRE_PUSH_EXEMPT.keys()].sort(), [
    'npm run build',
    'npm run qa:lazy-chunks',
    'npm run test:discover',
  ]);

  // SAMPLE_PRE_PUSH omits build, qa:lazy-chunks, and test:discover, yet still passes.
  assert.equal(SAMPLE_PRE_PUSH.includes('npm run build'), false);
  assert.equal(SAMPLE_PRE_PUSH.includes('qa:lazy-chunks'), false);
  assert.equal(SAMPLE_PRE_PUSH.includes('test:discover'), false);

  const result = verifyCiGateParity({
    ciYmlContent: SAMPLE_CI_YML,
    packageJsonScripts: SAMPLE_SCRIPTS,
    agentsMdContent: SAMPLE_AGENTS_MD,
    prePushContent: SAMPLE_PRE_PUSH,
    instructionFiles: [],
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.missingInPrePush, []);
});

test('verifyCiGateParity fails closed when .githooks/pre-push hardcodes npx eslint', () => {
  const prePushWithHardcodedEslint = `#!/usr/bin/env bash
set -euo pipefail
bash scripts/quality/security-gate.sh --full
npx eslint --max-warnings=1879 src/ server.ts
npm run gates:fast
`;

  const result = verifyCiGateParity({
    ciYmlContent: SAMPLE_CI_YML,
    packageJsonScripts: SAMPLE_SCRIPTS,
    agentsMdContent: SAMPLE_AGENTS_MD,
    prePushContent: prePushWithHardcodedEslint,
    instructionFiles: [],
  });

  assert.equal(result.ok, false);
  assert.equal(result.prePushViolations.length, 1);
  assert.equal(result.prePushViolations[0].file, '.githooks/pre-push');
  assert.equal(result.prePushViolations[0].ruleId, 'hardcoded-pre-push-eslint');
  assert.equal(result.prePushViolations[0].line, 4);
});

test('verifyCiGateParity ignores commented-out commands in .githooks/pre-push', () => {
  const commentedPrePush = `#!/usr/bin/env bash
set -euo pipefail
# bash scripts/quality/security-gate.sh --full
# npm run gates:fast
`;

  const result = verifyCiGateParity({
    ciYmlContent: SAMPLE_CI_YML,
    packageJsonScripts: SAMPLE_SCRIPTS,
    agentsMdContent: SAMPLE_AGENTS_MD,
    prePushContent: commentedPrePush,
    instructionFiles: [],
  });

  assert.equal(result.ok, false);
  assert.ok(result.missingInPrePush.includes('npm run lint'));
  assert.ok(result.missingInPrePush.includes('npm run security:gate'));
});

test('verifyCiGateParity fails closed when a blocking CI gate is missing from AGENTS.md', () => {
  const incompleteAgents = SAMPLE_AGENTS_MD.replace('npm run ui:tokens\n', '').replace(
    'npm --prefix functions run build\n',
    '',
  );

  const result = verifyCiGateParity({
    ciYmlContent: SAMPLE_CI_YML,
    packageJsonScripts: SAMPLE_SCRIPTS,
    agentsMdContent: incompleteAgents,
    prePushContent: SAMPLE_PRE_PUSH,
    instructionFiles: [],
  });

  assert.equal(result.ok, false);
  assert.deepEqual(result.missingInAgentsMd, [
    'npm --prefix functions run build',
    'npm run ui:tokens',
  ]);
});

test('verifyCiGateParity fails closed on banned obsolete patterns in live instruction surfaces', () => {
  const result = verifyCiGateParity({
    ciYmlContent: SAMPLE_CI_YML,
    packageJsonScripts: SAMPLE_SCRIPTS,
    agentsMdContent: SAMPLE_AGENTS_MD,
    prePushContent: SAMPLE_PRE_PUSH,
    instructionFiles: [
      {
        path: '.github/PULL_REQUEST_TEMPLATE/pull_request_template.md',
        content: '- `npx eslint "src/" --quiet`\n- `git pull --rebase origin main`\n',
      },
      {
        path: '.github/instructions/testing.instructions.md',
        content: '- CI runs in the `validate` job.\n',
      },
      {
        path: 'docs/archive/legacy-notes.md',
        content: 'Historical note: npx eslint "src/" --quiet on origin main in validate job.\n',
      },
    ],
  });

  assert.equal(result.ok, false);
  assert.equal(result.bannedPatternViolations.length, 3);
  assert.deepEqual(
    result.bannedPatternViolations.map((v) => [v.file, v.ruleId]),
    [
      ['.github/PULL_REQUEST_TEMPLATE/pull_request_template.md', 'obsolete-eslint-src-quiet'],
      ['.github/PULL_REQUEST_TEMPLATE/pull_request_template.md', 'retired-origin-main'],
      ['.github/instructions/testing.instructions.md', 'removed-validate-job'],
    ],
  );
});

test('verifyCiGateParity passes on the live repository files', () => {
  const ciYmlContent = readFileSync(resolve(REPO_ROOT, '.github/workflows/ci.yml'), 'utf8');
  const pkg = JSON.parse(readFileSync(resolve(REPO_ROOT, 'package.json'), 'utf8'));
  const agentsMdContent = readFileSync(resolve(REPO_ROOT, 'AGENTS.md'), 'utf8');
  const prePushContent = readFileSync(resolve(REPO_ROOT, '.githooks/pre-push'), 'utf8');
  const instructionFiles = discoverLiveInstructionSurfaces(REPO_ROOT);

  const result = verifyCiGateParity({
    ciYmlContent,
    packageJsonScripts: pkg.scripts ?? {},
    agentsMdContent,
    prePushContent,
    instructionFiles,
  });

  assert.deepEqual(result.missingInPackageGates, []);
  assert.deepEqual(result.missingInPrePush, []);
  assert.deepEqual(result.prePushViolations, []);
  assert.deepEqual(result.missingInAgentsMd, []);
  assert.deepEqual(result.bannedPatternViolations, []);
  assert.equal(result.ok, true);
});
