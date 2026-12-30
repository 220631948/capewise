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
  test('applies optional orderBy and limit constraints without altering base tenant filter', () => {
    const baseQuery = buildTenantCollectionQuery(db, 'site_assemblies', 'tenant-alpha') as unknown as {
      _query: {
        filters: Array<{ field: { segments: string[] }; value: { stringValue?: string } }>;
        explicitOrderBy: Array<{ field: { segments: string[] }; dir: string }>;
        limit: number | null;
      };
    };

    assert.equal(baseQuery._query.filters.length, 1);
    assert.deepEqual(baseQuery._query.filters[0].field.segments, ['tenantId']);
    assert.equal(baseQuery._query.explicitOrderBy.length, 0);
    assert.equal(baseQuery._query.limit, null);

    const boundedQuery = buildTenantCollectionQuery(
      db,
      'site_assemblies',
      'tenant-alpha',
      [{ field: 'projectId', value: 'proj-9' }],
      { orderBy: { field: 'updatedAt', direction: 'desc' }, limit: 25 },
    ) as unknown as {
      _query: {
        filters: Array<{ field: { segments: string[] }; value: { stringValue?: string } }>;
        explicitOrderBy: Array<{ field: { segments: string[] }; dir: string }>;
        limit: number | null;
      };
    };

    assert.equal(boundedQuery._query.filters.length, 2);
    assert.deepEqual(boundedQuery._query.filters[1].field.segments, ['projectId']);
    assert.equal(boundedQuery._query.explicitOrderBy.length, 1);
    assert.deepEqual(boundedQuery._query.explicitOrderBy[0].field.segments, ['updatedAt']);
    assert.equal(boundedQuery._query.explicitOrderBy[0].dir, 'desc');
    assert.equal(boundedQuery._query.limit, 25);
  });
});
