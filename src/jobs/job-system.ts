/**
 * ============================================================
 * FILE: src/jobs/job-system.ts
 * PURPOSE:
 *   Lightweight background job queue for CapeWise. Firespatial
 *   computation jobs (buffer, valuation, zoning), valuation update
 *   jobs, and evidence‑writing jobs off the main request cycle so
 *   that HTTP responses remain fast and long‑running spatial
 *   operations (Turf.js buffers, PostGIS queries) do not block
 *   the UI. Jobs are persisted in Firestore under the
 *   `jobs` collection and picked up by a Cloud Scheduler / Cloud
 *   Functions worker.
 *
 * RESPONSIBILITIES:
 *   -Define job types and payload schemas so every job has a
 *     consistent contract
 *   -Provide a `enqueue()` factory so services can fire-and-forget
 *     jobs without knowing Firestore document structure
 *   -Persist job metadata (id, type, payload, status, tenantId,
 *     createdAt, startedAt, completedAt, error) in Firestore
 *   -Export a `JobStatus` enum for consumers to poll or await
 *   -TenantId isolation: every job document carries the generating
 *     user's tenantId; Firestore security rules restrict read/write
 *     per AGENTS.md §3
 *   -Job lifecycle: PENDING → RUNNING → COMPLETED/FAILED;
 *     idempotent re‑enqueue on failure (max retries = 3)
 *
 * ARCHITECTURE ROLE:
 *   Imported by services (SpatialComputationService,
 *   ValuationService, ZoningService) after a computation that
 *   should be async. The service calls `enqueue()` and immediately
 *   returns a jobId to the caller; the caller can poll or subscribe
 *   to job status updates via Firestore real‑time listeners.
 *   The actual job worker (Cloud Function or sidecar process) is
 *     outside the scope of this file — it reads from the `jobs`
 *     collection and executes the appropriate logic.
 *
 * KEY ELEMENTS:
 *   -JobType enum: "compute-buffer" | "compute-valuation" |
     "determine-zoning" | "write-evidence" | "custom"
 *   -JobStatus enum: "pending" | "running" | "completed" | "failed" | "cancelled"
 *   -JobPayload union type covering all supported job shapes
 *   -JobMetadata core fields (id, type, payload, status, tenantId,
 *     createdAt, startedAt, completedAt, error, result, retries, idempotencyKey)
 *   -enqueue() factory: creates a Firestore doc, returns jobId
 *   -cancelJob(): cooperative cancellation pending/running -> cancelled
 *   -Job document ID format: "j-{timestamp}-{randomHex}" (or deterministic
 *     "j-{tenant}-{hash}" when idempotencyKey supplied)
 *
 * DEPENDENCIES:
 *   - Firebase Firestore (admin SDK or modular API)
 *   - src/types/evidence-model (Evidence, EvidenceInput, EvidenceOutput)
 *   - src/types/spatial (Wgs84Coord, ZoningCode, MunicipalValuationBand)
 *
 * DATA FLOW:
 *   Input:
 *     Job type + payload from service layer (e.g. buffer
 *     computation inputs: {propertyId, lng, lat, bufferMetres})
 *   Output:
 *     Firestore document in `jobs/{jobId}` with status="pending".
 *     The caller can:
 *     - Poll `db.collection('jobs').doc(jobId).snapshot()`
 *     - Real‑time listen for `onSnapshot` changes
 *     - Await completion via custom waiter (outside scope)
 *
 * CHANGE NOTES:
 *   - 2026-08-27: Initial job system with core job types:
     compute-buffer, compute-valuation, write-evidence.
 *   - 2026-08-27: JobStatus enum and enqueue() factory added.
 *   - 2026-08-27: TenantId field added per AGENTS.md §3 — every
 *     job is scoped to the authenticated user's tenantId.
 *   - 2026-08-27: Max retries = 3; error field stores the last
 *     error message; failed jobs can be re‑enqueued manually from
 *     the console or via the CLI.
 *
 * AI AGENT NOTES:
 *   - Call `enqueue()` immediately after a spatial/valuation/
 *     zoning computation that should be async. Do NOT await the
 *     job completion in the service — return the jobId to the
 *     caller and let them decide how to handle status.
 *   - The `tenantId` in the job metadata MUST match the
 *     authenticated user's Firebase custom claim (AGENTS.md §3).
 *     Never omit or hard-code this field.
 *   - Job payload must include at minimum `propertyId` and the
 *     primary numeric inputs for the computation (e.g. `lng`, `lat`,
 *     `bufferMetres`, `valuationZar`, `zoningCode`).
 *   - The `result` field on a completed job contains the output of
 *     the computation (e.g. buffer geometry GeoJSON, rate number,
 *     zoning classification). The data observatory (Feature 10)
 *     indexes this for faceted browsing.
 *   - If a job fails after 3 retries, the `status` is "failed" and
 *     the `error` field contains the last error message. The job
 *     can be manually re‑enqueued from the Firebase console or via
 *     the `npx tsx scripts/retry-job.ts` helper (create this if
 *     needed).
 *   - Do NOT store large GeoJSON geometries in the job payload if
 *     avoidable — store the result in Firestore (e.g. under
 *     `results/{propertyId}`) and only pass a reference (propertyId
 *     + resultType) in the payload. If the geometry must be in the
 *     payload, keep it under 10KB; otherwise use a two‑phase write:
 *     enqueue with minimal payload, then the worker writes the
 *     full result to a separate collection.
 * ==========================================================
 */

import { setDoc } from '@/lib/safeFirestore';
import { collection, doc, serverTimestamp, getDoc } from 'firebase/firestore';
import { db } from '@/lib/firebase';

// -------------------------------------------------------------------
// JobType: enumerates the supported job categories
// -------------------------------------------------------------------
export enum JobType {
  ComputeBuffer = 'compute-buffer',
  ComputeValuation = 'compute-valuation',
  DetermineZoning = 'determine-zoning',
  WriteEvidence = 'write-evidence',
  Custom = 'custom',
  SectionalTitleIngest = 'sectional_title_ingest',
}

// -------------------------------------------------------------------
// JobStatus: lifecycle state of a job document
// -------------------------------------------------------------------
export enum JobStatus {
  Pending = 'pending',
  Running = 'running',
  Completed = 'completed',
  Failed = 'failed',
  Cancelled = 'cancelled',
}

// -------------------------------------------------------------------
// JobPayload: union of all supported job payload shapes
// -------------------------------------------------------------------
type BufferPayload = {
  type: JobType.ComputeBuffer;
  propertyId: string;
  lng: number;
  lat: number;
  bufferMetres: number;
  tenantId: string;
};

type ValuationPayload = {
  type: JobType.ComputeValuation;
  propertyId: string;
  valuationZar: number;
  tenantId: string;
};

type ZoningPayload = {
  type: JobType.DetermineZoning;
  propertyId: string;
  zoningCode: string; // free-form string, will be normalised by determine_zoning()
  tenantId: string;
};

type EvidencePayload = {
  type: JobType.WriteEvidence;
  evidence: {
    query: string;
    inputs: Record<string, unknown>;
    outputs: Record<string, unknown>;
    origin: string;
    resultType: string;
    provenance: string;
    tenantId: string;
  };
};

type SectionalTitleIngestJobPayload = {
  type: JobType.SectionalTitleIngest;
  schemeNumber: string;
  parentErfId: string;
  tenantId: string;
  idempotencyKey: string;
  provenance: string;
  dataPayload: Record<string, unknown>;
};

type JobPayload =
  | BufferPayload
  | ValuationPayload
  | ZoningPayload
  | EvidencePayload
  | SectionalTitleIngestJobPayload
  | {
      type: JobType.Custom;
      task: string;
      payload: Record<string, unknown>;
    };

// -------------------------------------------------------------------
// JobMetadata: core fields every job document must carry
// -------------------------------------------------------------------
interface JobMetadata {
  id: string;
  type: JobType;
  payload: JobPayload;
  status: JobStatus;
  tenantId: string;
  createdAt: string; // ISO 8601
  startedAt?: string | null;
  completedAt?: string | null;
  error?: string | null;
  result?: Record<string, unknown>;
  retries?: number;
  idempotencyKey?: string;
  ownerUid?: string;
}

// -------------------------------------------------------------------
// Job document ID format: "j-{timestamp}-{randomHex}"
// -------------------------------------------------------------------
const JOB_ID_PREFIX = 'j-';

// -------------------------------------------------------------------
// enqueue: creates a Firestore job document and returns its id.
// -------------------------------------------------------------------
export const enqueue = async (
  job: JobPayload,
  opts?: { idempotencyKey?: string; ownerUid?: string }
): Promise<string> => {
  const tenantId = (job as any).tenantId;
  if (!tenantId) {
    throw new Error('Job enqueue requires tenantId in payload');
  }
  const idempotencyKey = opts?.idempotencyKey?.slice(0, 128);
  let jobId: string;
  if (idempotencyKey) {
    let h = 0;
    for (let i = 0; i < idempotencyKey.length; i++)
      h = (h * 31 + idempotencyKey.charCodeAt(i)) >>> 0;
    jobId = `${JOB_ID_PREFIX}${tenantId.slice(0, 32)}-${h.toString(16)}`;
  } else {
    jobId = `${JOB_ID_PREFIX}${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  }

  const metadata: JobMetadata = {
    id: jobId,
    type: job.type,
    payload: job,
    status: JobStatus.Pending,
    tenantId,
    createdAt: new Date().toISOString(),
    startedAt: null,
    completedAt: null,
    error: null,
    retries: 0,
    ...(idempotencyKey ? { idempotencyKey } : {}),
    ...(opts?.ownerUid ? { ownerUid: opts.ownerUid.slice(0, 128) } : {}),
  };

  await setDoc(
    doc(collection(db, 'jobs'), jobId),
    {
      ...metadata,
      createdAt: serverTimestamp(),
    },
    { merge: true }
  );

  return jobId;
};

// -------------------------------------------------------------------
// getJob: fetch a job document by id (for polling/status)
// -------------------------------------------------------------------
export const getJob = async (jobId: string) => {
  const docRef = doc(db, 'jobs', jobId);
  const snap = await getDoc(docRef);
  if (!snap.exists()) {
    return { exists: false as const };
  }
  const data = snap.data() as any;
  const toIso = (v: any): string | null => {
    if (v === null || v === undefined) return null;
    if (typeof v?.toDate === 'function') return v.toDate().toISOString();
    if (typeof v === 'string') return v;
    return null;
  };
  return {
    exists: true as const,
    id: data.id,
    type: data.type,
    status: data.status,
    tenantId: data.tenantId,
    createdAt: toIso(data.createdAt),
    startedAt: toIso(data.startedAt),
    completedAt: toIso(data.completedAt),
    error: data.error,
    result: data.result,
    payload: data.payload,
    retries: (data.retries as number | undefined) ?? 0,
  };
};

// -------------------------------------------------------------------
// pollJob: wait for a job to reach a terminal state (COMPLETED or FAILED)
// -------------------------------------------------------------------
export const pollJob = async (
  jobId: string,
  intervalMs = 3000,
  timeoutMs = 300000
): Promise<{
  status: JobStatus;
  result?: Record<string, unknown>;
  error?: string;
}> => {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const job = await getJob(jobId);
    if (!job.exists) {
      throw new Error(`Job ${jobId} not found in Firestore`);
    }
    if (
      job.status === JobStatus.Completed ||
      job.status === JobStatus.Failed ||
      job.status === JobStatus.Cancelled
    ) {
      return {
        status: job.status,
        result: job.result,
        error: job.error,
      };
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`Job ${jobId} did not complete within ${timeoutMs}ms`);
};

// -------------------------------------------------------------------
// resetJob: reset a failed job back to PENDING (max 3 retries)
// -------------------------------------------------------------------
export const resetJob = async (jobId: string, maxRetries = 3): Promise<boolean> => {
  const job = await getJob(jobId);
  if (!job.exists) return false;
  if (job.status === JobStatus.Cancelled) return false;
  const currentRetries = (job as any).retries ?? 0;
  if (currentRetries >= maxRetries) {
    // Max retries exceeded — mark as permanently failed
    await setDoc(
      doc(db, 'jobs', jobId),
      {
        status: JobStatus.Failed,
        error: `Max retries (${maxRetries}) exceeded`,
        completedAt: new Date().toISOString(),
      },
      { merge: true }
    );
    return false;
  }
  await setDoc(
    doc(db, 'jobs', jobId),
    {
      status: JobStatus.Pending,
      error: null,
      startedAt: null,
      completedAt: null,
      retries: currentRetries + 1,
    },
    { merge: true }
  );
  return true;
};

// -------------------------------------------------------------------
// cancelJob: cooperative cancellation (pending/running -> cancelled)
// -------------------------------------------------------------------
export const cancelJob = async (jobId: string): Promise<boolean> => {
  const job = await getJob(jobId);
  if (!job.exists) return false;
  if (
    job.status === JobStatus.Completed ||
    job.status === JobStatus.Failed ||
    job.status === JobStatus.Cancelled
  ) {
    return false;
  }
  await setDoc(
    doc(db, 'jobs', jobId),
    {
      status: JobStatus.Cancelled,
      completedAt: new Date().toISOString(),
    },
    { merge: true }
  );
  return true;
};
