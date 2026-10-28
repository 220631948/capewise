/**
 * ============================================================
 * FILE: scripts/report-seal-store.test.ts
 * PURPOSE:
 *   Test suite for ReportSealStore: Firestore persistence and dual-key lookup.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ReportSealStore } from '../src/services/reports/ReportSealStore.js';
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

test('ReportSealStore: saveSeal persists record in /report_seals', async () => {
  const fakeDb = createFakeFirestore();
  const sealStore = new ReportSealStore({ db: fakeDb as any });

  await sealStore.saveSeal(mockSeal);
  const byFullId = await sealStore.getSealById(mockSeal.id);

  assert.ok(byFullId);
  assert.equal(byFullId.id, mockSeal.id);
  assert.equal(byFullId.shortCode, 'CW-B94D27B9');
});

test('ReportSealStore: getSealByIdOrShortCode resolves by 64-char full hash', async () => {
  const fakeDb = createFakeFirestore();
  const sealStore = new ReportSealStore({ db: fakeDb as any });
  await sealStore.saveSeal(mockSeal);

  const found = await sealStore.getSealByIdOrShortCode(mockSeal.id);
  assert.ok(found);
  assert.equal(found.valuationZar, 5000000);
});

test('ReportSealStore: getSealByIdOrShortCode resolves by shortCode (case-insensitive)', async () => {
  const fakeDb = createFakeFirestore();
  const sealStore = new ReportSealStore({ db: fakeDb as any });
  await sealStore.saveSeal(mockSeal);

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

test('ReportSealStore: saveSeal throws on persistence failure (no false durable claim)', async () => {
  const store = new Map<string, Record<string, unknown>>();
  const failingDb = {
    collection: () => ({
      doc: (docId: string) => ({
        get: async () => ({ exists: store.has(docId), data: () => store.get(docId) || null }),
        set: async () => {
          throw new Error('Firestore write failed');
        },
      }),
    }),
  };
  const sealStore = new ReportSealStore({ db: failingDb as any });

  await assert.rejects(
    sealStore.saveSeal(mockSeal),
    /Firestore write failed/,
    'saveSeal must propagate persistence failure'
  );
});

test('ReportSealStore: saveSeal read-back verifies persistence after write', async () => {
  const store = new Map<string, Record<string, unknown>>();
  const verifyDb = {
    collection: () => ({
      doc: (docId: string) => {
        const key = docId;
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
    }),
  };
  const sealStore = new ReportSealStore({ db: verifyDb as any });

  await sealStore.saveSeal(mockSeal);

  // Read back and verify the persisted record matches
  const persisted = await sealStore.getSealById(mockSeal.id);
  assert.ok(persisted, 'record must be readable back after save');
  assert.equal(persisted!.id, mockSeal.id);
  assert.equal(persisted!.shortCode, mockSeal.shortCode);
  assert.equal(persisted!.erfNumber, mockSeal.erfNumber);
});
