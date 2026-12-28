/**
 * ============================================================
 * FILE: src/server/routes/funnelAnalyticsRoutes.ts
 * PURPOSE:
 *   Server-owned first-party conversion funnel ingestion, quarterly
 *   parcel-hash salt provisioning, authoritative server-side milestone
 *   recording, and aggregated funnel conversion summaries.
 *
 * RESPONSIBILITIES:
 *   - Provision rotating quarterly parcel-hash salts via GET /api/analytics/parcel-salt.
 *   - Validate, PII-scrub, and persist allowlisted client funnel events via
 *     POST /api/analytics/funnel-event.
 *   - Record revenue-critical checkout, payment webhook, and dossier download
 *     milestones directly server-side with salted parcel hashes and zero PII.
 *   - Aggregate conversion counts and stage-to-stage rates by stage and dossier tier.
 *
 * ARCHITECTURE ROLE:
 *   Express handler factories and recorder service mounted in server.ts behind
 *   dedicated express-rate-limit middleware.
 *
 * KEY ELEMENTS:
 *   - getQuarterWindow(), deriveQuarterlyParcelSalt(), hashParcelRefServer()
 *   - validateFunnelEventRequest(), createParcelSaltHandler(), createFunnelEventHandler()
 *   - createServerFunnelRecorder(), aggregateFunnelConversionRates(), createFunnelSummaryHandler()
 *
 * DEPENDENCIES:
 *   - node:crypto (HMAC-SHA256 / SHA-256)
 *   - express (Request, Response, RequestHandler)
 *   - ../../types/analytics
 *   - ../../services/analytics/ga4EventCatalog
 *
 * DATA FLOW:
 *   Input: Client POST /api/analytics/funnel-event or server checkout/webhook/download hooks.
 *   Output: Append-only non-PII StoredFunnelRecord entries in Firestore (`analytics_funnel_events`)
 *           or bounded in-memory ring buffer fallback when Firestore is unavailable.
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created for first-party server funnel ingestion with optional GA4 forwarding.
 *
 * AI AGENT NOTES:
 *   - Never persist buyer emails, IP addresses, payment tokens, raw erf numbers,
 *     suburb names, SG26 codes, or coordinates in funnel records.
 *   - Never pass undefined values in Firestore payloads (build records conditionally).
 *   - Server-side recording must catch all errors cleanly so storage outages never
 *     fail checkout, webhook, or artifact download responses.
 * ============================================================
 */

import crypto from 'node:crypto';
import type { Request, Response, RequestHandler } from 'express';
import type {
  DossierTier,
  FunnelConversionSummary,
  FunnelEventSource,
  FunnelStageName,
  FunnelStageSummary,
  GA4EventParams,
  ParcelSaltResponse,
  QuarterId,
  StoredFunnelRecord,
} from '../../types/analytics';
import {
  FUNNEL_STAGE_NAMES,
  isBlockedPiiKey,
  isFunnelStageName,
  scrubEventParams,
} from '../../services/analytics/ga4EventCatalog';

const QUARTER_PATTERN = /^\d{4}-Q[1-4]$/;
const PARCEL_HASH_PATTERN = /^[a-f0-9]{64}$/i;
const MAX_PARAM_STRING_LENGTH = 128;
const MAX_IN_MEMORY_RECORDS = 2000;
const ALLOWED_TOP_LEVEL_KEYS = new Set(['event', 'params']);
const ALLOWED_DOSSIER_TIERS = new Set<DossierTier>([
  'TIER_1_FACTUAL',
  'TIER_2_FEASIBILITY',
  'unknown',
]);

/** Process-scoped fallback secret used only when no salt env secret is configured. */
let ephemeralSaltSecret: string | null = null;

function resolveSaltSecret(getSaltSecret?: () => string | undefined): string {
  const provided = getSaltSecret?.()?.trim();
  if (provided) return provided;
  const fromEnv =
    process.env.ANALYTICS_PARCEL_SALT_SECRET?.trim() ||
    process.env.REPORT_SEAL_SECRET?.trim() ||
    process.env.ENTITLEMENT_SECRET?.trim();
  if (fromEnv) return fromEnv;
  if (!ephemeralSaltSecret) {
    ephemeralSaltSecret = crypto.randomBytes(32).toString('hex');
  }
  return ephemeralSaltSecret;
}

/** Compute the calendar quarter identifier and UTC validity bounds. */
export function getQuarterWindow(now: Date = new Date()): {
  quarter: QuarterId;
  validFrom: string;
  validTo: string;
} {
  const year = now.getUTCFullYear();
  const quarterIndex = Math.floor(now.getUTCMonth() / 3); // 0..3
  const quarterNumber = (quarterIndex + 1) as 1 | 2 | 3 | 4;
  const startMonth = quarterIndex * 3;
  const validFrom = new Date(Date.UTC(year, startMonth, 1, 0, 0, 0, 0)).toISOString();
  const validTo = new Date(Date.UTC(year, startMonth + 3, 0, 23, 59, 59, 999)).toISOString();
  return {
    quarter: `${year}-Q${quarterNumber}`,
    validFrom,
    validTo,
  };
}

/** Deterministically derive the quarterly parcel salt via HMAC-SHA256. */
export function deriveQuarterlyParcelSalt(quarter: QuarterId, secret: string): string {
  return crypto
    .createHmac('sha256', secret)
    .update(`capewise-parcel-salt:${quarter}`)
    .digest('hex');
}

/**
 * Derive a salted SHA-256 parcel hash server-side using the exact canonical
 * pre-image (`${parcelRef.trim().toLowerCase()}|${salt}`) used by parcelHashSalt.ts.
 */
export function hashParcelRefServer(
  parcelRef: string,
  now: Date = new Date(),
  secret?: string,
): { parcel_hash: string; salt_quarter: QuarterId } | null {
  const normalized = parcelRef.trim().toLowerCase();
  if (!normalized) return null;
  const { quarter } = getQuarterWindow(now);
  const salt = deriveQuarterlyParcelSalt(quarter, secret ?? resolveSaltSecret());
  const parcel_hash = crypto
    .createHash('sha256')
    .update(`${normalized}|${salt}`)
    .digest('hex');
  return { parcel_hash, salt_quarter: quarter };
}

/** Minimal Firestore subset needed for append-only funnel persistence. */
export interface FunnelFirestoreLike {
  collection(name: string): {
    add(data: Record<string, unknown>): Promise<unknown>;
    orderBy?(field: string, direction?: 'asc' | 'desc'): {
      limit(count: number): {
        get(): Promise<{ docs: Array<{ data(): Record<string, unknown> }> }>;
      };
    };
  };
}

/** Persistence abstraction for funnel events (Firestore or custom/in-memory). */
export interface FunnelEventStore {
  record(entry: StoredFunnelRecord): Promise<void>;
  listRecent(limit?: number): Promise<StoredFunnelRecord[]>;
}

/** Build a Firestore-safe plain object containing zero undefined fields. */
function toCleanStoredObject(record: StoredFunnelRecord): Record<string, unknown> {
  const clean: Record<string, unknown> = {
    event: record.event,
    source: record.source,
    recordedAt: record.recordedAt,
    quarter: record.quarter,
  };
  if (record.dossier_tier !== undefined) clean.dossier_tier = record.dossier_tier;
  if (record.entry_point !== undefined) clean.entry_point = record.entry_point;
  if (record.surface !== undefined) clean.surface = record.surface;
  if (record.lookup_status !== undefined) clean.lookup_status = record.lookup_status;
  if (record.handoff_source !== undefined) clean.handoff_source = record.handoff_source;
  if (record.parcel_hash !== undefined) clean.parcel_hash = record.parcel_hash;
  if (record.salt_quarter !== undefined) clean.salt_quarter = record.salt_quarter;
  if (record.parcel_linked !== undefined) clean.parcel_linked = record.parcel_linked;
  return clean;
}

/** Create a default store backed by Firestore when available, plus bounded memory cache. */
export function createDefaultFunnelStore(
  getDb: () => FunnelFirestoreLike | null,
): FunnelEventStore {
  const memoryBuffer: StoredFunnelRecord[] = [];

  return {
    async record(entry: StoredFunnelRecord): Promise<void> {
      memoryBuffer.push(entry);
      if (memoryBuffer.length > MAX_IN_MEMORY_RECORDS) {
        memoryBuffer.splice(0, memoryBuffer.length - MAX_IN_MEMORY_RECORDS);
      }

      const db = getDb();
      if (!db) return;
      await db.collection('analytics_funnel_events').add(toCleanStoredObject(entry));
    },

    async listRecent(limit = 500): Promise<StoredFunnelRecord[]> {
      const clampedLimit = Math.max(1, Math.min(limit, MAX_IN_MEMORY_RECORDS));
      const db = getDb();
      const collection = db?.collection('analytics_funnel_events');
      if (collection?.orderBy) {
        try {
          const snap = await collection
            .orderBy('recordedAt', 'desc')
            .limit(clampedLimit)
            .get();
          const records: StoredFunnelRecord[] = [];
          for (const doc of snap.docs) {
            const raw = doc.data();
            if (isFunnelStageName(raw.event) && typeof raw.recordedAt === 'string') {
              records.push(raw as unknown as StoredFunnelRecord);
            }
          }
          return records;
        } catch {
          // Fall back to in-memory buffer if Firestore index/query is unavailable.
        }
      }
      return memoryBuffer.slice(-clampedLimit).reverse();
    },
  };
}

export type FunnelValidationResult =
  | { ok: true; event: FunnelStageName; params: GA4EventParams }
  | { ok: false; error: string; code: string };

/** Strictly validate an untrusted client funnel event payload. */
export function validateFunnelEventRequest(body: unknown): FunnelValidationResult {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return {
      ok: false,
      error: 'Request body must be a JSON object.',
      code: 'INVALID_FUNNEL_PAYLOAD',
    };
  }

  const record = body as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (isBlockedPiiKey(key)) {
      return {
        ok: false,
        error: `Rejected prohibited PII field: ${key}`,
        code: 'PII_FIELD_REJECTED',
      };
    }
    if (!ALLOWED_TOP_LEVEL_KEYS.has(key)) {
      return {
        ok: false,
        error: `Unknown payload field: ${key}`,
        code: 'UNKNOWN_FIELD_REJECTED',
      };
    }
  }

  if (!isFunnelStageName(record.event)) {
    return {
      ok: false,
      error: 'Event name is not an allowlisted conversion funnel stage.',
      code: 'INVALID_FUNNEL_EVENT',
    };
  }

  const rawParams = record.params === undefined ? {} : record.params;
  if (!rawParams || typeof rawParams !== 'object' || Array.isArray(rawParams)) {
    return {
      ok: false,
      error: 'Event params must be a flat JSON object.',
      code: 'INVALID_FUNNEL_PARAMS',
    };
  }

  const candidateParams: GA4EventParams = {};
  for (const [key, value] of Object.entries(rawParams as Record<string, unknown>)) {
    if (value === undefined) continue;
    if (isBlockedPiiKey(key)) {
      return {
        ok: false,
        error: `Rejected prohibited PII parameter: ${key}`,
        code: 'PII_PARAM_REJECTED',
      };
    }
    if (
      typeof value !== 'string' &&
      typeof value !== 'number' &&
      typeof value !== 'boolean'
    ) {
      return {
        ok: false,
        error: `Parameter ${key} must be a primitive value.`,
        code: 'INVALID_PARAM_TYPE',
      };
    }
    if (typeof value === 'string' && value.length > MAX_PARAM_STRING_LENGTH) {
      return {
        ok: false,
        error: `Parameter ${key} exceeds maximum length.`,
        code: 'PARAM_TOO_LONG',
      };
    }
    switch (key) {
      case 'parcel_hash':
        if (typeof value !== 'string' || !PARCEL_HASH_PATTERN.test(value)) {
          return {
            ok: false,
            error: 'parcel_hash must be a 64-character SHA-256 hex digest.',
            code: 'INVALID_PARCEL_HASH',
          };
        }
        candidateParams.parcel_hash = value;
        break;
      case 'salt_quarter':
        if (typeof value !== 'string' || !QUARTER_PATTERN.test(value)) {
          return {
            ok: false,
            error: 'salt_quarter must match YYYY-QN.',
            code: 'INVALID_SALT_QUARTER',
          };
        }
        candidateParams.salt_quarter = value;
        break;
      case 'dossier_tier':
        if (typeof value !== 'string' || !ALLOWED_DOSSIER_TIERS.has(value as DossierTier)) {
          return {
            ok: false,
            error: 'dossier_tier must be TIER_1_FACTUAL, TIER_2_FEASIBILITY, or unknown.',
            code: 'INVALID_DOSSIER_TIER',
          };
        }
        candidateParams.dossier_tier = value;
        break;
      case 'entry_point':
        candidateParams.entry_point = value;
        break;
      case 'surface':
        candidateParams.surface = value;
        break;
      case 'lookup_status':
        candidateParams.lookup_status = value;
        break;
      case 'handoff_source':
        candidateParams.handoff_source = value;
        break;
      case 'parcel_linked':
        candidateParams.parcel_linked = value;
        break;
      default:
        return {
          ok: false,
          error: `off-catalog param: ${key}`,
          code: 'CATALOG_SCRUB_REJECTED',
        };
    }
  }

  const verdict = scrubEventParams(record.event, candidateParams);
  if (!verdict.ok) {
    return {
      ok: false,
      error: verdict.reason || 'Event payload rejected by catalog policy.',
      code: 'CATALOG_SCRUB_REJECTED',
    };
  }

  return { ok: true, event: record.event, params: verdict.params };
}

function buildStoredFunnelRecord(
  event: FunnelStageName,
  source: FunnelEventSource,
  params: GA4EventParams,
  now: Date = new Date(),
): StoredFunnelRecord {
  const { quarter } = getQuarterWindow(now);
  const record: StoredFunnelRecord = {
    event,
    source,
    recordedAt: now.toISOString(),
    quarter,
  };

  if (typeof params.dossier_tier === 'string' && ALLOWED_DOSSIER_TIERS.has(params.dossier_tier as DossierTier)) {
    record.dossier_tier = params.dossier_tier as DossierTier;
  }
  if (typeof params.entry_point === 'string' && params.entry_point.trim()) {
    record.entry_point = params.entry_point.trim().slice(0, MAX_PARAM_STRING_LENGTH);
  }
  if (typeof params.surface === 'string' && params.surface.trim()) {
    record.surface = params.surface.trim().slice(0, MAX_PARAM_STRING_LENGTH);
  }
  if (typeof params.lookup_status === 'string' && params.lookup_status.trim()) {
    record.lookup_status = params.lookup_status.trim().slice(0, MAX_PARAM_STRING_LENGTH);
  }
  if (typeof params.handoff_source === 'string' && params.handoff_source.trim()) {
    record.handoff_source = params.handoff_source.trim().slice(0, MAX_PARAM_STRING_LENGTH);
  }
  if (typeof params.parcel_hash === 'string' && PARCEL_HASH_PATTERN.test(params.parcel_hash)) {
    record.parcel_hash = params.parcel_hash.toLowerCase();
  }
  if (typeof params.salt_quarter === 'string' && QUARTER_PATTERN.test(params.salt_quarter)) {
    record.salt_quarter = params.salt_quarter as QuarterId;
  }
  if (typeof params.parcel_linked === 'boolean') {
    record.parcel_linked = params.parcel_linked;
  }

  return record;
}

export interface ParcelSaltHandlerDeps {
  getSaltSecret?: () => string | undefined;
  now?: () => Date;
}

/** Express handler for GET /api/analytics/parcel-salt. */
export function createParcelSaltHandler(deps: ParcelSaltHandlerDeps = {}): RequestHandler {
  return (_req: Request, res: Response) => {
    const now = deps.now ? deps.now() : new Date();
    const { quarter, validFrom, validTo } = getQuarterWindow(now);
    const salt = deriveQuarterlyParcelSalt(quarter, resolveSaltSecret(deps.getSaltSecret));
    const payload: ParcelSaltResponse = {
      salt,
      quarter,
      validFrom,
      validTo,
    };
    res.setHeader('Cache-Control', 'private, max-age=3600');
    return res.status(200).json(payload);
  };
}

export interface FunnelEventHandlerDeps {
  store: FunnelEventStore;
  now?: () => Date;
}

/** Express handler for POST /api/analytics/funnel-event. */
export function createFunnelEventHandler(deps: FunnelEventHandlerDeps): RequestHandler {
  return async (req: Request, res: Response) => {
    const validated = validateFunnelEventRequest(req.body);
    if (validated.ok === false) {
      return res.status(400).json({
        error: validated.error,
        code: validated.code,
      });
    }

    const now = deps.now ? deps.now() : new Date();
    const record = buildStoredFunnelRecord(validated.event, 'client', validated.params, now);

    try {
      await deps.store.record(record);
    } catch (err) {
      console.warn('[FUNNEL_ANALYTICS] Failed to persist client funnel event:', err);
      // Do not fail client UX on telemetry storage outage.
      return res.status(202).json({ accepted: true, persisted: false });
    }

    return res.status(202).json({ accepted: true, persisted: true });
  };
}

export interface ServerFunnelRecorderDeps {
  store: FunnelEventStore;
  getSaltSecret?: () => string | undefined;
  now?: () => Date;
}

export interface ServerFunnelEventInput {
  event: FunnelStageName;
  dossierTier?: DossierTier | string;
  surface?: string;
  parcelRef?: string;
}

/**
 * Normalize raw commercial profile or reportType strings into a DossierTier.
 */
export function normalizeDossierTier(raw?: string | null): DossierTier {
  if (raw === 'TIER_1_FACTUAL' || raw === 'due_diligence_dossier') {
    return 'TIER_1_FACTUAL';
  }
  if (raw === 'TIER_2_FEASIBILITY' || raw === 'feasibility_dossier') {
    return 'TIER_2_FEASIBILITY';
  }
  return 'unknown';
}

/**
 * Create a fail-safe server-side funnel recorder for checkout, payment webhook,
 * and dossier download handlers. Never throws and never blocks caller responses.
 */
export function createServerFunnelRecorder(deps: ServerFunnelRecorderDeps) {
  return async function recordServerFunnelEvent(input: ServerFunnelEventInput): Promise<boolean> {
    try {
      const now = deps.now ? deps.now() : new Date();
      const candidateParams: GA4EventParams = {
        dossier_tier: normalizeDossierTier(input.dossierTier),
      };
      if (input.surface) {
        candidateParams.surface = input.surface;
      }

      if (input.parcelRef && input.parcelRef.trim()) {
        const secret = resolveSaltSecret(deps.getSaltSecret);
        const hashed = hashParcelRefServer(input.parcelRef, now, secret);
        if (hashed) {
          candidateParams.parcel_hash = hashed.parcel_hash;
          candidateParams.salt_quarter = hashed.salt_quarter;
        } else {
          candidateParams.parcel_linked = false;
        }
      } else {
        candidateParams.parcel_linked = false;
      }

      const verdict = scrubEventParams(input.event, candidateParams);
      if (!verdict.ok) return false;

      const record = buildStoredFunnelRecord(input.event, 'server', verdict.params, now);
      await deps.store.record(record);
      return true;
    } catch (err) {
      console.warn('[FUNNEL_ANALYTICS] Failed to record server funnel milestone:', err);
      return false;
    }
  };
}

/** Aggregate funnel counts and stage-to-stage conversion rates by stage and dossier tier. */
export function aggregateFunnelConversionRates(
  records: readonly StoredFunnelRecord[],
  now: Date = new Date(),
): FunnelConversionSummary {
  const emptyStageCounts = (): Record<FunnelStageName, number> => ({
    funnel_landing_entry: 0,
    funnel_parcel_lookup: 0,
    funnel_paywall_view: 0,
    funnel_checkout_start: 0,
    funnel_payment_complete: 0,
    funnel_dossier_download: 0,
    funnel_signup_handoff: 0,
  });

  const tierTotals: Record<DossierTier, Record<FunnelStageName, number>> = {
    TIER_1_FACTUAL: emptyStageCounts(),
    TIER_2_FEASIBILITY: emptyStageCounts(),
    unknown: emptyStageCounts(),
  };

  const stageBuckets = new Map<
    FunnelStageName,
    { total: number; clientCount: number; serverCount: number; byTier: Record<DossierTier, number> }
  >();

  for (const stage of FUNNEL_STAGE_NAMES) {
    stageBuckets.set(stage, {
      total: 0,
      clientCount: 0,
      serverCount: 0,
      byTier: { TIER_1_FACTUAL: 0, TIER_2_FEASIBILITY: 0, unknown: 0 },
    });
  }

  for (const record of records) {
    const bucket = stageBuckets.get(record.event);
    if (!bucket) continue;
    const tier: DossierTier =
      record.dossier_tier && ALLOWED_DOSSIER_TIERS.has(record.dossier_tier)
        ? record.dossier_tier
        : 'unknown';
    bucket.total += 1;
    if (record.source === 'server') {
      bucket.serverCount += 1;
    } else {
      bucket.clientCount += 1;
    }
    bucket.byTier[tier] += 1;
    tierTotals[tier][record.event] += 1;
  }

  const stages: FunnelStageSummary[] = FUNNEL_STAGE_NAMES.map((stage, index) => {
    const bucket = stageBuckets.get(stage)!;
    let conversionFromPreviousPct: number | null = null;
    if (index > 0) {
      const prevStage = FUNNEL_STAGE_NAMES[index - 1];
      const prevTotal = stageBuckets.get(prevStage)?.total ?? 0;
      conversionFromPreviousPct =
        prevTotal > 0 ? Math.round((bucket.total / prevTotal) * 10000) / 100 : null;
    }
    return {
      stage,
      total: bucket.total,
      clientCount: bucket.clientCount,
      serverCount: bucket.serverCount,
      byTier: bucket.byTier,
      conversionFromPreviousPct,
    };
  });

  return {
    generatedAt: now.toISOString(),
    totalEvents: records.length,
    stages,
    tierTotals,
  };
}

/** Express handler for GET /api/analytics/funnel-summary (admin-gated). */
export function createFunnelSummaryHandler(deps: FunnelEventHandlerDeps): RequestHandler {
  return async (req: Request, res: Response) => {
    try {
      const rawLimit = Number(req.query.limit ?? 500);
      const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(rawLimit, MAX_IN_MEMORY_RECORDS)) : 500;
      const records = await deps.store.listRecent(limit);
      const now = deps.now ? deps.now() : new Date();
      return res.status(200).json(aggregateFunnelConversionRates(records, now));
    } catch (err) {
      console.error('[FUNNEL_ANALYTICS] Failed to build funnel summary:', err);
      return res.status(500).json({ error: 'Unable to compute funnel summary.' });
    }
  };
}
