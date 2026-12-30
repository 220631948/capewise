/**
 * ============================================================
 * FILE: scripts/qa/verify-statutory-citations.test.mjs
 * PURPOSE:
 *   Unit tests for `scripts/qa/verify-statutory-citations.mjs`.
 *   Verifies that the statutory citation CI gate passes on the live codebase
 *   and fails closed on synthetic negative fixtures containing banned
 *   citations, false legal claims, or out-of-range / unallowlisted MPBL sections.
 *
 * RESPONSIBILITIES:
 *   - Verify clean pass against the live repository
 *   - Verify negative fixture detection for `MPBL §161`, `DMS Section 161`,
 *     `NEMA §17`, `CoCT Transport By-Law`, `uncompensated land surrender`,
 *     `MPBL §42(e)`, `MPBL s39`, and `MPBL 2015 s38`
 *   - Verify out-of-range MPBL sections (>142) and unallowlisted MPBL sections fail
 *   - Verify built-in positive and negative self-tests pass
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered by `npm run test:discover` and executed by `npm run test:quality`.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  extractAllowedMpblSectionsFromRegistry,
  scanContentForStatutoryViolations,
  scanDmsScheduleZoneItems,
  runSelfTest,
  verifyStatutoryCitations,
} from './verify-statutory-citations.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

describe('scripts/qa/verify-statutory-citations.mjs', () => {
  test('passes cleanly on the live repository including built-in self-test', () => {
    const result = verifyStatutoryCitations(REPO_ROOT);
    assert.strictEqual(result.ok, true, `Expected clean pass, got violations: ${JSON.stringify(result.violations)}`);
    assert.strictEqual(result.violations.length, 0);
    assert.strictEqual(result.registryOutOfRange.length, 0);
    assert.strictEqual(result.selfTest.ok, true);
    assert.strictEqual(result.packageRegistration.ok, true);
    assert.ok(result.scannedFiles.length > 0);
  });

  test('fails closed on negative fixtures containing banned citations, wrong DMS Items, and false claims', () => {
    const allowed = new Set([42, 47, 48, 49, 50, 65, 66, 70, 71, 79, 80, 81, 82, 99, 137]);

    const negativeCases = [
      { label: 'MPBL §161', code: "const s = 'City of Cape Town Municipal Planning By-Law MPBL §161';" },
      { label: 'DMS Section 161', code: "const s = 'DMS Section 161: Slopes exceeding 25%';" },
      { label: 'NEMA §17', code: "const s = 'NEMA §17 / Coastal Management';" },
      { label: 'CoCT Transport By-Law', code: "const s = 'Roads Ordinance 19 of 1976 and CoCT Transport By-Law';" },
      { label: 'uncompensated land surrender', code: "const s = 'requiring uncompensated land surrender';" },
      { label: 'MPBL §42(e)', code: "const s = 'MPBL §42(e): Bulk infrastructure moratorium';" },
      { label: 'MPBL s39', code: "const s = 'pre-application consultation under MPBL s39';" },
      { label: 'MPBL 2015 s38', code: "const s = 'CoCT MPBL 2015 s38';" },
      { label: 'out-of-range MPBL Section 143', code: "const s = 'MPBL Section 143';" },
      { label: 'unallowlisted MPBL Section 12', code: "const s = 'MPBL Section 12';" },
      { label: 'Section 13 zoning certificate', code: "const s = 'not a formal Section 13 zoning certificate';" },
      { label: 'wrong DMS Item 41(c)', code: "const s = 'CoCT MPBL Item 41(c)';" },
      { label: 'wrong DMS Item 78(a)', code: "const s = 'CoCT MPBL Item 78(a)';" },
    ];

    for (const { label, code } of negativeCases) {
      const violations = scanContentForStatutoryViolations('fixture.ts', code, allowed);
      assert.ok(
        violations.length > 0,
        `Expected gate to detect negative fixture "${label}"`
      );
    }

    const zoneMap = new Map([['GR4', 40], ['GB1', 59]]);
    const badScheduleViolations = scanDmsScheduleZoneItems(
      {
        zones: {
          GR4: {
            primaryUses: [],
            additionalUses: [],
            consentUses: [{ useName: 'Hotel', sectionReference: 'CoCT MPBL Item 41(c)' }],
          },
        },
      },
      zoneMap,
      'synthetic-bad-dms.json'
    );
    assert.ok(badScheduleViolations.length > 0, 'Expected wrong DMS Schedule 3 zone Item to fail');

    const goodScheduleViolations = scanDmsScheduleZoneItems(
      {
        zones: {
          GR4: {
            primaryUses: [],
            additionalUses: [],
            consentUses: [{ useName: 'Hotel', sectionReference: 'CoCT MPBL Item 40(c)' }],
          },
        },
      },
      zoneMap,
      'synthetic-good-dms.json'
    );
    assert.strictEqual(goodScheduleViolations.length, 0);
  });

  test('extractAllowedMpblSectionsFromRegistry flags out-of-range section numbers', () => {
    const { allowed, outOfRange } = extractAllowedMpblSectionsFromRegistry(
      'mpblSections: [42, 66, 161, 0]'
    );
    assert.ok(allowed.has(42));
    assert.ok(allowed.has(66));
    assert.deepStrictEqual(outOfRange, ['161', '0']);
  });

  test('built-in self-test passes and CLI exits 0 on clean codebase', () => {
    const allowed = new Set([42, 47, 48, 49, 50, 65, 66, 70, 71, 79, 80, 81, 82, 99]);
    const selfTest = runSelfTest(allowed);
    assert.strictEqual(selfTest.ok, true);
    assert.strictEqual(selfTest.positiveControlOk, true);
    assert.strictEqual(selfTest.negativeControlOk, true);

    const output = execFileSync(
      process.execPath,
      [resolve(REPO_ROOT, 'scripts/qa/verify-statutory-citations.mjs')],
      { cwd: REPO_ROOT, encoding: 'utf8' }
    );
    assert.ok(output.includes('PASS - All PermitWise statutory citations are verified'));
  });
});
