/**
 * ============================================================
 * FILE: scripts/qa/verify-deploy-production-workflow.test.mjs
 * PURPOSE:
 *   Contract test for `.github/workflows/deploy-production.yml` ensuring
 *   the Firebase backend deployment job, pre-deploy validation gates,
 *   least-privilege permissions, SHA-pinned actions, dry-run guard, and
 *   Storage rules opt-in guard stay intact.
 *
 * RESPONSIBILITIES:
 *   - Verify workflow inputs (`target`, `dry_run`, `deploy_storage_rules`)
 *   - Verify `validate_and_test` runs functions/lib tracking check,
 *     firebase.json predeploy hook check, functions build, and static
 *     Firestore rules + Functions security tests
 *   - Verify `deploy_firebase_backend` runs under `environment: production`,
 *     pins `firebase-tools`, deploys non-interactively to `capewise-fd-dev`,
 *     and skips live mutation when `dry_run` is true
 *   - Verify `smoke_test` depends on `deploy_firebase_backend` and skips on `dry_run`
 *   - Verify security guardrails (top-level `contents: read`, no
 *     `cancel-in-progress`, 40-char SHA pinning, `persist-credentials: false`)
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered by `npm run test:discover` to prevent regression of
 *   the production deployment pipeline contract.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, node:url
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created alongside `deploy_firebase_backend` rollout in
 *     `.github/workflows/deploy-production.yml`.
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(__filename), '..', '..');
const WORKFLOW_PATH = path.join(REPO_ROOT, '.github', 'workflows', 'deploy-production.yml');
const WORKFLOW_TEXT = fs.readFileSync(WORKFLOW_PATH, 'utf8');

function extractJobBlock(yamlText, jobName) {
  const lines = yamlText.split(/\r?\n/);
  const startIdx = lines.findIndex((line) => line === `  ${jobName}:`);
  assert.notEqual(startIdx, -1, `Expected job "${jobName}" in deploy-production.yml`);
  let endIdx = lines.length;
  for (let i = startIdx + 1; i < lines.length; i += 1) {
    if (/^ {2}[a-zA-Z0-9_-]+:\s*$/.test(lines[i])) {
      endIdx = i;
      break;
    }
  }
  return lines.slice(startIdx, endIdx).join('\n');
}

test('deploy-production.yml preserves least-privilege permissions and non-canceling concurrency', () => {
  assert.match(WORKFLOW_TEXT, /^permissions:\n {2}contents: read\s*$/m);
  assert.doesNotMatch(WORKFLOW_TEXT, /:\s*write\b/, 'Workflow must not grant write permissions to GITHUB_TOKEN');
  assert.match(WORKFLOW_TEXT, /^concurrency:\n {2}group: production-deployment\s*$/m);
  assert.doesNotMatch(WORKFLOW_TEXT, /cancel-in-progress:/, 'Production deployment concurrency must not cancel in-progress rollouts');
});

test('deploy-production.yml exposes firebase-backend-only target, deploy_storage_rules, and dry_run inputs', () => {
  for (const option of ['all', 'azure-only', 'firebase-only', 'firebase-backend-only']) {
    assert.match(WORKFLOW_TEXT, new RegExp(`^ {10}- ${option}$`, 'm'), `Missing target option: ${option}`);
  }
  assert.match(WORKFLOW_TEXT, /^ {6}deploy_storage_rules:/m);
  assert.match(WORKFLOW_TEXT, /^ {6}dry_run:/m);
});

test('validate_and_test runs functions build, predeploy check, and static rules + functions security tests', () => {
  const validateBlock = extractJobBlock(WORKFLOW_TEXT, 'validate_and_test');
  assert.match(validateBlock, /git ls-files functions\/lib/);
  assert.match(validateBlock, /functions\?\.predeploy|cfg\?\.functions\?\.predeploy/);
  assert.match(validateBlock, /npm --prefix functions ci/);
  assert.match(validateBlock, /npm --prefix functions run build/);
  assert.match(validateBlock, /scripts\/firestore_rules\.static\.test\.ts/);
  assert.match(validateBlock, /scripts\/functions-security\.test\.ts/);
});

test('deploy_firebase_backend is gated on validate_and_test, runs under production env, and handles dry_run and storage guard', () => {
  const backendBlock = extractJobBlock(WORKFLOW_TEXT, 'deploy_firebase_backend');
  assert.match(backendBlock, /^\s+needs: validate_and_test$/m);
  assert.match(backendBlock, /^\s+environment: production$/m);
  assert.match(
    backendBlock,
    /if: \$\{\{ inputs\.target == 'all' \|\| inputs\.target == 'firebase-backend-only' \}\}/
  );
  assert.match(backendBlock, /FIREBASE_TOOLS_VERSION: '[0-9]+\.[0-9]+\.[0-9]+'/);
  assert.match(backendBlock, /npm install -g "firebase-tools@\$\{FIREBASE_TOOLS_VERSION\}"/);
  assert.match(backendBlock, /functions,firestore:rules,firestore:indexes/);
  assert.match(backendBlock, /DEPLOY_STORAGE_RULES/);
  assert.match(backendBlock, /firebase deploy --only "\$\{DEPLOY_TARGETS\}" --project "\$\{FIREBASE_PROJECT\}" --non-interactive/);
  assert.match(backendBlock, /capewise-fd-dev/);
  assert.match(backendBlock, /FIREBASE_BACKEND_SERVICE_ACCOUNT/);
  assert.match(backendBlock, /if: \$\{\{ inputs\.dry_run \}\}/);
  assert.match(backendBlock, /if: \$\{\{ !inputs\.dry_run \}\}/);
});

test('deploy_azure, deploy_firebase, and smoke_test respect dry_run and deploy_firebase_backend', () => {
  const azureBlock = extractJobBlock(WORKFLOW_TEXT, 'deploy_azure');
  const hostingBlock = extractJobBlock(WORKFLOW_TEXT, 'deploy_firebase');
  const smokeBlock = extractJobBlock(WORKFLOW_TEXT, 'smoke_test');

  assert.match(azureBlock, /!inputs\.dry_run/);
  assert.match(hostingBlock, /!inputs\.dry_run/);
  assert.match(smokeBlock, /needs: \[deploy_azure, deploy_firebase, deploy_firebase_backend\]/);
  assert.match(smokeBlock, /!inputs\.dry_run/);
  assert.match(smokeBlock, /needs\.deploy_firebase_backend\.result == 'success'/);
});

test('all external actions are 40-char SHA pinned and all checkout steps set persist-credentials: false', () => {
  const usesLines = WORKFLOW_TEXT.split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith('uses:'));

  assert.ok(usesLines.length > 0, 'Expected at least one uses: directive');
  for (const line of usesLines) {
    const ref = line.replace(/^uses:\s*/, '').replace(/\s+#.*$/, '').trim();
    if (ref.startsWith('./')) {
      continue;
    }
    assert.match(ref, /@[0-9a-f]{40}$/, `External action must be pinned to a 40-char SHA: ${line}`);
  }

  const checkoutMatches = WORKFLOW_TEXT.match(/^\s+uses:\s*actions\/checkout@[0-9a-f]{40}/gm) ?? [];
  const persistFalseMatches = WORKFLOW_TEXT.match(/^\s+persist-credentials:\s*false\s*$/gm) ?? [];
  assert.ok(checkoutMatches.length >= 5, 'Expected checkout steps in all 5 jobs');
  assert.equal(
    persistFalseMatches.length,
    checkoutMatches.length,
    'Every actions/checkout step must set persist-credentials: false'
  );
});
