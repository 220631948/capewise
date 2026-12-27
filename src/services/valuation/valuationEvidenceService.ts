/**
 * ============================================================
 * FILE: src/services/valuation/valuationEvidenceService.ts
 * PURPOSE:
 *   Server-side valuation evidence orchestration service that hydrates
 *   verified GV2022/GV2025 municipal roll history and Deeds Office comparable
 *   sales from a licensed provider adapter with TTL caching and tenant-scoped
 *   quota enforcement.
 *
 * RESPONSIBILITIES:
 *   - Build deterministic cache keys by SG21 code or normalized erf + suburb
 *   - Serve cached evidence within provider license TTL without consuming vendor quota
 *   - Enforce tenant-scoped lookup quotas via SubscriptionStore before upstream calls
 *   - Normalize provider responses into provenance-tagged ValuationRollRecord
 *     (using SpatialComputationService.coctFY2025) and ComparableAppealEvidence
 *   - Compute deterministic SHA-256 evidence provenance digests
 *   - Never fabricate GV2022 values or synthetic comparable sales on outage or missing coverage
 *
 * ARCHITECTURE ROLE:
 *   Backend domain service invoked by src/server/routes/valuationEvidenceLookup.ts.
 *
 * KEY ELEMENTS:
 *   - ValuationEvidenceCacheStore interface & InMemoryEvidenceCacheStore
 *   - FirestoreEvidenceCacheStore
 *   - buildValuationEvidenceCacheKey
 *   - computeEvidenceProvenanceDigest
 *   - ValuationEvidenceService
 *
 * DEPENDENCIES:
 *   - node:crypto
 *   - ./valuationEvidenceProvider.ts
 *   - ../SpatialComputationService.ts (coctFY2025)
 *   - ../billing/SubscriptionStore.ts
 *   - ../../types/valuationAppeal.ts
 *   - ../../types/confidence.ts
 *
 * DATA FLOW:
 *   Input: tenantId + ValuationEvidenceLookupRequest
 *   Output: Normalized ValuationEvidenceLookupResponse with provenance, cache, and quota metadata
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created for Deeds Office & Lightstone valuation feed integration.
 *
 * AI AGENT NOTES:
 *   - Statutory rates math MUST delegate to SpatialComputationService.coctFY2025().
 *   - Never persist undefined fields to Firestore cache documents.
 * ============================================================
 */

import crypto from 'node:crypto';
import { SpatialComputationService } from '../SpatialComputationService.ts';
import { SubscriptionStore } from '../billing/SubscriptionStore.ts';
import { DataConfidenceTier } from '../../types/confidence.ts';
import type {
  ComparableAppealEvidence,
  ValuationEvidenceLookupRequest,
  ValuationEvidenceLookupResponse,
  ValuationEvidenceProvenance,
  ValuationRollRecord,
} from '../../types/valuationAppeal.ts';
import type {
  ProviderEvidenceRawResult,
  ProviderRawRollEntry,
  ValuationEvidenceProvider,
} from './valuationEvidenceProvider.ts';

export interface CachedEvidenceEntry {
  cacheKey: string;
  providerId: string;
  cachedAt: string;
  expiresAt: string;
  ttlSeconds: number;
  gv2022Roll: ValuationRollRecord | null;
  gv2025Roll: ValuationRollRecord | null;
  comparables: ComparableAppealEvidence[];
  licenseNotice: string | null;
  evidenceDigest: string;
}

export interface ValuationEvidenceCacheStore {
  get(key: string): Promise<CachedEvidenceEntry | null>;
  set(key: string, entry: CachedEvidenceEntry): Promise<void>;
  delete(key: string): Promise<void>;
}

export class InMemoryEvidenceCacheStore implements ValuationEvidenceCacheStore {
  private readonly store = new Map<string, CachedEvidenceEntry>();

  public async get(key: string): Promise<CachedEvidenceEntry | null> {
    return this.store.get(key) ?? null;
  }

  public async set(key: string, entry: CachedEvidenceEntry): Promise<void> {
    this.store.set(key, entry);
  }

  public async delete(key: string): Promise<void> {
    this.store.delete(key);
  }
}

interface FirestoreCacheCollectionLike {
  collection(name: string): {
    doc(id: string): {
      get(): Promise<{ exists: boolean; data(): unknown }>;
      set(data: Record<string, unknown>): Promise<unknown>;
      delete(): Promise<unknown>;
    };
  };
}

export class FirestoreEvidenceCacheStore implements ValuationEvidenceCacheStore {
  private readonly collectionName = 'valuation_evidence_cache';

  constructor(private readonly db: FirestoreCacheCollectionLike) {}

  private toDocId(key: string): string {
    return crypto.createHash('sha256').update(key).digest('hex');
  }

  public async get(key: string): Promise<CachedEvidenceEntry | null> {
    const snap = await this.db.collection(this.collectionName).doc(this.toDocId(key)).get();
    if (!snap.exists) return null;
    return snap.data() as CachedEvidenceEntry;
  }

  public async set(key: string, entry: CachedEvidenceEntry): Promise<void> {
    const sanitized = JSON.parse(JSON.stringify(entry));
    await this.db.collection(this.collectionName).doc(this.toDocId(key)).set(sanitized);
  }

  public async delete(key: string): Promise<void> {
    const docRef = this.db.collection(this.collectionName).doc(this.toDocId(key));
    if (typeof docRef.delete === 'function') {
      await docRef.delete();
    }
  }
}

export function buildValuationEvidenceCacheKey(
  providerId: string,
  request: Pick<ValuationEvidenceLookupRequest, 'sg21Code' | 'erfNumber' | 'suburb'>
): string {
  const cleanProvider = String(providerId || 'unconfigured').trim().toLowerCase();
  const cleanSg21 = typeof request.sg21Code === 'string' ? request.sg21Code.trim().toUpperCase() : '';
  if (cleanSg21.length >= 16) {
    return `${cleanProvider}:sg21:${cleanSg21}`;
  }
  const cleanErf = String(request.erfNumber || '')
    .replace(/^erf\s*/i, '')
    .trim()
    .toLowerCase();
  const cleanSuburb = String(request.suburb || 'cape-town-metro')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-');
  return `${cleanProvider}:erf:${cleanErf}:suburb:${cleanSuburb}`;
}

export function computeEvidenceProvenanceDigest(payload: {
  gv2022Roll?: { marketValueZar: number; provenance?: ValuationEvidenceProvenance | null } | null;
  gv2025Roll?: { marketValueZar: number; provenance?: ValuationEvidenceProvenance | null } | null;
  comparables: Array<{
    erfNumber: string;
    saleDate: string;
    salePriceZar: number;
    extentM2: number;
    transferReference?: string;
    deedNumber?: string;
    providerName?: string;
    sourceType?: string;
    retrievedAt?: string;
  }>;
}): string {
  const canonical = {
    gv2022: payload.gv2022Roll
      ? {
          marketValueZar: payload.gv2022Roll.marketValueZar,
          providerName: payload.gv2022Roll.provenance?.providerName ?? null,
          sourceType: payload.gv2022Roll.provenance?.sourceType ?? null,
          retrievedAt: payload.gv2022Roll.provenance?.retrievedAt ?? null,
        }
      : null,
    gv2025: payload.gv2025Roll
      ? {
          marketValueZar: payload.gv2025Roll.marketValueZar,
          providerName: payload.gv2025Roll.provenance?.providerName ?? null,
          sourceType: payload.gv2025Roll.provenance?.sourceType ?? null,
          retrievedAt: payload.gv2025Roll.provenance?.retrievedAt ?? null,
        }
      : null,
    comparables: [...payload.comparables]
      .map((c) => ({
        erfNumber: String(c.erfNumber).trim(),
        saleDate: String(c.saleDate).trim(),
        salePriceZar: Math.round(Number(c.salePriceZar)),
        extentM2: Math.round(Number(c.extentM2)),
        transferReference: (c.transferReference ?? c.deedNumber ?? '').trim(),
        providerName: (c.providerName ?? '').trim(),
        sourceType: (c.sourceType ?? '').trim(),
        retrievedAt: (c.retrievedAt ?? '').trim(),
      }))
      .sort((a, b) =>
        `${a.erfNumber}:${a.saleDate}:${a.transferReference}`.localeCompare(
          `${b.erfNumber}:${b.saleDate}:${b.transferReference}`
        )
      ),
  };

  return crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex').toLowerCase();
}

function normalizeRollEntry(
  raw: ProviderRawRollEntry | null | undefined,
  fallbackExtentM2: number,
  fallbackZoning: string,
  providerName: string,
  retrievedAt: string,
  licenseNotice?: string
): ValuationRollRecord | null {
  if (!raw || !Number.isFinite(raw.marketValueZar) || raw.marketValueZar <= 0) {
    return null;
  }

  const zoningCode = (raw.zoningCode || fallbackZoning || 'SR1').trim();
  const extentM2 = raw.extentM2 && raw.extentM2 > 0 ? Math.round(raw.extentM2) : fallbackExtentM2;
  const isCommercial = /^(GB|MU|GI|B|C|IN)/i.test(zoningCode);
  const ratesMatrix = SpatialComputationService.coctFY2025(
    raw.marketValueZar,
    isCommercial ? 'General Business GB1' : 'Single Residential 1'
  );

  const rateFactor = isCommercial
    ? ratesMatrix.band.commercialRateFactor
    : ratesMatrix.band.residentialRateFactor;
  const exemptValueZar = isCommercial ? 0 : Math.min(raw.marketValueZar, ratesMatrix.exemptValueZar);
  const taxableValueZar = ratesMatrix.taxableValueZar;
  const monthlyRatesZar = ratesMatrix.monthlyPropertyRatesZar;
  const annualRatesZar = monthlyRatesZar * 12;
  const uniformMonthlyRatesZar = Math.round((taxableValueZar * rateFactor) / 12);

  const provenance: ValuationEvidenceProvenance = {
    tier: DataConfidenceTier.VERIFIED,
    sourceType: 'provider',
    providerName,
    retrievedAt,
    ...(raw.sourceReference ? { transferReference: raw.sourceReference } : {}),
    ...(licenseNotice ? { licenseAttribution: licenseNotice } : {}),
  };

  return {
    rollCycle: raw.rollCycle,
    valuationDate: raw.valuationDate ?? (raw.rollCycle === 'GV2022' ? '2022-07-01' : '2025-07-01'),
    effectiveDate: raw.effectiveDate ?? (raw.rollCycle === 'GV2022' ? '2023-07-01' : '2026-07-01'),
    marketValueZar: Math.round(raw.marketValueZar),
    extentM2,
    ratingCategory: raw.ratingCategory ?? (isCommercial ? 'Business and Commercial' : 'Residential'),
    zoningCode,
    isCommercial,
    rateFactor,
    exemptValueZar,
    taxableValueZar,
    monthlyRatesZar,
    annualRatesZar,
    valuationSource: `${providerName} (${raw.rollCycle})`,
    providerName,
    retrievedAt,
    provenance,
    uniformRateFactor: rateFactor,
    uniformMonthlyRatesZar,
    uniformAnnualRatesZar: uniformMonthlyRatesZar * 12,
  };
}

function normalizeProviderComparables(
  rawResult: ProviderEvidenceRawResult,
  subjectSuburb: string,
  subjectRollValueZar: number | null
): ComparableAppealEvidence[] {
  const normalized: ComparableAppealEvidence[] = [];

  for (let i = 0; i < rawResult.comparables.length; i++) {
    const item = rawResult.comparables[i];
    const saleTime = Date.parse(item.saleDate);
    if (!Number.isFinite(saleTime)) continue;
    if (!item.transferReference?.trim()) continue;
    if (!Number.isFinite(item.salePriceZar) || item.salePriceZar <= 0) continue;
    if (!Number.isFinite(item.extentM2) || item.extentM2 <= 0) continue;

    const ratePerM2Zar = Math.round(item.salePriceZar / item.extentM2);
    const varianceFromSubjectPercent =
      subjectRollValueZar && subjectRollValueZar > 0
        ? Number((((item.salePriceZar - subjectRollValueZar) / subjectRollValueZar) * 100).toFixed(1))
        : 0;
    const deedNumber = (item.deedNumber || item.transferReference).trim();
    const transferReference = item.transferReference.trim();

    const provenance: ValuationEvidenceProvenance = {
      tier: DataConfidenceTier.VERIFIED,
      sourceType: 'provider',
      providerName: rawResult.providerName,
      transferReference,
      deedNumber,
      retrievedAt: rawResult.retrievedAt,
      ...(rawResult.licenseNotice ? { licenseAttribution: rawResult.licenseNotice } : {}),
    };

    normalized.push({
      id: item.id || `${rawResult.providerId}-${item.erfNumber}-${transferReference}`,
      erfNumber: item.erfNumber.trim(),
      address: item.address.trim(),
      suburb: (item.suburb || subjectSuburb).trim(),
      saleDate: item.saleDate.trim(),
      salePriceZar: Math.round(item.salePriceZar),
      extentM2: Math.round(item.extentM2),
      ratePerM2Zar,
      distanceMeters: Math.max(0, Math.round(item.distanceMeters ?? 0)),
      varianceFromSubjectPercent,
      selected: normalized.length < 3,
      transferReference,
      deedNumber,
      providerName: rawResult.providerName,
      retrievedAt: rawResult.retrievedAt,
      sourceType: 'provider',
      provenanceTier: DataConfidenceTier.VERIFIED,
      provenance,
    });
  }

  return normalized;
}

export interface ValuationEvidenceServiceDeps {
  provider: ValuationEvidenceProvider;
  cacheStore?: ValuationEvidenceCacheStore;
  subscriptionStore?: Pick<SubscriptionStore, 'recordEvidenceLookupUsage'> | null;
  now?: () => Date;
}

export class ValuationEvidenceService {
  private readonly provider: ValuationEvidenceProvider;
  private readonly cacheStore: ValuationEvidenceCacheStore;
  private readonly subscriptionStore: Pick<SubscriptionStore, 'recordEvidenceLookupUsage'> | null;
  private readonly now: () => Date;

  constructor(deps: ValuationEvidenceServiceDeps) {
    this.provider = deps.provider;
    this.cacheStore = deps.cacheStore ?? new InMemoryEvidenceCacheStore();
    this.subscriptionStore = deps.subscriptionStore ?? null;
    this.now = deps.now ?? (() => new Date());
  }

  public async lookupEvidence(
    tenantId: string,
    request: ValuationEvidenceLookupRequest
  ): Promise<ValuationEvidenceLookupResponse> {
    const nowDate = this.now();
    const nowIso = nowDate.toISOString();
    const cleanErf = String(request.erfNumber || '').replace(/^erf\s*/i, '').trim();
    const cleanSuburb = String(request.suburb || 'Cape Town Metro').trim();
    const cacheKey = buildValuationEvidenceCacheKey(this.provider.id, {
      erfNumber: cleanErf,
      suburb: cleanSuburb,
      sg21Code: request.sg21Code,
    });

    // 1. Check if provider is configured
    if (!this.provider.isConfigured()) {
      const emptyDigest = computeEvidenceProvenanceDigest({ comparables: [] });
      return {
        success: true,
        status: 'provider_unconfigured',
        code: 'PROVIDER_UNCONFIGURED',
        message:
          'No licensed Deeds Office or municipal roll data provider is configured. Enter verified GV2022 and comparable sales manually.',
        allowManualEntry: true,
        retrievedAt: nowIso,
        provider: {
          id: this.provider.id,
          name: this.provider.displayName,
          configured: false,
          licenseNotice: this.provider.licenseNotice,
        },
        cache: {
          hit: false,
          key: cacheKey,
          ttlSeconds: this.provider.cacheTtlSeconds,
        },
        gv2022Roll: null,
        gv2025Roll: null,
        comparables: [],
        unavailableFields: ['gv2022Roll', 'gv2025Roll', 'comparables'],
        evidenceDigest: emptyDigest,
      };
    }

    // 2. Check server-side TTL cache before consuming vendor quota
    try {
      const cached = await this.cacheStore.get(cacheKey);
      if (cached) {
        const expiresAtMs = Date.parse(cached.expiresAt);
        if (Number.isFinite(expiresAtMs) && expiresAtMs > nowDate.getTime()) {
          const unavailableFields = this.computeUnavailableFields(
            cached.gv2022Roll,
            cached.gv2025Roll,
            cached.comparables
          );
          const status =
            unavailableFields.length === 0
              ? 'ok'
              : unavailableFields.length === 3
                ? 'unavailable'
                : 'partial';

          return {
            success: true,
            status,
            allowManualEntry: true,
            retrievedAt: cached.cachedAt,
            provider: {
              id: this.provider.id,
              name: this.provider.displayName,
              configured: true,
              licenseNotice: cached.licenseNotice ?? this.provider.licenseNotice,
            },
            cache: {
              hit: true,
              key: cacheKey,
              cachedAt: cached.cachedAt,
              expiresAt: cached.expiresAt,
              ttlSeconds: cached.ttlSeconds,
            },
            gv2022Roll: cached.gv2022Roll
              ? {
                  ...cached.gv2022Roll,
                  provenance: cached.gv2022Roll.provenance
                    ? { ...cached.gv2022Roll.provenance, cacheHit: true }
                    : undefined,
                }
              : null,
            gv2025Roll: cached.gv2025Roll
              ? {
                  ...cached.gv2025Roll,
                  provenance: cached.gv2025Roll.provenance
                    ? { ...cached.gv2025Roll.provenance, cacheHit: true }
                    : undefined,
                }
              : null,
            comparables: cached.comparables.map((c) => ({
              ...c,
              provenance: c.provenance ? { ...c.provenance, cacheHit: true } : undefined,
            })),
            unavailableFields,
            evidenceDigest: cached.evidenceDigest,
          };
        }

        // Expired cache entry — evict before re-fetching
        await this.cacheStore.delete(cacheKey);
      }
    } catch {
      // Cache read failure degrades to live lookup
    }

    // 3. Enforce tenant-scoped lookup quota via SubscriptionStore before calling vendor API
    let quotaInfo: { used: number; limit: number; remaining: number } | undefined;
    if (this.subscriptionStore) {
      const quotaResult = await this.subscriptionStore.recordEvidenceLookupUsage(tenantId);
      quotaInfo = {
        used: quotaResult.used,
        limit: quotaResult.limit,
        remaining: quotaResult.remaining,
      };
      if (!quotaResult.allowed) {
        const emptyDigest = computeEvidenceProvenanceDigest({ comparables: [] });
        return {
          success: false,
          status: 'quota_exceeded',
          code: 'EVIDENCE_QUOTA_EXCEEDED',
          message:
            'Your workspace has reached its monthly licensed valuation evidence lookup limit. You can continue by entering verified GV2022 and comparable sales manually.',
          allowManualEntry: true,
          retrievedAt: nowIso,
          provider: {
            id: this.provider.id,
            name: this.provider.displayName,
            configured: true,
            licenseNotice: this.provider.licenseNotice,
          },
          cache: {
            hit: false,
            key: cacheKey,
            ttlSeconds: this.provider.cacheTtlSeconds,
          },
          quota: quotaInfo,
          gv2022Roll: null,
          gv2025Roll: null,
          comparables: [],
          unavailableFields: ['gv2022Roll', 'gv2025Roll', 'comparables'],
          evidenceDigest: emptyDigest,
        };
      }
    }

    // 4. Query licensed provider adapter
    const rawResult = await this.provider.lookupParcelEvidence({
      erfNumber: cleanErf,
      suburb: cleanSuburb,
      sg21Code: request.sg21Code,
      zoningCode: request.zoningCode,
      extentM2: request.extentM2,
      coordinates: request.coordinates,
      radiusMeters: request.radiusMeters,
      maxAgeDays: request.maxAgeDays,
    });

    const fallbackExtent = request.extentM2 && request.extentM2 > 0 ? Math.round(request.extentM2) : 500;
    const fallbackZoning = request.zoningCode || 'SR1';
    const retrievedAt = rawResult.retrievedAt || nowIso;

    const gv2022Roll = normalizeRollEntry(
      rawResult.gv2022,
      fallbackExtent,
      fallbackZoning,
      rawResult.providerName,
      retrievedAt,
      rawResult.licenseNotice
    );
    const gv2025Roll = normalizeRollEntry(
      rawResult.gv2025,
      fallbackExtent,
      fallbackZoning,
      rawResult.providerName,
      retrievedAt,
      rawResult.licenseNotice
    );
    const comparables = normalizeProviderComparables(
      rawResult,
      cleanSuburb,
      gv2025Roll?.marketValueZar ?? null
    );

    const unavailableFields = this.computeUnavailableFields(gv2022Roll, gv2025Roll, comparables);
    const evidenceDigest = computeEvidenceProvenanceDigest({
      gv2022Roll,
      gv2025Roll,
      comparables,
    });

    const ttlSeconds = this.provider.cacheTtlSeconds;
    const expiresAt = new Date(nowDate.getTime() + ttlSeconds * 1000).toISOString();

    // Only cache successful provider lookups (do not cache transient upstream errors)
    if (!rawResult.errorMessage && unavailableFields.length < 3) {
      try {
        await this.cacheStore.set(cacheKey, {
          cacheKey,
          providerId: this.provider.id,
          cachedAt: retrievedAt,
          expiresAt,
          ttlSeconds,
          gv2022Roll,
          gv2025Roll,
          comparables,
          licenseNotice: rawResult.licenseNotice ?? null,
          evidenceDigest,
        });
      } catch {
        // Cache write failure is non-fatal
      }
    }

    const status =
      unavailableFields.length === 0
        ? 'ok'
        : unavailableFields.length === 3
          ? 'unavailable'
          : 'partial';

    return {
      success: !rawResult.errorMessage,
      status,
      ...(rawResult.errorMessage ? { code: 'PROVIDER_UNAVAILABLE', message: rawResult.errorMessage } : {}),
      allowManualEntry: true,
      retrievedAt,
      provider: {
        id: this.provider.id,
        name: this.provider.displayName,
        configured: rawResult.configured,
        licenseNotice: rawResult.licenseNotice ?? this.provider.licenseNotice,
      },
      cache: {
        hit: false,
        key: cacheKey,
        cachedAt: !rawResult.errorMessage && unavailableFields.length < 3 ? retrievedAt : undefined,
        expiresAt: !rawResult.errorMessage && unavailableFields.length < 3 ? expiresAt : undefined,
        ttlSeconds,
      },
      ...(quotaInfo ? { quota: quotaInfo } : {}),
      gv2022Roll,
      gv2025Roll,
      comparables,
      unavailableFields,
      evidenceDigest,
    };
  }

  private computeUnavailableFields(
    gv2022Roll: ValuationRollRecord | null,
    gv2025Roll: ValuationRollRecord | null,
    comparables: ComparableAppealEvidence[]
  ): Array<'gv2022Roll' | 'gv2025Roll' | 'comparables'> {
    const missing: Array<'gv2022Roll' | 'gv2025Roll' | 'comparables'> = [];
    if (!gv2022Roll) missing.push('gv2022Roll');
    if (!gv2025Roll) missing.push('gv2025Roll');
    if (comparables.length === 0) missing.push('comparables');
    return missing;
  }
}
