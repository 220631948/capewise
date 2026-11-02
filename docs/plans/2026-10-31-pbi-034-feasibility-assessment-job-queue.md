<!--
FILE: docs/plans/2026-10-31-pbi-034-feasibility-assessment-job-queue.md
PURPOSE: Authoritative PRAR-X Level A TDD Implementation Plan for PBI-034 (Feasibility Assessment Job Queue & Status Polling); defines asynchronous assessment dispatch, Firestore job ledger integration, 5-stage pipeline telemetry, polling endpoint GET /api/permitwise/jobs/:jobId, tenant security, in-flight de-duplication, and client progress UI.
LAST-VERIFIED: 2026-10-31 (Authored via owner decisions QDR-101..107; strictly zero product code implemented)
AUTHORITY: High (Implementation Plan)
CHANGE NOTES:
  - 2026-10-31: Authored comprehensive PRAR-X Level A TDD Implementation Plan under QDR-101..107 and SPEC-UPDATE-075. Specifies async job execution queue POST /api/permitwise/feasibility/assess returning HTTP 202 Accepted, status polling endpoint GET /api/permitwise/jobs/:jobId with Retry-After: 2, 5-stage geoprocessing progress tracking, Firestore jobs/{jobId} storage with in-process concurrency control, strict tenant confinement, in-flight de-duplication, and React hook usePermitwiseJob with AssessmentJobProgressCard.
-->

# PBI-034 — Feasibility Assessment Job Queue & Status Polling: PRAR-X TDD Implementation Plan

> **Status:** `IMPLEMENTED / CURRENT` — Delivered and verified across 14 TDD suites (9 backend + 5 frontend PASS, 161/161 overall test:quality) under QDR-101..107, QDR-109, and SPEC-UPDATE-077.  
> **Planning authority:** QDR-101..107, QDR-109 (PRAR-X design & implementation interview, 2026-10-31); [SPEC-UPDATE-075](../planning/14-SPECIFICATION-UPDATE-REGISTER.md), [SPEC-UPDATE-077](../planning/14-SPECIFICATION-UPDATE-REGISTER.md).  
> **Backlog:** `PBI-034`, `ENABLER`, `P1` (Asynchronous Infrastructure), Score **45/60**, `WAVE-3`; [owner record](../planning/05-PRODUCT-BACKLOG.md).  
> **Parent Feature:** [`FEAT-PERM-001`](../features/permitwise/FEAT-PERM-001-permit-feasibility-screener.md) (Permit Feasibility Screener).  
> **Related ADRs:** [`ADR-0018`](../decisions/ADR-0018-assessment-execution-orchestration.md) (Assessment Execution Orchestration), [`ADR-0021`](../decisions/ADR-0021-commercial-entitlement-report-lifecycle.md) (Report Lifecycle), [`ADR-0022`](../decisions/ADR-0022-regulatory-change-and-report-validity.md) (Regulatory Change & Report Validity).  
> **Queue Location:** [`15-NEXT-WORK-QUEUE.md`](../planning/15-NEXT-WORK-QUEUE.md) §1.A `NOW READY` / §1.E `RECENTLY COMPLETED`.  

---

## 1. Executive Summary & Problem Statement

PermitWise feasibility assessments aggregate high-resolution cadastral boundaries, City of Cape Town DMS 2015 zoning rules, heritage conservation overlays (HPOZ/Grade 1–2), environmental flood hazard lines, coastal setback buffers, slope steepness rasters, and Section 42 departure calculations.

Executing this multi-layered spatial evaluation synchronously within a single HTTP request introduces critical platform and customer failure modes:
1. **HTTP Gateway Timeouts:** Complex parcels and multi-parcel assemblies take 2–6+ seconds (and up to 12s under peak load), frequently exceeding mobile connection and cloud reverse-proxy timeouts (Cloudflare / Azure App Service 504 Gateway Timeout).
2. **Event Loop & Concurrency Degradation:** Burst assessment requests block Node.js server threads with heavy computational geometry and GeoJSON parsing, starving lightweight map navigation and search requests.
3. **Double-Submission & Redundant Processing:** Users experiencing latency repeatedly click "Run Feasibility Assessment", triggering duplicate parallel geoprocessing pipelines on identical cadastral erven.
4. **Audit Defensibility:** Without version-pinned asynchronous execution metadata (`dms_version`, `cadastre_epoch`, `rule_version`), historical assessments risk inconsistency if underlying municipal layers update mid-flight (`ADR-0018`).

`PBI-034` establishes an asynchronous execution architecture:
- `POST /api/permitwise/feasibility/assess` immediately returns `202 Accepted` with a `jobId` and `pollUrl`.
- Controlled background runner processes jobs across 5 distinct stages with a concurrency ceiling (`maxConcurrency: 4`).
- `GET /api/permitwise/jobs/:jobId` provides standard status polling (`PENDING`, `RUNNING`, `COMPLETED`, `FAILED`) with `Retry-After: 2` headers and progressive telemetry.
- Seamless client-side integration via `usePermitwiseJob` React hook and `AssessmentJobProgressCard` visualizer.

---

## 2. Architecture & Decision Records (`QDR-101`..`107`)

```mermaid
flowchart TD
    A["Client UI / Planning Drawer"] -->|"1. POST /api/permitwise/feasibility/assess (requireAuth)"| B["Express API Gateway (server.ts)"]
    B -->|"2. In-Flight De-dup Check"| C{"Active Job Exists?"}
    C -->|"Yes (PENDING/RUNNING)"| D["Return Existing 202 Accepted (pollUrl)"]
    C -->|"No"| E["Enqueue in Firestore jobs/{jobId}"]
    E -->|"3. Return 202 Accepted (jobId, pollUrl)"| A
    E -->|"4. Dispatch to In-Process Worker"| F["PermitwiseJobDispatcher (concurrency <= 4)"]
    
    subgraph "5-Stage Pipeline Execution"
        F --> S1["1. CADASTRE_LOOKUP (SG26 & extent)"]
        S1 --> S2["2. ZONING_RULES (DMS 2015 Matrix)"]
        S2 --> S3["3. STATUTORY_BLOCKERS (Hard Blocker Gate)"]
        S3 --> S4["4. DEPARTURE_EVAL (Section 42 Delta)"]
        S4 --> S5["5. SYNTHESIS (Unified Result & Provenance)"]
    end
    
    S5 -->|"Update Job status='COMPLETED' + result"| G[("Firestore /jobs/{jobId}")]
    
    A -->|"5. Poll GET /api/permitwise/jobs/:jobId"| H["Status Polling Handler"]
    H -->|"Check caller.tenantId === job.tenantId"| I{"Tenant Valid?"}
    I -->|"No"| J["404 Not Found (Enumeration Defense)"]
    I -->|"Yes (RUNNING)"| K["200 OK: status='RUNNING', stage, Retry-After: 2"]
    I -->|"Yes (COMPLETED)"| L["200 OK: status='COMPLETED', result payload inline"]
```

### Architectural Decisions Locked:
- **QDR-101:** Selected `PBI-034` as planning target to eliminate gateway timeouts and establish asynchronous execution for PermitWise.
- **QDR-102 (Storage & Dispatcher):** Reuse `src/jobs/job-system.ts` backed by Firestore `jobs/{jobId}` with an in-process concurrency-limited runner (`maxConcurrency: 4`), avoiding Redis infrastructure overhead.
- **QDR-103 (Polling & Webhooks):** Primary delivery via HTTP polling (`GET /api/permitwise/jobs/:jobId`) with `Retry-After: 2` and full result inline on `COMPLETED`; optional HMAC-signed POST webhook if `webhookUrl` is supplied.
- **QDR-104 (Tenant Isolation):** Strict authentication (`requireAuth`) on job creation; polling validates `caller.tenantId === job.tenantId` and returns `404 Not Found` on cross-tenant attempts to defeat ID enumeration.
- **QDR-105 (De-duplication):** Deterministic key `hash(tenantId + sg26 + scenarioHash)`; returns existing active `jobId` if already `PENDING` or `RUNNING`; bypassable via `?force=true`.
- **QDR-106 (Stages & Recovery):** 5 explicit pipeline stages; 30s execution timeout; 2 transient retries; 60s stalled job recovery on startup.
- **QDR-107 (Frontend UX):** Dedicated `usePermitwiseJob` hook and `AssessmentJobProgressCard` component with semantic design tokens and WCAG AA contrast.

---

## 3. Data Contracts & Domain Specifications

### A. Job Lifecycle States
```typescript
export type PermitwiseJobStatus = 'PENDING' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELLED';

export type PermitwiseJobStage =
  | 'QUEUED'
  | 'CADASTRE_LOOKUP'
  | 'ZONING_RULES'
  | 'STATUTORY_BLOCKERS'
  | 'DEPARTURE_EVAL'
  | 'SYNTHESIS'
  | 'FINISHED';

export interface PermitwiseJobMetadata {
  id: string;                                // e.g. "job-pw-1730390400000-a1b2c3d4"
  type: 'permitwise-feasibility-assessment';
  status: PermitwiseJobStatus;
  currentStage: PermitwiseJobStage;
  stageProgressPercent: number;              // 0, 20, 40, 60, 80, 100
  tenantId: string;
  userId: string;
  sg26: string;
  proposal?: any;
  options?: {
    force?: boolean;
    webhookUrl?: string;
    webhookSecret?: string;
  };
  versionPinned: {
    dmsVersion: string;                      // e.g. "DMS 2015 v2.4 (2026-03)"
    cadastreEpoch: string;                   // e.g. "2026-10-01"
    statutorySchemeDate: string;             // e.g. "2026-03-01T00:00:00.000Z"
  };
  createdAt: string;                         // ISO 8601
  startedAt?: string;
  completedAt?: string;
  executionDurationMs?: number;
  retries: number;
  maxRetries: number;
  error?: {
    code: string;
    message: string;
    stage: PermitwiseJobStage;
    retryable: boolean;
  };
  result?: any;                              // Full FeasibilityAssessment payload
}
```

### B. HTTP API Contracts

#### 1. Enqueue Job: `POST /api/permitwise/feasibility/assess`
- **Headers:** `Authorization: Bearer <token>`, `Content-Type: application/json`
- **Request Body:**
  ```json
  {
    "sg26": "C01600070000102900000",
    "proposal": {
      "proposedHeightM": 11.5,
      "proposedFloorAreaM2": 450,
      "proposedUse": "Second Dwelling"
    },
    "webhookUrl": "https://client.com/api/webhooks/permitwise",
    "force": false
  }
  ```
- **Response `202 Accepted`:**
  ```json
  {
    "status": "ACCEPTED",
    "jobId": "job-pw-1730390400000-a1b2c3d4",
    "pollUrl": "/api/permitwise/jobs/job-pw-1730390400000-a1b2c3d4",
    "estimatedDurationMs": 3500,
    "deDuplicated": false,
    "versionPinned": {
      "dmsVersion": "DMS 2015 v2.4 (2026-03)",
      "cadastreEpoch": "2026-10-01"
    }
  }
  ```

#### 2. Poll Job Status: `GET /api/permitwise/jobs/:jobId`
- **Headers:** `Authorization: Bearer <token>`
- **Response `200 OK` (`status: RUNNING`):**
  - **Header:** `Retry-After: 2`
  ```json
  {
    "jobId": "job-pw-1730390400000-a1b2c3d4",
    "status": "RUNNING",
    "currentStage": "STATUTORY_BLOCKERS",
    "stageProgressPercent": 60,
    "sg26": "C01600070000102900000",
    "startedAt": "2026-10-31T17:50:00.000Z",
    "retryAfterSeconds": 2
  }
  ```
- **Response `200 OK` (`status: COMPLETED`):**
  ```json
  {
    "jobId": "job-pw-1730390400000-a1b2c3d4",
    "status": "COMPLETED",
    "currentStage": "FINISHED",
    "stageProgressPercent": 100,
    "completedAt": "2026-10-31T17:50:03.250Z",
    "executionDurationMs": 3250,
    "result": {
      "sg26": "C01600070000102900000",
      "zoning": { "code": "SR1", "primaryRights": [...] },
      "blockerAssessment": { "verdict": "NO_IDENTIFIED_BLOCKERS_ADVISORY" },
      "departureEvaluation": { "compliant": true, "departures": [] },
      "statutoryProvenance": { "dmsVersion": "DMS 2015 v2.4 (2026-03)" }
    }
  }
  ```
- **Response `404 Not Found` (Cross-Tenant or Non-Existent):**
  ```json
  {
    "error": "Job not found or access denied for this tenant",
    "code": "JOB_NOT_FOUND"
  }
  ```

---

## 4. Step-by-Step TDD Implementation Sequence

### Phase 1: Test Suite & Contract Specifications — [COMPLETED]
- **Target Files:** `scripts/pbi034.feasibility_job_queue.test.ts`.
- **Tasks:**
  1. [x] Author comprehensive test suite in `scripts/pbi034.feasibility_job_queue.test.ts` covering:
     - Enqueue validation: valid SG26, invalid SG26 rejection with 400.
     - Deterministic in-flight de-duplication: second enqueue returns existing `jobId`.
     - `?force=true` bypasses de-duplication and spawns a new job.
     - Stage transition sequence: `QUEUED` -> `CADASTRE_LOOKUP` -> `ZONING_RULES` -> `STATUTORY_BLOCKERS` -> `DEPARTURE_EVAL` -> `SYNTHESIS` -> `FINISHED`.
     - Cross-tenant isolation: caller with different `tenantId` receives 404 on polling.
     - Execution timeout recovery (stalled jobs > 60s).
     - Full result payload integrity on `COMPLETED`.
     - Route mounting and `planningLimiter` composition.

### Phase 2: Core Job Service & Dispatcher — [COMPLETED]
- **Target Files:** `src/services/permitwise/PermitwiseJobService.ts`.
- **Tasks:**
  1. [x] Author `PermitwiseJobService` encapsulating job queue lifecycle, in-flight de-duplication, and persistence (`IPermitwiseJobStore`).
  2. [x] Implement `enqueueJob(params, deps)` with in-flight de-duplication.
  3. [x] Implement `getJobStatus(jobId, tenantId, deps)` with cross-tenant check.
  4. [x] Implement `executeJobRunner(jobId, deps)` sequentially executing the 5 stages, catching errors, and recording execution duration.
  5. [x] Implement `recoverStalledJobs(staleThresholdMs, deps)`.
  6. [x] Run `npx tsx --test scripts/pbi034.feasibility_job_queue.test.ts` (9/9 PASS).

### Phase 3: Server API Route Integration — [COMPLETED]
- **Target Files:** `server.ts`.
- **Tasks:**
  1. [x] Mount `POST /api/permitwise/feasibility/assess` with `planningLimiter` and `requireAuth({ structuredErrors: true })`.
  2. [x] Mount `GET /api/permitwise/jobs/:jobId` with `planningLimiter` and `requireAuth({ structuredErrors: true })`, setting `Retry-After: 2` header when running.
  3. [x] Wire dependency injection for Firestore and memory ledger fallback for unit testing.
  4. [x] Verify route contracts pass.

### Phase 4: Client Hook & Visual Progress Card — [COMPLETED]
- **Target Files:** `src/hooks/usePermitwiseJob.ts`, `src/components/planning/permitwise/AssessmentJobProgressCard.tsx`, `src/components/planning/permitwise/__tests__/AssessmentJobProgressCard.unit.test.ts`.
- **Tasks:**
  1. [x] Author `usePermitwiseJob` React hook providing `startAssessment`, `cancelAssessment`, `reset`, polling interval management with `Retry-After` adherence, and cooperative cancellation.
  2. [x] Author `AssessmentJobProgressCard.tsx` using `surface-50..900` tokens, rendering animated 5-stage progress indicator, elapsed time counter, and error fallback.
  3. [x] Author unit test `AssessmentJobProgressCard.unit.test.ts` (5/5 PASS).
  4. [x] Wire both test suites into `package.json:test:quality` (161/161 tests passing).
  5. [x] Run all mandatory quality gates: `tsc --noEmit` (0 diagnostics), `eslint` (clean), `test:quality` (161/161 PASS), `security:gate` (PASS), `governance:gate` (PASS), `docs:links` (PASS), `build` (PASS).

---

## 5. Mandatory Quality Gates & Verification Standards

```bash
# Gate 1: TypeScript compilation
npx tsc --noEmit

# Gate 2: Code styling & linting
npx eslint src/services/permitwise/PermitwiseJobService.ts server.ts src/hooks/usePermitwiseJob.ts src/components/planning/permitwise/AssessmentJobProgressCard.tsx --quiet

# Gate 3: Test Quality (100% pass)
npm run test:quality

# Gate 4: Security & Secrets Scan
npm run security:gate -- --worktree

# Gate 5: Governance Leak Verification
npm run governance:gate -- --dir .

# Gate 6: Documentation Link Integrity
npm run docs:links
```

---

## 6. Non-Goals & Scope Boundaries

- **NO External Broker Installation:** Zero Redis, RabbitMQ, or Celery infrastructure dependencies (strict adherence to existing Node.js + Firestore runtime).
- **NO Unauthenticated Job Enqueue:** Unauthenticated users cannot dispatch background jobs; guests remain served via synchronous cached previews only.
- **NO Arbitrary Execution Timeouts:** Jobs must finish within 15 seconds; hard timeout triggers at 30 seconds.
- **NO Direct PostGIS Alterations:** Operates as a read-only orchestrator over existing statutory calculators.

---

## 7. Handoff & Rollback Strategy

- **Handoff State:** `PLAN_COMPLETE`. Implementation is decoupled into 4 sequential TDD phases.
- **Rollback Strategy:** Strictly additive routes:
  - Existing synchronous endpoints (`POST /api/permitwise/parcels/:sg26/departure-eval`, `POST /api/permitwise/parcels/:sg26/blockers`) remain untouched and operational.
  - If background worker load causes CPU spikes, worker concurrency can be dialed down (`maxConcurrency: 1` or `0` to disable async intake) without breaking existing functionality.
