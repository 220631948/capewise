/**
 * ============================================================
 * FILE: src/services/__tests__/surveyOutboxService.unit.test.ts
 * PURPOSE:
 *   Unit tests for the offline survey capture outbox in
 *   src/services/surveyOutboxService.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify enqueueFieldCapture persists entries and increments pending count
 *   - Verify flushSurveyOutbox syncs entries via injected submitter and clears queue
 *   - Verify mutex prevents duplicate concurrent submissions
 *   - Verify failed sync retains item with lastError and increments attempts
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite for offline-first mobile field capture queuing.
 *
 * KEY ELEMENTS:
 *   - enqueueFieldCapture, getPendingCaptureCount, flushSurveyOutbox tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../surveyOutboxService
 *
 * DATA FLOW:
 *   Input: MobileFieldCapturePayload fixtures + mock submitter callbacks
 *   Output: Assertions over outbox count, deduplicated sync, and error retention
 * ============================================================
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  clearSurveyOutbox,
  enqueueFieldCapture,
  flushSurveyOutbox,
  getPendingCaptureCount,
  listPendingCaptures,
} from '../surveyOutboxService.ts';
import type { MobileFieldCapturePayload } from '../surveyClient.ts';

function samplePayload(packageUuid: string): MobileFieldCapturePayload {
  return {
    packageUuid,
    inspections: [
      {
        id: `client-${packageUuid}`,
        parcelId: 'cct-42001',
        accessStatus: 'full_access',
        blockageReason: 'none',
        buildingCondition: 'good',
        observedLandUse: 'single_residential',
        lat: -33.9249,
        lng: 18.4241,
        gnssAccuracyM: 2.5,
        surveyTimestamp: '2026-12-28T10:00:00Z',
        notes: 'Queued offline capture',
      },
    ],
    photos: [],
  };
}

describe('surveyOutboxService', () => {
  beforeEach(async () => {
    await clearSurveyOutbox();
  });

  it('enqueues mobile captures and flushes them without duplicates', async () => {
    await enqueueFieldCapture(samplePayload('pkg-outbox-1'), 'tenant_test');
    await enqueueFieldCapture(samplePayload('pkg-outbox-2'), 'tenant_test');

    assert.equal(await getPendingCaptureCount(), 2);

    const submittedUuids: string[] = [];
    const uploader = async (payload: MobileFieldCapturePayload) => {
      await new Promise((r) => setTimeout(r, 15));
      submittedUuids.push(payload.packageUuid);
      return {
        success: true,
        batchId: `batch_${payload.packageUuid}`,
        packageUuid: payload.packageUuid,
        importedInspections: 1,
        importedPhotos: 0,
        status: 'imported',
      };
    };

    // Trigger two overlapping flushes concurrently; mutex must prevent duplicate submits
    const [resA, resB] = await Promise.all([
      flushSurveyOutbox({ tenantId: 'tenant_test', uploader }),
      flushSurveyOutbox({ tenantId: 'tenant_test', uploader }),
    ]);

    assert.equal(resA.synced, 2);
    assert.equal(resB.synced, 2);
    assert.deepEqual(submittedUuids.sort(), ['pkg-outbox-1', 'pkg-outbox-2']);
    assert.equal(await getPendingCaptureCount(), 0);
  });

  it('retains failed items in the outbox with incremented attempts and lastError', async () => {
    await enqueueFieldCapture(samplePayload('pkg-fail-1'), 'tenant_test');

    const res = await flushSurveyOutbox({
      tenantId: 'tenant_test',
      uploader: async () => {
        throw new Error('Network offline');
      },
    });

    assert.equal(res.synced, 0);
    assert.equal(res.failed, 1);
    assert.equal(res.remaining, 1);

    const pending = await listPendingCaptures();
    assert.equal(pending.length, 1);
    assert.equal(pending[0].attempts, 1);
    assert.equal(pending[0].lastError, 'Network offline');
  });
});
