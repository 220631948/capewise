/**
 * ============================================================
 * FILE: scripts/pbi034.feasibility_job_queue.test.ts
 * PURPOSE:
 *   Comprehensive test suite for PBI-034 Feasibility Assessment Job Queue
 *   & Status Polling (FEAT-PERM-001 / ADR-0018 / QDR-101..107).
 *
 * COVERAGE:
 *   1. SG26 Validation & invalid rejection
 *   2. In-flight de-duplication via deterministic hash(tenantId, sg26, scenarioHash)
 *   3. Force reassessment (?force=true) bypasses de-duplication
 *   4. Multi-stage progress tracking (QUEUED -> CADASTRE_LOOKUP -> ... -> FINISHED)
 *   5. Strict tenant isolation (404 on cross-tenant access)
 *   6. Stalled job recovery timeout handling
 *   7. Express route handler contracts (POST 202 Accepted, GET 200 with Retry-After: 2)
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PermitwiseJobService,
  MemoryPermitwiseJobStore,
  isValidSg26,
  computeDedupeHash,
  CURRENT_PINNED_METADATA,
} from '../src/services/permitwise/PermitwiseJobService.ts';

test('1. SG26 Validation in PermitwiseJobService', () => {
  assert.strictEqual(isValidSg26('C01600070000102900000'), true);
  assert.strictEqual(isValidSg26('c01600070000102900000'), true);
  assert.strictEqual(isValidSg26('SHORT'), false);
  assert.strictEqual(isValidSg26(''), false);
  assert.strictEqual(isValidSg26('   '), false);
});

test('2. Deterministic Dedupe Hash Computation', () => {
  const hash1 = computeDedupeHash('tenant-alpha', 'C01600070000102900000', {
    units: 2,
    height: 10,
  });
  const hash2 = computeDedupeHash('tenant-alpha', 'c01600070000102900000', {
    height: 10,
    units: 2,
  });
  const hashDifferentTenant = computeDedupeHash('tenant-beta', 'C01600070000102900000', {
    units: 2,
    height: 10,
  });

  assert.strictEqual(
    hash1,
    hash2,
    'Hash must be case-insensitive for SG26 and key-order independent for proposal'
  );
  assert.notStrictEqual(hash1, hashDifferentTenant, 'Hash must isolate across different tenants');
});

test('3. In-flight de-duplication: Second enqueue returns existing jobId', async () => {
  const store = new MemoryPermitwiseJobStore();
  const deps = { store, autoProcessAsync: false };

  const firstEnqueue = await PermitwiseJobService.enqueueJob(
    {
      tenantId: 'tenant-123',
      userId: 'user-abc',
      sg26: 'C01600070000102900000',
      proposal: { units: 4 },
    },
    deps
  );

  assert.strictEqual(firstEnqueue.status, 'ACCEPTED');
  assert.strictEqual(firstEnqueue.deDuplicated, false);
  assert.ok(firstEnqueue.jobId.startsWith('job-pw-'));

  // Duplicate enqueue with identical tenant and scenario
  const secondEnqueue = await PermitwiseJobService.enqueueJob(
    {
      tenantId: 'tenant-123',
      userId: 'user-xyz',
      sg26: 'C01600070000102900000',
      proposal: { units: 4 },
    },
    deps
  );

  assert.strictEqual(secondEnqueue.status, 'ACCEPTED');
  assert.strictEqual(secondEnqueue.deDuplicated, true);
  assert.strictEqual(
    secondEnqueue.jobId,
    firstEnqueue.jobId,
    'Duplicate request must reuse active jobId'
  );
});

test('4. Force flag bypasses in-flight de-duplication', async () => {
  const store = new MemoryPermitwiseJobStore();
  const deps = { store, autoProcessAsync: false };

  const initialJob = await PermitwiseJobService.enqueueJob(
    {
      tenantId: 'tenant-123',
      userId: 'user-abc',
      sg26: 'C01600070000102900000',
    },
    deps
  );

  const forcedJob = await PermitwiseJobService.enqueueJob(
    {
      tenantId: 'tenant-123',
      userId: 'user-abc',
      sg26: 'C01600070000102900000',
      force: true,
    },
    deps
  );

  assert.strictEqual(forcedJob.deDuplicated, false);
  assert.notStrictEqual(forcedJob.jobId, initialJob.jobId, 'Forced job must create fresh jobId');
});

test('5. Multi-stage execution pipeline and progress telemetry', async () => {
  const store = new MemoryPermitwiseJobStore();
  const deps = { store, autoProcessAsync: false };

  const { jobId } = await PermitwiseJobService.enqueueJob(
    {
      tenantId: 'tenant-123',
      userId: 'user-abc',
      sg26: 'C01600070000102900000',
    },
    deps
  );

  const completedJob = await PermitwiseJobService.executeJobRunner(jobId, deps);

  assert.strictEqual(completedJob.status, 'COMPLETED');
  assert.strictEqual(completedJob.currentStage, 'FINISHED');
  assert.strictEqual(completedJob.stageProgressPercent, 100);
  assert.ok(completedJob.completedAt);
  assert.ok(typeof completedJob.executionDurationMs === 'number');
  assert.ok(completedJob.result);
  assert.strictEqual(completedJob.result.sg26, 'C01600070000102900000');
  assert.strictEqual(completedJob.result.zoning.code, 'SR1');
  assert.strictEqual(completedJob.versionPinned.dmsVersion, CURRENT_PINNED_METADATA.dmsVersion);
});

test('6. Strict tenant confinement: Cross-tenant query returns null (404)', async () => {
  const store = new MemoryPermitwiseJobStore();
  const deps = { store, autoProcessAsync: false };

  const { jobId } = await PermitwiseJobService.enqueueJob(
    {
      tenantId: 'tenant-legit',
      userId: 'user-1',
      sg26: 'C01600070000102900000',
    },
    deps
  );

  // Query as owning tenant
  const legitResult = await PermitwiseJobService.getJobStatus(jobId, 'tenant-legit', deps);
  assert.ok(legitResult);
  assert.strictEqual(legitResult.jobId, jobId);

  // Query as malicious/unauthorized cross-tenant caller
  const crossTenantResult = await PermitwiseJobService.getJobStatus(jobId, 'tenant-attacker', deps);
  assert.strictEqual(
    crossTenantResult,
    null,
    'Cross-tenant access must return null to trigger 404'
  );
});

test('7. Stalled job recovery timeout marks hanging jobs as FAILED', async () => {
  const store = new MemoryPermitwiseJobStore();
  const deps = { store, autoProcessAsync: false };

  const { jobId } = await PermitwiseJobService.enqueueJob(
    {
      tenantId: 'tenant-123',
      userId: 'user-1',
      sg26: 'C01600070000102900000',
    },
    deps
  );

  const job = await store.getJob(jobId);
  assert.ok(job);
  job.status = 'RUNNING';
  // Simulate started 2 minutes ago
  job.startedAt = new Date(Date.now() - 120000).toISOString();
  await store.saveJob(job);

  const recoveredCount = await PermitwiseJobService.recoverStalledJobs(60000, deps);
  assert.strictEqual(recoveredCount, 1);

  const updatedJob = await store.getJob(jobId);
  assert.ok(updatedJob);
  assert.strictEqual(updatedJob.status, 'FAILED');
  assert.strictEqual(updatedJob.error?.code, 'JOB_TIMEOUT');
});

test('8. Express Route Handler: POST /api/permitwise/feasibility/assess', async () => {
  const store = new MemoryPermitwiseJobStore();
  const deps = { store, autoProcessAsync: false };

  // Invalid SG26
  let resStatus = 0;
  let resBody: any = null;
  const mockResInvalid: any = {
    status(code: number) {
      resStatus = code;
      return this;
    },
    json(body: any) {
      resBody = body;
      return this;
    },
  };
  const mockReqInvalid: any = {
    user: { tenantId: 'tenant-test', uid: 'user-test' },
    body: { sg26: 'BAD' },
    headers: {},
    query: {},
  };

  await PermitwiseJobService.handleEnqueueAssessmentJob(mockReqInvalid, mockResInvalid, deps);
  assert.strictEqual(resStatus, 400);
  assert.strictEqual(resBody.code, 'INVALID_SG26');

  // Valid SG26
  const mockResValid: any = {
    status(code: number) {
      resStatus = code;
      return this;
    },
    json(body: any) {
      resBody = body;
      return this;
    },
  };
  const mockReqValid: any = {
    user: { tenantId: 'tenant-test', uid: 'user-test' },
    body: { sg26: 'C01600070000102900000' },
    headers: {},
    query: {},
  };

  await PermitwiseJobService.handleEnqueueAssessmentJob(mockReqValid, mockResValid, deps);
  assert.strictEqual(resStatus, 202);
  assert.strictEqual(resBody.status, 'ACCEPTED');
  assert.ok(resBody.pollUrl);
});

test('9. Express Route Handler: GET /api/permitwise/jobs/:jobId with Retry-After header', async () => {
  const store = new MemoryPermitwiseJobStore();
  const deps = { store, autoProcessAsync: false };

  const { jobId } = await PermitwiseJobService.enqueueJob(
    {
      tenantId: 'tenant-abc',
      userId: 'user-1',
      sg26: 'C01600070000102900000',
    },
    deps
  );

  let resStatus = 0;
  let resHeaders: Record<string, string> = {};
  let resBody: any = null;
  const mockRes: any = {
    setHeader(name: string, value: string) {
      resHeaders[name] = value;
    },
    status(code: number) {
      resStatus = code;
      return this;
    },
    json(body: any) {
      resBody = body;
      return this;
    },
  };

  // 1. Polling a running/queued job
  const mockReqRunning: any = {
    user: { tenantId: 'tenant-abc' },
    params: { jobId },
    headers: {},
  };
  await PermitwiseJobService.handleGetJobStatus(mockReqRunning, mockRes, deps);
  assert.strictEqual(resStatus, 200);
  assert.strictEqual(resHeaders['Retry-After'], '2');
  assert.strictEqual(resBody.retryAfterSeconds, 2);

  // 2. Polling from wrong tenant returns 404
  const mockReqWrongTenant: any = {
    user: { tenantId: 'tenant-other' },
    params: { jobId },
    headers: {},
  };
  await PermitwiseJobService.handleGetJobStatus(mockReqWrongTenant, mockRes, deps);
  assert.strictEqual(resStatus, 404);
  assert.strictEqual(resBody.code, 'JOB_NOT_FOUND');
});
