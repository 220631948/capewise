<!--
FILE: docs/planning/09-DEPENDENCY-MAP.md
PURPOSE: System-wide dependency analysis, Mermaid structural graphs, critical path identification, and unblocking sequences.
LAST-VERIFIED: 2026-10-16 (factual documentation and decision synchronization; no runtime acceptance)
AUTHORITY: High (Dependency & Critical Path Mapping)
CHANGE NOTES:
  - 2026-10-16 (QDR-053): Synchronized actual buyer/continuation decisions and qualified historical claims; factual corrections only.
  - 2026-10-15 (PORTFOLIO-2026-10): Synchronized owner-approved R200 intent, evidence limits, portfolio ownership and conditional sequencing; no application dispatch approval.
  - 2026-10-15 (SPEC-UPDATE-023): owner-approved PermitWise identity and dependency synchronization; remediation gates and PBI-038 represented without ratifying candidate ADRs.
  - 2026-10-14 (PRAR-X PermitWise Expansion Gate 1): Added §6 detailing the PermitWise land use permitting and feasibility dependency graph (`FEAT-PERM-001`..`004`, `ENAB-019`..`022`, `RES-021`..`024`, `PBI-026`..`035`, and candidate ADRs).
  - 2026-10-13 (QDR-025): added PBI-014 execution-gate table, replaced its dangling DEC-007 reference with canonical authority, retained undisposed IMP-012 and research/commercial gates.
  - 2026-10-08 (Task #27): added §4 (dependency map for the promoted retention set `PBI-014`/`PBI-017`/
    `PBI-021`…`PBI-025`, with `RES-005` and `RES-017` called out as cross-cutting open gates) and §5
    (import items deliberately NOT placed on any dependency path, each with its reason and its hold point).
    Nothing existing in §1–§3 was edited; `ENAB-012`'s disputed `WAVE-3` mapping remains untouched (G-5).
-->

# Document 09 — System Dependency Map

> **Status:** ACTIVE & AUTHORITATIVE  
> **Master Index:** [00-PLANNING-INDEX.md](00-PLANNING-INDEX.md)  
> **Purpose:** Prevents architectural bottlenecks, circular dependencies, and stranded engineering work by mapping prerequisites before implementation starts.

---

## 1. Deferred automated platform path

The inherited graph below describes the automated subscription/payment/report platform proposal. It is not the mandatory path to the first paying customer and does not establish implemented integration. The candidate concierge path in the current portfolio reconciliation later in this document has its own source/privacy/review/payment/refund/operating approvals; it does not require subscription or public-seal automation. Both buyer groups remain research candidates and QDR-052/053 retain the expansion evidence gate.

```mermaid
flowchart TD
    classDef foundation fill:#ef4444,stroke:#991b1b,color:#ffffff,font-weight:bold;
    classDef billing fill:#f59e0b,stroke:#b45309,color:#ffffff,font-weight:bold;
    classDef report fill:#10b981,stroke:#047857,color:#ffffff,font-weight:bold;
    classDef revenue fill:#6366f1,stroke:#4338ca,color:#ffffff,font-weight:bold;

    subgraph "Phase 0: Trust & Security Foundation (Wave 0)"
        E001["ENAB-001 Express Route Auth Parity"]:::foundation
        E002["ENAB-002 Privilege Escalation Fix"]:::foundation
        E003["ENAB-003 Multi-Tenant Firestore Rules"]:::foundation
    end

    subgraph "Phase 1: Commercial Plumbing (Wave 1)"
        E004["ENAB-004 Payment Gateway (PayFast/Stripe)"]:::billing
        E005["ENAB-005 Entitlement Middleware & Quotas"]:::billing
        FCOMM01["FEAT-COMM-001 Pro Subscription"]:::billing
        FCOMM02["FEAT-COMM-002 Pay-Per-Export Checkout"]:::billing
    end

    subgraph "Phase 2: First High-Yield Products (Wave 2)"
        E006["ENAB-006 PDF Generation Pipeline"]:::report
        E007["ENAB-007 SHA-256 Report Seal & QR"]:::report
        FREP01["FEAT-REP-001 Due Diligence Dossier"]:::revenue
        FVAL01["FEAT-VAL-001 GV2025 Objection Pack"]:::revenue
    end

    E001 --> E005
    E002 --> E003
    E003 --> E005
    E004 --> E005
    E005 --> FCOMM01
    E005 --> FCOMM02
    E006 --> FREP01
    E007 --> FREP01
    FCOMM02 --> FREP01
    FCOMM01 --> FREP01
    FREP01 --> FVAL01
```

### Critical Path Analysis:
1. **Bottleneck 1: `ENAB-001` & `ENAB-002` (Security Foundation):** If Express routes and invite tokens are not secured, deploying payment webhooks exposes financial transactions and privileged claims to injection attacks.
2. **Bottleneck 2: `ENAB-004` & `ENAB-005` (Monetization Engine):** Without server-side entitlement guards, any PDF dossier or 3D feature released will be scraped or downloaded for free.
3. **Delivery Milestone:** Resolving `ENAB-001` through `ENAB-007` unlocks the primary recurring revenue product (`FEAT-REP-001`).

---

## 2. Multi-Domain Dependency Matrix

### PBI-014 execution gates (2026-10-13)

The [conditional plan](../plans/2026-10-13-pbi-014-deals-stage-validation-and-team-activity.md) can be authored under QDR-025 while implementation remains **BLOCKED**. This table supplements §4's retention dependency; no accepted decision or research record is marked closed.

| Gate | Evidence / issue | Required disposition / owner |
|---|---|---|
| Architecture and field/lifecycle policy | ADR-005 Proposed; value/assignee/metadata rights, requirement mutation, create/archive, membership authority/races and legacy/capacity limits remain open. | Explicit acceptance/disposition by PLATFORM and PO; QA/SEC reviews proof. |
| IMP-012 | Spine `06-IMPLEMENTATION-PLAN.md:322` retains this prerequisite; hook reads/writes Firestore only. Local source evidence does not waive a cross-store dependency. | PLATFORM records retain/narrow/remove with evidence before Task 1. |
| Deal entitlement/quota | ENAB-005's existing subscription/export policy is not proof of the spec's Free-three or deals entitlement. | PO/GTM decides availability/quota; PLATFORM defines atomic enforcement; no invented pricing/paywall. |
| Required audit / membership | ENAB-014 logging catches persistence failure; ENAB-001/003 CURRENT labels do not prove transaction-safe authority or revocation. | PLATFORM accepts consistent membership and atomic required-audit contract; actual API/emulator denial/retry tests. |
| Retention and measurement | §4 requires RES-013; MS-08/RES-017 may constrain retention/event scope. | PO/GTM records disposition, or explicitly authorizes separated technical scope and gate disposition. No engineering-test waiver. |
| Execution authority and evidence | Documentation approval authorizes this package only. Runtime/emulator/browser/operational checks not performed here. | Separate implementation scope, DoR evidence and operational/test authorization; recheck current source and Git. |

The matrix below describes broader dependencies; for PBI-014, apply this gate table alongside it. A plan link does not make an item NOW READY.

| Downstream Target Feature | Required Technical Enablers | Required External Datasets | Required Research Spikes | Precedent Architecture Decisions |
|---|---|---|---|---|
| `FEAT-REP-001` (Due Diligence Dossier) | `ENAB-004`, `ENAB-005`, `ENAB-006`, `ENAB-007` | `DATA-001`, `DATA-002`, `DATA-003` | `RES-001`, `RES-003` | `DEC-001` (Dossier as year-round anchor) |
| `FEAT-VAL-001` (Rates Objection Pack) | `ENAB-005`, `ENAB-006`, `ENAB-007` | `DATA-002`, `DATA-004` | `RES-001`, `RES-002` | `DEC-002` (Canonical `coctFY2025()`) |
| `FEAT-PLAN-001` (DMS 2015 3D Massing) | `ENAB-005`, `ENAB-015` | `DATA-001`, `DATA-003` | `RES-006`, `RES-008` | `DEC-003` (Client-side Three.js) |
| `FEAT-SPAT-001` (Site Assembly Studio) | `ENAB-005`, `ENAB-006` | `DATA-001`, `DATA-003`, `DATA-005` | None | `DEC-004` (Turf.js spatial union) |
| `FEAT-PROP-001` (Sectional Title Units)| `ENAB-005`, `ENAB-012` | `DATA-004`, `DATA-005` | `RES-004` (**HARD BLOCKER**) | `DEC-005` (Parent erf container) |
| `FEAT-DEV-001` (Outbound MCP Server) | `ENAB-001`, `ENAB-013` | `DATA-001`, `DATA-002`, `DATA-003` | None | `DEC-006` (Token-metered stdio/SSE) |
| `FEAT-COLL-001` (Deals CRM & Pipeline)| `ENAB-001`, `ENAB-003`, `ENAB-005`, `ENAB-014`; IMP-012 disposition open | None (user-generated; legacy review remains) | `RES-013`; RES-017/MS-08 disposition | [ADR-001](../decisions/ADR-001-identity-and-tenancy.md), QDR-020..024; [ADR-005](../decisions/ADR-005-deal-workflow-and-activity-atomicity.md) **Proposed**; execution gates above. Previous DEC-007 reference was dangling. |
| `FEAT-ENT-001` (Audit Logs & Governance)| `ENAB-001`, `ENAB-014` | None | None | `DEC-008` (Append-only audit stream) |

---

## 3. Fast-Track Independent Work Streams

Features that do **NOT** lie on the critical revenue path and can proceed in parallel without blocking core monetization:

```mermaid
flowchart LR
    subgraph "GIS & Spatial Tools Track"
        CAP007["CAP-007 Site Assembly"] --> FSPAT01["FEAT-SPAT-001 Assembly Studio UI"]
        CAP006["CAP-006 3D Massing Engine"] --> FPLAN01["FEAT-PLAN-001 3D Massing UI Polish"]
    end

    subgraph "Developer Track"
        CAP014["CAP-014 MCP Core Engine"] --> E013["ENAB-013 API Key Guard"]
        E013 --> FDEV01["FEAT-DEV-001 MCP Server Release"]
    end

    subgraph "Data & Analytics Track"
        DATA007["DATA-007 Flood Vectors"] --> FSPAT02["FEAT-SPAT-002 Climate Screener"]
        DATA006["DATA-006 HPOZ Vectors"] --> FPLAN02["FEAT-PLAN-002 Heritage Screener"]
    end
```

- **3D Massing & Site Assembly UI Polish:** Core math and geometry computation already exist in `ZoningEnvelopeMassingService.ts` and `siteAssemblyService.ts`. UI polish can proceed without waiting for payment gateway integration.
- **Outbound MCP Server Hardening:** Existing transport and API-key guard code are partial implementation evidence. Preserve and verify the current SSE/message surface, source/demo provenance and client compatibility before release; do not assume a new auth/transport layer is required or that tool output is factual because the protocol responds.
- **Environmental Hazard Screening:** Ingesting provincial floodline vectors (`DATA-007`) and running spatial intersection with parcel bounds is a pure geospatial task decoupled from commercial billing.

---

## 4. Promoted Retention Set & Import Dependencies (added 2026-10-08, Task #27)

Closes the dependency half of `CONFLICT-008` / gap **G-4**: `MS-08` previously had no upstream map because the
retention items existed only inside `docs/specifications/07-COMMERCIAL-FEATURE-BLUEPRINT.md:353-360`.

| Downstream Target | Source Item (mirror) | Required Technical Enablers | Required External Datasets | Required Research Spikes | Precedent / Gating Decision |
|---|---|---|---|---|---|
| `PBI-014` (Deals stage validation) | `RET-01` (`07:355`) | `ENAB-001`, `ENAB-003`, `ENAB-005` | None (user-generated) | `RES-013` | Firestore tenant-isolation pattern of `ENAB-003`; **§2's `DEC-007` label for it is dangling** (`CONFLICT-010` item 7) — cited here by enabler, not by decision ID |
| `PBI-021` (Project evidence timeline) | `RET-02` (`07:356`) | `ENAB-003`, `ENAB-010` | None | `RES-013` | Authoritative work-object store is **unresolved** (`08:129`) — a decision, not an assumption |
| `PBI-022` (Reusable analysis templates) | `RET-03` (`07:357`) | `ENAB-005`, `ENAB-017` | `DATA-001`, `DATA-003` | `RES-013` | Must reuse `userPreferences/{uid}` sync (`AGENTS.md` §4), never fork a second preferences model |
| `PBI-017` (White-label outputs) | `RET-04` (`07:358`) | `ENAB-006`, `ENAB-009` | None | `RES-011` | Already `BLOCKED` behind `PBI-007` in `15-NEXT-WORK-QUEUE.md` §1D |
| `PBI-023` (Evidence-copilot governance) | `RET-05` (`07:359`) | `ENAB-005`, `ENAB-017` | `DATA-002`, `DATA-003` | `RES-015` | Provenance model D9 + `GATE-12`; PII scrub before any LLM call (`AGENTS.md` §6) |
| `PBI-024` (Dossier version & change log) | `RET-06` (`07:360`) | `ENAB-007`, `ENAB-014` | None | `RES-020` | Hash = payload match, **never** fact certification (`08:267`) |
| `PBI-025` (Segment onboarding + sample) | `CFR-003` / `CF-03` (`08:272-279`) | `ENAB-009`, `ENAB-018` | None | `RES-017` | No pricing shown before `RES-011`/`RES-012`; a11y defects owned by `GATE-07`/`GATE-08` |

**Two cross-cutting gates the mirrors make explicit and the map must not route around:**

1. **`RES-005` (merchant evaluation) gates the entire billing spine, therefore every row above indirectly.**
   `ENAB-004`'s title names two providers but `MS-03` states "`RES-005` must close first"
   (`10-DELIVERY-WAVES.md` §4 row `MS-03`). `11-RISK-ASSUMPTION-DECISION-REGISTER.md` §3 `DEC-006` marks a dual adapter `APPROVED` — that contradiction is
   `CONFLICT-011` and is **not resolved by this map**.
2. **`RES-017` (funnel instrumentation) gates every measurable acceptance criterion above.** With no event
   taxonomy and no baseline (gap G-1, `10-DELIVERY-WAVES.md` §4.1 gap **G-1**), a "retention" enabler cannot be accepted or
   rejected on evidence. `MS-08` is therefore mapped, not scheduled.

```mermaid
flowchart LR
    E003["ENAB-003 Tenant Rules"] --> P021["PBI-021 Evidence Timeline"]
    P019["PBI-019 Multi-Seat Invites"] --> P021
    P021 --> P022["PBI-022 Analysis Templates"]
    E005["ENAB-005 Entitlements"] --> P022
    E017["ENAB-017 Cost Ledger"] --> P022
    E017 --> P023["PBI-023 Copilot Governance"]
    P003["PBI-003 Statutory Rates"] --> P023
    P006["PBI-006 SHA-256 Seal"] --> P024["PBI-024 Version / Change Log"]
    E014["ENAB-014 Audit Stream"] --> P024
    P007["PBI-007 Dossier Engine"] --> P025["PBI-025 Segment Onboarding"]
    E018["ENAB-018 Funnel Ledger"] --> P025
    R017["RES-017 Event Taxonomy (OPEN)"] -.-> E018
    R005["RES-005 Merchant Choice (OPEN)"] -.-> E004g["ENAB-004 Payment Engine"]
    E004g --> E017
    R013["RES-013 Repeat-Demand Evidence (OPEN)"] -.-> P021
```

---

## 5. Not Promoted From The Imports — Dependency Reasons (2026-10-08)

Recorded so no future agent re-derives them as new work. Full per-item table: `13-TRACEABILITY-MATRIX.md` §3–§6.

| Import Item | Why it is not on any dependency path yet | Held At |
|---|---|---|
| `GROW-01`/`02`/`03`/`04`/`08` (public teasers, calculators, SEO pages) | Public index surface is blocked on the canonical-origin gap (`10-DELIVERY-WAVES.md` §4.1 gap **G-2**) — `capewise.co.za` returned `000`; SEO/OPT IDs are owned by `docs/performance/`, which this task must not edit. | `MS-06`, gap G-2 |
| `GROW-05`/`GROW-06`, `ENT-04` (watchlists, digests, scheduled monitoring) | **No `CAP-` or `FEAT-` row exists for watchlists/monitoring anywhere in `02` or `03`** — the mirrors call the surface "EXISTING"/"CURRENT/PARTIAL" (`08:130`, `07:333`) but the capability matrix has no record of it. Coverage gap, not a dependency. | `CONFLICT-010` item 8 |
| `GROW-07` (referral / team invite loop) | Depends on `PBI-019` + `ENAB-003`, and POPIA s.69 marketing-consent design (`08:510`) is unresolved. | `RES-002`, `PBI-019` |
| `ENT-01` (bulk portfolio screening) | Requires `ENAB-010` durable jobs + `ENAB-017` cost ceilings; "Queue infrastructure requires a measured workload" (`08:364`). No workload measured. | `RES-011`, `ENAB-010` |
| `ENT-02`/`ENT-03` (commercial REST API + MCP) | `PBI-012`/`ENAB-013` cover the token guard; the *commercial* layer needs `RES-005` closed + `ENAB-017`. Blueprint itself defers: "Auth, scopes, metering first" (`07:442`). | `RES-005`, `ENAB-017` |
| `ENT-05` (SSO / audit / SLA / recovery) | Already `DEFERRED` in `15-NEXT-WORK-QUEUE.md` §5 (Wave-5 entry criterion unmet); `CONFLICT-002` shows zero accounts exist. | `RES-020` |
| `ENT-06` (private governed overlays) | Touches tenant isolation and Azure Blob upload paths; requires `ENAB-003` completion + a data-governance decision not taken. | `ENAB-003`, `CAP-019` |
| `MOAT-01` (amendment/change monitor) | Undefined in its own source — matrix-only ID with no spec, dependencies or buyer (`07:457-475`). Not specifiable. | `RES-018` |
| `CF-14` (CRM/office connectors) | Source's own gate is "three paying firms request the same connector" (`08:383`); no firms, no requests. | `RES-019` |
| `CF-16` (professional-review handoff) | Legality of a referral/coordination fee is unstated even by the source (`08:401`) and its citation is defective (`08:403-404`). | `RES-014` |
| `CF-13`/`Old REV-05` (pending conveyancing) | Both Tier 4 sources defer it for want of any verified feed (`08:149`, `07:555`). | `RES-016` |

---

## 6. PermitWise Land Use Permitting & Feasibility Dependency Flow (`PERM` Domain 13)

PermitWise capabilities depend on CapeWise's core spatial cadastre (`CAP-001`), zoning engine (`CAP-004`), and commercial billing infrastructure (`ENAB-004`, `ENAB-005`). They introduce four new technical enablers (`ENAB-019`..`ENAB-022`) and are governed by candidate ADRs (`ADR-0017`..`ADR-0025`).

### 6.1 Critical Path & Dependency Graph

```mermaid
flowchart TD
    classDef enabler fill:#f59e0b,stroke:#b45309,color:#ffffff,font-weight:bold;
    classDef feature fill:#10b981,stroke:#047857,color:#ffffff,font-weight:bold;
    classDef research fill:#8b5cf6,stroke:#6d28d9,color:#ffffff,font-weight:bold;
    classDef adr fill:#3b82f6,stroke:#1d4ed8,color:#ffffff,font-weight:bold;

    subgraph "Governance & Architecture (Candidate ADRs)"
        ADR017["ADR-0017 Modular Monolith - PROPOSED"]:::adr
        ADR018["ADR-0018 Async Job Orchestration - PROPOSED"]:::adr
        ADR019["ADR-0019 Cadastral Lineage DAG - PROPOSED"]:::adr
        ADR022["ADR-0022 Scheme Change Detection - PROPOSED"]:::adr
        ADR025["ADR-0025 Hard Blocker Gate - PROPOSED"]:::adr
    end

    subgraph "Research Validation Gates (Spikes)"
        R021["RES-021 MPT Open Data (Wave 4)"]:::research
        R022["RES-022 Statutory Disclaimers (Wave 3)"]:::research
        R023["RES-023 Feasibility Pricing WTP (Wave 3)"]:::research
        R024["RES-024 Lineage Feeds (Wave 3)"]:::research
        R025["RES-025 Scheme Authority - OPEN"]:::research
    end

    subgraph "Technical Enablers"
        E019["ENAB-019 Feasibility Job Queue"]:::enabler
        E020["ENAB-020 Lineage & Assembly Store"]:::enabler
        E021["ENAB-021 Spatial Risk Pipeline"]:::enabler
        E022["ENAB-022 Feasibility Cryptographic Seal"]:::enabler
    end

    subgraph "Wave 3: Permitting Feasibility Core"
        P026["PBI-026 Permitted Rights Matrix"]
        P027["PBI-027 Departure Delta Calc"]
        P028["PBI-028 Opportunity Scoring"]
        P036["PBI-036 Route Auth Acceptance (ENAB-023)"]
        P037["PBI-037 Executable Tests (ENAB-024)"]
        P038["PBI-038 Consent and Rezoning - BLOCKED"]
        P029["PBI-029 Hard Blocker Gate"]
        P030["PBI-030 Cadastral Union"]
        P031["PBI-031 Bulk Yield Delta"]
        P034["PBI-034 Job Status Polling"]
        FPERM01["FEAT-PERM-001 Permitting Screener"]:::feature
        FPERM02["FEAT-PERM-002 Departure Risk Engine"]:::feature
        FPERM03["FEAT-PERM-003 Opportunity Matrix"]:::feature
    end

    subgraph "Wave 4: Archival Feasibility Dossier"
        P032["PBI-032 Archival PDF Gen"]
        P033["PBI-033 Verification Seal Endpoint"]
        P035["PBI-035 Scheme Change Notification"]
        FPERM04["FEAT-PERM-004 Feasibility Dossier"]:::feature
    end

    ADR017 --> P026
    ADR018 --> E019
    E019 --> P034
    P034 --> FPERM01
    P026 --> P027
    P026 --> P038
    P038 --> FPERM01
    P036 --> P028
    P037 --> P028
    P036 --> P038
    P037 --> P038
    P026 --> P028
    P027 --> P028
    P028 --> FPERM03
    P026 --> FPERM01
    R022 --> FPERM01
    R022 --> P038
    R025 -.-> P026
    R025 -.-> P027

    ADR025 --> P029
    E021 --> P029
    P028 --> P029
    P027 --> FPERM02
    P029 --> FPERM02
    R021 -.-> FPERM02

    ADR019 --> E020
    R024 --> E020
    E020 --> P030
    P030 --> P031
    P031 --> FPERM03

    R023 --> FPERM01
    R023 --> FPERM04

    E022 --> P033
    FPERM01 --> P032
    FPERM02 --> P032
    FPERM03 --> P032
    P032 --> P033
    P033 --> FPERM04
    ADR022 --> P035
    P035 --> FPERM04
```

### 6.2 Pre-requisite Summary Table

**Graph ownership (SPEC-UPDATE-023):** Document 05 §4 and `DEC-016` own the identities and PBI edges: 026 → 027; 026/027 → 028; 026/036/037/RES-022 → 038; 036/037 → 028; 028 → 029. The approved PBI-036/037 plan owns the remediation acceptance gate. `ENAB-021` feeds 029's real spatial remainder; `OQ-004` still requires owner disposition and is not resolved by this graph correction. Research-to-feature and candidate-ADR arrows remain design dependencies, not evidence of completed spikes or accepted ADRs. `RES-025`/`DATA-012` still gate statutory authority; 036/037 acceptance alone cannot dispatch 028/038. The execution queue owns current statuses.

| PermitWise Feature | Direct Enabler Prerequisites | Research Gates | Architectural Governance | Target Delivery Wave |
|---|---|---|---|---|
| [`FEAT-PERM-001`](../features/permitwise/FEAT-PERM-001-permit-feasibility-screener.md) (Permitting Screener) | `ENAB-019` (Job Queue), `CAP-004` (Zoning Service) | `RES-022` (Disclaimers), `RES-023` (WTP) | [`ADR-0017`](../decisions/ADR-0017-permitwise-modular-architecture.md), [`ADR-0024`](../decisions/ADR-0024-gis-data-provenance-and-spatial-compute.md) | `WAVE-3` |
| [`FEAT-PERM-002`](../features/permitwise/FEAT-PERM-002-departure-risk-engine.md) (Departure Risk Engine) | `ENAB-021` (Risk Pipeline), `PBI-026` (Rights Matrix) | `RES-021` (MPT Precedent Extraction) | [`ADR-0025`](../decisions/ADR-0025-explainable-scoring-and-ai-boundaries.md) | `WAVE-3` |
| [`FEAT-PERM-003`](../features/permitwise/FEAT-PERM-003-development-opportunity-matrix.md) (Assembly Matrix) | `ENAB-020` (Lineage Store), `CAP-001` (Cadastre) | `RES-024` (Consolidation Records) | [`ADR-0019`](../decisions/ADR-0019-property-identity-and-cadastral-lineage.md) | `WAVE-3` |
| [`FEAT-PERM-004`](../features/permitwise/FEAT-PERM-004-immutable-feasibility-dossier.md) (Feasibility Dossier) | `ENAB-022` (Cryptographic Seal), `ENAB-006` (PDF Lib) | `RES-023` (Dossier Pricing) | [`ADR-0018`](../decisions/ADR-0018-assessment-execution-orchestration.md), [`ADR-0021`](../decisions/ADR-0021-commercial-entitlement-report-lifecycle.md), [`ADR-0022`](../decisions/ADR-0022-regulatory-change-and-report-validity.md) | `WAVE-4` |

---

## Portfolio reconciliation — 2026-10-15

The six-round interview (QDR-026–049) and exact Markdown authorization (QDR-050) govern this package, qualified by the current-task buyer answer QDR-060. Estate agents and registered planners/small consultancies remain research candidates; choose a first buyer only after discovery. QDR-060 supersedes QDR-059's separate-session selection for this documentation package; QDR-059 is retained as decision history. FEAT-COMM-002 owns the R200 total-payable source-brief hypothesis; its conditional plan remains preparation-only. Factual corrections and decision synchronization may proceed; new wedge features, expanded specifications and automation remain held until three genuine paid-and-delivered orders plus twelve logged conversations are evidenced. No current rates estimate, statutory clearance, certified valuation, mandatory MCP/AI, automatic subscription or public cryptographic promise. P0 trust/security retains precedence. Document 15 remains dispatch authority; no implementation, customer contact, operation or charging authority follows from documentation approval.

### Concierge dependency path and automation separation

```mermaid
flowchart LR
  I[Defensible parcel identity] --> E[Minimum source evidence and reuse review]
  E --> S[Agreed scope and deadline]
  S --> P[Separately approved payment and confirmation]
  P --> Q[Draft and actual founder release review]
  Q --> D[Private PDF and accessible text delivery]
  D --> F[Feedback and actual cash/time evidence]
  F --> R[Repeat-use and stable QA gate]
  R --> A[Separately scoped automation proposal]
```

Missing minimum evidence routes to decline/hold before payment; a paid inability to meet the minimum routes to refund. These are operating requirements, not a new implemented lifecycle or accepted schema. MCP, public cryptographic verification, automated subscription billing and mandatory account creation are absent from this pilot critical path. Security/privacy and source integrity remain required.

The full automated dossier retains ENAB-004/005/006/007 acceptance gates; PERM-004 reuses shared reporting. Keep PBI-028 unverified scenario calculations distinct from authoritative parcel/overlay inputs; use-specific parking evidence, ADR/spec scoring reconciliation and legal/source gates block full release. A blanket “research ratified” label cannot close RES-021–025. No existing accepted dependency/ADR is silently removed: proposed protected amendments are Document 14.

*End of Document 09 — System Dependency Map*
