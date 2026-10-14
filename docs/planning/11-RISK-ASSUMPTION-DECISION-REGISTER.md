<!--
FILE: docs/planning/11-RISK-ASSUMPTION-DECISION-REGISTER.md
PURPOSE: Comprehensive RAID register capturing technical, legal, data, commercial, and operational risks, assumptions, decisions, and open questions.
LAST-VERIFIED: 2026-10-13 (PBI-014 amendment only; original register preserved)
AUTHORITY: High (Risk Governance & Decision Register)
CHANGE NOTES:
  - 2026-10-14 (PRAR-X PermitWise Expansion Gate 1): Added `RISK-009` and `RISK-010`, assumptions `ASM-006`..`008`, and candidate decisions `DEC-007`..`015` linking to candidate ADRs `ADR-0017`..`0025`.
  - 2026-10-13 (QDR-025): appended scoped PBI-014 risks/open decisions and approved-policy links; no existing DEC status changed and ADR-005 remains Proposed.
  - 2026-10-08 (Task #27, commercial-import reconciliation): annotated — **not rewritten** — `DEC-006`
    (its `APPROVED` dual-adapter PSP decision contradicts the still-OPEN `RES-005`, is not supported by any
    mirror, and `SRC-026` proposes the opposite "one payment provider" shape; recorded as `CONFLICT-011`,
    `RES-005` deliberately left unresolved) and `ASM-002` (its R350 price appears in **no** commercial mirror as a
    CapeWise figure; four candidate regimes are now live, tracked at `RES-011`/`RES-012`). Both source rows keep
    their original text so the audit trail survives.
  - 2026-10-08: `RISK-002` description corrected against current code (`server.ts:6984`, `:7006-7010`,
    `:7085`, `:7107-7128`). It was **not** downgraded — the escalation path still exists, it simply moved
    from the documented "unauthenticated `/api/onboard`" to a hard-coded invite-seed branch inside the
    authenticated production invite path, which grants `tenant_admin`. Probability raised Med → High
    because the seed strings are visible in the repository. Full reasoning: `CONFLICT-009` in document 01.
-->

# Document 11 — Risk, Assumption & Decision Register

> **Status:** ACTIVE & AUTHORITATIVE  
> **Master Index:** [00-PLANNING-INDEX.md](00-PLANNING-INDEX.md)  
> **Governance:** Captures immutable decisions (`DEC-xxx`), operational risks (`RISK-xxx`), critical assumptions (`ASM-xxx`), and open questions (`OQ-xxx`).

---

## 1. Master Risk Register (`RISK`)

| Risk ID | Risk Title & Description | Category | Prob | Imp | Sev | Affected Features | Mitigation Strategy | Trigger Event | Owner |
|---|---|---|---|---|---|---|---|---|---|
| `RISK-001` | **POPIA Violation on Deeds Data** (Exposing natural person owner names/IDs) | Legal / Privacy | High | High | **CRITICAL** | `FEAT-PROP-002`, `FEAT-REP-001` | Mandatory `scrubParcelData` filter on server; only corporate owners shown. | User exports PDF with unmasked natural person identity. | Compliance Lead |
| `RISK-002` | **Privilege Escalation via Hard-Coded Invite Seeding** — corrected 2026-10-08 from "Unauthenticated `/api/onboard` super_admin minting", which no longer matches the code: `/api/onboard` and `/api/invite/validate` both require auth and `super_admin` assignment is already gated (`server.ts:6984`, `:7006-7010`, `:7085`). The live vector is the dev "auto-seeding helper" inside the production invite path, which materialises two literal invite codes and self-provisions the caller with the invite's role — one of them `tenant_admin` (`server.ts:7107-7128`, `:7150-7190`). Literal strings intentionally not reproduced. See `CONFLICT-009`. | Security | High | High | **CRITICAL** | Entire Platform | Remove or environment-gate the seed block out of the shipped path; redeem invites once, bound to a uid, with expiry (`PBI-002` re-scoped); keep role assignment server-side only. | Any authenticated caller submitting a known seed string, or an external vulnerability probe. | Security Eng |
| `RISK-003` | **Municipal Valuation Objection Seasonal Revenue Cliff** | Commercial | High | High | **HIGH** | `FEAT-VAL-001` | Shift year-round core anchor to Evidence-Sealed Due Diligence Dossiers (`FEAT-REP-001`). | General Valuation Roll objection window closes. | Product Lead |
| `RISK-004` | **Municipal Cadastre Schema Breaking Change** | Data / External | Med | Med | **HIGH** | `CAP-001`, `CAP-003` | Schema validation adapter on data ingestion; automated contract integration tests. | CoCT updates GIS ArcGIS REST service fields without notice. | Data Engineer |
| `RISK-005` | **PayFast / Stripe Webhook Delivery Dropping** | Financial | Med | Med | **MEDIUM** | `FEAT-COMM-001` | Asynchronous webhook queue with retry worker and reconciliation polling fallback. | Customer pays but subscription state remains pending. | FinOps Eng |
| `RISK-006` | **Mobile GPU Crash on Complex 3D Massing Extrusions** | Performance | Med | Med | **MEDIUM** | `FEAT-PLAN-001` | Client-side Level-of-Detail (LOD) polygon decimation; WebGL context loss recovery handler. | Mobile user pans across dense multi-parcel 3D area. | Frontend Architect |
| `RISK-007` | **Sectional Title Data Feed Prohibitive Commercial Cost** | Licensing / Data | High | Med | **HIGH** | `FEAT-PROP-001` | Negotiate batch licensing with commercial aggregator; implement manual door number entry fallback. | Vendor quotes >R35 per individual section lookup. | Data Lead |
| `RISK-008` | **Unmetered Gemini Token Cost Runaway on Free Accounts** | Cloud Costs | High | Med | **HIGH** | `CAP-013`, `FEAT-AI-001` | Hard daily token ceilings per IP; strict tool call count limits (max 3 tools per turn). | Bot scrapes `/api/agent/stream` with automated queries. | DevOps Lead |
| `RISK-009` | **Municipal Planning Tribunal (MPT) Decision Open Data Access Gap** | Data / Legal | High | Med | **HIGH** | `FEAT-PERM-002` | Fallback to deterministic DMS 2015 statutory by-law rules; schedule MPT scraping as Wave 4 research spike `RES-021`. | Scraping MPT PDFs yields inconsistent or unstructured data (`CONFLICT-015`). | Data Engineer |
| `RISK-010` | **Town Planning Statutory Interpretation Liability** (Developer reliance on automated departure or permitted use classifications) | Legal / Statutory | Med | High | **CRITICAL** | `FEAT-PERM-001`, `FEAT-PERM-002` | Mandatory prominent statutory disclaimer (`RES-022`) stating analysis is indicative and non-binding; Hard Blocker Gate (`ADR-0025`) caps scores on fatal constraints. | User files departure application based on report that council rejects. | Compliance Lead |

---

## 2. Planning Assumptions Register (`ASM`)

| Assumption ID | Core Planning Assumption | Underlying Evidence | Confidence | Validation Methodology | Status |
|---|---|---|---|---|---|
| `ASM-001` | **CoCT Open Data Cadastre & Valuation Roll allows commercial bundling** | Municipal Open Data terms permit value-add derivative works (`SRC-001`). | High | Formal legal counsel memorandum (`RES-001`). | `VERIFYING` |
| `ASM-002` | **Property buyers will pay R350 for a turn-key Due Diligence Dossier** | Conveyancers bill R1,500+ for manual title and zoning search; R350 is a modest disbursement. | High | Structured interviews and live pay-per-export transaction tests (`RES-003`). | `UNVALIDATED` |
| `ASM-003` | **DMS 2015 zoning rules can be modeled deterministically in software** | Core tables for SR1, GR, GB, MU are codified with strict setback formulas (`SRC-001`). | Very High | 1,272 lines in `ZoningEnvelopeMassingService.ts` pass automated regression tests. | `VALIDATED` |
| `ASM-004` | **City of Cape Town General Valuation Roll 2025 remains in effect through 2029** | MPRA mandates general valuations every 4–5 years (`SRC-002`). | Very High | Gazetted City of Cape Town Council resolutions. | `VALIDATED` |
| `ASM-005` | **PostgreSQL and Firestore dual-store architecture can be harmonized** | Firestore excels at auth profiles and bookmarks; Postgres excels at spatial queries (`SRC-014`). | Med | Architectural decision record `DEC-002`. | `VERIFYING` |
| `ASM-006` | **DMS 2015 statutory rules provide sufficient legal certainty for pre-purchase feasibility** | 80%+ of residential and commercial due diligence questions are resolved by primary/consent use tables and height/setback envelopes. | High | Town planner interviews and comparison against municipal zoning certificates. | `VERIFYING` |
| `ASM-007` | **Developers will pay R1,250 for an instant certified Feasibility Dossier** | Replaces R5,000–R15,000 manual desktop study taking 5 business days (`SRC-031`). | High | Customer discovery interviews under `RES-023`. | `UNVALIDATED` |
| `ASM-008` | **Surveyor-General SG26 parcel codes provide durable cadastral identity across Western Cape** | Standard 26-character identifier encodes province, administrative district, erf, and portion (`SRC-001`). | Very High | Verified in CoCT GIS cadastre layers and deeds transfers. | `VALIDATED` |

---

> **`ASM-002` annotation (2026-10-08, Task #27).** The **R350** figure in this assumption is a planning-tree value:
> it is printed as a CapeWise price in **no** commercial mirror (the only R350 occurrences are a competitor's
> "R95–R350 per report" at `docs/specifications/09-COMMERCIAL-FEATURE-ROADMAP.md:34` and a per-pull cost line at
> `docs/specifications/08-COMMERCIAL-FEATURE-REPORT-2026-10-07.md:676`). The mirrors' own dossier hypotheses are
> R249 / R499 (`08:265`, `08:651`) and R149–R499 (`07:753`) — all labelled `HYPOTHESIS (unvalidated)`. `ASM-002`
> therefore remains `UNVALIDATED` against **four** candidate prices, not one; resolution is now tracked at
> `RES-011` (price points) and `RES-012` (tier regime), not `RES-003` alone. The row text was left unedited so the
> original assumption stays auditable.

---

## 3. Architecture & Product Decision Register (`DEC`)

| Decision ID | Context & Challenge | Options Evaluated | Decision Taken | Rationale & Trade-offs | Status |
|---|---|---|---|---|---|
| `DEC-001` | **Year-Round Commercial Anchor Selection** | 1. Rates Objection Dossier<br>2. Due Diligence Dossier<br>3. 3D Massing SaaS | **Option 2: Evidence-Sealed Due Diligence Dossier** | Municipal rates objections are strictly seasonal (45-60 day window every 4 years). Due diligence dossiers sell 365 days a year to conveyancers and buyers. Rates objections become an add-on pack. | `APPROVED` |
| `DEC-002` | **Single Canonical Municipal Rates Formula** | 1. Hardcoded coefficients<br>2. Dynamic API call<br>3. `SpatialComputationService.coctFY2025()` | **Option 3: Canonical Pure Function** | Eliminates drift and guarantees identical mathematical rates calculations across drawer, map hover, PDF exports, and tests. | `APPROVED` |
| `DEC-003` | **Client-Side vs Server-Side 3D Massing Extrusion** | 1. Server-side Three.js render<br>2. Client-side WebGL (MapLibre/Three.js) | **Option 2: Client-Side WebGL** | Zero server GPU hosting costs; instantaneous camera rotation and elevation adjustment. Requires LOD performance budget for mobile devices. | `APPROVED` |
| `DEC-004` | **Multi-Parcel Site Assembly Geometry Union** | 1. PostGIS `ST_Union`<br>2. Client-side Turf.js `union` | **Option 2: Turf.js in Browser** | Allows real-time interactive parcel selection and immediate bulk feedback without roundtrip database latency for <10 parcels. | `APPROVED` |
| `DEC-005` | **Cryptographic Report Sealing Mechanism** | 1. External PKI Digital Signature<br>2. Internal SHA-256 Digest + QR URL | **Option 2: SHA-256 Digest & QR Registry** | Zero per-document certification authority licensing fees; instant public verification at `capewise.co.za/verify/:sealId`. | `APPROVED` |
| `DEC-006` | **Primary South African Payment Gateway** | 1. Stripe only<br>2. PayFast only<br>3. PayFast + Stripe Dual Adapter | **Option 3: PayFast + Stripe Dual Adapter** | PayFast supports local South African EFT/instant EFT; Stripe handles international credit cards. Abstracted behind a unified service. | `APPROVED` — **disputed, see `CONFLICT-011`** |
| `DEC-007` | **PermitWise Internal Domain Module Architecture** | 1. Standalone microservices rewrite<br>2. Independent sub-application silo<br>3. Internal domain module in Express monolith | **Option 3: Internal Domain Module** | Shares core cadastre, rates, GIS geoprocessing, and auth infrastructure without microservice network latency or duplicate schemas ([`ADR-0017`](../decisions/ADR-0017-permitwise-modular-architecture.md), `CONFLICT-012`). | `APPROVED (Policy)` |
| `DEC-008` | **Feasibility Assessment Execution & Asynchronous Orchestration** | 1. Blocking synchronous HTTP<br>2. Unversioned background worker<br>3. Version-pinned async job execution with polling | **Option 3: Version-Pinned Execution & State Machine** | Prevents HTTP gateway timeouts on multi-layer GIS spatial compute; pins statutory by-law version at job creation ([`ADR-0018`](../decisions/ADR-0018-assessment-execution-orchestration.md)). | `PROPOSED (Gate 2)` |
| `DEC-009` | **Property Identity & Cadastral Lineage Graph** | 1. Erf number string only<br>2. Standalone polygon geometries<br>3. Relational SG26 code + DAG Lineage Store | **Option 3: Relational SG26 + DAG Lineage** | Enables historical subdivision trace, multi-parcel site assembly consolidation, and durable Surveyor-General identity ([`ADR-0019`](../decisions/ADR-0019-property-identity-and-cadastral-lineage.md)). | `PROPOSED (Gate 2)` |
| `DEC-010` | **Multi-Tenant Intelligence & Assessment Isolation** | 1. Shared unpartitioned database<br>2. Per-tenant database instances<br>3. Dual-store with Postgres RLS & Firestore isolation | **Option 3: Dual-Store with RLS** | Public GIS cadastre is globally shared and cached; proprietary customer feasibility assessments are strictly partitioned by `tenant_id` ([`ADR-0020`](../decisions/ADR-0020-multi-tenant-intelligence-isolation.md)). | `PROPOSED (Gate 2)` |
| `DEC-011` | **Commercial Entitlement & Report Purchase Lifecycle** | 1. Direct synchronous capture<br>2. Post-generation billing<br>3. Two-phase reserve / compile / capture pattern | **Option 3: Two-Phase Reserve / Capture** | Guarantees customer is only billed after cryptographic PDF generation succeeds; eliminates manual refund overhead ([`ADR-0021`](../decisions/ADR-0021-commercial-entitlement-report-lifecycle.md)). | `PROPOSED (Gate 2)` |
| `DEC-012` | **Regulatory By-Law Change & Historical Report Validity** | 1. In-place live report rewrite<br>2. Full invalidation / deletion<br>3. Immutable historical reports + amendment alerts | **Option 3: Immutable Snapshots + Change Alerts** | Preserves legal due diligence truth at time of purchase; alerts customers to new amendments with discounted reassessments ([`ADR-0022`](../decisions/ADR-0022-regulatory-change-and-report-validity.md)). | `PROPOSED (Gate 2)` |
| `DEC-013` | **Audit-First Documentation Governance & Single Source of Truth** | 1. Standalone `docs/permitwise/` silo<br>2. External wiki / Notion<br>3. Integrated canonical documentation hierarchy | **Option 3: Integrated Canonical Hierarchy** | Eliminates duplicate backlogs and competing specifications; preserves 100% automated link and ID linting in CI ([`ADR-0023`](../decisions/ADR-0023-audit-first-documentation-governance.md)). | `PROPOSED (Gate 2)` |
| `DEC-014` | **GIS Data Provenance, EPSG Interchange & Metric Compute** | 1. Mixed CRS storage<br>2. Client-side metric projection<br>3. EPSG:4326 interchange + server PostGIS metric projection | **Option 3: EPSG:4326 Interchange + Metric Server** | Mandates EPSG:4326 `[lng, lat]` at API boundaries while executing accurate area/setback math in PostGIS via EPSG:2056/3857 ([`ADR-0024`](../decisions/ADR-0024-gis-data-provenance-and-spatial-compute.md)). | `PROPOSED (Gate 2)` |
| `DEC-015` | **Explainable Feasibility Scoring & Hard Regulatory Blocker Gate** | 1. Pure black-box machine learning<br>2. Unweighted average score<br>3. Transparent MCDA scoring + Hard Blocker Gate | **Option 3: MCDA + Hard Blocker Gate** | Ensures fatal statutory constraints (HPOZ, coastal setback) deterministically cap overall score at `<= 25/100`, preventing fatal acquisition mistakes ([`ADR-0025`](../decisions/ADR-0025-explainable-scoring-and-ai-boundaries.md)). | `PROPOSED (Gate 2)` |

> **`DEC-006` status annotation (2026-10-08, Task #27 — annotation only, the decision row was not rewritten).**
> This `APPROVED` entry contradicts `RES-005` ("PayFast vs Stripe **vs Peach Payments** SA Merchant Evaluation",
> `07-RESEARCH-VALIDATION-BACKLOG.md` §1), which is still `PLANNED`/OPEN and which `MS-03` requires to close before
> billing ships (`10-DELIVERY-WAVES.md` §4). The commercial mirrors do not arbitrate it either: `SRC-026` grades
> Payfast as "a candidate with documented recurring billing, **not an approved or integrated provider**" and Peach
> Payments appears in **no** mirror. `SRC-026` also proposes the opposite shape — "one payment provider" as a Phase 1
> scope ceiling. **`RES-005` was deliberately not resolved by this reconciliation**; treating `DEC-006` as settled
> would let implementers answer an open procurement question by accident. Revisit this row once `RES-005` closes.

---

## 4. Open Strategic Questions (`OQ`)

| Question ID | Strategic Question | Impact on Roadmap | Planned Resolution Path | Owner | Target Date |
|---|---|---|---|---|---|
| `OQ-001` | Should CapeWise offer a public freemium tier with watermarks or require an account before any map view? | Major impact on top-of-funnel visitor traffic and SEO indexing. | Retain public guest map access as lead magnet; require account and payment only for in-depth data and unwatermarked exports. | Product Lead | 2026-10-15 |
| `OQ-002` | What is the commercial liability if a user relies on a CapeWise zoning massing study and council rejects the departure? | Legal liability and user trust. | Mandatory prominent legal disclaimer stating output is an analytical estimate and does not replace an official Zoning Certificate or Town Planner submission. | Legal Counsel | 2026-10-20 |
| `OQ-003` | Will deeds transfer data providers permit caching records in CapeWise’s internal database? | Recurring data procurement costs vs API latency. | Vendor negotiations with LexisNexis / WinDeed (`RES-004`). | Data Lead | 2026-11-01 |

---
## 5. PBI-014 scoped risks and open decisions (2026-10-13)

[QDR-019..025](../engineering/DECISION-RECORDS.md#qdr-019--pbi-014-planning-selection) records the owner's planning selection, policy decisions and exact documentation authorization. [ADR-005](../decisions/ADR-005-deal-workflow-and-activity-atomicity.md) is **Proposed**, not another approved DEC record. The [plan](../plans/2026-10-13-pbi-014-deals-stage-validation-and-team-activity.md) starts with gate closure.

| PBI-014 risk / uncertainty | Evidence / impact | Mitigation / gate |
|---|---|---|
| Workflow bypass and false success | Broad direct updates and caught persistence failures (`useDeals.ts:181-224`, baseline 39a7878) can make client state diverge from persisted state. | Proposed shared server commands; actual rules/API denial and every-path browser recovery tests. |
| Partial activity/audit commit or duplicate retry | `AuditLogService.ts:298-309` catches persistence failure; a separate event write cannot guarantee coupling. | Atomic deal/history/activity/receipt/required audit; digest-bound replay and transaction failure/retry proof. |
| Gate or assignment authority bypass | Gap-only timestamp checklist, missing codes, reopened legacy deals and stale membership can evade naive checks. | Approved stable three-item/no-waiver gate for later targets/reopen; accepted authority/requirement lifecycle; revocation tests. |
| Legacy incompatibility and document growth | Optional workflow version/history/tenant in the inspected model; preserved history grows. | Reject ambiguous records for review, no guessed initialization/truncation; accept capacity/retention and rollback boundaries. |
| Unproven commercial/research readiness | Deal quota/availability unresolved; retained IMP-012 and RES-013/RES-017/MS-08 gates. | Named dispositions in [09](09-DEPENDENCY-MAP.md); explicit owner decisions and separate implementation approval. |

Severity is **high for unauthorized writes, tenant disclosure or evidence loss**; likelihood was not measured. No test or live incident frequency is inferred from source reads. Open decisions remain: value/assignment/metadata permissions; mandatory/custom requirement lifecycle; create/archive semantics; membership authority/race handling; legacy versions and capacity; entitlement/quota; IMP-012 and research disposition. The approved policies resolve stage/checklist/visibility intent, not these architecture gates.

---
*End of Document 11 — Risk, Assumption & Decision Register*
