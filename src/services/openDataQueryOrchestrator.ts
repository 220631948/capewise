/**
 * ============================================================
 * FILE: src/services/openDataQueryOrchestrator.ts
 * PURPOSE:
 *   Centralized query orchestrator for Open-Data Explorer actions (preview,
 *   map, spreadsheet, export). Keys cached payloads by dataset ID and fetch
 *   mode so 15-row previews never satisfy higher-limit map, spreadsheet, or
 *   export requests, and executes paginated ArcGIS REST fetches with
 *   resultOffset, exceededTransferLimit, AbortSignal, and strict safety caps.
 *
 * RESPONSIBILITIES:
 *   - Maintain mode-keyed payload cache (preview | map | spreadsheet | export)
 *   - Validate dataset capabilities before executing spatial-only modes
 *   - Paginate ArcGIS REST queries via resultOffset and exceededTransferLimit
 *   - Enforce strict maxPages and maxRows ceilings to protect memory and rate limits
 *   - Emit progress callbacks and explicit truncation metadata when caps are hit
 *
 * ARCHITECTURE ROLE:
 *   Service-layer orchestrator consumed by OpenDataPortalExplorerModal and unit tests.
 *   Delegates underlying /api/proxy requests to openDataCatalogService.
 *
 * KEY ELEMENTS:
 *   - OPEN_DATA_QUERY_MODE_DEFAULTS
 *   - OpenDataQueryOrchestrator class
 *   - createOpenDataQueryOrchestrator() factory
 *   - isAbortError() helper
 *
 * DEPENDENCIES:
 *   - @/types/openData (OpenDatasetItem, OpenDatasetFeaturePayload, OpenDataQueryMode)
 *   - ./openDataCatalogService (getDatasetCapabilities, queryOpenDatasetGeoJson, queryOpenDatasetTable, tablePayloadToFeaturePayload, OpenDataQueryError)
 *   - geojson (Feature)
 *
 * DATA FLOW:
 *   Input: OpenDatasetItem + OpenDataQueryMode + optional AbortSignal / progress callback / cap overrides
 *   Output: Complete or safety-capped OpenDatasetFeaturePayload with truncation metadata
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created to eliminate 15-row previewPayload reuse and add
 *     paginated ArcGIS REST exports with abort support and truncation reporting.
 *
 * AI AGENT NOTES:
 *   - Never reuse a lower-mode cached payload (e.g. preview) to satisfy map/spreadsheet/export
 *   - Always route tabular datasets through queryOpenDatasetTable (f=json, returnGeometry=false)
 * ============================================================
 */

import type { Feature } from 'geojson';
import type {
  OpenDatasetFeaturePayload,
  OpenDatasetItem,
  OpenDataQueryMode,
  OpenDataTruncationReason,
} from '@/types/openData';
import {
  OpenDataQueryError,
  getDatasetCapabilities,
  queryOpenDatasetGeoJson,
  queryOpenDatasetTable,
  tablePayloadToFeaturePayload,
} from './openDataCatalogService';

export interface OpenDataQueryModeConfig {
  readonly pageSize: number;
  readonly maxRows: number;
  readonly maxPages: number;
  readonly paginate: boolean;
}

export const OPEN_DATA_QUERY_MODE_DEFAULTS: Readonly<
  Record<OpenDataQueryMode, OpenDataQueryModeConfig>
> = Object.freeze({
  preview: Object.freeze({ pageSize: 15, maxRows: 15, maxPages: 1, paginate: false }),
  map: Object.freeze({ pageSize: 100, maxRows: 100, maxPages: 1, paginate: false }),
  spreadsheet: Object.freeze({ pageSize: 250, maxRows: 1000, maxPages: 4, paginate: true }),
  export: Object.freeze({ pageSize: 500, maxRows: 5000, maxPages: 10, paginate: true }),
});

export const HARD_MAX_PAGES_CEILING = 20;
export const HARD_MAX_ROWS_CEILING = 10000;

export interface OpenDataQueryProgress {
  datasetId: string;
  mode: OpenDataQueryMode;
  pagesFetched: number;
  rowsFetched: number;
  maxRows: number;
  maxPages: number;
}

export interface OrchestratedQueryOptions {
  where?: string;
  bbox?: [number, number, number, number];
  signal?: AbortSignal;
  bypassCache?: boolean;
  pageSize?: number;
  maxRows?: number;
  maxPages?: number;
  onProgress?: (progress: OpenDataQueryProgress) => void;
  fetchFn?: typeof fetch;
}

export function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  return (err as { name?: string }).name === 'AbortError';
}

function createAbortError(): Error {
  if (typeof DOMException !== 'undefined') {
    return new DOMException('The operation was aborted.', 'AbortError');
  }
  const error = new Error('The operation was aborted.');
  error.name = 'AbortError';
  return error;
}

function buildCacheKey(
  datasetId: string,
  mode: OpenDataQueryMode,
  where?: string,
  bbox?: [number, number, number, number],
): string {
  const normalizedWhere = (where?.trim() || '1=1').toLowerCase();
  const bboxKey = bbox ? bbox.map(v => v.toFixed(4)).join(',') : '';
  return `${datasetId}::${mode}::${normalizedWhere}::${bboxKey}`;
}

export class OpenDataQueryOrchestrator {
  private readonly cache = new Map<string, OpenDatasetFeaturePayload>();

  public getCachedPayload(
    datasetId: string,
    mode: OpenDataQueryMode,
    options: Pick<OrchestratedQueryOptions, 'where' | 'bbox'> = {},
  ): OpenDatasetFeaturePayload | undefined {
    const key = buildCacheKey(datasetId, mode, options.where, options.bbox);
    return this.cache.get(key);
  }

  public clearCache(datasetId?: string): void {
    if (!datasetId) {
      this.cache.clear();
      return;
    }
    const prefix = `${datasetId}::`;
    for (const key of this.cache.keys()) {
      if (key.startsWith(prefix)) {
        this.cache.delete(key);
      }
    }
  }

  public async fetch(
    dataset: OpenDatasetItem,
    mode: OpenDataQueryMode,
    options: OrchestratedQueryOptions = {},
  ): Promise<OpenDatasetFeaturePayload> {
    const capabilities = getDatasetCapabilities(dataset);
    if (mode === 'map' && !capabilities.canAddToMap) {
      throw new OpenDataQueryError(
        `Dataset "${dataset.title}" is tabular and cannot be loaded as a map layer.`,
        {
          code: 'UNSUPPORTED_FORMAT',
          datasetId: dataset.id,
        },
      );
    }

    const cacheKey = buildCacheKey(dataset.id, mode, options.where, options.bbox);
    if (!options.bypassCache) {
      const cached = this.cache.get(cacheKey);
      if (cached) {
        return cached;
      }
    }

    const defaults = OPEN_DATA_QUERY_MODE_DEFAULTS[mode];
    const maxPages = Math.max(
      1,
      Math.min(HARD_MAX_PAGES_CEILING, Math.floor(options.maxPages ?? defaults.maxPages)),
    );
    const maxRows = Math.max(
      1,
      Math.min(HARD_MAX_ROWS_CEILING, Math.floor(options.maxRows ?? defaults.maxRows)),
    );
    const pageSize = Math.max(
      1,
      Math.min(maxRows, Math.floor(options.pageSize ?? defaults.pageSize)),
    );

    const accumulatedFeatures: Feature[] = [];
    let offset = 0;
    let pagesFetched = 0;
    let lastExceededTransferLimit = false;
    let truncationReason: OpenDataTruncationReason | undefined;

    while (pagesFetched < maxPages && accumulatedFeatures.length < maxRows) {
      if (options.signal?.aborted) {
        throw createAbortError();
      }

      const remainingRows = maxRows - accumulatedFeatures.length;
      const requestLimit = Math.min(pageSize, remainingRows);

      const pagePayload = capabilities.isTabular
        ? tablePayloadToFeaturePayload(
            await queryOpenDatasetTable(dataset, {
              limit: requestLimit,
              offset: offset > 0 ? offset : undefined,
              where: options.where,
              signal: options.signal,
              fetchFn: options.fetchFn,
            }),
          )
        : await queryOpenDatasetGeoJson(dataset, {
            limit: requestLimit,
            offset: offset > 0 ? offset : undefined,
            where: options.where,
            bbox: options.bbox,
            signal: options.signal,
            fetchFn: options.fetchFn,
          });

      pagesFetched += 1;
      const rawBatchSize = pagePayload.rawRecordCount ?? pagePayload.recordCount;
      const featuresToAdd = pagePayload.featureCollection.features.slice(0, remainingRows);
      accumulatedFeatures.push(...featuresToAdd);
      lastExceededTransferLimit = Boolean(pagePayload.exceededTransferLimit);

      options.onProgress?.({
        datasetId: dataset.id,
        mode,
        pagesFetched,
        rowsFetched: accumulatedFeatures.length,
        maxRows,
        maxPages,
      });

      if (!defaults.paginate) {
        if (lastExceededTransferLimit) {
          truncationReason = 'upstream_transfer_limit';
        }
        break;
      }

      if (!lastExceededTransferLimit) {
        break;
      }

      if (rawBatchSize === 0) {
        truncationReason = 'upstream_transfer_limit';
        break;
      }

      offset += rawBatchSize;

      if (pagesFetched >= maxPages || accumulatedFeatures.length >= maxRows) {
        truncationReason = 'safety_cap';
        break;
      }
    }

    const truncated = Boolean(lastExceededTransferLimit && truncationReason);

    const payload: OpenDatasetFeaturePayload = {
      datasetId: dataset.id,
      datasetTitle: dataset.title,
      featureCollection: {
        type: 'FeatureCollection',
        features: accumulatedFeatures,
      },
      fetchedAt: new Date().toISOString(),
      recordCount: accumulatedFeatures.length,
      geometryType: dataset.geometryType,
      color: dataset.color,
      exceededTransferLimit: lastExceededTransferLimit,
      truncated,
      truncationReason,
      pagesFetched,
    };

    if (payload.recordCount > 0) {
      this.cache.set(cacheKey, payload);
    }

    return payload;
  }
}

export function createOpenDataQueryOrchestrator(): OpenDataQueryOrchestrator {
  return new OpenDataQueryOrchestrator();
}
