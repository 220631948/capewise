/**
 * ============================================================
 * FILE: src/hooks/__tests__/useTenantFirestoreCollection.unit.test.ts
 * PURPOSE:
 *   Unit tests for pure tenant query filter builders and listener ID
 *   formatters in src/hooks/useTenantFirestoreCollection.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify buildTenantFilterClauses always enforces tenantId isolation
 *     and appends optional filters only when truthy
 *   - Verify formatTenantListenerId reproduces exact listener ID formats for
 *     bookmarks, saved-views, and annotations scopes
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite executing in `npm run test:unit` and `npm run test:discover`.
 *
 * KEY ELEMENTS:
 *   - buildTenantFilterClauses assertions
 *   - formatTenantListenerId assertions
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../useTenantFirestoreCollection
 *
 * DATA FLOW:
 *   Input: tenantId, optional projectId/targetId filters, listener prefixes
 *   Output: assertions on filter clause arrays and formatted listener IDs
 *
 * CHANGE NOTES:
 *   - Created alongside extraction of useTenantFirestoreCollection.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test src/hooks/__tests__/useTenantFirestoreCollection.unit.test.ts`.
 * ============================================================
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { DocumentData, Firestore, QueryDocumentSnapshot } from 'firebase/firestore';
import {
  DEFAULT_COLLECTION_PAGE_SIZE,
  buildTenantCollectionQuery,
  buildTenantFilterClauses,
  formatTenantListenerId,
  mergePaginatedCollectionItems,
  normalizeCollectionPageSize,
  type TenantQueryPrimitives,
} from '../useTenantFirestoreCollection';
import {
  MAX_FIRESTORE_BATCH_SIZE,
  chunkBatchOperations,
} from '../../lib/safeFirestore';

interface StubConstraint {
  kind: 'where' | 'orderBy' | 'startAfter' | 'limit';
  args: unknown[];
}

interface StubBuiltQuery {
  collectionRef: { db: unknown; name: string };
  constraints: StubConstraint[];
}

function createStubQueryPrimitives(): TenantQueryPrimitives {
  return {
    collection: ((db: unknown, name: string) => ({ db, name })) as unknown as TenantQueryPrimitives['collection'],
    where: ((field: string, op: string, value: unknown) => ({
      kind: 'where',
      args: [field, op, value],
    })) as unknown as TenantQueryPrimitives['where'],
    orderBy: ((field: string, direction?: string) => ({
      kind: 'orderBy',
      args: [field, direction],
    })) as unknown as TenantQueryPrimitives['orderBy'],
    startAfter: ((cursor: unknown) => ({
      kind: 'startAfter',
      args: [cursor],
    })) as unknown as TenantQueryPrimitives['startAfter'],
    limit: ((count: number) => ({
      kind: 'limit',
      args: [count],
    })) as unknown as TenantQueryPrimitives['limit'],
    query: ((collectionRef: { db: unknown; name: string }, ...constraints: StubConstraint[]) => ({
      collectionRef,
      constraints,
    })) as unknown as TenantQueryPrimitives['query'],
  };
}

describe('buildTenantFilterClauses', () => {
  test('always includes tenantId first and omits empty/nullish optional filters', () => {
    assert.deepEqual(buildTenantFilterClauses('tenant-alpha'), [
      { field: 'tenantId', value: 'tenant-alpha' },
    ]);

    const unsetFilterValue: string | undefined = undefined;
    assert.deepEqual(
      buildTenantFilterClauses('tenant-alpha', [
        { field: 'projectId', value: unsetFilterValue },
        { field: 'targetId', value: null },
        { field: 'other', value: '' },
      ]),
      [{ field: 'tenantId', value: 'tenant-alpha' }],
    );
  });

  test('appends projectId and targetId equality clauses when provided', () => {
    assert.deepEqual(
      buildTenantFilterClauses('tenant-alpha', [
        { field: 'projectId', value: 'proj-42' },
      ]),
      [
        { field: 'tenantId', value: 'tenant-alpha' },
        { field: 'projectId', value: 'proj-42' },
      ],
    );

    assert.deepEqual(
      buildTenantFilterClauses('tenant-alpha', [
        { field: 'projectId', value: 'proj-42' },
        { field: 'targetId', value: 'drawing-7' },
      ]),
      [
        { field: 'tenantId', value: 'tenant-alpha' },
        { field: 'projectId', value: 'proj-42' },
        { field: 'targetId', value: 'drawing-7' },
      ],
    );

    const unsetProjectId: string | undefined = undefined;
    assert.deepEqual(
      buildTenantFilterClauses('tenant-alpha', [
        { field: 'projectId', value: unsetProjectId },
        { field: 'targetId', value: 'parcel-99' },
      ]),
      [
        { field: 'tenantId', value: 'tenant-alpha' },
        { field: 'targetId', value: 'parcel-99' },
      ],
    );
  });
});

describe('buildTenantCollectionQuery', () => {
  const fakeDb = { __brand: 'fake-db' } as unknown as Firestore;

  test('applies tenantId filter, updatedAt desc ordering, and default limit(100)', () => {
    const built = buildTenantCollectionQuery(
      fakeDb,
      'bookmarks',
      'tenant-alpha',
      [],
      {},
      createStubQueryPrimitives(),
    ) as unknown as StubBuiltQuery;

    assert.equal(built.collectionRef.db, fakeDb);
    assert.equal(built.collectionRef.name, 'bookmarks');
    assert.deepEqual(built.constraints, [
      { kind: 'where', args: ['tenantId', '==', 'tenant-alpha'] },
      { kind: 'orderBy', args: ['updatedAt', 'desc'] },
      { kind: 'limit', args: [DEFAULT_COLLECTION_PAGE_SIZE] },
    ]);
  });

  test('applies projectId, targetId, custom pageSize, and startAfter cursor', () => {
    const fakeCursor = { id: 'doc-100' } as unknown as QueryDocumentSnapshot<DocumentData>;
    const built = buildTenantCollectionQuery(
      fakeDb,
      'annotations',
      'tenant-beta',
      [
        { field: 'projectId', value: 'proj-1' },
        { field: 'targetId', value: 'target-9' },
      ],
      { pageSize: 25, cursor: fakeCursor },
      createStubQueryPrimitives(),
    ) as unknown as StubBuiltQuery;

    assert.equal(built.collectionRef.name, 'annotations');
    assert.deepEqual(built.constraints, [
      { kind: 'where', args: ['tenantId', '==', 'tenant-beta'] },
      { kind: 'where', args: ['projectId', '==', 'proj-1'] },
      { kind: 'where', args: ['targetId', '==', 'target-9'] },
      { kind: 'orderBy', args: ['updatedAt', 'desc'] },
      { kind: 'startAfter', args: [fakeCursor] },
      { kind: 'limit', args: [25] },
    ]);
  });

  test('normalizes invalid pageSize values back to DEFAULT_COLLECTION_PAGE_SIZE', () => {
    assert.equal(normalizeCollectionPageSize(undefined), 100);
    assert.equal(normalizeCollectionPageSize(0), 100);
    assert.equal(normalizeCollectionPageSize(-10), 100);
    assert.equal(normalizeCollectionPageSize(Number.NaN), 100);
    assert.equal(normalizeCollectionPageSize(42.8), 42);
  });
});

describe('mergePaginatedCollectionItems', () => {
  test('appends older pages without duplicating records and preserves descending updatedAt order', () => {
    const page1 = [
      { id: 'doc-3', label: 'Newest', updatedAt: { seconds: 300 } },
      { id: 'doc-2', label: 'Updated Live', updatedAt: { seconds: 250 } },
    ];
    const page2 = [
      { id: 'doc-2', label: 'Stale Copy', updatedAt: { seconds: 200 } },
      { id: 'doc-1', label: 'Oldest', updatedAt: { seconds: 100 } },
    ];

    const merged = mergePaginatedCollectionItems(page1, page2);
    assert.deepEqual(
      merged.map((item) => ({ id: item.id, label: item.label })),
      [
        { id: 'doc-3', label: 'Newest' },
        { id: 'doc-2', label: 'Updated Live' },
        { id: 'doc-1', label: 'Oldest' },
      ],
    );
  });
});

describe('chunkBatchOperations', () => {
  test('chunks 500 writes into 2 batches of 450 and 50 by default', () => {
    const items = Array.from({ length: 500 }, (_, i) => ({ id: `row-${i + 1}` }));
    const chunks = chunkBatchOperations(items);
    assert.equal(MAX_FIRESTORE_BATCH_SIZE, 450);
    assert.equal(chunks.length, 2);
    assert.equal(chunks[0].length, 450);
    assert.equal(chunks[1].length, 50);
    assert.equal(chunks[0][0].id, 'row-1');
    assert.equal(chunks[1][49].id, 'row-500');
  });

  test('returns empty array for 0 operations and caps custom chunk size at 500', () => {
    assert.deepEqual(chunkBatchOperations([]), []);
    const items = Array.from({ length: 600 }, (_, i) => i);
    const chunks = chunkBatchOperations(items, 999);
    assert.equal(chunks.length, 2);
    assert.equal(chunks[0].length, 500);
    assert.equal(chunks[1].length, 100);
  });
});

describe('firestore.indexes.json and hook contracts', () => {
  test('declares all required composite indexes for bookmarks, annotations, and saved_views', () => {
    const indexesPath = path.resolve(process.cwd(), 'firestore.indexes.json');
    const parsed = JSON.parse(fs.readFileSync(indexesPath, 'utf8')) as {
      indexes: Array<{
        collectionGroup: string;
        queryScope: string;
        fields: Array<{ fieldPath: string; order?: string }>;
      }>;
    };

    const hasIndex = (
      collectionGroup: string,
      expectedFields: Array<[string, 'ASCENDING' | 'DESCENDING']>,
    ) =>
      parsed.indexes.some(
        (idx) =>
          idx.collectionGroup === collectionGroup &&
          idx.queryScope === 'COLLECTION' &&
          idx.fields.length === expectedFields.length &&
          expectedFields.every(
            ([fieldPath, order], i) =>
              idx.fields[i]?.fieldPath === fieldPath && idx.fields[i]?.order === order,
          ),
      );

    assert.ok(hasIndex('bookmarks', [['tenantId', 'ASCENDING'], ['updatedAt', 'DESCENDING']]));
    assert.ok(hasIndex('bookmarks', [['tenantId', 'ASCENDING'], ['projectId', 'ASCENDING'], ['updatedAt', 'DESCENDING']]));
    assert.ok(hasIndex('annotations', [['tenantId', 'ASCENDING'], ['updatedAt', 'DESCENDING']]));
    assert.ok(hasIndex('annotations', [['tenantId', 'ASCENDING'], ['projectId', 'ASCENDING'], ['updatedAt', 'DESCENDING']]));
    assert.ok(hasIndex('annotations', [['tenantId', 'ASCENDING'], ['targetId', 'ASCENDING'], ['updatedAt', 'DESCENDING']]));
    assert.ok(hasIndex('annotations', [['tenantId', 'ASCENDING'], ['projectId', 'ASCENDING'], ['targetId', 'ASCENDING'], ['updatedAt', 'DESCENDING']]));
    assert.ok(hasIndex('saved_views', [['tenantId', 'ASCENDING'], ['updatedAt', 'DESCENDING']]));
    assert.ok(hasIndex('saved_views', [['tenantId', 'ASCENDING'], ['projectId', 'ASCENDING'], ['updatedAt', 'DESCENDING']]));
  });

  test('removes mount-time fetchItems and post-mutation collection scans while keeping retry handlers', () => {
    const sharedSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/hooks/useTenantFirestoreCollection.ts'),
      'utf8',
    );
    const bookmarksSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/hooks/useBookmarks.ts'),
      'utf8',
    );
    const annotationsSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/hooks/useAnnotations.ts'),
      'utf8',
    );
    const savedMapsSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/hooks/useSavedMaps.ts'),
      'utf8',
    );
    const importPageSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/pages/app/ImportPage.tsx'),
      'utf8',
    );

    assert.doesNotMatch(sharedSrc, /useEffect\([\s\S]*?fetchItems\(\)/);
    assert.doesNotMatch(bookmarksSrc, /await fetchBookmarks\(\)/);
    assert.doesNotMatch(annotationsSrc, /await fetchAnnotations\(\)/);
    assert.doesNotMatch(savedMapsSrc, /await fetchSavedMaps\(\)/);

    assert.match(bookmarksSrc, /fetchBookmarks/);
    assert.match(bookmarksSrc, /createBookmarksBatch/);
    assert.match(annotationsSrc, /fetchAnnotations/);
    assert.match(savedMapsSrc, /fetchSavedMaps/);

    assert.match(importPageSrc, /useBookmarks\(undefined,\s*\{\s*enabled:\s*false\s*\}\)/);
    assert.match(importPageSrc, /await createBookmarksBatch\(/);
  });
});

describe('formatTenantListenerId', () => {
  test('returns empty string when tenantId is missing', () => {
    assert.equal(formatTenantListenerId('bookmarks', null, ['proj-1']), '');
    assert.equal(formatTenantListenerId('saved-views', undefined, [undefined]), '');
    assert.equal(formatTenantListenerId('annotations', '', [undefined, undefined]), '');
  });

  test('formats bookmarks listener IDs as bookmarks-<tenant>-<project>', () => {
    assert.equal(
      formatTenantListenerId('bookmarks', 'tenant-1', [undefined]),
      'bookmarks-tenant-1-all',
    );
    assert.equal(
      formatTenantListenerId('bookmarks', 'tenant-1', ['proj-waterfront']),
      'bookmarks-tenant-1-proj-waterfront',
    );
  });

  test('formats saved-views listener IDs as saved-views-<tenant>-<project>', () => {
    assert.equal(
      formatTenantListenerId('saved-views', 'tenant-2', [undefined]),
      'saved-views-tenant-2-all',
    );
    assert.equal(
      formatTenantListenerId('saved-views', 'tenant-2', ['proj-cbd']),
      'saved-views-tenant-2-proj-cbd',
    );
  });

  test('formats annotations listener IDs as annotations-<tenant>-<project>-<target>', () => {
    assert.equal(
      formatTenantListenerId('annotations', 'tenant-3', [undefined, undefined]),
      'annotations-tenant-3-all-all',
    );
    assert.equal(
      formatTenantListenerId('annotations', 'tenant-3', ['proj-1', undefined]),
      'annotations-tenant-3-proj-1-all',
    );
    assert.equal(
      formatTenantListenerId('annotations', 'tenant-3', [undefined, 'target-9']),
      'annotations-tenant-3-all-target-9',
    );
    assert.equal(
      formatTenantListenerId('annotations', 'tenant-3', ['proj-1', 'target-9']),
      'annotations-tenant-3-proj-1-target-9',
    );
  });
});
