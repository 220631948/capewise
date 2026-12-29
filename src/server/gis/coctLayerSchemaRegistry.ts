/**
 * ============================================================
 * FILE: src/server/gis/coctLayerSchemaRegistry.ts
 * PURPOSE:
 *   Server-side CoCT Property/FeatureServer/0 schema discovery registry and
 *   `outFields` validator. Lazily fetches live layer metadata from `?f=json`
 *   with a bounded timeout and TTL cache, falls back cleanly to a verified
 *   16-field baseline snapshot when metadata is unreachable, emits structured
 *   drift telemetry when upstream fields diverge, and strips/rejects invalid
 *   `outFields` targeting `Property/FeatureServer/0`.
 *
 * RESPONSIBILITIES:
 *   - Maintain the verified 16-field baseline snapshot for CoCT Property/FeatureServer/0
 *   - Lazily refresh live field metadata via `${layerUrl}?f=json` with bounded
 *     timeout, single-flight deduplication, and 12h TTL cache
 *   - Fall back to the static 16-field baseline on timeout, network error,
 *     non-2xx status, non-JSON body, or HTTP 200 ArcGIS error envelope
 *   - Emit structured schema-drift telemetry when live fields diverge from baseline
 *   - Validate and sanitize `outFields` strictly for allowlisted CoCT
 *     `Property/FeatureServer/0` URLs without altering unrelated domains or SQL `where`
 *
 * ARCHITECTURE ROLE:
 *   Shared server-side GIS schema guard consumed by `cctCadastreProxyRoute.ts`
 *   and `proxyCoordinator.ts`.
 *
 * KEY ELEMENTS:
 *   - COCT_PROPERTY_LAYER_URL
 *   - COCT_PROPERTY_BASELINE_FIELDS (16 verified fields)
 *   - CoctLayerSchemaRegistry / createCoctLayerSchemaRegistry()
 *   - isCoctPropertyFeatureServerUrl()
 *   - validateAndSanitizePropertyOutFields()
 *
 * DEPENDENCIES:
 *   - ../../utils/arcgisErrorEnvelope (extractArcGisError)
 *
 * DATA FLOW:
 *   Input:  Target URL string + CoctLayerSchemaRegistry
 *   Output: Sanitized URL or 400 validation error + structured telemetry events
 * ============================================================
 */

import { extractArcGisError } from '../../utils/arcgisErrorEnvelope';

export const COCT_PROPERTY_LAYER_URL =
  'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Property/FeatureServer/0';

/**
 * Verified 16-field baseline snapshot of CoCT `Property/FeatureServer/0?f=json`
 * (live probe verified 2026-12-28).
 */
export const COCT_PROPERTY_BASELINE_FIELDS: readonly string[] = Object.freeze([
  'OBJECTID',
  'SG26_CODE',
  'SL_LAND_PRCL_KEY',
  'ADR_NO',
  'ADR_NO_SFX',
  'STR_NAME',
  'LU_STR_NAME_TYPE',
  'OFC_SBRB_NAME',
  'ALT_NAME',
  'WARD_NAME',
  'LU_LGL_STS_DSCR',
  'PRTY_NMBR',
  'ZONING',
  'SUB_CNCL_NMBR',
  'Shape__Area',
  'Shape__Length',
]);

export const DEFAULT_SCHEMA_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
export const DEFAULT_SCHEMA_FAILURE_BACKOFF_MS = 5 * 60 * 1000; // 5 minutes
export const DEFAULT_SCHEMA_FETCH_TIMEOUT_MS = 4000;

export type CoctSchemaSource = 'live' | 'baseline_fallback';

export interface ActiveCoctLayerSchema {
  layerUrl: string;
  fields: ReadonlySet<string>;
  source: CoctSchemaSource;
  fetchedAt: number;
  expiresAt: number;
  missingBaselineFields: string[];
  addedLiveFields: string[];
}

export type CoctSchemaTelemetryEvent =
  | {
      event: 'coct_schema_drift';
      layerUrl: string;
      missingBaselineFields: string[];
      addedLiveFields: string[];
      liveFieldCount: number;
      baselineFieldCount: number;
    }
  | {
      event: 'coct_schema_metadata_fallback';
      layerUrl: string;
      reason: string;
      baselineFieldCount: number;
    }
  | {
      event: 'coct_proxy_invalid_outfields';
      layerUrl: string;
      schemaSource: CoctSchemaSource;
      invalidFields: string[];
      retainedFields: string[];
      action: 'stripped' | 'rejected';
    };

export interface CoctLayerSchemaRegistryOptions {
  layerUrl?: string;
  baselineFields?: readonly string[];
  ttlMs?: number;
  failureBackoffMs?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
  onTelemetry?: (event: CoctSchemaTelemetryEvent) => void;
}

export interface CoctSchemaDriftSummary {
  missingBaselineFields: string[];
  addedLiveFields: string[];
  hasDrift: boolean;
}

export type OutFieldsSanitizationResult =
  | {
      ok: true;
      url: string;
      modified: boolean;
      invalidFields: string[];
      retainedFields: string[];
      schemaSource: CoctSchemaSource | null;
    }
  | {
      ok: false;
      status: 400;
      error: string;
      invalidFields: string[];
      schemaSource: CoctSchemaSource;
    };

function defaultTelemetryLogger(event: CoctSchemaTelemetryEvent): void {
  console.warn('[COCT_SCHEMA_TELEMETRY]', JSON.stringify(event));
}

export function computeCoctSchemaDrift(
  liveFields: ReadonlySet<string>,
  baselineFields: readonly string[] = COCT_PROPERTY_BASELINE_FIELDS
): CoctSchemaDriftSummary {
  const baselineSet = new Set(baselineFields);
  const missingBaselineFields = baselineFields.filter((f) => !liveFields.has(f));
  const addedLiveFields = Array.from(liveFields).filter((f) => !baselineSet.has(f));
  return {
    missingBaselineFields,
    addedLiveFields,
    hasDrift: missingBaselineFields.length > 0 || addedLiveFields.length > 0,
  };
}

function parseLayerMetadataFieldNames(payload: unknown): string[] | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return null;
  }
  if (extractArcGisError(payload)) {
    return null;
  }
  const fields = (payload as Record<string, unknown>).fields;
  if (!Array.isArray(fields) || fields.length === 0) {
    return null;
  }
  const names: string[] = [];
  for (const field of fields) {
    if (field && typeof field === 'object' && !Array.isArray(field)) {
      const name = (field as Record<string, unknown>).name;
      if (typeof name === 'string' && name.trim().length > 0) {
        names.push(name.trim());
      }
    }
  }
  return names.length > 0 ? names : null;
}

export class CoctLayerSchemaRegistry {
  readonly layerUrl: string;
  private readonly baselineFields: readonly string[];
  private readonly baselineSet: ReadonlySet<string>;
  private readonly ttlMs: number;
  private readonly failureBackoffMs: number;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly onTelemetry: (event: CoctSchemaTelemetryEvent) => void;

  private cached: ActiveCoctLayerSchema | null = null;
  private inFlight: Promise<ActiveCoctLayerSchema> | null = null;

  constructor(options: CoctLayerSchemaRegistryOptions = {}) {
    this.layerUrl = (options.layerUrl ?? COCT_PROPERTY_LAYER_URL).replace(/\/+$/, '');
    this.baselineFields = options.baselineFields ?? COCT_PROPERTY_BASELINE_FIELDS;
    this.baselineSet = new Set(this.baselineFields);
    this.ttlMs = options.ttlMs ?? DEFAULT_SCHEMA_TTL_MS;
    this.failureBackoffMs = options.failureBackoffMs ?? DEFAULT_SCHEMA_FAILURE_BACKOFF_MS;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_SCHEMA_FETCH_TIMEOUT_MS;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.now = options.now ?? Date.now;
    this.onTelemetry = options.onTelemetry ?? defaultTelemetryLogger;
  }

  getBaselineSchema(): ActiveCoctLayerSchema {
    const timestamp = this.now();
    return {
      layerUrl: this.layerUrl,
      fields: this.baselineSet,
      source: 'baseline_fallback',
      fetchedAt: timestamp,
      expiresAt: timestamp + this.failureBackoffMs,
      missingBaselineFields: [],
      addedLiveFields: [],
    };
  }

  emitTelemetry(event: CoctSchemaTelemetryEvent): void {
    try {
      this.onTelemetry(event);
    } catch {
      // Telemetry callbacks must never break proxy request handling.
    }
  }

  clearCache(): void {
    this.cached = null;
  }

  async getActiveSchema(options: { forceRefresh?: boolean } = {}): Promise<ActiveCoctLayerSchema> {
    const currentNow = this.now();
    if (!options.forceRefresh && this.cached && currentNow < this.cached.expiresAt) {
      return this.cached;
    }

    if (this.inFlight) {
      return this.inFlight;
    }

    const refreshPromise = this.refreshFromMetadata().finally(() => {
      if (this.inFlight === refreshPromise) {
        this.inFlight = null;
      }
    });
    this.inFlight = refreshPromise;
    return refreshPromise;
  }

  private buildFallback(reason: string): ActiveCoctLayerSchema {
    const fallback = this.getBaselineSchema();
    this.cached = fallback;
    this.emitTelemetry({
      event: 'coct_schema_metadata_fallback',
      layerUrl: this.layerUrl,
      reason,
      baselineFieldCount: this.baselineFields.length,
    });
    return fallback;
  }

  private async refreshFromMetadata(): Promise<ActiveCoctLayerSchema> {
    const metadataUrl = `${this.layerUrl}?f=json`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await this.fetchImpl(metadataUrl, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
        },
        redirect: 'manual',
        signal: controller.signal,
      });

      if (response.status >= 300 && response.status < 400) {
        return this.buildFallback(`redirect_${response.status}`);
      }
      if (!response.ok) {
        return this.buildFallback(`http_${response.status}`);
      }

      const text = await response.text();
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        return this.buildFallback('invalid_json');
      }

      const arcGisError = extractArcGisError(parsed);
      if (arcGisError) {
        return this.buildFallback(
          `arcgis_error_${arcGisError.code !== null ? arcGisError.code : 'unknown'}`
        );
      }

      const liveFieldNames = parseLayerMetadataFieldNames(parsed);
      if (!liveFieldNames) {
        return this.buildFallback('missing_fields_array');
      }

      const liveFieldSet = new Set(liveFieldNames);
      const drift = computeCoctSchemaDrift(liveFieldSet, this.baselineFields);
      const fetchedAt = this.now();

      if (drift.hasDrift) {
        this.emitTelemetry({
          event: 'coct_schema_drift',
          layerUrl: this.layerUrl,
          missingBaselineFields: drift.missingBaselineFields,
          addedLiveFields: drift.addedLiveFields,
          liveFieldCount: liveFieldSet.size,
          baselineFieldCount: this.baselineFields.length,
        });
      }

      const activeSchema: ActiveCoctLayerSchema = {
        layerUrl: this.layerUrl,
        fields: liveFieldSet,
        source: 'live',
        fetchedAt,
        expiresAt: fetchedAt + this.ttlMs,
        missingBaselineFields: drift.missingBaselineFields,
        addedLiveFields: drift.addedLiveFields,
      };
      this.cached = activeSchema;
      return activeSchema;
    } catch (err: unknown) {
      const isAbort =
        err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError');
      return this.buildFallback(isAbort ? 'timeout' : 'fetch_error');
    } finally {
      clearTimeout(timer);
    }
  }
}

export function createCoctLayerSchemaRegistry(
  options: CoctLayerSchemaRegistryOptions = {}
): CoctLayerSchemaRegistry {
  return new CoctLayerSchemaRegistry(options);
}

const CANONICAL_PROPERTY_URL = new URL(COCT_PROPERTY_LAYER_URL);
const CANONICAL_PROPERTY_PATH = CANONICAL_PROPERTY_URL.pathname.replace(/\/+$/, '');

/**
 * Returns true strictly when `targetUrl` points to the allowlisted CoCT
 * `Property/FeatureServer/0` layer (or a sub-path such as `/query`).
 */
export function isCoctPropertyFeatureServerUrl(targetUrl: string | URL): boolean {
  let parsed: URL;
  try {
    parsed = targetUrl instanceof URL ? targetUrl : new URL(targetUrl);
  } catch {
    return false;
  }

  if (parsed.origin !== CANONICAL_PROPERTY_URL.origin) {
    return false;
  }
  const normalizedPath = parsed.pathname.replace(/\/+$/, '');
  return (
    normalizedPath === CANONICAL_PROPERTY_PATH ||
    normalizedPath.startsWith(`${CANONICAL_PROPERTY_PATH}/`)
  );
}

/**
 * Validates and sanitizes the `outFields` query parameter for URLs targeting
 * CoCT `Property/FeatureServer/0`. Unrelated URLs, missing `outFields`, and
 * wildcard `outFields=*` are returned unchanged without touching metadata.
 */
export async function validateAndSanitizePropertyOutFields(
  targetUrl: string,
  registry: CoctLayerSchemaRegistry
): Promise<OutFieldsSanitizationResult> {
  if (!isCoctPropertyFeatureServerUrl(targetUrl)) {
    return {
      ok: true,
      url: targetUrl,
      modified: false,
      invalidFields: [],
      retainedFields: [],
      schemaSource: null,
    };
  }

  const parsed = new URL(targetUrl);
  const rawOutFields = parsed.searchParams.get('outFields');
  if (rawOutFields === null) {
    return {
      ok: true,
      url: targetUrl,
      modified: false,
      invalidFields: [],
      retainedFields: [],
      schemaSource: null,
    };
  }

  const trimmed = rawOutFields.trim();
  if (!trimmed || trimmed === '*') {
    return {
      ok: true,
      url: targetUrl,
      modified: false,
      invalidFields: [],
      retainedFields: trimmed === '*' ? ['*'] : [],
      schemaSource: null,
    };
  }

  const requestedFields = trimmed
    .split(',')
    .map((field) => field.trim())
    .filter((field) => field.length > 0);

  if (requestedFields.length === 0) {
    return {
      ok: true,
      url: targetUrl,
      modified: false,
      invalidFields: [],
      retainedFields: [],
      schemaSource: null,
    };
  }

  const schema = await registry.getActiveSchema();
  const retainedFields: string[] = [];
  const invalidFields: string[] = [];
  const seenRetained = new Set<string>();

  for (const field of requestedFields) {
    if (schema.fields.has(field)) {
      if (!seenRetained.has(field)) {
        seenRetained.add(field);
        retainedFields.push(field);
      }
    } else {
      invalidFields.push(field);
    }
  }

  if (invalidFields.length === 0) {
    return {
      ok: true,
      url: targetUrl,
      modified: false,
      invalidFields: [],
      retainedFields,
      schemaSource: schema.source,
    };
  }

  if (retainedFields.length === 0) {
    registry.emitTelemetry({
      event: 'coct_proxy_invalid_outfields',
      layerUrl: registry.layerUrl,
      schemaSource: schema.source,
      invalidFields,
      retainedFields: [],
      action: 'rejected',
    });
    return {
      ok: false,
      status: 400,
      error: 'All requested outFields are invalid for CoCT Property FeatureServer.',
      invalidFields,
      schemaSource: schema.source,
    };
  }

  registry.emitTelemetry({
    event: 'coct_proxy_invalid_outfields',
    layerUrl: registry.layerUrl,
    schemaSource: schema.source,
    invalidFields,
    retainedFields,
    action: 'stripped',
  });

  parsed.searchParams.set('outFields', retainedFields.join(','));
  return {
    ok: true,
    url: parsed.toString(),
    modified: true,
    invalidFields,
    retainedFields,
    schemaSource: schema.source,
  };
}
