/**
 * ============================================================
 * FILE: scripts/qa/verify-functions-build-guard.test.mjs
 * PURPOSE:
 *   Unit tests for `scripts/qa/verify-functions-build-guard.mjs`.
 *   Verifies fail-closed detection of tracked `functions/lib/` files and
 *   missing or misordered `firebase.json` `functions.predeploy` hooks.
 *
 * RESPONSIBILITIES:
 *   - Verify valid `firebase.json` predeploy hooks and clean git state pass
 *   - Verify tracked `functions/lib/` files fail closed
 *   - Verify missing, non-array, or misordered `functions.predeploy` hooks fail closed
 *   - Verify the live repository passes `verifyFunctionsBuildGuard()`
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered by `npm run test:discover`; guards `npm run qa:functions-guard`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./verify-functions-build-guard.mjs
 *
 * DATA FLOW:
 *   Input:  synthetic `firebase.json` configs and tracked file lists
 *   Output: pass/fail assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created alongside `scripts/qa/verify-functions-build-guard.mjs`.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  verifyFunctionsPredeploy,
  verifyFunctionsBuildGuard,
} from './verify-functions-build-guard.mjs';

test('verifyFunctionsPredeploy passes when ci precedes build', () => {
  const result = verifyFunctionsPredeploy({
    functions: {
      predeploy: ['npm --prefix functions ci', 'npm --prefix functions run build'],
    },
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.errors, []);
});

test('verifyFunctionsPredeploy fails when predeploy is not an array', () => {
  const result = verifyFunctionsPredeploy({ functions: {} });

  assert.equal(result.ok, false);
  assert.equal(result.errors.length, 1);
  assert.match(result.errors[0], /must be an array/);
});

test('verifyFunctionsPredeploy fails when required commands are missing', () => {
  const result = verifyFunctionsPredeploy({
    functions: {
      predeploy: ['npm --prefix functions run build'],
    },
  });

  assert.equal(result.ok, false);
  assert.match(result.errors[0], /missing required commands/);
});

test('verifyFunctionsPredeploy fails when build runs before ci', () => {
  const result = verifyFunctionsPredeploy({
    functions: {
      predeploy: ['npm --prefix functions run build', 'npm --prefix functions ci'],
    },
  });

  assert.equal(result.ok, false);
  assert.match(result.errors[0], /must run npm ci before npm run build/);
});

test('verifyFunctionsBuildGuard fails closed when functions/lib files are tracked', () => {
  const result = verifyFunctionsBuildGuard({
    trackedFiles: ['functions/lib/index.js'],
    firebaseConfig: {
      functions: {
        predeploy: ['npm --prefix functions ci', 'npm --prefix functions run build'],
      },
    },
  });

  assert.equal(result.ok, false);
  assert.deepEqual(result.trackedFiles, ['functions/lib/index.js']);
  assert.deepEqual(result.predeployErrors, []);
});

test('verifyFunctionsBuildGuard passes on the live repository', () => {
  const result = verifyFunctionsBuildGuard();

  assert.equal(result.ok, true);
  assert.deepEqual(result.trackedFiles, []);
  assert.deepEqual(result.predeployErrors, []);
});
