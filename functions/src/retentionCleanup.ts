/**
 * ============================================================
 * FILE: functions/src/retentionCleanup.ts
 * PURPOSE:
 *   Scheduled Firebase Cloud Function (`onSchedule('every 24 hours')`)
 *   that purges expired `import_jobs/{jobId}/rows` chunks and stale
 *   unconsented `property_leads` documents in Firestore according to
 *   POPIA retention policy, recording append-only `retention_purge`
 *   audit entries and logging structured completion metrics.
 *
 * RESPONSIBILITIES:
 *   - Run daily via Cloud Scheduler (`scheduledPopiaRetentionCleanup`).
 *   - Delete expired `import_jobs/{jobId}/rows/*` chunk documents where
 *     `retentionExpiresAtMs <= now` and mark `rowsPurgedAt` + `rowChunkCount: 0`.
 *   - Delete expired or stale unconsented `property_leads` where
 *     `retentionExpiresAt <= now` or `s18NoticeStatus == 'pending'` older than 30 days.
 *   - Record append-only `retention_purge` audit logs in `popia_consent_audit`
 *     without retaining any erased PII.
 *
 * ARCHITECTURE ROLE:
 *   Standalone Firebase Functions scheduled job re-exported from
 *   `functions/src/index.ts`. Self-contained so `functions/` builds
 *   independently without root `node_modules/`.
 *
 * KEY ELEMENTS:
 *   - executeFirestoreRetentionCleanup(db, now?)
 *   - scheduledPopiaRetentionCleanup (onSchedule)
 *
 * DEPENDENCIES:
 *   - firebase-functions/v2/scheduler (onSchedule)
 *   - firebase-admin/firestore (Firestore type)
 *   - ./admin (getAdminDb)
 *
 * DATA FLOW:
 *   Input: Cloud Scheduler tick (every 24 hours)
 *   Output: Purged Firestore docs + `popia_consent_audit` records + structured log metrics
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial scheduled POPIA retention cleanup function.
 *
 * AI AGENT NOTES:
 *   - Keep self-contained within `functions/src/` (no imports from `../../src/`).
 *   - Never log raw contact details from purged leads.
 * ============================================================
 */

import { onSchedule } from 'firebase-functions/v2/scheduler';
import type { Firestore } from 'firebase-admin/firestore';
import { getAdminDb } from './admin';

const FIRESTORE_DELETE_BATCH_LIMIT = 400;
const UNCONSENTED_LEAD_RETENTION_DAYS = 30;

export interface ScheduledRetentionMetrics {
  startedAt: string;
  completedAt: string;
  durationMs: number;
  expiredImportJobsProcessed: number;
  importRowChunksDeleted: number;
  staleLeadsPurged: number;
}

function isLeadExpired(data: Record<string, unknown>, nowMs: number, unconsentedCutoffMs: number): boolean {
  const retentionMs = typeof data.retentionExpiresAt === 'string' ? Date.parse(data.retentionExpiresAt) : NaN;
  if (Number.isFinite(retentionMs) && retentionMs <= nowMs) {
    return true;
  }
  const s18Status = typeof data.s18NoticeStatus === 'string' ? data.s18NoticeStatus : 'pending';
  const createdMs = typeof data.createdAt === 'string' ? Date.parse(data.createdAt) : NaN;
  if (s18Status === 'pending' && Number.isFinite(createdMs) && createdMs <= unconsentedCutoffMs) {
    return true;
  }
  return false;
}

export async function executeFirestoreRetentionCleanup(
  db: Firestore,
  now: Date = new Date(),
): Promise<ScheduledRetentionMetrics> {
  const startedAtMs = now.getTime();
  const startedAt = now.toISOString();
  const unconsentedCutoffMs = startedAtMs - UNCONSENTED_LEAD_RETENTION_DAYS * 24 * 60 * 60 * 1000;

  let expiredImportJobsProcessed = 0;
  let importRowChunksDeleted = 0;
  let staleLeadsPurged = 0;
  const affectedTenants = new Set<string>();

  // 1. Purge expired import_jobs row chunks
  const jobsSnap = await db.collection('import_jobs').get();
  for (const jobDoc of jobsSnap.docs) {
    const data = jobDoc.data() as Record<string, unknown>;
    if (data.rowsPurgedAt) continue;

    const expiresMs =
      typeof data.retentionExpiresAtMs === 'number'
        ? data.retentionExpiresAtMs
        : typeof data.retentionExpiresAt === 'string'
          ? Date.parse(data.retentionExpiresAt)
          : NaN;

    if (!Number.isFinite(expiresMs) || expiresMs > startedAtMs) continue;

    const rowsSnap = await jobDoc.ref.collection('rows').get();
    for (let i = 0; i < rowsSnap.docs.length; i += FIRESTORE_DELETE_BATCH_LIMIT) {
      const slice = rowsSnap.docs.slice(i, i + FIRESTORE_DELETE_BATCH_LIMIT);
      const batch = db.batch();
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

  // 2. Purge stale unconsented / expired property_leads
  const leadsSnap = await db.collection('property_leads').get();
  const expiredLeads = leadsSnap.docs.filter((doc) =>
    isLeadExpired(doc.data() as Record<string, unknown>, startedAtMs, unconsentedCutoffMs),
  );

  for (let i = 0; i < expiredLeads.length; i += FIRESTORE_DELETE_BATCH_LIMIT) {
    const slice = expiredLeads.slice(i, i + FIRESTORE_DELETE_BATCH_LIMIT);
    const batch = db.batch();
    for (const leadDoc of slice) {
      const leadData = leadDoc.data() as Record<string, unknown>;
      if (typeof leadData.tenantId === 'string' && leadData.tenantId) {
        affectedTenants.add(leadData.tenantId);
      }
      batch.delete(leadDoc.ref);
    }
    await batch.commit();
    staleLeadsPurged += slice.length;
  }

  // 3. Record append-only retention_purge audit entry per affected tenant
  for (const tenantId of affectedTenants) {
    const auditRef = db.collection('popia_consent_audit').doc();
    await auditRef.set({
      id: auditRef.id,
      tenantId,
      leadId: null,
      firestoreLeadId: null,
      subjectHash: 'batch:scheduled-retention-cleanup',
      eventType: 'retention_purge',
      lawfulBasis: null,
      source: null,
      actorUid: 'system:scheduled-retention-cleanup',
      actorEmail: null,
      metadata: {
        expiredImportJobsProcessed,
        importRowChunksDeleted,
        staleLeadsPurged,
      },
      createdAt: startedAt,
    });
  }

  const completedAtDate = new Date();
  const metrics: ScheduledRetentionMetrics = {
    startedAt,
    completedAt: completedAtDate.toISOString(),
    durationMs: Math.max(0, completedAtDate.getTime() - startedAtMs),
    expiredImportJobsProcessed,
    importRowChunksDeleted,
    staleLeadsPurged,
  };

  console.info('[POPIA-SCHEDULED-RETENTION] Completed:', JSON.stringify(metrics));
  return metrics;
}

export const scheduledPopiaRetentionCleanup = onSchedule('every 24 hours', async () => {
  const db = getAdminDb();
  await executeFirestoreRetentionCleanup(db);
});
