/**
 * ============================================================
 * FILE: src/lib/__tests__/firestoreCollectionHelpers.unit.test.ts
 * PURPOSE:
 *   Pure Node unit tests for mapAndSortSnapshotDocs in
 *   src/lib/firestoreCollectionHelpers.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify snapshot mapping attaches document id and sorts newest-first by updatedAt
 *   - Verify empty snapshots return an empty array without mutating inputs
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite executed by `npm run test:unit` via tsx + node:test.
 *
 * KEY ELEMENTS:
 *   - mapAndSortSnapshotDocs test suite
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../firestoreCollectionHelpers
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mapAndSortSnapshotDocs } from '../firestoreCollectionHelpers';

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
