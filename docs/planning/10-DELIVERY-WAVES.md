<!--
FILE: docs/planning/10-DELIVERY-WAVES.md
PURPOSE: Long-horizon strategic delivery waves sequencing CapeWise engineering, commercialization, and data expansion across Waves 0 through 7, plus the PROPOSED 13-week commercial execution overlay (MS-01…MS-13), the Day-30/60/90 commercial decision gates (CDG-01…CDG-03), and the owner accountability lanes.
LAST-VERIFIED: 2026-11-13 (T4/T5 implemented: legacy webhook fail-closed, mock-complete gated; checkout 503 still pending T2)
AUTHORITY: High (Delivery Sequencing & Horizon Architecture)
CHANGE NOTES:
  - 2026-11-13: T4 (legacy `/api/billing/webhook` fail-closed) and T5 (`/api/billing/mock-complete` gated behind `MOCK_PAYFAST==='true' && NODE_ENV!=='production'`) implemented in `server.ts`. The 2026-10-30 note claiming "unconfigured checkout/webhook/mock-complete routes DO return 503... webhooks fail closed" was aspirational — checkout 503 still pending T2 (single factory), legacy webhook fail-closed now done, mock-complete gate now done. Read current payment state from `docs/plans/2026-10-30-pbi-039-040-payment-provider-single-factory.md`.
  - 2026-10-30 (B-T1/B-T2 follow-up, commit 01820c3 on verification-honesty): the payment-behavior corrections logged in the note below are themselves now partly superseded — unconfigured checkout/webhook/mock-complete routes DO return 503 {code:PSP_NOT_CONFIGURED}, webhooks fail closed, and non-COMPLETE webhook payloads can no longer mint entitlement tokens. Read current payment state from docs/plans/2026-10-30-pbi-039-040-payment-provider-single-factory.md, not from in-line prose (AGENTS.md section 15: prefer pointers to restatement).
  - 2026-10-30 (PAYMENT-PROVIDER-CONFLICT): corrected the `CDG-01` "Safe to charge?" precondition table's false `503 PSP_NOT_CONFIGURED` claim for automated payment to the verified mock-provider-only checkout path; no 503 exists in code (the claim was accurate `c6bb32d` 2026-10-11 → `19bba44` 2026-10-28). Wave sequencing, `RES-005` gating and all decision-gate statuses unchanged. Evidence: `docs/plans/2026-10-30-pbi-039-040-payment-provider-single-factory.md`.
  - 2026-10-16 (QDR-053): Synchronized actual buyer/continuation decisions and qualified historical claims; factual corrections only.
  - 2026-10-15 (PORTFOLIO-2026-10): Synchronized owner-approved R200 intent, evidence limits, portfolio ownership and conditional sequencing; no application dispatch approval.
  - 2026-10-14 (PRAR-X PermitWise Expansion Gate 1): Sequenced PermitWise Land Use Permitting & Feasibility into `WAVE-3` (`FEAT-PERM-001`, `002`, `003`, `ENAB-019`..`021`) and `WAVE-4` (`FEAT-PERM-004`, `ENAB-022`, `RES-021`).
  - 2026-10-12 (QUEUE-SYNC-001): resolved the `WAVE-4` vs `WAVE-5` discrepancy for `PBI-018` / `FEAT-ENT-001` (`ENAB-014` / `OBS-001`) — core immutable audit logging (`/tenants/{tenantId}/auditLogs` + `/__platform__/superadmin/auditLogs` + `GET /api/admin/audit-logs`) ships in `WAVE-4` alongside multi-seat tenancy (`PBI-019` / `FEAT-ADM-002`), while external SIEM streaming, SAML 2.0 / SSO, and SOC2 / ISO-27001 readiness remain in `WAVE-5`. Updated §5 `CDG-01` precondition states to reflect verified branch implementations (`dd2553c`, `dea33ca`, `021e03c`/`e1d02a6`, `3d0bd5b`, `661db4a`) while keeping `CDG-01` blocked on `SEC-008`, `SEC-002`, `RES-005`, and `G-1`.
  - 2026-10-08 (Task #27, commercial-import reconciliation): gap **G-4 closed** — `MS-08` now names real
    planning IDs (`PBI-021`…`PBI-024` plus existing `PBI-014`/`PBI-017`, `ENAB-003`/`ENAB-005`/`ENAB-017`) with
    testable acceptance criteria instead of a placeholder over an unreconciled backlog; `MS-08` remains
    unschedulable until `RES-013`/`RES-017` close and every source revenue effect keeps its `HYPOTHESIS` label.
    §4's "no feature ID is created by this section" rule amended to state that the new `PBI-` rows were minted
    by `05`, the owning document, not by this overlay. G-5 (`ENAB-012` / `WAVE-3`) re-confirmed and left open.
  - 2026-10-08: added §3–§6 (owner lanes, 13-week `MS-` program, `CDG-` decision gates, boundary
    statement). The program is a sequencing overlay onto `WAVE-0`…`WAVE-4` and reuses existing
    `PBI-`/`ENAB-`/`FEAT-`/`IMP-`/`RES-`/`DATA-`/`GATE-` IDs; it creates no parallel feature registry.
    Every commercial number in §4–§5 is an operator-stated operating target labelled `PROPOSED` with
    no measured baseline. §2's pre-existing wave revenue assertions are untouched and now carry a
    documented conflict pointer (`CONFLICT-007` in `01-EVIDENCE-AND-SOURCE-REGISTER.md`).
-->

# Document 10 — Delivery Waves Architecture

> **Status:** ACTIVE & AUTHORITATIVE  
> **Master Index:** [00-PLANNING-INDEX.md](00-PLANNING-INDEX.md)  
> **Strategic Mandate:** *Do not compress multi-year capability maturity into an artificial 90-day sprint.* Waves represent sequential gates of operational, commercial, and technical maturity.

---

## 1. Horizon Delivery Overview

```
Wave 0: Trust, Safety & Security Foundation
   │ (Resolves authorization holes, hardcoded credentials, and test gates)
   ▼
Wave 1: Commercial Infrastructure & Billing Plumbing
   │ (Implements PayFast/Stripe checkout, subscriptions, and quota guards)
   ▼
Wave 2: First High-Yield Revenue Products
   │ (Launches Evidence-Sealed Due Diligence Dossiers & Rates Objection Packs)
   ▼
Wave 3: Professional Workflow & Retention Moat
   │ (DMS 2015 3D Massing, Site Assembly Studio, Comps Finder, Pro Subscriptions)
   ▼
Wave 4: Developer Platform & Team Workspaces
   │ (Outbound MCP Server, Multi-Seat Tenancy, Immutable Audit Logs, Deals CRM, White-label)
   ▼
Wave 5: Enterprise Governance & Custom Data
   │ (External SIEM Export, SSO / SAML, Bespoke Data Ingest, SOC2 / SLA Guarantees)
   ▼
Wave 6: Provincial & National Geospatial Expansion
   │ (Western Cape Municipalities: Stellenbosch, Drakenstein, George + eThekwini)
   ▼
Wave 7: Advanced Spatial AI & Autonomous Underwriting
   │ (Satellite Change Detection, Automated Feasibility Modeling, Agent Execution)
```

---

## 2. Granular Wave Specifications

### `WAVE-0`: Trust, Safety & Authorization Foundation
- **Strategic Objective:** Fortify the platform against data breaches, eliminate privilege escalation vectors, and establish automated quality gates before launching any commercial transactions.
- **Entry Criteria:** Full access to repository code and Firebase project configuration.
- **Scope:**
  - Route authorization parity: Apply `requireAuth` and role checking across all 99 Express API endpoints (`IMP-001`).
  - Close `/api/onboard` backdoor invite code escalation vector (`IMP-002`).
  - Quarantine dev-login endpoints to local non-production environments (`IMP-003`).
  - Enforce tenant isolation in Firestore Security Rules (`IMP-004`).
  - Re-verify statutory `coctFY2025()` rates formulas against official municipal schedules (`IMP-005`).
- **Technical Enablers:** `ENAB-001`, `ENAB-002`, `ENAB-003`.
- **Data Requirements:** No new data; verify existing `DATA-001` and `DATA-002`.
- **Exit Criteria:** `npm run test:quality` passes green; zero unauthenticated private endpoints detected by security scanner; zero hardcoded secret invite strings in bundle.
- **Commercial Outcome:** Zero direct revenue; establishes indispensable institutional trust and legal safety.
- **Risks:** Breaking legitimate unauthenticated guest access to public `/app/map` views if route guards are misconfigured.
- **Features Unlocked:** Prerequisites for all paid commercial tiers.

---

### `WAVE-1`: Commercial Infrastructure & Entitlements
- **Strategic Objective:** Implement automated billing plumbing, recurring subscription lifecycle handling, and server-side entitlement enforcement.
- **Entry Criteria:** `WAVE-0` security and authorization gates verified.
- **Scope:**
  - Integrated PayFast (ZAR EFT/card) and Stripe checkout flows (`ENAB-004`).
  - Firestore `/subscriptions` and `/transactions` collections with webhook reconciliation.
  - Server-side `requireEntitlement` middleware with concurrency-safe export quotas (`ENAB-005`).
  - Dynamic PDF watermarking for unauthenticated and free tier users (`ENAB-009`).
  - Pricing modal and commercial plan selection UI (`FEAT-COMM-001`, `FEAT-COMM-002`).
- **Technical Enablers:** `ENAB-004`, `ENAB-005`, `ENAB-009`, `ENAB-011`.
- **Data Requirements:** None.
- **Exit Criteria:** End-to-end sandbox payment transaction mints active subscription claim in under 5 seconds; quota limits reject over-limit requests with `402 Payment Required`.
- **Commercial Outcome:** CapeWise becomes capable of processing real money.
- **Risks:** Local South African payment gateway (PayFast) webhook latency or dropped notifications; mitigated via automated status polling fallback.
- **Features Unlocked:** `FEAT-COMM-001`, `FEAT-COMM-002`.

---

### `WAVE-2`: First High-Yield Revenue Products
- **Strategic Objective:** Launch CapeWise’s primary monetization offerings: the Evidence-Sealed Property Due Diligence Dossier and Seasonal Rates Objection Packs.
- **Entry Criteria:** `WAVE-1` payment and entitlement systems operating reliably.
- **Scope:**
  - Modernize `dossierPdfService.ts` to output publication-grade, multi-page PDFs with map snapshots, zoning parameters, and rates breakdowns (`FEAT-REP-001`).
  - Implement cryptographic SHA-256 seal generation and public `/verify/:sealId` verification page (`FEAT-REP-002`, `ENAB-007`).
  - Release seasonal GV2025 Municipal Rates Objection Evidence Pack generator (`FEAT-VAL-001`).
  - Add pay-per-export checkout trigger on the RightDetailDrawer.
- **Technical Enablers:** `ENAB-006`, `ENAB-007`.
- **Data Requirements:** `DATA-001`, `DATA-002`, `DATA-003`.
- **Exit Criteria:** Generating 100 test PDFs with verifiable cryptographic seals; successful real-money transaction produces unwatermarked download link.
- **Commercial Outcome:** Generates first R50,000–R150,000 in gross revenue from transactional exports and initial Pro subscriptions.
- **Risks:** User resistance to R350 price point; mitigated by offering free watermarked previews showing preliminary scores.
- **Features Unlocked:** `FEAT-REP-001`, `FEAT-REP-002`, `FEAT-VAL-001`.

---

### `WAVE-3`: Professional Workflow & Retention Moat
- **Strategic Objective:** Transition transactional buyers into long-term monthly subscribers by releasing advanced developer, planning, and statutory feasibility tools.
- **Entry Criteria:** Active recurring customer base from `WAVE-2`.
- **Scope:**
  - Polish DMS 2015 3D Building Envelope & Massing Extrusion UI and mobile performance (`FEAT-PLAN-001`).
  - Finalize Multi-Parcel Site Assembly Studio with aggregated feasibility underwriting (`FEAT-SPAT-001`).
  - Release Comparable Sales Spatial Matching & AVM Confidence Scorecard (`FEAT-VAL-002`).
  - Launch Production Outbound MCP Server for external AI agent integration (`FEAT-DEV-001`).
  - **PermitWise Feasibility Core:** Launch Land Use Permitting Rights Matrix & Consent Use Screener ([`FEAT-PERM-001`](../features/permitwise/FEAT-PERM-001-permit-feasibility-screener.md), `PBI-026`, `PBI-027`, `PBI-034`).
  - **Departure Risk Engine:** Section 42 Departure Delta Calculator and Statutory Hard Blocker Gate ([`FEAT-PERM-002`](../features/permitwise/FEAT-PERM-002-departure-risk-engine.md), `PBI-028`, `PBI-029`).
  - **Development Opportunity Matrix:** Multi-Parcel Cadastral Union and Consolidation Yield Engine ([`FEAT-PERM-003`](../features/permitwise/FEAT-PERM-003-development-opportunity-matrix.md), `PBI-030`, `PBI-031`).
- **Technical Enablers:** `ENAB-012`, `ENAB-013`, `ENAB-015`, `ENAB-019`, `ENAB-020`, `ENAB-021`.
- **Data Requirements:** `DATA-004` (Deeds transfers feed), `DATA-006` (HPOZ overlay), `DATA-007` (Coastal/Flood overlays).
- **Research Gates:** `RES-022` (Disclaimers), `RES-023` (Pricing WTP), `RES-024` (Cadastral lineage feeds).
- **Exit Criteria:** 3D Massing renders smoothly at 60fps on modern laptops; site assembly calculates accurate aggregated bulk for up to 10 contiguous parcels; permitted use screener evaluates SG26 parcels in <5s with 100% hard blocker gating adherence.
- **Commercial Outcome:** Expands ARR to R500,000+; reduces monthly subscriber churn below 4%; unlocks R450 per-screener transaction revenue.
- **Risks:** High GPU memory usage on mobile devices; statutory interpretation liability mitigated by `RES-022` disclaimer framework.
- **Features Unlocked:** `FEAT-PLAN-001`, `FEAT-SPAT-001`, `FEAT-VAL-002`, `FEAT-DEV-001`, [`FEAT-PERM-001`](../features/permitwise/FEAT-PERM-001-permit-feasibility-screener.md), [`FEAT-PERM-002`](../features/permitwise/FEAT-PERM-002-departure-risk-engine.md), [`FEAT-PERM-003`](../features/permitwise/FEAT-PERM-003-development-opportunity-matrix.md).

---

### `WAVE-4`: Developer Platform & Team Workspaces
- **Strategic Objective:** Expand from single-seat professionals to multi-seat teams, agency white-labeling, immutable tenant/platform audit logging, programmatic developer licensing, and sealed archival feasibility dossiers.
- **Entry Criteria:** Stable multi-tenant architecture and proven Pro subscription retention.
- **Scope:**
  - Team collaboration: Multi-user organization workspaces with atomic invite redemption and role assignments (`FEAT-COLL-001`, `FEAT-ADM-002`, `PBI-019`).
  - Core immutable audit logging stream (`/tenants/{tenantId}/auditLogs` + `/__platform__/superadmin/auditLogs`) and compliance viewer (`FEAT-ENT-001`, `PBI-018`, `ENAB-014`, `OBS-001`).
  - White-label corporate branding on PDF dossiers for real estate agencies (`FEAT-COMM-003`, `PBI-017`).
  - Metered API access and developer self-service dashboard for MCP / REST queries (`FEAT-DEV-001`).
  - Deals Pipeline CRM stage validation and shared team activity feed.
  - **Archival Feasibility Dossier:** Immutable PDF Feasibility Dossier generation with SHA-256 seal, QR verification, and statutory amendment detection ([`FEAT-PERM-004`](../features/permitwise/FEAT-PERM-004-immutable-feasibility-dossier.md), `PBI-032`, `PBI-033`, `PBI-035`).
- **Technical Enablers:** `ENAB-010`, `ENAB-014`, `ENAB-022`.
- **Data Requirements:** No new data.
- **Research Gates:** `RES-021` (MPT open data & precedent extraction).
- **Exit Criteria:** Team administrators can invite colleagues, assign seats, inspect immutable tenant audit trails, and share saved projects seamlessly; API keys enforce rate limits; feasibility dossiers verify at `/verify/:hash`.
- **Commercial Outcome:** Increases Average Revenue Per Account (ARPA) from R850/mo to R2,450/mo; captures R1,250 comprehensive feasibility dossier purchases.
- **Risks:** Cross-tenant data leakage (prevented by `ENAB-003`); by-law obsolescence handled via `PBI-035` and `ADR-0022`.
- **Features Unlocked:** `FEAT-COLL-001`, `FEAT-ADM-002`, `FEAT-COMM-003`, `FEAT-ENT-001`, [`FEAT-PERM-004`](../features/permitwise/FEAT-PERM-004-immutable-feasibility-dossier.md).

---

### `WAVE-5`: Enterprise Platform & Governance
- **Strategic Objective:** Capture high-ticket institutional contracts (financial institutions, major REITs, municipal entities) with enterprise-grade compliance and external SIEM integration.
- **Entry Criteria:** 100+ active commercial organization accounts.
- **Scope:**
  - External SIEM log forwarding (Datadog / Splunk / BigQuery cold storage) extending the `WAVE-4` immutable audit stream (`FEAT-ENT-001`).
  - SAML 2.0 / Single Sign-On (SSO) integration (Okta, Azure AD).
  - Custom enterprise data ingestion pipelines (importing internal client parcel portfolios).
  - Enterprise Service Level Agreements (99.9% uptime, dedicated support).
- **Technical Enablers:** `ENAB-014`.
- **Data Requirements:** Custom enterprise client datasets.
- **Exit Criteria:** Enterprise SOC2 / ISO-27001 readiness audit completed.
- **Commercial Outcome:** Unlocks R50,000–R250,000 annual enterprise software agreements.
- **Risks:** Long B2B sales cycles (6–12 months); mitigated by maintaining self-serve growth engine.
- **Features Unlocked:** `FEAT-ENT-001` (Enterprise SIEM & SOC2 tier).

---

### `WAVE-6`: Provincial & National Geospatial Expansion
- **Strategic Objective:** Expand CapeWise’s geographic reach beyond the City of Cape Town to encompass the entire Western Cape, followed by national metropolitan expansion.
- **Entry Criteria:** Core Cape Town product fully automated and commercially self-sustaining.
- **Scope:**
  - Ingest municipal cadastre and valuation rolls for high-value Western Cape municipalities: Stellenbosch, Drakenstein (Paarl), Overstrand (Hermanus), George.
  - Adapt zoning rule parser to support diverse municipal planning schemes.
  - Scale vector tile infrastructure to handle provincial data volumes.
- **Technical Enablers:** `ENAB-012`, `ENAB-016`.
- **Data Requirements:** Provincial municipal GIS feeds and gazetted valuation rolls.
- **Exit Criteria:** Complete parcel and zoning search functioning across 5 major Western Cape municipalities.
- **Commercial Outcome:** Triples total addressable market (TAM) across South Africa's premier semigration corridor.
- **Risks:** Inconsistent data quality and missing digital cadastre in smaller rural municipalities.
- **Features Unlocked:** Provincial scale property intelligence.

---

### `WAVE-7`: Advanced Spatial AI & Autonomous Urban Underwriting
- **Strategic Objective:** Deploy autonomous spatial AI capabilities, predictive yield modeling, and high-resolution satellite change detection.
- **Entry Criteria:** National presence and established data pipeline operations.
- **Scope:**
  - Automated satellite change detection for unapproved urban development and roof alterations (`FEAT-RES-001`).
  - Autonomous urban underwriting agent generating end-to-end development feasibility studies.
  - Direct electronic integration with municipal planning portals (DAMS) for automated rezoning submissions.
- **Technical Enablers:** Custom fine-tuned spatial LLMs, serverless GIS compute workers.
- **Data Requirements:** Sub-meter commercial satellite imagery (`DATA-009`).
- **Exit Criteria:** Predictive valuation and development feasibility models achieve >95% accuracy against realized market transactions.
- **Commercial Outcome:** Establishes CapeWise as an indispensable institutional infrastructure standard.
- **Risks:** Prohibitive commercial satellite imagery licensing costs; mitigated by selective tile on-demand purchasing.
- **Features Unlocked:** Autonomous urban intelligence.

---

## 3. Owner Accountability Lanes

A **lane is an accountability boundary, not a person and not a headcount.** Nothing in this repository evidences an organisation chart, an employee, a contractor, or a budget; a single operator may hold several lanes at once. When an autonomous agent executes a milestone it acts *inside* a lane — it does not become the lane's owner.

| Lane | Accounts for | Decision rights | Cannot decide alone |
|---|---|---|---|
| `PO/GTM` | Product scope, packaging, pricing hypothesis, merchant/legal selection, customer discovery, pipeline | Which `PBI-` items enter `NOW READY`; accepting/declining a `CDG` outcome | Any status promotion to `CURRENT`; any published price presented as validated |
| `PLATFORM` | Express API surface, auth/claims, entitlements, billing engine, background workers | Implementation sequencing of `ENAB-` items | Weakening a `GATE-` control; tenant-isolation changes (needs `QA/SEC`) |
| `WEB/GIS` | React/Vite client, MapLibre/Three rendering, spatial correctness, vector tiles, PDF assembly | Component and rendering architecture | Statutory formula changes (Tier 1 + `PO/GTM`); rates factors must delegate to `coctFY2025()` |
| `DATA` | Municipal cadastre/valuation roll ingestion, deeds and zoning feeds, licensing, freshness | Whether a `DATA-` feed is fit to ingest | Publishing a licensed dataset commercially (needs `PO/GTM` + `RES-` evidence) |
| `QA/SEC` | `GATE-01`…`GATE-15` enforcement, security rules, accessibility, performance budgets, secret hygiene | **Veto** any release; declare a gate failed | Shipping the fix itself (observes and blocks, does not patch) |
| `AGENT` | `src/agent-core`, MCP server, tool registry, evidence tiers and provenance labels | Tool registry additions; streaming contracts | Asserting numeric valuations/zoning/coordinates without verifiable evidence (D9 is non-negotiable) |

**Escalation rule:** a milestone that changes a security boundary, a statutory computation, a tenant-isolation rule, or a payment flow requires two lanes (`owner` + `QA/SEC`) before it may be marked complete. This mirrors `AGENTS.md` §11 approval gates.

---

## 4. Thirteen-Week Commercial Execution Program (`MS-01`…`MS-13`) — status `PROPOSED`

> [!WARNING]
> **This is a sequencing overlay, not a new roadmap and not a commitment.**
> - **Authority:** `PO/GTM` operator intent supplied 2026-10-08. It carries **no** Tier 1–3 evidence. Every row below is `PROPOSED`; nothing in §4 is `CURRENT`, `PLANNED-approved`, or scheduled.
> - **No calendar dates exist.** "Week 1" is an offset from a program start that has not been set. `Day 30 / Day 60 / Day 90` are the operator's relative offsets from that same unset start. Inventing a date here would be fabrication.
> - **No feature ID is created by this section.** Each milestone re-uses existing `PBI-`, `ENAB-`, `FEAT-`, `IMP-`, `RES-`, `DATA-`, `GATE-` and `OPT-` identifiers. If a milestone needs a capability that has no ID yet, that is recorded as a gap, not minted as a new feature.
>   - **Amended 2026-10-08 (Task #27), and the distinction matters:** this section still creates **no** IDs. The
>     `PBI-021`…`PBI-024` rows now named by `MS-08` were minted in `05-PRODUCT-BACKLOG.md` §2, which is the owning
>     document for the `PBI-` family (`00-PLANNING-INDEX.md` §5), as the planned closure of gap G-4 — not by this
>     overlay. The rule that survives intact is the one that made G-4 a gap in the first place: a milestone may
>     never *invent* work. It may only point at backlog rows that already exist, and if it cannot, that is a gap.
> - **Every monetary/conversion figure is an operator operating target, not a measurement.** CapeWise has no product analytics baseline, no payment history, and no customer evidence in this repository (§4 gap G-3). A target with no baseline cannot be "on track".
> - **Waves 0–7 (§1–§2) remain the horizon authority.** This program compresses work that belongs to `WAVE-0`…`WAVE-4`; it does not retire them. See §6 and `CONFLICT-007`.

| MS | Offset | Milestone | Lane | Depends on (existing IDs) | Acceptance criteria (testable) | Commercial target (`PROPOSED`, unmeasured) |
|---|---|---|---|---|---|---|
| `MS-01` | Wk 1 | **Trust gate I — authorization parity** | `PLATFORM` + `QA/SEC` | `PBI-001`, `ENAB-001`, `IMP-001` | `requireAuth` + role check on every private Express route; scanner reports zero unauthenticated private endpoints; guest `/app/map` reads still work; `npm run test:quality` green. | none — trust only |
| `MS-02` | Wk 2 | **Trust gate II — escalation, tenancy, statutory truth** | `PLATFORM` + `WEB/GIS` + `QA/SEC` | `PBI-002`, `PBI-003`, `ENAB-002`, `ENAB-003`, `IMP-002`–`IMP-005`, `GATE-04`…`GATE-06`, `GATE-12` | Hard-coded dev invite-seeding removed or environment-gated out of the production path (`server.ts:7107-7128`; the endpoint itself is already `requireAuth()`-gated — see `CONFLICT-009`, which re-scopes `PBI-002`); invite redemption proven single-use and uid-bound; dev-login quarantined out of production; `coctFY2025()` re-verified against the gazetted FY2025 schedule; cross-tenant Firestore reads denied by rule test; open `GATE-07` contrast blocker (`A11Y-006`) dispositioned. | none — trust only |
| `MS-03` | Wk 3 | **Revenue rails (billing plumbing)** | `PLATFORM` + `PO/GTM` | `PBI-004`, `ENAB-004`, `ENAB-010`, `FEAT-COMM-001`/`FEAT-COMM-002`, **`RES-005` must close first** | Sandbox payment mints an active subscription claim; webhook reconciliation + polling fallback both exercised; `subscriptions`/`transactions` schemas versioned. Merchant choice is a `RESEARCH_REQUIRED` input, not an assumption. | none (infrastructure) |
| `MS-04` | Wk 4 | **Checkout + funnel instrumentation** | `PLATFORM` + `PO/GTM` | `PBI-005`, `ENAB-005`, `ENAB-009`, `GATE-15`, gap **G-1** (analytics) | Over-quota export returns `402 Payment Required`; free-tier export carries a watermark; consent-gated analytics emits the four funnel events (see G-1) with POPIA denial-by-default intact (`AGENTS.md` §6). | preview→purchase ≥10 % (target); ≥R20,000 one-off |
| `MS-05` | Wk 5 | **Evidence-sealed dossier launch** | `WEB/GIS` + `QA/SEC` | `PBI-006`, `PBI-007`, `ENAB-006`, `ENAB-007`, `FEAT-REP-001`/`FEAT-REP-002`, `DATA-001`/`DATA-002`/`DATA-003` | 100 generated PDFs carry verifiable SHA-256 seals; public `/verify/:sealId` resolves; a real-money transaction yields an unwatermarked link; statutory disclaimers present (`GATE-12`). | ≥R30,000 MRR floor; 20 Pro accounts |
| `MS-06` | Wk 6 | **Acquisition funnel (public index surface)** | `PO/GTM` + `WEB/GIS` | `docs/performance/09` `OPT-040`…`OPT-042`, `SEO-001`…`SEO-012` (`docs/performance/04`), gap **G-2** (domain/canonical) | Canonical URLs resolve on the deployed origin (currently unverifiable — `capewise.co.za` returned `000`); `robots.txt` + `sitemap.xml` shipped; soft-404 catch-all stops serving `/` for unknown paths; Lighthouse SEO re-measured. | ≥10 % preview→purchase sustained |
| `MS-07` | Wk 7 | **Professional v1 (subscription value)** | `WEB/GIS` + `DATA` | `PBI-008`, `FEAT-PLAN-001`, `ENAB-015`, `RES-006`/`RES-008` | 3D massing holds frame target on the benchmark matrix; slope adaptation validated before release (`RES-006`); no WebGL crash path on the device set actually tested. | ≥R50,000 MRR stretch; 30 Pro accounts |
| `MS-08` | Wk 8 | **Retention engine** | `PO/GTM` + `PLATFORM` | `PBI-021`, `PBI-022`, `PBI-023`, `PBI-024`, `PBI-014`, `FEAT-COLL-001`, `ENAB-003`, `ENAB-005`, `ENAB-017`; acceptance measurement additionally depends on `RES-017` and `RES-013` (gap G-1) | **Gap G-4 closed 2026-10-08: this milestone now has executable work.** The `RET-01`…`RET-06` set is represented by owned `PBI-` IDs (`05-PRODUCT-BACKLOG.md` §2 + §4, profiled in `04-COMMERCIAL-FEATURE-PORTFOLIO.md` §4). Acceptance still requires: the evidence timeline and templates reopen identically for two members of one tenant and deny a second tenant under a Firestore rule test (`GATE-05`); copilot numeric claims each carry a source+date or `[general knowledge]` (`GATE-12`); dossier versions diff by cause (source change / user edit / derivation change). A subscription that renews without a reason to return is churn with latency. **Not schedulable until `RES-013`/`RES-017` close** — the retention effect is unmeasurable today, and all source revenue effects are `HYPOTHESIS`. | 30-day retention ≥80 % (target) |
| `MS-09` | Wk 9 | **Team monetisation** | `PLATFORM` + `PO/GTM` | `PBI-019`, `FEAT-COLL-001`, `FEAT-ADM-002`, `ENAB-003`, `WAVE-4` | Seat invitation + role assignment work inside one tenant and fail across tenants; no cross-tenant leakage in a red-team rule test. Team price R6,000/mo is **modelled, not quoted** — no customer evidence exists. | 1–2 team accounts |
| `MS-10` | Wk 10 | **Valuation dispute pack (seasonal)** | `WEB/GIS` + `DATA` | `PBI-010`, `FEAT-VAL-001`, `CONFLICT-001`, `RISK-003` | Pack generates only inside an actual municipal objection window; outside the window the product must not be advertised as available (the revenue-cliff risk is documented, not solved by a milestone). | ≥R30,000 one-off |
| `MS-11` | Wk 11 | **Zoning capacity report** | `WEB/GIS` + `DATA` | `FEAT-PLAN-001`, `PBI-007` (reuse), `DATA-006` (`HPOZ`, gated by `RES-007`) | Report is a productisation of an existing engine, not a new engine; every zoning assertion cites the DMS 2015 table it came from. | 2–3 developer accounts (pipeline) |
| `MS-12` | Wk 12 | **Developer pilot + sectional-title licensing decision** | `AGENT` + `DATA` + `PO/GTM` | `PBI-012`, `ENAB-013`, `FEAT-DEV-001`, `PBI-015`, `RES-004`, `DATA-004`, `CONFLICT-005` | API keys enforce rate limits before any pilot traffic; sectional-title outcome is a **documented decision** (`DEC-` entry), and "not yet licensed" is a valid, expected result. | ≥R150,000 pipeline |
| `MS-13` | Wk 13 | **Hardening + launch review** | `QA/SEC` (owns) + all lanes | `GATE-01`…`GATE-15`, `ENAB-008`, `npm run test:quality`, `npm run security:scan`, `npm run build` | Every gate has a pasted result or an explicit "NOT RUN: reason"; open P0/P1 findings from `docs/performance/` dispositioned; §4 targets reported as measured actuals or as "no data". | ≥R50,000 MRR stretch; ≥90 % retention stretch |

**Dependency spine (the only order that is evidence-backed, not preference):**
`MS-01 → MS-02 → MS-03 → MS-04 → MS-05` is a hard chain (authorization → tenancy/statutory truth → billing → entitlements → paid product). `MS-06`…`MS-13` are **not** a chain; they are parallel candidates whose order depends on which `RES-` spikes closed. Presenting weeks 6–13 as sequential commitments would overstate confidence.

### §4.1 Gaps this program exposes (recorded, not patched)

| Gap | Statement | Consequence | Owner lane | Disposition |
|---|---|---|---|---|
| **G-1** | No product-analytics funnel exists. GA4 is consent-gated and denied by default (`AGENTS.md` §6); no conversion events are defined anywhere in `src/`. | Every conversion/retention figure in §4 is unmeasurable today; the targets cannot be met *or missed*. | `PO/GTM` | `RESEARCH_REQUIRED` — event taxonomy must be specified before any funnel claim. |
| **G-2** | Canonical public origin unverified. `capewise.co.za` returned HTTP `000` in the 2026-10-07 audit; the live SPA origin is `capewise-fd-dev.web.app`. | SEO milestones (`MS-06`) cannot be accepted against an unset origin; canonical tags would be guesses. | `PO/GTM` + `WEB/GIS` | `BLOCKED` pending an operator decision on the production domain. |
| **G-3** | No revenue, customer, or usage baseline in-repo. Zero payment transactions exist (`CONFLICT-002`). | "≥R30,000 MRR" is a wish with no denominator. Kept as `PROPOSED` and never rendered as progress. | `PO/GTM` | Statement of fact; resolves only after `MS-05` ships real money. |
| **G-4** | ~~Retention items (`RET-01`…`RET-06`) exist only inside the PDF mirror `docs/specifications/07-COMMERCIAL-FEATURE-BLUEPRINT.md` and have no `PBI-` representation.~~ **CLOSED 2026-10-08 (Task #27):** all six are now represented in owned planning IDs — `RET-01`→`PBI-014` (existing), `RET-02`→`PBI-021`, `RET-03`→`PBI-022`, `RET-04`→`PBI-017` (existing), `RET-05`→`PBI-023`, `RET-06`→`PBI-024`; traced per row in `13-TRACEABILITY-MATRIX.md` §4. | `MS-08` is no longer a placeholder over an unreconciled backlog: it names real `PBI-`/`ENAB-` IDs with testable acceptance criteria. **Residual consequence (still open):** the new rows are `PROPOSED`, unscored, and not dispatchable (`15-NEXT-WORK-QUEUE.md` §4), and their retention *effect* remains unmeasurable while G-1 stands. | `PO/GTM` | Promoted into `04` §4, `05` §2/§4, `09` §4, `13` §4. `CONFLICT-008` narrowed rather than closed — `GROW-`/`ENT-`/`MOAT-` are held with per-row reasons in `09` §5 and `13` §4. No mirror revenue figure was adopted; all keep the `HYPOTHESIS` label. |
| **G-5** | `WAVE-3` cites `ENAB-012`, which is the cadastre-to-Algolia sync pipeline, in a milestone whose stated enablers are 3D/site-assembly work. | Either the wave mapping or the enabler title is stale; a wrong enabler link silently mis-scopes the work. | `PLATFORM` | **Still open.** Re-confirmed 2026-10-08 against the `WAVE-3` "Technical Enablers" line in this document's §2 and the `ENAB-012` row in [`06-TECHNICAL-ENABLER-BACKLOG.md`](06-TECHNICAL-ENABLER-BACKLOG.md) §1. Recorded in `CONFLICT-008`; **no edit made** under the no-build mandate — the enabler owner must choose which side is wrong. |

---

## 5. Commercial Decision Gates (`CDG-01`…`CDG-03`) — stop-or-continue checkpoints

These are **reviews, not build tasks**. Each has exactly one owner lane (`PO/GTM`, with `QA/SEC` veto on `CDG-01`) and one question. A gate is passed only by recorded evidence; "we finished the week" is not evidence.

### `CDG-01` — "Safe to charge?" (operator offset: Day 30, after `MS-04`)
Every applicable precondition requires dated verification of the actual release/process. The table below records assurance limits from source inspection and retained evidence; no fresh runtime suite was run by this documentation correction. Historical counts and state claims are preserved below, not repeated as current acceptance.

| Precondition | Mapped control | Current assurance boundary |
|---|---|---|
| Authentication and tenancy | GATE-04/05/06; IMP-001–004 | PARTIAL assurance. Retained route/tenant test records in Documents 02 and 15 are dated evidence; they do not certify every current/deployed path. Validate the operation-specific tenant/access boundary before release. |
| Statutory calculations and source versions | GATE-12; IMP-005; canonical calculation delegation | Legacy coctFY2025() delegation is not current tariff/category/rebate or legal correctness. Current adopted source/effective-date acceptance remains open; do not copy historical factors into a current liability claim. |
| GIS correctness | GATE-03 | EPSG:4326 interchange and Null-Island guards are requirements, not proof of every geometry/measurement. Verify actual input CRS, source accuracy and geodesic/projected measurement. |
| Evidence truth and report integrity | Provenance model D9; REP-001/002 | PARTIAL. Caller/default inputs and synthetic provenance defects remain; canonical JSON hashing/record lookup does not prove PDF-byte integrity, authoritative facts or professional approval. |
| Entitlements | GATE-15; ENAB-005; PBI-005 | Middleware/stores exist, but mounted fail-closed behavior needs verification. The dossier middleware's missing-DB branch continues; a signed guest artifact token is not established. |
| Automated payment and reconciliation | ENAB-004/010; RES-005 | NOT OPERATIONAL: the checkout paths run against a mock-provider factory — the PBI-039 snapshot routes use a mock-only factory (`server.ts:605-617`) and the legacy billing factory falls back to mock when PayFast is unconfigured (`server.ts:3798`), answering 200 with `isMock:true` (`server.ts:3852`). No `503 PSP_NOT_CONFIGURED` is implemented in code (corrected 2026-10-30; evidence in [`docs/plans/2026-10-30-pbi-039-040-payment-provider-single-factory.md`](../plans/2026-10-30-pbi-039-040-payment-provider-single-factory.md)). The webhook acknowledges nonempty payloads without proving settlement/fulfillment, and because the mock validator always returns `true` (`src/services/commercial/PaymentGatewayService.ts:156-158`) it can issue entitlement tokens. Merchant credentials alone would not close verification and refund/access gaps. |
| Measurement | G-1; ENAB-018 | Automated instrumentation is not established by a roadmap. An approved manual experiment needs actual consent, order, cash/time, delivery, refund and feedback records; no transaction is evidenced here. |

**Automated-launch gate:** the applicable platform, merchant, fulfillment, evidence, entitlement and instrumentation controls remain required; no charging authorization is granted here. A separately approved manual process must demonstrate equivalent applicable privacy/source/payment/review/refund assurance for its actual scope, rather than being treated as an automatic exemption or requiring subscription automation by default. Document 15 remains dispatch authority. QDR-051–053 retain two research segments and the evidence gate for new wedge features/specification expansion/automation.

<details>
<summary>Superseded CDG-01 state table and blanket automated-launch wording — historical lineage</summary>

Every precondition below must carry a pasted verification result. Status shown is the **current in-repo state**, not the target state.

| Precondition | Mapped control | Current state |
|---|---|---|
| Authentication & tenancy cannot be escalated | `GATE-04`, `GATE-05`, `GATE-06`, `IMP-001`–`IMP-004` | `PARTIAL` — 29/30 private routes guarded (`dd2553c`) and `/api/onboard` privilege escalation closed (`dea33ca`, 28/28 tests); residual `SEC-008` (`POST /api/maps/session` at `server.ts:3982`) and `SEC-002` (`/api/invite/validate` fallback seed at `server.ts:7418-7450`) remain open (`PBI-001` residual & `PBI-019`) |
| Statutory numbers are canonical | `GATE-12`, `IMP-005`, `coctFY2025()` delegation | `PARTIAL` — four disclosed inline-factor sites remain in `server.ts` / `LiveMvpGisCard.tsx` / `postgres-planning-schema.sql` (`AGENTS.md` §5) |
| GIS output is geometrically correct | `GATE-03` (EPSG:4326, Null-Island rejection) | `CURRENT` for the interchange contract; per-release regression required |
| Every assertion is evidence-backed or labelled | provenance model D9, `docs/architecture/provenance-model.md` | `CURRENT` — agent provenance model D9 and SHA-256 PDF report sealing (`3d0bd5b`, `661db4a`, 10/10 tests) active |
| Entitlements are enforced server-side | `GATE-15`, `ENAB-005`, `PBI-005` | `CURRENT` — `requireEntitlement` middleware and transactional quota enforcement active (`021e03c`/`e1d02a6`, 22/22 tests) |
| Money can be taken and reconciled | `ENAB-004`, `ENAB-010`, `RES-005` | `PARTIAL` — provider-agnostic billing engine & webhook reconciliation (`021e03c`/`e1d02a6`, 22/22 tests) implemented, but live merchant selection (`RES-005` / `CONFLICT-011`) remains `RESEARCH_REQUIRED` |
| Funnel can be measured at all | G-1 | `MISSING` |

**Gate rule (hard):** charging before `SEC-008`, `SEC-002`, `RES-005`, and `G-1` close remains prohibited. `CDG-01` therefore **still fails by default today** until the residual auth/invite gaps (`PBI-001`, `PBI-019`), merchant evaluation (`RES-005`), and funnel ledger (`ENAB-018`) close.

</details>

### `CDG-02` — "Is there a business?" (offset: Day 60, after `MS-07`)
Operator-proposed thresholds, all `PROPOSED` with zero baseline: ≥R7,500 MRR · ≥R10,000 cumulative transaction value · ≥8 paying Pro accounts · ≥5 % preview→purchase.
**Decision this gate owns:** if met → stop adding features and invest in distribution/retention only; if not met → the correct output is a *documented* `DEC-` entry (re-scope, re-price, or pause), not a new feature week. Failure to hit an unmeasurable target is a measurement problem (G-1) before it is a product problem.

### `CDG-03` — "Is the wedge repeatable?" (offset: Day 90, after `MS-13`)
Operator-proposed funnel: free discovery → parcel intelligence → paid dossier → Pro subscription → monitoring → Developer/Team upsell. Acceptance requires observed transitions between consecutive stages **with counts**, from analytics that exist. Until G-1 closes, this gate can only record qualitative evidence (support requests, named buyers, actual invoices) — which is still better than a fabricated conversion rate.

---

## 6. Boundary Statement: Program vs. Waves

- The 13-week program maps onto `WAVE-0` (MS-01/02), `WAVE-1` (MS-03/04), `WAVE-2` (MS-05/06/10/11), `WAVE-3` (MS-07/08), `WAVE-4` (MS-09/12). `WAVE-5`…`WAVE-7` are **outside** this program and stay gated by their own entry criteria (100+ commercial org accounts, provincial self-sustainability, national presence).
- **Do not read §4 as the whole roadmap.** Its own framing is a *first-revenue* overlay; multi-year capability maturity (§1–§2) is unaffected by it, and the §1 mandate against compressing maturity into a 90-day sprint still governs.
- **Numeric conflict recorded, not resolved:** §2's wave entries already assert revenue outcomes (WAVE-2 "R50,000–R150,000 gross", WAVE-3 "ARR to R500,000+", WAVE-4 "ARPA R850/mo → R2,450/mo"). §4 introduces a different, overlapping set of figures on a compressed horizon. Both sets are unvalidated. See `CONFLICT-007` in [`01-EVIDENCE-AND-SOURCE-REGISTER.md`](01-EVIDENCE-AND-SOURCE-REGISTER.md); §2's text was left untouched by this change so the older assertion stays auditable.
- Nothing in §3–§6 may be copied into an external commitment, marketing page, or investor document without an explicit operator decision — these are internal planning hypotheses (`PROPOSED`), and pricing in particular is `HYPOTHESIS` until customer evidence exists.

---

## Portfolio reconciliation — 2026-10-15

The six-round interview (QDR-026–049) and exact Markdown authorization (QDR-050) govern this package, qualified by the current-task buyer answer QDR-060. Estate agents and registered planners/small consultancies remain research candidates; choose a first buyer only after discovery. QDR-060 supersedes QDR-059's separate-session selection for this documentation package; QDR-059 is retained as decision history. FEAT-COMM-002 owns the R200 total-payable source-brief hypothesis; its conditional plan remains preparation-only. Factual corrections and decision synchronization may proceed; new wedge features, expanded specifications and automation remain held until three genuine paid-and-delivered orders plus twelve logged conversations are evidenced. No current rates estimate, statutory clearance, certified valuation, mandatory MCP/AI, automatic subscription or public cryptographic promise. P0 trust/security retains precedence. Document 15 remains dispatch authority; no implementation, customer contact, operation or charging authority follows from documentation approval.

### Revised portfolio sequencing — conditional, no dates promised

| Horizon | Buyer outcome / existing work | Entry evidence | Stop / expansion rule |
|---|---|---|---|
| Foundation first | P0 trust/security/source correctness | Applicable route/access/provenance checks, no demo facts promoted | Revenue urgency never waives trust |
| Near-term conditional WAVE-0.5 | PBI-039 R200 source-brief hypothesis, two research segments, concierge preparation | Minimum evidence, source/reuse/reviewer/private delivery/refund/capacity and approved payment/operation | First legitimate paid delivered order is a milestone; QDR-052/053 hold new features, expanded specs and automation until three such orders plus twelve conversations; no activity count is claimed |
| NEXT after pilot evidence | Saved properties, evidence reuse, history, private handoff via CW-PAR-005 and PBI-021/022/024 | Repeat-use need, stable QA and contribution evidence; resolve feature-specific permissions/retention | Do not auto-promote merely because first cash arrived |
| Mid-term gated | Existing report/billing integrity, PermitWise/massing/assembly and licensed-data scope | Source/legal/scoring/data gates; separately approved implementation plans | No current rights, hazards or returns from defaults/synthetic data |
| Future / experimental | Enterprise SIEM, e-lodgement, high-resolution change detection, synthetic underwriting | Named buyer, lawful inputs, demonstrable feasibility and viable total costs | Defer while evidence absent |

The older 13-week overlay, MS-01–13 numeric revenue/retention targets and tier ladders remain historical PROPOSED hypotheses; they are not approved dates, observed demand or dispatch authority. Its automatic checkout/sealed-report acceptance describes later automation, not a requirement to build before the R200 concierge experiment. Existing CDG-01 assurance cannot be waived; document an applicable concierge operating/payment disposition before charging. Do not edit accepted commercial policy/ADRs through this overlay; proposed reconciliations live in Document 14.

*End of Document 10 — Delivery Waves Architecture*
