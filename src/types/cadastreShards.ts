/**
 * ============================================================
 * FILE: src/types/cadastreShards.ts
 * PURPOSE:
 *   Versioned suburb shard manifest, payload, delta-check, and client storage
 *   budget contracts shared across the offline cadastre service, Web Worker
 *   hydration pipeline, and gated Express shard endpoints.
 *
 * RESPONSIBILITIES:
 *   - Define canonical SuburbShardManifestEntry aligned with OfflineShardMetadata
 *     (shardKey, suburb, version, recordCount, updatedAt, sourceLicense, checksum)
 *   - Preserve City of Cape Town Open Data Portal attribution and cache policies
 *     from docs/data/gods-eye-view-provider-registry.md
 *   - Provide pure, zero-dependency runtime validators for manifest and payload
 *     contracts (strict shardKey allowlist, sha256 checksum, ISO-8601 timestamps,
 *     and credential-free URL checks)
 *
 * ARCHITECTURE ROLE:
 *   Shared contract seam between client offline cadastre sync, Web Worker
 *   validation, and server-side gated shard endpoints.
 *
 * KEY ELEMENTS:
 *   - SuburbShardManifestEntry, SuburbShardManifest, SuburbShardPayload
 *   - ShardDeltaCheckResult, OfflineStorageBudget, OfflineStorageBudgetStatus
 *   - COCT_CADASTRE_SOURCE_LICENSE, COCT_CADASTRE_ATTRIBUTION, COCT_CADASTRE_CACHE_POLICY
 *   - isValidSuburbShardKey, parseSuburbShardManifestEntry, parseSuburbShardManifest,
 *     parseSuburbShardPayload
 *
 * DEPENDENCIES: none (pure TypeScript types and runtime validators)
 *
 * DATA FLOW:
 *   Input: Unverified manifest or shard payload JSON from server/worker
 *   Output: Validated strongly-typed contract objects or structured failure codes
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created versioned suburb shard manifest contract and validators.
 *
 * AI AGENT NOTES:
 *   - Keep this module free of DOM, Express, or Node-only imports so it can be
 *     imported by browser bundles, Web Workers, and Node server/test runtimes.
 *   - Never relax shardKey validation or allow query strings/credentials in payloadUrl.
 * ============================================================
 */

export const COCT_CADASTRE_SOURCE_PROVIDER = 'City of Cape Town' as const;
export const COCT_CADASTRE_SOURCE_LICENSE =
  'City Open Data Policy 27781 + current portal terms; commercial redistribution requires written clearance' as const;
export const COCT_CADASTRE_ATTRIBUTION =
  'City of Cape Town Open Data Portal — Land Parcels & Zoning Cadastre (indicative display; not an official determination)' as const;
export const COCT_CADASTRE_CACHE_POLICY =
  '15m server cache, client session; monthly statutory refresh cadence' as const;

/** Monthly statutory refresh window (30 days in ms) per provider registry. */
export const COCT_CADASTRE_STALE_AFTER_MS = 30 * 24 * 60 * 60 * 1000;

export const SUBURB_SHARD_KEY_PATTERN = /^suburb:[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SHA256_HEX_PATTERN = /^[a-f0-9]{64}$/;
const ISO_8601_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;
const MAX_PAYLOAD_URL_LENGTH = 2048;

export interface SuburbShardManifestEntry {
  shardKey: string;
  suburb: string;
  version: number;
  recordCount: number;
  updatedAt: string;
  sourceLicense: string;
  checksum: string;
  payloadUrl?: string;
  estimatedBytes?: number;
  attribution?: string;
  cachePolicy?: string;
}

export interface SuburbShardManifest {
  schemaVersion: '1.0.0';
  generatedAt: string;
  sourceProvider: string;
  sourceLicense: string;
  attribution: string;
  cachePolicy: string;
  commercialClearanceApproved: boolean;
  hel48GateMode: 'mode_a_research_only' | 'mode_b_approved';
  shards: SuburbShardManifestEntry[];
}

export interface SuburbShardRecordInput {
  id: string;
  objectId?: number;
  erfNumber: string;
  suburb: string;
  allotmentArea?: string;
  municipality?: string;
  address: string;
  zoningCode: string;
  zoningDescription?: string;
  zoningScheme?: string;
  valuationZar?: number;
  extentM2?: number;
  center: { lng: number; lat: number };
  coordinates?: number[][][] | number[][][][];
}

export interface SuburbShardPayload {
  shardKey: string;
  suburb: string;
  version: number;
  recordCount: number;
  updatedAt: string;
  sourceLicense: string;
  checksum: string;
  attribution?: string;
  cachePolicy?: string;
  records: SuburbShardRecordInput[];
}

export interface ShardDeltaCheckResult {
  shardKey: string;
  action: 'download' | 'refresh' | 'up_to_date';
  localVersion: number | null;
  remoteVersion: number;
  localChecksum: string | null;
  remoteChecksum: string;
  reason: string;
}

export interface OfflineStorageBudget {
  maxShards: number;
  maxRecords: number;
  maxEstimatedBytes: number;
}

export interface OfflineStorageBudgetStatus extends OfflineStorageBudget {
  totalShards: number;
  totalRecords: number;
  estimatedBytes: number;
  utilizationRatio: number;
}

export interface ShardValidationFailure {
  ok: false;
  code: string;
  message: string;
}

export type ShardValidation<T> = { ok: true; value: T } | ShardValidationFailure;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;

const isIso8601 = (value: unknown): value is string =>
  typeof value === 'string' && ISO_8601_PATTERN.test(value) && !Number.isNaN(Date.parse(value));

const isPositiveInt = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1;

const isNonNegativeInt = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0;

const fail = (code: string, message: string): ShardValidationFailure => ({
  ok: false,
  code,
  message,
});

export function isValidSuburbShardKey(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= 128 &&
    SUBURB_SHARD_KEY_PATTERN.test(value)
  );
}

export function isValidShardChecksum(value: unknown): value is string {
  return typeof value === 'string' && SHA256_HEX_PATTERN.test(value) && !/^0+$/.test(value);
}

function validatePayloadUrl(value: unknown): ShardValidation<string | null> {
  if (value === undefined || value === null) return { ok: true, value: null };
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_PAYLOAD_URL_LENGTH) {
    return fail('INVALID_PAYLOAD_URL', 'payloadUrl must be a non-empty relative path or https URL.');
  }
  if (value.startsWith('/')) {
    if (value.includes('..') || value.includes('?') || value.includes('#')) {
      return fail('INVALID_PAYLOAD_URL', 'Relative payloadUrl must not contain traversal, query string, or fragment.');
    }
    return { ok: true, value };
  }
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return fail('INVALID_PAYLOAD_URL', 'payloadUrl must be a valid https URL or relative path.');
  }
  if (parsed.protocol !== 'https:') {
    return fail('INVALID_PAYLOAD_URL', 'Absolute payloadUrl must use https.');
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    return fail('CREDENTIALS_IN_URL', 'payloadUrl must not contain credentials, query strings, or fragments.');
  }
  return { ok: true, value: parsed.toString() };
}

export function parseSuburbShardManifestEntry(
  input: unknown
): ShardValidation<SuburbShardManifestEntry> {
  if (!isRecord(input)) {
    return fail('INVALID_SHARD_ENTRY', 'Shard manifest entry must be an object.');
  }
  if (!isValidSuburbShardKey(input.shardKey)) {
    return fail('INVALID_SHARD_KEY', 'shardKey must match suburb:<slug> (lowercase alphanumeric and hyphens).');
  }
  if (!isNonEmptyString(input.suburb)) {
    return fail('INVALID_SUBURB', 'suburb must be a non-empty string.');
  }
  if (!isPositiveInt(input.version)) {
    return fail('INVALID_VERSION', 'version must be a positive integer.');
  }
  if (!isNonNegativeInt(input.recordCount)) {
    return fail('INVALID_RECORD_COUNT', 'recordCount must be a non-negative integer.');
  }
  if (!isIso8601(input.updatedAt)) {
    return fail('INVALID_UPDATED_AT', 'updatedAt must be a valid ISO-8601 timestamp.');
  }
  if (!isNonEmptyString(input.sourceLicense)) {
    return fail('INVALID_SOURCE_LICENSE', 'sourceLicense must be a non-empty string.');
  }
  if (!isValidShardChecksum(input.checksum)) {
    return fail('INVALID_CHECKSUM', 'checksum must be a non-zero 64-character lowercase hex SHA-256 digest.');
  }
  const urlCheck = validatePayloadUrl(input.payloadUrl);
  if (urlCheck.ok === false) return urlCheck;

  let estimatedBytes: number | undefined;
  if (input.estimatedBytes !== undefined) {
    if (!isNonNegativeInt(input.estimatedBytes)) {
      return fail('INVALID_ESTIMATED_BYTES', 'estimatedBytes must be a non-negative integer.');
    }
    estimatedBytes = input.estimatedBytes;
  }

  return {
    ok: true,
    value: {
      shardKey: input.shardKey,
      suburb: input.suburb.trim(),
      version: input.version,
      recordCount: input.recordCount,
      updatedAt: input.updatedAt,
      sourceLicense: input.sourceLicense.trim(),
      checksum: input.checksum,
      ...(urlCheck.value ? { payloadUrl: urlCheck.value } : {}),
      ...(estimatedBytes !== undefined ? { estimatedBytes } : {}),
      attribution: isNonEmptyString(input.attribution)
        ? input.attribution.trim()
        : COCT_CADASTRE_ATTRIBUTION,
      cachePolicy: isNonEmptyString(input.cachePolicy)
        ? input.cachePolicy.trim()
        : COCT_CADASTRE_CACHE_POLICY,
    },
  };
}

export function parseSuburbShardManifest(input: unknown): ShardValidation<SuburbShardManifest> {
  if (!isRecord(input)) {
    return fail('INVALID_MANIFEST', 'Suburb shard manifest must be an object.');
  }
  if (input.schemaVersion !== '1.0.0') {
    return fail('UNSUPPORTED_SCHEMA_VERSION', 'Manifest schemaVersion must be "1.0.0".');
  }
  if (!isIso8601(input.generatedAt)) {
    return fail('INVALID_GENERATED_AT', 'Manifest generatedAt must be a valid ISO-8601 timestamp.');
  }
  if (!isNonEmptyString(input.sourceProvider)) {
    return fail('INVALID_SOURCE_PROVIDER', 'Manifest sourceProvider is required.');
  }
  if (!isNonEmptyString(input.sourceLicense)) {
    return fail('INVALID_SOURCE_LICENSE', 'Manifest sourceLicense is required.');
  }
  if (!isNonEmptyString(input.attribution)) {
    return fail('INVALID_ATTRIBUTION', 'Manifest attribution is required.');
  }
  if (!isNonEmptyString(input.cachePolicy)) {
    return fail('INVALID_CACHE_POLICY', 'Manifest cachePolicy is required.');
  }
  if (typeof input.commercialClearanceApproved !== 'boolean') {
    return fail('INVALID_CLEARANCE_FLAG', 'Manifest commercialClearanceApproved must be a boolean.');
  }
  if (input.hel48GateMode !== 'mode_a_research_only' && input.hel48GateMode !== 'mode_b_approved') {
    return fail('INVALID_HEL48_GATE_MODE', 'Manifest hel48GateMode must be mode_a_research_only or mode_b_approved.');
  }
  if (!Array.isArray(input.shards)) {
    return fail('INVALID_SHARDS', 'Manifest shards must be an array.');
  }

  const parsedShards: SuburbShardManifestEntry[] = [];
  const seenKeys = new Set<string>();
  for (const rawEntry of input.shards) {
    const parsedEntry = parseSuburbShardManifestEntry(rawEntry);
    if (parsedEntry.ok === false) return parsedEntry;
    if (seenKeys.has(parsedEntry.value.shardKey)) {
      return fail('DUPLICATE_SHARD_KEY', `Duplicate shardKey "${parsedEntry.value.shardKey}" in manifest.`);
    }
    seenKeys.add(parsedEntry.value.shardKey);
    parsedShards.push(parsedEntry.value);
  }

  return {
    ok: true,
    value: {
      schemaVersion: '1.0.0',
      generatedAt: input.generatedAt,
      sourceProvider: input.sourceProvider.trim(),
      sourceLicense: input.sourceLicense.trim(),
      attribution: input.attribution.trim(),
      cachePolicy: input.cachePolicy.trim(),
      commercialClearanceApproved: input.commercialClearanceApproved,
      hel48GateMode: input.hel48GateMode,
      shards: parsedShards,
    },
  };
}

export function parseSuburbShardPayload(input: unknown): ShardValidation<SuburbShardPayload> {
  if (!isRecord(input)) {
    return fail('INVALID_PAYLOAD', 'Suburb shard payload must be an object.');
  }
  const entryCheck = parseSuburbShardManifestEntry(input);
  if (entryCheck.ok === false) return entryCheck;

  if (!Array.isArray(input.records)) {
    return fail('INVALID_RECORDS', 'Suburb shard payload records must be an array.');
  }

  const records = input.records as SuburbShardRecordInput[];
  if (entryCheck.value.recordCount !== records.length) {
    return fail(
      'RECORD_COUNT_MISMATCH',
      `Payload recordCount (${entryCheck.value.recordCount}) does not match records.length (${records.length}).`
    );
  }

  return {
    ok: true,
    value: {
      shardKey: entryCheck.value.shardKey,
      suburb: entryCheck.value.suburb,
      version: entryCheck.value.version,
      recordCount: entryCheck.value.recordCount,
      updatedAt: entryCheck.value.updatedAt,
      sourceLicense: entryCheck.value.sourceLicense,
      checksum: entryCheck.value.checksum,
      attribution: entryCheck.value.attribution,
      cachePolicy: entryCheck.value.cachePolicy,
      records,
    },
  };
}
