/**
 * ============================================================
 * FILE: src/db/__tests__/operations.propertyQueries.test.ts
 * PURPOSE:
 *   Unit and regression tests for pushed-down userUid filtering,
 *   database-side ordering, bounded limits, and composite index
 *   parity across PostgreSQL (Drizzle) and Firestore in
 *   src/db/operations.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify PostgreSQL SQL generation (toSQL) pushes down users.uid,
 *     ORDER BY, and LIMIT for standard users and omits users.uid for
 *     super_admin while keeping ORDER BY and LIMIT
 *   - Verify PostgreSQL runtime execution applies applyRequesterScope
 *     as defense-in-depth
 *   - Verify Firestore queries push down userUid, orderBy, and limit
 *     for standard users, omit userUid for super_admin, and preserve
 *     deterministic sorting and deny-by-default ownership filtering
 *   - Verify multi-tenant parcel scan counts stay bounded by user
 *     records / limit rather than total cross-tenant records
 *   - Verify composite index definitions in src/db/schema.ts,
 *     src/db/migrations/property_workspace_composite_indexes.sql,
 *     and firestore.indexes.json
 *
 * ARCHITECTURE ROLE:
 *   Automated regression suite for the property workspace data layer.
 *
 * KEY ELEMENTS:
 *   - createMockFirestore(): in-memory Firestore query recorder/executor
 *   - SQL builder assertions via Drizzle .toSQL()
 *   - Schema, migration, and firestore.indexes.json parity checks
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, node:url
 *   - ../operations.ts, ../index.ts
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for property workspace query pushdown and
 *     composite index rollout.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_PROPERTY_QUERY_LIMIT,
  MAX_PROPERTY_QUERY_LIMIT,
  normalizePropertyQueryLimit,
  buildPropertyNotesSqlQuery,
  buildFieldObservationsSqlQuery,
  buildPropertyLeadsSqlQuery,
  getPropertyNotes,
  getFieldObservations,
  getPropertyLeads,
} from '../operations.ts';
import { db as sqlDb } from '../index.ts';

interface RecordedWhere {
  field: string;
  op: string;
  value: unknown;
}

interface RecordedOrderBy {
  field: string;
  direction: string;
}

interface RecordedQueryLog {
  collection: string;
  wheres: RecordedWhere[];
  orderBys: RecordedOrderBy[];
  limitCount: number | null;
  docsMatchedBeforeLimit: number;
  docsReturned: number;
}

interface MockDocRecord {
  docId: string;
  data: Record<string, unknown>;
}

/**
 * In-memory Firestore double that records chained where/orderBy/limit calls,
 * executes them faithfully, and reports how many documents were scanned.
 */
function createMockFirestore(collections: Record<string, MockDocRecord[]>) {
  const queryLogs: RecordedQueryLog[] = [];

  function makeQuery(
    collectionName: string,
    wheres: RecordedWhere[],
    orderBys: RecordedOrderBy[],
    limitCount: number | null,
  ) {
    return {
      where(field: string, op: string, value: unknown) {
        return makeQuery(
          collectionName,
          [...wheres, { field, op, value }],
          orderBys,
          limitCount,
        );
      },
      orderBy(field: string, direction: string = 'asc') {
        return makeQuery(
          collectionName,
          wheres,
          [...orderBys, { field, direction }],
          limitCount,
        );
      },
      limit(count: number) {
        return makeQuery(collectionName, wheres, orderBys, count);
      },
      async get() {
        const docs = [...(collections[collectionName] || [])];
        const filtered = docs.filter((entry) =>
          wheres.every((clause) => {
            if (clause.op === '==') {
              return entry.data[clause.field] === clause.value;
            }
            return true;
          }),
        );

        const sorted = [...filtered].sort((a, b) => {
          for (const ord of orderBys) {
            const av = a.data[ord.field];
            const bv = b.data[ord.field];
            if (av === bv) continue;
            const descMultiplier = ord.direction.toLowerCase() === 'desc' ? -1 : 1;
            if (typeof av === 'boolean' && typeof bv === 'boolean') {
              return (Number(av) - Number(bv)) * descMultiplier;
            }
            return String(av ?? '').localeCompare(String(bv ?? '')) * descMultiplier;
          }
          return 0;
        });

        const limited = limitCount === null ? sorted : sorted.slice(0, limitCount);
        queryLogs.push({
          collection: collectionName,
          wheres,
          orderBys,
          limitCount,
          docsMatchedBeforeLimit: filtered.length,
          docsReturned: limited.length,
        });

        return {
          forEach(cb: (doc: { id: string; data: () => Record<string, unknown> }) => void) {
            for (const entry of limited) {
              cb({
                id: entry.docId,
                data: () => entry.data,
              });
            }
          },
        };
      },
    };
  }

  return {
    queryLogs,
    collection(collectionName: string) {
      return makeQuery(collectionName, [], [], null);
    },
  };
}

describe('normalizePropertyQueryLimit', () => {
  it('defaults to DEFAULT_PROPERTY_QUERY_LIMIT for invalid or omitted values', () => {
    assert.equal(normalizePropertyQueryLimit(), DEFAULT_PROPERTY_QUERY_LIMIT);
    assert.equal(normalizePropertyQueryLimit(0), DEFAULT_PROPERTY_QUERY_LIMIT);
    assert.equal(normalizePropertyQueryLimit(-10), DEFAULT_PROPERTY_QUERY_LIMIT);
    assert.equal(normalizePropertyQueryLimit(Number.NaN), DEFAULT_PROPERTY_QUERY_LIMIT);
    assert.equal(normalizePropertyQueryLimit(Number.POSITIVE_INFINITY), DEFAULT_PROPERTY_QUERY_LIMIT);
  });

  it('clamps to MAX_PROPERTY_QUERY_LIMIT and floors positive floats', () => {
    assert.equal(normalizePropertyQueryLimit(25.9), 25);
    assert.equal(normalizePropertyQueryLimit(500), MAX_PROPERTY_QUERY_LIMIT);
    assert.equal(normalizePropertyQueryLimit(9999), MAX_PROPERTY_QUERY_LIMIT);
  });
});

describe('PostgreSQL query pushdown (Drizzle toSQL)', () => {
  it('getPropertyNotes pushes down users.uid, orderBy(isPinned DESC, createdAt DESC), and limit for standard users', () => {
    const built = buildPropertyNotesSqlQuery('ERF-100', { uid: 'user-a', isSuperAdmin: false }, 40).toSQL();
    assert.match(built.sql, /"property_notes"\."property_id"\s*=\s*\$1/);
    assert.match(built.sql, /"users"\."uid"\s*=\s*\$2/);
    assert.match(built.sql, /order by "property_notes"\."is_pinned" desc,\s*"property_notes"\."created_at" desc/i);
    assert.match(built.sql, /limit \$3/i);
    assert.deepEqual(built.params, ['ERF-100', 'user-a', 40]);
  });

  it('getPropertyNotes omits users.uid while keeping orderBy and limit for super_admin', () => {
    const built = buildPropertyNotesSqlQuery('ERF-100', { uid: 'admin-1', isSuperAdmin: true }, 75).toSQL();
    assert.match(built.sql, /"property_notes"\."property_id"\s*=\s*\$1/);
    assert.doesNotMatch(built.sql, /"users"\."uid"\s*=/);
    assert.match(built.sql, /order by "property_notes"\."is_pinned" desc,\s*"property_notes"\."created_at" desc/i);
    assert.match(built.sql, /limit \$2/i);
    assert.deepEqual(built.params, ['ERF-100', 75]);
  });

  it('getFieldObservations pushes down users.uid, orderBy(createdAt DESC), and limit for standard users', () => {
    const built = buildFieldObservationsSqlQuery('ERF-200', { uid: 'user-b', isSuperAdmin: false }, 30).toSQL();
    assert.match(built.sql, /"field_observations"\."property_id"\s*=\s*\$1/);
    assert.match(built.sql, /"users"\."uid"\s*=\s*\$2/);
    assert.match(built.sql, /order by "field_observations"\."created_at" desc/i);
    assert.match(built.sql, /limit \$3/i);
    assert.deepEqual(built.params, ['ERF-200', 'user-b', 30]);
  });

  it('getFieldObservations omits users.uid while keeping orderBy and limit for super_admin', () => {
    const built = buildFieldObservationsSqlQuery('ERF-200', { uid: 'admin-1', isSuperAdmin: true }, 50).toSQL();
    assert.match(built.sql, /"field_observations"\."property_id"\s*=\s*\$1/);
    assert.doesNotMatch(built.sql, /"users"\."uid"\s*=/);
    assert.match(built.sql, /order by "field_observations"\."created_at" desc/i);
    assert.match(built.sql, /limit \$2/i);
    assert.deepEqual(built.params, ['ERF-200', 50]);
  });

  it('getPropertyLeads pushes down users.uid, orderBy(createdAt DESC), and limit for standard users', () => {
    const built = buildPropertyLeadsSqlQuery('ERF-300', { uid: 'user-c', isSuperAdmin: false }, 20).toSQL();
    assert.match(built.sql, /"property_leads"\."property_id"\s*=\s*\$1/);
    assert.match(built.sql, /"users"\."uid"\s*=\s*\$2/);
    assert.match(built.sql, /order by "property_leads"\."created_at" desc/i);
    assert.match(built.sql, /limit \$3/i);
    assert.deepEqual(built.params, ['ERF-300', 'user-c', 20]);
  });

  it('getPropertyLeads omits users.uid while keeping orderBy and limit for super_admin', () => {
    const built = buildPropertyLeadsSqlQuery('ERF-300', { uid: 'admin-1', isSuperAdmin: true }, 60).toSQL();
    assert.match(built.sql, /"property_leads"\."property_id"\s*=\s*\$1/);
    assert.doesNotMatch(built.sql, /"users"\."uid"\s*=/);
    assert.match(built.sql, /order by "property_leads"\."created_at" desc/i);
    assert.match(built.sql, /limit \$2/i);
    assert.deepEqual(built.params, ['ERF-300', 60]);
  });
});

describe('Firestore query pushdown, ordering, limits, and defense-in-depth', () => {
  it('getPropertyNotes pushes down userUid, orderBy(isPinned desc, createdAt desc), and limit for standard users', async () => {
    const previousSqlHost = process.env.SQL_HOST;
    delete process.env.SQL_HOST;
    try {
      const mockDb = createMockFirestore({
        property_notes: [
          {
            docId: 'n-other',
            data: {
              propertyId: 'ERF-1',
              title: 'Other tenant pinned',
              content: 'secret',
              isPinned: true,
              createdAt: '2026-12-28T12:00:00.000Z',
              updatedAt: '2026-12-28T12:00:00.000Z',
              userUid: 'user-other',
              userEmail: 'other@example.com',
            },
          },
          {
            docId: 'n-old-unpinned',
            data: {
              propertyId: 'ERF-1',
              title: 'Old unpinned',
              content: 'body',
              isPinned: false,
              createdAt: '2026-12-20T10:00:00.000Z',
              updatedAt: '2026-12-20T10:00:00.000Z',
              userUid: 'user-a',
              userEmail: 'a@example.com',
            },
          },
          {
            docId: 'n-new-unpinned',
            data: {
              propertyId: 'ERF-1',
              title: 'New unpinned',
              content: 'body',
              isPinned: false,
              createdAt: '2026-12-27T10:00:00.000Z',
              updatedAt: '2026-12-27T10:00:00.000Z',
              userUid: 'user-a',
              userEmail: 'a@example.com',
            },
          },
          {
            docId: 'n-pinned-older',
            data: {
              propertyId: 'ERF-1',
              title: 'Pinned older',
              content: 'body',
              isPinned: true,
              createdAt: '2026-12-21T10:00:00.000Z',
              updatedAt: '2026-12-21T10:00:00.000Z',
              userUid: 'user-a',
              userEmail: 'a@example.com',
            },
          },
          {
            docId: 'n-pinned-newer',
            data: {
              propertyId: 'ERF-1',
              title: 'Pinned newer',
              content: 'body',
              isPinned: true,
              createdAt: '2026-12-25T10:00:00.000Z',
              updatedAt: '2026-12-25T10:00:00.000Z',
              userUid: 'user-a',
              userEmail: 'a@example.com',
            },
          },
        ],
      });

      const notes = await getPropertyNotes('ERF-1', mockDb, { uid: 'user-a', isSuperAdmin: false }, 3);
      assert.equal(mockDb.queryLogs.length, 1);
      const log = mockDb.queryLogs[0];
      assert.deepEqual(log.wheres, [
        { field: 'propertyId', op: '==', value: 'ERF-1' },
        { field: 'userUid', op: '==', value: 'user-a' },
      ]);
      assert.deepEqual(log.orderBys, [
        { field: 'isPinned', direction: 'desc' },
        { field: 'createdAt', direction: 'desc' },
      ]);
      assert.equal(log.limitCount, 3);
      assert.deepEqual(
        notes.map((n) => n.id),
        ['n-pinned-newer', 'n-pinned-older', 'n-new-unpinned'],
      );
    } finally {
      if (previousSqlHost !== undefined) process.env.SQL_HOST = previousSqlHost;
    }
  });

  it('getPropertyNotes omits userUid while preserving orderBy and limit for super_admin', async () => {
    const previousSqlHost = process.env.SQL_HOST;
    delete process.env.SQL_HOST;
    try {
      const mockDb = createMockFirestore({
        property_notes: [
          {
            docId: 'n-1',
            data: {
              propertyId: 'ERF-1',
              title: 'Tenant 1',
              content: 'c1',
              isPinned: false,
              createdAt: '2026-12-26T10:00:00.000Z',
              updatedAt: '2026-12-26T10:00:00.000Z',
              userUid: 'user-1',
              userEmail: '1@example.com',
            },
          },
          {
            docId: 'n-2',
            data: {
              propertyId: 'ERF-1',
              title: 'Tenant 2 pinned',
              content: 'c2',
              isPinned: true,
              createdAt: '2026-12-22T10:00:00.000Z',
              updatedAt: '2026-12-22T10:00:00.000Z',
              userUid: 'user-2',
              userEmail: '2@example.com',
            },
          },
          {
            docId: 'n-3',
            data: {
              propertyId: 'ERF-1',
              title: 'Tenant 3 older',
              content: 'c3',
              isPinned: false,
              createdAt: '2026-12-20T10:00:00.000Z',
              updatedAt: '2026-12-20T10:00:00.000Z',
              userUid: 'user-3',
              userEmail: '3@example.com',
            },
          },
        ],
      });

      const notes = await getPropertyNotes('ERF-1', mockDb, { uid: 'admin', isSuperAdmin: true }, 2);
      const log = mockDb.queryLogs[0];
      assert.deepEqual(log.wheres, [{ field: 'propertyId', op: '==', value: 'ERF-1' }]);
      assert.deepEqual(log.orderBys, [
        { field: 'isPinned', direction: 'desc' },
        { field: 'createdAt', direction: 'desc' },
      ]);
      assert.equal(log.limitCount, 2);
      assert.deepEqual(
        notes.map((n) => n.id),
        ['n-2', 'n-1'],
      );
    } finally {
      if (previousSqlHost !== undefined) process.env.SQL_HOST = previousSqlHost;
    }
  });

  it('getFieldObservations and getPropertyLeads push down userUid, orderBy(createdAt desc), and limit', async () => {
    const previousSqlHost = process.env.SQL_HOST;
    delete process.env.SQL_HOST;
    try {
      const mockDb = createMockFirestore({
        field_observations: [
          {
            docId: 'o-other',
            data: {
              propertyId: 'ERF-2',
              observationText: 'Other',
              riskRating: 'high',
              createdAt: '2026-12-28T10:00:00.000Z',
              userUid: 'user-other',
              userEmail: 'other@example.com',
            },
          },
          {
            docId: 'o-old',
            data: {
              propertyId: 'ERF-2',
              observationText: 'Older',
              riskRating: 'low',
              createdAt: '2026-12-21T10:00:00.000Z',
              userUid: 'user-a',
              userEmail: 'a@example.com',
            },
          },
          {
            docId: 'o-new',
            data: {
              propertyId: 'ERF-2',
              observationText: 'Newer',
              riskRating: 'medium',
              createdAt: '2026-12-27T10:00:00.000Z',
              userUid: 'user-a',
              userEmail: 'a@example.com',
            },
          },
        ],
        property_leads: [
          {
            docId: 'l-other',
            data: {
              propertyId: 'ERF-2',
              clientName: 'Other Client',
              clientContact: '021',
              interestLevel: 'hot',
              createdAt: '2026-12-28T10:00:00.000Z',
              userUid: 'user-other',
              userEmail: 'other@example.com',
            },
          },
          {
            docId: 'l-old',
            data: {
              propertyId: 'ERF-2',
              clientName: 'Old Client',
              clientContact: '021',
              interestLevel: 'warm',
              createdAt: '2026-12-21T10:00:00.000Z',
              userUid: 'user-a',
              userEmail: 'a@example.com',
            },
          },
          {
            docId: 'l-new',
            data: {
              propertyId: 'ERF-2',
              clientName: 'New Client',
              clientContact: '021',
              interestLevel: 'hot',
              createdAt: '2026-12-27T10:00:00.000Z',
              userUid: 'user-a',
              userEmail: 'a@example.com',
            },
          },
        ],
      });

      const obs = await getFieldObservations('ERF-2', mockDb, { uid: 'user-a', isSuperAdmin: false }, 10);
      const leads = await getPropertyLeads('ERF-2', mockDb, { uid: 'user-a', isSuperAdmin: false }, 10);
      const adminObs = await getFieldObservations('ERF-2', mockDb, { uid: 'admin', isSuperAdmin: true }, 2);
      const adminLeads = await getPropertyLeads('ERF-2', mockDb, { uid: 'admin', isSuperAdmin: true }, 2);

      assert.deepEqual(obs.map((o) => o.id), ['o-new', 'o-old']);
      assert.deepEqual(leads.map((l) => l.id), ['l-new', 'l-old']);
      assert.deepEqual(adminObs.map((o) => o.id), ['o-other', 'o-new']);
      assert.deepEqual(adminLeads.map((l) => l.id), ['l-other', 'l-new']);

      assert.deepEqual(mockDb.queryLogs[0].wheres, [
        { field: 'propertyId', op: '==', value: 'ERF-2' },
        { field: 'userUid', op: '==', value: 'user-a' },
      ]);
      assert.deepEqual(mockDb.queryLogs[0].orderBys, [{ field: 'createdAt', direction: 'desc' }]);
      assert.equal(mockDb.queryLogs[0].limitCount, 10);

      assert.deepEqual(mockDb.queryLogs[1].wheres, [
        { field: 'propertyId', op: '==', value: 'ERF-2' },
        { field: 'userUid', op: '==', value: 'user-a' },
      ]);
      assert.deepEqual(mockDb.queryLogs[1].orderBys, [{ field: 'createdAt', direction: 'desc' }]);
      assert.equal(mockDb.queryLogs[1].limitCount, 10);

      assert.deepEqual(mockDb.queryLogs[2].wheres, [{ field: 'propertyId', op: '==', value: 'ERF-2' }]);
      assert.equal(mockDb.queryLogs[2].limitCount, 2);

      assert.deepEqual(mockDb.queryLogs[3].wheres, [{ field: 'propertyId', op: '==', value: 'ERF-2' }]);
      assert.equal(mockDb.queryLogs[3].limitCount, 2);
    } finally {
      if (previousSqlHost !== undefined) process.env.SQL_HOST = previousSqlHost;
    }
  });

  it('retains applyRequesterScope defense-in-depth on SQL results with missing or mismatched userUid', async () => {
    const previousSqlHost = process.env.SQL_HOST;
    const originalExecute = sqlDb.execute;
    const originalSelect = sqlDb.select;
    process.env.SQL_HOST = '127.0.0.1';

    try {
      (sqlDb as any).execute = async () => ({ rows: [{ '?column?': 1 }] });
      const returnedRows = [
        {
          id: 1,
          propertyId: 'ERF-SQL',
          title: 'Owned',
          content: 'ok',
          color: 'white',
          isArchived: false,
          isPinned: true,
          createdAt: new Date('2026-12-27T00:00:00Z'),
          updatedAt: new Date('2026-12-27T00:00:00Z'),
          userEmail: 'owner@example.com',
          userUid: 'user-owner',
        },
        {
          id: 2,
          propertyId: 'ERF-SQL',
          title: 'Missing uid',
          content: 'must not leak',
          color: 'white',
          isArchived: false,
          isPinned: false,
          createdAt: new Date('2026-12-26T00:00:00Z'),
          updatedAt: new Date('2026-12-26T00:00:00Z'),
          userEmail: 'ghost@example.com',
          userUid: '',
        },
      ];

      let capturedLimit: number | null = null;
      (sqlDb as any).select = () => ({
        from: () => ({
          innerJoin: () => ({
            where: () => ({
              orderBy: () => ({
                limit: async (n: number) => {
                  capturedLimit = n;
                  return returnedRows;
                },
              }),
            }),
          }),
        }),
      });

      const untouchedFirestore = createMockFirestore({});
      const notes = await getPropertyNotes('ERF-SQL', untouchedFirestore, { uid: 'user-owner', isSuperAdmin: false }, 15);
      assert.equal(capturedLimit, 15);
      assert.equal(untouchedFirestore.queryLogs.length, 0, 'SQL path should not fall back to Firestore');
      assert.deepEqual(notes.map((n) => n.id), [1]);
    } finally {
      (sqlDb as any).execute = originalExecute;
      (sqlDb as any).select = originalSelect;
      if (previousSqlHost === undefined) {
        delete process.env.SQL_HOST;
      } else {
        process.env.SQL_HOST = previousSqlHost;
      }
    }
  });

  it('bounds multi-tenant parcel scans to O(min(user_records, limit)) instead of total cross-tenant records', async () => {
    const previousSqlHost = process.env.SQL_HOST;
    delete process.env.SQL_HOST;
    try {
      const tenantCount = 50;
      const recordsPerTenant = 20;
      const notesDocs: MockDocRecord[] = [];
      const obsDocs: MockDocRecord[] = [];
      const leadDocs: MockDocRecord[] = [];

      for (let t = 0; t < tenantCount; t++) {
        const uid = `tenant-user-${t}`;
        for (let r = 0; r < recordsPerTenant; r++) {
          const ts = new Date(Date.UTC(2026, 11, 1, t, r, 0)).toISOString();
          notesDocs.push({
            docId: `n-${t}-${r}`,
            data: {
              propertyId: 'ERF-HOT-1',
              title: `Note ${t}-${r}`,
              content: 'body',
              isPinned: r === 0,
              createdAt: ts,
              updatedAt: ts,
              userUid: uid,
              userEmail: `${uid}@example.com`,
            },
          });
          obsDocs.push({
            docId: `o-${t}-${r}`,
            data: {
              propertyId: 'ERF-HOT-1',
              observationText: `Obs ${t}-${r}`,
              riskRating: 'low',
              createdAt: ts,
              userUid: uid,
              userEmail: `${uid}@example.com`,
            },
          });
          leadDocs.push({
            docId: `l-${t}-${r}`,
            data: {
              propertyId: 'ERF-HOT-1',
              clientName: `Client ${t}-${r}`,
              clientContact: '021',
              interestLevel: 'warm',
              createdAt: ts,
              userUid: uid,
              userEmail: `${uid}@example.com`,
            },
          });
        }
      }

      const mockDb = createMockFirestore({
        property_notes: notesDocs,
        field_observations: obsDocs,
        property_leads: leadDocs,
      });

      const [stdNotes, stdObs, stdLeads] = await Promise.all([
        getPropertyNotes('ERF-HOT-1', mockDb, { uid: 'tenant-user-0', isSuperAdmin: false }),
        getFieldObservations('ERF-HOT-1', mockDb, { uid: 'tenant-user-0', isSuperAdmin: false }),
        getPropertyLeads('ERF-HOT-1', mockDb, { uid: 'tenant-user-0', isSuperAdmin: false }),
      ]);

      assert.equal(stdNotes.length, recordsPerTenant);
      assert.equal(stdObs.length, recordsPerTenant);
      assert.equal(stdLeads.length, recordsPerTenant);
      assert.equal(stdNotes[0].isPinned, true, 'pinned note must sort first');

      for (const log of mockDb.queryLogs.slice(0, 3)) {
        assert.equal(log.docsMatchedBeforeLimit, recordsPerTenant, 'standard-user query must only scan own records');
        assert.equal(log.docsReturned, recordsPerTenant);
      }

      const [adminNotes, adminObs, adminLeads] = await Promise.all([
        getPropertyNotes('ERF-HOT-1', mockDb, { uid: 'super-admin', isSuperAdmin: true }),
        getFieldObservations('ERF-HOT-1', mockDb, { uid: 'super-admin', isSuperAdmin: true }),
        getPropertyLeads('ERF-HOT-1', mockDb, { uid: 'super-admin', isSuperAdmin: true }),
      ]);

      assert.equal(adminNotes.length, DEFAULT_PROPERTY_QUERY_LIMIT);
      assert.equal(adminObs.length, DEFAULT_PROPERTY_QUERY_LIMIT);
      assert.equal(adminLeads.length, DEFAULT_PROPERTY_QUERY_LIMIT);
      for (const log of mockDb.queryLogs.slice(3, 6)) {
        assert.equal(log.docsReturned, DEFAULT_PROPERTY_QUERY_LIMIT, 'super_admin read must stay bounded by default limit');
      }
    } finally {
      if (previousSqlHost !== undefined) process.env.SQL_HOST = previousSqlHost;
    }
  });
});

describe('Composite index definitions parity', () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

  it('src/db/schema.ts declares all 6 composite indexes for property_notes, field_observations, and property_leads', () => {
    const schemaSrc = fs.readFileSync(path.resolve(root, 'src/db/schema.ts'), 'utf8');
    const expectedIndexes = [
      'property_notes_property_user_pinned_created_idx',
      'property_notes_property_pinned_created_idx',
      'field_observations_property_user_created_idx',
      'field_observations_property_created_idx',
      'property_leads_property_user_created_idx',
      'property_leads_property_created_idx',
    ];
    for (const idxName of expectedIndexes) {
      assert.ok(schemaSrc.includes(idxName), `Expected ${idxName} in src/db/schema.ts`);
    }
  });

  it('SQL migration creates all 6 composite indexes with CREATE INDEX CONCURRENTLY IF NOT EXISTS', () => {
    const migrationSql = fs.readFileSync(
      path.resolve(root, 'src/db/migrations/property_workspace_composite_indexes.sql'),
      'utf8',
    );
    const expectedIndexes = [
      'property_notes_property_user_pinned_created_idx',
      'property_notes_property_pinned_created_idx',
      'field_observations_property_user_created_idx',
      'field_observations_property_created_idx',
      'property_leads_property_user_created_idx',
      'property_leads_property_created_idx',
    ];
    for (const idxName of expectedIndexes) {
      assert.match(
        migrationSql,
        new RegExp(`CREATE INDEX CONCURRENTLY IF NOT EXISTS ${idxName}`),
        `Expected non-blocking CONCURRENTLY index creation for ${idxName}`,
      );
    }
  });

  it('firestore.indexes.json defines all 6 composite indexes for standard-user and super-admin ordered queries', () => {
    const raw = fs.readFileSync(path.resolve(root, 'firestore.indexes.json'), 'utf8');
    const parsed = JSON.parse(raw) as {
      indexes: Array<{
        collectionGroup: string;
        queryScope: string;
        fields: Array<{ fieldPath: string; order?: string }>;
      }>;
    };

    const signatures = new Set(
      parsed.indexes.map(
        (idx) =>
          `${idx.collectionGroup}:${idx.queryScope}:${idx.fields.map((f) => `${f.fieldPath}:${f.order || ''}`).join(',')}`,
      ),
    );

    const expectedSignatures = [
      'property_notes:COLLECTION:propertyId:ASCENDING,userUid:ASCENDING,isPinned:DESCENDING,createdAt:DESCENDING',
      'property_notes:COLLECTION:propertyId:ASCENDING,isPinned:DESCENDING,createdAt:DESCENDING',
      'field_observations:COLLECTION:propertyId:ASCENDING,userUid:ASCENDING,createdAt:DESCENDING',
      'field_observations:COLLECTION:propertyId:ASCENDING,createdAt:DESCENDING',
      'property_leads:COLLECTION:propertyId:ASCENDING,userUid:ASCENDING,createdAt:DESCENDING',
      'property_leads:COLLECTION:propertyId:ASCENDING,createdAt:DESCENDING',
    ];

    for (const sig of expectedSignatures) {
      assert.ok(signatures.has(sig), `Missing Firestore composite index: ${sig}`);
    }
  });
});
