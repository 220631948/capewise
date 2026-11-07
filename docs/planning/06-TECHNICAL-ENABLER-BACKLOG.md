<!--
FILE: docs/planning/06-TECHNICAL-ENABLER-BACKLOG.md
PURPOSE: Inventory and mapping of foundational architectural, security, billing, and data pipeline enablers that unlock user-facing features.
LAST-VERIFIED: 2026-10-16 (factual documentation and decision synchronization; no runtime acceptance)
AUTHORITY: High (Technical Architecture & Enablers)
CHANGE NOTES:
  - 2026-10-16 (QDR-053): Synchronized actual buyer/continuation decisions and qualified historical claims; factual corrections only.
  - 2026-10-15 (PORTFOLIO-2026-10): Synchronized owner-approved R200 intent, evidence limits, portfolio ownership and conditional sequencing; no application dispatch approval.
  - 2026-10-14 (PRAR-X PermitWise Expansion Gate 1): Added `ENAB-019` (Asynchronous Feasibility Assessment Job Queue), `ENAB-020` (Cadastral Lineage Graph & Assembly Store), `ENAB-021` (Spatial Risk Vector & Hard Blocker Pipeline), and `ENAB-022` (Tamper-Evident Feasibility Cryptographic Seal Engine).
  - 2026-10-12 (QUEUE-SYNC-001): synchronized `ENAB-002`, `ENAB-004`, `ENAB-005`, `ENAB-007`, `ENAB-009`, `ENAB-013`, and `ENAB-015` to `CURRENT` reflecting verified branch commits (`dea33ca`, `021e03c`/`e1d02a6`, `3d0bd5b`, `661db4a`, `7d2a0d1`, `a1e4736`); updated `ENAB-001` to `PARTIAL` (29/30 routes guarded in `dd2553c`; residual `SEC-008` on `POST /api/maps/session`); updated `ENAB-003` to `PARTIAL` (28/28 isolation tests in `dea33ca`; audit-log immutability rule lock in `PBI-018`); updated `ENAB-014` title to reflect canonical `/tenants/{tenantId}/auditLogs` + `/__platform__/superadmin/auditLogs` paths.
  - 2026-10-08 (Task #27): added `ENAB-017` (tenant-attributed usage/cost ledger) and `ENAB-018`
    (consent-separated funnel & order-ledger instrumentation) — the two foundations every imported
    commercial item depends on but which had no planning ID. New §2a carries their specifications, plus an
    explicit note that `ENAB-004`'s "Stripe & PayFast" naming presumes a merchant decision `RES-005` still
    treats as OPEN (`CONFLICT-011`; `RES-005` NOT resolved, no fee percentage imported) and that the disputed
    `ENAB-012` mapping in `WAVE-3` (`G-5`) was deliberately left unedited. §3 graph extended with the
    `RES-005 → ENAB-004` gate edge.
-->

# Document 06 — Technical Enabler Backlog

> **Status:** ACTIVE & AUTHORITATIVE  
> **Master Index:** [00-PLANNING-INDEX.md](00-PLANNING-INDEX.md)  
> **Principle:** Commercial features require invisible infrastructure. Every technical enabler documented here directly unlocks one or more customer-facing capabilities.

---

## 1. Technical Enabler Master Registry

Historical CURRENT qualifiers and commit/test references retain earlier ledger assessments; they are not new runtime acceptance. ENAB-004–007 remain PARTIAL for the source gaps described below. Provider-specific titles do not prove configured adapters, verified fulfillment or PDF-byte/factual integrity. Apply Document 00’s evidence standard before a new CURRENT classification.

| Enabler ID | Title | Domain | Status | Target Wave | Unlocked Features | Owner Specification | Complexity |
|---|---|---|---|---|---|---|---|
| `ENAB-001` | **Express API Route Authorization & Guard Parity** | Security | `CURRENT` (historical; not reverified) | `WAVE-0` | All paid APIs & User data | `02 §14`, `06 IMP-001` (`dd2553c` + `SEC-008` closed; 30/30 guarded; `scripts/route-auth-parity.test.ts` 3/3 passing) | `M` |
| `ENAB-002` | **Privilege Escalation Closure & Secure Invite Minting** | Identity | `CURRENT` (historical; not reverified) | `WAVE-0` | Multi-tenancy, RBAC | `01 §16`, `06 IMP-002` (`dea33ca`, 28/28 tests) | `S` |
| `ENAB-003` | **Multi-Tenant Firestore Security Rules Hardening** | Security | `CURRENT` (historical; not reverified) | `WAVE-0` | `FEAT-COLL-001`, `FEAT-ENT-001` | `05 §14`, `06 IMP-004` (`firestore.rules` audit immutability & invite lockdown; `scripts/firestore_rules.static.test.ts` 4/4 passing) | `M` |
| `ENAB-004` | **Provider-agnostic payment plumbing; configured PSP absent** | Billing | `PARTIAL` | `WAVE-1` | `FEAT-COMM-001`, `FEAT-COMM-002` | `02 §17`, TRD-INT-008 (`021e03c`/`e1d02a6`, 22/22 tests; PSP choice gated on `RES-005`) | `L` |
| `ENAB-005` | **Entitlement and quota middleware; mounted assurance partial** | Entitlements | `PARTIAL` | `WAVE-1` | All commercial paywalls | `02 §18`, TRD-SEC-010 (`021e03c`/`e1d02a6`, 22/22 tests) | `M` |
| `ENAB-006` | **PDF assembly plumbing; evidence and durability gaps** | Document Gen | `PARTIAL` | `WAVE-1` | `FEAT-REP-001`, `FEAT-VAL-001` | `02 §17`, TRD-INT-005 (`661db4a`) | `M` |
| `ENAB-007` | **Canonical JSON hash/store/lookup; artifact verification incomplete** | Trust & Security | `PARTIAL` | `WAVE-2` | `FEAT-REP-001`, `FEAT-REP-002` | `02 §18`, TRD-SEC-007 (`3d0bd5b`, 10/10 tests) | `M` |
| `ENAB-008` | **Automated Vitest / Playwright CI Testing Pipeline** | Quality & CI | `PARTIAL` | `WAVE-1` | Entire engineering delivery | `02 §24`, TRD-TEST-001 (`node:test` + `tsx` quality suite active) | `L` |
| `ENAB-009` | **Dynamic PDF Watermark Injection for Free/Preview Tiers** | Document Gen | `CURRENT` (historical; not reverified) | `WAVE-1` | `FEAT-COMM-001`, `FEAT-REP-001` | `04 §15`, UX-045 (`661db4a`) | `S` |
| `ENAB-010` | **Asynchronous Background Job & Webhook Worker** | Infrastructure | `PLANNED` | `WAVE-2` | Deeds ingest, heavy exports | `02 §20`, TRD-REL-002 | `M` |
| `ENAB-011` | **Transactional Email Service (SendGrid / Postmark)** | Communications | `PLANNED` | `WAVE-1` | Receipts, objection notices | `02 §17`, TRD-INT-009 | `S` |
| `ENAB-012` | **Scheduled Cadastre-to-Algolia Sync Pipeline** | Data Pipeline | `PARTIAL` | `WAVE-2` | `CAP-002`, `FEAT-PROP-001` | `02 §19`, TRD-PERF-002 | `M` |
| `ENAB-013` | **Outbound MCP API Key Authentication & Rate Limiter** | Developer API | `CURRENT` (historical; not reverified) | `WAVE-3` | `FEAT-DEV-001` | `02 §14`, TRD-SEC-005 (`7d2a0d1`, 88/88 tests) | `M` |
| `ENAB-014` | **Immutable Audit Logging Stream (`/tenants/{tenantId}/auditLogs`)** | Governance | `CURRENT` (historical; not reverified) | `WAVE-4` | `FEAT-ENT-001`, Impersonation | `02 §22`, TRD-OBS-004 (`PBI-018` / `OBS-001`; `AuditLogService` & `GET /api/admin/audit-logs`) | `M` |
| `ENAB-015` | **WebGL & Three.js 3D Bundle Budget & LOD Optimization** | Performance | `CURRENT` (historical; not reverified) | `WAVE-2` | `FEAT-PLAN-001` | `02 §19`, TRD-PERF-005 (`a1e4736`, 2/2 tests) | `M` |
| `ENAB-016` | **In-Memory Cache (Redis) for Spatial API Responses** | Performance | `PROPOSED` | `WAVE-3` | Vector tile & rates endpoints | `02 §19`, TRD-PERF-003 | `M` |
| `ENAB-017` | **Tenant-Attributed Usage, Cost & Metering Ledger** | FinOps & Cost Control | `PROPOSED` | `WAVE-1` | `FEAT-COMM-001`, `FEAT-COMM-002`, `FEAT-DEV-001`, `PBI-023` | `SRC-025` `COM-08` (`07:204`), `SRC-026` `F4` (`08:523`) | `M` |
| `ENAB-018` | **Commercial Funnel & Order-Ledger Instrumentation (consent-separated)** | Analytics & Operations | `PROPOSED` | `WAVE-1` | `MS-04`, `MS-06`, `CDG-02`, `CDG-03`, `RES-017` | `SRC-025` `COM-05` (`07:201`), `SRC-026` `CF-20` (`08:436-443`) | `M` |
| `ENAB-019` | **Asynchronous Feasibility Assessment Job Queue** | Infrastructure | `PLANNED` | `WAVE-3` | `FEAT-PERM-001`, `FEAT-PERM-002` | `docs/decisions/ADR-0018-assessment-execution-orchestration.md` | `M` |
| `ENAB-020` | **Cadastral Lineage Graph & Assembly Store** | Spatial Data | `PLANNED` | `WAVE-3` | `FEAT-PERM-003` | `docs/decisions/ADR-0019-property-identity-and-cadastral-lineage.md` | `L` |
| `ENAB-021` | **Spatial Risk Vector & Hard Blocker Pipeline** | Spatial Compute | `PLANNED` | `WAVE-3` | `FEAT-PERM-002` | `docs/decisions/ADR-0024-gis-data-provenance-and-spatial-compute.md`, `ADR-0025` | `M` |
| `ENAB-022` | **Tamper-Evident Feasibility Cryptographic Seal Engine** | Trust & Security | `PLANNED` | `WAVE-4` | `FEAT-PERM-004` | `docs/decisions/ADR-0018-assessment-execution-orchestration.md`, `ADR-0021` | `S` |
| `ENAB-023` | **PermitWise Route Authorization Parity & Fail-Closed Guards** | Security | `PLANNED` | `WAVE-3` | `FEAT-PERM-001`, `FEAT-PERM-002` (`PBI-036`) | `docs/audits/PERMITWISE_EVIDENCE_DOSSIER.md` (`PW-01`, `PW-02`), `ADR-0017`, extends `ENAB-001` | `S` |
| `ENAB-024` | **PermitWise Test Executability in the Quality Gate and CI** | Quality & CI | `PLANNED` | `WAVE-3` | `FEAT-PERM-001`, `FEAT-PERM-002` (`PBI-037`) | `docs/audits/PERMITWISE_EVIDENCE_DOSSIER.md` (`PW-09`), `package.json:15`, extends `ENAB-008` | `S` |

> **Notes added 2026-10-08 (Task #27, commercial-import reconciliation):**
> 1. **`ENAB-004`'s title presumes a decision this repository has not made.** It names "Stripe & PayFast";
>    `RES-005` ("PayFast vs Stripe vs Peach Payments SA Merchant Evaluation") is still **`PLANNED`/OPEN** and
>    `MS-03` states "**`RES-005` must close first**" (`10-DELIVERY-WAVES.md` §4 row `MS-03`), while `11-RISK-ASSUMPTION-DECISION-REGISTER.md` §3 records `DEC-006`
>    as `APPROVED` for a dual adapter. That contradiction is `CONFLICT-011`; **`RES-005` was not resolved here** and
>    no merchant fee percentage from any mirror may be attached to this enabler. The row title was left unedited so
>    the discrepancy stays visible rather than silently half-corrected.
> 2. **`ENAB-017` and `ENAB-018` are new because the imported commercial items are unbuildable without them**, not
>    because the mirrors assert they exist. `ENAB-012`'s use in `WAVE-3` remains disputed (`G-5`,
>    `10-DELIVERY-WAVES.md` §4.1 gap **G-5**, carried in `CONFLICT-008`) and was **not** edited.

---

## 2. Enabler Deep Dives & Architectural Specifications

### `ENAB-004`: Stripe & PayFast Payment Integration Engine
- **Strategic Impact:** Connects CapeWise to the banking grid, unlocking ZAR-denominated credit card, EFT, and recurring debit payments.
- **Components Required:**
  1. `src/services/billing/PaymentGatewayService.ts`: Unified abstraction supporting both PayFast (local ZAR EFT/cards) and Stripe (international cards).
  2. Express Route Handler: `POST /api/billing/create-checkout-session` generating signed checkout URLs.
  3. Webhook Receiver: `POST /api/billing/webhook` with signature verification, replay protection, and idempotency key handling.
  4. Firestore Schema: `/subscriptions/{subId}` tracking `status`, `currentPeriodEnd`, `planId`, `cancelAtPeriodEnd`.
- **Failure Mode & Fallback:** If PayFast webhooks fail, periodic reconciliation worker polls the PayFast Subscription Query API to synchronize active statuses.

### `ENAB-005`: Server-Side Entitlement & Quota Enforcement Middleware
- **Strategic Impact:** Eliminates client-side paywall bypasses by enforcing entitlements on the Express backend before data serialization.
- **Components Required:**
  1. Express Middleware `requireEntitlement(feature: string, requiredTier?: PlanTier)`:
     - Decodes user token; inspects claims and active Firestore subscription.
     - Checks usage quota counters (e.g. `exports_used_this_month < export_limit`).
     - Returns `402 Payment Required` with paywall metadata on failure.
  2. Atomic Firestore Increment: Uses `FieldValue.increment(1)` inside a Firestore transaction when generating paid dossiers.
  3. Client Entitlement Hook `useEntitlement(featureKey)`: Provides synchronous UI gating for buttons, drawers, and export triggers.

### `ENAB-007`: Cryptographic SHA-256 Report Sealing & QR Verification
- **Strategic Impact:** Establishes CapeWise as an unimpeachable legal and financial standard by rendering reports tamper-evident.
- **Components Required:**
  1. Hashing Algorithm: Computes `SHA-256` digest of canonical property snapshot JSON: `{ erf, valuation, zoning, date, ratesResult }`.
  2. Public Seal Registry: Stores `{ sealId, hash, parcelId, generatedAt, expiresAt, metadata }` in Firestore `/report_seals`.
  3. QR Code Generator: Renders vector QR pointing to `https://capewise.co.za/verify/${sealId}` embedded into the PDF footer.
  4. Public Verification Route: Unauthenticated React route `/verify/:sealId` displaying the verified statutory parameters for banks and conveyancers.

---

## 2a. Import-Promoted Enabler Specifications (Task #27, 2026-10-08)

### `ENAB-017`: Tenant-Attributed Usage, Cost & Metering Ledger
- **Strategic Impact:** Makes contribution per delivered output knowable. Both mirrors make cost metering a
  precondition for pricing decisions rather than a follow-up: the blueprint lists "Data-cost ledger and cost
  controls" as P1 with the rationale "Protects gross margin" (`07:204`), and the report's `F4` foundation requires
  that "Usage has real unit costs and tenant attribution; retries do not double-charge; quotas constrain paid feeds,
  AI and imports; source failures are visible" (`08:523`).
- **Components Required:** per-tenant usage records keyed by feature and third-party call; cost attribution for
  Algolia / Azure / Gemini / tiles; idempotency so a retried job cannot double-charge; overage visibility.
- **Boundary:** this enabler **does not** decide any price or margin. The report's "at least 70% contribution"
  guardrail is its own **proposed, unvalidated** target and its scope is flagged unresolved by the mirror itself
  (`08:677`, `08:743-748`) — see `RES-011`/`RES-012`. Existing agent-core `budgetRemainingCent` context
  (`AGENTS.md` §13) is the current partial seed and must be reused, not forked.
- **Interacts with:** `RISK-008` (unmetered Gemini cost runaway), `ENAB-005`, `ENAB-016`.

### `ENAB-018`: Commercial Funnel & Order-Ledger Instrumentation (consent-separated)
- **Strategic Impact:** Without it, every conversion and retention figure in the planning tree is unmeasurable —
  gap G-1 says the targets "cannot be met *or missed*" (`10-DELIVERY-WAVES.md` §4.1 gap **G-1**). `CDG-03` cannot be accepted
  at all until analytics exist.
- **Components Required:** the `RES-017` event taxonomy first; then order↔delivery reconciliation records
  (payment → dossier → refund/cancellation) and a funnel ledger.
- **Hard privacy constraint (not negotiable):** essential order records must be **separated from consent-dependent
  marketing analytics** (`08:440`), and GA4 stays denied-by-default (`AGENTS.md` §6). No funnel event may be added
  before explicit consent, and no mirror-sourced percentage may be pre-loaded as a target.
- **Interacts with:** `RES-017`, `RES-013`, `PBI-004`, `PBI-025`, `MS-04`, `CDG-02`, `CDG-03`.

### `ENAB-019`: Asynchronous Feasibility Assessment Job Queue
- **Strategic Impact:** Enables long-running, multi-layer GIS spatial intersections (DMS 2015 zoning, HPOZ overlays, slope thresholds, coastal setbacks) to execute asynchronously without HTTP connection timeout.
- **Components Required:** In-memory / database job queue with unique `jobId`, status polling endpoint (`GET /api/permitwise/jobs/:jobId`), execution timeouts, retry policies, and webhook delivery.
- **Architecture Governance:** Follows candidate [`ADR-0018`](../decisions/ADR-0018-assessment-execution-orchestration.md) (Version-pinned execution & state machine).
- **Interacts with:** `PBI-034`, `FEAT-PERM-001`, `FEAT-PERM-002`.

### `ENAB-020`: Cadastral Lineage Graph & Assembly Store
- **Strategic Impact:** Solves the core GIS data modeling challenge of distinguishing historical parent parcels, subdivided child erven, and consolidated multi-parcel development assemblies.
- **Components Required:** PostgreSQL directed acyclic graph (DAG) adjacency store tracking parcel parent-child lineage, SG26 parcel codes, and spatial union boundaries (`ST_Union`).
- **Architecture Governance:** Follows candidate [`ADR-0019`](../decisions/ADR-0019-property-identity-and-cadastral-lineage.md) (Property Identity & Cadastral Lineage).
- **Interacts with:** `PBI-030`, `PBI-031`, `FEAT-PERM-003`.

### `ENAB-021`: Spatial Risk Vector & Hard Blocker Pipeline
- **Strategic Impact:** Guarantees that fatal statutory constraints (heritage demolition bans, coastal high-water setbacks, extreme slope hazards) deterministically override and cap aggregate feasibility scores.
- **Components Required:** Metric spatial compute pipeline in PostGIS (EPSG:4326 interchange, local metric projection EPSG:2056/3857), distance-to-constraint calculators, and the mandatory Hard Blocker Gate (caps score at <= 25/100).
- **Architecture Governance:** Follows candidate [`ADR-0024`](../decisions/ADR-0024-gis-data-provenance-and-spatial-compute.md) and [`ADR-0025`](../decisions/ADR-0025-explainable-scoring-and-ai-boundaries.md).
- **Interacts with:** `PBI-028`, `PBI-029`, `FEAT-PERM-002`.

### `ENAB-022`: Tamper-Evident Feasibility Cryptographic Seal Engine
- **Strategic Impact:** Provides institutional trust for PDF feasibility dossiers presented to banks, municipal officials, and investment committees by ensuring tamper-evidence and statutory timestamp verification.
- **Components Required:** SHA-256 payload normalizer, digital hash digest embedding in PDF metadata/footer, QR code generator linking to `/verify/:hash`, and Firestore `/feasibility_seals` registry.
- **Architecture Governance:** Follows candidate [`ADR-0018`](../decisions/ADR-0018-assessment-execution-orchestration.md) and [`ADR-0021`](../decisions/ADR-0021-commercial-entitlement-report-lifecycle.md).
- **Interacts with:** `PBI-032`, `PBI-033`, `FEAT-PERM-004`.

---

## 3. Enabler-to-Feature Unlocking Graph

```mermaid
flowchart TD
    ENAB001["ENAB-001 Route Auth Parity"] --> ENAB005["ENAB-005 Entitlement Guard"]
    ENAB002["ENAB-002 Privilege Closure"] --> ENAB003["ENAB-003 Firestore Rules"]
    ENAB004["ENAB-004 Payment Engine"] --> ENAB005
    ENAB005 --> FEATCOMM01["FEAT-COMM-001 Pro Subscription"]
    ENAB005 --> FEATCOMM02["FEAT-COMM-002 Pay-Per-Export"]
    ENAB006["ENAB-006 PDF Pipeline"] --> FEATREP01["FEAT-REP-001 Due Diligence Dossier"]
    ENAB007["ENAB-007 SHA-256 Seal"] --> FEATREP01
    ENAB007 --> FEATVAL01["FEAT-VAL-001 Rates Objection Pack"]
    ENAB015["ENAB-015 3D LOD Optimization"] --> FEATPLAN01["FEAT-PLAN-001 3D Massing Extrusion"]
    ENAB013["ENAB-013 MCP Token Guard"] --> FEATDEV01["FEAT-DEV-001 Outbound MCP Server"]
    ENAB004 --> ENAB017["ENAB-017 Usage/Cost Ledger"]
    ENAB005 --> ENAB017
    RES005["RES-005 merchant choice (OPEN)"] --> ENAB004
    ENAB018["ENAB-018 Funnel & Order Ledger"] --> CDG03["CDG-03 repeatability review"]
    RES017["RES-017 event taxonomy"] --> ENAB018
    ENAB019["ENAB-019 Feasibility Job Queue"] --> FEATPERM01["FEAT-PERM-001 Permitting Screener"]
    ENAB021["ENAB-021 Spatial Risk Vector Pipeline"] --> FEATPERM02["FEAT-PERM-002 Departure Risk Engine"]
    ENAB020["ENAB-020 Cadastral Lineage Store"] --> FEATPERM03["FEAT-PERM-003 Assembly Matrix"]
    ENAB022["ENAB-022 Feasibility Cryptographic Seal"] --> FEATPERM04["FEAT-PERM-004 Feasibility Dossier"]
```

`ENAB-017`/`ENAB-018` and the `RES-005` → `ENAB-004` edge were added 2026-10-08 from the import reconciliation;
the `RES-005` edge is the point `CONFLICT-011` makes — the billing engine is gated on an open research spike.
`ENAB-019` through `ENAB-022` were added 2026-10-14 under the PermitWise expansion (`Domain 13`).

---


## Portfolio reconciliation — 2026-10-15

The six-round interview (QDR-026–049) and exact Markdown authorization (QDR-050) govern this package, qualified by the current-task buyer answer QDR-060. Estate agents and registered planners/small consultancies remain research candidates; choose a first buyer only after discovery. QDR-060 supersedes QDR-059's separate-session selection for this documentation package; QDR-059 is retained as decision history. FEAT-COMM-002 owns the R200 total-payable source-brief hypothesis; its conditional plan remains preparation-only. Factual corrections and decision synchronization may proceed; new wedge features, expanded specifications and automation remain held until three genuine paid-and-delivered orders plus twelve logged conversations are evidenced. No current rates estimate, statutory clearance, certified valuation, mandatory MCP/AI, automatic subscription or public cryptographic promise. P0 trust/security retains precedence. Document 15 remains dispatch authority; no implementation, customer contact, operation or charging authority follows from documentation approval.

### Existing enabler reuse and acceptance gaps

| Existing owner | Reuse / current evidence | Required future acceptance, not a new enabler ID |
|---|---|---|
| ENAB-004/005 | Provider ports, stores, entitlement guard exist; actual billing routes remain stubbed | Mounted verified settlement, signature/replay/amount/refund/idempotent fulfillment and fail-closed access before automated commerce |
| ENAB-006 | Existing PDF/report rendering | Real minimum-evidence/reviewer hold and accessible text parity; do not introduce a second report engine |
| ENAB-007/022 | Hash/lookup source exists; PermitWise is a variant | Define shared JSON/PDF/issuer verification boundaries and privacy; do not equate record lookup with artifact correctness |
| ENAB-017/018 | Existing cost/usage and order/funnel owners | Pilot may measure cash/time privately without a new metered telemetry platform; analytics consent remains denied by default |
| ENAB-020/021 | Later cadastral/risk pipelines | Topology/provenance/source-date/coverage/reuse evidence; no union-as-legal-consolidation or overlay-as-prohibition |
| ENAB-023/024 | Historical scoped 036/037 auth/test remediation | Retain dated evidence; no broader statutory source or data assurance inferred |

No Python/Go sidecar, queue, database migration, MCP client or new agent/skill is required or authorized here. Repair/reuse criteria for the existing three skills/two drafts live only in the R200 plan appendix. Future implementation requires concrete bottleneck evidence, contracts and approved file scope.

*End of Document 06 — Technical Enabler Backlog*
