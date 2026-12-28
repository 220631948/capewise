/**
 * ============================================================
 * FILE: src/server/commercial/CommercialFulfillmentWorker.ts
 * PURPOSE:
 *   Background worker for asynchronous commercial & single-parcel
 *   sealed PDF dossier fulfillment with atomic lease claiming,
 *   bounded exponential-backoff retries, and dead-letter alerting.
 *
 * RESPONSIBILITIES:
 *   - Claim pending/retrying/expired-lease jobs atomically via Firestore transactions
 *   - Enrich parcel metadata via CoCT lookup (non-fatal on upstream timeout)
 *   - Generate exactly one sealed PDF, upload one blob, and persist one ReportSealRecord
 *   - Mint the authoritative HMAC entitlement token bound to the winning sealId
 *   - Atomically update commercial_transactions/{pspReference} to PAID and fulfillment_jobs/{jobId} to COMPLETED
 *   - Retry transient failures with bounded exponential backoff without duplicating /transactions receipts
 *   - Transition exhausted jobs to DEAD_LETTER and emit operational alerts + recovery helpers
 *
 * ARCHITECTURE ROLE:
 *   Server-side background worker wired in server.ts. Decouples slow external
 *   parcel lookups, PDF generation, and Azure Blob uploads from payment webhooks.
 *
 * KEY ELEMENTS:
 *   - FulfillmentJobRecord, FulfillmentProcessOutcome
 *   - CommercialFulfillmentWorker (processJob, drainDueJobs, enqueueHint, start, stop, requeueDeadLetterJob)
 *
 * DEPENDENCIES:
 *   - ./commercialArtifactService.js (ArtifactBlobStore, fulfillAndStoreSealedDossier)
 *   - ./coctErfLookupService.js (lookupLiveCoctErf)
 *   - ../../services/commercial/PaymentGatewayService.js (DossierProfile, FulfillmentJobStatus)
 *   - ../../services/reports/ReportSealStore.js (ReportSealStore)
 *
 * DATA FLOW:
 *   Input: Queued job in /fulfillment_jobs/{jobId} created atomically by payment webhook
 *   Output: Sealed PDF in Azure Blob Storage, seal in /report_seals, PAID order with matching sealId & entitlementToken
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created asynchronous fulfillment worker with atomic lease claiming,
 *     exponential backoff retries, and dead-letter alerting.
 *
 * AI AGENT NOTES:
 *   - Never mutate or duplicate immutable /transactions/{txId} ledger receipts on retry or failure.
 *   - Never include undefined values in Firestore write payloads.
 * ============================================================
 */

import crypto from 'node:crypto';
import type { DossierProfile, FulfillmentJobStatus } from '../../services/commercial/PaymentGatewayService.js';
import { ReportSealStore } from '../../services/reports/ReportSealStore.js';
import {
  fulfillAndStoreSealedDossier,
  type ArtifactBlobStore,
  type FulfillSealedDossierParams,
  type FulfillSealedDossierResult,
} from './commercialArtifactService.js';
import { lookupLiveCoctErf } from './coctErfLookupService.js';

export interface FulfillmentJobRecord {
  id: string;
  pspReference: string;
  sessionId: string;
  transactionId: string;
  invoiceNumber: string | null;
  status: FulfillmentJobStatus;
  attempts: number;
  maxAttempts: number;
  nextAttemptAt: string;
  leaseExpiresAt: string | null;
  workerId: string | null;
  buyerEmail: string;
  uid: string | null;
  tenantId: string;
  erfNumber: string;
  suburb: string;
  profile: DossierProfile;
  sg26: string | null;
  amountZar: number;
  sealId: string | null;
  shortCode: string | null;
  blobPath: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  deadLetteredAt: string | null;
}

export interface FulfillmentDocSnapshot {
  exists: boolean;
  id?: string;
  data: () => unknown;
}

export interface FulfillmentDocRef {
  get: () => Promise<FulfillmentDocSnapshot>;
  set: (data: Record<string, unknown>) => Promise<unknown> | unknown;
}

export interface FulfillmentQuery {
  limit?: (n: number) => FulfillmentQuery;
  get: () => Promise<{ empty: boolean; docs: Array<{ id: string; data: () => unknown }> }>;
}

export interface FulfillmentTransaction {
  get: (ref: FulfillmentDocRef) => Promise<FulfillmentDocSnapshot>;
  set: (ref: FulfillmentDocRef, data: Record<string, unknown>) => Promise<unknown> | unknown;
}

export interface FulfillmentWorkerFirestore {
  collection: (name: string) => {
    doc: (id: string) => FulfillmentDocRef;
    where?: (field: string, op: string, val: unknown) => FulfillmentQuery;
  };
  runTransaction: <T>(updateFunction: (transaction: FulfillmentTransaction) => Promise<T>) => Promise<T>;
}

export interface FulfillmentTokenIssuer {
  issueEntitlementToken(params: {
    sealId: string;
    buyerEmail: string;
    uid?: string;
    sg26?: string;
    profile?: DossierProfile;
    durationHours?: number;
  }): string;
}

export interface CommercialFulfillmentWorkerDeps {
  getDb: () => FulfillmentWorkerFirestore | null;
  getBlobStore: () => ArtifactBlobStore | null;
  getTokenIssuer: () => FulfillmentTokenIssuer | null;
  lookupParcel?: typeof lookupLiveCoctErf;
  fulfillDossier?: (
    params: FulfillSealedDossierParams,
    deps: { sealStore: ReportSealStore; blobStore: ArtifactBlobStore }
  ) => Promise<FulfillSealedDossierResult>;
  onDeadLetter?: (job: FulfillmentJobRecord, error: Error) => void | Promise<void>;
  workerId?: string;
  pollIntervalMs?: number;
  leaseMs?: number;
  baseBackoffMs?: number;
  maxBackoffMs?: number;
  defaultMaxAttempts?: number;
  now?: () => Date;
}

export type FulfillmentProcessOutcome =
  | { outcome: 'completed'; jobId: string; sealId: string; shortCode: string; entitlementToken: string }
  | { outcome: 'already_completed'; jobId: string; sealId: string | null }
  | { outcome: 'retrying'; jobId: string; attempts: number; nextAttemptAt: string; error: string }
  | { outcome: 'dead_letter'; jobId: string; attempts: number; error: string }
  | { outcome: 'skipped'; jobId: string; reason: string };

const DEFAULT_POLL_INTERVAL_MS = 10_000;
const DEFAULT_LEASE_MS = 60_000;
const DEFAULT_BASE_BACKOFF_MS = 5_000;
const DEFAULT_MAX_BACKOFF_MS = 300_000;
const DEFAULT_MAX_ATTEMPTS = 5;

export function computeFulfillmentBackoffMs(
  attemptNumber: number,
  baseBackoffMs = DEFAULT_BASE_BACKOFF_MS,
  maxBackoffMs = DEFAULT_MAX_BACKOFF_MS
): number {
  const safeAttempt = Math.max(1, Math.floor(attemptNumber));
  const raw = baseBackoffMs * Math.pow(2, safeAttempt - 1);
  return Math.min(raw, maxBackoffMs);
}

export class CommercialFulfillmentWorker {
  private readonly workerId: string;
  private readonly pollIntervalMs: number;
  private readonly leaseMs: number;
  private readonly baseBackoffMs: number;
  private readonly maxBackoffMs: number;
  private readonly defaultMaxAttempts: number;
  private readonly nowFn: () => Date;
  private readonly lookupParcel: typeof lookupLiveCoctErf;
  private readonly fulfillDossier: (
    params: FulfillSealedDossierParams,
    deps: { sealStore: ReportSealStore; blobStore: ArtifactBlobStore }
  ) => Promise<FulfillSealedDossierResult>;

  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private isDraining = false;

  constructor(private readonly deps: CommercialFulfillmentWorkerDeps) {
    this.workerId = deps.workerId || `worker_${crypto.randomBytes(4).toString('hex')}`;
    this.pollIntervalMs = deps.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
    this.leaseMs = deps.leaseMs ?? DEFAULT_LEASE_MS;
    this.baseBackoffMs = deps.baseBackoffMs ?? DEFAULT_BASE_BACKOFF_MS;
    this.maxBackoffMs = deps.maxBackoffMs ?? DEFAULT_MAX_BACKOFF_MS;
    this.defaultMaxAttempts = deps.defaultMaxAttempts ?? DEFAULT_MAX_ATTEMPTS;
    this.nowFn = deps.now ?? (() => new Date());
    this.lookupParcel = deps.lookupParcel ?? lookupLiveCoctErf;
    this.fulfillDossier = deps.fulfillDossier ?? fulfillAndStoreSealedDossier;
  }

  /**
   * Start background polling for due or leased-expired fulfillment jobs.
   * Timer is unref'd so it never prevents graceful process exit.
   */
  start(): void {
    if (this.pollTimer) return;
    this.pollTimer = setInterval(() => {
      void this.drainDueJobs().catch((err) => {
        console.warn('[FULFILLMENT_WORKER] Background poll cycle failed:', err?.message || err);
      });
    }, this.pollIntervalMs);
    if (typeof this.pollTimer.unref === 'function') {
      this.pollTimer.unref();
    }
  }

  stop(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  /**
   * Non-blocking hint triggered right after a webhook atomically enqueues a job.
   * Schedules background processing on the next turn without delaying the HTTP response.
   */
  enqueueHint(jobId: string): void {
    const cleanId = String(jobId || '').trim();
    if (!cleanId) return;
    setImmediate(() => {
      void this.processJob(cleanId).catch((err) => {
        console.warn('[FULFILLMENT_WORKER] Background job hint failed:', cleanId, err?.message || err);
      });
    });
  }

  /**
   * Atomically claim a single fulfillment job for processing.
   * Returns the claimed job record, or null if not found, terminal, not yet due, or actively leased.
   */
  async claimJob(
    jobId: string,
    options?: { ignoreSchedule?: boolean }
  ): Promise<FulfillmentJobRecord | null> {
    const db = this.deps.getDb();
    if (!db) return null;

    const jobRef = db.collection('fulfillment_jobs').doc(jobId);
    const now = this.nowFn();
    const nowIso = now.toISOString();
    const leaseExpiresAt = new Date(now.getTime() + this.leaseMs).toISOString();

    return db.runTransaction(async (transaction) => {
      const snap = await transaction.get(jobRef);
      if (!snap.exists) {
        return null;
      }

      const job = snap.data() as FulfillmentJobRecord;
      if (job.status === 'COMPLETED' || job.status === 'DEAD_LETTER') {
        return null;
      }

      if (job.status === 'PROCESSING' && job.leaseExpiresAt && job.leaseExpiresAt > nowIso) {
        return null;
      }

      if (
        !options?.ignoreSchedule &&
        (job.status === 'PENDING' || job.status === 'RETRYING') &&
        job.nextAttemptAt &&
        job.nextAttemptAt > nowIso
      ) {
        return null;
      }

      const claimed: FulfillmentJobRecord = {
        ...job,
        status: 'PROCESSING',
        attempts: (job.attempts || 0) + 1,
        maxAttempts: job.maxAttempts || this.defaultMaxAttempts,
        workerId: this.workerId,
        leaseExpiresAt,
        updatedAt: nowIso,
      };

      await transaction.set(jobRef, claimed as unknown as Record<string, unknown>);
      return claimed;
    });
  }

  /**
   * Process a single fulfillment job end-to-end: claim -> enrich -> seal & upload ->
   * mint authoritative entitlement token -> atomically mark order PAID and job COMPLETED.
   */
  async processJob(
    jobId: string,
    options?: { ignoreSchedule?: boolean }
  ): Promise<FulfillmentProcessOutcome> {
    const db = this.deps.getDb();
    if (!db) {
      return { outcome: 'skipped', jobId, reason: 'DB_UNAVAILABLE' };
    }

    const claimed = await this.claimJob(jobId, options);
    if (!claimed) {
      return { outcome: 'skipped', jobId, reason: 'NOT_CLAIMABLE' };
    }

    const orderRef = db.collection('commercial_transactions').doc(claimed.pspReference);
    const jobRef = db.collection('fulfillment_jobs').doc(claimed.id);

    try {
      // Short-circuit if the order already has a winning seal & entitlement token
      const existingOrderSnap = await orderRef.get();
      if (existingOrderSnap.exists) {
        const existingOrder = existingOrderSnap.data() as Record<string, unknown>;
        if (existingOrder?.status === 'PAID' && existingOrder?.sealId && existingOrder?.entitlementToken) {
          const completedIso = this.nowFn().toISOString();
          await db.runTransaction(async (transaction) => {
            const latestJobSnap = await transaction.get(jobRef);
            const latestJob = latestJobSnap.exists ? (latestJobSnap.data() as FulfillmentJobRecord) : claimed;
            await transaction.set(jobRef, {
              ...latestJob,
              status: 'COMPLETED' as FulfillmentJobStatus,
              sealId: String(existingOrder.sealId),
              shortCode: existingOrder.shortCode ? String(existingOrder.shortCode) : null,
              leaseExpiresAt: null,
              lastError: null,
              completedAt: completedIso,
              updatedAt: completedIso,
            });
          });
          return {
            outcome: 'already_completed',
            jobId: claimed.id,
            sealId: String(existingOrder.sealId),
          };
        }
      }

      const blobStore = this.deps.getBlobStore();
      if (!blobStore) {
        throw new Error('ARTIFACT_STORAGE_UNAVAILABLE');
      }

      const tokenIssuer = this.deps.getTokenIssuer();
      if (!tokenIssuer) {
        throw new Error('TOKEN_ISSUER_UNAVAILABLE');
      }

      // Enrich with live CoCT parcel metadata when available (non-fatal on upstream timeout/failure)
      let liveParcel: Awaited<ReturnType<typeof lookupLiveCoctErf>> | null = null;
      if (claimed.erfNumber) {
        try {
          liveParcel = await this.lookupParcel(claimed.erfNumber, claimed.suburb);
        } catch {
          liveParcel = null;
        }
      }
      const matchedParcel = liveParcel?.status === 'found' ? liveParcel.parcel : null;

      const sealStore = new ReportSealStore({ db: db as unknown as ConstructorParameters<typeof ReportSealStore>[0]['db'] });
      const fulfilled = await this.fulfillDossier(
        {
          erfNumber: matchedParcel?.erfNumber || claimed.erfNumber,
          suburb: matchedParcel?.suburb || claimed.suburb,
          profile: claimed.profile,
          sg26Code: matchedParcel?.sg26Code || claimed.sg26 || undefined,
          extentM2: matchedParcel?.extentM2,
          zoningCode: matchedParcel?.zoning,
          address: matchedParcel?.address,
          coordinates: matchedParcel?.coordinates,
          tenantId: claimed.tenantId || 'public',
        },
        { sealStore, blobStore }
      );

      const entitlementToken = tokenIssuer.issueEntitlementToken({
        sealId: fulfilled.sealRecord.id,
        buyerEmail: claimed.buyerEmail,
        uid: claimed.uid || undefined,
        sg26: fulfilled.sealRecord.parcelId,
        profile: claimed.profile,
        durationHours: 24,
      });

      const completedNow = this.nowFn();
      const completedIso = completedNow.toISOString();
      const expiresAtIso = new Date(completedNow.getTime() + 24 * 3600 * 1000).toISOString();

      await db.runTransaction(async (transaction) => {
        const latestOrderSnap = await transaction.get(orderRef);
        const latestJobSnap = await transaction.get(jobRef);

        const latestOrder = latestOrderSnap.exists ? (latestOrderSnap.data() as Record<string, unknown>) : {};
        const latestJob = latestJobSnap.exists ? (latestJobSnap.data() as FulfillmentJobRecord) : claimed;

        await transaction.set(orderRef, {
          ...latestOrder,
          pspReference: claimed.pspReference,
          sessionId: latestOrder.sessionId || claimed.sessionId,
          amountZar: latestOrder.amountZar ?? claimed.amountZar,
          buyerEmail: latestOrder.buyerEmail || claimed.buyerEmail,
          uid: latestOrder.uid ?? claimed.uid ?? null,
          tenantId: latestOrder.tenantId || claimed.tenantId || 'public',
          erfNumber: fulfilled.sealRecord.erfNumber,
          suburb: fulfilled.sealRecord.allotmentArea,
          sg26: fulfilled.sealRecord.parcelId,
          profile: claimed.profile,
          status: 'PAID',
          paymentStatus: 'PAID',
          fulfillmentStatus: 'COMPLETED' as FulfillmentJobStatus,
          fulfillmentJobId: claimed.id,
          sealId: fulfilled.sealRecord.id,
          shortCode: fulfilled.sealRecord.shortCode,
          entitlementToken,
          fulfilledAt: completedIso,
          expiresAt: expiresAtIso,
          lastFulfillmentError: null,
          updatedAt: completedIso,
        });

        await transaction.set(jobRef, {
          ...latestJob,
          status: 'COMPLETED' as FulfillmentJobStatus,
          sealId: fulfilled.sealRecord.id,
          shortCode: fulfilled.sealRecord.shortCode,
          blobPath: fulfilled.blobPath,
          leaseExpiresAt: null,
          lastError: null,
          completedAt: completedIso,
          updatedAt: completedIso,
        });
      });

      return {
        outcome: 'completed',
        jobId: claimed.id,
        sealId: fulfilled.sealRecord.id,
        shortCode: fulfilled.sealRecord.shortCode,
        entitlementToken,
      };
    } catch (err: unknown) {
      const errorObj = err instanceof Error ? err : new Error(String(err || 'FULFILLMENT_FAILED'));
      const errorMessage = errorObj.message || 'FULFILLMENT_FAILED';
      const failNow = this.nowFn();
      const failIso = failNow.toISOString();
      const maxAttempts = claimed.maxAttempts || this.defaultMaxAttempts;
      const exhausted = claimed.attempts >= maxAttempts;

      const backoffMs = exhausted
        ? 0
        : computeFulfillmentBackoffMs(claimed.attempts, this.baseBackoffMs, this.maxBackoffMs);
      const nextAttemptAt = new Date(failNow.getTime() + backoffMs).toISOString();

      let updatedJob: FulfillmentJobRecord = claimed;

      await db.runTransaction(async (transaction) => {
        const latestJobSnap = await transaction.get(jobRef);
        const latestOrderSnap = await transaction.get(orderRef);

        const latestJob = latestJobSnap.exists ? (latestJobSnap.data() as FulfillmentJobRecord) : claimed;
        const latestOrder = latestOrderSnap.exists ? (latestOrderSnap.data() as Record<string, unknown>) : null;

        updatedJob = {
          ...latestJob,
          status: exhausted ? 'DEAD_LETTER' : 'RETRYING',
          leaseExpiresAt: null,
          nextAttemptAt: exhausted ? latestJob.nextAttemptAt : nextAttemptAt,
          lastError: errorMessage,
          deadLetteredAt: exhausted ? failIso : null,
          updatedAt: failIso,
        };

        await transaction.set(jobRef, updatedJob as unknown as Record<string, unknown>);

        if (latestOrder) {
          await transaction.set(orderRef, {
            ...latestOrder,
            fulfillmentStatus: (exhausted ? 'DEAD_LETTER' : 'RETRYING') as FulfillmentJobStatus,
            lastFulfillmentError: errorMessage,
            updatedAt: failIso,
          });
        }
      });

      if (exhausted) {
        console.error('[FULFILLMENT_DEAD_LETTER]', {
          jobId: updatedJob.id,
          pspReference: updatedJob.pspReference,
          transactionId: updatedJob.transactionId,
          attempts: updatedJob.attempts,
          maxAttempts,
          error: errorMessage,
        });
        if (this.deps.onDeadLetter) {
          try {
            await this.deps.onDeadLetter(updatedJob, errorObj);
          } catch (alertErr) {
            console.error('[FULFILLMENT_DEAD_LETTER] Alert handler failed:', alertErr);
          }
        }
        return {
          outcome: 'dead_letter',
          jobId: updatedJob.id,
          attempts: updatedJob.attempts,
          error: errorMessage,
        };
      }

      return {
        outcome: 'retrying',
        jobId: updatedJob.id,
        attempts: updatedJob.attempts,
        nextAttemptAt,
        error: errorMessage,
      };
    }
  }

  /**
   * Scan and process due PENDING, RETRYING, and expired-lease PROCESSING jobs.
   */
  async drainDueJobs(limitPerStatus = 10): Promise<FulfillmentProcessOutcome[]> {
    if (this.isDraining) return [];
    const db = this.deps.getDb();
    if (!db) return [];

    const col = db.collection('fulfillment_jobs');
    if (typeof col.where !== 'function') return [];

    this.isDraining = true;
    const results: FulfillmentProcessOutcome[] = [];

    try {
      const nowIso = this.nowFn().toISOString();
      const candidateIds = new Set<string>();

      for (const status of ['PENDING', 'RETRYING', 'PROCESSING'] as const) {
        const query = col.where('status', '==', status);
        const snap = typeof query.limit === 'function' ? await query.limit(limitPerStatus).get() : await query.get();
        if (!snap || snap.empty) continue;

        for (const doc of snap.docs) {
          const data = doc.data() as FulfillmentJobRecord;
          if (status === 'PROCESSING') {
            if (data.leaseExpiresAt && data.leaseExpiresAt <= nowIso) {
              candidateIds.add(data.id || doc.id);
            }
          } else if (!data.nextAttemptAt || data.nextAttemptAt <= nowIso) {
            candidateIds.add(data.id || doc.id);
          }
        }
      }

      for (const jobId of candidateIds) {
        const outcome = await this.processJob(jobId);
        results.push(outcome);
      }
    } finally {
      this.isDraining = false;
    }

    return results;
  }

  /**
   * Operational recovery helper: reset a DEAD_LETTER job back to PENDING for reprocessing
   * without duplicating the original /transactions ledger receipt.
   */
  async requeueDeadLetterJob(jobId: string): Promise<FulfillmentJobRecord | null> {
    const db = this.deps.getDb();
    if (!db) return null;

    const jobRef = db.collection('fulfillment_jobs').doc(jobId);
    const nowIso = this.nowFn().toISOString();

    return db.runTransaction(async (transaction) => {
      const jobSnap = await transaction.get(jobRef);
      if (!jobSnap.exists) return null;

      const job = jobSnap.data() as FulfillmentJobRecord;
      if (job.status !== 'DEAD_LETTER') {
        return null;
      }

      const orderRef = db.collection('commercial_transactions').doc(job.pspReference);
      const orderSnap = await transaction.get(orderRef);

      const requeued: FulfillmentJobRecord = {
        ...job,
        status: 'PENDING',
        attempts: 0,
        nextAttemptAt: nowIso,
        leaseExpiresAt: null,
        workerId: null,
        lastError: null,
        deadLetteredAt: null,
        updatedAt: nowIso,
      };

      await transaction.set(jobRef, requeued as unknown as Record<string, unknown>);

      if (orderSnap.exists) {
        const order = orderSnap.data() as Record<string, unknown>;
        await transaction.set(orderRef, {
          ...order,
          fulfillmentStatus: 'PENDING' as FulfillmentJobStatus,
          lastFulfillmentError: null,
          updatedAt: nowIso,
        });
      }

      return requeued;
    });
  }
}
