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
 *   - Verify fail-closed `jobs.gate` invariants (`if: always()`, upstream job checks, non-zero exit)
 *   - Verify fail-closed detection of omitted `package.json` `gates` entries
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
 *   Input:  synthetic CI workflow, package.json scripts, AGENTS.md, and instruction docs
 *   Output: pass/fail assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created alongside `scripts/qa/verify-ci-gate-parity.mjs`.
 *   - 2026-12-29: Added regression tests for fail-closed `jobs.gate` verification.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseBlockingCiGates,
  checkCiGateFailClosed,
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
  functions-build:
    runs-on: ubuntu-latest
    steps:
      - run: npm --prefix functions run build
  gate:
    name: CI & Security Checks
    needs: [lint-typecheck-build, tests, security-compliance, functions-build]
    if: always()
    runs-on: ubuntu-latest
    steps:
      - name: Confirm validation passed
        shell: bash
        env:
          LINT_RESULT: \${{ needs.lint-typecheck-build.result }}
          TESTS_RESULT: \${{ needs.tests.result }}
          SECURITY_RESULT: \${{ needs.security-compliance.result }}
          FUNCTIONS_RESULT: \${{ needs.functions-build.result }}
        run: |
          set -euo pipefail
          if [[ "\${LINT_RESULT}" != "success" || "\${TESTS_RESULT}" != "success" || "\${SECURITY_RESULT}" != "success" || "\${FUNCTIONS_RESULT}" != "success" ]]; then
            exit 1
          fi
`;

const SAMPLE_SCRIPTS = {
  'test:all': 'npm run test:discover',
  gates:
    'npm run lint && npm run ui:tokens && npm run test:all && npm run qa:conflict-markers && node scripts/qa/verify-lazy-chunk-boundaries.mjs --if-built && npm run security:env-names && npm run qa:ci-parity && npm --prefix functions run build',
};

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
    'npm run test:discover',
    'npm run ui:tokens',
  ]);
});

test('verifyCiGateParity passes when CI, package.json gates, AGENTS.md, and docs are aligned', () => {
  const result = verifyCiGateParity({
    ciYmlContent: SAMPLE_CI_YML,
    packageJsonScripts: SAMPLE_SCRIPTS,
    agentsMdContent: SAMPLE_AGENTS_MD,
    instructionFiles: [
      { path: 'AGENTS.md', content: SAMPLE_AGENTS_MD },
      { path: '.github/copilot-instructions.md', content: 'npm run lint\nnpm run typecheck\n' },
    ],
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.gateFailClosedViolations, []);
  assert.deepEqual(result.missingInPackageGates, []);
  assert.deepEqual(result.missingInAgentsMd, []);
  assert.deepEqual(result.bannedPatternViolations, []);
});

test('checkCiGateFailClosed passes on a valid fail-closed jobs.gate', () => {
  assert.deepEqual(checkCiGateFailClosed(SAMPLE_CI_YML), []);
});

test('verifyCiGateParity fails closed when jobs.gate omits if: always()', () => {
  const withoutIfAlways = SAMPLE_CI_YML.replace('    if: always()\n', '');
  const result = verifyCiGateParity({
    ciYmlContent: withoutIfAlways,
    packageJsonScripts: SAMPLE_SCRIPTS,
    agentsMdContent: SAMPLE_AGENTS_MD,
    instructionFiles: [],
  });

  assert.equal(result.ok, false);
  assert.ok(
    result.gateFailClosedViolations.some((v) => v.includes('if: always()')),
    `Expected if: always() violation, got: ${JSON.stringify(result.gateFailClosedViolations)}`,
  );
});

test('verifyCiGateParity fails closed when jobs.gate omits an upstream job result check', () => {
  const missingFunctionsCheck = SAMPLE_CI_YML.replace(
    '          FUNCTIONS_RESULT: ${{ needs.functions-build.result }}\n',
    '',
  ).replace(' || "${FUNCTIONS_RESULT}" != "success"', '');

  const result = verifyCiGateParity({
    ciYmlContent: missingFunctionsCheck,
    packageJsonScripts: SAMPLE_SCRIPTS,
    agentsMdContent: SAMPLE_AGENTS_MD,
    instructionFiles: [],
  });

  assert.equal(result.ok, false);
  assert.ok(
    result.gateFailClosedViolations.some((v) => v.includes('functions-build')),
    `Expected functions-build violation, got: ${JSON.stringify(result.gateFailClosedViolations)}`,
  );
});

test('verifyCiGateParity fails closed when jobs.gate binds an upstream result but only echoes it', () => {
  const echoOnlyFunctions = SAMPLE_CI_YML.replace(
    ' || "${FUNCTIONS_RESULT}" != "success"',
    '',
  ).replace(
    '          set -euo pipefail\n',
    '          set -euo pipefail\n          echo "functions-build: ${FUNCTIONS_RESULT}"\n',
  );

  const result = verifyCiGateParity({
    ciYmlContent: echoOnlyFunctions,
    packageJsonScripts: SAMPLE_SCRIPTS,
    agentsMdContent: SAMPLE_AGENTS_MD,
    instructionFiles: [],
  });

  assert.equal(result.ok, false);
  assert.ok(
    result.gateFailClosedViolations.some(
      (v) => v.includes('FUNCTIONS_RESULT') && v.includes('functions-build'),
    ),
    `Expected non-echo check violation for functions-build, got: ${JSON.stringify(result.gateFailClosedViolations)}`,
  );
});

test('verifyCiGateParity fails closed when jobs.gate omits non-zero exit on non-success', () => {
  const echoOnlyGate = `
name: CI & Security Checks
jobs:
  lint-typecheck-build:
    runs-on: ubuntu-latest
    steps:
      - uses: ./.github/actions/run-gates
  gate:
    name: CI & Security Checks
    needs: [lint-typecheck-build]
    if: always()
    runs-on: ubuntu-latest
    steps:
      - run: |
          echo "lint-typecheck-build: \${{ needs.lint-typecheck-build.result }}"
`;

  const violations = checkCiGateFailClosed(echoOnlyGate);
  assert.ok(violations.some((v) => v.includes('lint-typecheck-build')));
  assert.ok(violations.some((v) => v.includes('exit non-zero')));
});

test('verifyCiGateParity fails closed when a blocking CI gate is missing from package.json gates', () => {
  const result = verifyCiGateParity({
    ciYmlContent: SAMPLE_CI_YML,
    packageJsonScripts: {
      'test:all': 'npm run test:discover',
      gates:
        'npm run lint && npm run test:all && node scripts/qa/verify-lazy-chunk-boundaries.mjs --if-built && npm run qa:ci-parity',
    },
    agentsMdContent: SAMPLE_AGENTS_MD,
    instructionFiles: [],
  });

  assert.equal(result.ok, false);
  assert.ok(result.missingInPackageGates.includes('npm run ui:tokens'));
  assert.ok(result.missingInPackageGates.includes('npm run qa:conflict-markers'));
  assert.ok(result.missingInPackageGates.includes('npm run security:env-names'));
  assert.ok(result.missingInPackageGates.includes('npm --prefix functions run build'));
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
  const instructionFiles = discoverLiveInstructionSurfaces(REPO_ROOT);

  const result = verifyCiGateParity({
    ciYmlContent,
    packageJsonScripts: pkg.scripts ?? {},
    agentsMdContent,
    instructionFiles,
  });

  assert.deepEqual(result.gateFailClosedViolations, []);
  assert.deepEqual(result.missingInPackageGates, []);
  assert.deepEqual(result.missingInAgentsMd, []);
  assert.deepEqual(result.bannedPatternViolations, []);
  assert.equal(result.ok, true);
});
