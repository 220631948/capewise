/**
 * ============================================================
 * FILE: functions/src/spatialMonitoringStateContract.ts
 * PURPOSE:
 *   Canonical, dependency-light state contract shared between Cloud Functions
 *   (`functions/src/spatialMonitoringAgent.ts`) and the Express server
 *   (`src/server/services/watchlistMonitorService.ts`) for unified spatial
 *   watchlist monitoring.
 *
 * RESPONSIBILITIES:
 *   - Define the canonical Firestore collection (`watchlist_monitor_snapshots`)
 *     and per-watchlist, per-register document ID (`{watchlistId}__{register}`)
 *   - Compute full 64-char lowercase SHA-256 hashes with deterministic key order
 *   - Generate deterministic `match_logs` document IDs from
 *     `(watchlistId, sourceRegister, erfNumber, changeHash)` so retries and
 *     concurrent runs are strictly idempotent
 *   - Prune stale record keys and enforce strict entry and byte-size caps well
 *     below Firestore's 1 MiB document limit
 *   - Provide read-fallback migration helpers for legacy `watchlist_monitor_state`
 *     documents and legacy v1 `records` blobs without emitting duplicate alerts
 *
 * ARCHITECTURE ROLE:
 *   Pure TypeScript contract inside `functions/src/` (only `node:crypto`) so
 *   `functions/tsconfig.json` compiles it cleanly into `functions/lib/` while
 *   the root Express server imports the exact same contract at build/runtime.
 *
 * KEY ELEMENTS:
 *   - MONITOR_SNAPSHOTS_COLLECTION, LEGACY_MONITOR_STATE_COLLECTION
 *   - MONITOR_SNAPSHOT_SCHEMA_VERSION, MAX_SNAPSHOT_RECORD_HASHES, MAX_SNAPSHOT_META_BYTES
 *   - UnifiedMonitorSnapshotDoc, LegacyWatchlistMonitorStateDoc, SnapshotRecordMeta
 *   - buildSnapshotId, computeCanonicalSha256Hex, buildDeterministicMatchLogId
 *   - pruneAndCapSnapshotState, extractLegacyHashesForRegister, normalizeSnapshotDoc
 *
 * DEPENDENCIES:
 *   - node:crypto (createHash)
 *
 * DATA FLOW:
 *   Input:  Normalized register records/hashes, legacy state/snapshot documents
 *   Output: Compact, pruned, bounded `UnifiedMonitorSnapshotDoc` payloads and
 *           deterministic 64-char hashes / `match_logs` document IDs
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created unified spatial monitoring state contract to
 *     consolidate Cloud Functions and Express monitoring engines.
 *
 * AI AGENT NOTES:
 *   - Keep this module free of `firebase-admin`, `firebase-functions`, and
 *     cross-root `src/` imports so both CommonJS (`functions/`) and ESM
 *     (root server) builds stay clean.
 * ============================================================
 */

import { createHash } from 'node:crypto';

export const MONITOR_SNAPSHOTS_COLLECTION = 'watchlist_monitor_snapshots';
export const LEGACY_MONITOR_STATE_COLLECTION = 'watchlist_monitor_state';
export const MONITOR_SNAPSHOT_SCHEMA_VERSION = 2;

/**
 * Hard cap on record hashes per `{watchlistId}__{register}` snapshot document.
 * 500 entries * ~100 bytes/entry = ~50 KiB, well below Firestore's 1 MiB limit.
 */
export const MAX_SNAPSHOT_RECORD_HASHES = 500;

/**
 * Maximum serialized byte budget for optional `recordMeta` field previews.
 * If exceeded, `recordMeta` is omitted while preserving full `recordHashes`.
 */
export const MAX_SNAPSHOT_META_BYTES = 256 * 1024;
export const MAX_META_FIELD_LENGTH = 96;
export const MAX_META_FIELDS_PER_RECORD = 8;

export type SnapshotScalarValue = string | number | null;
export type SnapshotRecordMeta = Record<string, SnapshotScalarValue>;

export interface UnifiedMonitorSnapshotDoc {
  schemaVersion?: number;
  watchlistId: string;
  ownerUid: string;
  tenantId?: string;
  register: string;
  recordHashes: Record<string, string>;
  recordMeta?: Record<string, SnapshotRecordMeta>;
  recordCount?: number;
  truncated?: boolean;
  lastRunAt: string;
  lastSuccessAt?: string;
  lastError?: string | null;
  status: 'ok' | 'error';
}

export interface LegacyWatchlistMonitorStateDoc {
  watchlistId: string;
  ownerUid?: string;
  lastCheckedAt?: string;
  recordHashes: Record<string, string>;
}

export interface LegacySnapshotRecordBlob {
  recordKey?: string;
  erfNumber?: string;
  allotmentArea?: string;
  fields?: Record<string, SnapshotScalarValue>;
}

export interface PrunedSnapshotState {
  recordHashes: Record<string, string>;
  recordMeta?: Record<string, SnapshotRecordMeta>;
  recordCount: number;
  truncated: boolean;
}

export function buildSnapshotId(watchlistId: string, register: string): string {
  const safeWatchlistId = watchlistId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const safeRegister = register.replace(/[^a-zA-Z0-9_-]/g, '_');
  return `${safeWatchlistId}__${safeRegister}`;
}

function canonicalizeValue(value: unknown): unknown {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeValue(item));
  }
  const obj = value as Record<string, unknown>;
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(obj).sort()) {
    const val = obj[key];
    if (val !== undefined) {
      sorted[key] = canonicalizeValue(val);
    }
  }
  return sorted;
}

/**
 * Computes a canonical 64-character lowercase SHA-256 hex digest.
 * Object keys are sorted recursively so semantically identical payloads produce
 * identical hashes across Cloud Functions and Express.
 */
export function computeCanonicalSha256Hex(payload: unknown): string {
  return createHash('sha256')
    .update(JSON.stringify(canonicalizeValue(payload)))
    .digest('hex');
}

/**
 * Computes a deterministic, Firestore-safe `match_logs` document ID from
 * `(watchlistId, sourceRegister, erfNumber, changeHash)` so retries and
 * overlapping on-demand/scheduled runs are strictly idempotent.
 */
export function buildDeterministicMatchLogId(params: {
  watchlistId: string;
  sourceRegister: string;
  erfNumber: string;
  changeHash: string;
}): string {
  const digest = createHash('sha256')
    .update(
      JSON.stringify([
        params.watchlistId.trim(),
        params.sourceRegister.trim(),
        params.erfNumber.trim(),
        params.changeHash.trim(),
      ]),
    )
    .digest('hex')
    .slice(0, 40);
  return `ml_${digest}`;
}

export function compactRecordMeta(
  fields: Record<string, SnapshotScalarValue> | undefined,
): SnapshotRecordMeta {
  if (!fields || typeof fields !== 'object') {
    return {};
  }
  const compact: SnapshotRecordMeta = {};
  const keys = Object.keys(fields).sort().slice(0, MAX_META_FIELDS_PER_RECORD);
  for (const key of keys) {
    const val = fields[key];
    if (typeof val === 'string') {
      compact[key] =
        val.length > MAX_META_FIELD_LENGTH ? `${val.slice(0, MAX_META_FIELD_LENGTH)}…` : val;
    } else if (typeof val === 'number' && Number.isFinite(val)) {
      compact[key] = val;
    } else {
      compact[key] = null;
    }
  }
  return compact;
}

/**
 * Prunes stale keys (retaining only the keys from the latest successful poll),
 * caps entries at `maxEntries` (default 500), and enforces `maxMetaBytes`
 * (default 256 KiB) so snapshot documents stay well below Firestore's 1 MiB limit.
 */
export function pruneAndCapSnapshotState(
  recordHashes: Record<string, string>,
  recordMeta?: Record<string, SnapshotRecordMeta>,
  maxEntries = MAX_SNAPSHOT_RECORD_HASHES,
  maxMetaBytes = MAX_SNAPSHOT_META_BYTES,
): PrunedSnapshotState {
  const effectiveCap = Math.max(1, Math.min(maxEntries, MAX_SNAPSHOT_RECORD_HASHES));
  const sortedKeys = Object.keys(recordHashes).sort();
  const truncated = sortedKeys.length > effectiveCap;
  const keptKeys = truncated ? sortedKeys.slice(0, effectiveCap) : sortedKeys;

  const prunedHashes: Record<string, string> = {};
  const prunedMeta: Record<string, SnapshotRecordMeta> = {};
  let hasMeta = false;

  for (const key of keptKeys) {
    const hash = recordHashes[key];
    if (typeof hash !== 'string' || hash.length === 0) {
      continue;
    }
    prunedHashes[key] = hash;
    if (recordMeta && recordMeta[key]) {
      prunedMeta[key] = compactRecordMeta(recordMeta[key]);
      hasMeta = true;
    }
  }

  const recordCount = Object.keys(prunedHashes).length;
  if (!hasMeta) {
    return {
      recordHashes: prunedHashes,
      recordCount,
      truncated,
    };
  }

  const metaBytes = Buffer.byteLength(JSON.stringify(prunedMeta), 'utf8');
  if (metaBytes > maxMetaBytes) {
    return {
      recordHashes: prunedHashes,
      recordCount,
      truncated,
    };
  }

  return {
    recordHashes: prunedHashes,
    recordMeta: prunedMeta,
    recordCount,
    truncated,
  };
}

/**
 * Extracts legacy `watchlist_monitor_state/{watchlistId}` hashes matching a
 * given register during the read-fallback migration window.
 */
export function extractLegacyHashesForRegister(
  legacyState: LegacyWatchlistMonitorStateDoc | null | undefined,
  register: string,
): Record<string, string> {
  if (!legacyState?.recordHashes || typeof legacyState.recordHashes !== 'object') {
    return {};
  }

  const prefixesByRegister: Record<string, string[]> = {
    building_plans: ['building_plans:', 'bp:'],
    zoning: ['zoning:'],
    coct_property_zoning: ['coct_property_zoning:', 'zoning:', 'parcel:'],
    hpoz_gazette: ['hpoz_gazette:', 'hpoz:'],
    erf_valuations: ['erf_valuations:', 'erf:'],
  };
  const prefixes = prefixesByRegister[register] ?? [`${register}:`];
  const matched: Record<string, string> = {};

  for (const [key, hash] of Object.entries(legacyState.recordHashes)) {
    if (typeof hash !== 'string' || hash.length === 0) {
      continue;
    }
    if (prefixes.some((prefix) => key.startsWith(prefix))) {
      matched[key] = hash;
    }
  }

  return matched;
}

/**
 * Computes the canonical 64-char SHA-256 record hash for a normalized register
 * record (used by both v2 snapshots and v1 `records` blob migration).
 */
export function computeNormalizedRecordHash(record: {
  recordKey: string;
  erfNumber: string;
  allotmentArea: string;
  fields: Record<string, SnapshotScalarValue>;
}): string {
  return computeCanonicalSha256Hex({
    recordKey: record.recordKey,
    erfNumber: record.erfNumber,
    allotmentArea: record.allotmentArea,
    fields: record.fields,
  });
}

/**
 * Normalizes a raw snapshot document (v2 `recordHashes`, legacy v1 `records`
 * blob, or legacy `watchlist_monitor_state` fallback) into a compact v2
 * `UnifiedMonitorSnapshotDoc`.
 */
export function normalizeSnapshotDoc(
  rawDoc: Record<string, unknown> | null | undefined,
  register: string,
  legacyState?: LegacyWatchlistMonitorStateDoc | null,
): UnifiedMonitorSnapshotDoc | null {
  if (rawDoc && typeof rawDoc === 'object') {
    const existingHashes =
      rawDoc.recordHashes && typeof rawDoc.recordHashes === 'object'
        ? (rawDoc.recordHashes as Record<string, string>)
        : null;
    const existingMeta =
      rawDoc.recordMeta && typeof rawDoc.recordMeta === 'object'
        ? (rawDoc.recordMeta as Record<string, SnapshotRecordMeta>)
        : undefined;

    if (existingHashes) {
      const pruned = pruneAndCapSnapshotState(existingHashes, existingMeta);
      const doc: UnifiedMonitorSnapshotDoc = {
        schemaVersion:
          typeof rawDoc.schemaVersion === 'number'
            ? rawDoc.schemaVersion
            : MONITOR_SNAPSHOT_SCHEMA_VERSION,
        watchlistId: typeof rawDoc.watchlistId === 'string' ? rawDoc.watchlistId : '',
        ownerUid: typeof rawDoc.ownerUid === 'string' ? rawDoc.ownerUid : '',
        register: typeof rawDoc.register === 'string' ? rawDoc.register : register,
        recordHashes: pruned.recordHashes,
        recordCount: pruned.recordCount,
        lastRunAt: typeof rawDoc.lastRunAt === 'string' ? rawDoc.lastRunAt : '',
        status: rawDoc.status === 'error' ? 'error' : 'ok',
      };
      if (typeof rawDoc.tenantId === 'string' && rawDoc.tenantId.trim()) {
        doc.tenantId = rawDoc.tenantId.trim();
      }
      if (pruned.recordMeta) {
        doc.recordMeta = pruned.recordMeta;
      }
      if (pruned.truncated) {
        doc.truncated = true;
      }
      if (typeof rawDoc.lastSuccessAt === 'string' && rawDoc.lastSuccessAt) {
        doc.lastSuccessAt = rawDoc.lastSuccessAt;
      }
      if (typeof rawDoc.lastError === 'string') {
        doc.lastError = rawDoc.lastError;
      } else if (rawDoc.lastError === null) {
        doc.lastError = null;
      }
      return doc;
    }

    // Legacy v1 `watchlist_monitor_snapshots` document with full `records` blobs
    if (rawDoc.records && typeof rawDoc.records === 'object') {
      const legacyRecords = rawDoc.records as Record<string, LegacySnapshotRecordBlob>;
      const migratedHashes: Record<string, string> = {};
      const migratedMeta: Record<string, SnapshotRecordMeta> = {};

      for (const [key, rec] of Object.entries(legacyRecords)) {
        if (!rec || typeof rec !== 'object') continue;
        const fields = rec.fields && typeof rec.fields === 'object' ? rec.fields : {};
        migratedHashes[key] = computeNormalizedRecordHash({
          recordKey: typeof rec.recordKey === 'string' ? rec.recordKey : key,
          erfNumber: typeof rec.erfNumber === 'string' ? rec.erfNumber : 'Unknown',
          allotmentArea: typeof rec.allotmentArea === 'string' ? rec.allotmentArea : 'Cape Town',
          fields,
        });
        migratedMeta[key] = compactRecordMeta(fields);
      }

      const pruned = pruneAndCapSnapshotState(migratedHashes, migratedMeta);
      const doc: UnifiedMonitorSnapshotDoc = {
        schemaVersion: MONITOR_SNAPSHOT_SCHEMA_VERSION,
        watchlistId: typeof rawDoc.watchlistId === 'string' ? rawDoc.watchlistId : '',
        ownerUid: typeof rawDoc.ownerUid === 'string' ? rawDoc.ownerUid : '',
        register: typeof rawDoc.register === 'string' ? rawDoc.register : register,
        recordHashes: pruned.recordHashes,
        recordCount: pruned.recordCount,
        lastRunAt: typeof rawDoc.lastRunAt === 'string' ? rawDoc.lastRunAt : '',
        status: rawDoc.status === 'error' ? 'error' : 'ok',
      };
      if (typeof rawDoc.tenantId === 'string' && rawDoc.tenantId.trim()) {
        doc.tenantId = rawDoc.tenantId.trim();
      }
      if (pruned.recordMeta) {
        doc.recordMeta = pruned.recordMeta;
      }
      if (pruned.truncated) {
        doc.truncated = true;
      }
      if (typeof rawDoc.lastSuccessAt === 'string' && rawDoc.lastSuccessAt) {
        doc.lastSuccessAt = rawDoc.lastSuccessAt;
      }
      if (typeof rawDoc.lastError === 'string') {
        doc.lastError = rawDoc.lastError;
      } else if (rawDoc.lastError === null) {
        doc.lastError = null;
      }
      return doc;
    }
  }

  // Fallback to legacy `watchlist_monitor_state/{watchlistId}` during migration window
  if (legacyState) {
    const legacyHashes = extractLegacyHashesForRegister(legacyState, register);
    if (Object.keys(legacyHashes).length > 0) {
      const pruned = pruneAndCapSnapshotState(legacyHashes);
      const doc: UnifiedMonitorSnapshotDoc = {
        schemaVersion: MONITOR_SNAPSHOT_SCHEMA_VERSION,
        watchlistId: legacyState.watchlistId,
        ownerUid: legacyState.ownerUid ?? '',
        register,
        recordHashes: pruned.recordHashes,
        recordCount: pruned.recordCount,
        lastRunAt: legacyState.lastCheckedAt ?? '',
        status: 'ok',
      };
      if (legacyState.lastCheckedAt) {
        doc.lastSuccessAt = legacyState.lastCheckedAt;
      }
      if (pruned.truncated) {
        doc.truncated = true;
      }
      return doc;
    }
  }

  return null;
}
