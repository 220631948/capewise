/**
 * ============================================================
 * FILE: src/server/routes/dossierVerificationLedger.ts
 * PURPOSE:
 *   Bounded LRU + timestamped TTL verification ledger with O(1) secondary
 *   indexes by lowercase shortCode and 8-character hex prefix, plus Firestore
 *   ReportSealStore fallback helper for GET /api/planning/dossier/verify/:sha256.
 *
 * RESPONSIBILITIES:
 *   - Cap in-memory dossier verification retention with LRU and TTL eviction
 *   - Index records in O(1) by exact digest, 8-char hex prefix bucket, and lowercase shortCode
 *   - Clean up all secondary index entries on overwrite, delete, TTL expiration, or LRU eviction
 *   - Resolve dossier verification lookups via bounded cache first, then Firestore ReportSealStore
 *
 * ARCHITECTURE ROLE:
 *   Shared backend cache and lookup helper consumed by server.ts and
 *   src/server/routes/planningDossierRoutes.ts. Follows the BoundedTtlLruCache
 *   pattern in src/server/tiles/propertyTileService.ts without setTimeout leaks.
 *
 * KEY ELEMENTS:
 *   - VerificationLedgerRecord, VerificationLedgerWritable, DossierLedgerStats
 *   - DossierVerificationLedger
 *   - reportSealRecordToLedgerRecord
 *   - resolveDossierVerificationRecord
 *
 * DEPENDENCIES:
 *   - ../../services/reports/ReportSealStore.ts
 *   - ../../services/reports/ReportSealEngine.ts
 *   - ../../services/reports/types.ts
 *
 * DATA FLOW:
 *   Input: Dossier SHA-256 digests, prefixes, short codes, and generated ledger records.
 *   Output: Bounded in-memory records or Firestore-hydrated VerificationLedgerRecord matches.
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Created to replace unbounded DOSSIER_VERIFICATION_LEDGER Map and
 *     synchronous O(N) linear scans in server.ts, and add Firestore fallback on
 *     GET /api/planning/dossier/verify/:sha256.
 *
 * AI AGENT NOTES:
 *   - Multiple digests sharing an 8-char prefix are stored in a per-prefix Set;
 *     prefix lookups must verify candidateKey.startsWith(normalizedPrefix).
 *   - Prefix fallback via ReportSealStore.getSealByShortCode must verify
 *     record.id.toLowerCase().startsWith(digest) and parse canonicalJson safely.
 * ============================================================
 */

import { ReportSealStore, type ReportSealStoreDeps } from '../../services/reports/ReportSealStore.ts';
import { deriveShortCode } from '../../services/reports/ReportSealEngine.ts';
import type { ReportSealRecord } from '../../services/reports/types.ts';

export const DEFAULT_DOSSIER_LEDGER_MAX_ENTRIES = 1000;
export const DEFAULT_DOSSIER_LEDGER_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const PREFIX_INDEX_LENGTH = 8;

export interface VerificationLedgerRecord {
  dossierId: string;
  sha256Digest: string;
  canonicalPayload: string;
  metadata: any;
  createdAt: string;
  tenantId: string;
}

/**
 * Minimal write-only ledger contract accepted by planningDossierRoutes.ts.
 * Both Map<string, any> and DossierVerificationLedger satisfy this interface.
 */
export interface VerificationLedgerWritable {
  set(key: string, value: any): unknown;
}

export interface DossierLedgerStats {
  hits: number;
  misses: number;
  evictions: number;
  size: number;
  prefixIndexSize: number;
  shortCodeIndexSize: number;
}

interface LedgerEntry {
  value: VerificationLedgerRecord;
  expiresAt: number;
  prefixKey: string | null;
  shortCodeKeys: string[];
}

function normalizeKey(raw: string): string {
  return String(raw || '').toLowerCase().trim();
}

function extractPrefixKey(normalizedKey: string): string | null {
  if (normalizedKey.length < PREFIX_INDEX_LENGTH) {
    return null;
  }
  return normalizedKey.slice(0, PREFIX_INDEX_LENGTH);
}

function extractShortCodeKeys(normalizedKey: string, record: VerificationLedgerRecord): string[] {
  const keys = new Set<string>();
  const explicit = record?.metadata?.shortCode;
  if (typeof explicit === 'string' && explicit.trim().length > 0) {
    keys.add(explicit.toLowerCase().trim());
  }
  if (normalizedKey.length >= PREFIX_INDEX_LENGTH && /^[0-9a-f]{8}/.test(normalizedKey)) {
    keys.add(deriveShortCode(normalizedKey).toLowerCase());
  }
  return Array.from(keys);
}

/**
 * Bounded LRU + timestamped TTL verification ledger with O(1) secondary indexes
 * by 8-character hex prefix and lowercase shortCode.
 */
export class DossierVerificationLedger implements VerificationLedgerWritable {
  private readonly maxEntries: number;
  private readonly ttlMs: number;
  private readonly now: () => number;
  private readonly store = new Map<string, LedgerEntry>();
  private readonly prefixIndex = new Map<string, Set<string>>();
  private readonly shortCodeIndex = new Map<string, Set<string>>();
  private hits = 0;
  private misses = 0;
  private evictions = 0;

  constructor(
    maxEntries: number = DEFAULT_DOSSIER_LEDGER_MAX_ENTRIES,
    ttlMs: number = DEFAULT_DOSSIER_LEDGER_TTL_MS,
    now: () => number = () => Date.now()
  ) {
    this.maxEntries = Math.max(1, maxEntries);
    this.ttlMs = Math.max(1, ttlMs);
    this.now = now;
  }

  private addToIndex(index: Map<string, Set<string>>, indexKey: string, primaryKey: string): void {
    let bucket = index.get(indexKey);
    if (!bucket) {
      bucket = new Set<string>();
      index.set(indexKey, bucket);
    }
    bucket.add(primaryKey);
  }

  private removeFromIndex(index: Map<string, Set<string>>, indexKey: string, primaryKey: string): void {
    const bucket = index.get(indexKey);
    if (!bucket) return;
    bucket.delete(primaryKey);
    if (bucket.size === 0) {
      index.delete(indexKey);
    }
  }

  private removeEntry(primaryKey: string, countEviction: boolean): boolean {
    const existing = this.store.get(primaryKey);
    if (!existing) return false;

    this.store.delete(primaryKey);
    if (existing.prefixKey !== null) {
      this.removeFromIndex(this.prefixIndex, existing.prefixKey, primaryKey);
    }
    for (const shortCodeKey of existing.shortCodeKeys) {
      this.removeFromIndex(this.shortCodeIndex, shortCodeKey, primaryKey);
    }
    if (countEviction) {
      this.evictions += 1;
    }
    return true;
  }

  private readLiveEntry(primaryKey: string, refreshLru: boolean): LedgerEntry | undefined {
    const entry = this.store.get(primaryKey);
    if (!entry) return undefined;

    if (this.now() >= entry.expiresAt) {
      this.removeEntry(primaryKey, true);
      return undefined;
    }

    if (refreshLru) {
      this.store.delete(primaryKey);
      this.store.set(primaryKey, entry);
    }
    return entry;
  }

  set(key: string, value: VerificationLedgerRecord): this {
    const normalizedKey = normalizeKey(key);
    if (!normalizedKey) return this;

    if (this.store.has(normalizedKey)) {
      this.removeEntry(normalizedKey, false);
    } else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.removeEntry(oldestKey, true);
      }
    }

    const prefixKey = extractPrefixKey(normalizedKey);
    const shortCodeKeys = extractShortCodeKeys(normalizedKey, value);

    const entry: LedgerEntry = {
      value,
      expiresAt: this.now() + this.ttlMs,
      prefixKey,
      shortCodeKeys,
    };

    this.store.set(normalizedKey, entry);
    if (prefixKey !== null) {
      this.addToIndex(this.prefixIndex, prefixKey, normalizedKey);
    }
    for (const shortCodeKey of shortCodeKeys) {
      this.addToIndex(this.shortCodeIndex, shortCodeKey, normalizedKey);
    }

    return this;
  }

  get(key: string): VerificationLedgerRecord | undefined {
    const normalizedKey = normalizeKey(key);
    if (!normalizedKey) {
      this.misses += 1;
      return undefined;
    }

    const entry = this.readLiveEntry(normalizedKey, true);
    if (!entry) {
      this.misses += 1;
      return undefined;
    }

    this.hits += 1;
    return entry.value;
  }

  has(key: string): boolean {
    const normalizedKey = normalizeKey(key);
    if (!normalizedKey) return false;
    return this.readLiveEntry(normalizedKey, false) !== undefined;
  }

  delete(key: string): boolean {
    const normalizedKey = normalizeKey(key);
    if (!normalizedKey) return false;
    return this.removeEntry(normalizedKey, false);
  }

  clear(): void {
    this.store.clear();
    this.prefixIndex.clear();
    this.shortCodeIndex.clear();
  }

  /**
   * O(1) lookup by exact SHA-256 digest or >=8-character hex prefix.
   */
  findByDigestOrPrefix(digestOrPrefix: string): VerificationLedgerRecord | undefined {
    const clean = normalizeKey(digestOrPrefix);
    if (!clean) {
      this.misses += 1;
      return undefined;
    }

    const exact = this.readLiveEntry(clean, true);
    if (exact) {
      this.hits += 1;
      return exact.value;
    }

    if (clean.length >= PREFIX_INDEX_LENGTH) {
      const bucket = this.prefixIndex.get(clean.slice(0, PREFIX_INDEX_LENGTH));
      if (bucket) {
        for (const candidateKey of Array.from(bucket)) {
          const entry = this.readLiveEntry(candidateKey, false);
          if (!entry) {
            continue;
          }
          if (candidateKey.startsWith(clean)) {
            this.store.delete(candidateKey);
            this.store.set(candidateKey, entry);
            this.hits += 1;
            return entry.value;
          }
        }
      }
    }

    this.misses += 1;
    return undefined;
  }

  /**
   * O(1) lookup by exact SHA-256 digest, lowercase shortCode, or >=8-character hex prefix.
   */
  findByIdOrShortCode(query: string): VerificationLedgerRecord | undefined {
    const clean = normalizeKey(query);
    if (!clean) {
      this.misses += 1;
      return undefined;
    }

    const exact = this.readLiveEntry(clean, true);
    if (exact) {
      this.hits += 1;
      return exact.value;
    }

    const shortCodeBucket = this.shortCodeIndex.get(clean);
    if (shortCodeBucket) {
      for (const candidateKey of Array.from(shortCodeBucket)) {
        const entry = this.readLiveEntry(candidateKey, true);
        if (entry) {
          this.hits += 1;
          return entry.value;
        }
      }
    }

    if (clean.length >= PREFIX_INDEX_LENGTH) {
      const prefixBucket = this.prefixIndex.get(clean.slice(0, PREFIX_INDEX_LENGTH));
      if (prefixBucket) {
        for (const candidateKey of Array.from(prefixBucket)) {
          const entry = this.readLiveEntry(candidateKey, false);
          if (!entry) {
            continue;
          }
          if (candidateKey.startsWith(clean)) {
            this.store.delete(candidateKey);
            this.store.set(candidateKey, entry);
            this.hits += 1;
            return entry.value;
          }
        }
      }
    }

    this.misses += 1;
    return undefined;
  }

  get size(): number {
    return this.store.size;
  }

  getStats(): DossierLedgerStats {
    return {
      hits: this.hits,
      misses: this.misses,
      evictions: this.evictions,
      size: this.store.size,
      prefixIndexSize: this.prefixIndex.size,
      shortCodeIndexSize: this.shortCodeIndex.size,
    };
  }
}

/**
 * Converts a Firestore ReportSealRecord into a VerificationLedgerRecord,
 * safely parsing record.canonicalJson with a structured fallback on malformed JSON.
 */
export function reportSealRecordToLedgerRecord(record: ReportSealRecord): VerificationLedgerRecord {
  let parsedMetadata: Record<string, any> | null = null;
  if (typeof record.canonicalJson === 'string' && record.canonicalJson.trim().length > 0) {
    try {
      const parsed = JSON.parse(record.canonicalJson);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        parsedMetadata = parsed as Record<string, any>;
      }
    } catch {
      parsedMetadata = null;
    }
  }

  const fallbackMetadata: Record<string, any> = {
    dossierId: record.id,
    erfNumber: record.erfNumber,
    suburb: record.allotmentArea,
    zoningCode: record.zoningCode,
    valuationZar: record.valuationZar,
    monthlyRatesZar: record.monthlyRatesZar,
    coordinates: record.coordinates,
    tenantId: record.tenantId,
    timestamp: record.generatedAt,
    shortCode: record.shortCode,
  };

  const metadata = parsedMetadata ?? fallbackMetadata;
  const dossierId =
    typeof parsedMetadata?.dossierId === 'string' && parsedMetadata.dossierId.trim().length > 0
      ? parsedMetadata.dossierId
      : record.id;

  return {
    dossierId,
    sha256Digest: record.id.toLowerCase(),
    canonicalPayload: record.canonicalJson || '',
    metadata,
    createdAt: record.generatedAt,
    tenantId: record.tenantId,
  };
}

export interface ResolveDossierVerificationDeps {
  ledger: DossierVerificationLedger;
  getDb: () => ReportSealStoreDeps['db'] | undefined | null;
}

export const MIN_PLANNING_VERIFY_HEX_PREFIX_LENGTH = 16;
const FULL_SHORT_CODE_PATTERN = /^cw-[0-9a-z]{8}$/;
const HEX_PREFIX_OR_DIGEST_PATTERN = /^[0-9a-f]{16,64}$/;

/**
 * Validates identifiers for public GET /api/planning/dossier/verify/:sha256.
 * Requires either at least 16 hexadecimal characters (up to a full 64-char
 * SHA-256 digest) OR a full CW-XXXXXXXX short code. Rejects 8-char hex prefixes.
 */
export function isValidPlanningVerifyIdentifier(raw: string): boolean {
  const clean = normalizeKey(raw);
  if (!clean) return false;
  return HEX_PREFIX_OR_DIGEST_PATTERN.test(clean) || FULL_SHORT_CODE_PATTERN.test(clean);
}

/**
 * Allowlists public property and attestation fields for GET /api/planning/dossier/verify/:sha256,
 * redacting internal tenantId, user UIDs, owner PII, and any non-public metadata per
 * src/services/reports/types.ts.
 */
export function sanitizePlanningDossierVerificationMetadata(
  metadata: unknown
): Record<string, unknown> {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    return {};
  }
  const src = metadata as Record<string, unknown>;
  const sanitized: Record<string, unknown> = {};

  if (typeof src.dossierId === 'string' && src.dossierId.trim()) {
    sanitized.dossierId = src.dossierId;
  }
  if (typeof src.erfNumber === 'string' && src.erfNumber.trim()) {
    sanitized.erfNumber = src.erfNumber;
  }
  if (typeof src.suburb === 'string' && src.suburb.trim()) {
    sanitized.suburb = src.suburb;
  } else if (typeof src.allotmentArea === 'string' && src.allotmentArea.trim()) {
    sanitized.suburb = src.allotmentArea;
  }
  if (typeof src.extentM2 === 'number' && Number.isFinite(src.extentM2)) {
    sanitized.extentM2 = src.extentM2;
  }
  if (typeof src.zoningCode === 'string' && src.zoningCode.trim()) {
    sanitized.zoningCode = src.zoningCode;
  }
  if (typeof src.valuationZar === 'number' && Number.isFinite(src.valuationZar)) {
    sanitized.valuationZar = src.valuationZar;
  }
  if (typeof src.monthlyRatesZar === 'number' && Number.isFinite(src.monthlyRatesZar)) {
    sanitized.monthlyRatesZar = src.monthlyRatesZar;
  }
  if (typeof src.suitabilityScore === 'number' && Number.isFinite(src.suitabilityScore)) {
    sanitized.suitabilityScore = src.suitabilityScore;
  }
  if (typeof src.suitabilityTier === 'string' && src.suitabilityTier.trim()) {
    sanitized.suitabilityTier = src.suitabilityTier;
  }
  if (
    Array.isArray(src.coordinates) &&
    src.coordinates.length === 2 &&
    typeof src.coordinates[0] === 'number' &&
    typeof src.coordinates[1] === 'number'
  ) {
    sanitized.coordinates = [src.coordinates[0], src.coordinates[1]];
  }
  if (typeof src.timestamp === 'string' && src.timestamp.trim()) {
    sanitized.timestamp = src.timestamp;
  } else if (typeof src.generatedAt === 'string' && src.generatedAt.trim()) {
    sanitized.timestamp = src.generatedAt;
  }
  if (typeof src.shortCode === 'string' && src.shortCode.trim()) {
    sanitized.shortCode = src.shortCode;
  }
  if (src.dossierProfile === 'TIER_1_FACTUAL' || src.dossierProfile === 'TIER_2_FEASIBILITY') {
    sanitized.dossierProfile = src.dossierProfile;
  }

  return sanitized;
}

/**
 * Resolves a dossier verification digest/prefix or full shortCode from the
 * bounded in-memory ledger first, falling back to Firestore ReportSealStore on cache miss.
 */
export async function resolveDossierVerificationRecord(
  digest: string,
  deps: ResolveDossierVerificationDeps
): Promise<VerificationLedgerRecord | undefined> {
  const clean = normalizeKey(digest);
  if (clean.length < PREFIX_INDEX_LENGTH) {
    return undefined;
  }

  const cached = FULL_SHORT_CODE_PATTERN.test(clean)
    ? deps.ledger.findByIdOrShortCode(clean)
    : deps.ledger.findByDigestOrPrefix(clean);
  if (cached) {
    return cached;
  }

  const db = deps.getDb();
  if (!db) {
    return undefined;
  }

  try {
    const sealStore = new ReportSealStore({ db });
    let sealRecord: ReportSealRecord | null = null;

    if (clean.length === 64) {
      sealRecord = await sealStore.getSealById(clean);
    } else if (FULL_SHORT_CODE_PATTERN.test(clean)) {
      sealRecord = await sealStore.getSealByShortCode(clean);
    } else {
      const candidate = await sealStore.getSealByShortCode(clean.slice(0, PREFIX_INDEX_LENGTH));
      if (candidate && candidate.id.toLowerCase().startsWith(clean)) {
        sealRecord = candidate;
      }
    }

    if (!sealRecord) {
      return undefined;
    }

    const hydrated = reportSealRecordToLedgerRecord(sealRecord);
    deps.ledger.set(hydrated.sha256Digest, hydrated);
    return hydrated;
  } catch {
    return undefined;
  }
}
