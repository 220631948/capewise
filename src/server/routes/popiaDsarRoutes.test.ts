/**
 * ============================================================
 * FILE: src/server/routes/popiaDsarRoutes.test.ts
 * PURPOSE:
 *   Integration tests for tenant-admin POPIA DSAR routes:
 *   search, export, rectify, marketing opt-out, erasure, and audit listing.
 *   Verifies tenant scoping and zero raw PII in immutable audit records.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { createPopiaDsarRouter } from './popiaDsarRoutes.ts';

function makeFakeFirestore() {
  const collections = new Map<string, Map<string, Record<string, any>>>();
  const ensureCol = (name: string) => {
    if (!collections.has(name)) collections.set(name, new Map());
    return collections.get(name)!;
  };

  const buildQuery = (name: string, filters: Array<{ field: string; value: any }> = []) => ({
    where: (field: string, _op: string, value: any) => buildQuery(name, [...filters, { field, value }]),
    orderBy: () => buildQuery(name, filters),
    limit: () => buildQuery(name, filters),
    get: async () => {
      const col = ensureCol(name);
      const docs = Array.from(col.entries())
        .filter(([, data]) => filters.every((f) => data[f.field] === f.value))
        .map(([id, data]) => ({
          id,
          data: () => ({ ...data }),
          ref: {
            id,
            update: async (patch: Record<string, any>) => {
              col.set(id, { ...col.get(id), ...patch });
            },
            delete: async () => {
              col.delete(id);
            },
          },
        }));
      return { docs, size: docs.length, forEach: (cb: (doc: any) => void) => docs.forEach(cb) };
    },
  });

  let autoIdSeq = 0;
  const db = {
    collection: (name: string) => ({
      ...buildQuery(name),
      doc: (id?: string) => {
        const docId = id || `${name}-auto-${++autoIdSeq}`;
        return {
          id: docId,
          get: async () => {
            const data = ensureCol(name).get(docId);
            return { exists: Boolean(data), id: docId, data: () => (data ? { ...data } : undefined) };
          },
          set: async (data: Record<string, any>) => {
            ensureCol(name).set(docId, { ...data });
          },
          update: async (patch: Record<string, any>) => {
            const cur = ensureCol(name).get(docId) ?? {};
            ensureCol(name).set(docId, { ...cur, ...patch });
          },
          delete: async () => {
            ensureCol(name).delete(docId);
          },
        };
      },
    }),
  };

  return { db, collections, ensureCol };
}

test('POPIA DSAR lifecycle: search, export, opt-out, erase scoped strictly to caller tenant and zero raw PII in audit', async () => {
  const fake = makeFakeFirestore();
  const leadsCol = fake.ensureCol('property_leads');
  leadsCol.set('lead-alpha-1', {
    tenantId: 'tenant-alpha',
    propertyId: 'ERF-100',
    userUid: 'agent-1',
    clientName: 'Thabo Mokoena',
    clientContact: 'thabo@investor.co.za',
    lawfulBasis: 'consent',
    s18NoticeStatus: 'sent',
    s69MarketingOptIn: true,
    createdAt: new Date().toISOString(),
  });
  leadsCol.set('lead-beta-1', {
    tenantId: 'tenant-beta',
    propertyId: 'ERF-200',
    userUid: 'agent-2',
    clientName: 'Thabo Mokoena',
    clientContact: 'thabo@investor.co.za',
    lawfulBasis: 'consent',
    s18NoticeStatus: 'sent',
    s69MarketingOptIn: true,
    createdAt: new Date().toISOString(),
  });

  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    req.auth = {
      decodedToken: { uid: 'admin-alpha', email: 'admin@alpha.test' },
      identity: { uid: 'admin-alpha', tenantId: 'tenant-alpha', role: 'tenant_admin', isSuperAdmin: false },
    };
    next();
  });
  app.use(
    createPopiaDsarRouter({
      getDb: () => fake.db as any,
      getAdminApp: () => ({ name: 'test' } as any),
    }),
  );

  const srv = http.createServer(app);
  srv.listen(0);
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  const baseUrl = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;

  try {
    // 1. Search only returns tenant-alpha lead
    const searchRes = await fetch(`${baseUrl}/api/popia/dsar/search`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ identifier: 'thabo@investor.co.za' }),
    });
    assert.strictEqual(searchRes.status, 200);
    const searchBody: any = await searchRes.json();
    assert.strictEqual(searchBody.leads.length, 1);
    assert.strictEqual(searchBody.leads[0].id, 'lead-alpha-1');

    // 2. Export returns bundle + audit receipt
    const exportRes = await fetch(`${baseUrl}/api/popia/dsar/export`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ identifier: 'thabo@investor.co.za' }),
    });
    assert.strictEqual(exportRes.status, 200);
    const exportBody: any = await exportRes.json();
    assert.strictEqual(exportBody.exportBundle.leads.length, 1);
    assert.ok(exportBody.receipt?.receiptId);

    // 3. Section 69 marketing opt-out suppresses only tenant-alpha
    const optOutRes = await fetch(`${baseUrl}/api/popia/dsar/opt-out`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ identifier: 'thabo@investor.co.za' }),
    });
    assert.strictEqual(optOutRes.status, 200);
    assert.strictEqual(leadsCol.get('lead-alpha-1')?.s69MarketingOptIn, false);
    assert.strictEqual(leadsCol.get('lead-beta-1')?.s69MarketingOptIn, true, 'other tenant must be untouched');

    // 4. Erasure deletes only tenant-alpha lead
    const eraseRes = await fetch(`${baseUrl}/api/popia/dsar/erase`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ identifier: 'thabo@investor.co.za' }),
    });
    assert.strictEqual(eraseRes.status, 200);
    const eraseBody: any = await eraseRes.json();
    assert.strictEqual(eraseBody.affectedFirestoreLeads, 1);
    assert.strictEqual(leadsCol.has('lead-alpha-1'), false);
    assert.strictEqual(leadsCol.has('lead-beta-1'), true, 'other tenant lead must remain intact');

    // 5. Audit log contains immutable entries with ZERO raw PII
    const auditRes = await fetch(`${baseUrl}/api/popia/audit`);
    assert.strictEqual(auditRes.status, 200);
    const auditBody: any = await auditRes.json();
    assert.ok(auditBody.events.length >= 3);
    const serializedAudit = JSON.stringify(auditBody.events);
    assert.ok(!serializedAudit.includes('thabo@investor.co.za'), 'audit trail must never store raw contact PII');
    assert.ok(!serializedAudit.includes('Thabo Mokoena'), 'audit trail must never store raw client name PII');
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
});
