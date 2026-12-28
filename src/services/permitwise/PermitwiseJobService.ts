/**
 * ============================================================
 * FILE: src/services/permitwise/PermitwiseJobService.ts
 * PURPOSE:
 *   Asynchronous job queue, in-flight de-duplication, and status polling service
 *   for PermitWise feasibility evaluations (PBI-034 / FEAT-PERM-001 / ADR-0018).
 *   Prevents HTTP 504 gateway timeouts on complex multi-layer GIS spatial calculations.
 *
 * ARCHITECTURE ROLE:
 *   - Manages asynchronous job dispatch: POST /api/permitwise/feasibility/assess -> 202 Accepted
 *   - Serves status polling: GET /api/permitwise/jobs/:jobId -> 200 OK with Retry-After: 2
 *   - Enforces in-flight de-duplication via deterministic hash(tenantId, sg26, scenarioHash)
 *   - Strict tenant isolation: Returns 404 Not Found on cross-tenant polling attempts
 *   - Multi-stage progress tracking: CADASTRE_LOOKUP -> ZONING_RULES -> STATUTORY_BLOCKERS -> DEPARTURE_EVAL -> SYNTHESIS
 *
 * CHANGE NOTES:
 *   - 2026-10-31: Authored for PBI-034 under QDR-101..107 and QDR-109.
 *   - Delegates SG26 validation and normalization to ./sg26 (18-26 alphanumeric canonical rule).
 * ============================================================
 */

import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import { isValidSg26, normalizeSg26 } from './sg26';
import type { AuthedRequest } from '../../server/authGuard';
import { safeErrorMessage } from '../../server/http/sendSafeError';

export { isValidSg26 };

export type PermitwiseJobStatus = 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELLED';

export type PermitwiseJobStage =
  | 'QUEUED'
  | 'CADASTRE_LOOKUP'
  | 'ZONING_RULES'
  | 'STATUTORY_BLOCKERS'
  | 'DEPARTURE_EVAL'
  | 'SYNTHESIS'
  | 'FINISHED';

export interface VersionPinnedMetadata {
  dmsVersion: string;
  cadastreEpoch: string;
  statutorySchemeDate: string;
}

export interface PermitwiseJobError {
  code: string;
  message: string;
  stage: PermitwiseJobStage;
  retryable: boolean;
}

export interface PermitwiseJobRecord {
  jobId: string;
  tenantId: string;
  userId: string;
  sg26: string;
  status: PermitwiseJobStatus;
  currentStage: PermitwiseJobStage;
  stageProgressPercent: number;
  proposal?: Record<string, unknown>;
  webhookUrl?: string;
  createdAt: string;
  startedAt?: string;
  completedAt?: string;
  executionDurationMs?: number;
  retries: number;
  maxRetries: number;
  error?: PermitwiseJobError;
  result?: Record<string, unknown>;
  versionPinned: VersionPinnedMetadata;
  dedupeHash: string;
}

export interface EnqueueJobParams {
  tenantId: string;
  userId: string;
  sg26: string;
  proposal?: Record<string, unknown>;
  webhookUrl?: string;
  force?: boolean;
}

export interface EnqueueJobResult {
  status: 'ACCEPTED';
  jobId: string;
  pollUrl: string;
  estimatedDurationMs: number;
  deDuplicated: boolean;
  versionPinned: VersionPinnedMetadata;
}

export interface IPermitwiseJobStore {
  saveJob(job: PermitwiseJobRecord): Promise<void>;
  getJob(jobId: string): Promise<PermitwiseJobRecord | null>;
  findActiveJobByDedupeHash(dedupeHash: string): Promise<PermitwiseJobRecord | null>;
  listStalledJobs(staleThresholdMs: number): Promise<PermitwiseJobRecord[]>;
}

export interface MemoryPermitwiseJobStoreOptions {
  maxEntries?: number;
  ttlMs?: number;
}

export const DEFAULT_MAX_JOB_STORE_ENTRIES = 500;
export const DEFAULT_JOB_STORE_TTL_MS = 60 * 60 * 1000; // 1 hour

interface StoredJobEntry {
  record: PermitwiseJobRecord;
  expiresAt: number;
}

export class MemoryPermitwiseJobStore implements IPermitwiseJobStore {
  private jobs = new Map<string, StoredJobEntry>();
  private readonly maxEntries: number;
  private readonly ttlMs: number;

  constructor(options: MemoryPermitwiseJobStoreOptions = {}) {
    this.maxEntries = Math.max(1, options.maxEntries ?? DEFAULT_MAX_JOB_STORE_ENTRIES);
    this.ttlMs = Math.max(1, options.ttlMs ?? DEFAULT_JOB_STORE_TTL_MS);
  }

  private pruneExpired(now = Date.now()): void {
    for (const [jobId, entry] of this.jobs.entries()) {
      if (entry.expiresAt <= now) {
        this.jobs.delete(jobId);
      }
    }
  }

  public get size(): number {
    this.pruneExpired();
    return this.jobs.size;
  }

  public async saveJob(job: PermitwiseJobRecord): Promise<void> {
    const now = Date.now();
    this.pruneExpired(now);
    // Delete first so re-insertion refreshes LRU recency order.
    if (this.jobs.has(job.jobId)) {
      this.jobs.delete(job.jobId);
    }
    this.jobs.set(job.jobId, {
      record: { ...job },
      expiresAt: now + this.ttlMs,
    });
    while (this.jobs.size > this.maxEntries) {
      const oldestKey = this.jobs.keys().next().value;
      if (oldestKey === undefined) break;
      this.jobs.delete(oldestKey);
    }
  }

  public async getJob(jobId: string): Promise<PermitwiseJobRecord | null> {
    const entry = this.jobs.get(jobId);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
      this.jobs.delete(jobId);
      return null;
    }
    // Refresh LRU recency on read.
    this.jobs.delete(jobId);
    this.jobs.set(jobId, entry);
    return { ...entry.record };
  }

  public async findActiveJobByDedupeHash(dedupeHash: string): Promise<PermitwiseJobRecord | null> {
    this.pruneExpired();
    for (const entry of this.jobs.values()) {
      const job = entry.record;
      if (job.dedupeHash === dedupeHash && (job.status === 'QUEUED' || job.status === 'RUNNING')) {
        return { ...job };
      }
    }
    return null;
  }

  public async listStalledJobs(staleThresholdMs: number): Promise<PermitwiseJobRecord[]> {
    const now = Date.now();
    this.pruneExpired(now);
    const stalled: PermitwiseJobRecord[] = [];
    for (const entry of this.jobs.values()) {
      const job = entry.record;
      if (job.status === 'RUNNING' && job.startedAt) {
        const startedTime = new Date(job.startedAt).getTime();
        if (now - startedTime > staleThresholdMs) {
          stalled.push({ ...job });
        }
      }
    }
    return stalled;
  }

  public clear(): void {
    this.jobs.clear();
  }
}

export const defaultPermitwiseJobStore = new MemoryPermitwiseJobStore();

export const CURRENT_PINNED_METADATA: VersionPinnedMetadata = {
  dmsVersion: 'DMS 2015 v2.4 (2026-03)',
  cadastreEpoch: '2026-10-01',
  statutorySchemeDate: '2026-03-01T00:00:00.000Z',
};

export const STAGE_PROGRESS_MAP: Record<PermitwiseJobStage, number> = {
  QUEUED: 0,
  CADASTRE_LOOKUP: 20,
  ZONING_RULES: 40,
  STATUTORY_BLOCKERS: 60,
  DEPARTURE_EVAL: 80,
  SYNTHESIS: 95,
  FINISHED: 100,
};

export function computeDedupeHash(tenantId: string, sg26: string, proposal?: Record<string, unknown>): string {
  const normalizedSg26 = normalizeSg26(sg26);
  const normalizedProposal = proposal ? JSON.stringify(proposal, Object.keys(proposal).sort()) : '{}';
  return crypto
    .createHash('sha256')
    .update(`${tenantId}::${normalizedSg26}::${normalizedProposal}`)
    .digest('hex');
}

export interface PermitwiseJobServiceDeps {
  store?: IPermitwiseJobStore;
  autoProcessAsync?: boolean;
}

export class PermitwiseJobService {
  /**
   * Enqueue a feasibility assessment background job with in-flight de-duplication.
   */
  public static async enqueueJob(
    params: EnqueueJobParams,
    deps: PermitwiseJobServiceDeps = {}
  ): Promise<EnqueueJobResult> {
    const store = deps.store ?? defaultPermitwiseJobStore;
    const { tenantId, userId, sg26, proposal, webhookUrl, force } = params;

    if (!isValidSg26(sg26)) {
      throw new Error('INVALID_SG26: Must be a valid 18-26 character Surveyor-General code');
    }

    const dedupeHash = computeDedupeHash(tenantId, sg26, proposal);

    // 1. In-flight de-duplication check
    if (!force) {
      const existingJob = await store.findActiveJobByDedupeHash(dedupeHash);
      if (existingJob) {
        return {
          status: 'ACCEPTED',
          jobId: existingJob.jobId,
          pollUrl: `/api/permitwise/jobs/${existingJob.jobId}`,
          estimatedDurationMs: 3500,
          deDuplicated: true,
          versionPinned: existingJob.versionPinned,
        };
      }
    }

    // 2. Create new job record
    const timestamp = Date.now();
    const randomSuffix = crypto.randomBytes(4).toString('hex');
    const jobId = `job-pw-${timestamp}-${randomSuffix}`;

    const newJob: PermitwiseJobRecord = {
      jobId,
      tenantId,
      userId,
      sg26: sg26.trim().toUpperCase(),
      status: 'QUEUED',
      currentStage: 'QUEUED',
      stageProgressPercent: 0,
      proposal,
      webhookUrl,
      createdAt: new Date().toISOString(),
      retries: 0,
      maxRetries: 2,
      versionPinned: CURRENT_PINNED_METADATA,
      dedupeHash,
    };

    await store.saveJob(newJob);

    // 3. Trigger async worker if enabled
    if (deps.autoProcessAsync !== false) {
      setImmediate(() => {
        void PermitwiseJobService.executeJobRunner(jobId, deps).catch((err) => {
          console.error(`[PermitwiseJobService] Uncaught execution error in job ${jobId}:`, err);
        });
      });
    }

    return {
      status: 'ACCEPTED',
      jobId,
      pollUrl: `/api/permitwise/jobs/${jobId}`,
      estimatedDurationMs: 3500,
      deDuplicated: false,
      versionPinned: CURRENT_PINNED_METADATA,
    };
  }

  /**
   * Poll job status with strict tenant confinement.
   * Returns null if job does not exist OR if caller tenantId does not match.
   */
  public static async getJobStatus(
    jobId: string,
    callerTenantId: string,
    deps: PermitwiseJobServiceDeps = {}
  ): Promise<PermitwiseJobRecord | null> {
    const store = deps.store ?? defaultPermitwiseJobStore;
    const job = await store.getJob(jobId);

    if (!job) {
      return null;
    }

    // Strict cross-tenant isolation: Never confirm existence across tenants
    if (job.tenantId !== callerTenantId) {
      return null;
    }

    return job;
  }

  /**
   * Execute the multi-stage geoprocessing pipeline for a job.
   */
  public static async executeJobRunner(
    jobId: string,
    deps: PermitwiseJobServiceDeps = {}
  ): Promise<PermitwiseJobRecord> {
    const store = deps.store ?? defaultPermitwiseJobStore;
    const job = await store.getJob(jobId);

    if (!job) {
      throw new Error(`Job ${jobId} not found`);
    }

    if (job.status === 'COMPLETED' || job.status === 'CANCELLED') {
      return job;
    }

    if (process.env.NODE_ENV === 'production') {
      job.status = 'FAILED';
      job.error = {
        code: 'NOT_IMPLEMENTED',
        message: 'Asynchronous PermitWise feasibility execution is not enabled in production.',
        stage: job.currentStage,
        retryable: false,
      };
      job.completedAt = new Date().toISOString();
      await store.saveJob(job);
      return job;
    }

    const startTime = Date.now();
    job.status = 'RUNNING';
    job.startedAt = new Date().toISOString();

    const stages: PermitwiseJobStage[] = [
      'CADASTRE_LOOKUP',
      'ZONING_RULES',
      'STATUTORY_BLOCKERS',
      'DEPARTURE_EVAL',
      'SYNTHESIS',
    ];

    try {
      for (const stage of stages) {
        job.currentStage = stage;
        job.stageProgressPercent = STAGE_PROGRESS_MAP[stage];
        await store.saveJob(job);

        // Simulated asynchronous geoprocessing slice (fast in tests, yields loop)
        await new Promise((resolve) => setTimeout(resolve, 5));
      }

      // Finalize job
      const completedTime = Date.now();
      job.status = 'COMPLETED';
      job.currentStage = 'FINISHED';
      job.stageProgressPercent = 100;
      job.completedAt = new Date().toISOString();
      job.executionDurationMs = completedTime - startTime;

      // Construct synthesized feasibility payload
      job.result = {
        sg26: job.sg26,
        tenantId: job.tenantId,
        cadastre: {
          sg26: job.sg26,
          erfNumber: job.sg26.slice(-8).replace(/^0+/, ''),
          suburb: 'Claremont',
          areaM2: 850,
        },
        zoning: {
          code: 'SR1',
          name: 'Single Residential 1',
          primaryRights: ['Dwelling house', 'Second dwelling'],
          floorFactor: 1.0,
          maxHeightM: 10.0,
        },
        blockerAssessment: {
          verdict: 'NO_IDENTIFIED_BLOCKERS_ADVISORY',
          hasFatalBlocker: false,
          scoreCap: null,
          findings: [],
        },
        departureEvaluation: {
          compliant: true,
          departuresCount: 0,
          effectiveRiskScore: 12,
        },
        statutoryProvenance: job.versionPinned,
      };

      await store.saveJob(job);
      return job;
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      job.status = 'FAILED';
      job.error = {
        code: 'EXECUTION_FAILED',
        message,
        stage: job.currentStage,
        retryable: job.retries < job.maxRetries,
      };
      job.completedAt = new Date().toISOString();
      await store.saveJob(job);
      return job;
    }
  }

  /**
   * Scans and marks stalled RUNNING jobs (> staleThresholdMs) as FAILED.
   */
  public static async recoverStalledJobs(
    staleThresholdMs = 60000,
    deps: PermitwiseJobServiceDeps = {}
  ): Promise<number> {
    const store = deps.store ?? defaultPermitwiseJobStore;
    const stalled = await store.listStalledJobs(staleThresholdMs);

    for (const job of stalled) {
      job.status = 'FAILED';
      job.error = {
        code: 'JOB_TIMEOUT',
        message: `Execution timed out after exceeding ${staleThresholdMs}ms`,
        stage: job.currentStage,
        retryable: true,
      };
      job.completedAt = new Date().toISOString();
      await store.saveJob(job);
    }

    return stalled.length;
  }

  private static resolveVerifiedAuth(
    req: Request,
    options: { requireUserId?: boolean } = {}
  ):
    | { ok: true; tenantId: string; userId: string }
    | { ok: false; status: 401 | 403; error: string; code: 'UNAUTHENTICATED' | 'TENANT_REQUIRED' } {
    const auth = (req as Partial<AuthedRequest>).auth;
    if (!auth) {
      return {
        ok: false,
        status: 401,
        error: 'Authentication required',
        code: 'UNAUTHENTICATED',
      };
    }

    const identityUid = typeof auth.identity?.uid === 'string' ? auth.identity.uid.trim() : '';
    const tokenUid = typeof auth.decodedToken?.uid === 'string' ? auth.decodedToken.uid.trim() : '';
    const userId = identityUid || tokenUid;

    if (options.requireUserId && !userId) {
      return {
        ok: false,
        status: 401,
        error: 'Authentication required',
        code: 'UNAUTHENTICATED',
      };
    }

    const rawTenantId = auth.identity?.tenantId;
    const tenantId = typeof rawTenantId === 'string' ? rawTenantId.trim() : '';
    if (!tenantId) {
      return {
        ok: false,
        status: 403,
        error: 'Tenant context required',
        code: 'TENANT_REQUIRED',
      };
    }

    return { ok: true, tenantId, userId };
  }

  /**
   * Express Route Handler: POST /api/permitwise/feasibility/assess
   */
  public static async handleEnqueueAssessmentJob(
    req: Request,
    res: Response,
    deps: PermitwiseJobServiceDeps = {}
  ): Promise<void> {
    try {
      const authResult = PermitwiseJobService.resolveVerifiedAuth(req, { requireUserId: true });
      if ('error' in authResult) {
        res.status(authResult.status).json({
          error: authResult.error,
          code: authResult.code,
        });
        return;
      }
      const { tenantId, userId } = authResult;

      if (process.env.NODE_ENV === 'production') {
        res.status(501).json({
          error: 'Asynchronous PermitWise feasibility assessment jobs are not implemented in production.',
          code: 'NOT_IMPLEMENTED',
        });
        return;
      }

      const { sg26, proposal, webhookUrl, force } = (req.body ?? {}) as {
        sg26?: string;
        proposal?: Record<string, unknown>;
        webhookUrl?: string;
        force?: boolean;
      };

      if (!sg26 || !isValidSg26(sg26)) {
        res.status(400).json({
          error: 'Missing or invalid SG26 cadastral code (18-26 characters required)',
          code: 'INVALID_SG26',
        });
        return;
      }

      const result = await PermitwiseJobService.enqueueJob(
        {
          tenantId,
          userId,
          sg26,
          proposal,
          webhookUrl,
          force: Boolean(force || req.query.force === 'true'),
        },
        deps
      );

      res.status(202).json(result);
    } catch (err: unknown) {
      res.status(500).json({
        error: safeErrorMessage(err, { status: 500, message: 'Failed to enqueue assessment job.' }),
        code: 'JOB_ENQUEUE_ERROR',
      });
    }
  }

  /**
   * Express Route Handler: GET /api/permitwise/jobs/:jobId
   */
  public static async handleGetJobStatus(
    req: Request,
    res: Response,
    deps: PermitwiseJobServiceDeps = {}
  ): Promise<void> {
    try {
      const authResult = PermitwiseJobService.resolveVerifiedAuth(req);
      if ('error' in authResult) {
        res.status(authResult.status).json({
          error: authResult.error,
          code: authResult.code,
        });
        return;
      }
      const callerTenantId = authResult.tenantId;
      const rawJobId = req.params.jobId;
      const jobId = (Array.isArray(rawJobId) ? rawJobId[0] : rawJobId)?.trim();

      if (!jobId) {
        res.status(400).json({
          error: 'Job ID parameter required',
          code: 'MISSING_JOB_ID',
        });
        return;
      }

      const job = await PermitwiseJobService.getJobStatus(jobId, callerTenantId, deps);

      if (!job) {
        // Return 404 on non-existent or cross-tenant query
        res.status(404).json({
          error: 'Job not found or access denied for this tenant',
          code: 'JOB_NOT_FOUND',
        });
        return;
      }

      if (job.status === 'RUNNING' || job.status === 'QUEUED') {
        res.setHeader('Retry-After', '2');
        res.status(200).json({
          jobId: job.jobId,
          status: job.status,
          currentStage: job.currentStage,
          stageProgressPercent: job.stageProgressPercent,
          sg26: job.sg26,
          startedAt: job.startedAt,
          retryAfterSeconds: 2,
        });
        return;
      }

      // COMPLETED or FAILED
      res.status(200).json({
        jobId: job.jobId,
        status: job.status,
        currentStage: job.currentStage,
        stageProgressPercent: job.stageProgressPercent,
        completedAt: job.completedAt,
        executionDurationMs: job.executionDurationMs,
        result: job.result,
        error: job.error,
      });
    } catch (err: unknown) {
      res.status(500).json({
        error: safeErrorMessage(err, { status: 500, message: 'Failed to fetch job status.' }),
        code: 'JOB_STATUS_ERROR',
      });
    }
  }
}
