/**
 * ============================================================
 * FILE: src/lib/__tests__/safeFirestoreBatch.unit.test.ts
 * PURPOSE:
 *   Unit tests for commitSetBatch in src/lib/safeFirestore.ts covering
 *   chunked writeBatch commits, payload sanitization, auth readiness,
 *   and error normalization.
 *
 * RESPONSIBILITIES:
 *   - Verify 0 operations issue 0 commits
 *   - Verify 450 operations issue 1 batch commit and 500 operations issue 2
 *     batch commits (450 + 50), staying within Firestore's 500-op limit
 *   - Verify 901 operations issue 3 batch commits (450 + 450 + 1)
 *   - Verify sanitizeForFirestore strips undefined values before batch.set
 *   - Verify waitForAuthToBeReady runs and unauthenticated calls are rejected
 *   - Verify batch commit errors are normalized through handleFirestoreError
 *
 * ARCHITECTURE ROLE:
 *   Automated regression suite discovered by `npm run test:discover`.
 *
 * KEY ELEMENTS:
 *   - commitSetBatch chunking, sanitization, auth, and error assertions
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @/lib/safeFirestore (commitSetBatch, FIRESTORE_BATCH_CHUNK_SIZE)
 *
 * DATA FLOW:
 *   Input: Mock Firestore DB, mock WriteBatch factory, batch operations
 *   Output: Assertions on commit counts, chunk sizes, sanitized payloads, errors
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created for batched bookmark import chunking verification.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test src/lib/__tests__/safeFirestoreBatch.unit.test.ts`.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { DocumentReference, Firestore, WriteBatch } from 'firebase/firestore';
import {
  commitBatchOperations,
  commitSetBatch,
  FIRESTORE_BATCH_CHUNK_SIZE,
  type BatchSetOperation,
  type BatchWriteOperation,
} from '@/lib/safeFirestore';

function makeMockOps(count: number): BatchSetOperation[] {
  const unsetValue: string | undefined = undefined;
  return Array.from({ length: count }, (_, idx) => ({
    reference: { path: `bookmarks/bm-${idx + 1}` } as unknown as DocumentReference,
    data: {
      id: `bm-${idx + 1}`,
      label: `Erf ${idx + 1}`,
      notes: idx % 2 === 0 ? unsetValue : `Note ${idx + 1}`,
      nested: { keep: true, dropMe: unsetValue },
    },
  }));
}

describe('commitSetBatch', () => {
  test('short-circuits on empty operations without awaiting auth or committing', async () => {
    let authCalls = 0;
    let batchCalls = 0;

    const committed = await commitSetBatch(
      {} as Firestore,
      [],
      FIRESTORE_BATCH_CHUNK_SIZE,
      {
        waitForAuth: async () => {
          authCalls += 1;
        },
        getUser: () => ({ uid: 'user-1', tenantId: 'tenant-1' }),
        createBatch: () => {
          batchCalls += 1;
          return {
            set: () => ({} as any),
            commit: async () => {},
          };
        },
      },
    );

    assert.equal(committed, 0);
    assert.equal(authCalls, 0);
    assert.equal(batchCalls, 0);
  });

  test('commits 450 items in 1 batch, 500 items in 2 batches (450+50), and 901 items in 3 batches', async () => {
    for (const [count, expectedChunkSizes] of [
      [450, [450]],
      [500, [450, 50]],
      [901, [450, 450, 1]],
    ] as const) {
      const committedChunkSizes: number[] = [];
      let authCalls = 0;

      const committed = await commitSetBatch(
        {} as Firestore,
        makeMockOps(count),
        FIRESTORE_BATCH_CHUNK_SIZE,
        {
          waitForAuth: async () => {
            authCalls += 1;
          },
          getUser: () => ({ uid: 'user-1', tenantId: 'tenant-1' }),
          createBatch: () => {
            let setCount = 0;
            const batch = {
              set: () => {
                setCount += 1;
                return batch as any;
              },
              commit: async () => {
                committedChunkSizes.push(setCount);
              },
            };
            return batch;
          },
        },
      );

      assert.equal(authCalls, 1, `expected waitForAuth once for ${count} items`);
      assert.equal(committed, expectedChunkSizes.length);
      assert.deepEqual(committedChunkSizes, [...expectedChunkSizes]);
    }
  });

  test('clamps caller-supplied chunkSize above 450 to FIRESTORE_BATCH_CHUNK_SIZE', async () => {
    const committedChunkSizes: number[] = [];

    const committed = await commitSetBatch(
      {} as Firestore,
      makeMockOps(500),
      999,
      {
        waitForAuth: async () => {},
        getUser: () => ({ uid: 'user-1', tenantId: 'tenant-1' }),
        createBatch: () => {
          let setCount = 0;
          const batch = {
            set: () => {
              setCount += 1;
              return batch as any;
            },
            commit: async () => {
              committedChunkSizes.push(setCount);
            },
          };
          return batch;
        },
      },
    );

    assert.equal(committed, 2);
    assert.deepEqual(committedChunkSizes, [450, 50]);
  });

  test('sanitizes every document with sanitizeForFirestore before calling batch.set', async () => {
    const writtenPayloads: Array<Record<string, unknown>> = [];

    await commitSetBatch(
      {} as Firestore,
      makeMockOps(2),
      FIRESTORE_BATCH_CHUNK_SIZE,
      {
        waitForAuth: async () => {},
        getUser: () => ({ uid: 'user-1', tenantId: 'tenant-1' }),
        createBatch: () => {
          const batch = {
            set: (_ref: unknown, data: unknown) => {
              writtenPayloads.push(data as Record<string, unknown>);
              return batch as any;
            },
            commit: async () => {},
          };
          return batch;
        },
      },
    );

    assert.equal(writtenPayloads.length, 2);
    assert.equal(writtenPayloads[0].notes, null, 'top-level undefined must be sanitized to null');
    assert.equal(writtenPayloads[1].notes, 'Note 2');
    assert.deepEqual(writtenPayloads[0].nested, { keep: true, dropMe: null });
  });

  test('rejects unauthenticated batch writes before creating a batch', async () => {
    let batchCreated = false;

    await assert.rejects(
      async () => {
        await commitSetBatch(
          {} as Firestore,
          makeMockOps(3),
          FIRESTORE_BATCH_CHUNK_SIZE,
          {
            waitForAuth: async () => {},
            getUser: () => null,
            createBatch: () => {
              batchCreated = true;
              return {
                set: () => ({} as any),
                commit: async () => {},
              };
            },
          },
        );
      },
      /\[SafeFirestore\] Unauthenticated\. Blocked batch write to bookmarks\/bm-1/,
    );

    assert.equal(batchCreated, false);
  });

  test('normalizes batch commit failures through handleFirestoreError', async () => {
    await assert.rejects(
      async () => {
        await commitSetBatch(
          {} as Firestore,
          makeMockOps(2),
          FIRESTORE_BATCH_CHUNK_SIZE,
          {
            waitForAuth: async () => {},
            getUser: () => ({ uid: 'user-1', tenantId: 'tenant-1' }),
            createBatch: () => {
              const batch = {
                set: () => batch as any,
                commit: async () => {
                  throw new Error('permission-denied: missing tenant claim');
                },
              };
              return batch;
            },
          },
        );
      },
      /\[SafeFirestore Error\] Operation: write, Path: bookmarks\/bm-1/,
    );
  });
});

function makeMixedMockOps(count: number): BatchWriteOperation[] {
  const unsetValue: string | undefined = undefined;
  return Array.from({ length: count }, (_, idx) => {
    if (idx % 3 === 0) {
      return {
        type: 'set' as const,
        reference: { path: `deals/deal-${idx + 1}` } as unknown as DocumentReference,
        data: {
          id: `deal-${idx + 1}`,
          stage: 'qualified',
          notes: unsetValue,
          nested: { keep: true, dropMe: unsetValue },
        },
      };
    }
    return {
      type: 'update' as const,
      reference: { path: `deals/deal-${idx + 1}` } as unknown as DocumentReference,
      data: {
        stage: 'site_analysis',
        updatedAt: '2026-12-27T12:00:00.000Z',
        optionalField: unsetValue,
      },
    };
  });
}

describe('commitBatchOperations', () => {
  test('short-circuits on empty operations without awaiting auth or committing', async () => {
    let authCalls = 0;
    let batchCalls = 0;

    const committed = await commitBatchOperations(
      {} as Firestore,
      [],
      FIRESTORE_BATCH_CHUNK_SIZE,
      {
        waitForAuth: async () => {
          authCalls += 1;
        },
        getUser: () => ({ uid: 'user-1', tenantId: 'tenant-1' }),
        createBatch: () => {
          batchCalls += 1;
          const batch: Pick<WriteBatch, 'set' | 'update' | 'commit'> = {
            set: () => batch as unknown as WriteBatch,
            update: () => batch as unknown as WriteBatch,
            commit: async () => {},
          };
          return batch;
        },
      },
    );

    assert.equal(committed, 0);
    assert.equal(authCalls, 0);
    assert.equal(batchCalls, 0);
  });

  test('chunks mixed set and update operations at 450 items per writeBatch commit', async () => {
    for (const [count, expectedChunkSizes] of [
      [450, [450]],
      [500, [450, 50]],
      [901, [450, 450, 1]],
    ] as const) {
      const committedChunks: Array<{ sets: number; updates: number; total: number }> = [];
      let authCalls = 0;

      const committed = await commitBatchOperations(
        {} as Firestore,
        makeMixedMockOps(count),
        FIRESTORE_BATCH_CHUNK_SIZE,
        {
          waitForAuth: async () => {
            authCalls += 1;
          },
          getUser: () => ({ uid: 'user-1', tenantId: 'tenant-1' }),
          createBatch: () => {
            let sets = 0;
            let updates = 0;
            const batch: Pick<WriteBatch, 'set' | 'update' | 'commit'> = {
              set: () => {
                sets += 1;
                return batch as unknown as WriteBatch;
              },
              update: () => {
                updates += 1;
                return batch as unknown as WriteBatch;
              },
              commit: async () => {
                committedChunks.push({ sets, updates, total: sets + updates });
              },
            };
            return batch;
          },
        },
      );

      assert.equal(authCalls, 1);
      assert.equal(committed, expectedChunkSizes.length);
      assert.deepEqual(
        committedChunks.map((c) => c.total),
        [...expectedChunkSizes],
      );
      const totalSets = committedChunks.reduce((sum, c) => sum + c.sets, 0);
      const totalUpdates = committedChunks.reduce((sum, c) => sum + c.updates, 0);
      assert.equal(totalSets, Math.ceil(count / 3));
      assert.equal(totalUpdates, count - Math.ceil(count / 3));
    }
  });

  test('sanitizes both set and update payloads via sanitizeForFirestore', async () => {
    const setPayloads: Array<Record<string, unknown>> = [];
    const updatePayloads: Array<Record<string, unknown>> = [];

    await commitBatchOperations(
      {} as Firestore,
      makeMixedMockOps(3),
      FIRESTORE_BATCH_CHUNK_SIZE,
      {
        waitForAuth: async () => {},
        getUser: () => ({ uid: 'user-1', tenantId: 'tenant-1' }),
        createBatch: () => {
          const batch: Pick<WriteBatch, 'set' | 'update' | 'commit'> = {
            set: (_ref: unknown, data: unknown) => {
              setPayloads.push(data as Record<string, unknown>);
              return batch as unknown as WriteBatch;
            },
            update: (_ref: unknown, data: unknown) => {
              updatePayloads.push(data as Record<string, unknown>);
              return batch as unknown as WriteBatch;
            },
            commit: async () => {},
          };
          return batch;
        },
      },
    );

    assert.equal(setPayloads.length, 1);
    assert.equal(updatePayloads.length, 2);
    assert.equal(setPayloads[0].notes, null);
    assert.deepEqual(setPayloads[0].nested, { keep: true, dropMe: null });
    assert.equal(updatePayloads[0].optionalField, null);
    assert.equal(updatePayloads[1].stage, 'site_analysis');
  });

  test('rejects unauthenticated mixed batch writes and normalizes commit failures', async () => {
    await assert.rejects(
      async () => {
        await commitBatchOperations(
          {} as Firestore,
          makeMixedMockOps(2),
          FIRESTORE_BATCH_CHUNK_SIZE,
          {
            waitForAuth: async () => {},
            getUser: () => null,
          },
        );
      },
      /\[SafeFirestore\] Unauthenticated\. Blocked batch write to deals\/deal-1/,
    );

    await assert.rejects(
      async () => {
        await commitBatchOperations(
          {} as Firestore,
          makeMixedMockOps(2),
          FIRESTORE_BATCH_CHUNK_SIZE,
          {
            waitForAuth: async () => {},
            getUser: () => ({ uid: 'user-1', tenantId: 'tenant-1' }),
            createBatch: () => {
              const batch: Pick<WriteBatch, 'set' | 'update' | 'commit'> = {
                set: () => batch as unknown as WriteBatch,
                update: () => batch as unknown as WriteBatch,
                commit: async () => {
                  throw new Error('unavailable: backend unreachable');
                },
              };
              return batch;
            },
          },
        );
      },
      /\[SafeFirestore Error\] Operation: write, Path: deals\/deal-1/,
    );
  });

  test('commits delete operations atomically alongside set and update operations', async () => {
    const deletedPaths: string[] = [];
    const setPaths: string[] = [];
    let commits = 0;

    const committed = await commitBatchOperations(
      {} as Firestore,
      [
        {
          type: 'set',
          reference: { path: 'site_assemblies/asm-1' } as unknown as DocumentReference,
          data: { title: 'Test' },
        },
        {
          type: 'delete',
          reference: { path: 'site_assemblies/asm-1/payload/detail' } as unknown as DocumentReference,
        },
      ],
      FIRESTORE_BATCH_CHUNK_SIZE,
      {
        waitForAuth: async () => {},
        getUser: () => ({ uid: 'user-1', tenantId: 'tenant-1' }),
        createBatch: () => {
          const batch: Pick<WriteBatch, 'set' | 'update' | 'delete' | 'commit'> = {
            set: (ref: unknown) => {
              setPaths.push((ref as { path: string }).path);
              return batch as unknown as WriteBatch;
            },
            update: () => batch as unknown as WriteBatch,
            delete: (ref: unknown) => {
              deletedPaths.push((ref as { path: string }).path);
              return batch as unknown as WriteBatch;
            },
            commit: async () => {
              commits += 1;
            },
          };
          return batch;
        },
      },
    );

    assert.equal(committed, 1);
    assert.equal(commits, 1);
    assert.deepEqual(setPaths, ['site_assemblies/asm-1']);
    assert.deepEqual(deletedPaths, ['site_assemblies/asm-1/payload/detail']);
  });
});
