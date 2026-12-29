/**
 * ============================================================
 * FILE: scripts/report-seal-store.test.ts
 * PURPOSE:
 *   Test suite for ReportSealStore: Firestore persistence and dual-key lookup.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ReportSealStore,
  SealGuardError,
  type VerifiedSealWriteContext,
} from '../src/services/reports/ReportSealStore.js';
import type { ReportSealRecord } from '../src/services/reports/types.js';

function createFakeFirestore() {
  const store = new Map<string, Record<string, unknown>>();

  return {
    collection: (collName: string) => ({
      doc: (docId: string) => {
        const key = `${collName}/${docId}`;
        return {
          get: async () => ({
            exists: store.has(key),
            data: () => store.get(key) || null,
          }),
          set: async (data: Record<string, unknown>) => {
            store.set(key, { ...data });
          },
        };
      },
      where: (field: string, op: string, val: any) => ({
        limit: (n: number) => ({
          get: async () => {
            const matches: any[] = [];
            for (const [key, doc] of store.entries()) {
              if (key.startsWith(`${collName}/`) && doc[field] === val) {
                matches.push({
                  id: key.replace(`${collName}/`, ''),
                  data: () => doc,
                });
                if (matches.length >= n) break;
              }
            }
            return {
              docs: matches,
              empty: matches.length === 0,
            };
          },
        }),
      }),
    }),
    _rawStore: store,
  };
}

const mockSeal: ReportSealRecord = {
  id: 'b94d27b9934d3e08a52e52d7da7dabfac484efe37a5380ee9088f7ace2efcde9',
  shortCode: 'CW-B94D27B9',
  parcelId: 'parcel-101',
  erfNumber: '101',
  allotmentArea: 'Cape Town',
  valuationZar: 5000000,
  monthlyRatesZar: 3200,
  zoningCode: 'GR4',
  coordinates: [18.42, -33.92],
  tenantId: 'tenant-bank-1',
  generatedAt: '2026-10-11T12:00:00.000Z',
  expiresAt: null,
  reportType: 'due_diligence_dossier',
  canonicalJson: '{}',
};

const verifiedContext: VerifiedSealWriteContext = {
  verified: true,
  tenantId: 'tenant-bank-1',
  entitlementSource: 'subscription',
  uid: 'user-bank-1',
};

test('ReportSealStore: saveSeal rejects writes omitting verified entitlement or tenant context', async () => {
  const fakeDb = createFakeFirestore();
  const sealStore = new ReportSealStore({ db: fakeDb as any });

  await assert.rejects(
    () => sealStore.saveSeal(mockSeal),
    (err: unknown) => err instanceof SealGuardError && err.code === 'SEAL_ENTITLEMENT_REQUIRED'
  );

  await assert.rejects(
    () =>
      sealStore.saveSeal(mockSeal, {
        verified: true,
        tenantId: '   ',
        entitlementSource: 'subscription',
      }),
    (err: unknown) => err instanceof SealGuardError && err.code === 'SEAL_TENANT_REQUIRED'
  );

  await assert.rejects(
    () =>
      sealStore.saveSeal(mockSeal, {
        verified: true,
        tenantId: 'tenant-other',
        entitlementSource: 'subscription',
      }),
    (err: unknown) => err instanceof SealGuardError && err.code === 'SEAL_TENANT_MISMATCH'
  );

  assert.equal(fakeDb._rawStore.size, 0, 'rejected writes must not persist anything');
});

test('ReportSealStore: saveSeal omits undefined optional fields', async () => {
  const fakeDb = createFakeFirestore();
  const sealStore = new ReportSealStore({ db: fakeDb as any });

  const record = {
    ...mockSeal,
    id: 'c'.repeat(64),
    shortCode: 'CW-CCCCCCCC',
    generatedByUserId: undefined,
  } as ReportSealRecord;

  await sealStore.saveSeal(record, verifiedContext);
  const stored = fakeDb._rawStore.get(`report_seals/${record.id}`)!;

  assert.equal('generatedByUserId' in stored, false);
  assert.ok(Object.values(stored).every((value) => value !== undefined));
});

test('ReportSealStore: saveSeal persists record in /report_seals', async () => {
  const fakeDb = createFakeFirestore();
  const sealStore = new ReportSealStore({ db: fakeDb as any });

  await sealStore.saveSeal(mockSeal, verifiedContext);
  const byFullId = await sealStore.getSealById(mockSeal.id);

  assert.ok(byFullId);
  assert.equal(byFullId.id, mockSeal.id);
  assert.equal(byFullId.shortCode, 'CW-B94D27B9');
});

test('ReportSealStore: getSealByIdOrShortCode resolves by 64-char full hash', async () => {
  const fakeDb = createFakeFirestore();
  const sealStore = new ReportSealStore({ db: fakeDb as any });
  await sealStore.saveSeal(mockSeal, verifiedContext);

  const found = await sealStore.getSealByIdOrShortCode(mockSeal.id);
  assert.ok(found);
  assert.equal(found.valuationZar, 5000000);
});

test('ReportSealStore: getSealByIdOrShortCode resolves by shortCode (case-insensitive)', async () => {
  const fakeDb = createFakeFirestore();
  const sealStore = new ReportSealStore({ db: fakeDb as any });
  await sealStore.saveSeal(mockSeal, verifiedContext);

  // Standard uppercase
  const foundUpper = await sealStore.getSealByIdOrShortCode('CW-B94D27B9');
  assert.ok(foundUpper);
  assert.equal(foundUpper.id, mockSeal.id);

  // Lowercase variation from query params
  const foundLower = await sealStore.getSealByIdOrShortCode('cw-b94d27b9');
  assert.ok(foundLower);
  assert.equal(foundLower.id, mockSeal.id);

  // Bare hex without CW- prefix
  const foundBare = await sealStore.getSealByIdOrShortCode('b94d27b9');
  assert.ok(foundBare);
  assert.equal(foundBare.id, mockSeal.id);
});

test('ReportSealStore: getSealByIdOrShortCode returns null for nonexistent seal', async () => {
  const fakeDb = createFakeFirestore();
  const sealStore = new ReportSealStore({ db: fakeDb as any });

  const notFound = await sealStore.getSealByIdOrShortCode('CW-UNKNOWN9');
  assert.equal(notFound, null);
});
