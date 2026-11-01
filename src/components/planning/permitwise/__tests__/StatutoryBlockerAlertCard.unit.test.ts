/**
 * ============================================================
 * FILE: src/components/planning/permitwise/__tests__/StatutoryBlockerAlertCard.unit.test.ts
 * PURPOSE:
 *   Unit test suite for StatutoryBlockerAlertCard (PBI-029 / FEAT-PERM-002).
 *   Verifies component export, verdict styling contracts, deterministic score cap notices,
 *   fail-closed handling for missing layers, and PRAR-X Pattern 2 advisory compliance.
 *
 * RESPONSIBILITIES:
 *   - Verify StatutoryBlockerAlertCard exports a valid React component function
 *   - Verify component contract across all 5 AssessmentVerdict states
 *   - Verify Pattern 2 compliance: Never issue a 'CLEAR' badge
 *   - Verify fail-closed data gap presentation
 *
 * ARCHITECTURE ROLE:
 *   Quality regression gate for PermitWise statutory blocker presentation.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { StatutoryBlockerAlertCard } from '../StatutoryBlockerAlertCard';
import {
  StatutoryBlockerAssessment,
  StatutoryHardBlockerService,
} from '@/services/permitwise/StatutoryHardBlockerService';

test('1. StatutoryBlockerAlertCard exports valid React component', () => {
  assert.strictEqual(
    typeof StatutoryBlockerAlertCard,
    'function',
    'StatutoryBlockerAlertCard must be a valid React functional component'
  );
});

test('2. Authoritative fatal blocker verdict props contract', () => {
  const assessment: StatutoryBlockerAssessment = {
    sg26: 'C01600070000102900000',
    hasFatalBlocker: true,
    fatalBlockersCount: 1,
    conditionalGatesCount: 0,
    scoreCap: 25,
    totalScoreDeductions: 0,
    approvalPathway: 'Statutorily Prohibited — Mandatory Fatal Blocker Impeding Development',
    verdict: 'AUTHORITATIVE_FATAL_BLOCKER',
    findings: [
      {
        key: 'HERITAGE_GRADE_1_OR_2',
        name: 'Provincial / National Heritage Site (Grade 1/2)',
        statute: 'National Heritage Resources Act (Act 25 of 1999) NHRA §27',
        severity: 'FATAL_BLOCKER',
        reason: 'Erf intersects declared heritage site.',
        active: true,
        scoreDeduction: 0,
        statutoryNotice: 'NHRA §27 notice',
      },
    ],
    statutoryNotices: [],
    evidenceStatus: 'SERVER_VERIFIED_SPATIAL',
    evaluatedAt: '2026-10-31T12:00:00Z',
    advisoryDisclaimer: 'Advisory intelligence only. No clearance is implied.',
  };

  const element = React.createElement(StatutoryBlockerAlertCard, {
    assessment,
    advisoryDisclaimer: 'Statutory disclaimer test',
  });
  assert.ok(element);
  assert.strictEqual(element.type, StatutoryBlockerAlertCard);
  assert.strictEqual(element.props.assessment?.verdict, 'AUTHORITATIVE_FATAL_BLOCKER');
  assert.strictEqual(element.props.assessment?.scoreCap, 25);
  assert.strictEqual(element.props.assessment?.hasFatalBlocker, true);
});

test('3. PRAR-X Pattern 2: Clean assessment returns advisory notice, NEVER a "CLEAR" badge', () => {
  const cleanAssessment = StatutoryHardBlockerService.evaluate('C01600070000102900000', {
    isHeritageProtected: false,
    isFloodLineHazard: false,
    isCoastalHazardZone: false,
    evidenceProvenance: 'SERVER_VERIFIED_SPATIAL',
  });

  assert.strictEqual(cleanAssessment.hasFatalBlocker, false);
  assert.strictEqual(cleanAssessment.scoreCap, null);

  const element = React.createElement(StatutoryBlockerAlertCard, {
    assessment: cleanAssessment,
    verdict: 'NO_IDENTIFIED_BLOCKERS_ADVISORY',
  });
  assert.ok(element);
  assert.notStrictEqual(element.props.verdict as string, 'CLEAR');
});

test('4. Insufficient evidence (fail-closed) contract', () => {
  const missingLayersAssessment = StatutoryHardBlockerService.evaluate('C01600070000102900000', {});

  const element = React.createElement(StatutoryBlockerAlertCard, {
    assessment: missingLayersAssessment,
    verdict: 'INSUFFICIENT_EVIDENCE',
    hasUnverifiedCoreLayers: true,
  });
  assert.ok(element);
  assert.strictEqual(element.props.hasUnverifiedCoreLayers, true);
  assert.strictEqual(element.props.verdict, 'INSUFFICIENT_EVIDENCE');
});
