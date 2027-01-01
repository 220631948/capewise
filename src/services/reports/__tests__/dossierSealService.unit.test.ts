/**
 * ============================================================
 * FILE: src/services/reports/__tests__/dossierSealService.unit.test.ts
 * PURPOSE:
 *   Unit tests for the shared server-only DossierSealService:
 *   - Enforces non-empty authenticated tenantId before rendering or persisting
 *   - Pre-computes sealId and shortCode before PDF render callback
 *   - Binds pdfBinarySha256 to final rendered PDF bytes
 *   - Integrates transactional quota reservation, commit, and rollback on failure
 *   - Preserves canonical payload hashing for legacy payloads and domain extensions
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type {
  DossierSealService,
  SealDossierParams,
} from '../DossierSealService.js';
import {
  DossierSealService as DossierSealServiceImpl,
  DossierSealTenantError,
  ExportQuotaExhaustedError,
} from '../DossierSealService.js';
import {
  computeArtifactDigest,
  computeCanonicalPayloadDigest,
} from '../ReportSealEngine.js';
import { SubscriptionStore } from '../../billing/SubscriptionStore.js';
import type { CanonicalSealPayload, ReportSealRecord } from '../types.js';

type SubscriptionStoreDb = NonNullable<ConstructorParameters<typeof SubscriptionStore>[0]>['db'];

interface FakeDocSnapshot {
  exists: boolean;
  data: () => Record<string, unknown> | undefined;
}

interface FakeDocRef {
  get: () => Promise<FakeDocSnapshot>;
  set: (data: Record<string, unknown>, options?: { merge?: boolean }) => Promise<void>;
}

interface FakeTransaction {
  get: (ref: FakeDocRef) => Promise<FakeDocSnapshot>;
  set: (ref: FakeDocRef, data: Record<string, unknown>, options?: { merge?: boolean }) => Promise<void>;
  update: (ref: FakeDocRef, data: Record<string, unknown>) => Promise<void>;
}

function createSerializedFakeFirestore(initialDocs: Record<string, Record<string, unknown>> = {}) {
  const store = new Map<string, Record<string, unknown>>(
    Object.entries(initialDocs).map(([k, v]) => [k, { ...v }])
  );
  let txLock: Promise<void> = Promise.resolve();

  const makeDocRef = (col: string, id: string) => {
    const key = `${col}/${id}`;
    return {
      get: async () => ({
        exists: store.has(key),
        data: () => (store.has(key) ? { ...store.get(key) } : undefined),
      }),
      set: async (data: Record<string, unknown>, options?: { merge?: boolean }) => {
        if (options?.merge && store.has(key)) {
          store.set(key, { ...store.get(key), ...data });
        } else {
          store.set(key, { ...data });
        }
      },
    };
  };

  return {
    collection: (col: string) => ({
      doc: (id: string) => makeDocRef(col, id),
      where: () => ({ limit: () => ({ get: async () => ({ empty: true, docs: [] }) }) }),
    }),
    runTransaction: async <T>(updateFn: (tx: FakeTransaction) => Promise<T>): Promise<T> => {
      const prev = txLock;
      let release!: () => void;
      txLock = new Promise<void>((resolve) => {
        release = resolve;
      });
      await prev;
      try {
        const tx: FakeTransaction = {
          get: async (ref: FakeDocRef) => ref.get(),
          set: (ref: FakeDocRef, data: Record<string, unknown>, options?: { merge?: boolean }) =>
            ref.set(data, options),
          update: (ref: FakeDocRef, data: Record<string, unknown>) => ref.set(data, { merge: true }),
        };
        return await updateFn(tx);
      } finally {
        release();
      }
    },
    _store: store,
  };
}

const BASE_PAYLOAD: CanonicalSealPayload = {
  erfNumber: '1042',
  allotmentArea: 'Claremont',
  valuationZar: 4_500_000,
  monthlyRatesZar: 3_120,
  zoningCode: 'SR1',
  coordinates: [18.468, -33.985],
  generatedAt: '2026-12-30T10:00:00.000Z',
  tenantId: 'tenant-auth-1',
};

describe('DossierSealService', () => {
  it('rejects missing or whitespace-only tenantId before rendering, reserving quota, or persisting', async () => {
    const service: DossierSealService = new DossierSealServiceImpl();
    let renderCalled = false;
    let saveCalled = false;
    let reserveCalled = false;

    const fakeSubStore = {
      reserveExportQuota: async () => {
        reserveCalled = true;
        return { allowed: true, reservationId: 'res-1', remaining: 1, exportsUsed: 0, reservedCount: 1, exportQuota: 2 };
      },
      commitExportReservation: async () => ({ committed: true, exportsUsed: 1, exportQuota: 2, remaining: 1 }),
      releaseExportReservation: async () => ({ released: true, exportsUsed: 0, exportQuota: 2, remaining: 2 }),
    };

    for (const badTenantId of ['', '   ', undefined as unknown as string]) {
      await assert.rejects(
        () =>
          service.sealDossier({
            payload: { ...BASE_PAYLOAD, tenantId: badTenantId },
            parcelId: 'parcel-1042',
            reportType: 'due_diligence_dossier',
            sealStore: {
              saveSeal: async () => {
                saveCalled = true;
              },
            },
            quota: { subscriptionStore: fakeSubStore },
            renderPdf: async () => {
              renderCalled = true;
              return new Uint8Array([37, 80, 68, 70]);
            },
          }),
        (err: unknown) => err instanceof DossierSealTenantError && err.code === 'TENANT_REQUIRED'
      );
    }

    assert.equal(renderCalled, false, 'renderPdf must not run without tenantId');
    assert.equal(saveCalled, false, 'saveSeal must not run without tenantId');
    assert.equal(reserveCalled, false, 'quota reservation must not run without tenantId');
  });

  it('pre-computes sealId and shortCode before renderPdf, binds pdfBinarySha256, and persists seal', async () => {
    const service: DossierSealService = new DossierSealServiceImpl();
    const saved: ReportSealRecord[] = [];
    let observedSealId = '';
    let observedShortCode = '';

    const result = await service.sealDossier({
      payload: {
        ...BASE_PAYLOAD,
        solarMetrics: {
          manifestSha256Digest: 'a'.repeat(64),
          simulationHash: 'b'.repeat(64),
          pvCapacityKwp: 6.5,
          systemCapexZar: 155_000,
          year1SavingsZar: 28_400,
          solarRadiationKwhM2Year: 1920,
          mainCircuitBreakerRatingKva: 13.8,
        },
      },
      parcelId: 'solar-site-42',
      reportType: 'feasibility_dossier',
      generatedByUserId: 'uid-42',
      sealStore: {
        saveSeal: async (record) => {
          saved.push(record);
        },
      },
      renderPdf: async ({ sealId, shortCode }) => {
        observedSealId = sealId;
        observedShortCode = shortCode;
        return Buffer.from(`%PDF-1.7\n${shortCode}\n${sealId}\n`, 'utf8');
      },
    });

    assert.equal(result.sealRecord.id, observedSealId);
    assert.equal(result.sealRecord.shortCode, observedShortCode);
    assert.equal(result.sealRecord.tenantId, 'tenant-auth-1');
    assert.equal(result.sealRecord.pdfBinarySha256, computeArtifactDigest(result.pdfBytes));
    assert.equal(saved.length, 1);
    assert.equal(saved[0].id, result.sealRecord.id);

    const parsedCanonical = JSON.parse(result.sealRecord.canonicalJson);
    assert.equal(parsedCanonical.solarMetrics.pvCapacityKwp, 6.5);
    assert.equal(parsedCanonical.solarMetrics.systemCapexZar, 155_000);
    assert.equal(parsedCanonical.solarMetrics.year1SavingsZar, 28_400);
    assert.equal(parsedCanonical.solarMetrics.solarRadiationKwhM2Year, 1920);
    assert.equal(parsedCanonical.solarMetrics.mainCircuitBreakerRatingKva, 13.8);
  });

  it('releases quota reservation and leaves exportsUsed unchanged when renderPdf throws', async () => {
    const db = createSerializedFakeFirestore({
      'subscriptions/tenant-auth-1': {
        tenantId: 'tenant-auth-1',
        planId: 'pro',
        status: 'active',
        currentPeriodStart: '2026-12-01T00:00:00.000Z',
        currentPeriodEnd: '2027-01-01T00:00:00.000Z',
        exportQuota: 5,
        exportsUsed: 2,
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
    });
    const subStore = new SubscriptionStore({ db: db as unknown as SubscriptionStoreDb });
    const service: DossierSealService = new DossierSealServiceImpl();

    await assert.rejects(
      () =>
        service.sealDossier({
          payload: BASE_PAYLOAD,
          parcelId: 'parcel-1042',
          reportType: 'due_diligence_dossier',
          quota: { subscriptionStore: subStore },
          renderPdf: async () => {
            throw new Error('Forced PDF render failure');
          },
        }),
      /Forced PDF render failure/
    );

    const sub = await subStore.getSubscription('tenant-auth-1');
    assert.equal(sub?.exportsUsed, 2, 'exportsUsed must remain unchanged after render failure');
    assert.deepEqual(sub?.activeReservations, {}, 'reservation must be released after render failure');
  });

  it('releases quota reservation and leaves exportsUsed unchanged when ReportSealStore.saveSeal throws', async () => {
    const db = createSerializedFakeFirestore({
      'subscriptions/tenant-auth-1': {
        tenantId: 'tenant-auth-1',
        planId: 'pro',
        status: 'active',
        currentPeriodStart: '2026-12-01T00:00:00.000Z',
        currentPeriodEnd: '2027-01-01T00:00:00.000Z',
        exportQuota: 5,
        exportsUsed: 4,
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
    });
    const subStore = new SubscriptionStore({ db: db as unknown as SubscriptionStoreDb });
    const service: DossierSealService = new DossierSealServiceImpl();

    await assert.rejects(
      () =>
        service.sealDossier({
          payload: BASE_PAYLOAD,
          parcelId: 'parcel-1042',
          reportType: 'due_diligence_dossier',
          quota: { subscriptionStore: subStore },
          sealStore: {
            saveSeal: async () => {
              throw new Error('Forced Firestore saveSeal failure');
            },
          },
          renderPdf: async () => Buffer.from('%PDF-1.7\ncontent', 'utf8'),
        }),
      /Forced Firestore saveSeal failure/
    );

    const sub = await subStore.getSubscription('tenant-auth-1');
    assert.equal(sub?.exportsUsed, 4, 'exportsUsed must remain unchanged after saveSeal failure');
    assert.deepEqual(sub?.activeReservations, {}, 'reservation must be released after saveSeal failure');
  });

  it('enforces single-slot concurrency so 2 concurrent seals with 1 remaining unit produce 1 success and 1 ExportQuotaExhaustedError', async () => {
    const db = createSerializedFakeFirestore({
      'subscriptions/tenant-auth-1': {
        tenantId: 'tenant-auth-1',
        planId: 'pro',
        status: 'active',
        currentPeriodStart: '2026-12-01T00:00:00.000Z',
        currentPeriodEnd: '2027-01-01T00:00:00.000Z',
        exportQuota: 10,
        exportsUsed: 9,
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
    });
    const subStore = new SubscriptionStore({ db: db as unknown as SubscriptionStoreDb });
    const service: DossierSealService = new DossierSealServiceImpl();

    const runOne = (idx: number) =>
      service.sealDossier({
        payload: { ...BASE_PAYLOAD, erfNumber: `1042-${idx}` },
        parcelId: `parcel-${idx}`,
        reportType: 'due_diligence_dossier',
        sealStoreDb: db as unknown as SealDossierParams['sealStoreDb'],
        quota: { subscriptionStore: subStore },
        renderPdf: async ({ sealId, shortCode }) => {
          await new Promise((r) => setTimeout(r, 15));
          return Buffer.from(`%PDF-1.7\n${shortCode}\n${sealId}`, 'utf8');
        },
      });

    const settled = await Promise.allSettled([runOne(1), runOne(2)]);
    const fulfilled = settled.filter((s) => s.status === 'fulfilled');
    const rejected = settled.filter((s) => s.status === 'rejected') as PromiseRejectedResult[];

    assert.equal(fulfilled.length, 1);
    assert.equal(rejected.length, 1);
    assert.ok(rejected[0].reason instanceof ExportQuotaExhaustedError);
    assert.equal(rejected[0].reason.status, 402);

    const sub = await subStore.getSubscription('tenant-auth-1');
    assert.equal(sub?.exportsUsed, 10, 'exportsUsed must increment exactly once');
    assert.deepEqual(sub?.activeReservations, {});
  });

  it('preserves byte-identical digest for legacy payloads without domain extensions', () => {
    const legacyDigest = computeCanonicalPayloadDigest(BASE_PAYLOAD);
    assert.match(legacyDigest, /^[a-f0-9]{64}$/);
    const withSolarDigest = computeCanonicalPayloadDigest({
      ...BASE_PAYLOAD,
      solarMetrics: {
        manifestSha256Digest: 'c'.repeat(64),
        simulationHash: 'd'.repeat(64),
        pvCapacityKwp: 5,
        systemCapexZar: 120_000,
        year1SavingsZar: 20_000,
        solarRadiationKwhM2Year: 1850,
        mainCircuitBreakerRatingKva: 10,
      },
    });
    assert.notEqual(legacyDigest, withSolarDigest);
  });
});
