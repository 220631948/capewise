/**
 * ============================================================
 * FILE: src/pages/planning/__tests__/RezoningWizard.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying RezoningWizard pure statutory helpers:
 *   - Conditional Section 42(b) departure generation (no false departures)
 *   - Bounded numeric input validation (-500, 0, 99999999%, -5m, NaN)
 *   - Non-fabricated SPLUMA fallback when Step 4 fields are blank
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created for Planning Rezoning Wizard /break-ui fixes.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDepartureBullets,
  compileRezoningSummaryText,
  validateRezoningInputs,
  SPLUMA_NOT_PROVIDED,
} from '../RezoningWizard';
import { calculateStatutoryBulk } from '@/services/ZoningEnvelopeMassingService';

describe('RezoningWizard validation & statutory accuracy', () => {
  it('rejects negative, zero, extreme, and NaN numeric inputs', () => {
    const errors = validateRezoningInputs({
      extentM2: -500,
      proposedHeightMeters: -10,
      proposedCoveragePercent: 99999999,
      commonBoundarySetbackMeters: -5,
    });
    assert.ok(errors.extentM2);
    assert.ok(errors.proposedHeightMeters);
    assert.ok(errors.proposedCoveragePercent);
    assert.ok(errors.commonBoundarySetbackMeters);

    const nanErrors = validateRezoningInputs({
      extentM2: Number.NaN,
      proposedHeightMeters: 0,
      proposedCoveragePercent: 0,
      commonBoundarySetbackMeters: Number.NaN,
    });
    assert.ok(nanErrors.extentM2);
    assert.ok(nanErrors.proposedHeightMeters);
    assert.ok(nanErrors.proposedCoveragePercent);
    assert.ok(nanErrors.commonBoundarySetbackMeters);

    const validErrors = validateRezoningInputs({
      extentM2: 650,
      proposedHeightMeters: 10,
      proposedCoveragePercent: 60,
      commonBoundarySetbackMeters: 0,
    });
    assert.deepEqual(validErrors, {});
  });

  it('scopes step validation only to the active step', () => {
    const step1Errors = validateRezoningInputs(
      {
        extentM2: 500,
        proposedHeightMeters: -1,
        proposedCoveragePercent: 200,
        commonBoundarySetbackMeters: -3,
      },
      1,
    );
    assert.deepEqual(step1Errors, {});

    const step2Errors = validateRezoningInputs(
      {
        extentM2: -1,
        proposedHeightMeters: 10,
        proposedCoveragePercent: 60,
        commonBoundarySetbackMeters: 3,
      },
      2,
    );
    assert.deepEqual(step2Errors, {});
  });

  it('emits zero false Section 42(b) departure bullets when parameters are compliant', () => {
    const sr2Bulk = calculateStatutoryBulk({ parcelAreaM2: 334, zoningCode: 'SR2' });
    const bullets = buildDepartureBullets(
      {
        proposedHeightMeters: sr2Bulk.maxPermissibleHeightMeters,
        proposedCoveragePercent: 60,
        commonBoundarySetbackMeters: 1.5,
      },
      sr2Bulk,
    );
    assert.deepEqual(bullets, []);
  });

  it('emits only triggered Section 42(b) departure bullets', () => {
    const sr1Bulk = calculateStatutoryBulk({ parcelAreaM2: 650, zoningCode: 'SR1' });
    const bullets = buildDepartureBullets(
      {
        proposedHeightMeters: sr1Bulk.maxPermissibleHeightMeters + 2,
        proposedCoveragePercent: Math.min(sr1Bulk.maxCoveragePercent ?? 50, 50),
        commonBoundarySetbackMeters: (sr1Bulk.setbacks?.commonBoundaryMeters ?? 3) + 1,
      },
      sr1Bulk,
    );
    assert.equal(bullets.length, 1);
    assert.match(bullets[0], /maximum height/i);
  });

  it('emits explicit not-provided placeholder when SPLUMA fields are blank', () => {
    const currentBulk = calculateStatutoryBulk({ parcelAreaM2: 650, zoningCode: 'SR1' });
    const proposedBulk = calculateStatutoryBulk({ parcelAreaM2: 650, zoningCode: 'GR2' });
    const summary = compileRezoningSummaryText(
      {
        erfNumber: '2415',
        suburb: 'Ocean View',
        extentM2: 650,
        currentZoning: 'SR1',
        proposedZoning: 'GR2',
        proposedCoveragePercent: 60,
        proposedHeightMeters: 10,
        commonBoundarySetbackMeters: 3,
        splumaAlignment: {
          spatialJustice: '',
          sustainability: '   ',
          efficiency: 'Uses existing municipal services.',
          resilience: '',
          goodAdministration: '',
        },
      },
      currentBulk,
      proposedBulk,
    );
    assert.equal(
      summary.split(SPLUMA_NOT_PROVIDED).length - 1,
      4,
      'Expected 4 explicit not-provided placeholders for empty SPLUMA fields',
    );
    assert.match(summary, /Uses existing municipal services\./);
  });
});
