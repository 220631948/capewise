/**
 * ============================================================
 * FILE: src/services/permitwise/PermitwiseJobService.ts
 * PURPOSE:
 *   Asynchronous job queue, in-flight de-duplication, durable persistence,
 *   real Turf.js spatial & PermitWise feasibility execution, stall recovery,
 *   and status polling service (PBI-034 / FEAT-PERM-001 / ADR-0018).
 *
 * ARCHITECTURE ROLE:
 *   - Manages asynchronous job dispatch:
 *     - POST /api/permitwise/feasibility/assess -> 202 Accepted
 *     - POST /api/spatial/jobs/buffer -> 202 Accepted
 *     - POST /api/spatial/jobs/intersect -> 202 Accepted
 *   - Serves status polling: GET /api/permitwise/jobs/:jobId -> 200 OK with Retry-After: 2
 *   - Enforces in-flight de-duplication via deterministic hash(tenantId, key, proposal)
 *   - Strict tenant isolation: Returns 404 Not Found on cross-tenant polling attempts
 *   - Persists job records in Firestore (with TTL) in production, and bounded LRU+TTL
 *     in-memory storage in local development and unit tests
 *
 * CHANGE NOTES:
 *   - 2026-10-31: Authored for PBI-034 under QDR-101..107 and QDR-109.
 *   - 2026-12-27: Added jobType ('feasibility' | 'spatial_buffer' | 'spatial_intersect'),
 *     real Turf.js buffer/intersect dispatch, real parcel/DMS feasibility evaluation,
 *     FirestorePermitwiseJobStore with TTL, bounded LRU+TTL MemoryPermitwiseJobStore,
 *     periodic stall recovery sweeper, and production 500 error redaction via sendSafeError.
 * ============================================================
 */

import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import booleanIntersects from '@turf/boolean-intersects';
import intersect from '@turf/intersect';
import { featureCollection } from '@turf/helpers';
import { isValidSg26, normalizeSg26 } from './sg26';
import { getDmsZoningRules } from './dms2015RulesMatrix';
import { StatutoryHardBlockerService, type SpatialBlockerContext, type ProposalContext } from './StatutoryHardBlockerService';
import { DepartureDeltaService, type ProposedBuildingEnvelope } from './DepartureDeltaService';
import { findParcelInStore, type PermitwiseParcelRecord } from './permitwiseRouteHelpers';
import { CADASTRE_PARCELS_STORE } from '../../source_connectors/cctOpenDataClient';
import { getBufferPolygon } from '../spatialAnalysisBus';
import { sendSafeError } from '../../server/http/sendSafeError';
import type { AuthedRequest } from '../../server/authGuard';

export { isValidSg26 };

export type PermitwiseJobType = 'feasibility' | 'spatial_buffer' | 'spatial_intersect';

export type PermitwiseJobStatus = 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELLED';

export type PermitwiseJobStage =
  | 'QUEUED'
  | 'CADASTRE_LOOKUP'
  | 'ZONING_RULES'
  | 'STATUTORY_BLOCKERS'
  | 'DEPARTURE_EVAL'
  | 'SYNTHESIS'
  | 'SPATIAL_COMPUTATION'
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
  jobType: PermitwiseJobType;
  jobKey: string;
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
  jobType?: PermitwiseJobType;
  jobKey?: string;
  sg26?: string;
  proposal?: Record<string, unknown>;
  webhookUrl?: string;
  force?: boolean;
}

export interface EnqueueJobResult {
  status: 'ACCEPTED';
  jobId: string;
  jobType: PermitwiseJobType;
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

const SPATIAL_JOB_KEY_REGEX = /^spatial-(?:buffer|intersect)-[a-f0-9]{16,64}$/i;

export function isValidSpatialJobKey(key: string | undefined | null): boolean {
  if (typeof key !== 'string') return false;
  return SPATIAL_JOB_KEY_REGEX.test(key.trim());
}

export interface MemoryPermitwiseJobStoreOptions {
  /** Maximum number of job records retained before LRU eviction. Defaults to 1000. */
  maxEntries?: number;
  /** Time-to-live for job records in milliseconds. Defaults to 24 hours. */
  ttlMs?: number;
  /** Optional clock override for deterministic unit tests. */
  now?: () => number;
}

interface MemoryJobEntry {
  record: PermitwiseJobRecord;
  expiresAt: number;
}

const DEFAULT_MEMORY_MAX_ENTRIES = 1000;
const DEFAULT_MEMORY_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

export class MemoryPermitwiseJobStore implements IPermitwiseJobStore {
  private readonly jobs = new Map<string, MemoryJobEntry>();
  private readonly maxEntries: number;
  private readonly ttlMs: number;
  private readonly now: () => number;

  constructor(options: MemoryPermitwiseJobStoreOptions = {}) {
    this.maxEntries =
      typeof options.maxEntries === 'number' && options.maxEntries > 0
        ? Math.floor(options.maxEntries)
        : DEFAULT_MEMORY_MAX_ENTRIES;
    this.ttlMs =
      typeof options.ttlMs === 'number' && options.ttlMs > 0
        ? options.ttlMs
        : DEFAULT_MEMORY_TTL_MS;
    this.now = options.now ?? (() => Date.now());
  }

  private pruneExpired(currentTime: number): void {
    for (const [id, entry] of this.jobs.entries()) {
      if (currentTime >= entry.expiresAt) {
        this.jobs.delete(id);
      }
    }
  }

  private evictIfNeeded(): void {
    while (this.jobs.size > this.maxEntries) {
      const oldestKey = this.jobs.keys().next().value;
      if (oldestKey === undefined) break;
      this.jobs.delete(oldestKey);
    }
  }

  public async saveJob(job: PermitwiseJobRecord): Promise<void> {
    const currentTime = this.now();
    this.pruneExpired(currentTime);
    // Delete first so re-insertion refreshes LRU recency order
    this.jobs.delete(job.jobId);
    this.jobs.set(job.jobId, {
      record: { ...job },
      expiresAt: currentTime + this.ttlMs,
    });
    this.evictIfNeeded();
  }

  public async getJob(jobId: string): Promise<PermitwiseJobRecord | null> {
    const entry = this.jobs.get(jobId);
    if (!entry) return null;
    const currentTime = this.now();
    if (currentTime >= entry.expiresAt) {
      this.jobs.delete(jobId);
      return null;
    }
    // Refresh LRU recency on access
    this.jobs.delete(jobId);
    this.jobs.set(jobId, entry);
    return { ...entry.record };
  }

  public async findActiveJobByDedupeHash(dedupeHash: string): Promise<PermitwiseJobRecord | null> {
    const currentTime = this.now();
    for (const [id, entry] of this.jobs.entries()) {
      if (currentTime >= entry.expiresAt) {
        this.jobs.delete(id);
        continue;
      }
      const { record } = entry;
      if (record.dedupeHash === dedupeHash && (record.status === 'QUEUED' || record.status === 'RUNNING')) {
        return { ...record };
      }
    }
    return null;
  }

  public async listStalledJobs(staleThresholdMs: number): Promise<PermitwiseJobRecord[]> {
    const currentTime = this.now();
    const stalled: PermitwiseJobRecord[] = [];
    for (const [id, entry] of this.jobs.entries()) {
      if (currentTime >= entry.expiresAt) {
        this.jobs.delete(id);
        continue;
      }
      const { record } = entry;
      if (record.status === 'RUNNING' && record.startedAt) {
        const startedTime = new Date(record.startedAt).getTime();
        if (currentTime - startedTime > staleThresholdMs) {
          stalled.push({ ...record });
        }
      }
    }
    return stalled;
  }

  public size(): number {
    this.pruneExpired(this.now());
    return this.jobs.size;
  }

  public clear(): void {
    this.jobs.clear();
  }
}

export interface FirestoreJobDocumentSnapshot {
  exists: boolean;
  data(): Record<string, unknown> | undefined;
}

export interface FirestoreJobQuerySnapshot {
  docs: Array<{ id: string; data(): Record<string, unknown> }>;
}

export interface FirestoreJobQuery {
  where(field: string, op: string, value: unknown): FirestoreJobQuery;
  limit(n: number): FirestoreJobQuery;
  get(): Promise<FirestoreJobQuerySnapshot>;
}

export interface FirestoreJobCollectionRef extends FirestoreJobQuery {
  doc(id: string): {
    set(data: Record<string, unknown>): Promise<unknown>;
    get(): Promise<FirestoreJobDocumentSnapshot>;
  };
}

export interface FirestoreJobClient {
  collection(name: string): FirestoreJobCollectionRef;
}

export interface FirestorePermitwiseJobStoreOptions {
  /** Firestore collection name. Defaults to 'permitwiseJobs'. */
  collectionName?: string;
  /** Document TTL in milliseconds. Defaults to 7 days. */
  ttlMs?: number;
  /** Optional clock override for deterministic unit tests. */
  now?: () => number;
}

const DEFAULT_FIRESTORE_COLLECTION = 'permitwiseJobs';
const DEFAULT_FIRESTORE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

function stripUndefinedDeep(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefinedDeep(item));
  }
  if (value !== null && typeof value === 'object' && !(value instanceof Date)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefinedDeep(v);
      }
    }
    return out;
  }
  return value;
}

function parseExpiresAtMs(data: Record<string, unknown>): number | null {
  if (typeof data.expiresAtMs === 'number' && Number.isFinite(data.expiresAtMs)) {
    return data.expiresAtMs;
  }
  const raw = data.expiresAt;
  if (raw instanceof Date) {
    return raw.getTime();
  }
  if (raw && typeof raw === 'object' && 'toMillis' in raw && typeof (raw as { toMillis?: unknown }).toMillis === 'function') {
    return (raw as { toMillis: () => number }).toMillis();
  }
  if (typeof raw === 'string') {
    const parsed = Date.parse(raw);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function hydrateJobRecord(data: Record<string, unknown>): PermitwiseJobRecord {
  const { expiresAt: _expiresAt, expiresAtMs: _expiresAtMs, ...rest } = data;
  const record = rest as unknown as PermitwiseJobRecord;
  return {
    ...record,
    jobType: record.jobType ?? 'feasibility',
    jobKey: record.jobKey ?? record.sg26,
  };
}

export class FirestorePermitwiseJobStore implements IPermitwiseJobStore {
  private readonly collectionName: string;
  private readonly ttlMs: number;
  private readonly now: () => number;

  constructor(
    private readonly db: FirestoreJobClient,
    options: FirestorePermitwiseJobStoreOptions = {}
  ) {
    this.collectionName = options.collectionName ?? DEFAULT_FIRESTORE_COLLECTION;
    this.ttlMs =
      typeof options.ttlMs === 'number' && options.ttlMs > 0
        ? options.ttlMs
        : DEFAULT_FIRESTORE_TTL_MS;
    this.now = options.now ?? (() => Date.now());
  }

  private collection(): FirestoreJobCollectionRef {
    return this.db.collection(this.collectionName);
  }

  public async saveJob(job: PermitwiseJobRecord): Promise<void> {
    const expiresAtMs = this.now() + this.ttlMs;
    const payload = stripUndefinedDeep({
      ...job,
      expiresAt: new Date(expiresAtMs),
      expiresAtMs,
    }) as Record<string, unknown>;
    await this.collection().doc(job.jobId).set(payload);
  }

  public async getJob(jobId: string): Promise<PermitwiseJobRecord | null> {
    const snap = await this.collection().doc(jobId).get();
    if (!snap.exists) return null;
    const data = snap.data();
    if (!data) return null;
    const expiresAtMs = parseExpiresAtMs(data);
    if (expiresAtMs !== null && this.now() >= expiresAtMs) {
      return null;
    }
    return hydrateJobRecord(data);
  }

  public async findActiveJobByDedupeHash(dedupeHash: string): Promise<PermitwiseJobRecord | null> {
    const currentTime = this.now();
    const snap = await this.collection()
      .where('dedupeHash', '==', dedupeHash)
      .limit(10)
      .get();

    for (const doc of snap.docs) {
      const data = doc.data();
      const expiresAtMs = parseExpiresAtMs(data);
      if (expiresAtMs !== null && currentTime >= expiresAtMs) continue;
      const record = hydrateJobRecord(data);
      if (record.status === 'QUEUED' || record.status === 'RUNNING') {
        return record;
      }
    }
    return null;
  }

  public async listStalledJobs(staleThresholdMs: number): Promise<PermitwiseJobRecord[]> {
    const currentTime = this.now();
    const snap = await this.collection()
      .where('status', '==', 'RUNNING')
      .limit(100)
      .get();

    const stalled: PermitwiseJobRecord[] = [];
    for (const doc of snap.docs) {
      const data = doc.data();
      const expiresAtMs = parseExpiresAtMs(data);
      if (expiresAtMs !== null && currentTime >= expiresAtMs) continue;
      const record = hydrateJobRecord(data);
      if (record.startedAt) {
        const startedTime = new Date(record.startedAt).getTime();
        if (currentTime - startedTime > staleThresholdMs) {
          stalled.push(record);
        }
      }
    }
    return stalled;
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
  SPATIAL_COMPUTATION: 60,
  FINISHED: 100,
};

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`;
}

export function computeDedupeHash(
  tenantId: string,
  sg26OrKey: string,
  proposal?: Record<string, unknown>,
  jobType: PermitwiseJobType = 'feasibility'
): string {
  if (jobType === 'feasibility') {
    const normalizedSg26 = normalizeSg26(sg26OrKey);
    const normalizedProposal = proposal ? JSON.stringify(proposal, Object.keys(proposal).sort()) : '{}';
    const payloadDigest = crypto
      .createHash('sha256')
      .update(`${normalizedSg26}::${normalizedProposal}`)
      .digest('hex');
    return `${tenantId}:${payloadDigest}`;
  }
  const normalizedKey = sg26OrKey.trim().toLowerCase();
  const normalizedProposal = proposal ? stableStringify(proposal) : '{}';
  const payloadDigest = crypto
    .createHash('sha256')
    .update(`${jobType}::${normalizedKey}::${normalizedProposal}`)
    .digest('hex');
  return `${tenantId}:${payloadDigest}`;
}

export interface PermitwiseJobServiceDeps {
  store?: IPermitwiseJobStore;
  autoProcessAsync?: boolean;
  parcelsStore?: readonly PermitwiseParcelRecord[];
  resolveParcel?: (sg26: string) => Promise<PermitwiseParcelRecord | null>;
}

export interface StalledJobSweeperOptions {
  intervalMs?: number;
  staleThresholdMs?: number;
  getDeps?: () => PermitwiseJobServiceDeps;
  onRecovered?: (count: number) => void;
  onError?: (err: unknown) => void;
}

export interface StalledJobSweeperHandle {
  stop: () => void;
}

function buildSpatialProvenance(): Record<string, unknown> {
  return {
    source: 'capewise-spatial-engine',
    provider: 'capewise',
    retrievedAt: new Date().toISOString(),
    crs: 'EPSG:4326',
    confidence: 1.0,
    limitation:
      'Deterministic Turf.js buffer/intersection; metric buffer projects EPSG:4326 -> EPSG:3857 then reprojects. Results are advisory, not statutory.',
  };
}

class JobExecutionError extends Error {
  public readonly code: string;
  public readonly retryable: boolean;

  constructor(code: string, message: string, retryable: boolean) {
    super(message);
    this.name = 'JobExecutionError';
    this.code = code;
    this.retryable = retryable;
  }
}

export class PermitwiseJobService {
  /**
   * Enqueue a feasibility or spatial background job with in-flight de-duplication.
   */
  public static async enqueueJob(
    params: EnqueueJobParams,
    deps: PermitwiseJobServiceDeps = {}
  ): Promise<EnqueueJobResult> {
    const store = deps.store ?? defaultPermitwiseJobStore;
    const { tenantId, userId, proposal, webhookUrl, force } = params;
    const jobType: PermitwiseJobType = params.jobType ?? 'feasibility';

    let canonicalKey: string;
    let canonicalSg26: string;

    if (jobType === 'feasibility') {
      const rawSg26 = params.sg26 ?? '';
      if (!isValidSg26(rawSg26)) {
        throw new Error('INVALID_SG26: Must be a valid 18-26 character Surveyor-General code');
      }
      canonicalSg26 = normalizeSg26(rawSg26);
      canonicalKey = canonicalSg26;
    } else {
      const rawKey = params.jobKey ?? params.sg26 ?? '';
      if (!isValidSpatialJobKey(rawKey)) {
        throw new Error(
          `INVALID_SPATIAL_JOB_KEY: Must match spatial-(buffer|intersect)-<hex> for ${jobType} jobs`
        );
      }
      canonicalKey = rawKey.trim().toLowerCase();
      canonicalSg26 = canonicalKey;
    }

    const dedupeHash = computeDedupeHash(tenantId, canonicalKey, proposal, jobType);

    // 1. In-flight de-duplication check
    if (!force) {
      const existingJob = await store.findActiveJobByDedupeHash(dedupeHash);
      if (existingJob) {
        return {
          status: 'ACCEPTED',
          jobId: existingJob.jobId,
          jobType: existingJob.jobType ?? jobType,
          pollUrl: `/api/permitwise/jobs/${existingJob.jobId}`,
          estimatedDurationMs: jobType === 'feasibility' ? 3500 : 1200,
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
      jobType,
      jobKey: canonicalKey,
      sg26: canonicalSg26,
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
      jobType,
      pollUrl: `/api/permitwise/jobs/${jobId}`,
      estimatedDurationMs: jobType === 'feasibility' ? 3500 : 1200,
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

  private static async executeSpatialBuffer(
    job: PermitwiseJobRecord,
    store: IPermitwiseJobStore
  ): Promise<Record<string, unknown>> {
    job.currentStage = 'SPATIAL_COMPUTATION';
    job.stageProgressPercent = STAGE_PROGRESS_MAP.SPATIAL_COMPUTATION;
    await store.saveJob(job);

    const proposal = job.proposal ?? {};
    const center = proposal.center;
    const radiusMeters = Number(proposal.radiusMeters);
    const steps = proposal.steps !== undefined ? Number(proposal.steps) : 64;

    if (
      !Array.isArray(center) ||
      center.length !== 2 ||
      typeof center[0] !== 'number' ||
      typeof center[1] !== 'number' ||
      !Number.isFinite(center[0]) ||
      !Number.isFinite(center[1])
    ) {
      throw new JobExecutionError('INVALID_COORDINATES', 'Buffer job requires a valid [lng, lat] center', false);
    }
    if (!Number.isFinite(radiusMeters) || radiusMeters <= 0 || radiusMeters > 50000) {
      throw new JobExecutionError('INVALID_RADIUS', 'Buffer job requires 0 < radiusMeters <= 50000', false);
    }

    const bufferFeature = getBufferPolygon([center[0], center[1]], radiusMeters, {
      steps: Number.isFinite(steps) && steps >= 8 ? Math.min(256, Math.round(steps)) : 64,
      units: 'meters',
    });

    if (!bufferFeature) {
      throw new JobExecutionError('BUFFER_FAILED', 'Turf.js buffer generation returned empty geometry', false);
    }

    return {
      operation: 'buffer',
      feature: bufferFeature,
      center: [center[0], center[1]],
      radiusMeters,
      steps: Number.isFinite(steps) && steps >= 8 ? Math.min(256, Math.round(steps)) : 64,
      crs: 'EPSG:4326',
      tenantId: job.tenantId,
      provenance: buildSpatialProvenance(),
    };
  }

  private static async executeSpatialIntersect(
    job: PermitwiseJobRecord,
    store: IPermitwiseJobStore
  ): Promise<Record<string, unknown>> {
    job.currentStage = 'SPATIAL_COMPUTATION';
    job.stageProgressPercent = STAGE_PROGRESS_MAP.SPATIAL_COMPUTATION;
    await store.saveJob(job);

    const proposal = job.proposal ?? {};
    const feature1 = proposal.feature1 as GeoJSON.Feature | undefined;
    const feature2 = proposal.feature2 as GeoJSON.Feature | undefined;

    if (!feature1?.geometry || !feature2?.geometry) {
      throw new JobExecutionError(
        'INVALID_FEATURES',
        'Intersect job requires both feature1 and feature2 with valid GeoJSON geometry',
        false
      );
    }

    const intersects = booleanIntersects(feature1, feature2);
    let resultFeature: GeoJSON.Feature | null = null;
    if (intersects) {
      try {
        const isPoly = (g: GeoJSON.Geometry): boolean =>
          g.type === 'Polygon' || g.type === 'MultiPolygon';
        if (isPoly(feature1.geometry) && isPoly(feature2.geometry)) {
          resultFeature = intersect(
            featureCollection([
              feature1 as GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>,
              feature2 as GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>,
            ])
          );
        }
      } catch {
        // Degenerate or non-polygonal overlap: preserve boolean intersects = true with null geometry
        resultFeature = null;
      }
    }

    return {
      operation: 'intersect',
      intersects,
      feature: resultFeature,
      crs: 'EPSG:4326',
      tenantId: job.tenantId,
      provenance: buildSpatialProvenance(),
    };
  }

  private static async executeFeasibilityPipeline(
    job: PermitwiseJobRecord,
    store: IPermitwiseJobStore,
    deps: PermitwiseJobServiceDeps
  ): Promise<Record<string, unknown>> {
    // Stage 1: CADASTRE_LOOKUP
    job.currentStage = 'CADASTRE_LOOKUP';
    job.stageProgressPercent = STAGE_PROGRESS_MAP.CADASTRE_LOOKUP;
    await store.saveJob(job);

    const parcelsStore = deps.parcelsStore ?? (CADASTRE_PARCELS_STORE as unknown as PermitwiseParcelRecord[]);
    let parcel: PermitwiseParcelRecord | null = null;
    if (deps.resolveParcel) {
      parcel = await deps.resolveParcel(job.sg26);
    }
    if (!parcel) {
      parcel = findParcelInStore(parcelsStore, job.sg26, 'legacyErfFallback') ?? null;
    }

    const proposal = job.proposal ?? {};
    const explicitZoning =
      typeof proposal.zoningCode === 'string' && proposal.zoningCode.trim().length > 0
        ? proposal.zoningCode.trim().toUpperCase()
        : null;
    const parcelZoning =
      parcel && typeof parcel.zoningCode === 'string' && parcel.zoningCode.trim().length > 0
        ? parcel.zoningCode.trim().toUpperCase()
        : null;
    const resolvedZoningCode = explicitZoning ?? parcelZoning;

    if (!resolvedZoningCode) {
      throw new JobExecutionError(
        'MISSING_PARCEL_FACTS',
        `Parcel ${job.sg26} was not found in the cadastre store and no zoningCode was provided in proposal.`,
        false
      );
    }

    // Stage 2: ZONING_RULES
    job.currentStage = 'ZONING_RULES';
    job.stageProgressPercent = STAGE_PROGRESS_MAP.ZONING_RULES;
    await store.saveJob(job);

    const dmsRules = getDmsZoningRules(resolvedZoningCode);

    // Stage 3: STATUTORY_BLOCKERS
    job.currentStage = 'STATUTORY_BLOCKERS';
    job.stageProgressPercent = STAGE_PROGRESS_MAP.STATUTORY_BLOCKERS;
    await store.saveJob(job);

    const spatialContext: SpatialBlockerContext = {
      isHeritageProtected: Boolean(parcel?.heritageOverlay ?? proposal.isHeritageProtected),
      isHeritageGrade1Or2: Boolean(proposal.isHeritageGrade1Or2),
      isCoastalSetbackZone: Boolean(parcel?.coastalSetback ?? proposal.isCoastalSetbackZone),
      isFloodLineHazard: Boolean(parcel?.floodZone ?? proposal.isFloodLineHazard),
      hasRoadReservation: Boolean(proposal.hasRoadReservation),
    };
    const proposalContext: ProposalContext = {
      additionalUnits: typeof proposal.units === 'number' ? proposal.units : undefined,
      isDemolitionOrAlteration: Boolean(proposal.isDemolitionOrAlteration),
    };
    const blockerResult = StatutoryHardBlockerService.evaluate(
      job.sg26,
      spatialContext,
      proposalContext
    );

    // Stage 4: DEPARTURE_EVAL
    job.currentStage = 'DEPARTURE_EVAL';
    job.stageProgressPercent = STAGE_PROGRESS_MAP.DEPARTURE_EVAL;
    await store.saveJob(job);

    const envelope: ProposedBuildingEnvelope = {
      proposedHeightM:
        typeof proposal.proposedHeightM === 'number'
          ? proposal.proposedHeightM
          : typeof proposal.height === 'number'
            ? proposal.height
            : (dmsRules.maxHeightM ?? 10),
      proposedFloorFactor:
        typeof proposal.proposedFloorFactor === 'number'
          ? proposal.proposedFloorFactor
          : (dmsRules.maxFloorFactor ?? 1.0),
      proposedCoveragePct:
        typeof proposal.proposedCoveragePct === 'number'
          ? proposal.proposedCoveragePct
          : (dmsRules.maxCoveragePct ?? 60),
      proposedStreetSetbackM:
        typeof proposal.proposedStreetSetbackM === 'number'
          ? proposal.proposedStreetSetbackM
          : (dmsRules.streetSetbackM ?? 3.5),
      proposedCommonSetbackM:
        typeof proposal.proposedCommonSetbackM === 'number'
          ? proposal.proposedCommonSetbackM
          : (dmsRules.commonSetbackM ?? 3.0),
      expectedUnits: typeof proposal.units === 'number' ? proposal.units : undefined,
    };

    const parcelAreaSqm =
      typeof parcel?.extentM2 === 'number' && Number.isFinite(parcel.extentM2)
        ? parcel.extentM2
        : typeof proposal.areaM2 === 'number' && Number.isFinite(proposal.areaM2)
          ? proposal.areaM2
          : null;

    const departureEval = DepartureDeltaService.evaluateDepartures(
      job.sg26,
      resolvedZoningCode,
      envelope,
      {
        areaSqm: parcelAreaSqm ?? undefined,
        isHeritage: spatialContext.isHeritageProtected,
        isHeritageGrade1Or2: spatialContext.isHeritageGrade1Or2,
        isCoastalSetbackZone: spatialContext.isCoastalSetbackZone,
        is100YrFloodline: spatialContext.isFloodLineHazard,
        isRoadWideningReserve: spatialContext.hasRoadReservation,
      }
    );

    // Stage 5: SYNTHESIS
    job.currentStage = 'SYNTHESIS';
    job.stageProgressPercent = STAGE_PROGRESS_MAP.SYNTHESIS;
    await store.saveJob(job);

    const erfNumber =
      parcel?.erfNumber !== undefined && parcel.erfNumber !== null
        ? String(parcel.erfNumber)
        : job.sg26.slice(-8).replace(/^0+/, '');
    const suburb =
      typeof parcel?.suburb === 'string' && parcel.suburb.trim().length > 0
        ? parcel.suburb
        : typeof proposal.suburb === 'string' && proposal.suburb.trim().length > 0
          ? proposal.suburb
          : null;

    return {
      sg26: job.sg26,
      tenantId: job.tenantId,
      cadastre: {
        sg26: job.sg26,
        erfNumber,
        suburb,
        address: typeof parcel?.address === 'string' ? parcel.address : null,
        areaM2: parcelAreaSqm,
        parcelSource: parcel ? 'cadastre_store' : 'proposal_override',
      },
      zoning: {
        code: dmsRules.code,
        name: dmsRules.name,
        primaryRights: dmsRules.primaryUses.map((u) => u.useName),
        floorFactor: dmsRules.maxFloorFactor ?? null,
        maxHeightM: dmsRules.maxHeightM ?? null,
      },
      blockerAssessment: {
        verdict: blockerResult.verdict,
        hasFatalBlocker: blockerResult.hasFatalBlocker,
        scoreCap: blockerResult.scoreCap,
        findings: blockerResult.findings,
      },
      departureEvaluation: {
        compliant: departureEval.departuresRequiredCount === 0,
        departuresCount: departureEval.departuresRequiredCount,
        effectiveRiskScore: departureEval.effectiveRiskScore,
        approvalPathway: departureEval.approvalPathway,
        deltas: departureEval.deltas,
      },
      statutoryProvenance: job.versionPinned,
    };
  }

  /**
   * Execute the real geoprocessing or feasibility pipeline for a queued job.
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

    const startTime = Date.now();
    job.status = 'RUNNING';
    job.startedAt = new Date().toISOString();
    await store.saveJob(job);

    const jobType: PermitwiseJobType = job.jobType ?? 'feasibility';

    try {
      let result: Record<string, unknown>;
      if (jobType === 'spatial_buffer') {
        result = await PermitwiseJobService.executeSpatialBuffer(job, store);
      } else if (jobType === 'spatial_intersect') {
        result = await PermitwiseJobService.executeSpatialIntersect(job, store);
      } else {
        result = await PermitwiseJobService.executeFeasibilityPipeline(job, store, deps);
      }

      const completedTime = Date.now();
      job.status = 'COMPLETED';
      job.currentStage = 'FINISHED';
      job.stageProgressPercent = 100;
      job.completedAt = new Date().toISOString();
      job.executionDurationMs = completedTime - startTime;
      job.result = result;

      await store.saveJob(job);
      return job;
    } catch (err: unknown) {
      const isJobErr = err instanceof JobExecutionError;
      const message = err instanceof Error ? err.message : String(err);
      job.status = 'FAILED';
      job.error = {
        code: isJobErr ? err.code : 'EXECUTION_FAILED',
        message,
        stage: job.currentStage,
        retryable: isJobErr ? err.retryable : job.retries < job.maxRetries,
      };
      job.completedAt = new Date().toISOString();
      job.executionDurationMs = Date.now() - startTime;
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

  /**
   * Schedules periodic recovery of stalled RUNNING jobs and returns a stop() cleanup handle.
   */
  public static startStalledJobSweeper(
    options: StalledJobSweeperOptions = {}
  ): StalledJobSweeperHandle {
    const intervalMs = options.intervalMs ?? 30_000;
    const staleThresholdMs = options.staleThresholdMs ?? 60_000;
    const getDeps = options.getDeps ?? (() => ({}));

    const timer = setInterval(() => {
      void PermitwiseJobService.recoverStalledJobs(staleThresholdMs, getDeps())
        .then((count) => {
          if (count > 0 && options.onRecovered) {
            options.onRecovered(count);
          }
        })
        .catch((err: unknown) => {
          if (options.onError) {
            options.onError(err);
          } else {
            console.warn('[PermitwiseJobService] Stalled job recovery sweep failed:', err);
          }
        });
    }, intervalMs);

    if (typeof timer.unref === 'function') {
      timer.unref();
    }

    let stopped = false;
    return {
      stop: () => {
        if (!stopped) {
          stopped = true;
          clearInterval(timer);
        }
      },
    };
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
          jobType: 'feasibility',
          sg26,
          proposal,
          webhookUrl,
          force: Boolean(force || req.query.force === 'true'),
        },
        deps
      );

      res.status(202).json(result);
    } catch (err: unknown) {
      sendSafeError(res, err, {
        status: 500,
        code: 'JOB_ENQUEUE_ERROR',
        message: 'Failed to enqueue assessment job.',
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
          jobType: job.jobType ?? 'feasibility',
          status: job.status,
          currentStage: job.currentStage,
          stageProgressPercent: job.stageProgressPercent,
          sg26: job.sg26,
          jobKey: job.jobKey ?? job.sg26,
          startedAt: job.startedAt,
          retryAfterSeconds: 2,
        });
        return;
      }

      // COMPLETED or FAILED
      res.status(200).json({
        jobId: job.jobId,
        jobType: job.jobType ?? 'feasibility',
        status: job.status,
        currentStage: job.currentStage,
        stageProgressPercent: job.stageProgressPercent,
        completedAt: job.completedAt,
        executionDurationMs: job.executionDurationMs,
        result: job.result,
        error: job.error,
      });
    } catch (err: unknown) {
      sendSafeError(res, err, {
        status: 500,
        code: 'JOB_STATUS_ERROR',
        message: 'Failed to fetch job status.',
      });
    }
  }
}
