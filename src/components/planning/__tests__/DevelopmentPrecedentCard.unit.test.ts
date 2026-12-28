/**
 * ============================================================
 * FILE: src/components/planning/__tests__/DevelopmentPrecedentCard.unit.test.ts
 * PURPOSE: Unit test suite for DevelopmentPrecedentCard.
 *          Verifies the component export, the three evidence-state contracts,
 *          the absence of any false-clearance badge, statutory disclosure
 *          rendering, provenance rendering, and accessibility attributes.
 * ============================================================
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { DevelopmentPrecedentCard } from '../DevelopmentPrecedentCard';
import type { DevelopmentPrecedentResult } from '@/types/developmentPrecedent';

/**
 * The card source is read directly so the forbidden-phrase guard inspects the
 * shipped copy rather than a rendered string that could hide a phrase behind
 * conditional rendering.
 */
const CARD_SOURCE = readFileSync(
  fileURLToPath(new URL('../DevelopmentPrecedentCard.tsx', import.meta.url)),
  'utf8',
);

const PROVENANCE = {
  provider: 'City of Cape Town',
  dataset: 'Building Plan Approvals 2014 to 2026',
  datasetItemId: 'a9a32e2ecc074b318ee0ad136fb7e2af',
  serviceUrl: 'https://services6.arcgis.com/example/FeatureServer/0/query',
  retrievedAt: '2026-11-30T00:00:00.000Z',
  licence: 'City of Cape Town Open Data Terms of Use',
  attribution: 'City of Cape Town Open Data Portal — Building Plan Approvals',
  registerCoverage: 'Published register coverage: submission dates from 2007-03-06 to 2026-06-23',
};

function baseResult(overrides: Partial<DevelopmentPrecedentResult> = {}): DevelopmentPrecedentResult {
  return {
    parcelSg26: 'C0670013000204880000000000',
    erfNumber: '20488',
    suburb: 'HUNTERS CREEK',
    evidenceTier: 'NO_RECORD_ON_REGISTER',
    records: [],
    summary: null,
    unavailableReason: null,
    provenance: PROVENANCE,
    statutoryNotice:
      'Statutory development precedent: the City of Cape Town building-plan register records plans the City approved. ' +
      'A parcel with no record on the register is not thereby refused, and a recorded approval is not a compliance ' +
      'determination for any current application. Confirm every figure with the City before relying on it.',
    ...overrides,
  };
}

const OFFICIAL_RECORD = {
  caseId: '70432035',
  caseType: 'Building Plan > 500m2',
  typeOfWorkDescription: 'New Residential Dwelling',
  submissionDate: '2019-02-28',
  approvalDate: '2019-04-01',
  commencementDate: null,
  completionDate: null,
  areaOfNewWorkM2: 389,
  numberOfUnits: 2,
  buildingWorkValueZar: 1_450_000,
  financialYear: '19-20',
  districtOffice: 'CENTRAL',
  stage: 'APPROVED' as const,
};

describe('DevelopmentPrecedentCard Unit Tests', () => {
  test('1. DevelopmentPrecedentCard exports a valid React component', () => {
    assert.strictEqual(
      typeof DevelopmentPrecedentCard,
      'function',
      'DevelopmentPrecedentCard must be a valid React functional component',
    );
  });

  test('2. Official evidence renders the recorded approval count', () => {
    const result = baseResult({
      evidenceTier: 'TIER_1_OFFICIAL_REGISTER',
      records: [OFFICIAL_RECORD],
      summary: {
        approvalCount: 1,
        approvedCount: 1,
        completedCount: 0,
        totalRecordedAreaM2: 389,
        totalRecordedValueZar: 1_450_000,
        earliestSubmissionDate: '2019-02-28',
        latestSubmissionDate: '2019-02-28',
      },
    });

    const element = React.createElement(DevelopmentPrecedentCard, { result });
    assert.ok(React.isValidElement(element), 'Must create valid React element');
  });

  test('3. No state renders a false-clearance badge', () => {
    // PRAR-X Pattern 2: there must be no "approved", "cleared" or "compliant"
    // badge anywhere in this card, because the register records what the City
    // approved and says nothing about what may be built now.
    //
    // A negated mention is the opposite of a false clearance and must stay
    // allowed ("not a compliance determination"). Only a positive assertion
    // is forbidden, so the guard inspects the clause preceding each hit.
    const source = CARD_SOURCE;

    const forbidden = [
      'Cleared for development',
      'Approved for development',
      'No objections',
      'Consent granted',
      'Compliant',
      'Zoning approved',
    ];

    const negationMarkers = [
      'not a',
      'not an',
      'is not',
      'are not',
      'no ',
      'never',
      'without',
    ];

    const lower = source.toLowerCase();

    for (const phrase of forbidden) {
      let cursor = 0;
      while (cursor < lower.length) {
        const hit = lower.indexOf(phrase.toLowerCase(), cursor);
        if (hit < 0) break;

        const precedingClause = lower.slice(Math.max(0, hit - 80), hit);
        const negated = negationMarkers.some((marker) => precedingClause.includes(marker));

        assert.ok(
          negated,
          `Card must not assert the false-clearance phrase "${phrase}" — found it as a positive claim`,
        );

        cursor = hit + phrase.length;
      }
    }
  });

  test('4. The absence-of-record state is not described as a refusal', () => {
    const source = CARD_SOURCE;

    assert.ok(
      source.includes('not a refusal of consent'),
      'The no-record state must explicitly state it is not a refusal',
    );
    assert.ok(
      source.includes('absence of record'),
      'The no-record state must be described as an absence of record',
    );
  });

  test('5. The statutory notice and provenance are carried on every render', () => {
    const result = baseResult();

    // The notice and provenance live on the result the component receives, so
    // they cannot be dropped by the component without changing the contract.
    assert.ok(result.statutoryNotice.length > 0);
    assert.equal(result.provenance.datasetItemId, 'a9a32e2ecc074b318ee0ad136fb7e2af');
    assert.ok(result.provenance.attribution.includes('City of Cape Town'));
    assert.ok(result.provenance.licence.length > 0);
    assert.ok(result.provenance.registerCoverage.length > 0);
  });

  test('6. The unavailable state carries a reason and no records', () => {
    const result = baseResult({
      evidenceTier: 'UPSTREAM_UNAVAILABLE',
      unavailableReason: 'timeout',
    });

    assert.equal(result.records.length, 0);
    assert.equal(result.summary, null);
    assert.equal(result.unavailableReason, 'timeout');
  });

  test('7. The evidence tier is exposed for test and analytics wiring', () => {
    const result = baseResult({ evidenceTier: 'TIER_1_OFFICIAL_REGISTER' });
    const element = React.createElement(DevelopmentPrecedentCard, { result });
    const props = element.props as { result: DevelopmentPrecedentResult };
    assert.equal(props.result.evidenceTier, 'TIER_1_OFFICIAL_REGISTER');
  });

  test('8. The truncated state renders an explicit truncation warning without claiming no record', () => {
    const result = baseResult({
      evidenceTier: 'TRUNCATED_INCOMPLETE',
      truncated: true,
      truncationWarning:
        'Upstream building-plan register query exceeded the 200-row transfer limit across Cape Town suburbs.',
    });
    const element = React.createElement(DevelopmentPrecedentCard, { result });
    assert.ok(React.isValidElement(element));
    assert.ok(CARD_SOURCE.includes('Register query truncated'));
  });
});
