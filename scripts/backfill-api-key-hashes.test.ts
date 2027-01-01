/**
 * ============================================================
 * FILE: scripts/backfill-api-key-hashes.test.ts
 * PURPOSE:
 *   Deterministic unit tests for `scripts/backfill-api-key-hashes.ts`,
 *   verifying idempotent backfill of `/api_key_hashes/{tokenHash}` from
 *   existing active `/tenants/{tenantId}/api_keys/{keyId}` records.
 *
 * RESPONSIBILITIES:
 *   - Verify missing hash records are created for active keys across tenants
 *   - Verify backfilled keys immediately authenticate via `verifyTenantApiKey`
 *   - Verify idempotency (second run creates 0 records and commits 0 batches)
 *   - Verify revoked keys are skipped and existing revoked hashes are never resurrected
 *   - Verify `--dry-run`, `--tenant`, batch chunking, and missing-hash safety
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hashApiKey, verifyTenantApiKey } from '../src/server/apiKeyAuth.ts';
import {
  backfillApiKeyHashes,
  type ApiKeyBackfillFirestoreLike,
  type ApiKeyDocRefLike,
} from './backfill-api-key-hashes.ts';

type StoredDoc = Record<string, unknown>;

function makeBackfillDb(
  initialTenants: Record<string, Record<string, StoredDoc>>,
  initialHashes: Record<string, StoredDoc> = {},
) {
  const tenants = new Map<string, Map<string, StoredDoc>>();
  for (const [tenantId, keys] of Object.entries(initialTenants)) {
    tenants.set(tenantId, new Map(Object.entries(keys).map(([k, v]) => [k, { ...v }])));
  }

  const hashes = new Map<string, StoredDoc>(
    Object.entries(initialHashes).map(([h, v]) => [h, { ...v }]),
  );

  let commitCount = 0;

  const db = {
    collection(name: string) {
      if (name === 'tenants') {
        return {
          async get() {
            const docs = Array.from(tenants.keys()).map((id) => ({ id }));
            return {
              docs,
              forEach(cb: (doc: { id: string }) => void) {
                docs.forEach(cb);
              },
            };
          },
          doc(tenantId: string) {
            return {
              id: tenantId,
              async get() {
                return { id: tenantId, exists: tenants.has(tenantId), data: () => ({}) };
              },
              collection(subName: string) {
                assert.equal(subName, 'api_keys');
                return {
                  async get() {
                    const map = tenants.get(tenantId) ?? new Map<string, StoredDoc>();
                    const docs = Array.from(map.entries()).map(([id, data]) => ({
                      id,
                      exists: true,
                      data: () => ({ ...data }),
                    }));
                    return {
                      docs,
                      forEach(cb: (doc: (typeof docs)[number]) => void) {
                        docs.forEach(cb);
                      },
                    };
                  },
                  doc(keyId: string) {
                    return {
                      id: keyId,
                      async get() {
                        const data = tenants.get(tenantId)?.get(keyId);
                        return { id: keyId, exists: Boolean(data), data: () => (data ? { ...data } : undefined) };
                      },
                      async set(payload: StoredDoc, opts?: { merge?: boolean }) {
                        const map = tenants.get(tenantId) ?? new Map<string, StoredDoc>();
                        tenants.set(tenantId, map);
                        const existing = map.get(keyId);
                        map.set(keyId, opts?.merge && existing ? { ...existing, ...payload } : { ...payload });
                      },
                    };
                  },
                };
              },
            };
          },
        };
      }

      assert.equal(name, 'api_key_hashes');
      return {
        doc(tokenHash: string) {
          return {
            id: tokenHash,
            async get() {
              const data = hashes.get(tokenHash);
              return {
                id: tokenHash,
                exists: Boolean(data),
                data: () => (data ? { ...data } : undefined),
              };
            },
          };
        },
      };
    },
    batch() {
      const writes: Array<{ hash: string; data: StoredDoc }> = [];
      return {
        set(ref: ApiKeyDocRefLike, data: StoredDoc) {
          assert.ok(ref.id, 'hash doc ref must have an id');
          writes.push({ hash: ref.id, data: { ...data } });
        },
        async commit() {
          for (const w of writes) {
            hashes.set(w.hash, { ...w.data });
          }
          commitCount += 1;
        },
      };
    },
  };

  return {
    db: db as unknown as ApiKeyBackfillFirestoreLike,
    rawDb: db,
    tenants,
    hashes,
    getCommitCount: () => commitCount,
  };
}

test('backfillApiKeyHashes populates missing active hashes, skips revoked/invalid keys, and is idempotent', async () => {
  const tokenActiveA = 'cw_live_active_tenant_a_1111111111111111111111111111';
  const tokenActiveB = 'cw_live_active_tenant_b_2222222222222222222222222222';
  const tokenRevoked = 'cw_live_revoked_tenant_a_333333333333333333333333333';
  const tokenAlreadySynced = 'cw_live_synced_tenant_a_4444444444444444444444444444';
  const tokenRevokedHash = 'cw_live_revoked_hash_5555555555555555555555555555555';

  const hashA = hashApiKey(tokenActiveA);
  const hashB = hashApiKey(tokenActiveB);
  const hashRevoked = hashApiKey(tokenRevoked);
  const hashSynced = hashApiKey(tokenAlreadySynced);
  const hashRevokedExisting = hashApiKey(tokenRevokedHash);

  const { db, rawDb, hashes, tenants } = makeBackfillDb(
    {
      'tenant-A': {
        'key-a1': {
          id: 'key-a1',
          tenantId: 'tenant-A',
          name: 'Active A',
          tokenHash: hashA,
          keyPrefix: 'cw_live_acti',
          last4: '1111',
          status: 'active',
          createdBy: 'u-a',
          createdAt: '2026-12-01T00:00:00.000Z',
          revokedAt: null,
          revokedBy: null,
        },
        'key-revoked': {
          id: 'key-revoked',
          tenantId: 'tenant-A',
          name: 'Revoked A',
          tokenHash: hashRevoked,
          keyPrefix: 'cw_live_revo',
          last4: '3333',
          status: 'revoked',
          createdBy: 'u-a',
          createdAt: '2026-12-01T00:00:00.000Z',
          revokedAt: '2026-12-02T00:00:00.000Z',
          revokedBy: 'u-a',
        },
        'key-synced': {
          id: 'key-synced',
          tenantId: 'tenant-A',
          name: 'Already Synced',
          tokenHash: hashSynced,
          keyPrefix: 'cw_live_sync',
          last4: '4444',
          status: 'active',
          createdBy: 'u-a',
          createdAt: '2026-12-01T00:00:00.000Z',
          revokedAt: null,
          revokedBy: null,
        },
        'key-missing-hash': {
          id: 'key-missing-hash',
          tenantId: 'tenant-A',
          name: 'Broken Legacy',
          status: 'active',
          revokedAt: null,
        },
        'key-revoked-hash-doc': {
          id: 'key-revoked-hash-doc',
          tenantId: 'tenant-A',
          name: 'Drifted Active With Revoked Hash',
          tokenHash: hashRevokedExisting,
          keyPrefix: 'cw_live_revo',
          last4: '5555',
          status: 'active',
          revokedAt: null,
        },
      },
      'tenant-B': {
        'key-b1': {
          id: 'key-b1',
          tenantId: 'tenant-B',
          name: 'Active B',
          tokenHash: hashB,
          keyPrefix: 'cw_live_acti',
          last4: '2222',
          status: 'active',
          createdBy: 'u-b',
          createdAt: '2026-12-03T00:00:00.000Z',
          revokedAt: null,
          revokedBy: null,
        },
      },
    },
    {
      [hashSynced]: {
        keyId: 'key-synced',
        tenantId: 'tenant-A',
        name: 'Already Synced',
        keyPrefix: 'cw_live_sync',
        last4: '4444',
        status: 'active',
        createdBy: 'u-a',
        createdAt: '2026-12-01T00:00:00.000Z',
        revokedAt: null,
        revokedBy: null,
      },
      [hashRevokedExisting]: {
        keyId: 'key-revoked-hash-doc',
        tenantId: 'tenant-A',
        status: 'revoked',
        revokedAt: '2026-12-05T00:00:00.000Z',
        revokedBy: 'u-sec',
      },
    },
  );

  // First run: creates hashA and hashB only
  const firstSummary = await backfillApiKeyHashes(db, { batchSize: 1 });
  assert.deepEqual(firstSummary, {
    tenantsScanned: 2,
    keysScanned: 6,
    created: 2,
    updated: 0,
    revokedSynced: 0,
    skippedExisting: 1,
    skippedRevoked: 2,
    skippedMalformed: 1,
    batchesCommitted: 2,
    dryRun: false,
  });

  assert.equal(hashes.has(hashA), true);
  assert.equal(hashes.has(hashB), true);
  assert.equal(hashes.has(hashRevoked), false, 'revoked keys must never be backfilled');
  assert.equal(hashes.get(hashRevokedExisting)?.status, 'revoked', 'revoked hash must never be resurrected');
  assert.equal('token' in (hashes.get(hashA) ?? {}), false, 'plaintext token must never be written');

  // Verify backfilled key authenticates end-to-end and updates lastUsedAt on api_keys
  const verifyNow = new Date('2026-12-30T09:00:00.000Z');
  const verified = await verifyTenantApiKey(tokenActiveA, {
    getDb: () => rawDb,
    now: () => verifyNow,
  });
  assert.equal(verified.valid, true);
  if (verified.valid) {
    assert.equal(verified.tenantId, 'tenant-A');
    assert.equal(verified.keyId, 'key-a1');
  }
  assert.equal(tenants.get('tenant-A')?.get('key-a1')?.lastUsedAt, verifyNow.toISOString());

  // Second run: completely idempotent (0 created, 0 batches committed)
  const secondSummary = await backfillApiKeyHashes(db);
  assert.deepEqual(secondSummary, {
    tenantsScanned: 2,
    keysScanned: 6,
    created: 0,
    updated: 0,
    revokedSynced: 0,
    skippedExisting: 3,
    skippedRevoked: 2,
    skippedMalformed: 1,
    batchesCommitted: 0,
    dryRun: false,
  });
});

test('backfillApiKeyHashes respects dryRun and single-tenant filter', async () => {
  const hashA = hashApiKey('cw_live_dryrun_tenant_a_1111111111111111111111111111');
  const hashB = hashApiKey('cw_live_dryrun_tenant_b_2222222222222222222222222222');

  const { db, hashes, getCommitCount } = makeBackfillDb({
    'tenant-A': {
      'key-a': { id: 'key-a', tenantId: 'tenant-A', name: 'A', tokenHash: hashA, status: 'active', revokedAt: null },
    },
    'tenant-B': {
      'key-b': { id: 'key-b', tenantId: 'tenant-B', name: 'B', tokenHash: hashB, status: 'active', revokedAt: null },
    },
  });

  const drySummary = await backfillApiKeyHashes(db, { dryRun: true });
  assert.equal(drySummary.created, 2);
  assert.equal(drySummary.batchesCommitted, 0);
  assert.equal(hashes.size, 0);
  assert.equal(getCommitCount(), 0);

  const singleTenantSummary = await backfillApiKeyHashes(db, { tenantId: 'tenant-B' });
  assert.equal(singleTenantSummary.tenantsScanned, 1);
  assert.equal(singleTenantSummary.created, 1);
  assert.equal(hashes.has(hashB), true);
  assert.equal(hashes.has(hashA), false);
});
