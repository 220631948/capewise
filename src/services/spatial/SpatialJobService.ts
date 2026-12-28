/**
 * ============================================================
 * FILE: src/services/spatial/SpatialJobService.ts
 * PURPOSE:
 *   Dedicated, tenant-isolated asynchronous job queue and runner for spatial
 *   buffer and polygon intersection computations. Decouples spatial jobs from
 *   PermitwiseJobService so spatial workloads execute real Turf.js computations
 *   without requiring SG26 cadastral parcel keys.
 *
 * RESPONSIBILITIES:
 *   - Validate EPSG:4326 buffer and intersect payloads before enqueueing
 *   - Enforce tenant-scoped in-flight de-duplication via deterministic canonical hash
 *   - Execute real Turf.js buffer and intersect computations asynchronously
 *   - Retry transient execution failures up to maxRetries
 *   - Recover stalled RUNNING jobs exceeding staleThresholdMs
 *   - Enforce strict tenant confinement on status polling (returns null -> 404)
 *
 * ARCHITECTURE ROLE:
 *   Spatial async job engine consumed by src/server/routes/spatialRoutes.ts
 *   for POST /api/spatial/jobs/buffer, POST /api/spatial/jobs/intersect, and
 *   GET /api/spatial/jobs/:jobId.
 *
 * KEY ELEMENTS:
 *   - SpatialJobOperation, SpatialJobStatus, SpatialJobStage
 *   - SpatialBufferJobPayload, SpatialIntersectJobPayload, SpatialJobPayload
 *   - SpatialJobRecord, EnqueueSpatialJobParams, EnqueueSpatialJobResult
 *   - ISpatialJobStore, MemorySpatialJobStore, defaultSpatialJobStore
 *   - computeSpatialDedupeHash()
 *   - SpatialJobService (enqueueJob, getJobStatus, executeJobRunner, recoverStalledJobs)
 *
 * DEPENDENCIES:
 *   - node:crypto
 *   - ./spatialOperations.ts (computeSpatialBuffer, computeSpatialIntersection,
 *     validateBufferParams, assertValidGeoJsonFeature, spatialProvenance,
 *     SpatialValidationError)
 *
 * DATA FLOW:
 *   Input:
 *     Tenant-scoped buffer or intersect job parameters in EPSG:4326.
 *   Output:
 *     202 Accepted job handle with pollUrl (/api/spatial/jobs/:jobId), and
 *     COMPLETED job records carrying real GeoJSON features and provenance.
 *
 * CHANGE NOTES:
 *   - Modeled on PermitwiseJobService deduplication, retry, and stalled-job
 *     recovery patterns without touching PermitwiseJobService or SG26 rules.
 *   - Canonical JSON serialization sorts object keys recursively so identical
 *     GeoJSON payloads with differing key order deduplicate reliably.
 *   - Namespaces the SHA-256 payload digest with tenantId outside the hash
 *     input to preserve tenant isolation without hashing auth-derived identifiers.
 *
 * AI AGENT NOTES:
 *   - Never relax tenant isolation in getJobStatus: cross-tenant lookups must
 *     return null so the HTTP layer responds with 404.
 *   - Always validate geometry coordinates before enqueueing jobs.
 * ============================================================
 */

import crypto from 'node:crypto';
import {
  SpatialValidationError,
  assertValidGeoJsonFeature,
  computeSpatialBuffer,
  computeSpatialIntersection,
  spatialProvenance,
  validateBufferParams,
  type SpatialProvenance,
} from './spatialOperations.ts';

export type SpatialJobOperation = 'buffer' | 'intersect';

export type SpatialJobStatus = 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELLED';

export type SpatialJobStage = 'QUEUED' | 'VALIDATING' | 'COMPUTING' | 'FINISHED';

export interface SpatialBufferJobPayload {
  operation: 'buffer';
  center: [number, number];
  radiusMeters: number;
  steps?: number;
}

export interface SpatialIntersectJobPayload {
  operation: 'intersect';
  feature1: GeoJSON.Feature;
  feature2: GeoJSON.Feature;
}

export type SpatialJobPayload = SpatialBufferJobPayload | SpatialIntersectJobPayload;

export interface SpatialJobError {
  code: string;
  message: string;
  stage: SpatialJobStage;
  retryable: boolean;
}

export interface SpatialBufferJobResult {
  operation: 'buffer';
  feature: GeoJSON.Feature<GeoJSON.Polygon>;
  center: [number, number];
  radiusMeters: number;
  crs: 'EPSG:4326';
  tenantId: string;
  provenance: SpatialProvenance;
}

export interface SpatialIntersectJobResult {
  operation: 'intersect';
  intersects: boolean;
  feature: GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon> | null;
  crs: 'EPSG:4326';
  tenantId: string;
  provenance: SpatialProvenance;
}

export type SpatialJobResult = SpatialBufferJobResult | SpatialIntersectJobResult;

export interface SpatialJobRecord {
  jobId: string;
  tenantId: string;
  userId: string;
  operation: SpatialJobOperation;
  payload: SpatialJobPayload;
  status: SpatialJobStatus;
  currentStage: SpatialJobStage;
  stageProgressPercent: number;
  createdAt: string;
  startedAt?: string;
  completedAt?: string;
  executionDurationMs?: number;
  retries: number;
  maxRetries: number;
  error?: SpatialJobError;
  result?: SpatialJobResult;
  dedupeHash: string;
}

export interface EnqueueSpatialJobParams {
  tenantId: string;
  userId: string;
  payload: SpatialJobPayload;
  force?: boolean;
}

export interface EnqueueSpatialJobResult {
  status: 'ACCEPTED';
  jobId: string;
  pollUrl: string;
  operation: SpatialJobOperation;
  estimatedDurationMs: number;
  deDuplicated: boolean;
}

export interface ISpatialJobStore {
  saveJob(job: SpatialJobRecord): Promise<void>;
  getJob(jobId: string): Promise<SpatialJobRecord | null>;
  findActiveJobByDedupeHash(dedupeHash: string): Promise<SpatialJobRecord | null>;
  listStalledJobs(staleThresholdMs: number): Promise<SpatialJobRecord[]>;
}

export class MemorySpatialJobStore implements ISpatialJobStore {
  private jobs = new Map<string, SpatialJobRecord>();

  public async saveJob(job: SpatialJobRecord): Promise<void> {
    this.jobs.set(job.jobId, { ...job });
  }

  public async getJob(jobId: string): Promise<SpatialJobRecord | null> {
    const job = this.jobs.get(jobId);
    return job ? { ...job } : null;
  }

  public async findActiveJobByDedupeHash(dedupeHash: string): Promise<SpatialJobRecord | null> {
    for (const job of this.jobs.values()) {
      if (job.dedupeHash === dedupeHash && (job.status === 'QUEUED' || job.status === 'RUNNING')) {
        return { ...job };
      }
    }
    return null;
  }

  public async listStalledJobs(staleThresholdMs: number): Promise<SpatialJobRecord[]> {
    const now = Date.now();
    const stalled: SpatialJobRecord[] = [];
    for (const job of this.jobs.values()) {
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

export const defaultSpatialJobStore = new MemorySpatialJobStore();

export const SPATIAL_STAGE_PROGRESS_MAP: Record<SpatialJobStage, number> = {
  QUEUED: 0,
  VALIDATING: 25,
  COMPUTING: 70,
  FINISHED: 100,
};

function canonicalStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalStringify(item)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys
    .filter((k) => obj[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${canonicalStringify(obj[k])}`)
    .join(',')}}`;
}

export function computeSpatialDedupeHash(tenantId: string, payload: SpatialJobPayload): string {
  const payloadDigest = crypto
    .createHash('sha256')
    .update(`${payload.operation}::${canonicalStringify(payload)}`)
    .digest('hex');
  return `${tenantId}:${payloadDigest}`;
}

function validateAndNormalizePayload(payload: SpatialJobPayload): SpatialJobPayload {
  if (!payload || typeof payload !== 'object') {
    throw new SpatialValidationError('Spatial job payload is required', 400, 'INVALID_PAYLOAD');
  }
  if (payload.operation === 'buffer') {
    const validated = validateBufferParams(payload.center, payload.radiusMeters, payload.steps);
    return {
      operation: 'buffer',
      center: validated.center,
      radiusMeters: validated.radiusMeters,
      steps: validated.steps,
    };
  }
  if (payload.operation === 'intersect') {
    if (!payload.feature1 || !payload.feature1.geometry || !payload.feature2 || !payload.feature2.geometry) {
      throw new SpatialValidationError(
        'Both feature1 and feature2 with geometry are required',
        400,
        'INVALID_FEATURES'
      );
    }
    const feature1 = assertValidGeoJsonFeature(payload.feature1, 'feature1');
    const feature2 = assertValidGeoJsonFeature(payload.feature2, 'feature2');
    return {
      operation: 'intersect',
      feature1,
      feature2,
    };
  }
  throw new SpatialValidationError('Unsupported spatial job operation', 400, 'INVALID_OPERATION');
}

export interface SpatialJobServiceDeps {
  store?: ISpatialJobStore;
  autoProcessAsync?: boolean;
}

export class SpatialJobService {
  /**
   * Enqueue a tenant-isolated spatial buffer or intersect job with in-flight de-duplication.
   */
  public static async enqueueJob(
    params: EnqueueSpatialJobParams,
    deps: SpatialJobServiceDeps = {}
  ): Promise<EnqueueSpatialJobResult> {
    const store = deps.store ?? defaultSpatialJobStore;
    const tenantId = typeof params.tenantId === 'string' ? params.tenantId.trim() : '';
    const userId = typeof params.userId === 'string' ? params.userId.trim() : '';

    if (!tenantId) {
      throw new SpatialValidationError('Tenant context required', 403, 'TENANT_REQUIRED');
    }
    if (!userId) {
      throw new SpatialValidationError('Authentication required', 401, 'UNAUTHENTICATED');
    }

    const normalizedPayload = validateAndNormalizePayload(params.payload);
    const dedupeHash = computeSpatialDedupeHash(tenantId, normalizedPayload);

    if (!params.force) {
      const existingJob = await store.findActiveJobByDedupeHash(dedupeHash);
      if (existingJob) {
        return {
          status: 'ACCEPTED',
          jobId: existingJob.jobId,
          pollUrl: `/api/spatial/jobs/${existingJob.jobId}`,
          operation: existingJob.operation,
          estimatedDurationMs: 250,
          deDuplicated: true,
        };
      }
    }

    const timestamp = Date.now();
    const randomSuffix = crypto.randomBytes(4).toString('hex');
    const jobId = `job-sp-${timestamp}-${randomSuffix}`;

    const newJob: SpatialJobRecord = {
      jobId,
      tenantId,
      userId,
      operation: normalizedPayload.operation,
      payload: normalizedPayload,
      status: 'QUEUED',
      currentStage: 'QUEUED',
      stageProgressPercent: SPATIAL_STAGE_PROGRESS_MAP.QUEUED,
      createdAt: new Date().toISOString(),
      retries: 0,
      maxRetries: 2,
      dedupeHash,
    };

    await store.saveJob(newJob);

    if (deps.autoProcessAsync !== false) {
      setImmediate(() => {
        void SpatialJobService.executeJobRunner(jobId, deps).catch((err) => {
          console.error(`[SpatialJobService] Uncaught execution error in job ${jobId}:`, err);
        });
      });
    }

    return {
      status: 'ACCEPTED',
      jobId,
      pollUrl: `/api/spatial/jobs/${jobId}`,
      operation: normalizedPayload.operation,
      estimatedDurationMs: 250,
      deDuplicated: false,
    };
  }

  /**
   * Poll job status with strict tenant isolation.
   * Returns null if job does not exist OR if callerTenantId does not match.
   */
  public static async getJobStatus(
    jobId: string,
    callerTenantId: string,
    deps: SpatialJobServiceDeps = {}
  ): Promise<SpatialJobRecord | null> {
    const store = deps.store ?? defaultSpatialJobStore;
    const trimmedTenant = typeof callerTenantId === 'string' ? callerTenantId.trim() : '';
    if (!trimmedTenant) {
      return null;
    }

    const job = await store.getJob(jobId);
    if (!job) {
      return null;
    }

    if (job.tenantId !== trimmedTenant) {
      return null;
    }

    return job;
  }

  /**
   * Execute real Turf.js buffer or intersect computation for a queued spatial job.
   */
  public static async executeJobRunner(
    jobId: string,
    deps: SpatialJobServiceDeps = {}
  ): Promise<SpatialJobRecord> {
    const store = deps.store ?? defaultSpatialJobStore;
    const job = await store.getJob(jobId);

    if (!job) {
      throw new Error(`Spatial job ${jobId} not found`);
    }

    if (job.status === 'COMPLETED' || job.status === 'CANCELLED') {
      return job;
    }

    const startTime = Date.now();
    job.status = 'RUNNING';
    job.startedAt = new Date().toISOString();

    while (true) {
      try {
        job.currentStage = 'VALIDATING';
        job.stageProgressPercent = SPATIAL_STAGE_PROGRESS_MAP.VALIDATING;
        await store.saveJob(job);

        const validatedPayload = validateAndNormalizePayload(job.payload);

        // Yield once so event loop remains responsive under concurrent requests
        await new Promise((resolve) => setImmediate(resolve));

        job.currentStage = 'COMPUTING';
        job.stageProgressPercent = SPATIAL_STAGE_PROGRESS_MAP.COMPUTING;
        await store.saveJob(job);

        let result: SpatialJobResult;
        if (validatedPayload.operation === 'buffer') {
          const computed = computeSpatialBuffer(
            validatedPayload.center,
            validatedPayload.radiusMeters,
            validatedPayload.steps
          );
          result = {
            operation: 'buffer',
            feature: computed.feature,
            center: computed.center,
            radiusMeters: computed.radiusMeters,
            crs: 'EPSG:4326',
            tenantId: job.tenantId,
            provenance: spatialProvenance(),
          };
        } else {
          const computed = computeSpatialIntersection(
            validatedPayload.feature1,
            validatedPayload.feature2
          );
          result = {
            operation: 'intersect',
            intersects: computed.intersects,
            feature: computed.feature,
            crs: 'EPSG:4326',
            tenantId: job.tenantId,
            provenance: spatialProvenance(),
          };
        }

        const completedTime = Date.now();
        job.status = 'COMPLETED';
        job.currentStage = 'FINISHED';
        job.stageProgressPercent = SPATIAL_STAGE_PROGRESS_MAP.FINISHED;
        job.completedAt = new Date().toISOString();
        job.executionDurationMs = completedTime - startTime;
        job.result = result;
        job.error = undefined;

        await store.saveJob(job);
        return job;
      } catch (err: unknown) {
        const isClientError = err instanceof SpatialValidationError && err.status < 500;
        if (!isClientError && job.retries < job.maxRetries) {
          job.retries += 1;
          await store.saveJob(job);
          continue;
        }

        const message = err instanceof Error ? err.message : String(err);
        const code = err instanceof SpatialValidationError ? err.code : 'EXECUTION_FAILED';
        job.status = 'FAILED';
        job.error = {
          code,
          message,
          stage: job.currentStage,
          retryable: !isClientError && job.retries < job.maxRetries,
        };
        job.completedAt = new Date().toISOString();
        job.executionDurationMs = Date.now() - startTime;
        await store.saveJob(job);
        return job;
      }
    }
  }

  /**
   * Scans and marks stalled RUNNING jobs (> staleThresholdMs) as FAILED.
   */
  public static async recoverStalledJobs(
    staleThresholdMs = 60000,
    deps: SpatialJobServiceDeps = {}
  ): Promise<number> {
    const store = deps.store ?? defaultSpatialJobStore;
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
}
