/**
 * ============================================================
 * FILE: src/db/permitwiseJobStore.ts
 * PURPOSE:
 *   PostgreSQL + Drizzle ORM implementation of `IPermitwiseJobStore`
 *   for persistent, multi-instance PermitWise feasibility job execution,
 *   atomic stage updates, tenant-scoped reads, in-flight deduplication,
 *   and stalled-job recovery.
 *
 * RESPONSIBILITIES:
 *   - Upsert `PermitwiseJobRecord` rows atomically via Drizzle ORM
 *   - Perform single-statement atomic stage transitions (`updateJobStage`)
 *   - Support tenant-scoped job lookups (`getJob(jobId, tenantId?)`)
 *   - Deduplicate active (`QUEUED` / `RUNNING`) jobs by `dedupeHash`
 *   - Scan stalled `RUNNING` and `QUEUED` jobs with a bounded `LIMIT`
 *
 * ARCHITECTURE ROLE:
 *   Default production `IPermitwiseJobStore` backing `PermitwiseJobService`.
 *   Uses the shared Drizzle client from `src/db/index.ts` (never raw `pg`).
 *
 * KEY ELEMENTS:
 *   - PostgresPermitwiseJobStore (class)
 *   - PermitwiseJobStageUpdate (interface)
 *   - postgresPermitwiseJobStore (singleton instance)
 *
 * DEPENDENCIES:
 *   - drizzle-orm (and, asc, desc, eq, inArray, lt, or)
 *   - ./index (db)
 *   - ./schema (permitwiseJobs)
 *   - type-only imports from ../services/permitwise/PermitwiseJobService
 *
 * DATA FLOW:
 *   Input: PermitwiseJobRecord / jobId / tenantId / dedupeHash / staleThresholdMs
 *   Output: Persisted PostgreSQL rows mapped back to PermitwiseJobRecord
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to replace the ephemeral in-memory default store
 *     in PermitwiseJobService with PostgreSQL + Drizzle persistence.
 * ============================================================
 */

import { and, asc, desc, eq, inArray, isNotNull, lt, or } from 'drizzle-orm';
import { db as defaultSqlDb } from './index';
import { permitwiseJobs } from './schema';
import type {
  IPermitwiseJobStore,
  PermitwiseJobError,
  PermitwiseJobRecord,
  PermitwiseJobStage,
  PermitwiseJobStatus,
  VersionPinnedMetadata,
} from '../services/permitwise/PermitwiseJobService';

export interface PermitwiseJobStageUpdate {
  status?: PermitwiseJobStatus;
  currentStage: PermitwiseJobStage;
  stageProgressPercent: number;
  startedAt?: string;
}

export type PermitwiseDrizzleDb = typeof defaultSqlDb;

export interface PostgresPermitwiseJobStoreDeps {
  db?: PermitwiseDrizzleDb;
}

type PermitwiseJobRow = typeof permitwiseJobs.$inferSelect;

const MAX_STALLED_SCAN_LIMIT = 500;
const DEFAULT_STALLED_SCAN_LIMIT = 100;

function toDateOrNull(value: string | undefined): Date | null {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function toIsoString(value: Date | string | null | undefined): string | undefined {
  if (!value) return undefined;
  if (value instanceof Date) return value.toISOString();
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toISOString();
}

function rowToJobRecord(row: PermitwiseJobRow): PermitwiseJobRecord {
  const record: PermitwiseJobRecord = {
    jobId: row.jobId,
    tenantId: row.tenantId,
    userId: row.userId,
    sg26: row.sg26,
    status: row.status as PermitwiseJobStatus,
    currentStage: row.currentStage as PermitwiseJobStage,
    stageProgressPercent: row.stageProgressPercent,
    createdAt: toIsoString(row.createdAt) ?? new Date().toISOString(),
    retries: row.retries,
    maxRetries: row.maxRetries,
    versionPinned: row.versionPinned as VersionPinnedMetadata,
    dedupeHash: row.dedupeHash,
  };

  if (row.proposal && typeof row.proposal === 'object') {
    record.proposal = row.proposal as Record<string, unknown>;
  }
  if (typeof row.webhookUrl === 'string' && row.webhookUrl.length > 0) {
    record.webhookUrl = row.webhookUrl;
  }
  const startedAt = toIsoString(row.startedAt);
  if (startedAt) {
    record.startedAt = startedAt;
  }
  const completedAt = toIsoString(row.completedAt);
  if (completedAt) {
    record.completedAt = completedAt;
  }
  if (typeof row.executionDurationMs === 'number') {
    record.executionDurationMs = row.executionDurationMs;
  }
  if (row.error && typeof row.error === 'object') {
    record.error = row.error as PermitwiseJobError;
  }
  if (row.result && typeof row.result === 'object') {
    record.result = row.result as Record<string, unknown>;
  }

  return record;
}

export class PostgresPermitwiseJobStore implements IPermitwiseJobStore {
  private readonly drizzleDb: PermitwiseDrizzleDb;

  constructor(deps: PostgresPermitwiseJobStoreDeps = {}) {
    this.drizzleDb = deps.db ?? defaultSqlDb;
  }

  /**
   * Atomically inserts or updates a PermitWise job record in PostgreSQL.
   */
  public async saveJob(job: PermitwiseJobRecord): Promise<void> {
    const now = new Date();
    const createdAt = toDateOrNull(job.createdAt) ?? now;
    const startedAt = toDateOrNull(job.startedAt);
    const completedAt = toDateOrNull(job.completedAt);

    await this.drizzleDb
      .insert(permitwiseJobs)
      .values({
        jobId: job.jobId,
        tenantId: job.tenantId,
        userId: job.userId,
        sg26: job.sg26,
        status: job.status,
        currentStage: job.currentStage,
        stageProgressPercent: job.stageProgressPercent,
        proposal: job.proposal ?? null,
        webhookUrl: job.webhookUrl ?? null,
        createdAt,
        startedAt,
        completedAt,
        updatedAt: now,
        executionDurationMs: job.executionDurationMs ?? null,
        retries: job.retries,
        maxRetries: job.maxRetries,
        error: job.error ?? null,
        result: job.result ?? null,
        versionPinned: job.versionPinned,
        dedupeHash: job.dedupeHash,
      })
      .onConflictDoUpdate({
        target: permitwiseJobs.jobId,
        set: {
          status: job.status,
          currentStage: job.currentStage,
          stageProgressPercent: job.stageProgressPercent,
          proposal: job.proposal ?? null,
          webhookUrl: job.webhookUrl ?? null,
          startedAt,
          completedAt,
          updatedAt: now,
          executionDurationMs: job.executionDurationMs ?? null,
          retries: job.retries,
          maxRetries: job.maxRetries,
          error: job.error ?? null,
          result: job.result ?? null,
          versionPinned: job.versionPinned,
        },
      });
  }

  /**
   * Atomically advances a job's execution stage and progress percentage.
   */
  public async updateJobStage(
    jobId: string,
    update: PermitwiseJobStageUpdate
  ): Promise<void> {
    const now = new Date();
    const setFields: Partial<typeof permitwiseJobs.$inferInsert> = {
      currentStage: update.currentStage,
      stageProgressPercent: update.stageProgressPercent,
      updatedAt: now,
    };

    if (update.status !== undefined) {
      setFields.status = update.status;
    }
    if (update.startedAt !== undefined) {
      setFields.startedAt = toDateOrNull(update.startedAt);
    }

    await this.drizzleDb
      .update(permitwiseJobs)
      .set(setFields)
      .where(eq(permitwiseJobs.jobId, jobId));
  }

  /**
   * Fetches a job by ID, optionally enforcing tenant scoping at the SQL boundary.
   */
  public async getJob(
    jobId: string,
    tenantId?: string
  ): Promise<PermitwiseJobRecord | null> {
    const condition =
      tenantId !== undefined
        ? and(eq(permitwiseJobs.jobId, jobId), eq(permitwiseJobs.tenantId, tenantId))
        : eq(permitwiseJobs.jobId, jobId);

    const rows = await this.drizzleDb
      .select()
      .from(permitwiseJobs)
      .where(condition)
      .limit(1);

    if (!rows || rows.length === 0) {
      return null;
    }

    return rowToJobRecord(rows[0]);
  }

  /**
   * Finds the most recent in-flight (`QUEUED` or `RUNNING`) job matching `dedupeHash`.
   */
  public async findActiveJobByDedupeHash(
    dedupeHash: string
  ): Promise<PermitwiseJobRecord | null> {
    const rows = await this.drizzleDb
      .select()
      .from(permitwiseJobs)
      .where(
        and(
          eq(permitwiseJobs.dedupeHash, dedupeHash),
          inArray(permitwiseJobs.status, ['QUEUED', 'RUNNING'])
        )
      )
      .orderBy(desc(permitwiseJobs.createdAt))
      .limit(1);

    if (!rows || rows.length === 0) {
      return null;
    }

    return rowToJobRecord(rows[0]);
  }

  /**
   * Lists stalled `RUNNING` or `QUEUED` jobs exceeding `staleThresholdMs`
   * with a bounded `LIMIT` so worker recovery scans stay predictable.
   */
  public async listStalledJobs(
    staleThresholdMs: number,
    limit = DEFAULT_STALLED_SCAN_LIMIT
  ): Promise<PermitwiseJobRecord[]> {
    const cutoff = new Date(Date.now() - Math.max(0, staleThresholdMs));
    const boundedLimit = Math.min(Math.max(1, Math.trunc(limit)), MAX_STALLED_SCAN_LIMIT);

    const rows = await this.drizzleDb
      .select()
      .from(permitwiseJobs)
      .where(
        or(
          and(
            eq(permitwiseJobs.status, 'RUNNING'),
            isNotNull(permitwiseJobs.startedAt),
            lt(permitwiseJobs.startedAt, cutoff)
          ),
          and(
            eq(permitwiseJobs.status, 'QUEUED'),
            lt(permitwiseJobs.createdAt, cutoff)
          )
        )
      )
      .orderBy(asc(permitwiseJobs.createdAt))
      .limit(boundedLimit);

    return rows.map(rowToJobRecord);
  }
}

export const postgresPermitwiseJobStore = new PostgresPermitwiseJobStore();
