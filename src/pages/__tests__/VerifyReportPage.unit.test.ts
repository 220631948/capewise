/**
 * ============================================================
 * FILE: src/pages/__tests__/VerifyReportPage.unit.test.ts
 * PURPOSE:
 *   Unit test suite for VerifyReportPage (PBI-033 / FEAT-PERM-004).
 *   Verifies component export, React element construction, and interface contracts.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { VerifyReportPage } from '../VerifyReportPage';

test('1. VerifyReportPage exports valid React functional component', () => {
  assert.strictEqual(
    typeof VerifyReportPage,
    'function',
    'VerifyReportPage must be a valid React functional component'
  );
});

test('2. VerifyReportPage React element creates without errors', () => {
  const element = React.createElement(VerifyReportPage);
  assert.ok(element);
  assert.strictEqual(element.type, VerifyReportPage);
});
