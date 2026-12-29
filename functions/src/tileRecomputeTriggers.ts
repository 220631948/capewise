/**
 * ============================================================
 * FILE: functions/src/tileRecomputeTriggers.ts
 * PURPOSE:
 *   Firestore v2 document triggers watching creates, updates, and deletes
 *   on `erfs/{erfId}` and `property_data/{docId}` to enqueue coalesced
 *   `_jobs` `tile_recompute` jobs whenever overlay-projected parcel
 *   fields change for a valid tenant.
 *
 * RESPONSIBILITIES:
 *   - Validate tenantId strictly via TENANT_ID_PATTERN so legacy global
 *     documents with empty/invalid tenantId are ignored and cross-tenant
 *     boundaries are never violated
 *   - Filter updates to overlay-projected fields only (`erfNumber`,
 *     `valuation`, `valuationZar`, `risk`, `propertyType`, `allotmentArea`,
 *     `coordinates`, `location`) using deep value comparison
 *   - Coalesce duplicate pending rebuild requests per tenant using
 *     deterministic `_jobs` document slots so burst parcel writes produce
 *     bounded Firestore writes
 *   - Export `onErfOverlayChanged` and `onPropertyDataOverlayChanged`
 *     Firestore v2 triggers for deployment via `functions/src/index.ts`
 *
 * ARCHITECTURE ROLE:
 *   Event-driven Cloud Functions trigger layer feeding the asynchronous
 *   `_jobs` `tile_recompute` queue consumed by `src/backend/tenantOverlayWorker.ts`.
 *   Self-contained inside `functions/` (no cross-package imports from `src/`).
 *
 * KEY ELEMENTS:
 *   - OVERLAY_PROJECTED_FIELDS
 *   - isValidTenantId
 *   - hasOverlayProjectedFieldChanged
 *   - enqueueCoalescedTileRecompute
 *   - handleOverlayDocumentWrite
 *   - onErfOverlayChanged, onPropertyDataOverlayChanged
 *
 * DEPENDENCIES:
 *   - firebase-functions/v2/firestore (`onDocumentWritten`)
 *   - ./admin (`getAdminDb`)
 *
 * DATA FLOW:
 *   Input: Firestore write events on `erfs/{erfId}` or `property_data/{docId}`
 *   Output: Coalesced `_jobs/tile_recompute_pending_{tenantId}` (or `_next_`)
 *           document when an overlay-relevant change occurs for a valid tenant
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial implementation wiring `erfs` and `property_data`
 *     Firestore v2 triggers with overlay-field filtering and per-tenant
 *     coalescing.
 *
 * AI AGENT NOTES:
 *   - Keep `functions/` independent of `src/` (`functions/AGENTS.md`).
 *   - Never log or store storage credentials or SAS URLs in `_jobs`.
 * ============================================================
 */
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { getAdminDb } from './admin';

export const TENANT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

export const OVERLAY_PROJECTED_FIELDS = [
  'erfNumber',
  'valuation',
  'valuationZar',
  'risk',
  'propertyType',
  'allotmentArea',
  'coordinates',
  'location',
] as const;

export type OverlaySourceCollection = 'erfs' | 'property_data';

export interface TriggerDocSnapshotLike {
  id: string;
  exists?: boolean;
  data: () => Record<string, unknown> | undefined;
}

export interface TriggerDocRefLike {
  get: () => Promise<TriggerDocSnapshotLike>;
  set: (data: Record<string, unknown>, options?: { merge?: boolean }) => Promise<unknown>;
}

export interface TriggerTransactionLike {
  get: (ref: TriggerDocRefLike) => Promise<TriggerDocSnapshotLike>;
  set: (ref: TriggerDocRefLike, data: Record<string, unknown>, options?: { merge?: boolean }) => unknown;
}

export interface TriggerFirestoreLike {
  collection: (path: string) => {
    doc: (id: string) => TriggerDocRefLike;
  };
  runTransaction?: <T>(
    updateFunction: (transaction: TriggerTransactionLike) => Promise<T>,
  ) => Promise<T>;
}

export interface EnqueueCoalescedResult {
  jobId: string;
  tenantId: string;
  coalesced: boolean;
}

export interface OverlayWriteTriggerResult {
  enqueued: EnqueueCoalescedResult[];
  skippedReason?: 'invalid_tenant' | 'no_overlay_field_change';
}

export function isValidTenantId(value: unknown): value is string {
  return typeof value === 'string' && TENANT_ID_PATTERN.test(value) && !value.includes('..');
}

export function buildPendingTileRecomputeJobId(tenantId: string): string {
  return `tile_recompute_pending_${tenantId}`;
}

export function buildNextTileRecomputeJobId(tenantId: string): string {
  return `tile_recompute_next_${tenantId}`;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Deep structural equality for overlay-projected field values (primitives,
 * nested coordinate arrays, valuation/risk/location objects, Date/Timestamp).
 */
export function overlayFieldValuesEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (a === null || b === null || a === undefined || b === undefined) {
    return a === b;
  }
  if (typeof a !== typeof b) return false;

  if (a instanceof Date && b instanceof Date) {
    return a.getTime() === b.getTime();
  }

  if (
    typeof (a as { toMillis?: unknown }).toMillis === 'function' &&
    typeof (b as { toMillis?: unknown }).toMillis === 'function'
  ) {
    return (
      (a as { toMillis: () => number }).toMillis() ===
      (b as { toMillis: () => number }).toMillis()
    );
  }

  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
      return false;
    }
    for (let i = 0; i < a.length; i += 1) {
      if (!overlayFieldValuesEqual(a[i], b[i])) return false;
    }
    return true;
  }

  if (isPlainObject(a) && isPlainObject(b)) {
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    if (keysA.length !== keysB.length) return false;
    for (const key of keysA) {
      if (!Object.prototype.hasOwnProperty.call(b, key)) return false;
      if (!overlayFieldValuesEqual(a[key], b[key])) return false;
    }
    return true;
  }

  return false;
}

/**
 * Return true when any overlay-projected field differs between `before` and `after`.
 * - On create (`before === undefined`): true if any projected field is defined on `after`.
 * - On delete (`after === undefined`): true if any projected field was defined on `before`.
 * - On update: true if any projected field's value changed.
 */
export function hasOverlayProjectedFieldChanged(
  before: Record<string, unknown> | undefined,
  after: Record<string, unknown> | undefined,
): boolean {
  for (const field of OVERLAY_PROJECTED_FIELDS) {
    const prevVal = before?.[field];
    const nextVal = after?.[field];
    if (!overlayFieldValuesEqual(prevVal, nextVal)) {
      return true;
    }
  }
  return false;
}

function extractAffectedPoint(
  doc: Record<string, unknown> | undefined,
): { lat: number; lng: number } | null {
  const loc = doc?.location as Record<string, unknown> | undefined;
  if (
    loc &&
    typeof loc.lat === 'number' &&
    typeof loc.lng === 'number' &&
    Number.isFinite(loc.lat) &&
    Number.isFinite(loc.lng) &&
    loc.lat >= -90 &&
    loc.lat <= 90 &&
    loc.lng >= -180 &&
    loc.lng <= 180 &&
    !(loc.lat === 0 && loc.lng === 0)
  ) {
    return { lat: loc.lat, lng: loc.lng };
  }
  return null;
}

/**
 * Coalesce duplicate pending `tile_recompute` jobs per tenant using two
 * deterministic `_jobs` document slots (`pending` + `next` if `pending` is
 * currently `processing`). Guarantees at most 2 `_jobs` documents per tenant
 * regardless of write burst volume.
 */
export async function enqueueCoalescedTileRecompute(
  db: TriggerFirestoreLike,
  tenantId: string,
  options: {
    reason: string;
    affectedPoint?: { lat: number; lng: number } | null;
    now?: () => Date;
  },
): Promise<EnqueueCoalescedResult> {
  if (!isValidTenantId(tenantId)) {
    throw new Error('Invalid tenantId.');
  }

  const jobsCollection = db.collection('_jobs');
  const primaryJobId = buildPendingTileRecomputeJobId(tenantId);
  const nextJobId = buildNextTileRecomputeJobId(tenantId);
  const primaryRef = jobsCollection.doc(primaryJobId);
  const nextRef = jobsCollection.doc(nextJobId);
  const nowIso = (options.now ? options.now() : new Date()).toISOString();

  const buildPayload = (): Record<string, unknown> => ({
    type: 'tile_recompute',
    tenantId,
    affectedPoint: options.affectedPoint ?? null,
    reason: options.reason,
    status: 'pending',
    createdAt: nowIso,
    updatedAt: nowIso,
  });

  if (typeof db.runTransaction === 'function') {
    return db.runTransaction(async (tx) => {
      const [primarySnap, nextSnap] = await Promise.all([
        tx.get(primaryRef),
        tx.get(nextRef),
      ]);
      const primaryData = primarySnap.exists === false ? undefined : primarySnap.data();
      const nextData = nextSnap.exists === false ? undefined : nextSnap.data();

      if (primaryData?.status === 'pending') {
        return { jobId: primaryJobId, tenantId, coalesced: true };
      }

      if (primaryData?.status === 'processing') {
        if (nextData?.status === 'pending') {
          return { jobId: nextJobId, tenantId, coalesced: true };
        }
        tx.set(nextRef, buildPayload(), { merge: false });
        return { jobId: nextJobId, tenantId, coalesced: false };
      }

      tx.set(primaryRef, buildPayload(), { merge: false });
      return { jobId: primaryJobId, tenantId, coalesced: false };
    });
  }

  const primarySnap = await primaryRef.get();
  const primaryData = primarySnap.exists === false ? undefined : primarySnap.data();
  if (primaryData?.status === 'pending') {
    return { jobId: primaryJobId, tenantId, coalesced: true };
  }

  if (primaryData?.status === 'processing') {
    const nextSnap = await nextRef.get();
    const nextData = nextSnap.exists === false ? undefined : nextSnap.data();
    if (nextData?.status === 'pending') {
      return { jobId: nextJobId, tenantId, coalesced: true };
    }
    await nextRef.set(buildPayload(), { merge: false });
    return { jobId: nextJobId, tenantId, coalesced: false };
  }

  await primaryRef.set(buildPayload(), { merge: false });
  return { jobId: primaryJobId, tenantId, coalesced: false };
}

/**
 * Pure handler for `erfs/{erfId}` and `property_data/{docId}` create, update,
 * and delete events.
 */
export async function handleOverlayDocumentWrite(
  collection: OverlaySourceCollection,
  docId: string,
  before: Record<string, unknown> | undefined,
  after: Record<string, unknown> | undefined,
  db: TriggerFirestoreLike = getAdminDb() as unknown as TriggerFirestoreLike,
  now?: () => Date,
): Promise<OverlayWriteTriggerResult> {
  const beforeTenant = isValidTenantId(before?.tenantId) ? before.tenantId : null;
  const afterTenant = isValidTenantId(after?.tenantId) ? after.tenantId : null;

  const isCreate = !before && Boolean(after);
  const isDelete = Boolean(before) && !after;
  const tenantChanged = Boolean(before && after && beforeTenant !== afterTenant);

  const targetTenants = new Set<string>();
  if (isCreate && afterTenant) {
    targetTenants.add(afterTenant);
  } else if (isDelete && beforeTenant) {
    targetTenants.add(beforeTenant);
  } else if (before && after) {
    if (tenantChanged) {
      if (beforeTenant) targetTenants.add(beforeTenant);
      if (afterTenant) targetTenants.add(afterTenant);
    } else if (afterTenant) {
      targetTenants.add(afterTenant);
    }
  }

  if (targetTenants.size === 0) {
    return { enqueued: [], skippedReason: 'invalid_tenant' };
  }

  const overlayChanged = tenantChanged
    ? hasOverlayProjectedFieldChanged(undefined, before) ||
      hasOverlayProjectedFieldChanged(undefined, after)
    : hasOverlayProjectedFieldChanged(before, after);

  if (!overlayChanged) {
    return { enqueued: [], skippedReason: 'no_overlay_field_change' };
  }

  const eventKind = isCreate ? 'create' : isDelete ? 'delete' : 'update';
  const reason = `firestore_${collection}_${eventKind}:${docId}`;
  const affectedPoint = extractAffectedPoint(after ?? before);

  const enqueued: EnqueueCoalescedResult[] = [];
  for (const tenantId of targetTenants) {
    const result = await enqueueCoalescedTileRecompute(db, tenantId, {
      reason,
      affectedPoint,
      now,
    });
    enqueued.push(result);
  }

  return { enqueued };
}

export const onErfOverlayChanged = onDocumentWritten('erfs/{erfId}', async (event) => {
  const before = event.data?.before.exists ? event.data.before.data() : undefined;
  const after = event.data?.after.exists ? event.data.after.data() : undefined;
  await handleOverlayDocumentWrite('erfs', event.params.erfId, before, after);
});

export const onPropertyDataOverlayChanged = onDocumentWritten(
  'property_data/{docId}',
  async (event) => {
    const before = event.data?.before.exists ? event.data.before.data() : undefined;
    const after = event.data?.after.exists ? event.data.after.data() : undefined;
    await handleOverlayDocumentWrite('property_data', event.params.docId, before, after);
  },
);
