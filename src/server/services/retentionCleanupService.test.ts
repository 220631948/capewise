/**
 * ============================================================
 * FILE: src/server/services/retentionCleanupService.test.ts
 * PURPOSE:
 *   Unit tests for scheduled POPIA retention cleanup:
 *   verifies expired import_jobs row chunks and stale unconsented
 *   property_leads are purged and completion metrics + audit logged.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runRetentionCleanup } from './retentionCleanupService.ts';

test('runRetentionCleanup deletes expired import_jobs row chunks and stale unconsented leads', async () => {
  const nowMs = Date.UTC(2026, 6, 1);
  const pastIso = new Date(nowMs - 5 * 24 * 60 * 60 * 1000).toISOString();
  const futureIso = new Date(nowMs + 30 * 24 * 60 * 60 * 1000).toISOString();

  const importJobs = new Map<string, Record<string, any>>([
    ['job-expired', { tenantId: 't1', retentionExpiresAtMs: nowMs - 1000, rowsPurgedAt: null }],
    ['job-active', { tenantId: 't1', retentionExpiresAtMs: nowMs + 86400_000, rowsPurgedAt: null }],
  ]);
  const jobRows = new Map<string, Map<string, Record<string, any>>>([
    [
      'job-expired',
      new Map([
        ['chunk-0', { rows: [{ erfNumber: '1' }] }],
        ['chunk-1', { rows: [{ erfNumber: '2' }] }],
      ]),
    ],
    ['job-active', new Map([['chunk-0', { rows: [{ erfNumber: '3' }] }]])],
  ]);
  const leads = new Map<string, Record<string, any>>([
    ['lead-stale-pending', { tenantId: 't1', s18NoticeStatus: 'pending', retentionExpiresAt: pastIso }],
    ['lead-valid-sent', { tenantId: 't1', s18NoticeStatus: 'sent', retentionExpiresAt: futureIso }],
  ]);
  const auditDocs: Record<string, any>[] = [];

  const db = {
    batch: () => {
      const ops: Array<() => void> = [];
      return {
        delete: (ref: { __del?: () => void }) => {
          if (ref.__del) ops.push(ref.__del);
        },
        commit: async () => {
          for (const op of ops) op();
        },
      };
    },
    collection: (name: string) => {
      if (name === 'import_jobs') {
        const makeSnap = () => ({
          docs: Array.from(importJobs.entries()).map(([id, d]) => ({
            id,
            data: () => d,
            ref: {
              update: async (patch: Record<string, any>) => {
                importJobs.set(id, { ...d, ...patch });
              },
              collection: (sub: string) => ({
                get: async () => {
                  const subMap = sub === 'rows' ? jobRows.get(id) ?? new Map() : new Map();
                  return {
                    empty: subMap.size === 0,
                    docs: Array.from(subMap.entries()).map(([cid]) => ({
                      id: cid,
                      ref: {
                        __del: () => subMap.delete(cid),
                        delete: async () => {
                          subMap.delete(cid);
                        },
                      },
                    })),
                  };
                },
              }),
            },
          })),
        });
        return {
          where: () => ({ get: async () => makeSnap() }),
          get: async () => makeSnap(),
        };
      }
      if (name === 'property_leads') {
        const makeSnap = () => ({
          docs: Array.from(leads.entries()).map(([id, d]) => ({
            id,
            data: () => d,
            ref: {
              __del: () => leads.delete(id),
              delete: async () => {
                leads.delete(id);
              },
            },
          })),
        });
        return {
          where: () => ({ get: async () => makeSnap() }),
          get: async () => makeSnap(),
        };
      }
      if (name === 'popia_consent_audit') {
        return {
          doc: () => ({
            set: async (data: Record<string, any>) => {
              auditDocs.push(data);
            },
          }),
        };
      }
      throw new Error(`Unexpected collection ${name}`);
    },
  };

  const metrics = await runRetentionCleanup(db as any, {
    now: new Date(nowMs),
    actorUid: 'scheduler',
    sqlActive: false,
  });

  assert.strictEqual(metrics.expiredImportJobsProcessed, 1);
  assert.strictEqual(metrics.importRowChunksDeleted, 2);
  assert.strictEqual(metrics.staleLeadsPurgedFirestore, 1);
  assert.strictEqual(jobRows.get('job-expired')?.size, 0, 'expired job row chunks must be deleted');
  assert.strictEqual(jobRows.get('job-active')?.size, 1, 'active job row chunks must remain');
  assert.strictEqual(leads.has('lead-stale-pending'), false, 'stale lead must be deleted');
  assert.strictEqual(leads.has('lead-valid-sent'), true, 'active lead must remain');
  assert.strictEqual(auditDocs.length, 1);
  assert.strictEqual(auditDocs[0].eventType, 'retention_purge');
});
