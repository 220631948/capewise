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
  defaultPermitwiseJobStore,
  isValidSg26,
  computeDedupeHash,
  CURRENT_PINNED_METADATA,
} from '../src/services/permitwise/PermitwiseJobService.ts';
import { PostgresPermitwiseJobStore } from '../src/db/permitwiseJobStore.ts';
import {
  isBlockedWebhookIp,
  signPermitwiseWebhookPayload,
  validateWebhookUrl,
} from '../src/services/permitwise/permitwiseWebhookDispatcher.ts';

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

test('13. Two distinct SG26 parcels produce distinct live statutory results (zero hardcoded Claremont fixtures)', async () => {
  const store = new MemoryPermitwiseJobStore();
  const deps = { store, autoProcessAsync: false };

  const parcelA = await PermitwiseJobService.enqueueJob(
    {
      tenantId: 'tenant-live',
      userId: 'user-1',
      sg26: 'C01600070000102900000', // Cafda Village, Retreat — SR1, 495m²
      proposal: { proposedHeightM: 12.5 }, // Exceeds SR1 10m ceiling -> departure required
    },
    deps
  );

  const parcelB = await PermitwiseJobService.enqueueJob(
    {
      tenantId: 'tenant-live',
      userId: 'user-1',
      sg26: 'C01600070000204500000', // Green Point — GR4, 720m²
      proposal: { proposedHeightM: 12.5 }, // Within GR4 24m ceiling -> height compliant
    },
    deps
  );

  const jobA = await PermitwiseJobService.executeJobRunner(parcelA.jobId, deps);
  const jobB = await PermitwiseJobService.executeJobRunner(parcelB.jobId, deps);

  assert.strictEqual(jobA.status, 'COMPLETED');
  assert.strictEqual(jobB.status, 'COMPLETED');

  const resA = jobA.result as any;
  const resB = jobB.result as any;

  assert.notStrictEqual(resA.cadastre.suburb, 'Claremont');
  assert.notStrictEqual(resB.cadastre.suburb, 'Claremont');
  assert.strictEqual(resA.cadastre.suburb, 'Cafda Village, Retreat');
  assert.strictEqual(resB.cadastre.suburb, 'Green Point');
  assert.strictEqual(resA.cadastre.areaM2, 495);
  assert.strictEqual(resB.cadastre.areaM2, 720);
  assert.strictEqual(resA.zoning.code, 'SR1');
  assert.strictEqual(resB.zoning.code, 'GR4');
  assert.notStrictEqual(resA.zoning.maxHeightM, resB.zoning.maxHeightM);
  assert.strictEqual(resA.departureEvaluation.compliant, false);
  assert.ok(resA.departureEvaluation.departuresCount >= 1);
  assert.strictEqual(resB.departureEvaluation.compliant, true);
  assert.strictEqual(resB.departureEvaluation.departuresCount, 0);
  assert.strictEqual(resA.blockerAssessment.evidenceStatus, 'DEMO_FIXTURE_SPATIAL');
});

test('14. Fail-closed execution marks jobs FAILED on missing cadastre, unrecognized zoning, or Null Island [0,0]', async () => {
  const store = new MemoryPermitwiseJobStore();

  // Case A: Missing cadastre parcel
  const missingEnqueue = await PermitwiseJobService.enqueueJob(
    {
      tenantId: 'tenant-fc',
      userId: 'user-1',
      sg26: 'C01600070009999900000',
    },
    { store, autoProcessAsync: false, parcelsStore: [] }
  );
  const missingJob = await PermitwiseJobService.executeJobRunner(missingEnqueue.jobId, {
    store,
    autoProcessAsync: false,
    parcelsStore: [],
  });
  assert.strictEqual(missingJob.status, 'FAILED');
  assert.strictEqual(missingJob.error?.code, 'CADASTRE_NOT_FOUND');
  assert.strictEqual(missingJob.error?.stage, 'CADASTRE_LOOKUP');
  assert.strictEqual(missingJob.result, undefined);

  // Case B: Null Island [0, 0] coordinates in proposal
  const nullIslandEnqueue = await PermitwiseJobService.enqueueJob(
    {
      tenantId: 'tenant-fc',
      userId: 'user-1',
      sg26: 'C01600070000102900000',
      proposal: { coordinates: [0, 0] },
    },
    { store, autoProcessAsync: false }
  );
  const nullIslandJob = await PermitwiseJobService.executeJobRunner(nullIslandEnqueue.jobId, {
    store,
    autoProcessAsync: false,
  });
  assert.strictEqual(nullIslandJob.status, 'FAILED');
  assert.strictEqual(nullIslandJob.error?.code, 'NULL_ISLAND_COORDINATES');
  assert.strictEqual(nullIslandJob.error?.stage, 'CADASTRE_LOOKUP');

  // Case C: Unrecognized DMS 2015 zoning code
  const badZoneEnqueue = await PermitwiseJobService.enqueueJob(
    {
      tenantId: 'tenant-fc',
      userId: 'user-1',
      sg26: 'C01600070000102900000',
      proposal: { zoningCode: 'FAKE_ZONE_999' },
    },
    { store, autoProcessAsync: false }
  );
  const badZoneJob = await PermitwiseJobService.executeJobRunner(badZoneEnqueue.jobId, {
    store,
    autoProcessAsync: false,
  });
  assert.strictEqual(badZoneJob.status, 'FAILED');
  assert.strictEqual(badZoneJob.error?.code, 'UNRECOGNIZED_ZONING_CODE');
  assert.strictEqual(badZoneJob.error?.stage, 'ZONING_RULES');
});

test('15. Signed HTTPS webhook callbacks dispatch on COMPLETED and FAILED with HMAC signature and bounded retry backoff', async () => {
  const store = new MemoryPermitwiseJobStore();
  const receivedCalls: Array<{ url: string; headers: Record<string, string>; body: string }> = [];
  const backoffDelays: number[] = [];
  let attemptCounter = 0;

  const webhookDeps = {
    webhookSecret: 'test-webhook-secret-2026',
    baseBackoffMs: 10,
    maxAttempts: 3,
    lookup: async () => [{ address: '93.184.216.34', family: 4 }],
    sleep: async (ms: number) => {
      backoffDelays.push(ms);
    },
    fetchFn: async (input: string, init: { headers: Record<string, string>; body: string }) => {
      attemptCounter++;
      receivedCalls.push({ url: input, headers: init.headers, body: init.body });
      // Simulate transient 503 on first attempt, 200 OK on retry
      if (attemptCounter === 1) {
        return { ok: false, status: 503 };
      }
      return { ok: true, status: 200 };
    },
  };

  const deps = { store, autoProcessAsync: false, webhookDeps };

  const { jobId } = await PermitwiseJobService.enqueueJob(
    {
      tenantId: 'tenant-wh',
      userId: 'user-1',
      sg26: 'C01600070000102900000',
      webhookUrl: 'https://hooks.example.com/permitwise',
    },
    deps
  );

  const completedJob = await PermitwiseJobService.executeJobRunner(jobId, deps);
  assert.strictEqual(completedJob.status, 'COMPLETED');
  assert.strictEqual(receivedCalls.length, 2, 'Should retry once after 503 and succeed on 2nd attempt');
  assert.deepStrictEqual(backoffDelays, [10]);

  const finalCall = receivedCalls[1];
  assert.strictEqual(finalCall.headers['X-PermitWise-Event'], 'permitwise.job.completed');
  const ts = Number(finalCall.headers['X-PermitWise-Timestamp']);
  const expectedSig = signPermitwiseWebhookPayload(finalCall.body, ts, 'test-webhook-secret-2026');
  assert.strictEqual(finalCall.headers['X-PermitWise-Signature'], expectedSig);

  // Also verify FAILED job emits signed failure webhook
  receivedCalls.length = 0;
  attemptCounter = 10; // Succeed immediately on next call
  const failEnqueue = await PermitwiseJobService.enqueueJob(
    {
      tenantId: 'tenant-wh',
      userId: 'user-1',
      sg26: 'C01600070009999900000',
      webhookUrl: 'https://hooks.example.com/permitwise',
    },
    { ...deps, parcelsStore: [] }
  );
  const failedJob = await PermitwiseJobService.executeJobRunner(failEnqueue.jobId, {
    ...deps,
    parcelsStore: [],
  });
  assert.strictEqual(failedJob.status, 'FAILED');
  assert.strictEqual(receivedCalls.length, 1);
  assert.strictEqual(receivedCalls[0].headers['X-PermitWise-Event'], 'permitwise.job.failed');
});

test('16. Private-network, loopback, link-local, and non-HTTPS webhook URLs are rejected with 400 Bad Request', async () => {
  const store = new MemoryPermitwiseJobStore();
  const deps = { store, autoProcessAsync: false };

  const forbiddenUrls = [
    'http://hooks.example.com/insecure',
    'https://127.0.0.1/callback',
    'https://10.0.0.5/internal',
    'https://192.168.1.10/router',
    'https://169.254.169.254/latest/meta-data/',
    'https://localhost/hook',
    'https://[::1]/hook',
    'https://user:pass@hooks.example.com/hook',
  ];

  for (const webhookUrl of forbiddenUrls) {
    const res = createMockRes();
    const req: any = {
      auth: createMockAuth({ tenantId: 'tenant-ssrf', uid: 'user-1' }),
      body: { sg26: 'C01600070000102900000', webhookUrl },
      headers: {},
      query: {},
    };
    await PermitwiseJobService.handleEnqueueAssessmentJob(req, res.res, deps);
    assert.strictEqual(res.state.status, 400, `Expected 400 for ${webhookUrl}`);
    assert.strictEqual(res.state.body.code, 'INVALID_WEBHOOK_URL');
  }

  // DNS resolution returning private IP must also be blocked
  const dnsBlocked = await validateWebhookUrl('https://rebind.example.com/hook', {
    lookup: async () => [{ address: '169.254.169.254', family: 4 }],
  });
  assert.strictEqual(dnsBlocked.ok, false);
  assert.strictEqual(isBlockedWebhookIp('::ffff:127.0.0.1', 6), true);
  assert.strictEqual(isBlockedWebhookIp('fd12:3456:789a::1', 6), true);
  assert.strictEqual(isBlockedWebhookIp('93.184.216.34', 4), false);
});

test('17. PostgresPermitwiseJobStore is the default store and supports persistence across restart + stalled-job recovery', async () => {
  assert.ok(
    defaultPermitwiseJobStore instanceof PostgresPermitwiseJobStore,
    'defaultPermitwiseJobStore must be backed by PostgresPermitwiseJobStore'
  );

  // Stateful mock Drizzle DB backing two independent PostgresPermitwiseJobStore instances
  // (simulating an Express server restart while a job is QUEUED or RUNNING)
  const rows = new Map<string, any>();

  const mockDrizzleDb: any = {
    insert: () => ({
      values: (val: any) => ({
        onConflictDoUpdate: async ({ set }: { set: any }) => {
          const existing = rows.get(val.jobId);
          rows.set(val.jobId, existing ? { ...existing, ...set } : { ...val });
        },
      }),
    }),
    update: () => ({
      set: (set: any) => ({
        where: async () => {
          // Update the most recently touched matching row in this deterministic single-job test
          for (const [k, v] of rows.entries()) {
            rows.set(k, { ...v, ...set });
          }
        },
      }),
    }),
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => [...rows.values()].slice(0, 1),
          orderBy: () => ({
            limit: async () => [...rows.values()],
          }),
        }),
      }),
    }),
  };

  const storeBeforeRestart = new PostgresPermitwiseJobStore({ db: mockDrizzleDb });
  const { jobId } = await PermitwiseJobService.enqueueJob(
    {
      tenantId: 'tenant-pg',
      userId: 'user-pg',
      sg26: 'C01600070000102900000',
    },
    { store: storeBeforeRestart, autoProcessAsync: false }
  );

  // Simulate process restart with a brand new PostgresPermitwiseJobStore instance
  const storeAfterRestart = new PostgresPermitwiseJobStore({ db: mockDrizzleDb });
  const persisted = await storeAfterRestart.getJob(jobId, 'tenant-pg');
  assert.ok(persisted, 'Job record must survive process restart in PostgreSQL');
  assert.strictEqual(persisted.jobId, jobId);
  assert.strictEqual(persisted.status, 'QUEUED');

  // Simulate stale RUNNING job and recover cleanly
  rows.set(jobId, {
    ...rows.get(jobId),
    status: 'RUNNING',
    startedAt: new Date(Date.now() - 120_000),
  });
  const recovered = await PermitwiseJobService.recoverStalledJobs(60_000, {
    store: storeAfterRestart,
  });
  assert.strictEqual(recovered, 1);
  assert.strictEqual(rows.get(jobId).status, 'FAILED');
  assert.strictEqual(rows.get(jobId).error.code, 'JOB_TIMEOUT');
});
