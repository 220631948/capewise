/**
 * ============================================================
 * FILE: src/services/__tests__/surveyClient.unit.test.ts
 * PURPOSE:
 *   Unit tests for pure validation, RBAC gating, and photo URL resolution
 *   helpers in src/services/surveyClient.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify Western Cape + Null Island coordinate validation
 *   - Verify QA review RBAC helper (tenant_admin / super_admin only)
 *   - Verify safe survey photo API URL resolution
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite for client-side survey helpers.
 *
 * KEY ELEMENTS:
 *   - validateWesternCapeLngLat, canPerformSurveyQaReview, resolveSurveyPhotoApiUrl tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../surveyClient
 *
 * DATA FLOW:
 *   Input: Coordinates, role strings, and stored photo paths
 *   Output: Assertions over pure helper return values
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  validateWesternCapeLngLat,
  canPerformSurveyQaReview,
  resolveSurveyPhotoApiUrl,
} from '../surveyClient.ts';

describe('surveyClient helpers', () => {
  it('validates Western Cape EPSG:4326 [lng, lat] and rejects Null Island / out-of-bounds', () => {
    assert.deepEqual(validateWesternCapeLngLat(18.4241, -33.9249), { valid: true });

    const nullIsland = validateWesternCapeLngLat(0, 0);
    assert.equal(nullIsland.valid, false);
    if (!nullIsland.valid) assert.equal(nullIsland.code, 'NULL_ISLAND');

    const jhb = validateWesternCapeLngLat(28.0473, -26.2041);
    assert.equal(jhb.valid, false);
    if (!jhb.valid) assert.equal(jhb.code, 'OUT_OF_WESTERN_CAPE_BOUNDS');

    const nan = validateWesternCapeLngLat(Number.NaN, -33.9);
    assert.equal(nan.valid, false);
    if (!nan.valid) assert.equal(nan.code, 'NON_NUMERIC');
  });

  it('gates QA review strictly to tenant_admin and super_admin roles', () => {
    assert.equal(canPerformSurveyQaReview('tenant_admin'), true);
    assert.equal(canPerformSurveyQaReview('super_admin'), true);
    assert.equal(canPerformSurveyQaReview('standard_user'), false);
    assert.equal(canPerformSurveyQaReview(null), false);
    assert.equal(canPerformSurveyQaReview(undefined), false);
  });

  it('resolves authenticated survey photo URLs safely and rejects traversal', () => {
    assert.equal(
      resolveSurveyPhotoApiUrl('uploads/survey/tenant_a/12345_front.jpg'),
      '/api/survey/photos/12345_front.jpg'
    );
    assert.equal(resolveSurveyPhotoApiUrl('..'), null);
    assert.equal(resolveSurveyPhotoApiUrl(''), null);
  });
});
