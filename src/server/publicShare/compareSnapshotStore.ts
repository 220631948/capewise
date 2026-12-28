/**
 * ============================================================
 * FILE: src/server/publicShare/compareSnapshotStore.ts
 * PURPOSE:
 *   Immutable, POPIA-redacted comparison snapshot store backing
 *   POST /api/public/compare/snapshots and GET /api/public/compare/:token
 *   for unauthenticated /share/compare/:token links.
 *
 * RESPONSIBILITIES:
 *   - Validate and sanitize incoming comparison items, scenario weights, and scores
 *   - Enforce POPIA and COCT_COMMERCIAL_CLEARANCE_APPROVED redaction on write and read
 *   - Generate cryptographically random URL-safe snapshot tokens
 *   - Persist snapshots to Firestore (public_compare_snapshots) when available
 *     with a bounded in-memory TTL store fallback for offline/dev/test execution
 *
 * ARCHITECTURE ROLE:
 *   Server-side persistence service consumed by publicShareRoutes.ts and
 *   socialMetaHtml.ts.
 *
 * KEY ELEMENTS:
 *   - PublicCompareSnapshotItem
 *   - PublicCompareSnapshotScore
 *   - PublicCompareSnapshot
 *   - CompareSnapshotStore
 *   - createCompareSnapshotStore
 *
 * DEPENDENCIES:
 *   - node:crypto
 *   - ./redaction
 *
 * DATA FLOW:
 *   Input: Authenticated ComparePage snapshot payload (items, weights, scores)
 *   Output: Immutable token + redacted PublicCompareSnapshot
 * ============================================================
 */

import crypto from 'node:crypto';
import {
  isCommercialClearanceApproved,
  isNoPiCleared,
  redactPublicText,
  stripRestrictedAndPiiFields,
} from './redaction.js';

export const MAX_PUBLIC_COMPARE_ITEMS = 4;
export const DEFAULT_SNAPSHOT_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
export const DEFAULT_FIRESTORE_TIMEOUT_MS = 2000;
const MAX_MEMORY_SNAPSHOTS = 500;
const VALID_TOKEN_RE = /^[A-Za-z0-9_-]{12,64}$/;

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return promise;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

export interface PublicCompareSnapshotWeights {
  extent: number;
  affordability: number;
  evidence: number;
}

export interface PublicCompareSnapshotItem {
  id: string;
  type: 'parcel' | 'area';
  label: string;
  suburb: string;
  erfNumber: string | null;
  sg26Code: string | null;
  extentM2: number | null;
  zoning: string | null;
  zoningCategory: string | null;
  maxFloorFactor: number | null;
  maxCoveragePct: number | null;
  maxHeightM: number | null;
  sourceName: string;
  verificationStatus: string;
}

export interface PublicCompareSnapshotScore {
  id: string;
  label: string;
  extent: number | null;
  affordability: number | null;
  evidence: number | null;
  total: number | null;
  rank: number;
  missing: string[];
}

export interface PublicCompareSnapshot {
  token: string;
  title: string;
  createdAt: string;
  expiresAt: string;
  weights: PublicCompareSnapshotWeights;
  items: PublicCompareSnapshotItem[];
  scores: PublicCompareSnapshotScore[];
  compliance: {
    commercialClearanceApproved: boolean;
    popiaRedacted: boolean;
    noPiCleared: boolean;
    valuationFieldsRedacted: boolean;
    notice: string;
  };
}

export interface CreateCompareSnapshotInput {
  title?: unknown;
  weights?: unknown;
  items?: unknown;
  scores?: unknown;
}

export interface FirestoreLikeDoc {
  exists: boolean;
  data(): Record<string, unknown> | undefined;
}

export interface FirestoreLikeCollection {
  doc(id: string): {
    set(data: Record<string, unknown>): Promise<unknown>;
    get(): Promise<FirestoreLikeDoc>;
  };
}

export interface FirestoreLikeDb {
  collection(name: string): FirestoreLikeCollection;
}

export interface CompareSnapshotStoreOptions {
  getDb?: () => FirestoreLikeDb | null;
  now?: () => Date;
  ttlMs?: number;
  firestoreTimeoutMs?: number;
  commercialClearanceApproved?: boolean;
}

function clampWeight(raw: unknown, fallback: number): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(5, Math.max(0, Math.round(num)));
}

function finiteOrNull(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const num = Number(raw);
  return Number.isFinite(num) ? num : null;
}

function nullableText(raw: unknown, maxLen: number): string | null {
  const cleaned = redactPublicText(raw, maxLen);
  return cleaned.length > 0 ? cleaned : null;
}

function sanitizeItems(rawItems: unknown): PublicCompareSnapshotItem[] {
  if (!Array.isArray(rawItems)) return [];
  const items: PublicCompareSnapshotItem[] = [];
  for (const entry of rawItems) {
    if (items.length >= MAX_PUBLIC_COMPARE_ITEMS) break;
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as Record<string, unknown>;
    const rawType = String(rec.type || 'parcel').trim().toLowerCase();
    // Keep private workspace bookmarks and saved maps out of public snapshots.
    if (rawType !== 'parcel' && rawType !== 'area') continue;
    const id = redactPublicText(String(rec.id || ''), 64);
    if (!id) continue;
    const label = redactPublicText(String(rec.label || rec.title || id), 120) || id;
    const suburb = redactPublicText(String(rec.suburb || 'Cape Town'), 80) || 'Cape Town';
    const dms = rec.dmsRules && typeof rec.dmsRules === 'object' ? (rec.dmsRules as Record<string, unknown>) : null;
    const prov = rec.provenance && typeof rec.provenance === 'object' ? (rec.provenance as Record<string, unknown>) : null;

    items.push({
      id,
      type: rawType,
      label,
      suburb,
      erfNumber: nullableText(rec.erfNumber ?? null, 32),
      sg26Code: nullableText(rec.sg26Code ?? null, 40),
      extentM2: finiteOrNull(rec.extentM2),
      zoning: nullableText(rec.zoning ?? dms?.code ?? null, 64),
      zoningCategory: nullableText(rec.zoningCategory ?? dms?.category ?? null, 80),
      maxFloorFactor: finiteOrNull(rec.maxFloorFactor ?? dms?.maxFloorFactor),
      maxCoveragePct: finiteOrNull(rec.maxCoveragePct ?? dms?.maxCoveragePct),
      maxHeightM: finiteOrNull(rec.maxHeightM ?? dms?.maxHeightM),
      sourceName:
        redactPublicText(String(rec.sourceName ?? prov?.sourceName ?? 'City of Cape Town Open Data Portal'), 120) ||
        'City of Cape Town Open Data Portal',
      verificationStatus:
        redactPublicText(String(rec.verificationStatus ?? prov?.verificationStatus ?? 'indicative'), 40) ||
        'indicative',
    });
  }
  return items;
}

function sanitizeScores(
  rawScores: unknown,
  allowedIds: Set<string>,
  commercialClearanceApproved: boolean,
): PublicCompareSnapshotScore[] {
  if (!Array.isArray(rawScores)) return [];
  const scores: PublicCompareSnapshotScore[] = [];
  for (const entry of rawScores) {
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as Record<string, unknown>;
    const id = redactPublicText(String(rec.id || ''), 64);
    if (!id || !allowedIds.has(id)) continue;
    const missingRaw = Array.isArray(rec.missing) ? rec.missing : [];
    const missing = missingRaw
      .map((m) => redactPublicText(String(m), 60))
      .filter((m) => m.length > 0)
      .slice(0, 8);
    if (!commercialClearanceApproved && !missing.includes('Valuation restricted')) {
      missing.push('Valuation restricted');
    }
    scores.push({
      id,
      label: redactPublicText(String(rec.label || id), 120) || id,
      extent: finiteOrNull(rec.extent),
      affordability: commercialClearanceApproved ? finiteOrNull(rec.affordability) : null,
      evidence: finiteOrNull(rec.evidence),
      total: finiteOrNull(rec.total),
      rank: Math.max(1, Math.round(Number(rec.rank) || scores.length + 1)),
      missing,
    });
  }
  return scores.sort((a, b) => a.rank - b.rank);
}

export class CompareSnapshotStore {
  private readonly memory = new Map<string, PublicCompareSnapshot>();
  private readonly getDb: () => FirestoreLikeDb | null;
  private readonly now: () => Date;
  private readonly ttlMs: number;
  private readonly firestoreTimeoutMs: number;
  private readonly clearanceOverride?: boolean;

  constructor(options?: CompareSnapshotStoreOptions) {
    this.getDb = options?.getDb ?? (() => null);
    this.now = options?.now ?? (() => new Date());
    this.ttlMs = options?.ttlMs ?? DEFAULT_SNAPSHOT_TTL_MS;
    this.firestoreTimeoutMs = options?.firestoreTimeoutMs ?? DEFAULT_FIRESTORE_TIMEOUT_MS;
    this.clearanceOverride = options?.commercialClearanceApproved;
  }

  private evictIfNeeded(): void {
    while (this.memory.size >= MAX_MEMORY_SNAPSHOTS) {
      const oldestKey = this.memory.keys().next().value;
      if (!oldestKey) break;
      this.memory.delete(oldestKey);
    }
  }

  async createSnapshot(input: CreateCompareSnapshotInput): Promise<PublicCompareSnapshot> {
    const commercialClearanceApproved = isCommercialClearanceApproved(this.clearanceOverride);
    const items = sanitizeItems(input.items);
    if (items.length === 0) {
      throw new Error('At least one public parcel or suburb item is required to create a comparison snapshot.');
    }

    const rawWeights = (input.weights && typeof input.weights === 'object'
      ? input.weights
      : {}) as Record<string, unknown>;
    const weights: PublicCompareSnapshotWeights = {
      extent: clampWeight(rawWeights.extent, 4),
      affordability: clampWeight(rawWeights.affordability, 3),
      evidence: clampWeight(rawWeights.evidence, 3),
    };

    const allowedIds = new Set(items.map((item) => item.id));
    const scores = sanitizeScores(input.scores, allowedIds, commercialClearanceApproved);

    const createdDate = this.now();
    const expiresDate = new Date(createdDate.getTime() + this.ttlMs);
    const token = crypto.randomBytes(18).toString('base64url');

    const defaultTitle =
      items.length === 1
        ? `Property Comparison: ${items[0].label}`
        : `Property Comparison (${items.length} sites)`;
    const title = redactPublicText(input.title, 120) || defaultTitle;

    const snapshot: PublicCompareSnapshot = stripRestrictedAndPiiFields(
      {
        token,
        title,
        createdAt: createdDate.toISOString(),
        expiresAt: expiresDate.toISOString(),
        weights,
        items,
        scores,
        compliance: {
          commercialClearanceApproved,
          popiaRedacted: true,
          noPiCleared: isNoPiCleared(),
          valuationFieldsRedacted: !commercialClearanceApproved,
          notice: commercialClearanceApproved
            ? 'Read-only indicative comparison snapshot compiled from public municipal records. Owner personal information is excluded under POPIA.'
            : 'Read-only indicative comparison snapshot. Owner personal information is excluded under POPIA and restricted municipal valuation fields are withheld pending commercial clearance.',
        },
      },
      { commercialClearanceApproved },
    );

    this.evictIfNeeded();
    this.memory.set(token, snapshot);

    const db = this.getDb();
    if (db) {
      try {
        await withTimeout(
          db.collection('public_compare_snapshots').doc(token).set(snapshot as unknown as Record<string, unknown>),
          this.firestoreTimeoutMs,
          'Firestore compare snapshot write',
        );
      } catch (err) {
        console.warn('[PUBLIC_COMPARE] Firestore snapshot write failed; retaining in-memory copy:', (err as Error)?.message || 'error');
      }
    }

    return snapshot;
  }

  async getSnapshot(rawToken: string): Promise<PublicCompareSnapshot | null> {
    const token = String(rawToken || '').trim();
    if (!VALID_TOKEN_RE.test(token)) {
      return null;
    }

    const commercialClearanceApproved = isCommercialClearanceApproved(this.clearanceOverride);
    const nowMs = this.now().getTime();

    const cached = this.memory.get(token);
    if (cached) {
      if (Date.parse(cached.expiresAt) <= nowMs) {
        this.memory.delete(token);
        return null;
      }
      return stripRestrictedAndPiiFields(cached, { commercialClearanceApproved });
    }

    const db = this.getDb();
    if (!db) return null;

    try {
      const snap = await withTimeout(
        db.collection('public_compare_snapshots').doc(token).get(),
        this.firestoreTimeoutMs,
        'Firestore compare snapshot read',
      );
      if (!snap.exists) return null;
      const data = snap.data() as unknown as PublicCompareSnapshot | undefined;
      if (!data || !data.token || !Array.isArray(data.items)) return null;
      if (data.expiresAt && Date.parse(data.expiresAt) <= nowMs) {
        return null;
      }
      const redacted = stripRestrictedAndPiiFields(data, { commercialClearanceApproved });
      this.evictIfNeeded();
      this.memory.set(token, redacted);
      return redacted;
    } catch {
      return null;
    }
  }
}

export function createCompareSnapshotStore(options?: CompareSnapshotStoreOptions): CompareSnapshotStore {
  return new CompareSnapshotStore(options);
}
