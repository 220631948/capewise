/**
 * ============================================================
 * FILE: src/services/permitwise/PermitwiseJobService.ts
 * PURPOSE:
 *   Asynchronous job queue, in-flight de-duplication, live statutory
 *   evaluation pipeline, superseding seal minting, signed webhook
 *   delivery, and status polling service for PermitWise feasibility
 *   evaluations (PBI-034 / PBI-035 / FEAT-PERM-001 / ADR-0018).
 *
 * ARCHITECTURE ROLE:
 *   - Manages asynchronous job dispatch: POST /api/permitwise/feasibility/assess -> 202 Accepted
 *   - Serves status polling: GET /api/permitwise/jobs/:jobId -> 200 OK with Retry-After: 2
 *   - Persists job state in PostgreSQL via Drizzle ORM (`PostgresPermitwiseJobStore`)
 *   - Enforces in-flight de-duplication via deterministic hash(tenantId, sg26, scenarioHash)
 *   - Strict tenant isolation: Returns 404 Not Found on cross-tenant polling attempts
 *   - Multi-stage live pipeline: CADASTRE_LOOKUP -> ZONING_RULES -> STATUTORY_BLOCKERS -> DEPARTURE_EVAL -> SYNTHESIS
 *   - Fail-closed execution: rejects missing cadastre/zoning/coordinates and Null Island [0, 0]
 *   - Mints superseding cryptographic seals in ReportSealStore when `proposal.supersedesSealId` is set
 *   - Dispatches signed HTTPS webhook callbacks with SSRF protection and bounded retry backoff
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Replaced in-memory default store with PostgresPermitwiseJobStore,
 *     wired live PermitFeasibilityService / StatutoryHardBlockerService / DepartureDeltaService
 *     engines with fail-closed validation, added superseding seal minting in SYNTHESIS,
 *     and added signed HTTPS webhook dispatch with SSRF blocking.
 *   - 2026-10-31: Authored for PBI-034 under QDR-101..107 and QDR-109.
 *   - Delegates SG26 validation and normalization to ./sg26 (18-26 alphanumeric canonical rule).
 * ============================================================
 */

import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import area from '@turf/area';
import { polygon } from '@turf/helpers';
import { isValidSg26, normalizeSg26 } from './sg26';
import type { AuthedRequest } from '../../server/authGuard';
import {
  PostgresPermitwiseJobStore,
  type PermitwiseJobStageUpdate,
} from '../../db/permitwiseJobStore';
import { PermitFeasibilityService } from './PermitFeasibilityService';
import {
  StatutoryHardBlockerService,
  type BlockerEvidenceStatus,
  type ProposalContext,
  type SpatialBlockerContext,
} from './StatutoryHardBlockerService';
import {
  DepartureDeltaService,
  type ParcelSpatialContext,
  type ProposedBuildingEnvelope,
} from './DepartureDeltaService';
import {
  findParcelInStore,
  type PermitwiseParcelRecord,
} from './permitwiseRouteHelpers';
import {
  mapDossierToSealPayload,
  isSealMappingFailure,
} from './dossierSealMapping';
import type { FeasibilityDossierPayload } from './FeasibilityDossierService';
import { createReportSealRecord } from '../reports/ReportSealEngine';
import type { ReportSealStore } from '../reports/ReportSealStore';
import type { ReportSealRecord } from '../reports/types';
import {
  getCurrentSchemeVersion,
  computeNormativeRuleHash,
} from './statutoryVersions';
import { coctFY2025 } from '../SpatialComputationService';
import {
  CADASTRE_PARCELS_STORE,
  CADASTRE_PARCELS_STORE_PROVENANCE,
  type CadastreParcelRecord,
} from '../../source_connectors/cctOpenDataClient';
import {
  isNullIsland,
  isWithinWgs84Bounds,
  NULL_ISLAND_EPSILON_EXACT,
} from '../../utils/coordinateGuards';
import {
  validateWebhookUrl,
  dispatchPermitwiseWebhook,
  type WebhookDispatchDeps,
} from './permitwiseWebhookDispatcher';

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
  updateJobStage?(jobId: string, update: PermitwiseJobStageUpdate): Promise<void>;
  getJob(jobId: string, tenantId?: string): Promise<PermitwiseJobRecord | null>;
  findActiveJobByDedupeHash(dedupeHash: string): Promise<PermitwiseJobRecord | null>;
  listStalledJobs(staleThresholdMs: number, limit?: number): Promise<PermitwiseJobRecord[]>;
}

/**
 * In-memory `IPermitwiseJobStore` kept strictly for explicit dependency
 * injection in offline unit tests. Production paths use `PostgresPermitwiseJobStore`.
 */
export class MemoryPermitwiseJobStore implements IPermitwiseJobStore {
  private jobs = new Map<string, PermitwiseJobRecord>();

  public async saveJob(job: PermitwiseJobRecord): Promise<void> {
    this.jobs.set(job.jobId, { ...job });
  }

  public async updateJobStage(
    jobId: string,
    update: PermitwiseJobStageUpdate
  ): Promise<void> {
    const existing = this.jobs.get(jobId);
    if (!existing) return;
    this.jobs.set(jobId, {
      ...existing,
      ...(update.status !== undefined ? { status: update.status } : {}),
      currentStage: update.currentStage,
      stageProgressPercent: update.stageProgressPercent,
      ...(update.startedAt !== undefined ? { startedAt: update.startedAt } : {}),
    });
  }

  public async getJob(jobId: string, tenantId?: string): Promise<PermitwiseJobRecord | null> {
    const job = this.jobs.get(jobId);
    if (!job) return null;
    if (tenantId !== undefined && job.tenantId !== tenantId) {
      return null;
    }
    return { ...job };
  }

  public async findActiveJobByDedupeHash(dedupeHash: string): Promise<PermitwiseJobRecord | null> {
    for (const job of this.jobs.values()) {
      if (job.dedupeHash === dedupeHash && (job.status === 'QUEUED' || job.status === 'RUNNING')) {
        return { ...job };
      }
    }
    return null;
  }

  public async listStalledJobs(
    staleThresholdMs: number,
    limit = 100
  ): Promise<PermitwiseJobRecord[]> {
    const now = Date.now();
    const stalled: PermitwiseJobRecord[] = [];
    for (const job of this.jobs.values()) {
      if (stalled.length >= limit) break;
      if (job.status === 'RUNNING' && job.startedAt) {
        const startedTime = new Date(job.startedAt).getTime();
        if (now - startedTime > staleThresholdMs) {
          stalled.push({ ...job });
        }
      } else if (job.status === 'QUEUED' && job.createdAt) {
        const createdTime = new Date(job.createdAt).getTime();
        if (now - createdTime > staleThresholdMs) {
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

export const defaultPermitwiseJobStore: IPermitwiseJobStore = new PostgresPermitwiseJobStore();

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

export function computeDedupeHash(
  tenantId: string,
  sg26: string,
  proposal?: Record<string, unknown>
): string {
  const normalizedSg26 = normalizeSg26(sg26);
  const normalizedProposal = proposal
    ? JSON.stringify(proposal, Object.keys(proposal).sort())
    : '{}';
  return crypto
    .createHash('sha256')
    .update(`${tenantId}::${normalizedSg26}::${normalizedProposal}`)
    .digest('hex');
}

export type PermitwiseParcelStoreInput = readonly (PermitwiseParcelRecord | CadastreParcelRecord)[];

export interface PermitwiseJobServiceDeps {
  store?: IPermitwiseJobStore;
  autoProcessAsync?: boolean;
  parcelsStore?: PermitwiseParcelStoreInput;
  parcelsStoreProvenance?: string;
  parcelResolver?: (
    sg26: string
  ) => Promise<PermitwiseParcelRecord | CadastreParcelRecord | null> | PermitwiseParcelRecord | CadastreParcelRecord | null;
  sealStore?: ReportSealStore;
  webhookDeps?: WebhookDispatchDeps;
}

class PermitwiseStageFailure extends Error {
  public readonly code: string;
  public readonly stage: PermitwiseJobStage;
  public readonly retryable: boolean;

  constructor(code: string, message: string, stage: PermitwiseJobStage, retryable = false) {
    super(message);
    this.name = 'PermitwiseStageFailure';
    this.code = code;
    this.stage = stage;
    this.retryable = retryable;
  }
}

function asNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function asFiniteNumber(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const num = Number(value);
  return Number.isFinite(num) ? num : undefined;
}

function validateLngLatAtStage(
  rawCoords: unknown,
  stage: PermitwiseJobStage
): [number, number] {
  let lng: number | undefined;
  let lat: number | undefined;

  if (Array.isArray(rawCoords) && rawCoords.length === 2) {
    lng = Number(rawCoords[0]);
    lat = Number(rawCoords[1]);
  } else if (
    rawCoords &&
    typeof rawCoords === 'object' &&
    'lng' in rawCoords &&
    'lat' in rawCoords
  ) {
    lng = Number((rawCoords as { lng: unknown; lat: unknown }).lng);
    lat = Number((rawCoords as { lng: unknown; lat: unknown }).lat);
  } else {
    throw new PermitwiseStageFailure(
      'INVALID_COORDINATES',
      'Parcel coordinates must be a valid EPSG:4326 [longitude, latitude] pair.',
      stage,
      false
    );
  }

  if (!isWithinWgs84Bounds(lng, lat)) {
    throw new PermitwiseStageFailure(
      'INVALID_COORDINATES',
      `Coordinates [${lng}, ${lat}] are outside valid EPSG:4326 bounds.`,
      stage,
      false
    );
  }

  if (isNullIsland(lng, lat, NULL_ISLAND_EPSILON_EXACT)) {
    throw new PermitwiseStageFailure(
      'NULL_ISLAND_COORDINATES',
      'Null Island [0, 0] coordinates are rejected at every PermitWise stage boundary.',
      stage,
      false
    );
  }

  return [lng, lat];
}

function validatePolygonRings(rings: unknown, stage: PermitwiseJobStage): number[][][] | null {
  if (!Array.isArray(rings) || rings.length === 0) return null;
  const validRings: number[][][] = [];
  for (const ring of rings) {
    if (!Array.isArray(ring) || ring.length < 4) return null;
    const validRing: number[][] = [];
    for (const vertex of ring) {
      const [lng, lat] = validateLngLatAtStage(vertex, stage);
      validRing.push([lng, lat]);
    }
    validRings.push(validRing);
  }
  return validRings;
}

function computeCentroidFromRing(ring: number[][]): [number, number] {
  const count = ring.length > 1 ? ring.length - 1 : ring.length;
  let sumLng = 0;
  let sumLat = 0;
  for (let i = 0; i < count; i++) {
    sumLng += ring[i][0];
    sumLat += ring[i][1];
  }
  return [sumLng / count, sumLat / count];
}

async function advanceStage(
  store: IPermitwiseJobStore,
  job: PermitwiseJobRecord,
  stage: PermitwiseJobStage,
  opts: { status?: PermitwiseJobStatus; startedAt?: string } = {}
): Promise<void> {
  if (opts.status !== undefined) {
    job.status = opts.status;
  }
  if (opts.startedAt !== undefined) {
    job.startedAt = opts.startedAt;
  }
  job.currentStage = stage;
  job.stageProgressPercent = STAGE_PROGRESS_MAP[stage];

  if (typeof store.updateJobStage === 'function') {
    await store.updateJobStage(job.jobId, {
      status: opts.status,
      currentStage: stage,
      stageProgressPercent: job.stageProgressPercent,
      startedAt: opts.startedAt,
    });
  } else {
    await store.saveJob(job);
  }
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

    let validatedWebhookUrl: string | undefined;
    if (webhookUrl !== undefined && webhookUrl !== null && String(webhookUrl).trim() !== '') {
      const webhookCheck = await validateWebhookUrl(webhookUrl, deps.webhookDeps);
      if (webhookCheck.ok === false) {
        throw new Error(`INVALID_WEBHOOK_URL: ${webhookCheck.error}`);
      }
      validatedWebhookUrl = webhookCheck.url.toString();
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
      webhookUrl: validatedWebhookUrl,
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
    const job = await store.getJob(jobId, callerTenantId);

    if (!job) {
      return null;
    }

    // Defense-in-depth cross-tenant isolation even if a custom store ignores tenantId
    if (job.tenantId !== callerTenantId) {
      return null;
    }

    return job;
  }

  /**
   * Execute the live multi-stage statutory evaluation pipeline for a job.
   * Fail-closed: missing cadastre geometry, unavailable zoning, or invalid/Null-Island
   * coordinates mark the job FAILED with a structured PermitwiseJobError.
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
    const startedAtIso = new Date(startTime).toISOString();
    const proposal = job.proposal ?? {};
    const supersedesSealId = asNonEmptyString(proposal.supersedesSealId);

    try {
      // =====================================================================
      // STAGE 1: CADASTRE_LOOKUP (20%)
      // =====================================================================
      await advanceStage(store, job, 'CADASTRE_LOOKUP', {
        status: 'RUNNING',
        startedAt: startedAtIso,
      });

      // Validate explicit proposal coordinates immediately if provided
      const explicitProposalCoords =
        proposal.coordinates !== undefined
          ? validateLngLatAtStage(proposal.coordinates, 'CADASTRE_LOOKUP')
          : undefined;

      // Resolve parcel from injected resolver, injected store, or default cadastre store
      const usingDefaultFixtureStore = deps.parcelResolver === undefined && deps.parcelsStore === undefined;
      const parcelsStore = (deps.parcelsStore ?? CADASTRE_PARCELS_STORE) as readonly PermitwiseParcelRecord[];

      let matchedParcel: PermitwiseParcelRecord | null = null;
      if (deps.parcelResolver) {
        matchedParcel = (await deps.parcelResolver(job.sg26)) as PermitwiseParcelRecord | null;
      } else {
        matchedParcel =
          findParcelInStore(parcelsStore, job.sg26, 'caseInsensitiveFull') ??
          findParcelInStore(parcelsStore, job.sg26, 'legacyErfFallback') ??
          null;
      }

      // If reassessing a historical sealed dossier whose parcel is not in the store,
      // resolve baseline spatial facts from the historical seal record (still fail-closed on invalid coords).
      let historicalSeal: ReportSealRecord | null = null;
      if (supersedesSealId && deps.sealStore) {
        historicalSeal = await deps.sealStore.getSealByIdOrShortCode(supersedesSealId);
      }

      if (!matchedParcel && !historicalSeal) {
        throw new PermitwiseStageFailure(
          'CADASTRE_NOT_FOUND',
          `Parcel "${job.sg26}" could not be resolved in the cadastre store.`,
          'CADASTRE_LOOKUP',
          false
        );
      }

      const parcelProps: Record<string, unknown> = matchedParcel
        ? ((matchedParcel.properties as Record<string, unknown> | undefined) ?? matchedParcel)
        : {};

      // Validate polygon geometry rings if present
      const polygonRings = matchedParcel?.coordinates
        ? validatePolygonRings(matchedParcel.coordinates, 'CADASTRE_LOOKUP')
        : null;

      // Resolve and validate EPSG:4326 [lng, lat] coordinates
      const rawCoordinates =
        explicitProposalCoords ??
        matchedParcel?.center ??
        (polygonRings ? computeCentroidFromRing(polygonRings[0]) : undefined) ??
        historicalSeal?.coordinates;

      const coordinates = validateLngLatAtStage(rawCoordinates, 'CADASTRE_LOOKUP');

      // Resolve parcel area from live extent/geometry (never fabricate an area)
      let areaM2 =
        asFiniteNumber(matchedParcel?.extentM2) ??
        asFiniteNumber(matchedParcel?.areaSqm) ??
        asFiniteNumber(matchedParcel?.areaM2) ??
        asFiniteNumber(parcelProps.extentM2) ??
        asFiniteNumber(parcelProps.areaSqm) ??
        asFiniteNumber(proposal.areaM2) ??
        asFiniteNumber(proposal.extentM2);

      if ((areaM2 === undefined || areaM2 <= 0) && polygonRings) {
        const computedArea = Math.round(area(polygon(polygonRings)));
        if (Number.isFinite(computedArea) && computedArea > 0) {
          areaM2 = computedArea;
        }
      }

      if (!historicalSeal && (areaM2 === undefined || areaM2 <= 0)) {
        throw new PermitwiseStageFailure(
          'MISSING_CADASTRE_GEOMETRY',
          `Parcel "${job.sg26}" is missing valid cadastre geometry or positive parcel area.`,
          'CADASTRE_LOOKUP',
          false
        );
      }

      const erfNumberStr =
        asNonEmptyString(matchedParcel?.erfNumber) ??
        (matchedParcel?.erfNumber !== undefined ? String(matchedParcel.erfNumber) : undefined) ??
        asNonEmptyString(historicalSeal?.erfNumber) ??
        asNonEmptyString(proposal.erfNumber) ??
        job.sg26.slice(-8).replace(/^0+/, '');

      const erfNumberNumeric = asFiniteNumber(erfNumberStr);
      const suburb =
        asNonEmptyString(matchedParcel?.suburb) ??
        asNonEmptyString(matchedParcel?.allotmentArea) ??
        asNonEmptyString(historicalSeal?.allotmentArea) ??
        asNonEmptyString(proposal.allotmentArea) ??
        '';

      const valuationZar =
        asFiniteNumber(matchedParcel?.valuationZar) ??
        asFiniteNumber(historicalSeal?.valuationZar) ??
        asFiniteNumber(proposal.valuationZar) ??
        0;

      const cadastreProvenance =
        usingDefaultFixtureStore ||
        deps.parcelsStoreProvenance === CADASTRE_PARCELS_STORE_PROVENANCE ||
        parcelProps.isAuthoritative === false
          ? CADASTRE_PARCELS_STORE_PROVENANCE
          : 'SERVER_VERIFIED_CADASTRE';

      const evidenceProvenance: BlockerEvidenceStatus =
        cadastreProvenance === CADASTRE_PARCELS_STORE_PROVENANCE
          ? 'DEMO_FIXTURE_SPATIAL'
          : matchedParcel
            ? 'SERVER_VERIFIED_SPATIAL'
            : 'USER_SUPPLIED_UNVERIFIED';

      // =====================================================================
      // STAGE 2: ZONING_RULES (40%)
      // =====================================================================
      await advanceStage(store, job, 'ZONING_RULES');

      const zoningCode =
        asNonEmptyString(proposal.zoningCode) ??
        asNonEmptyString(proposal.zoneCode) ??
        asNonEmptyString(matchedParcel?.zoningCode) ??
        asNonEmptyString(matchedParcel?.zoning) ??
        asNonEmptyString(matchedParcel?.zoningCategory) ??
        asNonEmptyString(historicalSeal?.zoningCode);

      if (!zoningCode) {
        throw new PermitwiseStageFailure(
          'ZONING_UNAVAILABLE',
          `Statutory DMS 2015 zoning code is unavailable for parcel "${job.sg26}".`,
          'ZONING_RULES',
          false
        );
      }

      const feasibilityService = new PermitFeasibilityService();
      const zoningEvaluation = feasibilityService.evaluateZoningFeasibility({
        sg26: job.sg26,
        zoningCode,
        erfNumber: erfNumberNumeric,
        allotmentArea: suburb || undefined,
        erfAreaSqm: areaM2,
      });

      if (zoningEvaluation.baseZone.category === 'OTHER') {
        throw new PermitwiseStageFailure(
          'UNRECOGNIZED_ZONING_CODE',
          `Zoning code "${zoningCode}" is not recognized in the CoCT DMS 2015 scheme schedule.`,
          'ZONING_RULES',
          false
        );
      }

      // =====================================================================
      // STAGE 3: STATUTORY_BLOCKERS (60%)
      // =====================================================================
      await advanceStage(store, job, 'STATUTORY_BLOCKERS');

      const proposalSpatialContext =
        proposal.spatialContext && typeof proposal.spatialContext === 'object'
          ? (proposal.spatialContext as SpatialBlockerContext)
          : {};

      const blockerSpatialContext: SpatialBlockerContext = {
        ...proposalSpatialContext,
        ...(parcelProps.isHeritageGrade1Or2 !== undefined || parcelProps.isHeritage !== undefined
          ? { isHeritageGrade1Or2: Boolean(parcelProps.isHeritageGrade1Or2 ?? parcelProps.isHeritage) }
          : {}),
        ...(parcelProps.isHeritageProtected !== undefined
          ? { isHeritageProtected: Boolean(parcelProps.isHeritageProtected) }
          : {}),
        ...(parcelProps.heritageGrade !== undefined
          ? { heritageGrade: String(parcelProps.heritageGrade) }
          : {}),
        ...(parcelProps.isCoastalHazardZone !== undefined || parcelProps.isCoastalSetback !== undefined
          ? { isCoastalHazardZone: Boolean(parcelProps.isCoastalHazardZone ?? parcelProps.isCoastalSetback) }
          : {}),
        ...(parcelProps.isCoastalSetbackZone !== undefined
          ? { isCoastalSetbackZone: Boolean(parcelProps.isCoastalSetbackZone) }
          : {}),
        ...(parcelProps.isFloodLineHazard !== undefined || parcelProps.isFloodline100Yr !== undefined
          ? { isFloodLineHazard: Boolean(parcelProps.isFloodLineHazard ?? parcelProps.isFloodline100Yr) }
          : {}),
        ...(parcelProps.hasRoadReservation !== undefined
          ? { hasRoadReservation: Boolean(parcelProps.hasRoadReservation) }
          : {}),
        ...(parcelProps.hasCriticalInfrastructureMoratorium !== undefined ||
        parcelProps.infrastructureTier === 'CRITICAL_MORATORIUM'
          ? {
              hasCriticalInfrastructureMoratorium: Boolean(
                parcelProps.hasCriticalInfrastructureMoratorium ??
                  parcelProps.infrastructureTier === 'CRITICAL_MORATORIUM'
              ),
            }
          : {}),
        ...(parcelProps.slopePercentage !== undefined
          ? { slopePercentage: Number(parcelProps.slopePercentage) }
          : {}),
        ...(parcelProps.isProtectedNatureReserve !== undefined
          ? { isProtectedNatureReserve: Boolean(parcelProps.isProtectedNatureReserve) }
          : {}),
        evidenceProvenance,
      };

      const blockerProposalContext: ProposalContext = {
        additionalUnits: asFiniteNumber(proposal.additionalUnits),
        additionalFar: asFiniteNumber(proposal.additionalFar),
        isDemolitionOrAlteration:
          typeof proposal.isDemolitionOrAlteration === 'boolean'
            ? proposal.isDemolitionOrAlteration
            : undefined,
        hasOnSiteSewagePackagePlant:
          typeof proposal.hasOnSiteSewagePackagePlant === 'boolean'
            ? proposal.hasOnSiteSewagePackagePlant
            : undefined,
      };

      const blockerAssessment = StatutoryHardBlockerService.evaluate(
        job.sg26,
        blockerSpatialContext,
        blockerProposalContext
      );

      // =====================================================================
      // STAGE 4: DEPARTURE_EVAL (80%)
      // =====================================================================
      await advanceStage(store, job, 'DEPARTURE_EVAL');

      const baseZone = zoningEvaluation.baseZone;
      const proposedEnvelope: ProposedBuildingEnvelope = {
        proposedHeightM:
          asFiniteNumber(proposal.proposedHeightM) ??
          asFiniteNumber(proposal.height) ??
          baseZone.maxHeightM,
        proposedFloorFactor:
          asFiniteNumber(proposal.proposedFloorFactor) ?? baseZone.maxFloorFactor,
        proposedCoveragePct:
          asFiniteNumber(proposal.proposedCoveragePct) ?? baseZone.maxCoveragePct,
        proposedStreetSetbackM:
          asFiniteNumber(proposal.proposedStreetSetbackM) ?? baseZone.streetSetbackM ?? 3.5,
        proposedCommonSetbackM:
          asFiniteNumber(proposal.proposedCommonSetbackM) ?? baseZone.commonSetbackM ?? 3.0,
        proposedParkingBays: asFiniteNumber(proposal.proposedParkingBays),
        expectedUnits:
          asFiniteNumber(proposal.expectedUnits) ?? asFiniteNumber(proposal.units),
      };

      const departureSpatialContext: ParcelSpatialContext = {
        areaSqm: areaM2,
        isHeritage: blockerSpatialContext.isHeritageProtected,
        isHeritageGrade1Or2: blockerSpatialContext.isHeritageGrade1Or2,
        heritageGrade: blockerSpatialContext.heritageGrade ?? null,
        isCoastalSetback: blockerSpatialContext.isCoastalHazardZone,
        isCoastalSetbackZone: blockerSpatialContext.isCoastalSetbackZone,
        isFloodline100Yr: blockerSpatialContext.isFloodLineHazard,
        hasRoadReservation: blockerSpatialContext.hasRoadReservation,
      };

      const departureEvaluation = DepartureDeltaService.evaluateDepartures(
        job.sg26,
        baseZone.code,
        proposedEnvelope,
        departureSpatialContext
      );

      // =====================================================================
      // STAGE 5: SYNTHESIS (95%)
      // =====================================================================
      await advanceStage(store, job, 'SYNTHESIS');

      // Re-validate coordinates at the SYNTHESIS stage boundary (fail-closed Null Island guard)
      const verifiedCoordinates = validateLngLatAtStage(coordinates, 'SYNTHESIS');

      const completedTime = Date.now();
      const completedAtIso = new Date(completedTime).toISOString();
      const currentScheme = getCurrentSchemeVersion();
      const zoningRuleHash = computeNormativeRuleHash(baseZone.code, currentScheme.versionId);

      // Mint superseding cryptographic seal atomically before marking COMPLETED
      let supersedingSealResult: Record<string, unknown> | undefined;
      if (supersedesSealId) {
        if (!deps.sealStore) {
          throw new PermitwiseStageFailure(
            'SEAL_STORE_UNAVAILABLE',
            'ReportSealStore is required to mint a superseding seal during dossier reassessment.',
            'SYNTHESIS',
            true
          );
        }

        const baselineSeal =
          historicalSeal ?? (await deps.sealStore.getSealByIdOrShortCode(supersedesSealId));

        if (!baselineSeal) {
          throw new PermitwiseStageFailure(
            'HISTORICAL_SEAL_NOT_FOUND',
            `Historical report seal "${supersedesSealId}" was not found for supersession.`,
            'SYNTHESIS',
            false
          );
        }

        const existingSuperseding = await deps.sealStore.getSupersedingSeal(baselineSeal.id);
        if (existingSuperseding) {
          throw new PermitwiseStageFailure(
            'ALREADY_SUPERSEDED',
            `Historical seal "${baselineSeal.shortCode || baselineSeal.id}" has already been superseded by "${existingSuperseding.shortCode || existingSuperseding.id}".`,
            'SYNTHESIS',
            false
          );
        }

        const ratesResult = coctFY2025(valuationZar, baseZone.code);
        const annualRatesZar = Number((ratesResult.monthlyPropertyRatesZar * 12).toFixed(2));
        const rateFactor =
          ratesResult.taxableValueZar > 0
            ? Number((annualRatesZar / ratesResult.taxableValueZar).toFixed(6))
            : 0;
        const dossierForSeal: FeasibilityDossierPayload = {
          dossierId: `dossier-${job.jobId}`,
          dossierProfile: 'TIER_2_FEASIBILITY',
          generatedAt: completedAtIso,
          property: {
            erfNumber: erfNumberStr,
            sg26Code: job.sg26,
            suburb: suburb || baselineSeal.allotmentArea || 'Cape Town',
            municipality: 'City of Cape Town',
            extentM2: areaM2 ?? 0,
            registeredOwner: 'REDACTED_POPIA',
          },
          municipalRates: {
            valuationStatus:
              valuationZar > 0 ? 'VALUED' : 'UNVALUED_SUPPLEMENTARY_ROLL_REQUIRED',
            valuationZar: valuationZar > 0 ? valuationZar : null,
            promulgatedModel: {
              monthlyRatesZar: ratesResult.monthlyPropertyRatesZar,
              rateFactor,
              annualRatesZar,
              description: 'CoCT FY2025/2026 promulgated rates model',
            },
            interimUniformModel: {
              monthlyRatesZar: ratesResult.monthlyPropertyRatesZar,
              rateFactor,
              annualRatesZar,
              description: 'Interim uniform reference model',
            },
            judicialNotice:
              'Indicative statutory rates computed via coctFY2025(). Subject to municipal billing verification.',
          },
          zoning: {
            code: baseZone.code,
            schemeName: 'CoCT DMS 2015',
            category: baseZone.category,
            primaryRights: baseZone.primaryUses.map((u) => u.useName),
            consentUses: baseZone.consentUses.map((u) => u.useName),
            prohibitedUses: [],
          },
        } as FeasibilityDossierPayload;

        const mapped = mapDossierToSealPayload(dossierForSeal, verifiedCoordinates, job.tenantId);
        if (isSealMappingFailure(mapped)) {
          throw new PermitwiseStageFailure(mapped.code, mapped.message, 'SYNTHESIS', false);
        }

        const newSealRecord = createReportSealRecord(mapped.canonical, {
          parcelId: job.sg26,
          reportType: 'feasibility_dossier',
          generatedByUserId: job.userId,
        });
        newSealRecord.supersedesSealId = baselineSeal.id;
        newSealRecord.statutorySchemeVersion = currentScheme.versionId;
        newSealRecord.zoningRuleHash = zoningRuleHash;

        await deps.sealStore.saveSeal(newSealRecord);

        supersedingSealResult = {
          sealId: newSealRecord.id,
          shortCode: newSealRecord.shortCode,
          supersedesSealId: baselineSeal.id,
          supersedesShortCode: baselineSeal.shortCode,
          statutorySchemeVersion: newSealRecord.statutorySchemeVersion,
          zoningRuleHash: newSealRecord.zoningRuleHash,
          generatedAt: newSealRecord.generatedAt,
        };
      }

      // Finalize job record
      job.status = 'COMPLETED';
      job.currentStage = 'FINISHED';
      job.stageProgressPercent = 100;
      job.completedAt = completedAtIso;
      job.executionDurationMs = completedTime - startTime;
      job.error = undefined;

      job.result = {
        sg26: job.sg26,
        tenantId: job.tenantId,
        cadastre: {
          sg26: job.sg26,
          erfNumber: erfNumberStr,
          suburb,
          areaM2: areaM2 ?? null,
          coordinates: verifiedCoordinates,
          crs: 'EPSG:4326',
          provenance: cadastreProvenance,
        },
        zoning: {
          code: baseZone.code,
          name: baseZone.name,
          category: baseZone.category,
          primaryRights: baseZone.primaryUses.map((u) => u.useName),
          additionalUses: baseZone.additionalUses.map((u) => u.useName),
          consentUses: baseZone.consentUses.map((u) => u.useName),
          floorFactor: baseZone.maxFloorFactor,
          maxCoveragePct: baseZone.maxCoveragePct,
          maxHeightM: baseZone.maxHeightM,
          streetSetbackM: baseZone.streetSetbackM ?? 3.5,
          commonSetbackM: baseZone.commonSetbackM ?? 3.0,
          statutoryNotice: zoningEvaluation.statutoryNotice,
        },
        blockerAssessment: {
          verdict: blockerAssessment.verdict,
          hasFatalBlocker: blockerAssessment.hasFatalBlocker,
          fatalBlockersCount: blockerAssessment.fatalBlockersCount,
          conditionalGatesCount: blockerAssessment.conditionalGatesCount,
          scoreCap: blockerAssessment.scoreCap,
          totalScoreDeductions: blockerAssessment.totalScoreDeductions,
          findings: blockerAssessment.findings,
          statutoryNotices: blockerAssessment.statutoryNotices,
          approvalPathway: blockerAssessment.approvalPathway,
          evidenceStatus: blockerAssessment.evidenceStatus,
        },
        departureEvaluation: {
          compliant:
            departureEvaluation.departuresRequiredCount === 0 &&
            !departureEvaluation.fatalBlockerDetected,
          departuresCount: departureEvaluation.departuresRequiredCount,
          deltas: departureEvaluation.deltas,
          hardBlockers: departureEvaluation.hardBlockers,
          fatalBlockerDetected: departureEvaluation.fatalBlockerDetected,
          rawRiskScore: departureEvaluation.rawRiskScore,
          effectiveRiskScore: departureEvaluation.effectiveRiskScore,
          feasibilityScore: departureEvaluation.feasibilityScore,
          riskCategory: departureEvaluation.riskCategory,
          approvalPathway: departureEvaluation.approvalPathway,
        },
        statutoryProvenance: {
          ...job.versionPinned,
          schemeVersionId: currentScheme.versionId,
          zoningRuleHash,
        },
        ...(supersedingSealResult ? { supersedingSeal: supersedingSealResult } : {}),
      };

      await store.saveJob(job);

      if (job.webhookUrl) {
        await dispatchPermitwiseWebhook(job, deps.webhookDeps).catch((err) => {
          console.error(`[PermitwiseJobService] Webhook dispatch error for job ${jobId}:`, err);
        });
      }

      return job;
    } catch (err: unknown) {
      const completedTime = Date.now();
      const stageFailure = err instanceof PermitwiseStageFailure ? err : null;
      const message = err instanceof Error ? err.message : String(err);

      job.status = 'FAILED';
      job.error = {
        code: stageFailure ? stageFailure.code : 'EXECUTION_FAILED',
        message,
        stage: stageFailure ? stageFailure.stage : job.currentStage,
        retryable: stageFailure ? stageFailure.retryable : job.retries < job.maxRetries,
      };
      job.completedAt = new Date(completedTime).toISOString();
      job.executionDurationMs = completedTime - startTime;
      await store.saveJob(job);

      if (job.webhookUrl) {
        await dispatchPermitwiseWebhook(job, deps.webhookDeps).catch((webhookErr) => {
          console.error(
            `[PermitwiseJobService] Failure webhook dispatch error for job ${jobId}:`,
            webhookErr
          );
        });
      }

      return job;
    }
  }

  /**
   * Scans and marks stalled RUNNING or QUEUED jobs (> staleThresholdMs) as FAILED
   * so restarted worker processes recover cleanly.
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

      if (job.webhookUrl) {
        await dispatchPermitwiseWebhook(job, deps.webhookDeps).catch((err) => {
          console.error(
            `[PermitwiseJobService] Timeout webhook dispatch error for job ${job.jobId}:`,
            err
          );
        });
      }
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

      if (webhookUrl !== undefined && webhookUrl !== null && String(webhookUrl).trim() !== '') {
        const webhookValidation = await validateWebhookUrl(webhookUrl, deps.webhookDeps);
        if (webhookValidation.ok === false) {
          res.status(400).json({
            error: webhookValidation.error,
            code: webhookValidation.code,
          });
          return;
        }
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
      const message = err instanceof Error ? err.message : String(err);
      if (message.startsWith('INVALID_WEBHOOK_URL:')) {
        res.status(400).json({
          error: message.replace(/^INVALID_WEBHOOK_URL:\s*/, ''),
          code: 'INVALID_WEBHOOK_URL',
        });
        return;
      }
      res.status(500).json({
        error: `Failed to enqueue assessment job: ${message}`,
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
      const message = err instanceof Error ? err.message : String(err);
      res.status(500).json({
        error: `Failed to fetch job status: ${message}`,
        code: 'JOB_STATUS_ERROR',
      });
    }
  }
}
