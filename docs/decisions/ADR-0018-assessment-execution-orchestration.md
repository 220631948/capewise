<!--
FILE: docs/decisions/ADR-0018-assessment-execution-orchestration.md
PURPOSE: Candidate ADR evaluating assessment execution orchestration and report sealing.
LAST-VERIFIED: 2026-10-14
AUTHORITY: High (Candidate Architecture Decision Record)
-->

# ADR-0018: Assessment Execution Orchestration & Version-Pinned Jobs

- **Status:** Proposed (Gate 2 Pending)
- **Decision date:** 2026-10-14
- **Owners:** Backend Lead, Staff Data Engineer
- **Related issues/specs:** `ENAB-019`, `FEAT-PERM-004`, `PBI-029`, `PBI-035`
- **Evidence:** `src/agent-core/planner/`, `src/services/reportSealService.ts`, Seed Briefs 05, 12, 29

## Context

PermitWise generates high-stakes municipal land use and permitting feasibility assessments. A feasibility assessment aggregates parcel boundaries, DMS 2015 zoning rules, heritage overlays, environmental floodlines, infrastructure buffers, and AI narrative synthesis.

Executing this evaluation synchronously within a single HTTP request poses critical reliability and trust risks:
1. Long-running spatial joins and LLM streaming can exceed HTTP gateway timeouts (15–30 seconds).
2. If statutory by-laws or cadastral layers change between calculation and report download, dynamic on-the-fly recomputation would silently alter the findings of a previously delivered assessment, destroying legal defensibility and client auditability.
3. Users and conveyancers require a verifiable cryptographic guarantee that the assessment accurately reflects the exact state of evidence at the instant the report was commissioned.

Confirmed Decision #4 mandates: **"Preserve immutable historical reports, with separate live reassessments; never silently rewrite purchased report findings."**
Confirmed Decision #6 mandates: **"Assessment execution orchestration ADR pending: compare consistent version-pinned execution, freshness-first consistency checks, strict coordination and progressive reporting."**

## Decision drivers

1. **Auditability & Legal Proof:** Feasibility reports are relied upon for real estate acquisition decisions and town planning submissions; they must be cryptographically verifiable.
2. **Execution Reliability:** Heavy spatial geoprocessing (slope rasters, floodline intersections) must not block node event loops or fail on HTTP client drops.
3. **Progressive Disclosure:** Users should receive immediate provisional screening results (<2 seconds) while deep regulatory analysis runs in the background.
4. **Reproducibility:** A historical assessment must be reproducible against the exact rule version (`dms_version: '2015-v4'`, `cadastre_epoch: '2026-09-01'`) under which it was generated.

## Considered options

| Option | Benefits | Costs and risks | Consequences |
|---|---|---|---|
| **A: Synchronous Dynamic Recalculation** | Simple architecture; no worker processes or job queues. | HTTP request timeouts on slow connections; report findings mutate unpredictably when underlying layers update; zero audit trail. | REJECTED: Violates Decision #4 and regulatory defensibility. |
| **B: Client-Side Browser Execution** | Zero backend server cost for computation. | Insecure; exposes proprietary scoring models and scraping targets; impossible to verify tamper-evidence; browser memory crashes on large geometries. | REJECTED: Security and architectural failure. |
| **C: Version-Pinned Asynchronous Job Orchestration with Cryptographic Sealing (Recommended)** | Zero HTTP timeouts; immutable historical snapshots; SHA-256 tamper-evident digital seal; progressive progress reporting via SSE/polling. | Requires job queue (`ENAB-019`) and immutable storage tier. | **PROPOSED**: Meets all legal, reliability, and architectural requirements. |

## Decision

Adopt **Option C**: Orchestrate all comprehensive permit feasibility assessments as version-pinned asynchronous execution jobs:
1. **Job Dispatch:** Client calls `POST /api/permitwise/assessments/dispatch` with `{ erfId, zoneCode, proposedUse }`. Backend generates a unique `assessmentJobId` and returns HTTP 202 Accepted.
2. **Version Pinning:** The job execution snapshot captures explicit metadata:
   - `engine_version`: e.g. `permitwise-engine-v1.0.0`
   - `dms_by_law_version`: `CoCT-DMS-2015-amended-2024`
   - `cadastral_snapshot_timestamp`: ISO 8601 timestamp of parcel geometry state
   - `evidence_manifest_hash`: SHA-256 fingerprint over all intersecting input geometries
3. **Execution Pipeline:** A background queue executes spatial intersection checks, calculates departure probabilities, runs LLM risk synthesis, and compiles the result into an immutable record in `permit_feasibility_assessments`.
4. **Cryptographic Seal:** Upon completion, the assessment result is hashed using SHA-256 and registered in Firestore `/report_seals/{sealId}`.
5. **Separation of History and Reassessment:** Opening a past assessment always returns the sealed historical artifact. If the user requests a refresh, the system dispatches a distinct, new assessment job with `supersedes_assessment_id` linked, keeping both records intact.

## Invariants / security implications

- **Tenant Isolation:** Assessment jobs and sealed artifacts are strictly isolated by `tenant_id`. Cross-tenant retrieval returns HTTP 404/403.
- **Tamper Evidence:** Any modification to an assessment JSON payload invalidates its SHA-256 seal.
- **Idempotency:** Re-submitting the exact same erf, proposed use, and evidence version within a 1-hour window returns the existing job ID without duplicate billing or execution.

## Rollout and rollback

- **Rollout:** Deploy in Wave 3 alongside `ENAB-019`. Initial implementation can leverage in-memory / Firestore job state before scaling to dedicated Redis queues if concurrency warrants.
- **Rollback:** Retain synchronous fallback mode for rapid development testing via query parameter `?sync=true` in local environments only.

## Verification

- Automated integration test in `capewise-quality.regression.test.ts` validates that modifying a sealed report payload produces a verification mismatch.
- Concurrency test simulates 50 parallel assessment dispatches without blocking Express event loop.

## Consequences and follow-up

- **Positive:** Guaranteed legal-grade report immutability, zero gateway timeouts, verifiable proof of municipal compliance state at transaction time.
- **Negative:** Requires client to handle pending/in-progress loading states and polling/SSE hooks.
- **Follow-up:** Implement `ENAB-019` job dispatcher and update `docs/features/permitwise/FEAT-PERM-004-immutable-feasibility-dossier.md`.
