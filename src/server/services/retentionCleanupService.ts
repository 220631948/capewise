/**
 * ============================================================
 * FILE: src/server/services/retentionCleanupService.ts
 * PURPOSE:
 *   Scheduled and on-demand POPIA retention cleanup engine that purges
 *   expired `import_jobs/{jobId}/rows` chunks and stale unconsented
 *   `property_leads` records across Firestore and PostgreSQL according
 *   to tenant retention policy, logging completion metrics and writing
 *   immutable `retention_purge` audit events (zero raw PII).
 *
 * RESPONSIBILITIES:
 *   - Identify `import_jobs` whose `retentionExpiresAtMs <= now` and
 *     whose row chunks have not yet been purged.
 *   - Delete expired `import_jobs/{jobId}/rows/*` chunk documents in
 *     Firestore batches and stamp `rowsPurgedAt` + `rowChunkCount: 0`.
 *   - Identify expired or stale unconsented `property_leads` across
 *     Firestore and PostgreSQL and delete them.
 *   - Record append-only `retention_purge` compliance audit entries.
 *   - Return structured completion metrics for monitoring and alerts.
 *
 * ARCHITECTURE ROLE:
 *   Consumed by POST /api/popia/retention/run (admin trigger) and mirrored
 *   in `functions/src/retentionCleanup.ts` (scheduled Cloud Function).
 *
 * KEY ELEMENTS:
 *   - RetentionCleanupMetrics, RetentionCleanupOptions
 *   - runRetentionCleanup(firestoreDb, options?)
 *
 * DEPENDENCIES:
 *   - drizzle-orm + ../../db/index.ts + ../../db/schema.ts
 *   - ./popiaComplianceService.ts (recordPopiaAuditEvent, UNCONSENTED_LEAD_RETENTION_DAYS)
 *
 * DATA FLOW:
 *   Input: Firestore instance + optional tenantId scope & reference clock
 *   Output: RetentionCleanupMetrics summary + append-only audit logs
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial implementation for POPIA retention enforcement.
 *
 * AI AGENT NOTES:
 *   - Never retain raw PII from purged leads in logs or audit metadata.
 *   - Batch Firestore deletes at <= 400 writes per batch.
 * ============================================================
 */

import { and, eq, lte } from 'drizzle-orm';
import { db as sqlDb, isSqlActive } from '../../db/index.ts';
import * as sqlSchema from '../../db/schema.ts';
import {
  UNCONSENTED_LEAD_RETENTION_DAYS,
  recordPopiaAuditEvent,
} from './popiaComplianceService.ts';

const FIRESTORE_DELETE_BATCH_LIMIT = 400;

export interface RetentionCleanupOptions {
  tenantId?: string | null;
  now?: Date;
  actorUid?: string;
  sqlActive?: boolean;
}

export interface RetentionCleanupMetrics {
  startedAt: string;
  completedAt: string;
  durationMs: number;
  tenantScope: string;
  expiredImportJobsProcessed: number;
  importRowChunksDeleted: number;
  staleLeadsPurgedFirestore: number;
  staleLeadsPurgedSql: number;
  errors: string[];
}

function isLeadExpiredOrStaleUnconsented(
  data: Record<string, unknown>,
  nowMs: number,
  unconsentedCutoffMs: number,
): boolean {
  const retentionExpiresAt = typeof data.retentionExpiresAt === 'string' ? Date.parse(data.retentionExpiresAt) : NaN;
  if (Number.isFinite(retentionExpiresAt) && retentionExpiresAt <= nowMs) {
    return true;
  }
  const s18Status = typeof data.s18NoticeStatus === 'string' ? data.s18NoticeStatus : 'pending';
  const createdAtMs = typeof data.createdAt === 'string' ? Date.parse(data.createdAt) : NaN;
  if (s18Status === 'pending' && Number.isFinite(createdAtMs) && createdAtMs <= unconsentedCutoffMs) {
    return true;
  }
  return false;
}

/**
 * Purges expired `import_jobs` row chunks and stale unconsented `property_leads`
 * across Firestore and PostgreSQL, returning completion metrics.
 */
export async function runRetentionCleanup(
  firestoreDb: any,
  options?: RetentionCleanupOptions,
): Promise<RetentionCleanupMetrics> {
  const startedAtDate = options?.now ?? new Date();
  const startedAtMs = startedAtDate.getTime();
  const startedAt = startedAtDate.toISOString();
  const tenantId = options?.tenantId?.trim() || null;
  const actorUid = options?.actorUid || 'system:retention-cleanup';
  const unconsentedCutoffMs = startedAtMs - UNCONSENTED_LEAD_RETENTION_DAYS * 24 * 60 * 60 * 1000;

  let expiredImportJobsProcessed = 0;
  let importRowChunksDeleted = 0;
  let staleLeadsPurgedFirestore = 0;
  let staleLeadsPurgedSql = 0;
  const errors: string[] = [];
  const affectedTenants = new Set<string>();

  // 1. Purge expired Firestore import_jobs row chunks
  if (firestoreDb && typeof firestoreDb.collection === 'function') {
    try {
      const jobsCollection = firestoreDb.collection('import_jobs');
      const jobsQuery = tenantId ? jobsCollection.where('tenantId', '==', tenantId) : jobsCollection;
      const jobsSnap = await jobsQuery.get();

      for (const jobDoc of jobsSnap.docs ?? []) {
        const data = (jobDoc.data() ?? {}) as Record<string, unknown>;
        if (data.rowsPurgedAt) continue;

        const expiresMs =
          typeof data.retentionExpiresAtMs === 'number'
            ? data.retentionExpiresAtMs
            : typeof data.retentionExpiresAt === 'string'
              ? Date.parse(data.retentionExpiresAt)
              : NaN;

        if (!Number.isFinite(expiresMs) || expiresMs > startedAtMs) continue;

        const rowsCol = jobDoc.ref.collection('rows');
        const rowsSnap = await rowsCol.get();
        const rowDocs = rowsSnap.docs ?? [];

        for (let i = 0; i < rowDocs.length; i += FIRESTORE_DELETE_BATCH_LIMIT) {
          const slice = rowDocs.slice(i, i + FIRESTORE_DELETE_BATCH_LIMIT);
          const batch = firestoreDb.batch();
          for (const chunkDoc of slice) {
            batch.delete(chunkDoc.ref);
          }
          await batch.commit();
          importRowChunksDeleted += slice.length;
        }

        await jobDoc.ref.update({
          rowsPurgedAt: startedAt,
          rowChunkCount: 0,
        });
        expiredImportJobsProcessed += 1;
        if (typeof data.tenantId === 'string' && data.tenantId) {
          affectedTenants.add(data.tenantId);
        }
      }
    } catch (err: unknown) {
      errors.push(`import_jobs_cleanup: ${err instanceof Error ? err.message : 'unknown error'}`);
    }

    // 2. Purge expired / stale unconsented Firestore property_leads
    try {
      const leadsCollection = firestoreDb.collection('property_leads');
      const leadsQuery = tenantId ? leadsCollection.where('tenantId', '==', tenantId) : leadsCollection;
      const leadsSnap = await leadsQuery.get();

      const expiredLeadDocs = (leadsSnap.docs ?? []).filter((doc: any) =>
        isLeadExpiredOrStaleUnconsented((doc.data() ?? {}) as Record<string, unknown>, startedAtMs, unconsentedCutoffMs),
      );

      for (let i = 0; i < expiredLeadDocs.length; i += FIRESTORE_DELETE_BATCH_LIMIT) {
        const slice = expiredLeadDocs.slice(i, i + FIRESTORE_DELETE_BATCH_LIMIT);
        const batch = firestoreDb.batch();
        for (const leadDoc of slice) {
          const leadData = (leadDoc.data() ?? {}) as Record<string, unknown>;
          if (typeof leadData.tenantId === 'string' && leadData.tenantId) {
            affectedTenants.add(leadData.tenantId);
          }
          batch.delete(leadDoc.ref);
        }
        await batch.commit();
        staleLeadsPurgedFirestore += slice.length;
      }
    } catch (err: unknown) {
      errors.push(`firestore_leads_cleanup: ${err instanceof Error ? err.message : 'unknown error'}`);
    }
  }

  // 3. Purge expired PostgreSQL property_leads
  const sqlEnabled = options?.sqlActive !== undefined ? options.sqlActive : await isSqlActive();
  if (sqlEnabled && sqlDb) {
    try {
      const condition = tenantId
        ? and(
            eq(sqlSchema.propertyLeads.tenantId, tenantId),
            lte(sqlSchema.propertyLeads.retentionExpiresAt, startedAtDate),
          )
        : lte(sqlSchema.propertyLeads.retentionExpiresAt, startedAtDate);

      const deleted = await sqlDb
        .delete(sqlSchema.propertyLeads)
        .where(condition)
        .returning({ id: sqlSchema.propertyLeads.id, tenantId: sqlSchema.propertyLeads.tenantId });
      staleLeadsPurgedSql = deleted.length;
      for (const row of deleted) {
        if (row.tenantId) affectedTenants.add(row.tenantId);
      }
    } catch (err: unknown) {
      errors.push(`sql_leads_cleanup: ${err instanceof Error ? err.message : 'unknown error'}`);
    }
  }

  // 4. Write append-only retention_purge audit entry per affected tenant (or scoped tenant)
  const auditTenants = affectedTenants.size > 0
    ? Array.from(affectedTenants)
    : tenantId
      ? [tenantId]
      : [];

  for (const tId of auditTenants) {
    await recordPopiaAuditEvent(
      {
        tenantId: tId,
        subjectHash: 'batch:retention-cleanup',
        eventType: 'retention_purge',
        actorUid,
        actorEmail: null,
        metadata: {
          expiredImportJobsProcessed,
          importRowChunksDeleted,
          staleLeadsPurgedFirestore,
          staleLeadsPurgedSql,
        },
      },
      firestoreDb,
      { sqlActive: sqlEnabled },
    );
  }

  const completedAtDate = new Date();
  const metrics: RetentionCleanupMetrics = {
    startedAt,
    completedAt: completedAtDate.toISOString(),
    durationMs: Math.max(0, completedAtDate.getTime() - startedAtMs),
    tenantScope: tenantId || 'all',
    expiredImportJobsProcessed,
    importRowChunksDeleted,
    staleLeadsPurgedFirestore,
    staleLeadsPurgedSql,
    errors,
  };

  console.info('[POPIA-RETENTION] Cleanup completed:', JSON.stringify(metrics));
  return metrics;
}
