/**
 * ============================================================
 * FILE: scripts/qa/verify-release-governance.test.mjs
 * PURPOSE:
 *   Static QA contract test guarding trunk-only dispatch, protected
 *   GitHub Environment bindings, and unconditional test execution in
 *   `.github/workflows/deploy-production.yml` and
 *   `.github/workflows/release.yml`.
 *
 * RESPONSIBILITIES:
 *   - Verify both workflows remain `workflow_dispatch`-only (no `push` or
 *     `pull_request` triggers) with read-only top-level `contents: read`
 *     permissions and non-canceling concurrency groups
 *   - Verify `.github/workflows/deploy-production.yml` enforces
 *     `refs/heads/master` before checkout in `validate_and_test`, guards
 *     `deploy_azure` and `deploy_firebase` with `github.ref == 'refs/heads/master'`,
 *     binds both deploy jobs to `environment: production`, exposes no
 *     `skip_tests` bypass, and runs `npm run test:all` unconditionally
 *   - Verify `.github/workflows/release.yml` binds `jobs.release` to
 *     `environment: release` and enforces `refs/heads/master` before
 *     checkout, build, attestation, and tagging
 *   - Prove via negative unit tests that removing any guard or re-adding
 *     `skip_tests` / `push` triggers fails closed
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered by `npm run test:discover` (`scripts/qa/run-discovered-tests.mjs`)
 *   and executed in CI (`jobs.tests`) and `deploy-production.yml` (`npm run test:all`).
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, node:url (built-in Node modules only)
 *
 * DATA FLOW:
 *   Input:  `.github/workflows/deploy-production.yml` and `.github/workflows/release.yml`
 *   Output: pass/fail assertions via `node:test`
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to lock trunk-only release guards, GitHub Environment
 *     bindings, and unconditional production test execution against regressions.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DEPLOY_WORKFLOW_PATH = resolve(REPO_ROOT, '.github/workflows/deploy-production.yml');
const RELEASE_WORKFLOW_PATH = resolve(REPO_ROOT, '.github/workflows/release.yml');

/**
 * Strip full-line comments so static checks inspect active YAML directives
 * rather than prose in `FILE:` headers.
 */
function stripCommentLines(yaml) {
  return yaml
    .split(/\r?\n/)
    .filter((line) => !/^\s*#/.test(line))
    .join('\n');
}

/**
 * Extract top-level `on:` trigger block lines.
 */
function extractTopLevelBlock(yaml, key) {
  const lines = stripCommentLines(yaml).split(/\r?\n/);
  const startIdx = lines.findIndex((line) => new RegExp(`^${key}:\\s*$`).test(line));
  if (startIdx === -1) return '';
  const block = [];
  for (let i = startIdx + 1; i < lines.length; i += 1) {
    if (/^[a-zA-Z0-9_-]+:/.test(lines[i])) break;
    block.push(lines[i]);
  }
  return block.join('\n');
}

/**
 * Extract named job blocks under top-level `jobs:`.
 */
function extractJobBlocks(yaml) {
  const lines = stripCommentLines(yaml).split(/\r?\n/);
  const jobs = new Map();
  let inJobs = false;
  let currentJob = null;

  for (const line of lines) {
    if (/^jobs:\s*$/.test(line)) {
      inJobs = true;
      currentJob = null;
      continue;
    }
    if (inJobs && /^[a-zA-Z0-9_-]+:/.test(line)) {
      break;
    }
    if (!inJobs) continue;

    const jobMatch = /^ {2}([a-zA-Z0-9_-]+):\s*$/.exec(line);
    if (jobMatch) {
      currentJob = jobMatch[1];
      jobs.set(currentJob, []);
      continue;
    }
    if (currentJob) {
      jobs.get(currentJob).push(line);
    }
  }

  return new Map([...jobs.entries()].map(([name, jobLines]) => [name, jobLines.join('\n')]));
}

/**
 * Validate `.github/workflows/deploy-production.yml` governance invariants.
 * Returns an array of violation strings (empty when compliant).
 */
function verifyDeployProductionGovernance(yaml) {
  const violations = [];
  const active = stripCommentLines(yaml);
  const onBlock = extractTopLevelBlock(yaml, 'on');
  const permissionsBlock = extractTopLevelBlock(yaml, 'permissions');
  const concurrencyBlock = extractTopLevelBlock(yaml, 'concurrency');
  const jobs = extractJobBlocks(yaml);

  if (!/^\s{2}workflow_dispatch:\s*$/m.test(onBlock)) {
    violations.push('deploy-production.yml must declare workflow_dispatch trigger');
  }
  if (/^\s{2}(push|pull_request|pull_request_target):/m.test(onBlock)) {
    violations.push('deploy-production.yml must remain workflow_dispatch-only (no push/pull_request triggers)');
  }
  if (!/^\s{2}contents:\s*read\s*$/m.test(permissionsBlock)) {
    violations.push('deploy-production.yml must keep top-level contents: read permissions');
  }
  if (/^\s{2}cancel-in-progress:\s*true\s*$/m.test(concurrencyBlock)) {
    violations.push('deploy-production.yml concurrency group must not cancel in-progress deploys');
  }
  if (/\bskip_tests\b/.test(active)) {
    violations.push('deploy-production.yml must not define or reference skip_tests');
  }

  const validateJob = jobs.get('validate_and_test') ?? '';
  if (!validateJob) {
    violations.push('deploy-production.yml must define jobs.validate_and_test');
  } else {
    const trunkGuardIdx = validateJob.indexOf('refs/heads/master');
    const checkoutIdx = validateJob.indexOf('actions/checkout@');
    if (trunkGuardIdx === -1) {
      violations.push('jobs.validate_and_test must enforce refs/heads/master');
    } else if (checkoutIdx !== -1 && trunkGuardIdx > checkoutIdx) {
      violations.push('jobs.validate_and_test must enforce refs/heads/master before actions/checkout');
    }
    if (!/\bgithub\.ref\b/.test(validateJob)) {
      violations.push('jobs.validate_and_test trunk guard must inspect github.ref');
    }
    if (!/run:\s*npm run test:all\b/.test(validateJob)) {
      violations.push('jobs.validate_and_test must run npm run test:all');
    }
    const testStepMatch = /-\s+name:[^\n]*test:all[\s\S]*?(?=\n\s*-\s+name:|$)/.exec(validateJob);
    if (testStepMatch && /^\s+if:/m.test(testStepMatch[0])) {
      violations.push('jobs.validate_and_test must run npm run test:all unconditionally (no if: guard)');
    }
  }

  for (const deployJobName of ['deploy_azure', 'deploy_firebase']) {
    const jobText = jobs.get(deployJobName) ?? '';
    if (!jobText) {
      violations.push(`deploy-production.yml must define jobs.${deployJobName}`);
      continue;
    }
    if (!/^\s{4}environment:\s*production\s*$/m.test(jobText)) {
      violations.push(`jobs.${deployJobName} must declare environment: production`);
    }
    if (!/^\s{4}if:.*github\.ref\s*==\s*'refs\/heads\/master'/m.test(jobText)) {
      violations.push(`jobs.${deployJobName} must guard execution with github.ref == 'refs/heads/master'`);
    }
  }

  return violations;
}

/**
 * Validate `.github/workflows/release.yml` governance invariants.
 * Returns an array of violation strings (empty when compliant).
 */
function verifyReleaseWorkflowGovernance(yaml) {
  const violations = [];
  const onBlock = extractTopLevelBlock(yaml, 'on');
  const permissionsBlock = extractTopLevelBlock(yaml, 'permissions');
  const concurrencyBlock = extractTopLevelBlock(yaml, 'concurrency');
  const jobs = extractJobBlocks(yaml);

  if (!/^\s{2}workflow_dispatch:\s*$/m.test(onBlock)) {
    violations.push('release.yml must declare workflow_dispatch trigger');
  }
  if (/^\s{2}(push|pull_request|pull_request_target):/m.test(onBlock)) {
    violations.push('release.yml must remain workflow_dispatch-only (no push/pull_request triggers)');
  }
  if (!/^\s{2}contents:\s*read\s*$/m.test(permissionsBlock)) {
    violations.push('release.yml must keep top-level contents: read permissions');
  }
  if (/^\s{2}cancel-in-progress:\s*true\s*$/m.test(concurrencyBlock)) {
    violations.push('release.yml concurrency group must not cancel in-progress releases');
  }

  const releaseJob = jobs.get('release') ?? '';
  if (!releaseJob) {
    violations.push('release.yml must define jobs.release');
  } else {
    if (!/^\s{4}environment:\s*release\s*$/m.test(releaseJob)) {
      violations.push('jobs.release must declare environment: release');
    }
    const trunkGuardIdx = releaseJob.indexOf('refs/heads/master');
    const checkoutIdx = releaseJob.indexOf('actions/checkout@');
    if (trunkGuardIdx === -1) {
      violations.push('jobs.release must enforce refs/heads/master');
    } else if (checkoutIdx !== -1 && trunkGuardIdx > checkoutIdx) {
      violations.push('jobs.release must enforce refs/heads/master before actions/checkout');
    }
    if (!/\bgithub\.ref\b/.test(releaseJob)) {
      violations.push('jobs.release trunk guard must inspect github.ref');
    }
  }

  return violations;
}

test('deploy-production.yml enforces trunk-only dispatch, production environment, and unconditional tests', () => {
  const yaml = readFileSync(DEPLOY_WORKFLOW_PATH, 'utf8');
  const violations = verifyDeployProductionGovernance(yaml);
  assert.deepEqual(violations, []);
});

test('release.yml binds jobs.release to release environment and enforces refs/heads/master before checkout', () => {
  const yaml = readFileSync(RELEASE_WORKFLOW_PATH, 'utf8');
  const violations = verifyReleaseWorkflowGovernance(yaml);
  assert.deepEqual(violations, []);
});

test('verifyDeployProductionGovernance fails closed when skip_tests, push trigger, or guards regress', () => {
  const liveYaml = readFileSync(DEPLOY_WORKFLOW_PATH, 'utf8');

  const withSkipTests = liveYaml.replace(
    'run: npm run test:all',
    'if: ${{ !inputs.skip_tests }}\n        run: npm run test:all',
  );
  assert.ok(verifyDeployProductionGovernance(withSkipTests).length > 0);

  const withPushTrigger = liveYaml.replace('  workflow_dispatch:', '  push:\n    branches: [master]\n  workflow_dispatch:');
  assert.ok(verifyDeployProductionGovernance(withPushTrigger).length > 0);

  const withoutTrunkGuard = liveYaml.replaceAll('refs/heads/master', 'refs/heads/feature');
  assert.ok(verifyDeployProductionGovernance(withoutTrunkGuard).length >= 3);

  const withoutEnv = liveYaml.replace('    environment: production', '    # environment removed');
  assert.ok(verifyDeployProductionGovernance(withoutEnv).length > 0);
});

test('verifyReleaseWorkflowGovernance fails closed when release environment, trunk guard, or trigger regresses', () => {
  const liveYaml = readFileSync(RELEASE_WORKFLOW_PATH, 'utf8');

  const withoutEnv = liveYaml.replace('    environment: release', '    # environment removed');
  assert.ok(verifyReleaseWorkflowGovernance(withoutEnv).length > 0);

  const withoutTrunkGuard = liveYaml.replaceAll('refs/heads/master', 'refs/heads/feature');
  assert.ok(verifyReleaseWorkflowGovernance(withoutTrunkGuard).length > 0);

  const withPushTrigger = liveYaml.replace('  workflow_dispatch:', '  push:\n    tags: ["v*"]\n  workflow_dispatch:');
  assert.ok(verifyReleaseWorkflowGovernance(withPushTrigger).length > 0);
});
