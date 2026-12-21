/**
 * ============================================================
 * FILE: scripts/qa/run-discovered-tests.test.mjs
 * PURPOSE:
 *   Unit tests for the deterministic CI test discovery runner
 *   (`scripts/qa/run-discovered-tests.mjs`). Verifies discovery coverage,
 *   deterministic ordering, legacy test retention, and documented exclusions.
 *
 * RESPONSIBILITIES:
 *   - Assert every excluded test carries a non-empty stateless-CI reason
 *   - Assert environment-bound tests (e.g. Stripe E2E) are excluded
 *   - Assert previously unwired src/ tests and health/spatial suites are included
 *   - Assert discovered list is sorted, unique, and non-empty
 *
 * ARCHITECTURE ROLE:
 *   Self-discovered by `run-discovered-tests.mjs` and executed in CI.
 *
 * KEY ELEMENTS:
 *   - discoverTestFiles, EXCLUDED_TESTS, LEGACY_INCLUDED_TESTS
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./run-discovered-tests.mjs
 *
 * DATA FLOW:
 *   Input:  live repository git index
 *   Output: TAP pass/fail assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-21: created alongside run-discovered-tests.mjs.
 *
 * AI AGENT NOTES:
 *   - Keep assertions anchored to invariants rather than brittle exact file
 *     counts so adding new tests never breaks this suite.
 * ============================================================
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  discoverTestFiles,
  EXCLUDED_TESTS,
  LEGACY_INCLUDED_TESTS,
} from './run-discovered-tests.mjs';

describe('scripts/qa/run-discovered-tests.mjs', () => {
  const { files, excluded } = discoverTestFiles();
  const fileSet = new Set(files);
  const excludedSet = new Set(excluded.map((entry) => entry.file));

  it('discovers tracked src/ and scripts/ test files in deterministic sorted order', () => {
    assert.ok(files.length > 150, `expected >150 discovered tests, got ${files.length}`);
    assert.deepEqual(files, [...files].sort(), 'discovered list must be lexicographically sorted');
    assert.equal(files.length, fileSet.size, 'discovered list must not contain duplicates');
  });

  it('includes health, spatial, and previously unwired src/ and scripts/ tests', () => {
    const requiredSamples = [
      'src/contexts/__tests__/ConnectionHealthContext.test.ts',
      'src/server/routes/healthRoute.test.ts',
      'src/server/routes/cadastreTilesHealthRoute.test.ts',
      'src/server/routes/earthEngineRoutes.test.ts',
      'src/server/routes/authDiagnosticsRoutes.test.ts',
      'src/server/routes/syncUserRoutes.test.ts',
      'src/pages/app/map/__tests__/useBufferAnalysis.unit.test.ts',
      'scripts/pbi-vq007-error-redaction.test.ts',
      'scripts/qa/run-discovered-tests.test.mjs',
    ];
    for (const sample of requiredSamples) {
      assert.ok(fileSet.has(sample), `expected ${sample} to be discovered`);
    }
  });

  it('retains all legacy-named CI test scripts', () => {
    for (const legacyFile of LEGACY_INCLUDED_TESTS) {
      assert.ok(fileSet.has(legacyFile), `expected legacy test ${legacyFile} to be included`);
    }
  });

  it('documents a non-empty reason for every excluded test and omits it from execution', () => {
    assert.ok(EXCLUDED_TESTS.size > 0, 'expected explicit exclusion entries');
    for (const [excludedFile, reason] of EXCLUDED_TESTS.entries()) {
      assert.equal(typeof reason, 'string');
      assert.ok(reason.trim().length >= 20, `exclusion reason for ${excludedFile} must be descriptive`);
      assert.ok(!fileSet.has(excludedFile), `excluded file ${excludedFile} must not be in files`);
      assert.ok(excludedSet.has(excludedFile), `excluded file ${excludedFile} must appear in excluded report`);
    }
    assert.ok(
      EXCLUDED_TESTS.has('scripts/e2e/stripe-checkout-roundtrip.test.ts'),
      'Stripe live E2E test must be explicitly excluded',
    );
  });
});
