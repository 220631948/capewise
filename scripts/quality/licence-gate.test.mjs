/**
 * ============================================================
 * FILE: scripts/quality/licence-gate.test.mjs
 * PURPOSE:
 *   CLI and unit test suite for scripts/quality/licence-gate.mjs.
 *   Verifies fail-closed commercial-use gating on blocked-pending-review
 *   and restricted datasets (DATA-016, DATA-018, DATA-029), positive control
 *   fixture handling (--registry / --fixture), and clearance allow-listing.
 *
 * RESPONSIBILITIES:
 *   - Confirm default registry fails closed (exit 1) reporting DATA-016, DATA-018, DATA-029
 *   - Confirm --registry positive control fixture exits 1
 *   - Confirm restricted datasets fail without explicit commercialUse clearance
 *   - Confirm restricted datasets pass when cleared with licensed-commercial or
 *     permitted-with-attribution
 *
 * ARCHITECTURE ROLE:
 *   Automated QA test for PBI-041 machine-enforced dataset licence gate.
 *
 * KEY ELEMENTS:
 *   - runGate() helper invoking scripts/quality/licence-gate.mjs via spawnSync
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:child_process, node:fs, node:os, node:path
 *
 * DATA FLOW:
 *   Input: repo registry JSON or temporary synthetic registry fixtures
 *   Output: exit code and stderr assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to lock fail-closed commercialUse enforcement on
 *     DATA-016, DATA-018, and DATA-029.
 *
 * AI AGENT NOTES:
 *   - Uses temp directories for synthetic fixtures and cleans them up in finally.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function runGate(args = []) {
  return spawnSync('node', ['scripts/quality/licence-gate.mjs', ...args], {
    cwd: process.cwd(),
    encoding: 'utf8',
  });
}

describe('scripts/quality/licence-gate.mjs — commercial-use fail-closed gate', () => {
  it('exits 1 on docs/planning/08-licence-registry.json and clearly reports DATA-016, DATA-018, and DATA-029', () => {
    const res = runGate();
    assert.equal(res.status, 1, `Expected exit 1, got ${res.status}\nstdout:\n${res.stdout}\nstderr:\n${res.stderr}`);
    assert.match(res.stderr, /FAIL: DATA-016:/);
    assert.match(res.stderr, /FAIL: DATA-018:/);
    assert.match(res.stderr, /FAIL: DATA-029:/);
    assert.match(res.stderr, /blocked-pending-review/);
  });

  it('exits 1 on positive control fixture via --registry flag', () => {
    const res = runGate(['--registry', 'scripts/quality/fixtures/unlicensed-dataset.json']);
    assert.equal(res.status, 1, `Expected exit 1, got ${res.status}\nstderr:\n${res.stderr}`);
    assert.match(res.stderr, /FAIL: FIXTURE-UNLICENSED-001:/);
  });

  it('fails closed when licence is restricted with status=REVIEW and unverified commercialUse', () => {
    const tmpDir = mkdtempSync(join(tmpdir(), 'cw-licence-gate-'));
    try {
      const regPath = join(tmpDir, 'restricted-unverified.json');
      writeFileSync(
        regPath,
        JSON.stringify({
          registryVersion: 1,
          datasets: {
            'DATA-TEST-RESTRICTED': {
              id: 'DATA-TEST-RESTRICTED',
              status: 'REVIEW',
              licence: 'restricted',
              reviewRequired: true,
              commercialUse: 'unverified',
            },
          },
        }),
        'utf8'
      );
      const res = runGate(['--registry', regPath]);
      assert.equal(res.status, 1, `Expected exit 1 for un-cleared restricted dataset\nstderr:\n${res.stderr}`);
      assert.match(res.stderr, /FAIL: DATA-TEST-RESTRICTED:/);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('passes when restricted datasets have explicit licensed-commercial or permitted-with-attribution clearance', () => {
    const tmpDir = mkdtempSync(join(tmpdir(), 'cw-licence-gate-'));
    try {
      const regPath = join(tmpDir, 'restricted-cleared.json');
      writeFileSync(
        regPath,
        JSON.stringify({
          registryVersion: 1,
          datasets: {
            'DATA-CLEARED-LICENSED': {
              id: 'DATA-CLEARED-LICENSED',
              status: 'open',
              licence: 'restricted',
              reviewRequired: false,
              commercialUse: 'licensed-commercial',
            },
            'DATA-CLEARED-ATTR': {
              id: 'DATA-CLEARED-ATTR',
              status: 'city-owned',
              licence: 'restricted',
              reviewRequired: false,
              commercialUse: 'permitted-with-attribution',
            },
          },
        }),
        'utf8'
      );
      const res = runGate(['--registry', regPath]);
      assert.equal(res.status, 0, `Expected exit 0 for cleared restricted datasets\nstderr:\n${res.stderr}`);
      assert.match(res.stdout, /Licence gate: PASS/);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
