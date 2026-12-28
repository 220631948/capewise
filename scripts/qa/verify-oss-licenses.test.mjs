/**
 * ============================================================
 * FILE: scripts/qa/verify-oss-licenses.test.mjs
 * PURPOSE:
 *   Unit and positive-control tests for scripts/qa/verify-oss-licenses.mjs,
 *   verifying that the repository package-lock.json passes the OSI allowlist
 *   and documented exception rules, and that proprietary or unapproved
 *   dependencies (such as mapbox-gl@3.22.0) fail closed.
 *
 * RESPONSIBILITIES:
 *   - Verify SPDX expression evaluation (single, OR, AND, WITH, proprietary)
 *   - Verify repository package-lock.json passes the OSS license gate
 *   - Verify positive controls fail closed (exit 1) on proprietary packages
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered by scripts/qa/run-discovered-tests.mjs.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:child_process, node:fs, node:os, node:path
 *   - ./verify-oss-licenses.mjs
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial test suite for OSS dependency license gate.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  evaluateSpdxExpression,
  verifyOssLicenses,
} from './verify-oss-licenses.mjs';

describe('OSS dependency license allowlist gate (verify-oss-licenses.mjs)', () => {
  it('evaluates single and compound SPDX expressions accurately', () => {
    assert.equal(evaluateSpdxExpression('MIT'), true);
    assert.equal(evaluateSpdxExpression('Apache-2.0'), true);
    assert.equal(evaluateSpdxExpression('(MIT OR Apache-2.0)'), true);
    assert.equal(evaluateSpdxExpression('(MIT AND Zlib)'), true);
    assert.equal(evaluateSpdxExpression('MIT AND ISC AND BSD-3-Clause'), true);
    assert.equal(evaluateSpdxExpression('SEE LICENSE IN LICENSE.txt'), false);
    assert.equal(evaluateSpdxExpression('UNLICENSED'), false);
    assert.equal(evaluateSpdxExpression('Proprietary-1.0'), false);
    assert.equal(evaluateSpdxExpression('MIT AND Proprietary-1.0'), false);
  });

  it('passes on the repository package-lock.json via CLI', () => {
    const res = spawnSync('node', ['scripts/qa/verify-oss-licenses.mjs'], {
      cwd: process.cwd(),
      encoding: 'utf8',
    });
    assert.equal(
      res.status,
      0,
      `verify-oss-licenses.mjs failed on repo lockfile:\n${res.stdout}\n${res.stderr}`
    );
    assert.match(res.stdout, /OSS license gate: PASS/);
  });

  it('fails closed on unapproved proprietary dependencies such as mapbox-gl', () => {
    const tmpDir = mkdtempSync(join(tmpdir(), 'cw-oss-license-'));
    try {
      const fakeLockPath = join(tmpDir, 'package-lock.json');
      writeFileSync(
        fakeLockPath,
        JSON.stringify({
          name: 'test-fixture',
          lockfileVersion: 3,
          packages: {
            '': { name: 'test-fixture', version: '0.0.0', license: 'UNLICENSED' },
            'node_modules/safe-pkg': { version: '1.0.0', license: 'MIT' },
            'node_modules/mapbox-gl': {
              version: '3.22.0',
              license: 'SEE LICENSE IN LICENSE.txt',
            },
          },
        }),
        'utf8'
      );

      const res = spawnSync(
        'node',
        ['scripts/qa/verify-oss-licenses.mjs', '--lockfile', fakeLockPath],
        { cwd: process.cwd(), encoding: 'utf8' }
      );
      assert.equal(res.status, 1, 'Expected verify-oss-licenses.mjs to fail on mapbox-gl');
      assert.match(res.stderr, /mapbox-gl@3\.22\.0/);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('allows documented exceptions (sentry@0.50.0, gsap@3.15.1) but rejects unapproved versions', () => {
    const okResult = verifyOssLicenses({
      packages: {
        '': { name: 'root', version: '0.0.0' },
        'node_modules/sentry': { version: '0.50.0', license: 'FSL-1.1-Apache-2.0' },
        'node_modules/gsap': {
          version: '3.15.1',
          license: "Standard 'no charge' license: https://gsap.com/standard-license.",
        },
      },
    });
    assert.equal(okResult.ok, true);
    assert.equal(okResult.exceptionCount, 2);

    const badResult = verifyOssLicenses({
      packages: {
        '': { name: 'root', version: '0.0.0' },
        'node_modules/unknown-proprietary': { version: '1.0.0', license: 'Commercial' },
      },
    });
    assert.equal(badResult.ok, false);
    assert.equal(badResult.violations.length, 1);
  });
});
