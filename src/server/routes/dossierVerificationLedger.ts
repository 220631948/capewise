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
 *   - 2027-01-01: Updated resolveDossierVerificationRecord to log/report storage outages
 *     and throw VerificationStoreUnavailableError on null DB or Firestore failures instead
 *     of returning undefined; exported createReportSealVerificationDeps and
 *     createDossierVerificationHandler for shared fail-closed verification routing.
 *   - 2026-12-31: Added O(1) pdfBinarySha256 secondary index and findByPdfBinarySha256 lookup.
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

import crypto from 'crypto';
import type { Request, Response } from 'express';
import { ReportSealStore, type ReportSealStoreDeps } from '../../services/reports/ReportSealStore.ts';
import { deriveShortCode } from '../../services/reports/ReportSealEngine.ts';
import type { ReportSealRecord } from '../../services/reports/types.ts';
import {
  VerificationStoreUnavailableError,
  sendVerificationStoreUnavailable,
  type ReportVerificationDeps,
  type VerificationStoreOutageReason,
} from '../../services/reports/ReportVerificationService.ts';
import { captureServerException } from '../sentry.ts';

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
  pdfBinarySha256Key: string | null;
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

function extractPdfBinarySha256Key(record: VerificationLedgerRecord): string | null {
  const raw = record?.metadata?.pdfBinarySha256;
  if (typeof raw !== 'string') return null;
  const clean = raw.toLowerCase().trim();
  return /^[0-9a-f]{64}$/.test(clean) ? clean : null;
}

/**
 * Bounded LRU + timestamped TTL verification ledger with O(1) secondary indexes
 * by 8-character hex prefix, lowercase shortCode, and pdfBinarySha256 digest.
 */
export class DossierVerificationLedger implements VerificationLedgerWritable {
  private readonly maxEntries: number;
  private readonly ttlMs: number;
  private readonly now: () => number;
  private readonly store = new Map<string, LedgerEntry>();
  private readonly prefixIndex = new Map<string, Set<string>>();
  private readonly shortCodeIndex = new Map<string, Set<string>>();
  private readonly pdfBinarySha256Index = new Map<string, Set<string>>();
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
    if (existing.pdfBinarySha256Key !== null) {
      this.removeFromIndex(this.pdfBinarySha256Index, existing.pdfBinarySha256Key, primaryKey);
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
    const pdfBinarySha256Key = extractPdfBinarySha256Key(value);

    const entry: LedgerEntry = {
      value,
      expiresAt: this.now() + this.ttlMs,
      prefixKey,
      shortCodeKeys,
      pdfBinarySha256Key,
    };

    this.store.set(normalizedKey, entry);
    if (prefixKey !== null) {
      this.addToIndex(this.prefixIndex, prefixKey, normalizedKey);
    }
    for (const shortCodeKey of shortCodeKeys) {
      this.addToIndex(this.shortCodeIndex, shortCodeKey, normalizedKey);
    }
    if (pdfBinarySha256Key !== null) {
      this.addToIndex(this.pdfBinarySha256Index, pdfBinarySha256Key, normalizedKey);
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
    this.pdfBinarySha256Index.clear();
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

  /**
   * O(1) lookup by 64-character lowercase PDF binary SHA-256 digest.
   */
  findByPdfBinarySha256(pdfBinarySha256: string): VerificationLedgerRecord | undefined {
    const clean = normalizeKey(pdfBinarySha256);
    if (!/^[0-9a-f]{64}$/.test(clean)) {
      this.misses += 1;
      return undefined;
    }

    const bucket = this.pdfBinarySha256Index.get(clean);
    if (bucket) {
      for (const candidateKey of Array.from(bucket)) {
        const entry = this.readLiveEntry(candidateKey, true);
        if (entry) {
          this.hits += 1;
          return entry.value;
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
  captureException?: typeof captureServerException;
}

function reportVerificationStoreOutage(
  operation: 'resolveDossierVerificationRecord' | 'getSeal' | 'getSealByPdfBinarySha256',
  reason: VerificationStoreOutageReason,
  error: unknown,
  captureException: typeof captureServerException
): void {
  const detail = error instanceof Error ? error.message : String(error);
  console.error('[VERIFICATION_STORE_UNAVAILABLE]', {
    operation,
    reason,
    detail,
  });
  try {
    captureException(error, {
      tags: {
        component: 'verification-store',
        operation,
        reason,
      },
    });
  } catch {
    // Telemetry must never break the verification response path.
  }
}

export function ledgerRecordToReportSealRecord(memMatch: {
  sha256Digest: string;
  canonicalPayload: string;
  metadata?: {
    shortCode?: string;
    parcelId?: string;
    sg26Code?: string;
    erfNumber?: string;
    suburb?: string;
    valuationZar?: number;
    monthlyRatesZar?: number;
    zoningCode?: string;
    coordinates?: [number, number];
    pdfBinarySha256?: string;
  };
  createdAt: string;
  tenantId: string;
}): ReportSealRecord {
  return {
    id: memMatch.sha256Digest,
    shortCode: memMatch.metadata?.shortCode || deriveShortCode(memMatch.sha256Digest),
    parcelId: memMatch.metadata?.parcelId || memMatch.metadata?.sg26Code || 'UNKNOWN',
    erfNumber: memMatch.metadata?.erfNumber || 'UNKNOWN',
    allotmentArea: memMatch.metadata?.suburb || 'Cape Town Metro',
    valuationZar: memMatch.metadata?.valuationZar || 0,
    monthlyRatesZar: memMatch.metadata?.monthlyRatesZar || 0,
    zoningCode: memMatch.metadata?.zoningCode || 'UNKNOWN',
    coordinates: memMatch.metadata?.coordinates || [18.4241, -33.9249],
    tenantId: memMatch.tenantId,
    generatedAt: memMatch.createdAt,
    expiresAt: null,
    reportType: 'due_diligence_dossier',
    canonicalJson: memMatch.canonicalPayload || JSON.stringify(memMatch.metadata || {}),
    pdfBinarySha256: memMatch.metadata?.pdfBinarySha256,
  };
}

/**
 * Builds ReportVerificationDeps backed by Firestore ReportSealStore with bounded
 * DossierVerificationLedger fallback. Logs and reports storage outages to Sentry,
 * serves warm cache hits during outages, and throws VerificationStoreUnavailableError
 * on cache misses when storage is unavailable.
 */
export function createReportSealVerificationDeps(
  deps: ResolveDossierVerificationDeps
): ReportVerificationDeps {
  const captureException = deps.captureException ?? captureServerException;

  return {
    getSeal: async (sealIdOrShortCode: string) => {
      let outageError: VerificationStoreUnavailableError | null = null;
      const db = deps.getDb();

      if (db) {
        try {
          const sealStore = new ReportSealStore({ db });
          const record = await sealStore.getSealByIdOrShortCode(sealIdOrShortCode);
          if (record) return record;
        } catch (err) {
          outageError = new VerificationStoreUnavailableError('firestore_error', { cause: err });
          reportVerificationStoreOutage('getSeal', 'firestore_error', err, captureException);
        }
      } else {
        outageError = new VerificationStoreUnavailableError('db_uninitialized');
        reportVerificationStoreOutage('getSeal', 'db_uninitialized', outageError, captureException);
      }

      // Memory ledger fallback (bounded LRU + O(1) indexed lookup)
      const memMatch = deps.ledger.findByIdOrShortCode(sealIdOrShortCode);
      if (memMatch) {
        return ledgerRecordToReportSealRecord(memMatch);
      }

      if (outageError) {
        throw outageError;
      }

      return null;
    },
    getSealByPdfBinarySha256: async (pdfBinarySha256: string) => {
      let outageError: VerificationStoreUnavailableError | null = null;
      const db = deps.getDb();

      if (db) {
        try {
          const sealStore = new ReportSealStore({ db });
          const record = await sealStore.getSealByPdfBinarySha256(pdfBinarySha256);
          if (record) return record;
        } catch (err) {
          outageError = new VerificationStoreUnavailableError('firestore_error', { cause: err });
          reportVerificationStoreOutage(
            'getSealByPdfBinarySha256',
            'firestore_error',
            err,
            captureException
          );
        }
      } else {
        outageError = new VerificationStoreUnavailableError('db_uninitialized');
        reportVerificationStoreOutage(
          'getSealByPdfBinarySha256',
          'db_uninitialized',
          outageError,
          captureException
        );
      }

      const memMatch = deps.ledger.findByPdfBinarySha256(pdfBinarySha256);
      if (memMatch) {
        return ledgerRecordToReportSealRecord(memMatch);
      }

      if (outageError) {
        throw outageError;
      }

      return null;
    },
  };
}

/**
 * Resolves a dossier verification digest/prefix from the bounded in-memory ledger first,
 * falling back to Firestore ReportSealStore on cache miss.
 * Throws VerificationStoreUnavailableError on cache miss when the database handle is
 * uninitialized or Firestore fails.
 */
export async function resolveDossierVerificationRecord(
  digest: string,
  deps: ResolveDossierVerificationDeps
): Promise<VerificationLedgerRecord | undefined> {
  const clean = normalizeKey(digest);
  if (clean.length < PREFIX_INDEX_LENGTH) {
    return undefined;
  }

  const cached = deps.ledger.findByDigestOrPrefix(clean);
  if (cached) {
    return cached;
  }

  const captureException = deps.captureException ?? captureServerException;
  const db = deps.getDb();
  if (!db) {
    const outageError = new VerificationStoreUnavailableError('db_uninitialized');
    reportVerificationStoreOutage(
      'resolveDossierVerificationRecord',
      'db_uninitialized',
      outageError,
      captureException
    );
    throw outageError;
  }

  try {
    const sealStore = new ReportSealStore({ db });
    let sealRecord: ReportSealRecord | null = null;

    if (clean.length === 64) {
      sealRecord = await sealStore.getSealById(clean);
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
  } catch (err) {
    reportVerificationStoreOutage(
      'resolveDossierVerificationRecord',
      'firestore_error',
      err,
      captureException
    );
    throw new VerificationStoreUnavailableError('firestore_error', { cause: err });
  }
}

export interface DossierVerificationHandlerDeps extends ResolveDossierVerificationDeps {
  onError?: (res: Response, err: unknown) => void;
}

/**
 * Express route handler factory for GET /api/planning/dossier/verify/:sha256.
 * Fails closed with HTTP 503 + Cache-Control: no-store on VerificationStoreUnavailableError.
 */
export function createDossierVerificationHandler(deps: DossierVerificationHandlerDeps) {
  return async (req: Request, res: Response): Promise<void> => {
    try {
      const digest = String(req.params.sha256 || '').toLowerCase().trim();
      if (!digest || digest.length < 8) {
        res
          .status(400)
          .json({ success: false, error: 'Valid SHA-256 digest parameter required', code: 'INVALID_DIGEST' });
        return;
      }

      // Check bounded O(1) ledger first, then fall back to Firestore ReportSealStore
      const match = await resolveDossierVerificationRecord(digest, {
        ledger: deps.ledger,
        getDb: deps.getDb,
        captureException: deps.captureException,
      });

      if (!match) {
        res.status(404).json({
          status: 'unregistered',
          sha256Digest: digest,
          dossierId: 'unregistered',
          verifiedAt: new Date().toISOString(),
          payloadFingerprint: 'none',
          attestationText: 'Digest not registered in CapeWise cryptographic registry.',
        });
        return;
      }

      const matchMeta = match.metadata as Record<string, unknown> | undefined;
      const hasUserOverrides = Boolean(matchMeta?.hasUserOverrides);
      const overriddenFields = Array.isArray(matchMeta?.overriddenFields)
        ? matchMeta.overriddenFields
        : [];
      const attestationText = hasUserOverrides
        ? `Cryptographically verified against immutable ledger (contains user-supplied assumptions: ${overriddenFields.join(', ')})`
        : 'Cryptographically verified against immutable ledger';

      res.json({
        status: 'valid',
        sha256Digest: match.sha256Digest,
        dossierId: match.dossierId,
        verifiedAt: new Date().toISOString(),
        payloadFingerprint: match.sha256Digest.slice(0, 16),
        attestationText,
        ...(hasUserOverrides
          ? { hasUserOverrides: true, overriddenFields, provenance: matchMeta?.provenance }
          : {}),
        metadata: match.metadata,
      });
    } catch (err) {
      if (err instanceof VerificationStoreUnavailableError) {
        sendVerificationStoreUnavailable(res);
        return;
      }
      if (deps.onError) {
        deps.onError(res, err);
        return;
      }
      res.status(500).json({
        status: 'error',
        error: 'An internal error occurred during dossier verification',
        code: 'VERIFICATION_ERROR',
      });
    }
  };
}

export interface WheelingDossierLedgerInput {
  erfNumber: string;
  suburb: string;
  parcelSg26?: string | null;
  coordinates: [number, number];
  tenantId: string;
  eligibilityStatus: string;
  supplyAuthority: string;
  applicableDistributor: string | null;
  nearestSubstationName: string | null;
  recommendedTariffPlanId: string | null;
  netAnnualSavingsExVat?: number | null;
  netAnnualSavingsInclVat?: number | null;
  statutoryNotice: string;
  provenanceSources: string[];
  createdAt?: string;
}

export interface RecordedWheelingDossierSeal {
  dossierId: string;
  sha256Digest: string;
  shortCode: string;
  createdAt: string;
  record: VerificationLedgerRecord;
}

/**
 * Canonically hashes and records a Municipal Energy Wheeling Qualification Dossier
 * into the bounded verification ledger so it can be verified by digest or shortCode.
 */
export function recordWheelingQualificationDossier(
  ledger: VerificationLedgerWritable,
  input: WheelingDossierLedgerInput,
): RecordedWheelingDossierSeal {
  const createdAt = input.createdAt || new Date().toISOString();
  const canonicalPayloadObj = {
    dossierType: 'ENERGY_WHEELING_QUALIFICATION',
    erfNumber: input.erfNumber,
    suburb: input.suburb,
    parcelSg26: input.parcelSg26 ?? null,
    coordinates: input.coordinates,
    tenantId: input.tenantId,
    eligibilityStatus: input.eligibilityStatus,
    supplyAuthority: input.supplyAuthority,
    applicableDistributor: input.applicableDistributor,
    nearestSubstationName: input.nearestSubstationName,
    recommendedTariffPlanId: input.recommendedTariffPlanId,
    netAnnualSavingsExVat: input.netAnnualSavingsExVat ?? null,
    netAnnualSavingsInclVat: input.netAnnualSavingsInclVat ?? null,
    statutoryNotice: input.statutoryNotice,
    provenanceSources: input.provenanceSources,
    createdAt,
  };
  const canonicalPayload = JSON.stringify(canonicalPayloadObj);
  const sha256Digest = crypto
    .createHash('sha256')
    .update(canonicalPayload)
    .digest('hex')
    .toLowerCase();
  const shortCode = deriveShortCode(sha256Digest);
  const dossierId = `wheeling-${shortCode.toLowerCase()}`;

  const record: VerificationLedgerRecord = {
    dossierId,
    sha256Digest,
    canonicalPayload,
    metadata: {
      ...canonicalPayloadObj,
      dossierId,
      shortCode,
    },
    createdAt,
    tenantId: input.tenantId,
  };

  ledger.set(sha256Digest, record);
  return {
    dossierId,
    sha256Digest,
    shortCode,
    createdAt,
    record,
  };
}
