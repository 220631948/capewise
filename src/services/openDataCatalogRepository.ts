/**
 * ============================================================
 * FILE: src/services/openDataCatalogRepository.ts
 * PURPOSE:
 *   Unified Open-Data catalog repository that merges static curated
 *   municipal/provincial datasets with a TTL-cached live City of Cape Town
 *   ArcGIS Hub index persisted in sessionStorage.
 *
 * RESPONSIBILITIES:
 *   - Provide O(1) synchronous lookup across curated and cached live datasets
 *   - Resolve live-discovered cct-live-* datasets on cold lookup by refreshing
 *     the ArcGIS Hub REST services directory via /api/proxy
 *   - Persist live catalog entries in sessionStorage with a short TTL so stale
 *     endpoints expire cleanly across sessions
 *   - Search live ArcGIS Hub FeatureServers with automatic cache hydration
 *
 * ARCHITECTURE ROLE:
 *   Canonical catalog index consumed by openDataCatalogService,
 *   OpenDataGeospatialProvider, CityOfCapeTownProvider, WesternCapeProvider,
 *   and GeospatialProviderRegistry.
 *
 * KEY ELEMENTS:
 *   - OpenDataCatalogRepository class
 *   - LIVE_CATALOG_STORAGE_KEY, DEFAULT_LIVE_CATALOG_TTL_MS
 *   - getDatasetById(), resolveDatasetById(), searchLiveDatasets()
 *
 * DEPENDENCIES:
 *   - @/types/openData (OpenDatasetItem, OpenDatasetCategory)
 *   - @/registry/gisEndpoints (COCT_AGOL_SERVICES_CATALOG_URL, coctAgolFeatureServer)
 *
 * DATA FLOW:
 *   Input: Curated OpenDatasetItem list, search queries, layer IDs, optional fetchFn/storage
 *   Output: Unified OpenDatasetItem lookups and live search results
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created to replace static OPEN_DATASETS_BY_ID lookup and unify
 *     curated + TTL-cached live ArcGIS Hub resolution across providers.
 *
 * AI AGENT NOTES:
 *   - All remote ArcGIS Hub directory fetches must route through /api/proxy
 *   - Always guard sessionStorage access for non-browser / restricted environments
 * ============================================================
 */

import type { OpenDatasetCategory, OpenDatasetItem } from '@/types/openData';
import {
  COCT_AGOL_SERVICES_CATALOG_URL,
  coctAgolFeatureServer,
} from '@/registry/gisEndpoints';

export const LIVE_CATALOG_STORAGE_KEY = 'capewise:openData:liveCatalogIndex:v1';
export const DEFAULT_LIVE_CATALOG_TTL_MS = 5 * 60 * 1000; // 5 minutes
export const LIVE_CCT_DATASET_PREFIX = 'cct-live-';

interface CachedLiveCatalogRecord {
  fetchedAt: number;
  expiresAt: number;
  items: OpenDatasetItem[];
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface OpenDataCatalogRepositoryOptions {
  ttlMs?: number;
  storageKey?: string;
  storage?: StorageLike | null;
  now?: () => number;
}

export interface LiveCatalogFetchOptions {
  forceRefresh?: boolean;
  limit?: number;
  fetchFn?: typeof fetch;
  signal?: AbortSignal;
}

interface RawArcGisServiceEntry {
  name: string;
  type: string;
  url?: string;
}

function getDefaultSessionStorage(): StorageLike | null {
  try {
    if (typeof globalThis !== 'undefined' && 'sessionStorage' in globalThis && globalThis.sessionStorage) {
      return globalThis.sessionStorage;
    }
  } catch {
    // Ignore SecurityError in restricted browser contexts
  }
  return null;
}

export function buildLiveCctDatasetId(serviceName: string): string {
  return `${LIVE_CCT_DATASET_PREFIX}${serviceName.toLowerCase().replace(/[^a-z0-9]/g, '-')}`;
}

function mapArcGisServiceToDataset(service: RawArcGisServiceEntry): OpenDatasetItem {
  const cleanTitle = service.name.replace(/_/g, ' ');
  const lowerName = service.name.toLowerCase();

  let category: OpenDatasetCategory = 'civic';
  if (lowerName.includes('valuation') || lowerName.includes('rates')) category = 'valuation';
  else if (lowerName.includes('zoning') || lowerName.includes('plan')) category = 'zoning';
  else if (
    lowerName.includes('water') ||
    lowerName.includes('electric') ||
    lowerName.includes('service')
  ) {
    category = 'services';
  } else if (
    lowerName.includes('tree') ||
    lowerName.includes('wetland') ||
    lowerName.includes('air')
  ) {
    category = 'environmental';
  } else if (lowerName.includes('property') || lowerName.includes('parcels')) {
    category = 'cadastre';
  }

  return {
    id: buildLiveCctDatasetId(service.name),
    title: cleanTitle,
    category,
    description: `Live official City of Cape Town ArcGIS FeatureServer for ${cleanTitle}. Available for spatial querying and vector overlay.`,
    serviceUrl: service.url || coctAgolFeatureServer(service.name),
    layerId: 0,
    geometryType:
      lowerName.includes('station') || lowerName.includes('vendor') ? 'point' : 'polygon',
    attribution: 'City of Cape Town — Live ArcGIS REST Directory',
    updateCycle: 'Dynamic',
    license: 'City of Cape Town Open Data Policy',
    color: '#0e98d9',
    recordCountEstimate: 'Dynamic remote feed',
    featured: false,
    tags: [cleanTitle.toLowerCase(), 'live', 'cct', 'arcgis'],
    keyFields: ['OBJECTID', 'NAME'],
    sourcePortal: 'City of Cape Town ODP',
  };
}

export class OpenDataCatalogRepository {
  private readonly curatedById: Map<string, OpenDatasetItem>;
  private readonly curatedList: OpenDatasetItem[];
  private readonly ttlMs: number;
  private readonly storageKey: string;
  private readonly customStorage?: StorageLike | null;
  private readonly now: () => number;

  private liveById: Map<string, OpenDatasetItem> = new Map();
  private liveExpiresAt = 0;

  constructor(
    curatedDatasets: readonly OpenDatasetItem[],
    options: OpenDataCatalogRepositoryOptions = {},
  ) {
    this.curatedList = [...curatedDatasets];
    this.curatedById = new Map(curatedDatasets.map(item => [item.id, item]));
    this.ttlMs = options.ttlMs ?? DEFAULT_LIVE_CATALOG_TTL_MS;
    this.storageKey = options.storageKey ?? LIVE_CATALOG_STORAGE_KEY;
    this.customStorage = options.storage;
    this.now = options.now ?? (() => Date.now());
  }

  private resolveStorage(): StorageLike | null {
    if (this.customStorage !== undefined) {
      return this.customStorage;
    }
    return getDefaultSessionStorage();
  }

  private hydrateFromStorageIfNeeded(): void {
    const currentTime = this.now();
    if (this.liveExpiresAt > currentTime && this.liveById.size > 0) {
      return;
    }

    if (this.liveExpiresAt > 0 && this.liveExpiresAt <= currentTime) {
      this.liveById.clear();
      this.liveExpiresAt = 0;
    }

    const storage = this.resolveStorage();
    if (!storage) return;

    try {
      const raw = storage.getItem(this.storageKey);
      if (!raw) return;

      const parsed = JSON.parse(raw) as Partial<CachedLiveCatalogRecord>;
      if (
        typeof parsed.expiresAt !== 'number' ||
        parsed.expiresAt <= currentTime ||
        !Array.isArray(parsed.items)
      ) {
        storage.removeItem(this.storageKey);
        return;
      }

      this.liveById = new Map(
        parsed.items
          .filter((item): item is OpenDatasetItem => Boolean(item && typeof item.id === 'string'))
          .map(item => [item.id, item]),
      );
      this.liveExpiresAt = parsed.expiresAt;
    } catch {
      try {
        storage.removeItem(this.storageKey);
      } catch {
        // Ignore storage cleanup failures
      }
    }
  }

  private persistLiveIndex(items: OpenDatasetItem[]): void {
    const fetchedAt = this.now();
    const expiresAt = fetchedAt + this.ttlMs;

    this.liveById = new Map(items.map(item => [item.id, item]));
    this.liveExpiresAt = expiresAt;

    const storage = this.resolveStorage();
    if (!storage) return;

    try {
      const payload: CachedLiveCatalogRecord = {
        fetchedAt,
        expiresAt,
        items,
      };
      storage.setItem(this.storageKey, JSON.stringify(payload));
    } catch {
      // Ignore QuotaExceededError / SecurityError in private browsing
    }
  }

  public getCuratedDatasets(): OpenDatasetItem[] {
    return [...this.curatedList];
  }

  public getCachedLiveDatasets(): OpenDatasetItem[] {
    this.hydrateFromStorageIfNeeded();
    if (this.liveExpiresAt <= this.now()) {
      return [];
    }
    return Array.from(this.liveById.values());
  }

  public clearLiveCache(): void {
    this.liveById.clear();
    this.liveExpiresAt = 0;
    const storage = this.resolveStorage();
    if (storage) {
      try {
        storage.removeItem(this.storageKey);
      } catch {
        // Ignore storage errors
      }
    }
  }

  public registerLiveDatasets(items: readonly OpenDatasetItem[]): void {
    if (items.length === 0) return;
    this.hydrateFromStorageIfNeeded();
    const merged = new Map(this.liveById);
    for (const item of items) {
      merged.set(item.id, item);
    }
    this.persistLiveIndex(Array.from(merged.values()));
  }

  /**
   * Synchronous O(1) lookup across curated datasets and non-expired cached live datasets.
   */
  public getDatasetById(id: string): OpenDatasetItem | undefined {
    const curated = this.curatedById.get(id);
    if (curated) return curated;

    this.hydrateFromStorageIfNeeded();
    if (this.liveExpiresAt <= this.now()) {
      this.liveById.clear();
      this.liveExpiresAt = 0;
      return undefined;
    }

    return this.liveById.get(id);
  }

  /**
   * Refreshes the full City of Cape Town live ArcGIS Hub FeatureServer index via /api/proxy
   * and persists it with a short TTL.
   */
  public async refreshLiveIndex(
    options: Pick<LiveCatalogFetchOptions, 'fetchFn' | 'signal'> = {},
  ): Promise<OpenDatasetItem[]> {
    const fetchImpl = options.fetchFn ?? fetch;
    const proxyUrl = `/api/proxy?url=${encodeURIComponent(COCT_AGOL_SERVICES_CATALOG_URL)}`;

    try {
      const res = await fetchImpl(proxyUrl, { signal: options.signal });
      if (!res.ok) return [];

      const data = await res.json();
      if (!data || !Array.isArray(data.services)) return [];

      const featureServers = (data.services as RawArcGisServiceEntry[])
        .filter(
          (s): s is RawArcGisServiceEntry =>
            Boolean(s && typeof s.name === 'string' && s.type === 'FeatureServer'),
        )
        .map(mapArcGisServiceToDataset);

      this.persistLiveIndex(featureServers);
      return featureServers;
    } catch (err) {
      console.error('[OpenDataCatalogRepository] Failed to refresh live ArcGIS Hub index:', err);
      return [];
    }
  }

  /**
   * Resolves a dataset by ID across curated and live catalogs.
   * On cache miss for a live-discovered layer (cct-live-*), refreshes the ArcGIS Hub directory.
   */
  public async resolveDatasetById(
    id: string,
    options: Pick<LiveCatalogFetchOptions, 'fetchFn' | 'signal'> = {},
  ): Promise<OpenDatasetItem | undefined> {
    const cached = this.getDatasetById(id);
    if (cached) return cached;

    if (!id.startsWith(LIVE_CCT_DATASET_PREFIX)) {
      return undefined;
    }

    await this.refreshLiveIndex(options);
    return this.liveById.get(id);
  }

  /**
   * Searches live City of Cape Town ArcGIS Hub FeatureServers using the TTL-cached index,
   * refreshing from /api/proxy when the cache is empty, expired, or forceRefresh is set.
   */
  public async searchLiveDatasets(
    query: string,
    options: LiveCatalogFetchOptions = {},
  ): Promise<OpenDatasetItem[]> {
    const limit = Math.max(1, Math.round(options.limit ?? 15));
    const lowerQuery = query.toLowerCase().trim();

    this.hydrateFromStorageIfNeeded();
    const isCacheValid =
      !options.forceRefresh && this.liveExpiresAt > this.now() && this.liveById.size > 0;

    const allLive = isCacheValid
      ? Array.from(this.liveById.values())
      : await this.refreshLiveIndex({
          fetchFn: options.fetchFn,
          signal: options.signal,
        });

    const matches = lowerQuery
      ? allLive.filter(item => {
          const serviceSegment = item.serviceUrl.toLowerCase();
          return (
            item.title.toLowerCase().includes(lowerQuery) ||
            item.id.toLowerCase().includes(lowerQuery) ||
            serviceSegment.includes(lowerQuery)
          );
        })
      : allLive;

    return matches.slice(0, limit);
  }
}
