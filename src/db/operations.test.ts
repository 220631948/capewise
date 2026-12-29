/**
 * ============================================================
 * FILE: src/db/operations.test.ts
 * PURPOSE:
 *   Unit and regression tests for pushed-down userUid filters,
 *   bounded query limits, and in-memory Firestore sorting in
 *   getPropertyNotes, getFieldObservations, and getPropertyLeads.
 *
 * RESPONSIBILITIES:
 *   - Verify PostgreSQL Drizzle queries add users.uid equality filter
 *     for standard users, omit it for super_admin, retain DB-side
 *     orderBy, and apply PROPERTY_RECORDS_QUERY_LIMIT
 *   - Verify Firestore queries chain .where('userUid', '==', scope.uid)
 *     for standard users, omit it for super_admin, apply
 *     PROPERTY_RECORDS_QUERY_LIMIT, and omit DB-side orderBy
 *   - Verify in-memory sorting matches prior behavior within the limit
 *   - Verify applyRequesterScope remains active as defense-in-depth
 *   - Verify multi-tenant Firestore reads scan only the caller's
 *     bounded documents rather than all tenants on the parcel
 *
 * ARCHITECTURE ROLE:
 *   Automated regression suite for src/db/operations.ts.
 *
 * KEY ELEMENTS:
 *   - buildPropertyNotesSqlQuery / buildFieldObservationsSqlQuery /
 *     buildPropertyLeadsSqlQuery SQL assertion tests
 *   - In-memory multi-tenant Firestore query mock with predicate/limit
 *     tracking and document scan accounting
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./operations.ts
 *
 * DATA FLOW:
 *   Input: synthetic multi-tenant parcel records and RequesterScope values
 *   Output: assertions on generated SQL, Firestore query predicates,
 *     scanned document counts, and returned sorted rows
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created alongside userUid filter + limit push-down.
 * ============================================================
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  PROPERTY_RECORDS_QUERY_LIMIT,
  buildPropertyNotesSqlQuery,
  buildFieldObservationsSqlQuery,
  buildPropertyLeadsSqlQuery,
  getPropertyNotes,
  getFieldObservations,
  getPropertyLeads,
  type RequesterScope,
} from './operations.ts';

interface MockDoc {
  id: string;
  data: Record<string, unknown>;
}

interface RecordedQuery {
  collection: string;
  wheres: Array<[string, string, unknown]>;
  limitValue: number | null;
  orderBys: Array<[string, string | undefined]>;
  docsScanned: number;
}

/**
 * In-memory Firestore mock that records query predicates/limits/orderBy calls,
 * evaluates equality filters and limit against a multi-tenant dataset, and
 * tracks how many documents were scanned by `.get()`.
 */
function createMockFirestore(
  collections: Record<string, MockDoc[]>,
  options: { bypassWhereFilter?: boolean } = {}
) {
  const queries: RecordedQuery[] = [];

  const db = {
    collection(name: string) {
      const state: RecordedQuery = {
        collection: name,
        wheres: [],
        limitValue: null,
        orderBys: [],
        docsScanned: 0,
      };

      const queryObj = {
        where(field: string, op: string, value: unknown) {
          state.wheres.push([field, op, value]);
          return queryObj;
        },
        limit(count: number) {
          state.limitValue = count;
          return queryObj;
        },
        orderBy(field: string, direction?: string) {
          state.orderBys.push([field, direction]);
          return queryObj;
        },
        async get() {
          const allDocs = collections[name] || [];
          let matched = options.bypassWhereFilter
            ? [...allDocs]
            : allDocs.filter((doc) =>
                state.wheres.every(([field, op, value]) => {
                  if (op !== '==') {
                    throw new Error(`Unsupported operator in mock: ${op}`);
                  }
                  return doc.data[field] === value;
                })
              );

          if (state.limitValue !== null) {
            matched = matched.slice(0, state.limitValue);
          }

          state.docsScanned = matched.length;
          queries.push({ ...state });

          const wrapped = matched.map((doc) => ({
            id: doc.id,
            data: () => doc.data,
          }));

          return {
            forEach: (cb: (doc: { id: string; data: () => Record<string, unknown> }) => void) => {
              wrapped.forEach(cb);
            },
          };
        },
      };

      return queryObj;
    },
  };

  return { db, queries };
}

describe('PostgreSQL query push-down (Drizzle .toSQL())', () => {
  const standardScope: RequesterScope = { uid: 'user-alice', isSuperAdmin: false };
  const adminScope: RequesterScope = { uid: 'user-admin', isSuperAdmin: true };

  it('buildPropertyNotesSqlQuery pushes users.uid filter and limit for standard user while keeping DB sorting', () => {
    const { sql, params } = buildPropertyNotesSqlQuery('ERF-101', standardScope).toSQL();
    assert.match(sql, /"property_notes"\."property_id" = \$1/);
    assert.match(sql, /"users"\."uid" = \$2/);
    assert.match(sql, /order by "property_notes"\."is_pinned" desc, "property_notes"\."created_at" desc/i);
    assert.match(sql, /limit \$3/i);
    assert.deepEqual(params, ['ERF-101', 'user-alice', PROPERTY_RECORDS_QUERY_LIMIT]);
  });

  it('buildPropertyNotesSqlQuery omits users.uid filter for super_admin while keeping DB sorting and limit', () => {
    const { sql, params } = buildPropertyNotesSqlQuery('ERF-101', adminScope).toSQL();
    assert.match(sql, /"property_notes"\."property_id" = \$1/);
    assert.doesNotMatch(sql, /"users"\."uid" =/);
    assert.match(sql, /order by "property_notes"\."is_pinned" desc, "property_notes"\."created_at" desc/i);
    assert.match(sql, /limit \$2/i);
    assert.deepEqual(params, ['ERF-101', PROPERTY_RECORDS_QUERY_LIMIT]);
  });

  it('buildFieldObservationsSqlQuery pushes users.uid filter and limit for standard user while keeping DB sorting', () => {
    const { sql, params } = buildFieldObservationsSqlQuery('ERF-101', standardScope).toSQL();
    assert.match(sql, /"field_observations"\."property_id" = \$1/);
    assert.match(sql, /"users"\."uid" = \$2/);
    assert.match(sql, /order by "field_observations"\."created_at" desc/i);
    assert.match(sql, /limit \$3/i);
    assert.deepEqual(params, ['ERF-101', 'user-alice', PROPERTY_RECORDS_QUERY_LIMIT]);
  });

  it('buildFieldObservationsSqlQuery omits users.uid filter for super_admin while keeping DB sorting and limit', () => {
    const { sql, params } = buildFieldObservationsSqlQuery('ERF-101', adminScope).toSQL();
    assert.match(sql, /"field_observations"\."property_id" = \$1/);
    assert.doesNotMatch(sql, /"users"\."uid" =/);
    assert.match(sql, /order by "field_observations"\."created_at" desc/i);
    assert.match(sql, /limit \$2/i);
    assert.deepEqual(params, ['ERF-101', PROPERTY_RECORDS_QUERY_LIMIT]);
  });

  it('buildPropertyLeadsSqlQuery pushes users.uid filter and limit for standard user while keeping DB sorting', () => {
    const { sql, params } = buildPropertyLeadsSqlQuery('ERF-101', standardScope).toSQL();
    assert.match(sql, /"property_leads"\."property_id" = \$1/);
    assert.match(sql, /"users"\."uid" = \$2/);
    assert.match(sql, /order by "property_leads"\."created_at" desc/i);
    assert.match(sql, /limit \$3/i);
    assert.deepEqual(params, ['ERF-101', 'user-alice', PROPERTY_RECORDS_QUERY_LIMIT]);
  });

  it('buildPropertyLeadsSqlQuery omits users.uid filter for super_admin while keeping DB sorting and limit', () => {
    const { sql, params } = buildPropertyLeadsSqlQuery('ERF-101', adminScope).toSQL();
    assert.match(sql, /"property_leads"\."property_id" = \$1/);
    assert.doesNotMatch(sql, /"users"\."uid" =/);
    assert.match(sql, /order by "property_leads"\."created_at" desc/i);
    assert.match(sql, /limit \$2/i);
    assert.deepEqual(params, ['ERF-101', PROPERTY_RECORDS_QUERY_LIMIT]);
  });
});

describe('Firestore query push-down, limits, and in-memory sorting', () => {
  const standardScope: RequesterScope = { uid: 'user-alice', isSuperAdmin: false };
  const adminScope: RequesterScope = { uid: 'user-admin', isSuperAdmin: true };

  it('getPropertyNotes pushes userUid and limit for standard user, omits orderBy, and sorts pinned then newest first', async () => {
    const otherTenantDocs: MockDoc[] = Array.from({ length: 40 }, (_, i) => ({
      id: `other-${i}`,
      data: {
        propertyId: 'ERF-202',
        title: `Other ${i}`,
        content: 'tenant-b note',
        isPinned: i === 0,
        createdAt: `2026-01-${String((i % 28) + 1).padStart(2, '0')}T10:00:00.000Z`,
        userUid: `user-other-${i % 5}`,
        userEmail: 'other@example.com',
      },
    }));

    const aliceDocs: MockDoc[] = [
      {
        id: 'alice-old',
        data: {
          propertyId: 'ERF-202',
          title: 'Old unpinned',
          content: 'a',
          isPinned: false,
          createdAt: '2026-01-01T10:00:00.000Z',
          userUid: 'user-alice',
          userEmail: 'alice@example.com',
        },
      },
      {
        id: 'alice-pinned-older',
        data: {
          propertyId: 'ERF-202',
          title: 'Pinned older',
          content: 'b',
          isPinned: true,
          createdAt: '2026-01-02T10:00:00.000Z',
          userUid: 'user-alice',
          userEmail: 'alice@example.com',
        },
      },
      {
        id: 'alice-newest',
        data: {
          propertyId: 'ERF-202',
          title: 'Newest unpinned',
          content: 'c',
          isPinned: false,
          createdAt: '2026-01-05T10:00:00.000Z',
          userUid: 'user-alice',
          userEmail: 'alice@example.com',
        },
      },
      {
        id: 'alice-pinned-newer',
        data: {
          propertyId: 'ERF-202',
          title: 'Pinned newer',
          content: 'd',
          isPinned: true,
          createdAt: '2026-01-04T10:00:00.000Z',
          userUid: 'user-alice',
          userEmail: 'alice@example.com',
        },
      },
    ];

    const { db, queries } = createMockFirestore({
      property_notes: [...otherTenantDocs, ...aliceDocs],
    });

    const notes = await getPropertyNotes('ERF-202', db, standardScope);

    assert.equal(queries.length, 1);
    assert.deepEqual(queries[0].wheres, [
      ['propertyId', '==', 'ERF-202'],
      ['userUid', '==', 'user-alice'],
    ]);
    assert.equal(queries[0].limitValue, PROPERTY_RECORDS_QUERY_LIMIT);
    assert.deepEqual(queries[0].orderBys, []);
    // Multi-tenant read reduction: only Alice's 4 docs were scanned (not 44).
    assert.equal(queries[0].docsScanned, 4);

    assert.deepEqual(
      notes.map((n) => n.id),
      ['alice-pinned-newer', 'alice-pinned-older', 'alice-newest', 'alice-old']
    );
  });

  it('getPropertyNotes omits userUid for super_admin while enforcing bounded limit and in-memory sorting', async () => {
    const docs: MockDoc[] = Array.from({ length: PROPERTY_RECORDS_QUERY_LIMIT + 25 }, (_, i) => ({
      id: `note-${i}`,
      data: {
        propertyId: 'ERF-303',
        title: `Note ${i}`,
        content: 'body',
        isPinned: i === 5,
        createdAt: new Date(Date.UTC(2026, 0, 1, 0, i, 0)).toISOString(),
        userUid: `user-${i % 10}`,
        userEmail: `user-${i % 10}@example.com`,
      },
    }));

    const { db, queries } = createMockFirestore({ property_notes: docs });
    const notes = await getPropertyNotes('ERF-303', db, adminScope);

    assert.equal(queries.length, 1);
    assert.deepEqual(queries[0].wheres, [['propertyId', '==', 'ERF-303']]);
    assert.equal(queries[0].limitValue, PROPERTY_RECORDS_QUERY_LIMIT);
    assert.deepEqual(queries[0].orderBys, []);
    assert.equal(queries[0].docsScanned, PROPERTY_RECORDS_QUERY_LIMIT);
    assert.equal(notes.length, PROPERTY_RECORDS_QUERY_LIMIT);
    assert.equal(notes[0].id, 'note-5');
    assert.equal(notes[1].id, `note-${PROPERTY_RECORDS_QUERY_LIMIT - 1}`);
  });

  it('getFieldObservations pushes userUid and limit for standard user, omits orderBy, and sorts createdAt desc', async () => {
    const otherDocs: MockDoc[] = Array.from({ length: 30 }, (_, i) => ({
      id: `obs-other-${i}`,
      data: {
        propertyId: 'ERF-404',
        observationText: 'other',
        riskRating: 'low',
        createdAt: '2026-02-10T10:00:00.000Z',
        userUid: `user-other-${i}`,
        userEmail: 'other@example.com',
      },
    }));

    const aliceDocs: MockDoc[] = [
      {
        id: 'obs-1',
        data: {
          propertyId: 'ERF-404',
          observationText: 'older',
          riskRating: 'medium',
          createdAt: '2026-02-01T10:00:00.000Z',
          userUid: 'user-alice',
          userEmail: 'alice@example.com',
        },
      },
      {
        id: 'obs-2',
        data: {
          propertyId: 'ERF-404',
          observationText: 'newer',
          riskRating: 'high',
          createdAt: '2026-02-09T10:00:00.000Z',
          userUid: 'user-alice',
          userEmail: 'alice@example.com',
        },
      },
    ];

    const { db, queries } = createMockFirestore({
      field_observations: [...otherDocs, ...aliceDocs],
    });

    const observations = await getFieldObservations('ERF-404', db, standardScope);

    assert.equal(queries.length, 1);
    assert.deepEqual(queries[0].wheres, [
      ['propertyId', '==', 'ERF-404'],
      ['userUid', '==', 'user-alice'],
    ]);
    assert.equal(queries[0].limitValue, PROPERTY_RECORDS_QUERY_LIMIT);
    assert.deepEqual(queries[0].orderBys, []);
    assert.equal(queries[0].docsScanned, 2);
    assert.deepEqual(observations.map((o) => o.id), ['obs-2', 'obs-1']);
  });

  it('getFieldObservations omits userUid for super_admin while keeping bounded limit', async () => {
    const docs: MockDoc[] = Array.from({ length: PROPERTY_RECORDS_QUERY_LIMIT + 10 }, (_, i) => ({
      id: `obs-${i}`,
      data: {
        propertyId: 'ERF-404',
        observationText: `obs ${i}`,
        riskRating: 'low',
        createdAt: new Date(Date.UTC(2026, 1, 1, 0, i, 0)).toISOString(),
        userUid: `user-${i % 4}`,
        userEmail: 'u@example.com',
      },
    }));

    const { db, queries } = createMockFirestore({ field_observations: docs });
    const observations = await getFieldObservations('ERF-404', db, adminScope);

    assert.deepEqual(queries[0].wheres, [['propertyId', '==', 'ERF-404']]);
    assert.equal(queries[0].limitValue, PROPERTY_RECORDS_QUERY_LIMIT);
    assert.deepEqual(queries[0].orderBys, []);
    assert.equal(observations.length, PROPERTY_RECORDS_QUERY_LIMIT);
    assert.equal(observations[0].id, `obs-${PROPERTY_RECORDS_QUERY_LIMIT - 1}`);
  });

  it('getPropertyLeads pushes userUid and limit for standard user, omits orderBy, and sorts createdAt desc', async () => {
    const otherDocs: MockDoc[] = Array.from({ length: 25 }, (_, i) => ({
      id: `lead-other-${i}`,
      data: {
        propertyId: 'ERF-505',
        clientName: 'Other Client',
        clientContact: '000',
        interestLevel: 'warm',
        createdAt: '2026-03-10T10:00:00.000Z',
        userUid: `user-other-${i}`,
        userEmail: 'other@example.com',
      },
    }));

    const aliceDocs: MockDoc[] = [
      {
        id: 'lead-1',
        data: {
          propertyId: 'ERF-505',
          clientName: 'First',
          clientContact: '111',
          interestLevel: 'cold',
          createdAt: '2026-03-01T10:00:00.000Z',
          userUid: 'user-alice',
          userEmail: 'alice@example.com',
        },
      },
      {
        id: 'lead-2',
        data: {
          propertyId: 'ERF-505',
          clientName: 'Second',
          clientContact: '222',
          interestLevel: 'hot',
          createdAt: '2026-03-08T10:00:00.000Z',
          userUid: 'user-alice',
          userEmail: 'alice@example.com',
        },
      },
    ];

    const { db, queries } = createMockFirestore({
      property_leads: [...otherDocs, ...aliceDocs],
    });

    const leads = await getPropertyLeads('ERF-505', db, standardScope);

    assert.equal(queries.length, 1);
    assert.deepEqual(queries[0].wheres, [
      ['propertyId', '==', 'ERF-505'],
      ['userUid', '==', 'user-alice'],
    ]);
    assert.equal(queries[0].limitValue, PROPERTY_RECORDS_QUERY_LIMIT);
    assert.deepEqual(queries[0].orderBys, []);
    assert.equal(queries[0].docsScanned, 2);
    assert.deepEqual(leads.map((l) => l.id), ['lead-2', 'lead-1']);
  });

  it('getPropertyLeads omits userUid for super_admin while keeping bounded limit', async () => {
    const docs: MockDoc[] = Array.from({ length: PROPERTY_RECORDS_QUERY_LIMIT + 15 }, (_, i) => ({
      id: `lead-${i}`,
      data: {
        propertyId: 'ERF-505',
        clientName: `Client ${i}`,
        clientContact: '123',
        interestLevel: 'warm',
        createdAt: new Date(Date.UTC(2026, 2, 1, 0, i, 0)).toISOString(),
        userUid: `user-${i % 6}`,
        userEmail: 'u@example.com',
      },
    }));

    const { db, queries } = createMockFirestore({ property_leads: docs });
    const leads = await getPropertyLeads('ERF-505', db, adminScope);

    assert.deepEqual(queries[0].wheres, [['propertyId', '==', 'ERF-505']]);
    assert.equal(queries[0].limitValue, PROPERTY_RECORDS_QUERY_LIMIT);
    assert.deepEqual(queries[0].orderBys, []);
    assert.equal(leads.length, PROPERTY_RECORDS_QUERY_LIMIT);
    assert.equal(leads[0].id, `lead-${PROPERTY_RECORDS_QUERY_LIMIT - 1}`);
  });

  it('keeps applyRequesterScope defense-in-depth post-filter if backend returns unscoped docs', async () => {
    const { db } = createMockFirestore(
      {
        property_notes: [
          {
            id: 'n-own',
            data: {
              propertyId: 'ERF-606',
              title: 'Mine',
              content: 'ok',
              createdAt: '2026-04-01T10:00:00.000Z',
              userUid: 'user-alice',
              userEmail: 'alice@example.com',
            },
          },
          {
            id: 'n-foreign',
            data: {
              propertyId: 'ERF-606',
              title: 'Theirs',
              content: 'nope',
              createdAt: '2026-04-02T10:00:00.000Z',
              userUid: 'user-bob',
              userEmail: 'bob@example.com',
            },
          },
          {
            id: 'n-empty',
            data: {
              propertyId: 'ERF-606',
              title: 'Orphan',
              content: 'nope',
              createdAt: '2026-04-03T10:00:00.000Z',
              userUid: '',
              userEmail: '',
            },
          },
        ],
      },
      { bypassWhereFilter: true }
    );

    const notes = await getPropertyNotes('ERF-606', db, standardScope);
    assert.deepEqual(notes.map((n) => n.id), ['n-own']);
  });
});
