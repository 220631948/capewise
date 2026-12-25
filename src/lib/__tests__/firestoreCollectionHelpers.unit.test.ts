/**
 * ============================================================
 * FILE: src/lib/__tests__/firestoreCollectionHelpers.unit.test.ts
 * PURPOSE:
 *   Pure Node unit tests for buildTenantCollectionQuery and
 *   mapAndSortSnapshotDocs in src/lib/firestoreCollectionHelpers.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify tenant-scoped query construction with optional projectId and targetId filters
 *   - Verify omitted or empty optional filters are not added as query constraints
 *   - Verify snapshot mapping attaches document id and sorts newest-first by updatedAt
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite executed by `npm run test:unit` via tsx + node:test.
 *
 * KEY ELEMENTS:
 *   - buildTenantCollectionQuery test suite (using stubbed Firestore query primitives)
 *   - mapAndSortSnapshotDocs test suite
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - firebase/firestore (type-only)
 *   - ../firestoreCollectionHelpers
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Firestore } from 'firebase/firestore';
import {
  buildTenantCollectionQuery,
  mapAndSortSnapshotDocs,
  type FirestoreQueryPrimitives,
} from '../firestoreCollectionHelpers';

interface MockWhereClause {
  field: string;
  op: string;
  value: unknown;
}

interface MockBuiltQuery {
  collectionRef: { db: unknown; name: string };
  constraints: MockWhereClause[];
}

function createStubPrimitives(): FirestoreQueryPrimitives {
  return {
    collection: ((db: unknown, name: string) => ({
      db,
      name,
    })) as unknown as FirestoreQueryPrimitives['collection'],
    where: ((field: string, op: string, value: unknown) => ({
      field,
      op,
      value,
    })) as unknown as FirestoreQueryPrimitives['where'],
    query: ((collectionRef: { db: unknown; name: string }, ...constraints: MockWhereClause[]) => ({
      collectionRef,
      constraints,
    })) as unknown as FirestoreQueryPrimitives['query'],
  };
}

describe('buildTenantCollectionQuery', () => {
  const fakeDb = { __brand: 'fake-db' } as unknown as Firestore;

  test('builds a tenant-only query when no optional filters are provided', () => {
    const built = buildTenantCollectionQuery(
      fakeDb,
      'bookmarks',
      'tenant-alpha',
      undefined,
      createStubPrimitives()
    ) as unknown as MockBuiltQuery;

    assert.strictEqual(built.collectionRef.db, fakeDb);
    assert.strictEqual(built.collectionRef.name, 'bookmarks');
    assert.deepStrictEqual(built.constraints, [
      { field: 'tenantId', op: '==', value: 'tenant-alpha' },
    ]);
  });

  test('appends projectId constraint when projectId is provided', () => {
    const built = buildTenantCollectionQuery(
      fakeDb,
      'saved_views',
      'tenant-alpha',
      { projectId: 'proj-42' },
      createStubPrimitives()
    ) as unknown as MockBuiltQuery;

    assert.strictEqual(built.collectionRef.name, 'saved_views');
    assert.deepStrictEqual(built.constraints, [
      { field: 'tenantId', op: '==', value: 'tenant-alpha' },
      { field: 'projectId', op: '==', value: 'proj-42' },
    ]);
  });

  test('appends both projectId and targetId constraints for annotations', () => {
    const built = buildTenantCollectionQuery(
      fakeDb,
      'annotations',
      'tenant-beta',
      { projectId: 'proj-1', targetId: 'drawing-9' },
      createStubPrimitives()
    ) as unknown as MockBuiltQuery;

    assert.strictEqual(built.collectionRef.name, 'annotations');
    assert.deepStrictEqual(built.constraints, [
      { field: 'tenantId', op: '==', value: 'tenant-beta' },
      { field: 'projectId', op: '==', value: 'proj-1' },
      { field: 'targetId', op: '==', value: 'drawing-9' },
    ]);
  });

  test('omits empty-string, null, and absent optional filters', () => {
    const built = buildTenantCollectionQuery(
      fakeDb,
      'annotations',
      'tenant-beta',
      { projectId: '', targetId: null },
      createStubPrimitives()
    ) as unknown as MockBuiltQuery;

    assert.deepStrictEqual(built.constraints, [
      { field: 'tenantId', op: '==', value: 'tenant-beta' },
    ]);
  });
});

describe('mapAndSortSnapshotDocs', () => {
  test('maps snapshot docs with document id and sorts newest-first by updatedAt', () => {
    const docs = [
      {
        id: 'doc-old',
        data: () => ({ label: 'Old', updatedAt: { seconds: 1700000000 } }),
      },
      {
        id: 'doc-new',
        data: () => ({ label: 'New', updatedAt: { toMillis: () => 1700005000000 } }),
      },
      {
        id: 'doc-none',
        data: () => ({ label: 'No timestamp' }),
      },
    ];

    const result = mapAndSortSnapshotDocs<{ id: string; label: string; updatedAt?: unknown }>({
      docs,
    });

    assert.deepStrictEqual(
      result.map((item) => ({ id: item.id, label: item.label })),
      [
        { id: 'doc-new', label: 'New' },
        { id: 'doc-old', label: 'Old' },
        { id: 'doc-none', label: 'No timestamp' },
      ]
    );
    // Input docs array order must remain unchanged
    assert.deepStrictEqual(
      docs.map((d) => d.id),
      ['doc-old', 'doc-new', 'doc-none']
    );
  });

  test('returns an empty array for an empty snapshot', () => {
    assert.deepStrictEqual(mapAndSortSnapshotDocs({ docs: [] }), []);
  });
});
