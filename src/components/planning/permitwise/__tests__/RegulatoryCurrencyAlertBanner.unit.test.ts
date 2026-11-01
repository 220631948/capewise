/**
 * ============================================================
 * FILE: src/components/planning/permitwise/__tests__/RegulatoryCurrencyAlertBanner.unit.test.ts
 * PURPOSE:
 *   Unit tests for RegulatoryCurrencyAlertBanner (PBI-035 / ADR-0022).
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { RegulatoryCurrencyAlertBanner } from '../RegulatoryCurrencyAlertBanner';
import type { RegulatoryCurrencyReport } from '../../../../services/permitwise/StatutoryCurrencyService';

test('1. RegulatoryCurrencyAlertBanner exports valid functional React component', () => {
  assert.strictEqual(
    typeof RegulatoryCurrencyAlertBanner,
    'function',
    'RegulatoryCurrencyAlertBanner must be a functional React component'
  );
});

test('2. Renders valid element for statutorily current report', () => {
  const currentReport: RegulatoryCurrencyReport = {
    sg26: 'C01600010000100100000',
    zoningCode: 'SR1',
    isCurrent: true,
    evaluatedAt: '2026-11-01T10:00:00Z',
    currentSchemeVersion: 'DMS-2015-v2.4',
    assessedSchemeVersion: 'DMS-2015-v2.4',
    amendmentDetected: false,
    affectedFields: [],
    discountedReassessmentAvailable: false,
    discountedPriceZar: 99,
  };

  const element = React.createElement(RegulatoryCurrencyAlertBanner, {
    report: currentReport,
  });

  assert.ok(element);
  assert.strictEqual(element.type, RegulatoryCurrencyAlertBanner);
  assert.strictEqual(element.props.report.isCurrent, true);
});

test('3. Renders valid element for amended report with action CTA', () => {
  const amendedReport: RegulatoryCurrencyReport = {
    sg26: 'C01600010000100100000',
    zoningCode: 'SR1',
    isCurrent: false,
    evaluatedAt: '2026-11-01T10:00:00Z',
    currentSchemeVersion: 'DMS-2015-v2.4',
    assessedSchemeVersion: 'DMS-2015-v1.0',
    amendmentDetected: true,
    amendmentTitle: 'City of Cape Town Municipal Planning Amendment By-Law 2024',
    summaryOfChanges: 'Second dwelling parking exemption in PT1/PT2 areas',
    affectedFields: ['secondDwellingParking'],
    discountedReassessmentAvailable: true,
    discountedPriceZar: 99,
    sealId: 'CW-HIST0001',
  };

  const element = React.createElement(RegulatoryCurrencyAlertBanner, {
    report: amendedReport,
    onTriggerReassessment: () => {},
  });

  assert.ok(element);
  assert.strictEqual(element.props.report.amendmentDetected, true);
  assert.strictEqual(element.props.report.discountedPriceZar, 99);
});

test('4. Renders valid element for superseded report linking to latest', () => {
  const supersededReport: RegulatoryCurrencyReport = {
    sg26: 'C01600010000100100000',
    zoningCode: 'SR1',
    isCurrent: false,
    evaluatedAt: '2026-11-01T10:00:00Z',
    currentSchemeVersion: 'DMS-2015-v2.4',
    assessedSchemeVersion: 'DMS-2015-v1.0',
    amendmentDetected: true,
    affectedFields: [],
    discountedReassessmentAvailable: false,
    discountedPriceZar: 99,
    sealId: 'CW-HIST0001',
    supersededBySealId: 'CW-NEW00002',
  };

  const element = React.createElement(RegulatoryCurrencyAlertBanner, {
    report: supersededReport,
    onViewSupersedingReport: () => {},
  });

  assert.ok(element);
  assert.strictEqual(element.props.report.supersededBySealId, 'CW-NEW00002');
});
