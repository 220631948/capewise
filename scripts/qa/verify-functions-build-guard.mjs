/**
 * ============================================================
 * FILE: scripts/qa/verify-functions-build-guard.mjs
 * PURPOSE:
 *   Fail-closed guardrail for Cloud Functions build hygiene:
 *   1. Verifies compiled artifacts under `functions/lib/` are not tracked in git.
 *   2. Verifies `firebase.json` `functions.predeploy` runs `npm --prefix functions ci`
 *      before `npm --prefix functions run build`.
 *
 * RESPONSIBILITIES:
 *   - Run `git ls-files functions/lib` and fail if any compiled output is tracked
 *   - Validate `firebase.json` `functions.predeploy` array membership and ordering
 *   - Export pure validation functions for unit testing
 *
 * ARCHITECTURE ROLE:
 *   Wired into `package.json` (`qa:functions-guard` and `gates`) and
 *   `.github/workflows/ci.yml` (`jobs.functions-build`) so local `npm run gates`
 *   and CI execute the exact same guard.
 *
 * KEY ELEMENTS:
 *   - verifyFunctionsLibUntracked(): ensures `functions/lib/` has no git-tracked files
 *   - verifyFunctionsPredeploy(): validates `firebase.json` `functions.predeploy` order
 *   - verifyFunctionsBuildGuard(): orchestrates both checks for CLI and unit tests
 *
 * DEPENDENCIES:
 *   - node:fs, node:path, node:url, node:child_process (built-in Node modules only)
 *
 * DATA FLOW:
 *   Input:  git index (`git ls-files functions/lib`) and `firebase.json`
 *   Output: PASS/FAIL report on stdout/stderr; exit 0 on pass, exit 1 on violation
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Extracted from inline steps in `.github/workflows/ci.yml`
 *     (`jobs.functions-build`) into a named `package.json` script (`qa:functions-guard`)
 *     for local/CI gate parity.
 * ============================================================
 */

import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = resolve(dirname(__filename), '..', '..');

export const REQUIRED_PREDEPLOY_COMMANDS = [
  'npm --prefix functions ci',
  'npm --prefix functions run build',
];

/**
 * Check whether any files under `functions/lib` are tracked in git.
 */
export function verifyFunctionsLibUntracked(repoRoot = REPO_ROOT) {
  const output = execFileSync('git', ['ls-files', 'functions/lib'], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
  const trackedFiles = output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  return {
    ok: trackedFiles.length === 0,
    trackedFiles,
  };
}

/**
 * Validate `firebase.json` `functions.predeploy` hook array and command order.
 */
export function verifyFunctionsPredeploy(firebaseConfig) {
  const predeploy = firebaseConfig?.functions?.predeploy;
  const errors = [];

  if (!Array.isArray(predeploy)) {
    errors.push('firebase.json functions.predeploy must be an array.');
    return { ok: false, errors };
  }

  const missing = REQUIRED_PREDEPLOY_COMMANDS.filter((cmd) => !predeploy.includes(cmd));
  if (missing.length > 0) {
    errors.push(
      `firebase.json functions.predeploy is missing required commands: ${missing.join(', ')}`,
    );
  }

  const ciIdx = predeploy.indexOf(REQUIRED_PREDEPLOY_COMMANDS[0]);
  const buildIdx = predeploy.indexOf(REQUIRED_PREDEPLOY_COMMANDS[1]);
  if (ciIdx !== -1 && buildIdx !== -1 && ciIdx > buildIdx) {
    errors.push('firebase.json functions.predeploy must run npm ci before npm run build.');
  }

  return {
    ok: errors.length === 0,
    errors,
  };
}

/**
 * Orchestrate both functions-build guard checks.
 */
export function verifyFunctionsBuildGuard({
  trackedFiles,
  firebaseConfig,
  repoRoot = REPO_ROOT,
} = {}) {
  const libCheck =
    trackedFiles !== undefined
      ? { ok: trackedFiles.length === 0, trackedFiles }
      : verifyFunctionsLibUntracked(repoRoot);

  const cfg =
    firebaseConfig !== undefined
      ? firebaseConfig
      : JSON.parse(readFileSync(resolve(repoRoot, 'firebase.json'), 'utf8'));

  const predeployCheck = verifyFunctionsPredeploy(cfg);

  return {
    ok: libCheck.ok && predeployCheck.ok,
    trackedFiles: libCheck.trackedFiles,
    predeployErrors: predeployCheck.errors,
  };
}

function main() {
  const result = verifyFunctionsBuildGuard({ repoRoot: REPO_ROOT });

  if (result.ok) {
    console.log(
      '[qa:functions-guard] PASS - functions/lib/ is untracked and firebase.json functions.predeploy is valid.',
    );
    process.exit(0);
  }

  if (result.trackedFiles.length > 0) {
    console.error(
      '[qa:functions-guard] FAIL - Compiled Cloud Functions artifacts under functions/lib/ must not be tracked in git:',
    );
    for (const file of result.trackedFiles) {
      console.error(`  - ${file}`);
    }
  }

  for (const err of result.predeployErrors) {
    console.error(`[qa:functions-guard] FAIL - ${err}`);
  }

  process.exit(1);
}

const isDirectRun =
  process.argv[1] && resolve(process.argv[1]) === resolve(__filename);

if (isDirectRun) {
  main();
}
