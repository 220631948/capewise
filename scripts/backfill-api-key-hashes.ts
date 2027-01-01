/**
 * ============================================================
 * FILE: scripts/backfill-api-key-hashes.ts
 * PURPOSE:
 *   Idempotent Firestore backfill utility that synchronizes existing
 *   `/tenants/{tenantId}/api_keys/{keyId}` records into the
 *   `/api_key_hashes/{tokenHash}` verification lookup collection so
 *   previously issued `cw_live_*` API keys authenticate without re-creation.
 *
 * RESPONSIBILITIES:
 *   - Scan `/tenants/{tenantId}/api_keys/*` across all tenants (or a single `--tenant` / `--tenant-id`)
 *   - Populate missing `/api_key_hashes/{tokenHash}` lookup records for active keys
 *   - Reconcile stale active hash records whose source tenant key is revoked
 *   - Never resurrect an existing revoked hash record
 *   - Skip already-synchronized records so repeated runs are strictly idempotent
 *   - Batch Firestore writes below Firestore's 500-op batch cap (default 400)
 *   - Never log plaintext tokens or full token hashes
 *   - Export `backfillApiKeyHashes` for deterministic unit testing
 *
 * ARCHITECTURE ROLE:
 *   Operational migration tooling invoked via:
 *     `npx tsx scripts/backfill-api-key-hashes.ts [--dry-run] [--tenant-id <id>] [--batch-size <n>]`
 *
 * KEY ELEMENTS:
 *   - backfillApiKeyHashes
 *   - ApiKeyHashBackfillOptions, ApiKeyHashBackfillSummary
 *   - ApiKeyBackfillFirestoreLike, ApiKeyDocRefLike
 *
 * DEPENDENCIES:
 *   - firebase-admin/app, firebase-admin/firestore
 *   - node:fs, node:path, node:url
 *   - ../src/server/apiKeyAuth.ts (API_KEY_PREFIX)
 *   - ../src/server/routes/apiKeysRoutes.ts (type-only StoredApiKeyHashDoc)
 *
 * DATA FLOW:
 *   Input: Firestore `/tenants/{tenantId}/api_keys/{keyId}` documents
 *   Output: Batched writes to `/api_key_hashes/{tokenHash}` + summary counters
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Initial implementation for unified tenant API key hash sync.
 *
 * AI AGENT NOTES:
 *   - Never log or persist plaintext API tokens.
 *   - Guard CLI execution behind an explicit entrypoint check so importing
 *     `backfillApiKeyHashes` in unit tests never boots Firebase.
 * ============================================================
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { API_KEY_PREFIX } from '../src/server/apiKeyAuth.ts';
import type { StoredApiKeyHashDoc } from '../src/server/routes/apiKeysRoutes.ts';

export const DEFAULT_API_KEY_BACKFILL_BATCH_SIZE = 400;
const SHA256_HEX_RE = /^[a-f0-9]{64}$/i;

export interface ApiKeyDocSnapshotLike {
  id: string;
  exists?: boolean;
  data(): Record<string, unknown> | undefined;
}

export interface ApiKeyDocRefLike {
  id?: string;
  get(): Promise<ApiKeyDocSnapshotLike>;
}

export interface ApiKeyBackfillBatchLike {
  set(ref: ApiKeyDocRefLike, data: Record<string, unknown>, options?: { merge?: boolean }): void;
  commit(): Promise<unknown>;
}

export interface ApiKeyBackfillFirestoreLike {
  collection(name: string): {
    get?(): Promise<{
      docs?: Array<{ id: string }>;
      forEach?(cb: (doc: { id: string }) => void): void;
    }>;
    doc(id: string): ApiKeyDocRefLike & {
      collection?(subName: string): {
        get(): Promise<{
          docs?: ApiKeyDocSnapshotLike[];
          forEach?(cb: (doc: ApiKeyDocSnapshotLike) => void): void;
        }>;
      };
    };
  };
  batch(): ApiKeyBackfillBatchLike;
}

export interface ApiKeyHashBackfillOptions {
  dryRun?: boolean;
  tenantId?: string;
  batchSize?: number;
}

export type ApiKeyBackfillOptions = ApiKeyHashBackfillOptions;

export interface ApiKeyHashBackfillSummary {
  tenantsScanned: number;
  keysScanned: number;
  created: number;
  updated: number;
  revokedSynced: number;
  skippedExisting: number;
  skippedRevoked: number;
  skippedMalformed: number;
  batchesCommitted: number;
  dryRun: boolean;
}

export type ApiKeyBackfillSummary = ApiKeyHashBackfillSummary;

function collectDocs<T>(snapshot: { docs?: T[]; forEach?(cb: (doc: T) => void): void }): T[] {
  if (Array.isArray(snapshot.docs)) {
    return snapshot.docs;
  }
  const items: T[] = [];
  snapshot.forEach?.((doc) => items.push(doc));
  return items;
}

function normalizeOptionalString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function hashDocMatchesExpected(
  existing: Record<string, unknown>,
  expected: StoredApiKeyHashDoc,
): boolean {
  return (
    existing.keyId === expected.keyId &&
    existing.tenantId === expected.tenantId &&
    existing.name === expected.name &&
    existing.keyPrefix === expected.keyPrefix &&
    existing.status === expected.status &&
    (existing.createdBy ?? null) === expected.createdBy &&
    (existing.createdAt ?? '') === expected.createdAt &&
    (existing.revokedAt ?? null) === expected.revokedAt &&
    (existing.revokedBy ?? null) === expected.revokedBy
  );
}

/**
 * Idempotently backfills `/api_key_hashes/{tokenHash}` from
 * `/tenants/{tenantId}/api_keys/{keyId}` documents.
 */
export async function backfillApiKeyHashes(
  db: ApiKeyBackfillFirestoreLike | any,
  options: ApiKeyHashBackfillOptions = {},
): Promise<ApiKeyHashBackfillSummary> {
  const dryRun = Boolean(options.dryRun);
  const requestedTenantId = normalizeOptionalString(options.tenantId);
  const rawBatchSize = options.batchSize ?? DEFAULT_API_KEY_BACKFILL_BATCH_SIZE;
  const batchSize = Math.max(1, Math.min(450, Math.floor(rawBatchSize)));

  const summary: ApiKeyHashBackfillSummary = {
    tenantsScanned: 0,
    keysScanned: 0,
    created: 0,
    updated: 0,
    revokedSynced: 0,
    skippedExisting: 0,
    skippedRevoked: 0,
    skippedMalformed: 0,
    batchesCommitted: 0,
    dryRun,
  };

  let tenantIds: string[];
  if (requestedTenantId) {
    tenantIds = [requestedTenantId];
  } else {
    const tenantsCollection = db.collection('tenants');
    const tenantsSnap = tenantsCollection.get ? await tenantsCollection.get() : { docs: [] };
    tenantIds = collectDocs<{ id: string }>(tenantsSnap).map((doc) => doc.id);
  }

  let batch = dryRun ? null : db.batch();
  let pendingOps = 0;

  const flushBatch = async () => {
    if (dryRun || !batch || pendingOps === 0) return;
    await batch.commit();
    summary.batchesCommitted += 1;
    batch = db.batch();
    pendingOps = 0;
  };

  for (const tenantId of tenantIds) {
    summary.tenantsScanned += 1;
    const apiKeysCol = db.collection('tenants').doc(tenantId).collection?.('api_keys');
    if (!apiKeysCol) continue;

    const keysSnap = await apiKeysCol.get();
    const keyDocs = collectDocs<ApiKeyDocSnapshotLike>(keysSnap);

    for (const keyDoc of keyDocs) {
      summary.keysScanned += 1;
      const data = (keyDoc.data?.() ?? {}) as Record<string, unknown>;
      const keyId = normalizeOptionalString(data.id) ?? keyDoc.id;
      const tokenHash = normalizeOptionalString(data.tokenHash);

      if (!tokenHash || !SHA256_HEX_RE.test(tokenHash)) {
        summary.skippedMalformed += 1;
        continue;
      }

      const recordTenantId = normalizeOptionalString(data.tenantId) ?? tenantId;
      if (recordTenantId !== tenantId) {
        summary.skippedMalformed += 1;
        continue;
      }

      const isActive = data.status === 'active' && (data.revokedAt === null || data.revokedAt === undefined);
      const hashDocRef = db.collection('api_key_hashes').doc(tokenHash);
      const hashSnap = await hashDocRef.get();

      if (!isActive) {
        if (!hashSnap?.exists) {
          summary.skippedRevoked += 1;
          continue;
        }
        const existingHash = (hashSnap.data?.() ?? {}) as Record<string, unknown>;
        if (existingHash.status === 'revoked' && existingHash.revokedAt !== null && existingHash.revokedAt !== undefined) {
          summary.skippedRevoked += 1;
          continue;
        }
        const revokedPayload = {
          keyId,
          tenantId,
          status: 'revoked' as const,
          revokedAt: normalizeOptionalString(data.revokedAt) ?? new Date().toISOString(),
          revokedBy: normalizeOptionalString(data.revokedBy),
        };
        if (!dryRun && batch) {
          batch.set(hashDocRef, revokedPayload, { merge: true });
          pendingOps += 1;
          if (pendingOps >= batchSize) {
            await flushBatch();
          }
        }
        summary.revokedSynced += 1;
        continue;
      }

      const expectedHashDoc: StoredApiKeyHashDoc = {
        keyId,
        tenantId,
        name: normalizeOptionalString(data.name) ?? 'API Key',
        keyPrefix: normalizeOptionalString(data.keyPrefix) ?? API_KEY_PREFIX,
        last4: typeof data.last4 === 'string' ? data.last4 : '',
        status: 'active',
        createdBy: normalizeOptionalString(data.createdBy),
        createdAt: normalizeOptionalString(data.createdAt) ?? '',
        revokedAt: null,
        revokedBy: null,
      };

      if (hashSnap?.exists) {
        const existingHash = (hashSnap.data?.() ?? {}) as Record<string, unknown>;
        if (existingHash.status === 'revoked' || (existingHash.revokedAt ?? null) !== null) {
          // Never resurrect an already-revoked hash record.
          summary.skippedRevoked += 1;
          continue;
        }
        if (hashDocMatchesExpected(existingHash, expectedHashDoc)) {
          summary.skippedExisting += 1;
          continue;
        }
        if (!dryRun && batch) {
          batch.set(hashDocRef, expectedHashDoc, { merge: true });
          pendingOps += 1;
          if (pendingOps >= batchSize) {
            await flushBatch();
          }
        }
        summary.updated += 1;
        continue;
      }

      if (!dryRun && batch) {
        batch.set(hashDocRef, expectedHashDoc);
        pendingOps += 1;
        if (pendingOps >= batchSize) {
          await flushBatch();
        }
      }
      summary.created += 1;
    }
  }

  await flushBatch();
  return summary;
}

function initAdminFirestore() {
  let projectId = process.env.GOOGLE_CLOUD_PROJECT || process.env.GCLOUD_PROJECT;
  let databaseId = '(default)';

  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (fs.existsSync(configPath)) {
    const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    if (config.projectId) projectId = config.projectId;
    if (config.firestoreDatabaseId) databaseId = config.firestoreDatabaseId;
  }

  const appName = 'capewise-api-key-hash-backfill';
  let app = getApps().find((a) => a.name === appName);
  if (!app) {
    const serviceAccountKey = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
    const serviceAccountPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;
    if (serviceAccountKey) {
      app = initializeApp(
        { credential: cert(JSON.parse(serviceAccountKey)), projectId },
        appName,
      );
    } else if (serviceAccountPath && fs.existsSync(serviceAccountPath)) {
      const raw = JSON.parse(fs.readFileSync(path.resolve(serviceAccountPath), 'utf8'));
      app = initializeApp({ credential: cert(raw), projectId }, appName);
    } else {
      app = initializeApp(projectId ? { projectId } : undefined, appName);
    }
  }

  return databaseId && databaseId !== '(default)'
    ? getFirestore(app, databaseId)
    : getFirestore(app);
}

function parseCliArgs(argv: string[]): ApiKeyHashBackfillOptions {
  const opts: ApiKeyHashBackfillOptions = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') {
      opts.dryRun = true;
    } else if ((arg === '--tenant-id' || arg === '--tenant') && argv[i + 1]) {
      opts.tenantId = argv[++i];
    } else if (arg.startsWith('--tenant=')) {
      opts.tenantId = arg.slice('--tenant='.length).trim();
    } else if (arg.startsWith('--tenant-id=')) {
      opts.tenantId = arg.slice('--tenant-id='.length).trim();
    } else if (arg === '--batch-size' && argv[i + 1]) {
      const parsed = Number(argv[++i]);
      if (Number.isFinite(parsed) && parsed > 0) {
        opts.batchSize = parsed;
      }
    } else if (arg.startsWith('--batch-size=')) {
      const parsed = Number(arg.slice('--batch-size='.length));
      if (Number.isFinite(parsed) && parsed > 0) {
        opts.batchSize = parsed;
      }
    }
  }
  return opts;
}

const isEntrypoint =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isEntrypoint) {
  const options = parseCliArgs(process.argv.slice(2));
  const db = initAdminFirestore();
  backfillApiKeyHashes(db, options)
    .then((summary) => {
      console.log(JSON.stringify({ ok: true, ...summary }, null, 2));
    })
    .catch((err) => {
      console.error('[backfill-api-key-hashes] Failed:', err instanceof Error ? err.message : String(err));
      process.exitCode = 1;
    });
}
