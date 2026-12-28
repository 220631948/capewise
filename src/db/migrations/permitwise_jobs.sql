/**
 * ============================================================
 * FILE: src/db/migrations/permitwise_jobs.sql
 * PURPOSE:
 *   Idempotent PostgreSQL migration creating the `permitwise_jobs` table
 *   and operational indexes for persistent PermitWise asynchronous
 *   feasibility assessment jobs (PBI-034 / ADR-0018).
 *
 * RESPONSIBILITIES:
 *   - Create `permitwise_jobs` with strict tenant scoping, stage progress,
 *     JSONB proposal/result/error/version metadata, and deduplication hash.
 *   - Index `(dedupe_hash, status)` for in-flight deduplication lookups.
 *   - Index `(tenant_id, job_id)` for fail-closed tenant-scoped polling.
 *   - Index `(status, started_at)` for bounded stalled-job recovery scans.
 *
 * ARCHITECTURE ROLE:
 *   Additive SQL migration aligned with `permitwiseJobs` in `src/db/schema.ts`
 *   and consumed by `PostgresPermitwiseJobStore` (`src/db/permitwiseJobStore.ts`).
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial migration replacing ephemeral in-memory job store.
 * ============================================================
 */

CREATE TABLE IF NOT EXISTS permitwise_jobs (
  job_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  sg26 TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'QUEUED',
  current_stage TEXT NOT NULL DEFAULT 'QUEUED',
  stage_progress_percent INTEGER NOT NULL DEFAULT 0,
  proposal JSONB,
  webhook_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  execution_duration_ms INTEGER,
  retries INTEGER NOT NULL DEFAULT 0,
  max_retries INTEGER NOT NULL DEFAULT 2,
  error JSONB,
  result JSONB,
  version_pinned JSONB NOT NULL,
  dedupe_hash TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_permitwise_jobs_dedupe_status
  ON permitwise_jobs (dedupe_hash, status);

CREATE INDEX IF NOT EXISTS idx_permitwise_jobs_tenant_job
  ON permitwise_jobs (tenant_id, job_id);

CREATE INDEX IF NOT EXISTS idx_permitwise_jobs_status_started
  ON permitwise_jobs (status, started_at);
