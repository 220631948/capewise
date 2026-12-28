/**
 * ============================================================
 * FILE: scripts/qa/verify-runtime-dep-drift.test.mjs
 * PURPOSE:
 *   Unit tests for `scripts/qa/verify-runtime-dep-drift.mjs`.
 *   Verifies that the runtime and SDK drift check passes on aligned Node 24
 *   and `@google/genai` v3 manifests and fails closed on mismatched
 *   `@types/node` majors, mismatched runtime targets, or skewed `@google/genai`
 *   majors.
 *
 * RESPONSIBILITIES:
 *   - Verify matching Node 24 `.nvmrc`, `firebase.json`, and `@types/node` pass
 *   - Verify mismatched root or functions `@types/node` majors fail closed
 *   - Verify mismatched `.nvmrc` vs `firebase.json` runtime targets fail closed
 *   - Verify skewed `@google/genai` majors across manifests fail closed
 *   - Verify live repository manifests pass the drift check
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered by `npm run test:discover`; guards `npm run qa:dep-drift`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, node:url
 *   - ./verify-runtime-dep-drift.mjs
 *
 * DATA FLOW:
 *   Input:  synthetic manifests/configs and live repository files
 *   Output: pass/fail assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created alongside `scripts/qa/verify-runtime-dep-drift.mjs`.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseNvmrcMajor,
  parseFirebaseNodeMajor,
  parseSemverMajor,
  verifyRuntimeDepDrift,
} from './verify-runtime-dep-drift.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

function makeAlignedInputs() {
  return {
    nvmrcContent: '24\n',
    firebaseConfig: {
      functions: {
        source: 'functions',
        runtime: 'nodejs24',
      },
    },
    rootPackageJson: {
      dependencies: {
        '@google/genai': '^3.12.0',
      },
      devDependencies: {
        '@types/node': '^24.0.0',
      },
    },
    functionsPackageJson: {
      dependencies: {
        '@google/genai': '^3.12.0',
      },
      devDependencies: {
        '@types/node': '^24.0.0',
      },
    },
  };
}

test('parsers extract major versions cleanly and reject invalid inputs', () => {
  assert.equal(parseNvmrcMajor('24\n'), 24);
  assert.equal(parseNvmrcMajor('v24.15.0\n'), 24);
  assert.equal(parseNvmrcMajor('# comment\n24\n'), 24);
  assert.equal(parseNvmrcMajor('lts/*'), null);

  assert.equal(parseFirebaseNodeMajor({ functions: { runtime: 'nodejs24' } }), 24);
  assert.equal(parseFirebaseNodeMajor({ functions: { runtime: 'python312' } }), null);

  assert.equal(parseSemverMajor('^24.0.0'), 24);
  assert.equal(parseSemverMajor('~3.12.0'), 3);
  assert.equal(parseSemverMajor('>=24.15.0 <25.0.0'), 24);
  assert.equal(parseSemverMajor('latest'), null);
});

test('verifyRuntimeDepDrift passes when Node 24 types and @google/genai v3 are aligned', () => {
  const result = verifyRuntimeDepDrift(makeAlignedInputs());
  assert.equal(result.ok, true);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.summary, {
    nvmrcMajor: 24,
    firebaseMajor: 24,
    rootTypesNodeMajor: 24,
    functionsTypesNodeMajor: 24,
    rootGenAiMajor: 3,
    functionsGenAiMajor: 3,
  });
});

test('verifyRuntimeDepDrift fails closed when @types/node majors drift from Node 24', () => {
  const inputs = makeAlignedInputs();
  inputs.rootPackageJson.devDependencies['@types/node'] = '^26.6.12';
  inputs.functionsPackageJson.devDependencies['@types/node'] = '^26.3.0';

  const result = verifyRuntimeDepDrift(inputs);
  assert.equal(result.ok, false);
  assert.equal(result.errors.length, 2);
  assert.ok(result.errors.some((e) => e.includes('Root `package.json`') && e.includes('major 26')));
  assert.ok(
    result.errors.some((e) => e.includes('`functions/package.json`') && e.includes('major 26')),
  );
});

test('verifyRuntimeDepDrift fails closed when .nvmrc and firebase.json Node majors disagree', () => {
  const inputs = makeAlignedInputs();
  inputs.firebaseConfig.functions.runtime = 'nodejs22';

  const result = verifyRuntimeDepDrift(inputs);
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => e.includes('Runtime Node major mismatch')));
  assert.ok(result.errors.some((e) => e.includes('`functions/package.json`')));
});

test('verifyRuntimeDepDrift fails closed when @google/genai majors skew across manifests', () => {
  const inputs = makeAlignedInputs();
  inputs.functionsPackageJson.dependencies['@google/genai'] = '^2.3.0';

  const result = verifyRuntimeDepDrift(inputs);
  assert.equal(result.ok, false);
  assert.equal(result.errors.length, 1);
  assert.ok(result.errors[0].includes('@google/genai'));
  assert.ok(result.errors[0].includes('major 3'));
  assert.ok(result.errors[0].includes('major 2'));
});

test('verifyRuntimeDepDrift fails closed when required entries are missing', () => {
  const result = verifyRuntimeDepDrift({
    nvmrcContent: '',
    firebaseConfig: {},
    rootPackageJson: {},
    functionsPackageJson: {},
  });
  assert.equal(result.ok, false);
  assert.ok(result.errors.length >= 4);
});

test('verifyRuntimeDepDrift passes on the live repository files', () => {
  const nvmrcContent = readFileSync(resolve(REPO_ROOT, '.nvmrc'), 'utf8');
  const firebaseConfig = JSON.parse(readFileSync(resolve(REPO_ROOT, 'firebase.json'), 'utf8'));
  const rootPackageJson = JSON.parse(readFileSync(resolve(REPO_ROOT, 'package.json'), 'utf8'));
  const functionsPackageJson = JSON.parse(
    readFileSync(resolve(REPO_ROOT, 'functions/package.json'), 'utf8'),
  );

  const result = verifyRuntimeDepDrift({
    nvmrcContent,
    firebaseConfig,
    rootPackageJson,
    functionsPackageJson,
  });

  assert.deepEqual(result.errors, []);
  assert.equal(result.ok, true);
});
