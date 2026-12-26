/**
 * ============================================================
 * FILE: src/services/valuation/valuationEvidenceService.test.ts
 * PURPOSE:
 *   Unit & integration tests for ValuationEvidenceProvider adapters
 *   (Lightstone, Windeed, Unconfigured) and ValuationEvidenceService
 *   (SG21/erf+suburb caching, TTL expiry, SubscriptionStore quota tracking,
 *   provenance normalization, and zero synthetic fallback invariants).
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  LightstonePropertyAdapter,
  WindeedDeedsAdapter,
  UnconfiguredValuationEvidenceProvider,
  createValuationEvidenceProviderFromEnv,
  type ValuationEvidenceProvider,
} from './valuationEvidenceProvider.ts';
import {
  InMemoryEvidenceCacheStore,
  ValuationEvidenceService,
  buildValuationEvidenceCacheKey,
  computeEvidenceProvenanceDigest,
} from './valuationEvidenceService.ts';
import { SubscriptionStore } from '../billing/SubscriptionStore.ts';
import { coctFY2025 } from '../SpatialComputationService.ts';
import { DataConfidenceTier } from '../../types/confidence.ts';

type MockSubDocRef = { __id: string };
type MockSubTx = {
  get: (ref: MockSubDocRef) => Promise<{ exists: boolean; data: () => Record<string, unknown> | undefined }>;
  update: (ref: MockSubDocRef, patch: Record<string, unknown>) => void;
};

function createMockSubscriptionStore(initial: { used: number; quota: number; tenantId?: string }) {
  const tenantId = initial.tenantId ?? 'tenant-alpha';
  const docs: Record<string, Record<string, unknown>> = {
    [tenantId]: {
      tenantId,
      planId: 'pro',
      status: 'active',
      exportsUsed: 0,
      exportQuota: 50,
      evidenceLookupsUsed: initial.used,
      evidenceLookupQuota: initial.quota,
      seatsUsed: 1,
      seatLimit: 5,
    },
  };

  const mockDb = {
    collection: () => ({
      doc: (id: string) => ({
        __id: id,
        get: async () => ({
          exists: Boolean(docs[id]),
          data: () => docs[id],
        }),
        set: async (data: Record<string, unknown>) => {
          docs[id] = data;
        },
      }),
    }),
    runTransaction: async <T>(fn: (tx: MockSubTx) => Promise<T>): Promise<T> => {
      const tx: MockSubTx = {
        get: async (ref: MockSubDocRef) => ({
          exists: Boolean(docs[ref.__id]),
          data: () => docs[ref.__id],
        }),
        update: (ref: MockSubDocRef, patch: Record<string, unknown>) => {
          docs[ref.__id] = { ...docs[ref.__id], ...patch };
        },
      };
      return fn(tx);
    },
  };

  return {
    store: new SubscriptionStore({ db: mockDb }),
    docs,
  };
}

describe('ValuationEvidenceProvider adapters', () => {
  it('LightstonePropertyAdapter normalizes GV2022/GV2025 roll history and Deeds Office comparables', async () => {
    const mockFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          municipalValuationHistory: {
            gv2022: { marketValueZar: 3450000, valuationDate: '2022-07-01', sourceReference: 'COCT-GV2022-1042' },
            gv2025: { marketValueZar: 4700000, valuationDate: '2025-07-01', sourceReference: 'COCT-GV2025-1042' },
          },
          comparableSales: [
            {
              id: 'ls-sale-1',
              erfNumber: '1049',
              address: '14 Protea Road',
              suburb: 'Claremont',
              saleDate: '2025-02-14',
              salePriceZar: 3950000,
              extentM2: 710,
              distanceMeters: 280,
              transferReference: 'T19022/2025',
              deedNumber: 'T19022/2025',
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );

    const adapter = new LightstonePropertyAdapter({
      apiKey: 'test-lightstone-key',
      baseUrl: 'https://lightstone.example.invalid/v1',
      fetcher: mockFetch,
    });

    assert.equal(adapter.isConfigured(), true);
    const result = await adapter.lookupParcelEvidence({ erfNumber: '1042', suburb: 'Claremont' });
    assert.equal(result.configured, true);
    assert.equal(result.gv2022?.marketValueZar, 3450000);
    assert.equal(result.gv2025?.marketValueZar, 4700000);
    assert.equal(result.comparables.length, 1);
    assert.equal(result.comparables[0].transferReference, 'T19022/2025');
  });

  it('WindeedDeedsAdapter normalizes deeds transfers and roll entries', async () => {
    const mockFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          gv2022: { marketValueZar: 3200000, valuationDate: '2022-07-01', sourceReference: 'WD-GV2022-501' },
          transfers: [
            {
              erf: '509',
              streetAddress: '9 Oak Avenue',
              suburb: 'Newlands',
              registrationDate: '2025-03-01',
              purchasePrice: 4100000,
              erfSizeSqm: 680,
              distanceMeters: 420,
              deedNumber: 'T44810/2025',
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );

    const adapter = new WindeedDeedsAdapter({
      apiKey: 'test-windeed-key',
      baseUrl: 'https://windeed.example.invalid/v1',
      fetcher: mockFetch,
    });

    assert.equal(adapter.isConfigured(), true);
    const result = await adapter.lookupParcelEvidence({ erfNumber: '501', suburb: 'Newlands' });
    assert.equal(result.gv2022?.marketValueZar, 3200000);
    assert.equal(result.gv2025, null);
    assert.equal(result.comparables.length, 1);
    assert.equal(result.comparables[0].deedNumber, 'T44810/2025');
  });

  it('createValuationEvidenceProviderFromEnv returns UnconfiguredValuationEvidenceProvider when no keys exist', () => {
    const provider = createValuationEvidenceProviderFromEnv({});
    assert.equal(provider.isConfigured(), false);
    assert.equal(provider.id, 'unconfigured');
  });
});

describe('ValuationEvidenceService caching, quota, and provenance', () => {
  it('builds deterministic cache keys preferring SG21 over erf+suburb', () => {
    const sgKey = buildValuationEvidenceCacheKey('lightstone', {
      erfNumber: '1042',
      suburb: 'Claremont',
      sg21Code: 'C01600070000104200000',
    });
    assert.equal(sgKey, 'lightstone:sg21:C01600070000104200000');

    const erfKey = buildValuationEvidenceCacheKey('lightstone', {
      erfNumber: 'Erf 1042',
      suburb: 'Claremont',
    });
    assert.equal(erfKey, 'lightstone:erf:1042:suburb:claremont');
  });

  it('caches verified provider results within TTL, avoids charging quota on cache hit, and re-fetches after TTL expiry', async () => {
    let providerCalls = 0;
    const provider: ValuationEvidenceProvider = {
      id: 'lightstone',
      displayName: 'Lightstone Property API',
      cacheTtlSeconds: 60,
      licenseNotice: 'Licensed Lightstone feed',
      isConfigured: () => true,
      lookupParcelEvidence: async () => {
        providerCalls += 1;
        return {
          providerId: 'lightstone',
          providerName: 'Lightstone Property API',
          configured: true,
          retrievedAt: new Date(nowMs).toISOString(),
          gv2022: { rollCycle: 'GV2022', marketValueZar: 3500000, sourceReference: 'GV2022-1042' },
          gv2025: { rollCycle: 'GV2025', marketValueZar: 4800000, sourceReference: 'GV2025-1042' },
          comparables: [
            {
              id: 'ls-1',
              erfNumber: '1049',
              address: '14 Protea Road',
              suburb: 'Claremont',
              saleDate: '2025-02-10',
              salePriceZar: 3900000,
              extentM2: 700,
              distanceMeters: 250,
              transferReference: 'T19022/2025',
              deedNumber: 'T19022/2025',
            },
          ],
        };
      },
    };

    let nowMs = Date.parse('2025-07-10T10:00:00Z');
    const cacheStore = new InMemoryEvidenceCacheStore();
    const { store: subscriptionStore, docs } = createMockSubscriptionStore({ used: 0, quota: 2 });
    const service = new ValuationEvidenceService({
      provider,
      cacheStore,
      subscriptionStore,
      now: () => new Date(nowMs),
    });

    // First call -> cache miss -> provider invoked, quota incremented to 1
    const first = await service.lookupEvidence('tenant-alpha', {
      erfNumber: '1042',
      suburb: 'Claremont',
      sg21Code: 'C01600070000104200000',
      zoningCode: 'SR1',
      extentM2: 750,
    });

    assert.equal(first.status, 'ok');
    assert.equal(first.cache.hit, false);
    assert.equal(providerCalls, 1);
    assert.equal(docs['tenant-alpha'].evidenceLookupsUsed, 1);
    assert.equal(first.gv2022Roll?.marketValueZar, 3500000);
    assert.equal(first.gv2022Roll?.provenance?.tier, DataConfidenceTier.VERIFIED);
    assert.equal(first.gv2022Roll?.monthlyRatesZar, coctFY2025(3500000, 'SR1').monthlyPropertyRatesZar);
    assert.equal(first.comparables.length, 1);
    assert.equal(first.comparables[0].transferReference, 'T19022/2025');
    assert.equal(first.comparables[0].provenance?.sourceType, 'provider');

    // Second call within TTL -> cache hit -> provider NOT invoked, quota stays 1
    nowMs += 30_000;
    const second = await service.lookupEvidence('tenant-alpha', {
      erfNumber: '1042',
      suburb: 'Claremont',
      sg21Code: 'C01600070000104200000',
      zoningCode: 'SR1',
    });

    assert.equal(second.status, 'ok');
    assert.equal(second.cache.hit, true);
    assert.equal(providerCalls, 1);
    assert.equal(docs['tenant-alpha'].evidenceLookupsUsed, 1);

    // Third call after TTL expiry -> cache miss -> provider invoked again, quota becomes 2
    nowMs += 65_000;
    const third = await service.lookupEvidence('tenant-alpha', {
      erfNumber: '1042',
      suburb: 'Claremont',
      sg21Code: 'C01600070000104200000',
      zoningCode: 'SR1',
    });

    assert.equal(third.status, 'ok');
    assert.equal(third.cache.hit, false);
    assert.equal(providerCalls, 2);
    assert.equal(docs['tenant-alpha'].evidenceLookupsUsed, 2);
  });

  it('blocks upstream lookup with quota_exceeded when tenant lookup quota is exhausted', async () => {
    let providerCalled = false;
    const provider: ValuationEvidenceProvider = {
      id: 'lightstone',
      displayName: 'Lightstone Property API',
      cacheTtlSeconds: 60,
      licenseNotice: 'Licensed feed',
      isConfigured: () => true,
      lookupParcelEvidence: async () => {
        providerCalled = true;
        throw new Error('must not be called when quota is exhausted');
      },
    };

    const { store: subscriptionStore } = createMockSubscriptionStore({ used: 5, quota: 5 });
    const service = new ValuationEvidenceService({
      provider,
      cacheStore: new InMemoryEvidenceCacheStore(),
      subscriptionStore,
    });

    const result = await service.lookupEvidence('tenant-alpha', {
      erfNumber: '1042',
      suburb: 'Claremont',
    });

    assert.equal(result.status, 'quota_exceeded');
    assert.equal(providerCalled, false);
    assert.equal(result.gv2022Roll, null);
    assert.equal(result.gv2025Roll, null);
    assert.deepEqual(result.comparables, []);
  });

  it('degrades cleanly without synthetic fallbacks when provider is unconfigured', async () => {
    const service = new ValuationEvidenceService({
      provider: new UnconfiguredValuationEvidenceProvider(),
      cacheStore: new InMemoryEvidenceCacheStore(),
    });

    const result = await service.lookupEvidence('tenant-alpha', {
      erfNumber: '1042',
      suburb: 'Claremont',
    });

    assert.equal(result.status, 'provider_unconfigured');
    assert.equal(result.gv2022Roll, null);
    assert.equal(result.gv2025Roll, null);
    assert.deepEqual(result.comparables, []);
    assert.match(result.evidenceDigest, /^[0-9a-f]{64}$/);
  });

  it('computes deterministic SHA-256 provenance digests sensitive to comparable changes', () => {
    const d1 = computeEvidenceProvenanceDigest({
      gv2022Roll: { marketValueZar: 3400000 },
      gv2025Roll: { marketValueZar: 4850000 },
      comparables: [{ erfNumber: '1049', saleDate: '2025-01-15', salePriceZar: 3900000, extentM2: 700, transferReference: 'T1/2025' }],
    });
    const d2 = computeEvidenceProvenanceDigest({
      gv2022Roll: { marketValueZar: 3400000 },
      gv2025Roll: { marketValueZar: 4850000 },
      comparables: [{ erfNumber: '1049', saleDate: '2025-01-15', salePriceZar: 3900000, extentM2: 700, transferReference: 'T1/2025' }],
    });
    const d3 = computeEvidenceProvenanceDigest({
      gv2022Roll: { marketValueZar: 3400000 },
      gv2025Roll: { marketValueZar: 4850000 },
      comparables: [{ erfNumber: '1049', saleDate: '2025-01-15', salePriceZar: 3900000, extentM2: 700, transferReference: 'T2/2025' }],
    });

    assert.match(d1, /^[0-9a-f]{64}$/);
    assert.equal(d1, d2);
    assert.notEqual(d1, d3);
  });
});
