/**
 * ============================================================
 * FILE: scripts/backfill-tenant-caps.ts
 * PURPOSE:
 *   Idempotent, dry-run-capable Firestore backfill script that reconciles
 *   `tenants/{tenantId}.maxUsers` documents against `SubscriptionStore`
 *   and `PLAN_CATALOG`.
 *
 * RESPONSIBILITIES:
 *   - Align free-tier organization tenants with `PLAN_CATALOG.free.maxUsers` (2)
 *   - Record an explicit `grandfatheredMaxUsers` cap equal to `currentUsers`
 *     for legacy free pilot workspaces with more than 2 existing members so
 *     existing members stay active while new invites require an upgrade
 *   - Skip paid Enterprise tenants untouched and never downgrade any tenant
 *     with an active `pro`, `team`, or `enterprise` subscription
 *   - Support `--dry-run` and `--batch-size` CLI options
 *   - Export `backfillTenantCaps` for deterministic unit tests
 *
 * ARCHITECTURE ROLE:
 *   Operational migration tooling invoked via:
 *     `npx tsx scripts/backfill-tenant-caps.ts --dry-run`
 *     `npx tsx scripts/backfill-tenant-caps.ts`
 *
 * KEY ELEMENTS:
 *   - backfillTenantCaps
 *   - TenantCapBackfillSummary
 *   - TenantCapDecision
 *
 * DEPENDENCIES:
 *   - firebase-admin/app, firebase-admin/firestore
 *   - node:fs, node:path, node:url
 *   - ../src/services/billing/SubscriptionStore.ts
 *   - ../src/services/billing/planCatalog.ts
 *   - ../src/services/billing/types.ts
 *
 * DATA FLOW:
 *   Input:
 *     Firestore `tenants` and `subscriptions` collections
 *   Output:
 *     Batched Firestore updates reconciling `maxUsers` (and `grandfatheredMaxUsers`
 *     for grandfathered free pilot workspaces), plus structured JSON summary
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created to remediate legacy `maxUsers: 50` tenant records.
 *
 * AI AGENT NOTES:
 *   - Guard CLI execution behind an explicit entrypoint check so importing
 *     `backfillTenantCaps` in unit tests never boots Firebase.
 * ============================================================
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { SubscriptionStore } from '../src/services/billing/SubscriptionStore.ts';
import { PLAN_CATALOG, isPaidPlanTier } from '../src/services/billing/planCatalog.ts';
import { isPlanTier, type PlanTier } from '../src/services/billing/types.ts';

export const DEFAULT_BACKFILL_BATCH_SIZE = 400;

export interface TenantDocData {
  id?: string;
  tenantId?: string;
  name?: string;
  workspaceType?: 'personal' | 'organization' | string;
  maxUsers?: number;
  currentUsers?: number;
  grandfatheredMaxUsers?: number;
  updatedAt?: string;
  [key: string]: unknown;
}

export interface TenantBackfillDocRefLike {
  id: string;
}

export interface TenantBackfillDocSnapshotLike {
  id: string;
  exists?: boolean;
  ref: TenantBackfillDocRefLike;
  data(): TenantDocData | undefined;
}

export interface TenantBackfillBatchLike {
  update(ref: TenantBackfillDocRefLike, data: Record<string, unknown>): void;
  commit(): Promise<unknown>;
}

export interface TenantBackfillFirestoreLike {
  collection(name: string): {
    get(): Promise<{
      docs?: TenantBackfillDocSnapshotLike[];
      forEach(cb: (doc: TenantBackfillDocSnapshotLike) => void): void;
    }>;
    doc(id: string): {
      get(): Promise<{
        exists: boolean;
        data(): unknown;
      }>;
    };
  };
  batch(): TenantBackfillBatchLike;
  runTransaction?: <T>(updateFunction: (transaction: any) => Promise<T>) => Promise<T>;
}

export interface TenantCapBackfillOptions {
  dryRun?: boolean;
  batchSize?: number;
  nowIso?: string;
}

export interface AffectedTenantReport {
  tenantId: string;
  planId: PlanTier;
  action: 'set_free_cap' | 'grandfather_free_pilot' | 'sync_paid_cap_up';
  previousMaxUsers: number | null;
  nextMaxUsers: number;
  currentUsers: number;
  grandfatheredMaxUsers?: number;
}

export interface TenantCapBackfillSummary {
  dryRun: boolean;
  scanned: number;
  updated: number;
  updatedFreeToPlanCap: number;
  grandfatheredFreeTenants: number;
  updatedPaidUpward: number;
  skippedPaidEnterprise: number;
  skippedPaidSubscription: number;
  skippedPersonal: number;
  skippedUpToDate: number;
  batchesCommitted: number;
  affectedTenants: AffectedTenantReport[];
}

function normalizePositiveInt(value: unknown, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.floor(n);
}

function parseOptionalNumber(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.floor(value);
}

/**
 * Reconciles `tenants/{tenantId}.maxUsers` against `SubscriptionStore` and `PLAN_CATALOG`.
 * Pure against `TenantBackfillFirestoreLike` for deterministic unit testing.
 */
export async function backfillTenantCaps(
  db: TenantBackfillFirestoreLike,
  options: TenantCapBackfillOptions = {},
): Promise<TenantCapBackfillSummary> {
  const dryRun = options.dryRun ?? false;
  const batchSize = Math.min(500, Math.max(1, options.batchSize ?? DEFAULT_BACKFILL_BATCH_SIZE));
  const nowIso = options.nowIso ?? new Date().toISOString();

  const subStore = new SubscriptionStore({
    db: {
      collection: (name: string) => db.collection(name),
      runTransaction:
        db.runTransaction ??
        (async () => {
          throw new Error('runTransaction is not required for read-only SubscriptionStore lookup');
        }),
    },
  });

  const snapshot = await db.collection('tenants').get();
  const docs: TenantBackfillDocSnapshotLike[] = [];
  snapshot.forEach((doc) => docs.push(doc));

  const summary: TenantCapBackfillSummary = {
    dryRun,
    scanned: docs.length,
    updated: 0,
    updatedFreeToPlanCap: 0,
    grandfatheredFreeTenants: 0,
    updatedPaidUpward: 0,
    skippedPaidEnterprise: 0,
    skippedPaidSubscription: 0,
    skippedPersonal: 0,
    skippedUpToDate: 0,
    batchesCommitted: 0,
    affectedTenants: [],
  };

  let batch = db.batch();
  let pendingInBatch = 0;

  const queueUpdate = async (
    ref: TenantBackfillDocRefLike,
    patch: Record<string, unknown>,
  ): Promise<void> => {
    summary.updated += 1;
    if (dryRun) return;
    batch.update(ref, patch);
    pendingInBatch += 1;
    if (pendingInBatch >= batchSize) {
      await batch.commit();
      summary.batchesCommitted += 1;
      batch = db.batch();
      pendingInBatch = 0;
    }
  };

  const freeCap = PLAN_CATALOG.free.maxUsers;

  for (const doc of docs) {
    const tenantId = doc.id;
    const data = doc.data() || {};
    const existingMaxUsers = parseOptionalNumber(data.maxUsers);
    const existingGrandfathered = parseOptionalNumber(data.grandfatheredMaxUsers);
    const currentUsers = normalizePositiveInt(data.currentUsers, 1);

    const subscription = await subStore.getSubscription(tenantId);
    const hasActiveSubscription = Boolean(subscription && subscription.status === 'active');

    // 1. Always skip active paid Enterprise tenants untouched.
    if (hasActiveSubscription && subscription?.planId === 'enterprise') {
      summary.skippedPaidEnterprise += 1;
      continue;
    }

    // 2. Never downgrade any tenant with an active paid Pro or Team subscription.
    if (hasActiveSubscription && subscription && isPaidPlanTier(subscription.planId)) {
      const planCap =
        parseOptionalNumber(subscription.maxUsers) ?? PLAN_CATALOG[subscription.planId].maxUsers;
      if (existingMaxUsers !== null && existingMaxUsers >= planCap) {
        summary.skippedPaidSubscription += 1;
        continue;
      }

      summary.updatedPaidUpward += 1;
      summary.affectedTenants.push({
        tenantId,
        planId: subscription.planId,
        action: 'sync_paid_cap_up',
        previousMaxUsers: existingMaxUsers,
        nextMaxUsers: planCap,
        currentUsers,
      });
      await queueUpdate(doc.ref, {
        maxUsers: planCap,
        updatedAt: nowIso,
      });
      continue;
    }

    // 3. Preserve single-seat personal workspaces already capped at 1.
    if (data.workspaceType === 'personal' && existingMaxUsers === 1) {
      summary.skippedPersonal += 1;
      continue;
    }

    // 4. Free-tier reconciliation (no subscription, free plan, or inactive subscription).
    const resolvedPlanId: PlanTier =
      hasActiveSubscription && subscription && isPlanTier(subscription.planId)
        ? subscription.planId
        : 'free';

    if (currentUsers > freeCap) {
      // Legacy pilot workspace with > 2 existing members: grandfather at currentUsers
      // so existing members remain active while new invites require an upgrade.
      if (existingMaxUsers === currentUsers && existingGrandfathered === currentUsers) {
        summary.skippedUpToDate += 1;
        continue;
      }

      summary.grandfatheredFreeTenants += 1;
      summary.affectedTenants.push({
        tenantId,
        planId: resolvedPlanId,
        action: 'grandfather_free_pilot',
        previousMaxUsers: existingMaxUsers,
        nextMaxUsers: currentUsers,
        currentUsers,
        grandfatheredMaxUsers: currentUsers,
      });
      await queueUpdate(doc.ref, {
        maxUsers: currentUsers,
        grandfatheredMaxUsers: currentUsers,
        updatedAt: nowIso,
      });
      continue;
    }

    // Free tenant with <= 2 members -> align maxUsers to PLAN_CATALOG.free.maxUsers (2).
    if (existingMaxUsers === freeCap && existingGrandfathered === null) {
      summary.skippedUpToDate += 1;
      continue;
    }

    summary.updatedFreeToPlanCap += 1;
    summary.affectedTenants.push({
      tenantId,
      planId: resolvedPlanId,
      action: 'set_free_cap',
      previousMaxUsers: existingMaxUsers,
      nextMaxUsers: freeCap,
      currentUsers,
    });
    await queueUpdate(doc.ref, {
      maxUsers: freeCap,
      updatedAt: nowIso,
    });
  }

  if (!dryRun && pendingInBatch > 0) {
    await batch.commit();
    summary.batchesCommitted += 1;
  }

  return summary;
}

function initFirebaseAdmin(): ReturnType<typeof getFirestore> {
  if (getApps().length === 0) {
    const keyPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;
    if (keyPath && fs.existsSync(keyPath)) {
      const serviceAccount = JSON.parse(fs.readFileSync(keyPath, 'utf8'));
      initializeApp({ credential: cert(serviceAccount) });
    } else {
      const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
      const projectId = fs.existsSync(configPath)
        ? JSON.parse(fs.readFileSync(configPath, 'utf8')).projectId
        : process.env.GOOGLE_CLOUD_PROJECT;
      initializeApp(projectId ? { projectId } : undefined);
    }
  }
  return getFirestore();
}

export function parseCliArgs(argv: string[]): { dryRun: boolean; batchSize: number } {
  let dryRun = false;
  let batchSize = DEFAULT_BACKFILL_BATCH_SIZE;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg === '--batch-size' && argv[i + 1]) {
      const parsed = Number(argv[i + 1]);
      if (Number.isFinite(parsed) && parsed > 0) {
        batchSize = Math.min(500, Math.floor(parsed));
      }
      i += 1;
    }
  }

  return { dryRun, batchSize };
}

async function runCli(): Promise<void> {
  const { dryRun, batchSize } = parseCliArgs(process.argv.slice(2));
  const db = initFirebaseAdmin();

  console.log(
    `[backfill-tenant-caps] Starting (dryRun=${dryRun}, batchSize=${batchSize}, freeCap=${PLAN_CATALOG.free.maxUsers})`,
  );

  const summary = await backfillTenantCaps(db as unknown as TenantBackfillFirestoreLike, {
    dryRun,
    batchSize,
  });

  console.log(JSON.stringify(summary, null, 2));
}

const isDirectExecution =
  process.argv[1] !== undefined && pathToFileURL(process.argv[1]).href === import.meta.url;

if (isDirectExecution) {
  runCli().catch((err) => {
    console.error('[backfill-tenant-caps] Fatal error:', err);
    process.exit(1);
  });
}
