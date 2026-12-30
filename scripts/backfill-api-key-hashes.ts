/**
 * ============================================================
 * FILE: scripts/backfill-api-key-hashes.ts
 * PURPOSE:
 *   One-time, idempotent Firestore backfill script that populates missing
 *   `/api_key_hashes/{tokenHash}` lookup records for existing active tenant
 *   keys stored under `/tenants/{tenantId}/api_keys/{keyId}` so previously
 *   issued `cw_live_*` API keys authenticate without re-creation.
 *
 * RESPONSIBILITIES:
 *   - Scan `/tenants/{tenantId}/api_keys` across all tenants (or one `--tenant`)
 *   - Skip revoked keys (`status === 'revoked'` or non-null `revokedAt`)
 *   - Skip keys missing a valid `tokenHash` without ever requiring plaintext tokens
 *   - Skip already-synced active hash records (idempotent re-runs) and never
 *     resurrect an existing revoked hash record
 *   - Batch Firestore writes safely below Firestore's 500-write batch cap
 *   - Support `--dry-run`, `--tenant=<tenantId>`, and `--batch-size=<n>` CLI flags
 *   - Export `backfillApiKeyHashes` for deterministic unit testing
 *
 * ARCHITECTURE ROLE:
 *   Operational migration tooling invoked via
 *   `npx tsx scripts/backfill-api-key-hashes.ts [--dry-run] [--tenant=<id>]`.
 *
 * KEY ELEMENTS:
 *   - backfillApiKeyHashes
 *   - ApiKeyBackfillSummary
 *   - ApiKeyBackfillOptions
 *
 * DEPENDENCIES:
 *   - firebase-admin/app, firebase-admin/firestore
 *   - node:fs, node:path, node:url
 *   - ../src/server/apiKeyAuth.ts (API_KEY_PREFIX)
 *   - ../src/server/routes/apiKeysRoutes.ts (StoredApiKeyHashDoc)
 *
 * DATA FLOW:
 *   Input:
 *     Existing `/tenants/{tenantId}/api_keys/{keyId}` documents containing `tokenHash`
 *   Output:
 *     Batched writes creating missing `/api_key_hashes/{tokenHash}` documents
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Initial idempotent backfill tool for API key hash lookup sync.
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

export interface ApiKeyBackfillOptions {
  dryRun?: boolean;
  tenantId?: string;
  batchSize?: number;
}

export interface ApiKeyBackfillSummary {
  tenantsScanned: number;
  keysScanned: number;
  created: number;
  skippedRevoked: number;
  skippedAlreadySynced: number;
  skippedMissingHash: number;
  skippedInactive: number;
  batchesCommitted: number;
}

function collectDocs<T>(snapshot: { docs?: T[]; forEach?(cb: (doc: T) => void): void }): T[] {
  if (Array.isArray(snapshot.docs)) {
    return snapshot.docs;
  }
  const items: T[] = [];
  snapshot.forEach?.((doc) => items.push(doc));
  return items;
}

function isValidTokenHash(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  return trimmed.length > 0 && !trimmed.includes('/');
}

/**
 * Backfills missing `/api_key_hashes/{tokenHash}` documents for active tenant
 * keys stored under `/tenants/{tenantId}/api_keys/{keyId}`.
 * Pure against `ApiKeyBackfillFirestoreLike` for deterministic unit testing.
 */
export async function backfillApiKeyHashes(
  db: ApiKeyBackfillFirestoreLike,
  options: ApiKeyBackfillOptions = {},
): Promise<ApiKeyBackfillSummary> {
  const dryRun = options.dryRun ?? false;
  const batchSize = Math.min(500, Math.max(1, options.batchSize ?? DEFAULT_API_KEY_BACKFILL_BATCH_SIZE));

  const summary: ApiKeyBackfillSummary = {
    tenantsScanned: 0,
    keysScanned: 0,
    created: 0,
    skippedRevoked: 0,
    skippedAlreadySynced: 0,
    skippedMissingHash: 0,
    skippedInactive: 0,
    batchesCommitted: 0,
  };

  let tenantIds: string[];
  if (options.tenantId && options.tenantId.trim()) {
    tenantIds = [options.tenantId.trim()];
  } else {
    const tenantsCollection = db.collection('tenants');
    const tenantsSnap = tenantsCollection.get ? await tenantsCollection.get() : { docs: [] };
    tenantIds = collectDocs(tenantsSnap).map((doc) => doc.id);
  }

  let batch = db.batch();
  let pendingInBatch = 0;

  for (const tenantId of tenantIds) {
    summary.tenantsScanned += 1;

    const apiKeysCol = db.collection('tenants').doc(tenantId).collection?.('api_keys');
    if (!apiKeysCol) continue;

    const keysSnap = await apiKeysCol.get();
    const keyDocs = collectDocs(keysSnap);

    for (const keyDoc of keyDocs) {
      summary.keysScanned += 1;
      const data = keyDoc.data() ?? {};

      const status = typeof data.status === 'string' ? data.status : '';
      const revokedAt = data.revokedAt ?? null;

      if (status === 'revoked' || revokedAt !== null) {
        summary.skippedRevoked += 1;
        continue;
      }

      if (status !== 'active') {
        summary.skippedInactive += 1;
        continue;
      }

      if (!isValidTokenHash(data.tokenHash)) {
        summary.skippedMissingHash += 1;
        continue;
      }

      const tokenHash = data.tokenHash.trim();
      const keyId = typeof data.id === 'string' && data.id.trim() ? data.id.trim() : keyDoc.id;
      const hashDocRef = db.collection('api_key_hashes').doc(tokenHash);
      const existingSnap = await hashDocRef.get();

      if (existingSnap?.exists) {
        const existingData = existingSnap.data() ?? {};
        if (existingData.status === 'revoked' || (existingData.revokedAt ?? null) !== null) {
          // Never resurrect an already-revoked hash record.
          summary.skippedRevoked += 1;
          continue;
        }
        if (
          existingData.status === 'active' &&
          existingData.keyId === keyId &&
          existingData.tenantId === tenantId
        ) {
          summary.skippedAlreadySynced += 1;
          continue;
        }
      }

      const hashRecord: StoredApiKeyHashDoc = {
        keyId,
        tenantId,
        name: typeof data.name === 'string' && data.name.trim() ? data.name.trim() : 'API Key',
        keyPrefix: typeof data.keyPrefix === 'string' && data.keyPrefix ? data.keyPrefix : API_KEY_PREFIX,
        last4: typeof data.last4 === 'string' ? data.last4 : '',
        status: 'active',
        createdBy: typeof data.createdBy === 'string' ? data.createdBy : null,
        createdAt: typeof data.createdAt === 'string' ? data.createdAt : '',
        revokedAt: null,
        revokedBy: null,
      };

      summary.created += 1;
      if (!dryRun) {
        batch.set(hashDocRef, hashRecord as unknown as Record<string, unknown>);
        pendingInBatch += 1;
        if (pendingInBatch >= batchSize) {
          await batch.commit();
          summary.batchesCommitted += 1;
          batch = db.batch();
          pendingInBatch = 0;
        }
      }
    }
  }

  if (!dryRun && pendingInBatch > 0) {
    await batch.commit();
    summary.batchesCommitted += 1;
  }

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
    if (serviceAccountKey) {
      app = initializeApp(
        { credential: cert(JSON.parse(serviceAccountKey)), projectId },
        appName,
      );
    } else {
      app = initializeApp({ projectId }, appName);
    }
  }

  return databaseId && databaseId !== '(default)'
    ? getFirestore(app, databaseId)
    : getFirestore(app);
}

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const tenantArg = args.find((a) => a.startsWith('--tenant='));
  const batchSizeArg = args.find((a) => a.startsWith('--batch-size='));

  const tenantId = tenantArg ? tenantArg.slice('--tenant='.length).trim() : undefined;
  const batchSize = batchSizeArg
    ? Number(batchSizeArg.slice('--batch-size='.length))
    : DEFAULT_API_KEY_BACKFILL_BATCH_SIZE;

  const db = initAdminFirestore();
  console.log(
    `[backfill-api-key-hashes] Starting (${dryRun ? 'DRY RUN' : 'LIVE'})${tenantId ? ` for tenant=${tenantId}` : ' for all tenants'}`,
  );
  const summary = await backfillApiKeyHashes(db as unknown as ApiKeyBackfillFirestoreLike, {
    dryRun,
    tenantId,
    batchSize,
  });

  console.log(
    `[backfill-api-key-hashes] Complete: tenants=${summary.tenantsScanned} keys=${summary.keysScanned} created=${summary.created} alreadySynced=${summary.skippedAlreadySynced} revoked=${summary.skippedRevoked} inactive=${summary.skippedInactive} missingHash=${summary.skippedMissingHash} batches=${summary.batchesCommitted}`,
  );
}

const isDirectEntrypoint =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectEntrypoint) {
  main().catch((err) => {
    console.error('[backfill-api-key-hashes] Fatal error:', err);
    process.exit(1);
  });
}
