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
import {
  collection,
  limit,
  orderBy,
  query,
  queryEqual,
  where,
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import {
  buildTenantCollectionQuery,
  buildTenantFilterClauses,
  formatTenantListenerId,
} from '../useTenantFirestoreCollection';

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

describe('buildTenantCollectionQuery', () => {
  test('omits orderBy and limit when queryOptions are omitted', () => {
    const actual = buildTenantCollectionQuery(db, 'bookmarks', 'tenant-alpha');
    const expected = query(
      collection(db, 'bookmarks'),
      where('tenantId', '==', 'tenant-alpha'),
    );
    assert.equal(queryEqual(actual, expected), true);
  });

  test('applies orderBy and limit when provided alongside optional filters', () => {
    const unsetProjectId: string | undefined = undefined;
    const tenantOnlyActual = buildTenantCollectionQuery(
      db,
      'site_assemblies',
      'tenant-alpha',
      [{ field: 'projectId', value: unsetProjectId }],
      { orderBy: { field: 'updatedAt', direction: 'desc' }, limit: 25 },
    );
    const tenantOnlyExpected = query(
      collection(db, 'site_assemblies'),
      where('tenantId', '==', 'tenant-alpha'),
      orderBy('updatedAt', 'desc'),
      limit(25),
    );
    assert.equal(queryEqual(tenantOnlyActual, tenantOnlyExpected), true);

    const projectScopedActual = buildTenantCollectionQuery(
      db,
      'site_assemblies',
      'tenant-alpha',
      [{ field: 'projectId', value: 'proj-42' }],
      { orderBy: { field: 'updatedAt', direction: 'desc' }, limit: 25 },
    );
    const projectScopedExpected = query(
      collection(db, 'site_assemblies'),
      where('tenantId', '==', 'tenant-alpha'),
      where('projectId', '==', 'proj-42'),
      orderBy('updatedAt', 'desc'),
      limit(25),
    );
    assert.equal(queryEqual(projectScopedActual, projectScopedExpected), true);
  });

  test('ignores non-positive or non-finite limit values', () => {
    const expected = query(
      collection(db, 'site_assemblies'),
      where('tenantId', '==', 'tenant-alpha'),
      orderBy('updatedAt', 'desc'),
    );
    const zeroLimit = buildTenantCollectionQuery(db, 'site_assemblies', 'tenant-alpha', [], {
      orderBy: { field: 'updatedAt', direction: 'desc' },
      limit: 0,
    });
    const negativeLimit = buildTenantCollectionQuery(db, 'site_assemblies', 'tenant-alpha', [], {
      orderBy: { field: 'updatedAt', direction: 'desc' },
      limit: -10,
    });
    const nanLimit = buildTenantCollectionQuery(db, 'site_assemblies', 'tenant-alpha', [], {
      orderBy: { field: 'updatedAt', direction: 'desc' },
      limit: Number.NaN,
    });
    assert.equal(queryEqual(zeroLimit, expected), true);
    assert.equal(queryEqual(negativeLimit, expected), true);
    assert.equal(queryEqual(nanLimit, expected), true);
  });
});
