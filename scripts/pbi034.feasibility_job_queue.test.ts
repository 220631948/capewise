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
  const hash1 = computeDedupeHash('tenant-alpha', 'C01600070000102900000', { units: 2, height: 10 });
  const hash2 = computeDedupeHash('tenant-alpha', 'c01600070000102900000', { height: 10, units: 2 });
  const hashDifferentTenant = computeDedupeHash('tenant-beta', 'C01600070000102900000', { units: 2, height: 10 });

  assert.strictEqual(hash1, hash2, 'Hash must be case-insensitive for SG26 and key-order independent for proposal');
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
  assert.strictEqual(secondEnqueue.jobId, firstEnqueue.jobId, 'Duplicate request must reuse active jobId');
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
  assert.strictEqual(crossTenantResult, null, 'Cross-tenant access must return null to trigger 404');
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

function createMockAuth(opts: {
  uid?: string | null;
  tokenUid?: string;
  tenantId?: string | null;
  role?: string | null;
  isSuperAdmin?: boolean;
}) {
  const tokenUid = opts.tokenUid ?? opts.uid ?? 'user-test';
  return {
    decodedToken: { uid: tokenUid },
    identity: {
      role: opts.role ?? 'standard_user',
      uid: opts.uid === undefined ? tokenUid : opts.uid,
      email: 'tester@example.com',
      isSuperAdmin: opts.isSuperAdmin ?? false,
      tenantId: opts.tenantId,
    },
  };
}

function createMockRes() {
  const state: { status: number; headers: Record<string, string>; body: any } = {
    status: 0,
    headers: {},
    body: null,
  };
  const res: any = {
    setHeader(name: string, value: string) {
      state.headers[name] = value;
    },
    status(code: number) {
      state.status = code;
      return this;
    },
    json(body: any) {
      state.body = body;
      return this;
    },
  };
  return { res, state };
}

test('8. Express Route Handler: POST /api/permitwise/feasibility/assess', async () => {
  const store = new MemoryPermitwiseJobStore();
  const deps = { store, autoProcessAsync: false };

  // Invalid SG26
  const invalidRes = createMockRes();
  const mockReqInvalid: any = {
    auth: createMockAuth({ tenantId: 'tenant-test', uid: 'user-test' }),
    body: { sg26: 'BAD' },
    headers: {},
    query: {},
  };

  await PermitwiseJobService.handleEnqueueAssessmentJob(mockReqInvalid, invalidRes.res, deps);
  assert.strictEqual(invalidRes.state.status, 400);
  assert.strictEqual(invalidRes.state.body.code, 'INVALID_SG26');

  // Valid SG26 with fallback from identity.uid === null to decodedToken.uid
  const validRes = createMockRes();
  const mockReqValid: any = {
    auth: createMockAuth({ tenantId: 'tenant-test', uid: null, tokenUid: 'token-user-test' }),
    body: { sg26: 'C01600070000102900000' },
    headers: {},
    query: {},
  };

  await PermitwiseJobService.handleEnqueueAssessmentJob(mockReqValid, validRes.res, deps);
  assert.strictEqual(validRes.state.status, 202);
  assert.strictEqual(validRes.state.body.status, 'ACCEPTED');
  assert.ok(validRes.state.body.pollUrl);

  const savedJob = await store.getJob(validRes.state.body.jobId);
  assert.ok(savedJob);
  assert.strictEqual(savedJob.tenantId, 'tenant-test');
  assert.strictEqual(savedJob.userId, 'token-user-test');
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

  // 1. Polling a running/queued job
  const runningRes = createMockRes();
  const mockReqRunning: any = {
    auth: createMockAuth({ tenantId: 'tenant-abc', uid: 'user-1' }),
    params: { jobId },
    headers: {},
  };
  await PermitwiseJobService.handleGetJobStatus(mockReqRunning, runningRes.res, deps);
  assert.strictEqual(runningRes.state.status, 200);
  assert.strictEqual(runningRes.state.headers['Retry-After'], '2');
  assert.strictEqual(runningRes.state.body.retryAfterSeconds, 2);

  // 2. Polling from wrong tenant returns 404
  const wrongTenantRes = createMockRes();
  const mockReqWrongTenant: any = {
    auth: createMockAuth({ tenantId: 'tenant-other', uid: 'user-2' }),
    params: { jobId },
    headers: {},
  };
  await PermitwiseJobService.handleGetJobStatus(mockReqWrongTenant, wrongTenantRes.res, deps);
  assert.strictEqual(wrongTenantRes.state.status, 404);
  assert.strictEqual(wrongTenantRes.state.body.code, 'JOB_NOT_FOUND');
});

test('10. Spoofed X-Tenant-Id header cannot read or deduplicate another tenant job', async () => {
  const store = new MemoryPermitwiseJobStore();
  const deps = { store, autoProcessAsync: false };

  // Victim enqueues a job under verified tenant-victim
  const victimEnqueueRes = createMockRes();
  const victimEnqueueReq: any = {
    auth: createMockAuth({ tenantId: 'tenant-victim', uid: 'victim-user' }),
    body: { sg26: 'C01600070000102900000', proposal: { scenario: 'victim-marker' } },
    headers: { 'x-tenant-id': 'tenant-victim' },
    query: {},
  };
  await PermitwiseJobService.handleEnqueueAssessmentJob(victimEnqueueReq, victimEnqueueRes.res, deps);
  assert.strictEqual(victimEnqueueRes.state.status, 202);
  const victimJobId = victimEnqueueRes.state.body.jobId;

  // Attacker attempts to poll victim's job with spoofed X-Tenant-Id header and fake req.user
  const spoofPollRes = createMockRes();
  const spoofPollReq: any = {
    auth: createMockAuth({ tenantId: 'tenant-attacker', uid: 'attacker-user' }),
    user: { tenantId: 'tenant-victim', uid: 'victim-user' },
    params: { jobId: victimJobId },
    headers: { 'x-tenant-id': 'tenant-victim' },
  };
  await PermitwiseJobService.handleGetJobStatus(spoofPollReq, spoofPollRes.res, deps);
  assert.strictEqual(spoofPollRes.state.status, 404);
  assert.strictEqual(spoofPollRes.state.body.code, 'JOB_NOT_FOUND');

  // Attacker attempts to deduplicate against victim's in-flight job using spoofed X-Tenant-Id header
  const spoofEnqueueRes = createMockRes();
  const spoofEnqueueReq: any = {
    auth: createMockAuth({ tenantId: 'tenant-attacker', uid: 'attacker-user' }),
    user: { tenantId: 'tenant-victim', uid: 'victim-user' },
    body: { sg26: 'C01600070000102900000', proposal: { scenario: 'victim-marker' } },
    headers: { 'x-tenant-id': 'tenant-victim' },
    query: {},
  };
  await PermitwiseJobService.handleEnqueueAssessmentJob(spoofEnqueueReq, spoofEnqueueRes.res, deps);
  assert.strictEqual(spoofEnqueueRes.state.status, 202);
  assert.strictEqual(spoofEnqueueRes.state.body.deDuplicated, false);
  assert.notStrictEqual(spoofEnqueueRes.state.body.jobId, victimJobId);

  const attackerJob = await store.getJob(spoofEnqueueRes.state.body.jobId);
  assert.ok(attackerJob);
  assert.strictEqual(attackerJob.tenantId, 'tenant-attacker');
  assert.strictEqual(attackerJob.userId, 'attacker-user');
});

test('11. Missing or blank verified tenantId returns HTTP 403 TENANT_REQUIRED', async () => {
  const store = new MemoryPermitwiseJobStore();
  const deps = { store, autoProcessAsync: false };

  for (const tenantId of [undefined, null, '', '   ']) {
    const enqueueRes = createMockRes();
    const enqueueReq: any = {
      auth: createMockAuth({ tenantId, uid: 'user-no-tenant' }),
      body: { sg26: 'C01600070000102900000' },
      headers: { 'x-tenant-id': 'tenant-spoofed' },
      query: {},
    };
    await PermitwiseJobService.handleEnqueueAssessmentJob(enqueueReq, enqueueRes.res, deps);
    assert.strictEqual(enqueueRes.state.status, 403);
    assert.deepStrictEqual(enqueueRes.state.body, {
      error: 'Tenant context required',
      code: 'TENANT_REQUIRED',
    });

    const pollRes = createMockRes();
    const pollReq: any = {
      auth: createMockAuth({ tenantId, uid: 'user-no-tenant' }),
      params: { jobId: 'job-pw-123' },
      headers: { 'x-tenant-id': 'tenant-spoofed' },
    };
    await PermitwiseJobService.handleGetJobStatus(pollReq, pollRes.res, deps);
    assert.strictEqual(pollRes.state.status, 403);
    assert.deepStrictEqual(pollRes.state.body, {
      error: 'Tenant context required',
      code: 'TENANT_REQUIRED',
    });
  }
});

test('12. Missing req.auth returns HTTP 401 UNAUTHENTICATED', async () => {
  const store = new MemoryPermitwiseJobStore();
  const deps = { store, autoProcessAsync: false };

  const enqueueRes = createMockRes();
  const enqueueReq: any = {
    body: { sg26: 'C01600070000102900000' },
    headers: { 'x-tenant-id': 'tenant-spoofed' },
    query: {},
  };
  await PermitwiseJobService.handleEnqueueAssessmentJob(enqueueReq, enqueueRes.res, deps);
  assert.strictEqual(enqueueRes.state.status, 401);
  assert.deepStrictEqual(enqueueRes.state.body, {
    error: 'Authentication required',
    code: 'UNAUTHENTICATED',
  });

  const pollRes = createMockRes();
  const pollReq: any = {
    params: { jobId: 'job-pw-123' },
    headers: { 'x-tenant-id': 'tenant-spoofed' },
  };
  await PermitwiseJobService.handleGetJobStatus(pollReq, pollRes.res, deps);
  assert.strictEqual(pollRes.state.status, 401);
  assert.deepStrictEqual(pollRes.state.body, {
    error: 'Authentication required',
    code: 'UNAUTHENTICATED',
  });
});

test('13. Production mode fails closed with HTTP 501 NOT_IMPLEMENTED and never returns Claremont SR1 stub', async () => {
  const prevNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    const store = new MemoryPermitwiseJobStore();
    const deps = { store, autoProcessAsync: false };

    const res = createMockRes();
    const req: any = {
      auth: createMockAuth({ tenantId: 'tenant-prod', uid: 'user-prod' }),
      body: { sg26: 'C01600070000102900000' },
      headers: {},
      query: {},
    };
    await PermitwiseJobService.handleEnqueueAssessmentJob(req, res.res, deps);
    assert.strictEqual(res.state.status, 501);
    assert.strictEqual(res.state.body.code, 'NOT_IMPLEMENTED');
    assert.strictEqual(store.size, 0, 'Production 501 must not enqueue any stub job');

    // Defense in depth: even if executeJobRunner is invoked directly in production,
    // it must never emit hardcoded Claremont SR1 output.
    const enqueued = await PermitwiseJobService.enqueueJob(
      {
        tenantId: 'tenant-prod',
        userId: 'user-prod',
        sg26: 'C01600070000102900000',
      },
      deps
    );
    const executed = await PermitwiseJobService.executeJobRunner(enqueued.jobId, deps);
    assert.strictEqual(executed.status, 'FAILED');
    assert.strictEqual(executed.error?.code, 'NOT_IMPLEMENTED');
    assert.strictEqual(executed.result, undefined);
  } finally {
    if (prevNodeEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = prevNodeEnv;
    }
  }
});

test('14. MemoryPermitwiseJobStore enforces maxEntries cap with LRU eviction', async () => {
  const store = new MemoryPermitwiseJobStore({ maxEntries: 3, ttlMs: 60_000 });
  const deps = { store, autoProcessAsync: false };

  const j1 = await PermitwiseJobService.enqueueJob(
    { tenantId: 't1', userId: 'u1', sg26: 'C01600070000102900001', force: true },
    deps
  );
  const j2 = await PermitwiseJobService.enqueueJob(
    { tenantId: 't1', userId: 'u1', sg26: 'C01600070000102900002', force: true },
    deps
  );
  const j3 = await PermitwiseJobService.enqueueJob(
    { tenantId: 't1', userId: 'u1', sg26: 'C01600070000102900003', force: true },
    deps
  );

  // Touch j1 so j2 becomes least-recently-used.
  assert.ok(await store.getJob(j1.jobId));

  const j4 = await PermitwiseJobService.enqueueJob(
    { tenantId: 't1', userId: 'u1', sg26: 'C01600070000102900004', force: true },
    deps
  );

  assert.strictEqual(store.size, 3, 'Store size must never exceed maxEntries');
  assert.strictEqual(await store.getJob(j2.jobId), null, 'Least-recently-used job j2 must be evicted');
  assert.ok(await store.getJob(j1.jobId), 'Recently accessed job j1 must remain');
  assert.ok(await store.getJob(j3.jobId), 'Recent job j3 must remain');
  assert.ok(await store.getJob(j4.jobId), 'Newly inserted job j4 must remain');
});

test('15. MemoryPermitwiseJobStore evicts expired entries after TTL', async () => {
  const store = new MemoryPermitwiseJobStore({ maxEntries: 10, ttlMs: 25 });
  const deps = { store, autoProcessAsync: false };

  const { jobId } = await PermitwiseJobService.enqueueJob(
    { tenantId: 't1', userId: 'u1', sg26: 'C01600070000102900000' },
    deps
  );
  assert.strictEqual(store.size, 1);

  await new Promise((resolve) => setTimeout(resolve, 40));

  assert.strictEqual(await store.getJob(jobId), null, 'Expired job must return null');
  assert.strictEqual(store.size, 0, 'Expired job must be pruned from store');
});

test('16. PermitwiseJobService HTTP 500 handlers redact internal error messages in production', async () => {
  const prevNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    const failingStore: any = {
      saveJob: async () => {
        throw new Error('SECRET_DB_HOST_10.0.0.42:5432 connection refused');
      },
      getJob: async () => {
        throw new Error('SECRET_DB_HOST_10.0.0.42:5432 connection refused');
      },
      findActiveJobByDedupeHash: async () => {
        throw new Error('SECRET_DB_HOST_10.0.0.42:5432 connection refused');
      },
      listStalledJobs: async () => [],
    };

    const statusRes = createMockRes();
    const statusReq: any = {
      auth: createMockAuth({ tenantId: 'tenant-prod', uid: 'user-prod' }),
      params: { jobId: 'job-pw-123' },
      headers: {},
    };
    await PermitwiseJobService.handleGetJobStatus(statusReq, statusRes.res, { store: failingStore });
    assert.strictEqual(statusRes.state.status, 500);
    assert.strictEqual(statusRes.state.body.code, 'JOB_STATUS_ERROR');
    assert.ok(
      !String(statusRes.state.body.error).includes('SECRET_DB_HOST'),
      'Production 500 response must redact raw internal error message'
    );

    const enqueueRes = createMockRes();
    const enqueueReq: any = {
      get auth() {
        throw new Error('SECRET_INTERNAL_AUTH_DRIVER_ERROR');
      },
      body: { sg26: 'C01600070000102900000' },
      headers: {},
      query: {},
    };
    await PermitwiseJobService.handleEnqueueAssessmentJob(enqueueReq, enqueueRes.res, { store: failingStore });
    assert.strictEqual(enqueueRes.state.status, 500);
    assert.strictEqual(enqueueRes.state.body.code, 'JOB_ENQUEUE_ERROR');
    assert.ok(
      !String(enqueueRes.state.body.error).includes('SECRET_INTERNAL_AUTH_DRIVER_ERROR'),
      'Production 500 enqueue error response must redact raw internal error message'
    );
  } finally {
    if (prevNodeEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = prevNodeEnv;
    }
  }
});
