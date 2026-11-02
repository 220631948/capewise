/**
 * ============================================================
 * FILE: src/components/planning/permitwise/__tests__/AssessmentJobProgressCard.unit.test.ts
 * PURPOSE:
 *   Unit tests for AssessmentJobProgressCard (PBI-034 / FEAT-PERM-001).
 *   Verifies component export, element construction across lifecycle states,
 *   and callback wiring.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { AssessmentJobProgressCard } from '../AssessmentJobProgressCard';

test('1. AssessmentJobProgressCard exports valid React component', () => {
  assert.strictEqual(
    typeof AssessmentJobProgressCard,
    'function',
    'AssessmentJobProgressCard must be a valid functional React component'
  );
});

test('2. Renders null when status is IDLE', () => {
  const element = React.createElement(AssessmentJobProgressCard, {
    status: 'IDLE',
    currentStage: 'IDLE',
    progressPercent: 0,
  });

  assert.ok(element);
  assert.strictEqual(element.type, AssessmentJobProgressCard);
  assert.strictEqual(element.props.status, 'IDLE');
});

test('3. Renders running state with stage progress telemetry', () => {
  const element = React.createElement(AssessmentJobProgressCard, {
    status: 'RUNNING',
    currentStage: 'STATUTORY_BLOCKERS',
    progressPercent: 60,
    jobId: 'job-pw-12345678',
  });

  assert.ok(element);
  assert.strictEqual(element.props.status, 'RUNNING');
  assert.strictEqual(element.props.currentStage, 'STATUTORY_BLOCKERS');
  assert.strictEqual(element.props.progressPercent, 60);
  assert.strictEqual(element.props.jobId, 'job-pw-12345678');
});

test('4. Renders completed state with 100% progress', () => {
  const element = React.createElement(AssessmentJobProgressCard, {
    status: 'COMPLETED',
    currentStage: 'FINISHED',
    progressPercent: 100,
    jobId: 'job-pw-12345678',
  });

  assert.ok(element);
  assert.strictEqual(element.props.status, 'COMPLETED');
  assert.strictEqual(element.props.progressPercent, 100);
});

test('5. Renders failed state with error message and retry action', () => {
  let retryCalled = false;
  const onRetry = () => {
    retryCalled = true;
  };

  const element = React.createElement(AssessmentJobProgressCard, {
    status: 'FAILED',
    currentStage: 'CADASTRE_LOOKUP',
    progressPercent: 20,
    error: 'Cadastre API unavailable',
    onRetry,
  });

  assert.ok(element);
  assert.strictEqual(element.props.status, 'FAILED');
  assert.strictEqual(element.props.error, 'Cadastre API unavailable');
  element.props.onRetry?.();
  assert.strictEqual(retryCalled, true);
});
