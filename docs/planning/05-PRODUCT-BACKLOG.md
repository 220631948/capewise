<!--
FILE: docs/planning/05-PRODUCT-BACKLOG.md
PURPOSE: Actionable, multi-dimensionally scored product backlog items (PBIs) for engineering and autonomous agent intake.
LAST-VERIFIED: 2026-11-14 (PBI-018 problem statement and acceptance criteria corrected to reflect implemented state per SPEC-UPDATE-090; platform audit target is `/platform/auditLogs/entries`, legacy `/__platform__/superadmin/auditLogs` is read-only historical)
AUTHORITY: High (Actionable Work Queue)
CHANGE NOTES:
  - 2026-11-06 (reconciliation pass, docs-only; no scoring or wave change): PBI-050 §2 cell set to `IMPLEMENTED` on master with deployment approval outstanding (plan records `Mode: IMPLEMENTED`; pilot suite inside `test:quality`; stale PR #558 must be closed, not merged). §3 PBI-052/053/054: the `PBI-051` prerequisite label was false for all three (none reads PMTiles) — replaced with each item's genuine blocker (pgRouting unprovisioned; TiTiler host absent + `stacSentinelNdvi` owner conflict; boundary-data owner decision), and 2026-11-05 landing status recorded.
  - 2026-11-01 (PBI-029 reconciliation & count correction): `PBI-029` set to `CURRENT` in §1. `StatutoryHardBlockerService` now matches its own plan (QDR-087-retired `CLEAR_OF_IDENTIFIED_BLOCKERS` replaced by a fail-closed `INSUFFICIENT_EVIDENCE` verdict; sub-screener ingestion; NHRA §34 advisory always attached; non-authoritative parcel records graded `DEMO_FIXTURE_SPATIAL`), and `DepartureDeltaService` delegates to it with `effectiveRiskScore`. The `152/152` and `165/165` `test:quality` figures in the 2026-10-31 entries are superseded by **179/179** (134 baseline + 18 PBI-029 + 13 PBI-033 + 14 PBI-034) and are retained unrewritten as dated claims. Two UI-integration claims remain false and are recorded as open gaps in `15-NEXT-WORK-QUEUE.md` change notes, not as delivered.
  - 2026-10-31 (PBI-034 implementation & verification, SPEC-UPDATE-077): `PBI-034` set to `CURRENT`. Canonical `PermitwiseJobService.ts` implemented with deterministic in-flight de-duplication, in-memory & Firestore job persistence (`IPermitwiseJobStore`), 5-stage progress pipeline (`CADASTRE_LOOKUP` -> `ZONING_RULES` -> `STATUTORY_BLOCKERS` -> `DEPARTURE_EVAL` -> `SYNTHESIS`), strict cross-tenant 404 isolation, and stalled job recovery. Mounted `POST /api/permitwise/feasibility/assess` (`202 Accepted`) and `GET /api/permitwise/jobs/:jobId` (`Retry-After: 2`) in `server.ts` with `planningLimiter` and `requireAuth()`. Authored client React hook `usePermitwiseJob.ts` and `AssessmentJobProgressCard.tsx` using `surface-50..900` tokens and WCAG AA contrast. Authored test suites `scripts/pbi034.feasibility_job_queue.test.ts` (9/9 PASS) and `AssessmentJobProgressCard.unit.test.ts` (5/5 PASS) wired into `test:quality` (161/161 PASS). All quality gates passing.
  - 2026-10-31 (PBI-034 PRAR-X plan authoring, SPEC-UPDATE-075): Updated `PBI-034` status and scope in §1 and §3. Backed by authoritative PRAR-X Level A TDD plan `docs/plans/2026-10-31-pbi-034-feasibility-assessment-job-queue.md` under QDR-101..107. Asynchronous dispatch route `POST /api/permitwise/feasibility/assess` returning `202 Accepted` with `jobId` and `pollUrl`; polling `GET /api/permitwise/jobs/:jobId` returning `Retry-After: 2`; Firestore `jobs/{jobId}` worker with concurrency control (`maxConcurrency: 4`); 5-stage progress telemetry; deterministic in-flight deduplication; strict cross-tenant 404 isolation; and client `usePermitwiseJob` hook with `AssessmentJobProgressCard`. Implementation remains BLOCKED pending explicit implementation intake authorization.
  - 2026-10-31 (PBI-033 implementation & verification, SPEC-UPDATE-074): `PBI-033` set to `CURRENT`. Canonical `ReportVerificationService.ts` implemented with dual verification (`handleReportVerification` and `handleArtifactVerification`), zero-PII POPIA sanitization, shortcode & 64-char hex resolution, decoupled claims, and ADR-0022 scheme amendment currency notices. Updated `server.ts` to wire `GET /api/reports/verify/:sealId` and mount `POST /api/reports/verify/:sealId/artifact` under `planningLimiter`. Authored public client verification page `src/pages/VerifyReportPage.tsx` with WebCrypto drag-and-drop hash verification and mounted `/verify` & `/verify/:sealId` in `src/App.tsx`. Authored test suites `scripts/pbi033.cryptographic_seal_verification.test.ts` (11/11 PASS) and `src/pages/__tests__/VerifyReportPage.unit.test.ts` (2/2 PASS) wired into `test:quality` (165/165 PASS). All quality gates passing.
  - 2026-10-31 (PBI-033 PRAR-X plan authoring, SPEC-UPDATE-073): Updated `PBI-033` status and scope in §1 and §3. Backed by authoritative PRAR-X Level A TDD plan `docs/plans/2026-10-31-pbi-033-cryptographic-feasibility-seal-and-verification.md` under QDR-094..100. Dual verification (`GET /api/reports/verify/:sealId` + `POST /api/reports/verify/:sealId/artifact` / `?artifactSha256=...`), decoupled claims (`PBI-042`), zero-PII POPIA sanitization, shortcode resolution, ADR-0022 scheme amendment currency, and public client UI (`VerifyReportPage.tsx`). Implementation remains BLOCKED pending explicit implementation intake authorization.
  - 2026-10-29 (PBI-045 implementation, SPEC-UPDATE-061): `PBI-045` set to `CURRENT`. Five defects fixed in `server.ts`, `src/agent-core/tools/envSolar.ts`, `src/components/env/SolarPotentialPanel.tsx` and `src/types/environmental.ts`, plus the new pure module `src/services/solar/solarProviderKey.ts` and gate `scripts/pbi045.solarHygiene.test.ts` (30/30). Plan §H holds the evidence and the residual risks; `GOOGLE_SOLAR_API_KEY` stays as a deprecated fallback pending operator confirmation of the Azure environment. No score, wave or dependency changed.
  - 2026-10-29 (PBI-045 plan authored, SPEC-UPDATE-060): corrected the `PBI-045` problem statement and acceptance criteria after each inherited claim was checked against source. Three were falsified: the `solar.googleapis.com` egress declaration is **not** a dual-write breach (direct server-side egress is deliberately absent from the proxy allowlist per `src/agent-core/AGENTS.md`, and the matrix row was already `RESOLVED (documentation) 2026-10-28`); the provider cache bound is **30** consecutive calendar days, not 25 (`environmental.ts:158` was an unsourced comment contradicting its own constant at `:169`); and the `Tier-0 · CoCT Solar Model` badge was removed on 2026-10-27. Replaced those with the five verified defects, including two the backlog had missed (`envSolar` emitting tier-1 evidence without a lookup; expired cache records never deleted). At authoring time status stayed `PLANNED` and the plan was `PLAN_DRAFT`; both were superseded by the implementation entry above.
  - 2026-10-29 (docs reconciliation, SPEC-UPDATE-059): set `PBI-041`..`044` execution status to `CURRENT` (working tree, uncommitted, tests re-run) and `PBI-032` to `CURRENT` (PR #495 merged, Phase 2 verified). `PBI-045` stays `PLANNED` — no plan exists. No score, wave or dependency was changed.
  - 2026-10-28: Corrected the PBI-028 maturity claim to PARTIAL/BLOCKED; retained its score and release gates.
  - 2026-10-27 (FEAT-SOL-001): minted `PBI-041`..`050` — five shared-infrastructure prerequisites (licence gate, seal-engine repair, `energy` schema, `TariffEstimator` rates, solar hygiene) and five delivery phases. All ten are deliberately **unscored** and non-dispatchable: the only source is the Tier 5 seed pack `SRC-064`, so populating §1's 12 dimensions would fabricate evidence. No existing row was re-scored or renumbered.
  - 2026-10-16 (QDR-056, superseded for this package by QDR-060): separate-session answer selected independent estate agents; current-task answer keeps both buyer groups as research candidates pending discovery. Demand remains unproven and QDR-052/053 continuation gate remains.
  - 2026-10-16 (QDR-058): Updated buyer arbitration and clarified source-rights/professional-scope evidence; retained continuation and operating gates.
  - 2026-10-15 (R200 pre-sell integrity probe): added `PBI-040` (deferred automated snapshot, `BLOCKED`) so the `PBI-040` references introduced in Document 11 (`RISK-016`/`RISK-017`) resolve, and extended `PBI-039`'s gate column with the new legal gates `RES-027`/`RES-028`. No score, priority or wave was invented for `PBI-039`'s evidence state; `PBI-040` is deliberately unscored and non-dispatchable. No existing row status was rewritten.
  - 2026-10-15 (PORTFOLIO-2026-10): Synchronized owner-approved R200 intent, evidence limits, portfolio ownership and conditional sequencing; no application dispatch approval.
  - 2026-10-15 (SPEC-UPDATE-023): approved planning synchronization preserves 027 departure, 028 opportunity and 038 consent/rezoning; current acceptance is recorded separately from historical defect descriptions.
  - 2026-10-14 (PERMITWISE-DOC-AUDIT, `CONFLICT-017`/`DEC-016`): corrected the `PBI-027`/`PBI-028` identity drift against the delivered commits — `PBI-027` now names the shipped Section 42 departure delta & hard blocker engine (`5eab8fc`), `PBI-028` names the opportunity scoring engine, and the never-built consent/rezoning prerequisite specification is preserved verbatim as **`PBI-038`**. `PBI-026`/`PBI-027` downgraded `PLANNED` → `PARTIAL`; added `PBI-036` (route authorization, P0) and `PBI-037` (test executability, P0), both of which **block `PBI-028` and `PBI-038`**. Also recorded that `PBI-026`'s acceptance criteria name `POST /api/permitwise/feasibility/screen`, which no route in `server.ts` registers. No score, wave, or priority was invented for a new row; `PBI-036`/`037` are deliberately **unscored remediation**, and `PBI-038` inherits the score of the row it came from.
  - 2026-10-14 (PRAR-X PermitWise Expansion Gate 1): Added `PBI-026` through `PBI-035` covering the PermitWise land use permitting, departure risk scoring, development opportunity matrix, and archival feasibility dossier engine (`FEAT-PERM-001`..`004`), with acceptance criteria and scoring.
  - 2026-10-13 (QDR-025): added PBI-014 granular scope, acceptance links and execution blockers; unchanged P2 score 39, complexity M and PARTIAL maturity.
  - 2026-10-12 (QUEUE-SYNC-001): synchronized `PBI-002`, `PBI-004`…`PBI-012`, and `PBI-017` to `CURRENT` reflecting verified branch commits (`dea33ca`, `021e03c`/`e1d02a6`, `3d0bd5b`, `661db4a`, `a1e4736`, `85858a1`, `beac6c9`, `c7a3345`, `7d2a0d1`, `683f431`); updated `PBI-001` to `PARTIAL` (29/30 routes guarded in `dd2553c`; residual `SEC-008` on `POST /api/maps/session` at `server.ts:3982`); added §3 granular specifications and acceptance criteria for `PBI-018` (`FEAT-ENT-001` / `OBS-001`, `WAVE-4`) and `PBI-019` (`FEAT-ADM-002` / `SEC-002`, `WAVE-4`).
  - 2026-10-08 (Task #27): added `PBI-021`…`PBI-025` — the promotion of the commercial-import retention
    items `RET-02`/`RET-03`/`RET-05`/`RET-06` (`SRC-025`) and `CFR-003`/`CF-03` (`SRC-026`) out of the PDF
    mirrors and into this owned `PBI-` family. `RET-01` mapped to existing `PBI-014` and `RET-04` to
    existing `PBI-017` rather than duplicated. New rows are `PROPOSED`, left deliberately **unscored**
    (§1's 12-dimension model cannot be populated from a Tier 4 source, and the mirrors use two different
    100-point models), and every revenue effect is quoted with the source's `HYPOTHESIS` label. §4 carries
    their acceptance criteria. Closes the backlog half of `CONFLICT-008`.
-->

# Document 05 — Product Backlog

> **Status:** ACTIVE & AUTHORITATIVE  
> **Master Index:** [00-PLANNING-INDEX.md](00-PLANNING-INDEX.md)  
> **Rule:** Backlog items must link to parent features, define testable acceptance criteria, and cite explicit evidence. No fabricated hour estimates or fake sprint dates.

---

## 1. Prioritization Scoring Model

To compare candidates using explicit estimates and evidence confidence, each item is scored across 12 dimensions on a 1–5 scale (Max Total: 60 points):

- **Value & Strategic Drivers (Max 40 pts):**
  - `CP`: Customer Pain (1 = minor annoyance, 5 = critical blocker)
  - `REV`: Commercial / Revenue Potential (1 = zero direct revenue, 5 = direct revenue driver)
  - `ACQ`: Customer Acquisition Potential (1 = niche, 5 = mass market viral lead magnet)
  - `RET`: Customer Retention Potential (1 = one-off, 5 = daily workflow lock-in)
  - `DIFF`: Strategic Differentiation / Moat (1 = commodity, 5 = unrivaled monopoly)
  - `TRU`: Trust / Mathematical Correctness (1 = cosmetic, 5 = statutory/legal risk)
  - `UNL`: Dependency Unlocking Value (1 = leaf node, 5 = unlocks entire waves)
  - `CONF`: Evidence Confidence (1 = speculative guess, 5 = proven code/data truth)
- **Feasibility & Execution Simplicity (Max 20 pts, inverted scoring where 5 is easiest/lowest risk):**
  - `EFF`: Implementation Simplicity (1 = XXL complex rewrite, 5 = XS minor patch)
  - `TRSK`: Technical Safety (1 = severe architecture risk, 5 = zero technical risk)
  - `DRSK`: Data / Licensing Safety (1 = high licensing risk, 5 = open licensed data in hand)
  - `OPS`: Low Operational Burden (1 = high manual support, 5 = fully autonomous cloud service)

### Priority Classes:
- **`P0` (Foundation & Trust Blocker):** Security vulnerabilities, auth parity, statutory calculation accuracy. Mandatory before paid launch regardless of score.
- **`P1` (Core Revenue & Product Value):** Score 42–60. Unlocks primary commercial offerings and direct ARR.
- **`P2` (Strong Expansion & Retention):** Score 32–41. Deepens user retention, team collaboration, and daily workflows.
- **`P3` (Valuable Later Enhancements):** Score 22–31. Nice-to-have capabilities for later waves.
- **`P4` (Frontier Research & Spikes):** Score < 22 or unverified feasibility.

---

## 2. Actionable Product Backlog Table

| PBI ID | Title | Type | Parent Feature | P | Cmplx | Score (Breakdown) | Target Wave | Status | Dependencies |
|---|---|---|---|---|---|---|---|---|---|
| `PBI-001` | **Express Route Auth Parity & Guard Coverage** | `SECURITY` | `FEAT-ADM-001` | `P0` | `M` | **54** (5/1/1/1/4/5/5/5/4/4/5/4) | `WAVE-0` | `CURRENT` | None (`IMP-001`; 30/30 guarded in `server.ts`; `SEC-008` resolved; `scripts/route-auth-parity.test.ts` 3/3 passing) |
| `PBI-002` | **Close `/api/onboard` Privilege Escalation Vector** | `SECURITY` | `FEAT-ADM-001` | `P0` | `S` | **56** (5/1/1/1/4/5/5/5/5/5/5/4) | `WAVE-0` | `CURRENT` | None (`IMP-002`; `dea33ca`, 28/28 tests) |
| `PBI-003` | **Statutory Rates Calculation Verification (`coctFY2025`)** | `COMPLIANCE` | `FEAT-VAL-003` | `P0` | `XS` | **58** (5/3/3/3/5/5/5/5/5/5/5/4) | `WAVE-0` | `CURRENT` | `CAP-004` |
| `PBI-004` | **Stripe & PayFast Commercial Checkout Engine** | `ENABLER` | `FEAT-COMM-001` | `P1` | `L` | **52** (4/5/5/4/4/4/5/4/3/3/4/3) | `WAVE-1` | `PARTIAL` (current assurance; historical implementation below) | `PBI-001`, `PBI-002` (`021e03c`/`e1d02a6`, 22/22 tests; live merchant choice gated on `RES-005`) |
| `PBI-005` | **Server-Side Entitlement & Quota Guard Middleware** | `ENABLER` | `FEAT-COMM-001` | `P1` | `M` | **51** (4/5/4/4/4/4/5/4/4/4/4/3) | `WAVE-1` | `PARTIAL` (current assurance; historical implementation below) | `PBI-004` (`021e03c`/`e1d02a6`, 22/22 tests) |
| `PBI-006` | **Cryptographic SHA-256 Report Sealing Engine** | `FEATURE` | `FEAT-REP-002` | `P1` | `M` | **48** (4/4/4/4/5/5/4/4/4/4/4/2) | `WAVE-2` | `PARTIAL` (current assurance; historical implementation below) | `PBI-005` (`3d0bd5b`, 10/10 tests) |
| `PBI-007` | **Evidence-Sealed Due Diligence Dossier PDF Export** | `FEATURE` | `FEAT-REP-001` | `P1` | `L` | **50** (5/5/5/4/4/4/4/4/3/3/4/2) | `WAVE-2` | `PARTIAL` (current assurance; historical implementation below) | `PBI-005`, `PBI-006` (`661db4a`) |
| `PBI-008` | **DMS 2015 3D Envelope & Massing UI Polish** | `FEATURE` | `FEAT-PLAN-001` | `P1` | `L` | **47** (4/4/5/4/5/3/3/4/3/3/5/4) | `WAVE-2` | `CURRENT` | `CAP-006` (`a1e4736`, 2/2 tests) |
| `PBI-009` | **Multi-Parcel Site Assembly Feasibility Calculation** | `FEATURE` | `FEAT-SPAT-001` | `P1` | `M` | **45** (4/4/3/4/4/3/3/4/4/3/5/4) | `WAVE-2` | `CURRENT` | `CAP-007` (`85858a1`, 2/2 tests) |
| `PBI-010` | **Valuation Objection Evidence Pack Generator** | `FEATURE` | `FEAT-VAL-001` | `P1` | `M` | **46** (5/4/5/2/4/5/3/4/4/4/3/3) | `WAVE-2` | `CURRENT` | `PBI-007`, `CAP-004` (`8260a11e`, 7/7 tests in `scripts/valuation-objection-pack.test.ts`; Dual-Model rates, SAPOA v CoCT judicial notice, Form A/B routing) |
| `PBI-011` | **Comparable Sales Spatial Matching Algorithm** | `FEATURE` | `FEAT-VAL-002` | `P2` | `M` | **43** (4/4/3/4/3/3/3/3/3/3/4/3) | `WAVE-2` | `CURRENT` | `CAP-008` (`c7a3345`, 1/1 test) |
| `PBI-012` | **Production Outbound MCP Server API Key Guard** | `ENABLER` | `FEAT-DEV-001` | `P2` | `S` | **44** (3/4/3/4/5/4/3/4/4/4/4/2) | `WAVE-3` | `CURRENT` | `CAP-014`, `PBI-001` (`ade12b29`, 88/88 tests; synthetic cadastre defaults eliminated, provenance tagged `cct-cadastre-demonstrator` vs `cct-remote-unverified`) |
| `PBI-013` | **Heritage Protection Overlay (HPOZ) Spatial Layer** | `DATA` | `FEAT-PLAN-002` | `P2` | `S` | **38** (3/3/3/3/4/3/2/4/4/4/4/3) | `WAVE-3` | `PLANNED` | `DATA-006` (`RES-007`) |
| `PBI-014` | **Deals Pipeline Stage Validation & Team Activity** | `FEATURE` | `FEAT-COLL-001` | `P2` | `M` | **39** (3/3/2/5/3/3/2/4/4/4/4/2) | `WAVE-3` | `PARTIAL` | `CAP-009` |
| `PBI-015` | **Sectional Title Schemes Ingestion & Unit Disambiguation** | `FEATURE` | `FEAT-PROP-001` | `P2` | `M` | **36** (4/4/3/4/4/2/4/2/3/2/1/3) | `WAVE-3` | `BLOCKED` (authoritative plan authored; implementation BLOCKED pending intake authorization and RES-004; `SPEC-UPDATE-081`) | `RES-004` (`DATA-004`) |
| `PBI-016` | **Environmental Flood & Coastal Setback Screener** | `FEATURE` | `FEAT-SPAT-002` | `P2` | `M` | **37** (3/3/3/3/4/3/2/3/3/4/4/2) | `WAVE-3` | `CURRENT` (implemented and verified locally; 25/25 tests pass; `SPEC-UPDATE-085`) | `DATA-007` |
| `PBI-017` | **White-Label Corporate Branding for PDF Dossiers** | `FEATURE` | `FEAT-COMM-003` | `P3` | `S` | **34** (2/3/2/4/3/2/2/4/4/4/4/2) | `WAVE-4` | `CURRENT` | `PBI-007` (`683f431`, 3/3 tests) |
| `PBI-018` | **Enterprise Immutable Audit Logging Stream** | `COMPLIANCE` | `FEAT-ENT-001` | `P2` | `M` | **41** (3/4/2/4/3/5/3/4/4/3/4/2) | `WAVE-4` | `CURRENT` | `CAP-018`, `PBI-001` (`ENAB-014`, `OBS-001`; `scripts/pbi018.audit_logging.test.ts` 6/6 tests) |
| `PBI-019` | **Multi-Seat Tenant Organization Invitations** | `ENABLER` | `FEAT-ADM-002` | `P2` | `S` | **40** (3/3/3/4/2/3/3/4/4/4/4/3) | `WAVE-4` | `CURRENT` | `PBI-001` (`SEC-002`; `scripts/pbi019.tenant_invites.test.ts` 7/7 tests) |
| `PBI-020` | **Sub-Meter Satellite Change Detection Spike** | `RESEARCH` | `FEAT-RES-001` | `P4` | `XL` | **21** (2/2/3/2/4/2/1/1/1/2/2/1) | `WAVE-7` | `RESEARCH` | `RES-009` |
| `PBI-021` | **Project Workspace Evidence Timeline Consolidation** | `FEATURE` | `FEAT-COLL-001` | `P2` | `M` | **unscored** (see scoring note below) | `WAVE-3` | `PROPOSED` | `PBI-019`, `ENAB-003` |
| `PBI-022` | **Reusable Analysis Templates (Layer Sets, Buffers, Report Sections)** | `FEATURE` | `FEAT-COLL-001` | `P2` | `M` | **unscored** (see scoring note below) | `WAVE-3` | `PROPOSED` | `PBI-021` |
| `PBI-023` | **Evidence-Copilot Output Governance (Claim-Level Citation & Dating)** | `FEATURE` | `FEAT-AI-001` | `P2` | `M` | **unscored** (see scoring note below) | `WAVE-3` | `CURRENT` | `PBI-003`, `ENAB-005`, `GATE-12` (`2a6ef257`, verified token context binding in `POST /api/agent/stream` + statutory advisory disclaimer) |
| `PBI-024` | **Dossier Version History & Change Log** | `FEATURE` | `FEAT-REP-002` | `P2` | `M` | **unscored** (see scoring note below) | `WAVE-4` | `PROPOSED` | `PBI-006`, `PBI-021` |
| `PBI-025` | **Segment-Aware Onboarding & Verified Sample Dossier** | `FEATURE` | `FEAT-ADM-001` | `P1` | `S` | **unscored** (see scoring note below) | `WAVE-1` | `PROPOSED` | `PBI-007` |
| `PBI-026` | **Land Use Permitting Rights Matrix (DMS 2015 Rules)** | `FEATURE` | `FEAT-PERM-001` | `P1` | `M` | **46** (5/4/3/4/4/5/4/4/3/4/3/3) | `WAVE-3` | `PARTIAL` | `CAP-004`, `CAP-026`, `ADR-0017` (`be2da97`; 11 of 12 zones carry no setback/parking rules — `PW-05`) |
| `PBI-027` | **Section 42 Departure Delta Calculator & Hard Blocker Rules Engine** | `FEATURE` | `FEAT-PERM-002` | `P1` | `M` | **44** (4/4/3/4/4/4/4/4/3/4/3/3) | `WAVE-3` | `PARTIAL` | `PBI-026`, `CAP-027`, `ADR-0025` (`5eab8fc` baseline unauthenticated; scoped auth remediation verified under `PBI-036`, broader `RISK-011` remains open) |
| `PBI-028` | **Development Potential & Opportunity Scoring Engine** | `FEATURE` | `FEAT-PERM-003` | `P1` | `M` | **45** (5/4/3/4/4/4/4/4/3/4/3/3) | `WAVE-3` | `PARTIAL` | Scenario-only; source provenance, parking applicability and scoring decisions remain blocked. See [API contract](../API_CONTRACTS.md) and [recovery plan](../plans/2026-10-27-implementation-and-validation-plan.md). |
| `PBI-029` | **Statutory Hard Blocker Gate (Heritage/Coastal/Slope Cap)** | `COMPLIANCE` | `FEAT-PERM-002` | `P0` | `S` | **52** (5/3/2/4/5/5/4/4/4/4/4/4) | `WAVE-3` | `CURRENT` (implemented and verified locally; 18/18 tests pass; `SPEC-UPDATE-072`) | `PBI-028`, `ADR-0025` |
| `PBI-030` | **Multi-Parcel Cadastral Union & Contiguity Evaluation** | `SPATIAL` | `FEAT-PERM-003` | `P2` | `L` | **38** (4/3/2/4/4/3/3/4/2/3/3/3) | `WAVE-3` | `CURRENT` (implementation complete & verified locally; 13/13 TDD cases pass; `SPEC-UPDATE-082`; uncommitted, awaiting commit/push authorization) | `ENAB-020`, `ADR-0019` |
| `PBI-031` | **Consolidation Yield & Unutilized Bulk Delta Engine** | `FEATURE` | `FEAT-PERM-003` | `P2` | `M` | **40** (4/4/2/4/4/3/3/4/3/3/3/3) | `WAVE-3` | `CURRENT` (implemented and verified locally; 15/15 tests pass; `SPEC-UPDATE-083`) | `PBI-030` |
| `PBI-032` | **Archival Feasibility PDF Dossier Generation** | `FEATURE` | `FEAT-PERM-004` | `P1` | `M` | **47** (4/5/4/4/4/4/4/4/3/4/4/3) | `WAVE-4` | `CURRENT` (PR #495 merged `e1583a8`; Phase 2 verified locally, `SPEC-UPDATE-048`) | `PBI-026`, `ENAB-022` |
| `PBI-033` | **Cryptographic Feasibility Seal & Verification Endpoint** | `SECURITY` | `FEAT-PERM-004` | `P1` | `S` | **48** (4/4/3/4/4/5/4/4/4/4/4/4) | `WAVE-4` | `CURRENT` (implemented and verified locally; 13/13 tests pass; `SPEC-UPDATE-074`) | `ENAB-022` (`PBI-042` byte-hashing complete), `ADR-0018` |
| `PBI-034` | **Feasibility Assessment Job Queue & Status Polling** | `ENABLER` | `FEAT-PERM-001` | `P1` | `M` | **45** (4/4/2/4/3/4/5/4/3/4/4/4) | `WAVE-3` | `CURRENT` (implemented and verified locally; 14/14 tests pass; `SPEC-UPDATE-077`) | `ENAB-019`, `ADR-0018` |
| `PBI-035` | **Regulatory Scheme Amendment Detection & Reassessment Trigger** | `FEATURE` | `FEAT-PERM-004` | `P2` | `M` | **39** (3/3/2/4/4/4/3/4/3/3/3/3) | `WAVE-4` | `CURRENT` (implemented and verified locally; 17/17 tests pass; `SPEC-UPDATE-084`) | `ADR-0022`, `PBI-033` |
| `PBI-036` | **PermitWise Route Authorization Parity & Fail-Closed Token Guard** | `SECURITY` | `FEAT-PERM-002` | `P0` | `S` | **unscored** (remediation, not a feature — see scoring note) | `WAVE-3` | `CURRENT` (scoped; see plan §8 and queue) | `ENAB-023`, `RISK-011`, `CONFLICT-018`, `ADR-0017` (`PW-01`, `PW-02`) |
| `PBI-037` | **PermitWise Test Executability & Behaviour-Assertion Conversion** | `ENABLER` | `FEAT-PERM-001`, `FEAT-PERM-002` | `P0` | `S` | **unscored** (remediation, not a feature — see scoring note) | `WAVE-3` | `CURRENT` (scoped; see plan §8 and queue) | `ENAB-024`, `RISK-012`, `PW-09`, `ENAB-008` |
| `PBI-038` | **Automated Consent Use & Rezoning Prerequisite Engine** (re-minted from the `PBI-027` label, `CONFLICT-017`) | `FEATURE` | `FEAT-PERM-001` | `P1` | `M` | **44** (inherited from the mislabelled `PBI-027` row, `SPEC-UPDATE-017`) | `WAVE-3` | `PLANNED` | `PBI-026`, `RES-022` — **`BLOCKED`** on foundation/legal readiness and own plan/approval; 036/037 auth/test prerequisites locally satisfied |
| `PBI-039` | **R200 concierge agent planning/source brief** (`PBI-R200` historical alias) | `VALIDATION` | `FEAT-COMM-002`, `FEAT-REP-001` | `P1` (owner intent) | `Unestimated` | **unscored** (evidence pending) | `WAVE-0.5` conditional | `PLANNED`; implementation/operation BLOCKED | Source/reuse/reviewer/delivery/refund/capacity/payment gates; **legal gates `RES-027`/`RES-028`**; separate authorization; no MCP prerequisite |
| `PBI-040` | **Automated R200 pay-per-export snapshot (deferred automation)** | `FEATURE` | `FEAT-COMM-002`, `FEAT-REP-001`, `FEAT-REP-002`, `FEAT-COMM-001` | `P2` (subordinate to `PBI-039`) | `L` | **unscored** (no demand evidence) | Later, gated — **not** a fixed wave | `BLOCKED` — `PLANNED` only after gates | `RISK-013`..`RISK-018`, `ENAB-004`/`ENAB-005`, `RES-005`, `RES-027`/`RES-028`, and QDR-052/053 continuation evidence gate. No dispatch or implementation authorization. The checkout endpoint is a 503 PSP_NOT_CONFIGURED stub; billing ports/stores exist, but no functioning provider checkout integration or verified webhook fulfillment. |
| `PBI-041` | **Machine-enforced dataset licence gate** | `ENABLER` | [`FEAT-SOL-001`](../features/solar/FEAT-SOL-001-solar-storage-intelligence.md) | `P0` | `L` | **unscored** (remediation, not a feature) | Unassigned — prerequisite | `CURRENT` (working tree, uncommitted; 6/6 tests) | `SRC-064`, `DATA-013`..`018`; `scripts/quality/compliance-check.sh:178` is a non-gating `manual` line today |
| `PBI-042` | **Report seal engine: hash the bytes, not the payload** | `SECURITY` | [`FEAT-REP-002`](../features/reports-evidence/FEAT-REP-002-cryptographic-report-sealing.md) (for [`FEAT-SOL-001`](../features/solar/FEAT-SOL-001-solar-storage-intelligence.md)) | `P0` | `M` | **unscored** (remediation, not a feature) | Unassigned — prerequisite | `CURRENT` (working tree, uncommitted; 13/13 tests) | `PBI-006`, `PBI-033`, `ADR-0027` A7; `ReportSealEngine.ts:17,31,42` |
| `PBI-043` | **Isolated `energy` schema and migrations** | `ENABLER` | [`FEAT-SOL-001`](../features/solar/FEAT-SOL-001-solar-storage-intelligence.md) | `P1` | `M` | **unscored** (no measurement basis) | Unassigned — prerequisite | `CURRENT` (working tree, uncommitted; 10/10 tests) | `ADR-0027` A4; additive only |
| `PBI-044` | **`TariffEstimator` canonical-rate correction** | `COMPLIANCE` | [`FEAT-VAL-001`](../features/valuation/FEAT-VAL-001-statutory-rates-objection-pack.md) (for [`FEAT-SOL-001`](../features/solar/FEAT-SOL-001-solar-storage-intelligence.md)) | `P0` | `S` | **unscored** (remediation, not a feature) | Unassigned — prerequisite | `CURRENT` (working tree, uncommitted; 21/21 tests) | `PBI-003`, `coctFY2025()`; `TariffEstimator.tsx:48-51` |
| `PBI-045` | **Solar integration hygiene batch (one credential, egress boundary, cache TTL, panel relabel)** | `SECURITY` | [`FEAT-SOL-001`](../features/solar/FEAT-SOL-001-solar-storage-intelligence.md) | `P1` | `S` | **unscored** (remediation, not a feature) | Unassigned — prerequisite | `CURRENT` | `AGENTS.md` §13, `IMPLEMENTATION_VERIFICATION_MATRIX.md:54`, `SolarPotentialPanel.tsx:131-148` |
| `PBI-046` | **`/app/solar` site shell, roof capture and per-site CRS** | `FEATURE` | [`FEAT-SOL-001`](../features/solar/FEAT-SOL-001-solar-storage-intelligence.md) | `P1` | `L` | **unscored** (Tier 5 seed only) | Unassigned — plan S1 | `PROPOSED` — `BLOCKED` on `PBI-041`..`045` and Level A promotion | Level C spec; plan §5/§6 |
| `PBI-047` | **PVGIS TMY adapter, parameter-hash cache and model oracles** | `FEATURE` | [`FEAT-SOL-001`](../features/solar/FEAT-SOL-001-solar-storage-intelligence.md) | `P1` | `L` | **unscored** (Tier 5 seed only) | Unassigned — plan S2 | `PROPOSED` — `BLOCKED` on `PBI-041`..`045`, `PBI-046` | `ADR-0027` A2/A3; plan D-16..D-21 |
| `PBI-048` | **Dispatch engine, tariff plan store and two-branch comparison** | `FEATURE` | [`FEAT-SOL-001`](../features/solar/FEAT-SOL-001-solar-storage-intelligence.md) | `P1` | `L` | **unscored** (Tier 5 seed only) | Unassigned — plan S3 | `PROPOSED` — `BLOCKED` on `PBI-047`, measured compute benchmark | `ADR-0027` A5; plan D-22..D-25, D-35 |
| `PBI-049` | **Load import (derived intervals only) and financing model** | `FEATURE` | [`FEAT-SOL-001`](../features/solar/FEAT-SOL-001-solar-storage-intelligence.md) | `P1` | `M` | **unscored** (Tier 5 seed only) | Unassigned — plan S4 | `PROPOSED` — `BLOCKED` on `PBI-048` | Plan D-12, D-26 |
| `PBI-050` | **Evidence manifest, sealed screening report and three-property pilot** | `FEATURE` | [`FEAT-SOL-001`](../features/solar/FEAT-SOL-001-solar-storage-intelligence.md) | `P1` | `L` | **unscored** (Tier 5 seed only) | Unassigned — plan S5–S6 | `IMPLEMENTED` on master (plan `Mode: IMPLEMENTED`; pilot suite wired in `test:quality`) — deployment approval outstanding | `ADR-0027` A6/A7; plan §7 acceptance gates |

> **Scoring note for `PBI-021`…`PBI-025` (added 2026-10-08, Task #27):** these five rows are the promotion of
> commercial-import items that previously existed only inside PDF mirrors — `PBI-021`←`RET-02`, `PBI-022`←`RET-03`,
> `PBI-023`←`RET-05`, `PBI-024`←`RET-06` (all `SRC-025`, `docs/specifications/07-COMMERCIAL-FEATURE-BLUEPRINT.md:355-360`),
> and `PBI-025`←`CFR-003`/`CF-03` (`SRC-026`, `docs/specifications/08-COMMERCIAL-FEATURE-REPORT-2026-10-07.md:272-279`).
> Their 12-dimension scores are deliberately left **unscored**: §1's model cannot be honestly populated from a
> Tier 4 commercial source, and the mirrors' own scores are computed on two *different* 100-point models
> (`07:420` and `08:200`) that are not arithmetically convertible with §1 — see `CONFLICT-010` item 6. Scoring
> them would fabricate evidence. `RET-01` maps to existing `PBI-014` and `RET-04` to existing `PBI-017`; no
> duplicate rows were created. Full import crosswalk: `13-TRACEABILITY-MATRIX.md` §3–§6.
> **Status is `PROPOSED`, never `PLANNED`** — promotion grants a specification home, not approval, and none of
> these is dispatchable (`15-NEXT-WORK-QUEUE.md` §4).

---

## 3. Granular PBI Specifications & Acceptance Criteria

### `PBI-014`: Deals Pipeline Stage Validation & Team Activity

- **Type:** `FEATURE` | **Priority:** `P2` (39/60) | **Complexity:** `M` | **Wave:** `WAVE-3` | **Maturity:** `PARTIAL`.
- **Parent / owner:** [FEAT-COLL-001 canonical requirements](../features/collaboration/FEAT-COLL-001-deals-pipeline-crm.md); [conditional implementation plan](../plans/2026-10-13-pbi-014-deals-stage-validation-and-team-activity.md); [ADR-005](../decisions/ADR-005-deal-workflow-and-activity-atomicity.md) **Proposed**.
- **Problem:** direct deal writes and swallowed persistence errors can imply successful workflow changes without persisted server validation/activity (`src/hooks/useDeals.ts:153-224`, inspected baseline 39a7878).
- **Approved requirements:** same-tenant visibility; owner ordinary stage changes; active adjacency, explicit lost, under-contract close, reasoned admin terminal reopen to negotiation. All targets due diligence or later, including reopen, require the three coded verified zoning/rates/title analyst attestations plus applicable additional required items. Mandatory missing/duplicate/pending/waived items block. Immutable activity covers stage/value/assignee changes.
- **Acceptance:** canonical `AC-014-01..10` map to plan Tasks 0–7: graph/authorization/checklist cases; atomic activity/required audit; replay/version/membership/rules denial; every UI path, truthful rollback and mixed bulk outcomes; bounded two-session visibility; legacy/capacity preservation. Unit/in-memory success alone cannot prove emulator authorization or browser behavior.
- **Readiness:** planning package authored under [QDR-025](../engineering/DECISION-RECORDS.md#qdr-025--pbi-014-scoped-documentation-authorization); implementation `BLOCKED`. Resolve ADR-005 open decisions, IMP-012 disposition, commercial policy and RES-013/RES-017/MS-08 disposition, then obtain separate execution authorization. Existing `CAP-009` describes partial functionality, not clearance of these gates.
- **Non-goals:** PDF/rates changes, pricing decisions, comments, data transformation, production operations and unrelated source modernization. No tests, migrations or product edits were executed by this planning assignment.

---

### `PBI-001`: Express Route Authorization Parity & Guard Coverage (Residual `SEC-008`)
- **Type:** `SECURITY` | **Priority:** `P0` | **Complexity:** `M` | **Wave:** `WAVE-0`
- **Parent Feature:** `FEAT-ADM-001` | **Owner Specification:** `docs/features/administration/FEAT-ADM-001-route-authorization-parity.md`, `docs/plans/2026-10-12-pbi-001-sec-008-maps-session-auth-and-pbi-018-audit-logging.md`
- **Problem Statement:** Commit `dd2553c` guarded 29 of 30 private Express API routes (`29/29` parity tests passing in `scripts/test_pbi001_route_auth_parity.ts`), but `POST /api/maps/session` (`server.ts:3982`) remains unauthenticated and accepts `VITE_GOOGLE_MAPS_API_KEY` as a server fallback (`SEC-008`, `docs/plans/PRIORITIZED_ENGINEERING_BACKLOG.md:128-137`).
- **Scope:** Apply `requireAuth()` and rate limiting to `POST /api/maps/session` in `server.ts:3982`, remove the `VITE_GOOGLE_MAPS_API_KEY` server fallback in `server.ts:3983`, and extend `scripts/test_pbi001_route_auth_parity.ts` to cover all 30 private routes.
- **Acceptance Criteria:**
  - `GIVEN` an unauthenticated HTTP request to any private API route — including `POST /api/maps/session`
  - `WHEN` the request is executed without a valid Firebase ID token in the `Authorization: Bearer` header
  - `THEN` the server returns `401 Unauthorized` with a standardized JSON error response (`{ error, code: 'AUTH_REQUIRED' }`).
  - `AND` `server.ts` never reads `VITE_GOOGLE_MAPS_API_KEY` for server-side Google Map Tiles session creation.
  - `AND` public routes (`/api/health`, `/api/search`, `/app/map` vector tiles) remain reachable without credentials.

---

### `PBI-002`: Close `/api/onboard` Privilege Escalation Vector
- **Type:** `SECURITY` | **Priority:** `P0` | **Complexity:** `S` | **Wave:** `WAVE-0`
- **Parent Feature:** `FEAT-ADM-001` | **Owner Specification:** `06-IMPLEMENTATION-PLAN.md` (`IMP-002`)
- **Problem Statement:** `/api/onboard` accepts an arbitrary client-supplied `inviteCode` and sets privileged custom claims (`super_admin` / `tenant_admin`) without validating the code against a cryptographically hashed, one-time invite record.
- **Scope:** Remove hardcoded backdoor invite strings from `server.ts` and `src/lib/adminEmails.ts`; enforce single-use Firestore invite tokens.
- **Acceptance Criteria:**
  - `GIVEN` a malicious request to `/api/onboard` with legacy dev codes
  - `WHEN` the endpoint is called
  - `THEN` the server rejects the request with `403 Forbidden` and logs a security alert.
  - `AND` custom claims can only be minted via verified database invite records created by an existing `super_admin`.

---

### `PBI-004`: Stripe & PayFast Commercial Checkout Engine
- **Type:** `ENABLER` | **Priority:** `P1` | **Complexity:** `L` | **Wave:** `WAVE-1`
- **Parent Feature:** `FEAT-COMM-001` | **Owner Specification:** `02-TECHNICAL-REQUIREMENTS.md`
- **Problem Statement:** CapeWise cannot accept payments for subscriptions or per-report exports.
- **Scope:** Create Express payment endpoints (`/api/billing/create-checkout-session`, `/api/billing/webhook`); support ZAR transactions via PayFast / Stripe; persist subscription state in Firestore `/subscriptions`.
- **Acceptance Criteria:**
  - `GIVEN` an authenticated user on the pricing modal selecting the Professional tier (R850/mo)
  - `WHEN` the user clicks "Subscribe"
  - `THEN` the user is redirected to a secure PayFast/Stripe checkout session.
  - `AND` upon successful payment webhook receipt, the user's custom claim `plan: 'professional'` is active within 5 seconds.

---

### `PBI-005`: Server-Side Entitlement & Quota Guard Middleware
- **Type:** `ENABLER` | **Priority:** `P1` | **Complexity:** `M` | **Wave:** `WAVE-1`
- **Parent Feature:** `FEAT-COMM-001` | **Owner Specification:** `02-TECHNICAL-REQUIREMENTS.md`
- **Problem Statement:** Protected features (such as 3D Massing and PDF Dossier generation) are accessible on the client without verifying whether the user holds an active paid entitlement.
- **Scope:** Implement `requireEntitlement(featureKey)` middleware in Express; enforce monthly dossier export quotas (Free: 0, Pay-per-export: 1, Pro: 25, Team: Unlimited).
- **Acceptance Criteria:**
  - `GIVEN` a free user attempting to generate an unwatermarked Due Diligence Dossier
  - `WHEN` the export API is requested
  - `THEN` the request returns `402 Payment Required` with a direct link to checkout.
  - `AND` active subscribers have their export counter decremented accurately with concurrency locking.

---

### `PBI-007`: Evidence-Sealed Due Diligence Dossier PDF Export
- **Type:** `FEATURE` | **Priority:** `P1` | **Complexity:** `L` | **Wave:** `WAVE-2`
- **Parent Feature:** `FEAT-REP-001` | **Owner Specification:** `01-PRODUCT-REQUIREMENTS.md` (`PRD-FR-025`)
- **Problem Statement:** Current report generation produces basic PDFs without comprehensive statutory evidence, building envelopes, or cryptographic verification seals.
- **Scope:** Upgrade `dossierPdfService.ts` using `pdf-lib`; render parcel map snapshot, zoning rights, canonical `coctFY2025()` rates breakdown, environmental flags, and append a verifiable SHA-256 seal barcode.
- **Acceptance Criteria:**
  - `GIVEN` an authorized user generating a Due Diligence Dossier for Erf 1234 Constantia
  - `WHEN` the PDF is compiled
  - `THEN` the output is a publication-grade multi-page PDF under 4MB.
  - `AND` the document contains statutory rates, zoning parameters, and a public verification URL that resolves to `capewise.co.za/verify/<sealId>`.

---

### `PBI-018`: Enterprise Immutable Audit Logging Stream
- **Type:** `COMPLIANCE` | **Priority:** `P2` | **Complexity:** `M` | **Wave:** `WAVE-4` | **Status:** `IMPLEMENTED` (2026-11-14, `SPEC-UPDATE-090`)
- **Parent Feature:** `FEAT-ENT-001` | **Owner Specification:** `docs/features/enterprise/FEAT-ENT-001-immutable-audit-logging.md`, `docs/plans/2026-10-12-pbi-001-sec-008-maps-session-auth-and-pbi-018-audit-logging.md`
- **Problem Statement (historical):** Audit writes were fragmented across `/tenants/{tenantId}/auditLogs` (`server.ts:7498`), `/__platform__/superadmin/auditLogs` (`firestore.rules:193`), and `/audit_logs`; `firestore.rules:196-198` allowed `super_admin` to mutate/delete platform audit logs; security-sensitive routes lacked standardized audit emission (`OBS-001`); `RBACDiagnosticView.tsx:41-55` silently fell back to hardcoded mock rows (`superadmin123`).
- **Scope (as implemented):** Standardized on `/tenants/{tenantId}/auditLogs/{logId}` for tenant-scoped events and `/platform/auditLogs/entries/{logId}` for platform events (server Admin SDK only); enforced `allow update, delete: if false;` on all audit collections in `firestore.rules`; legacy `/__platform__/superadmin/auditLogs` and `/audit_logs` are read-only historical; implemented centralized `AuditLogService` with POPIA-compliant SHA-256 `ipHash` and PII redaction; exposed `GET /api/admin/audit-logs` (`server.ts:2822`); wired `RBACDiagnosticView.tsx` to live API with zero mock fallback.
- **Acceptance Criteria (verified):**
  - `GIVEN` any privileged mutation across onboarding, invites, member addition, role synchronization, billing, or dossier export
  - `WHEN` the handler executes (succeeding or failing authorization)
  - `THEN` an append-only `AuditLogRecord` is written with `ipHash` (never raw IP) and redacted PII via `POST /api/admin/audit-log` (`server.ts:2885`, `requireAuth()` + `adminWriteLimiter`).
  - `AND` `firestore.rules` denies `update` and `delete` on `/tenants/{tenantId}/auditLogs/{logId}`, `/platform/auditLogs/entries/{logId}`, `/__platform__/superadmin/auditLogs/{logId}`, and `/audit_logs/{logId}` for all principals including `super_admin` (client writes denied; server Admin SDK bypasses rules).
  - `AND` `GET /api/admin/audit-logs` confines `tenant_admin` callers to `req.auth.identity.tenantId` while allowing `super_admin` filtered queries, and `RBACDiagnosticView.tsx` renders explicit empty/error states instead of mock data.

---

### `PBI-019`: Multi-Seat Tenant Organization Invitations
- **Type:** `ENABLER` | **Priority:** `P2` | **Complexity:** `S` | **Wave:** `WAVE-4`
- **Parent Feature:** `FEAT-ADM-002` | **Owner Specification:** `docs/features/administration/FEAT-ADM-002-tenant-invite-workflow.md`, `docs/plans/2026-10-12-pbi-019-feat-adm-002-tenant-invite-workflow.md`
- **Problem Statement:** `POST /api/invite/validate` (`server.ts:7418-7450`) still seeds hardcoded `COCT-MEM-998` and `PRO-CAPE-101` invites when `/tenant_invites/{code}` is missing (`SEC-002`) and updates `usedCount` outside a transaction; `functions/src/invite.ts:106-191` writes to `/invites/{code}` instead of `/tenant_invites/{code}`; no `tenant_admin` endpoints exist to mint/list/revoke invites; and `/api/add-member` (`server.ts:7584`) accepts non-canonical role strings.
- **Scope:** Unify Express and Cloud Functions on `/tenant_invites/{code}`; remove hardcoded fallback invite seeding; wrap redemption in `db.runTransaction` enforcing `active`, `expiresAt`, `usedCount < maxUses`, idempotent same-UID replay, and `409 CROSS_TENANT_REBIND_FORBIDDEN`; add `POST /api/admin/invites`, `GET /api/admin/invites`, and `DELETE /api/admin/invites/:code` (`tenant_admin` confined to own `tenantId`, `super_admin` global); restrict `/api/add-member` to the 3 canonical `QDR-012` roles (`standard_user`, `tenant_admin`, `super_admin`).
- **Acceptance Criteria:**
  - `GIVEN` a `tenant_admin` creating a seat invitation via `POST /api/admin/invites`
  - `WHEN` an invited user redeems the code via `POST /api/invite/validate`
  - `THEN` redemption executes inside an atomic transaction that prevents `usedCount` from exceeding `maxUses` under concurrent requests and rejects cross-tenant rebinding with `409 Conflict`.
  - `AND` legacy hardcoded codes (`COCT-MEM-998`, `PRO-CAPE-101`) return `404 Not Found` unless explicitly seeded in `/tenant_invites/{code}`.
  - `AND` a `tenant_admin` cannot mint, list, or revoke invites for another tenant (`403 TENANT_MISMATCH`), nor mint a `super_admin` invite (`403 ROLE_ESCALATION_FORBIDDEN`).

---

## 4. Promoted Import Items — Specifications & Acceptance Criteria (Task #27, 2026-10-08)

These five PBIs were reconciled out of the commercial PDF mirrors. Each restates the source's own
acceptance idea as an engineering-observable criterion. **Every revenue effect quoted below is the
source's `HYPOTHESIS`, reproduced with its label — it is not a CapeWise forecast and must never be
rendered as one.** No item is dispatchable; see `15-NEXT-WORK-QUEUE.md` §4.

### `PBI-021`: Project Workspace Evidence Timeline Consolidation (`← RET-02`, `SRC-025`)
- **Source text (`07:356`):** "A project should collect parcels, drawings, tasks, files, decisions, sources and report versions." PDF-claimed status: "CURRENT -> DEEPEN" — **not adopted as a statement of implementation state** (`07:32`).
- **Problem Statement:** Project/notes/tasks records are not consistently tenant-visible, so shared case history cannot be relied on. Corroborated by the in-repo tenant-isolation findings behind `ENAB-003` and by `CFR-031` ("some records owner-only", `08:129`).
- **Acceptance Criteria:**
  - `GIVEN` a `tenant_admin` member and a second member of the same tenant
  - `WHEN` either opens a project containing parcels, drawings, tasks, uploaded files, a decision note and a report version
  - `THEN` both see the identical, chronologically ordered evidence set, and a removed member loses access immediately (`PBI-019` path).
  - `AND` a caller from another tenant receives `403`/empty for every one of those record types — proven by a Firestore rule test, not by UI absence (`GATE-05`).
- **Blocked on:** `ENAB-003`, `PBI-019`. **Open question the source does not answer:** which store is authoritative for work objects (the mirrors flag this as unresolved: `08:129` "settle the authoritative store and sharing model"). Recorded, not decided.
- **Hypothesised revenue effect (`HYPOTHESIS`, verbatim `07:356`):** "Makes switching cost about workflow history, not lock-in".

### `PBI-022`: Reusable Analysis Templates (`← RET-03`, `SRC-025`)
- **Source text (`07:357`):** "Save layer sets, buffer distances, report sections and analysis parameters by use case." PDF-claimed status: "NEW on saved maps/presets".
- **Acceptance Criteria:**
  - `GIVEN` a saved template capturing a layer set, a buffer distance, report sections and analysis parameters
  - `WHEN` a second parcel is opened and the template applied
  - `THEN` the analysis re-runs with the recorded parameters and the resulting report carries the same provenance and unknowns as a manual run (`GATE-12`).
  - `AND` templates are tenant-scoped and never silently override statutory inputs — buffer distances must still validate against `AGENTS.md` §3 (EPSG:4326, Null-Island rejection).
- **Dependency note:** reuses existing saved-map/preset surfaces; it must not fork a second preferences model — `AGENTS.md` §4 owns viewport/opacity persistence at `userPreferences/{uid}`.
- **Hypothesised revenue effect (`HYPOTHESIS`, verbatim `07:357`):** "Speed + consistency; valuable for teams".

### `PBI-023`: Evidence-Copilot Output Governance (`← RET-05`, `SRC-025`)
- **Source text (`07:359`):** "Ask questions over current parcel/project evidence, draft report narrative, cite source and date for each numeric claim." PDF-claimed status: "CURRENT/PARTIAL -> GOVERN".
- **Acceptance Criteria:**
  - `GIVEN` a copilot answer over parcel/project evidence
  - `WHEN` the answer contains a numeric valuation, zoning code, area or coordinate
  - `THEN` that value carries a source and retrieval date, or is labelled `[general knowledge]` — the existing agent-core evidence-tier and D9 rule (`AGENTS.md` §13, `docs/architecture/provenance-model.md`), extended to report-draft output.
  - `AND` PII is scrubbed before the payload reaches the model (`scrubParcelData`, `AGENTS.md` §6) and output remains advisory-only (never "Approved/Compliant/Guaranteed").
- **Scope guard:** the blueprint itself states this is "not a standalone moat" (`07:359`); it is a governance task, not a new AI feature, and must not widen model surface area.
- **Hypothesised revenue effect (`HYPOTHESIS`, verbatim `07:359`):** "Retention and productivity".

### `PBI-024`: Dossier Version History & Change Log (`← RET-06`, `SRC-025`)
- **Source text (`07:360`):** "Show what changed between dossier versions, data refreshes and user edits." PDF-claimed status: NEW.
- **Acceptance Criteria:**
  - `GIVEN` two report versions of the same parcel generated around a data refresh
  - `WHEN` a reviewer opens the change log
  - `THEN` the diff distinguishes (a) source/roll value change, (b) user edit, and (c) model/derivation change, each with its effective date.
  - `AND` a hash change is presented as "the payload differs from the recorded seal", **never** as certification of the underlying facts — mirror 08's own limit: "Hashing proves that a file matches a recorded payload; it does not certify the underlying facts or confer court admissibility." (`08:267`).
- **Related existing work:** extends `PBI-006` / `ENAB-007` seal registry; consumes `ENAB-014` audit stream for the regulated-user case.
- **Hypothesised revenue effect (`HYPOTHESIS`, verbatim `07:360`):** "Auditability supports enterprise renewal".

### `PBI-025`: Segment-Aware Onboarding & Verified Sample Dossier (`← CFR-003` / `CF-03`, `SRC-026`)
- **Source text (`08:276`):** "Offer one verified sample dossier, an optional role/use-case choice, a recent search that survives signup, and a clear next action: save, compare or preview a report." PDF-claimed status: "NEW COMMERCIAL EXTENSION".
- **Problem Statement:** guest intent is lost across signup and saves fail silently. The mirror asserts guest-save failures (`08:125`) — this is a **PDF-claimed** condition that must be re-derived from code before it is treated as a defect.
- **Acceptance Criteria:**
  - `GIVEN` a guest who searched a real parcel
  - `WHEN` they create an account
  - `THEN` the search and any saved evidence survive the transition and one honest sample dossier opens without payment, with its source dates and unknowns visible.
  - `AND` no pricing is shown before `RES-011`/`RES-012` produce a tested offer; unreadable-theme pricing is a known conversion defect (`08:507`) and is owned by the accessibility/UX gates `GATE-07`/`GATE-08`, not by this PBI.
- **Explicit non-goal:** the source's activation gate ("four of five complete a genuine parcel-to-preview task unaided", `08:278`) is a **pilot threshold proposed by the report, not an industry benchmark** — the report says so itself (`08:632`). It is recorded here as a measurement design, and it depends on funnel instrumentation that does not exist (`RES-017`, gap G-1).
- **Hypothesised revenue effect (`HYPOTHESIS`, verbatim `08:275`):** "Improve conversion from public parcel search to a paid report or subscription."

---

## 4. PermitWise Granular PBI Specifications & Acceptance Criteria (`PBI-026`…`PBI-038`)

### Current acceptance boundary — 2026-10-15

The owner approved the documentation amendment table and handed over the existing PBI-036 changes for this session to resume. `PBI-027` remains departure, `PBI-028` opportunity and `PBI-038` consent/rezoning (`DEC-016`); scores, waves and the unbuilt 038 requirements below are preserved. The [approved plan and resume ledger](../plans/2026-10-14-pbi-036-permitwise-route-authorization-and-test-registration.md#8-resume-ledger--2026-10-15) distinguish baseline findings, inherited PBI-037 registration and current PBI-036 acceptance. Historical unauthenticated/unwired descriptions below refer to `5eab8fc`, not the later source. No PBI-026/027 feature-completeness, statutory, legal, data or licensing gate is closed by the narrower authentication remediation. `PBI-028`/`038` have locally satisfied auth/test remediation prerequisites but still require their own plans, dependency review and authorization; `RES-022`, `RES-025` and `DATA-012` remain open where applicable. See Document 09 §6 for corrected graph edges and Document 15 for dispatch status.

### `PBI-026`: Land Use Permitting Rights Matrix (DMS 2015 Rules)
- **Type:** `FEATURE` | **Priority:** `P1` | **Complexity:** `M` | **Wave:** `WAVE-3`
- **Parent Feature:** [`FEAT-PERM-001`](../features/permitwise/FEAT-PERM-001-permit-feasibility-screener.md) | **Related ADR:** [`ADR-0017`](../decisions/ADR-0017-permitwise-modular-architecture.md)
- **Problem Statement:** Users evaluating an erf must manually cross-reference zoning codes against City of Cape Town Development Management Scheme (DMS 2015) tables to discover primary permitted land uses.
- **Scope:** Implement deterministic DMS 2015 zoning rules matrix mapping base zoning codes (SR1, GR2–6, GB1–7, GI1–2) to primary permitted uses, consent uses, and prohibited uses with exact statutory section citations.
- **Acceptance Criteria:**
  - `GIVEN` an erf with base zoning `GR2` (General Residential 2)
  - `WHEN` evaluated by `POST /api/permitwise/feasibility/screen`
  - `THEN` primary uses return `Dwelling house, second dwelling, flat` (DMS §21).
  - `AND` consent uses return `Institution, place of instruction, place of worship, boarding house` (DMS §22).
  - `AND` prohibited uses explicitly list all non-permitted commercial and industrial uses.
- **Delivery Correction (2026-10-14, `SPEC-UPDATE-017`):** shipped as `be2da97` at status `PARTIAL`, and the acceptance criteria above name a route that **does not exist**. The delivered surface is `GET /api/permitwise/parcels/:sg26/zoning-feasibility` (`server.ts:7010`); no `feasibility/screen` route is registered anywhere in `server.ts`. The 12 declared zones are `SR1 SR2 GR1 GR2 GR4 GB1 GB4 GB7 MU1 MU2 GI1 GI2` — so `GR3`, `GR5` and `GR6`, implied by the "GR2–6" scope line above, have **no entry**. Setback and parking rules exist only for `SR1`, so 11 zones fall through to SR1 defaults (`PW-05`). No test executed by any wired command covers this item (`PW-09`). Evidence: [`../audits/PERMITWISE_EVIDENCE_DOSSIER.md`](../audits/PERMITWISE_EVIDENCE_DOSSIER.md).

### `PBI-027`: Section 42 Departure Delta Calculator & Hard Blocker Rules Engine
- **Type:** `FEATURE` | **Priority:** `P1` | **Complexity:** `M` | **Wave:** `WAVE-3`
- **Parent Feature:** [`FEAT-PERM-002`](../features/permitwise/FEAT-PERM-002-departure-risk-engine.md) | **Related ADR:** [`ADR-0025`](../decisions/ADR-0025-explainable-scoring-and-ai-boundaries.md) | **Prerequisite:** `PBI-026`
- **Problem Statement:** Developers designing building massings exceed statutory envelope limits without knowing the exact mathematical departure percentage or statutory thresholds.
- **Scope:** Compute numerical deltas between a proposed building envelope (height, floor factor, street/common boundary setbacks, on-site parking bays) and statutory DMS 2015 limits, and cap the result when a fatal statutory constraint applies.
- **Acceptance Criteria:**
  - `GIVEN` an erf with height ceiling `10.0m` and proposed building height `12.5m`
  - `WHEN` evaluated by the departure calculator
  - `THEN` delta output returns `departureRequired: true`, the statutory limit, the proposed value, `deltaAbs` and `deltaPct` per dimension.
  - `AND` a Section 42(b) permanent departure flag is raised.
  - `AND` any active hard blocker caps the score at `<= 25` with `riskCategory = 'SEVERE_BLOCKER'`.
- **Delivery Correction (2026-10-14, `CONFLICT-017` / `DEC-016`):** this item was **delivered by `5eab8fc` under this number**, superseding the row's previous title ("Automated Consent Use & Rezoning Prerequisite Engine", re-minted as `PBI-038`). Status `PARTIAL`: the endpoint is reachable **without any authentication** (`PW-01`, `RISK-011`), hard-blocker flags are supplied by the request body rather than derived from spatial data (`PW-06`), and 3 of the 6 dimensions rely on SR1 fallback constants for the other 11 zones (`PW-05`). Delivered route: `POST /api/permitwise/parcels/:sg26/departure-eval` (`server.ts:7021`).

### `PBI-028`: Development Potential & Opportunity Scoring Engine
- **Type:** `FEATURE` | **Priority:** `P1` | **Complexity:** `M` | **Wave:** `WAVE-3`
- **Parent Feature:** [`FEAT-PERM-003`](../features/permitwise/FEAT-PERM-003-development-opportunity-matrix.md) | **Related ADR:** [`ADR-0025`](../decisions/ADR-0025-explainable-scoring-and-ai-boundaries.md) | **Prerequisites:** `PBI-026`, `PBI-027`
- **Problem Statement:** A single erf's raw zoning rights do not answer "what is the best lawful thing to do with this land". Buyers and small developers need a comparable, explainable potential score across land-use options.
- **Scope:** Rank lawful development options for a parcel using explainable multi-criteria scoring over the rights matrix and departure deltas, with every component score traceable to a rule citation.
- **Acceptance Criteria (draft):**
  - `GIVEN` a parcel with a completed rights matrix and departure evaluation
  - `WHEN` scored by the opportunity engine
  - `THEN` each option returns a 0–100 explainable score with its weighted components named (`ADR-0025`).
  - `AND` no option is scored above the hard-blocker cap when a fatal constraint applies.
- **Status Note (2026-10-14):** The pre-existing criteria for the *departure calculator* that briefly occupied this number moved to `PBI-027`. The opportunity-scoring criteria above remain draft.
- **Implementation status (2026-10-28):** `PARTIAL/BLOCKED`. The 2026-10-25 full-acceptance claim is withdrawn: the mounted route does not inject the synthetic store, caller scenarios are unverified, and the use-specific parking path lacks verified PT-area evidence. ADR-0025 remains Proposed. See the [PBI-028 plan](../plans/2026-10-15-pbi-028-opportunity-scoring-engine.md) and [API contract](../API_CONTRACTS.md); a passing test suite is not legal or deployed acceptance.

### `PBI-029`: Statutory Hard Blocker Gate (Heritage/Coastal/Slope Cap)
- **Type:** `COMPLIANCE` | **Priority:** `P0` | **Complexity:** `S` | **Wave:** `WAVE-3`
- **Parent Feature:** [`FEAT-PERM-002`](../features/permitwise/FEAT-PERM-002-departure-risk-engine.md) | **Related ADR:** [`ADR-0025`](../decisions/ADR-0025-explainable-scoring-and-ai-boundaries.md)
- **Problem Statement:** In statutory planning, an attractive aggregate score (e.g. 88/100) must never mask a fatal statutory prohibition (e.g. HPOZ demolition ban or coastal high-water setback), which would mislead buyers and create catastrophic liability.
- **Scope:** Implement a non-negotiable hard blocker gate that deterministically caps feasibility score at `<= 25/100` (`FEASIBILITY_FATAL_BLOCKER`) whenever a fatal statutory constraint is detected.
- **Acceptance Criteria:**
  - `GIVEN` an erf located inside a Heritage Protection Overlay Zone (`HPOZ`) or within the 100m Coastal Setback
  - `WHEN` the departure risk score is computed
  - `THEN` the overall feasibility score is capped at `<= 25/100` regardless of favorable bulk or zoning scores.
  - `AND` the fatal blocker reason is prominently labeled in the response and dossier with red alert status.

### `PBI-030`: Multi-Parcel Cadastral Union & Contiguity Evaluation
- **Type:** `SPATIAL` | **Priority:** `P2` | **Complexity:** `L` | **Wave:** `WAVE-3`
- **Parent Feature:** [`FEAT-PERM-003`](../features/permitwise/FEAT-PERM-003-development-opportunity-matrix.md) | **Related ADR:** [`ADR-0019`](../decisions/ADR-0019-property-identity-and-cadastral-lineage.md)
- **Authoritative Plan:** [`docs/plans/2026-10-31-pbi-030-multi-parcel-cadastral-union.md`](../plans/2026-10-31-pbi-030-multi-parcel-cadastral-union.md) (governed by QDR-111..119; **implementation complete & verified locally**; intake authorized; `SPEC-UPDATE-082` records two measured deviations from the plan's stated snap-grid/intersect mechanics; uncommitted, pending commit + push authorization)
- **Problem Statement:** Infill developers evaluating site assemblies of 2–5 adjacent erven cannot easily verify whether parcels share contiguous cadastral boundaries or compute the combined site geometry. Naive checks fail on digitized micro-slivers or mistakenly accept diagonal point touches.
- **Scope:** In-memory Node/TypeScript spatial engine using modular Turf.js and connected-component graph partitioning (DFS/BFS); Rook's edge-touch contiguity (shared 1D boundary line) with 50mm metric snap-grid; rejection of point-only corner touches; partial contiguity cluster partitioning; proportional split-zoning preservation with `SPLIT_ZONING_APPLICATION_REQUIRED` notice; dissolved internal common boundary metric calculation (`internalCommonBoundaryLengthMeters`) with `SERVITUDE_INVESTIGATION_ADVISORY`; REST endpoint `POST /api/permitwise/assembly/evaluate` guarded by `requireAuth()` and `planningLimiter` (20-parcel cap); and MapLibre cluster color-coded visualization.
- **Acceptance Criteria:**
  - `GIVEN` an array of contiguous cadastral parcel polygons
  - `WHEN` evaluated by `POST /api/permitwise/assembly/evaluate`
  - `THEN` returns `200 OK` with `is_contiguous: true`, a single primary cluster, and valid unioned GeoJSON polygon.
  - `AND` if two parcels touch only at an infinitesimal corner vertex, `is_contiguous: false` and diagonal touch is rejected.
  - `AND` if parcels have a <= 50mm digitized survey gap, the metric snap-grid bridges the gap and unions successfully.
  - `AND` if an assemblage is partially contiguous, partitions into connected component subgraphs, returning union geometries for each cluster while isolating disconnected erven.
  - `AND` if assembled parcels possess conflicting base zonings, retains sub-zoning area breakdown and attaches `SPLIT_ZONING_APPLICATION_REQUIRED`.
  - `AND` computes `internalCommonBoundaryLengthMeters` and attaches `SERVITUDE_INVESTIGATION_ADVISORY`.

### `PBI-031`: Consolidation Yield & Unutilized Bulk Delta Engine
- **Type:** `FEATURE` | **Priority:** `P2` | **Complexity:** `M` | **Wave:** `WAVE-3`
- **Parent Feature:** [`FEAT-PERM-003`](../features/permitwise/FEAT-PERM-003-development-opportunity-matrix.md) | **Prerequisite:** `PBI-030`
- **Authoritative Plan:** [`docs/plans/2026-10-31-pbi-031-consolidation-yield-delta-engine.md`](../plans/2026-10-31-pbi-031-consolidation-yield-delta-engine.md) (governed by QDR-120..125; implementation BLOCKED pending intake authorization)
- **Problem Statement:** Developers assembling parcels need to know the net increase in permissible floor space, building footprint expansion, and potential rezoning uplift resulting from formal consolidation.
- **Scope:** Multi-dimensional consolidation yield engine computing GFA bulk delta (+sqm, +%), buildable footprint expansion through internal common boundary setback elimination (DMS Item 22), and maximum dwelling unit yield under MPBL §35; dual-source built bulk headroom calculation (GIS footprint × storeys vs user override with `PROVENANCE_ESTIMATED` badge); context-aware rezoning ladder (`GR2`, `GR4`, `MU1`, `GB1`) unlocked at 1,000m² threshold; qualitative Development Charges advisory citing MPBL Item 139 with unit basis; hybrid REST endpoint `POST /api/permitwise/assembly/consolidation-yield`; and comparative telemetry UI `ConsolidationYieldCard.tsx`.
- **Acceptance Criteria:**
  - `GIVEN` a contiguous assembly of two `SR1` parcels (600m² each) consolidating into 1,200m²
  - `WHEN` yield lift is computed
  - `THEN` response outputs `individual_bulk_sum: 900m²`, `consolidated_bulk: 1,200m²`, `bulk_lift: +300m² (+33.3%)`.
  - `AND` computes buildable footprint expansion resulting from internal common boundary setback elimination.
  - `AND` computes maximum dwelling unit yield lift under MPBL §35.
  - `AND` displays potential rezoning options (`GR2`, `GR4`, `MU1`, `GB1`) unlocked by crossing the 1,000m² threshold.
  - `AND` attaches qualitative statutory Development Charges notice (`DEVELOPMENT_CHARGES_APPLICABLE`) citing MPBL Item 139 with net additional GFA basis.
  - `AND` calculates unutilized zoning headroom using dual-source estimation badged with `PROVENANCE_ESTIMATED`.

### `PBI-032`: Archival Feasibility PDF Dossier Generation
- **Type:** `FEATURE` | **Priority:** `P1` | **Complexity:** `M` | **Wave:** `WAVE-4`
- **Parent Feature:** [`FEAT-PERM-004`](../features/permitwise/FEAT-PERM-004-immutable-feasibility-dossier.md) | **Related ADR:** [`ADR-0018`](../decisions/ADR-0018-assessment-execution-orchestration.md)
- **Problem Statement:** Customers require an institutional-grade, printable due diligence dossier containing all zoning rights, departure analysis, spatial constraints, and disclaimers.
- **Scope:** Generate archival PDF dossier containing executive summary, permitted use schedule, departure risk matrix, spatial constraint map snapshot, statutory citations, and legal disclaimers.
- **Acceptance Criteria:**
  - `GIVEN` a completed feasibility assessment
  - `WHEN` export is triggered
  - `THEN` headless renderer generates a multi-page PDF compliant with WCAG AA contrast standards.
  - `AND` document contains statutory effective date, source dataset dates, and CapeWise advisory disclaimers.

### `PBI-033`: Cryptographic Feasibility Seal & Verification Endpoint
- **Type:** `SECURITY` | **Priority:** `P1` | **Complexity:** `S` | **Wave:** `WAVE-4`
- **Parent Feature:** [`FEAT-PERM-004`](../features/permitwise/FEAT-PERM-004-immutable-feasibility-dossier.md) | **Related ADR:** [`ADR-0018`](../decisions/ADR-0018-assessment-execution-orchestration.md)
- **Authoritative Plan:** [`docs/plans/2026-10-31-pbi-033-cryptographic-feasibility-seal-and-verification.md`](../plans/2026-10-31-pbi-033-cryptographic-feasibility-seal-and-verification.md) (governed by QDR-094..100; implementation BLOCKED pending intake authorization)
- **Problem Statement:** Printed or forwarded PDF reports could be tampered with or edited to misrepresent planning feasibility to banks or investors.
- **Scope:** Compute SHA-256 digest of normalized assessment payload and generated PDF bytes, embed hash and QR code in PDF footer, persist seal in Firestore `/feasibility_seals`, serve dual public verification endpoint `GET /api/reports/verify/:sealId` (metadata lookup) and `POST /api/reports/verify/:sealId/artifact` / `?artifactSha256=...` (byte verification via `ReportSealStore.verifyArtifactIntegrity()`), and render public verification client page `/verify/:sealId` (`VerifyReportPage.tsx`).
- **Acceptance Criteria:**
  - `GIVEN` a generated feasibility PDF dossier
  - `WHEN` a reviewer scans the QR code or requests `GET /api/reports/verify/:sealId`
  - `THEN` the endpoint returns `verified: true`, erf SG26 code, assessment timestamp, profile classification (`TIER_1_FACTUAL` vs `TIER_2_FEASIBILITY`), zero-PII metadata, and decoupled statutory claims (`PBI-042`).
  - `AND` when the PDF artifact bytes or `artifactSha256` parameter are submitted to verification, `verifyArtifactIntegrity()` evaluates the SHA-256 digest against `pdfBinarySha256`, returning `artifactVerified: true` or `artifactTamperDetected: true` with a detailed claims ledger.
  - `AND` if the municipal by-law scheme has been amended since the report issuance date, an `ADR-0022` regulatory scheme currency advisory notice is attached while byte integrity remains valid.
  - `AND` if the PDF payload or bytes were altered, verification fails with `tamper_detected: true`.

### `PBI-034`: Feasibility Assessment Job Queue & Status Polling
- **Type:** `ENABLER` | **Priority:** `P1` | **Complexity:** `M` | **Wave:** `WAVE-3`
- **Parent Feature:** [`FEAT-PERM-001`](../features/permitwise/FEAT-PERM-001-permit-feasibility-screener.md) | **Related ADR:** [`ADR-0018`](../decisions/ADR-0018-assessment-execution-orchestration.md)
- **Authoritative Plan:** [`docs/plans/2026-10-31-pbi-034-feasibility-assessment-job-queue.md`](../plans/2026-10-31-pbi-034-feasibility-assessment-job-queue.md) (governed by QDR-101..107; implementation BLOCKED pending intake authorization)
- **Problem Statement:** Multi-layer GIS spatial intersections (HPOZ, slope, coastal setback, zoning) take 2–6 seconds, which risks HTTP client timeouts during peak loads.
- **Scope:** Asynchronous job execution queue with job IDs, status polling endpoint (`GET /api/permitwise/jobs/:jobId`), optional HMAC-signed webhook notification for completed assessments, and client React progress card.
- **Acceptance Criteria:**
  - `GIVEN` an assessment request for a complex multi-parcel site
  - `WHEN` submitted to `POST /api/permitwise/feasibility/assess` with valid authentication
  - `THEN` returns `202 Accepted` with `job_id` and `poll_url`.
  - `AND` status updates through 5 stages (`CADASTRE_LOOKUP` -> `ZONING_RULES` -> `STATUTORY_BLOCKERS` -> `DEPARTURE_EVAL` -> `SYNTHESIS`) within 10 seconds.
  - `AND` polling `GET /api/permitwise/jobs/:jobId` by a caller from a different tenant returns `404 Not Found` (anti-enumeration defense).
  - `AND` duplicate in-flight assessment requests for identical `(tenantId, sg26, scenarioHash)` return the existing active `jobId`.

### `PBI-035`: Regulatory Scheme Amendment Detection & Reassessment Trigger
- **Type:** `FEATURE` | **Priority:** `P2` | **Complexity:** `M` | **Wave:** `WAVE-4`
- **Parent Feature:** [`FEAT-PERM-004`](../features/permitwise/FEAT-PERM-004-immutable-feasibility-dossier.md) | **Related ADR:** [`ADR-0022`](../decisions/ADR-0022-regulatory-change-and-report-validity.md)
- **Authoritative Plan:** [`docs/plans/2026-10-31-pbi-035-regulatory-scheme-amendment-detection.md`](../plans/2026-10-31-pbi-035-regulatory-scheme-amendment-detection.md) (governed by QDR-108, QDR-110; implementation BLOCKED pending intake authorization)
- **Problem Statement:** When the City of Cape Town updates the Municipal Planning By-Law or Development Management Scheme, previously purchased reports become statutorily obsolete without customer notification.
- **Scope:** Track statutory scheme version hashes in database with erf-zoning scoped rule hashing (`hash(zoneCode + parameters)` per `QDR-108`); when a by-law update is ingested, flag affected historical assessments via `GET /api/permitwise/parcels/:sg26/scheme-currency` and client `RegulatoryCurrencyAlertBanner.tsx`, while leaving unaffected erven unflagged. Support discounted superseding reassessment (`POST /api/permitwise/dossiers/:sealId/reassess`, e.g. R99 vs full R450 per `QDR-110`) creating a new immutable dossier bidirectionally linked via `supersedesSealId` and `supersededBySealId`.
- **Acceptance Criteria:**
  - `GIVEN` a new by-law version ingested into CapeWise
  - `WHEN` a user views a previously purchased dossier for an erf affected by the amendment
  - `THEN` the UI displays an advisory badge: "By-Law Updated Since Assessment (DMS 2015 Amendment v2.4)".
  - `AND` dossiers for erven whose zoning category was not modified remain in `UP_TO_DATE` status without false-positive alerts.
  - `AND` reassessing generates a fresh dossier and cryptographic seal linked to the historical baseline (`supersedesSealId`), while original historical dossier remains 100% immutable and downloadable with its original statutory date.

### `PBI-036`: PermitWise Route Authorization Parity & Fail-Closed Token Guard
- **Type:** `SECURITY` | **Priority:** `P0` | **Complexity:** `S` | **Wave:** `WAVE-3`
- **Parent Feature:** [`FEAT-PERM-002`](../features/permitwise/FEAT-PERM-002-departure-risk-engine.md) | **Governing ADR:** [`ADR-0017`](../decisions/ADR-0017-permitwise-modular-architecture.md) (**Proposed — Gate 2 Pending**) | **Enabler:** `ENAB-023`
- **Problem Statement:** `POST /api/permitwise/parcels/:sg26/departure-eval` returns a statutory departure verdict, feasibility score and hard-blocker report for any SG26 parcel to any caller, with no credential of any kind (`server.ts:7021-7026`; the handler declares `verifyToken`/`adminApp` and never references them — `DepartureDeltaService.ts:492-512`). A second latent defect sits on the sibling route: the identity chain ends in a `mock-`/`test-` bearer-prefix branch that marks a caller authenticated when no verification dependency is injected (`PermitFeasibilityService.ts:195-199`).
- **Scope:** Bring both `/api/permitwise/*` routes to the authorization parity the rest of the private API surface already holds (`ENAB-001`, `scripts/route-auth-parity.test.ts`), preserving the deliberate guest tiering on the GET route while requiring authentication for the departure evaluation. Remove the fail-open branch so that absent dependencies deny rather than admit.
- **Acceptance Criteria:**
  - `GIVEN` a request with no `Authorization` header
  - `WHEN` posted to `POST /api/permitwise/parcels/:sg26/departure-eval`
  - `THEN` the server returns `401` with the structured error contract (`code: 'UNAUTHENTICATED'`) and computes no verdict.
  - `AND` a request bearing a token that fails verification returns `401`, never a score.
  - `AND` no code path in either handler can set `isAuthenticated` from a token *prefix* — asserted by executing the handler with an empty dependency set and observing a denial (a source-text search is **not** acceptance).
  - `AND` the guest path of the GET route still returns the capped three-use payload, unchanged.
- **Out of Scope Here:** tenant-scoped authorization (`ADR-0020` RLS) and persistence (`PW-08`) — those need `ENAB-020`/`ENAB-019` and a schema migration decision. Verdict computation stays server-side per `ADR-0017`.
- **Evidence:** `PW-01`, `PW-02`, `RISK-011`, `CONFLICT-018`, `SRC-041`, `SRC-042`.

### `PBI-037`: PermitWise Test Executability & Behaviour-Assertion Conversion
- **Type:** `ENABLER` | **Priority:** `P0` | **Complexity:** `S` | **Wave:** `WAVE-3`
- **Parent Features:** [`FEAT-PERM-001`](../features/permitwise/FEAT-PERM-001-permit-feasibility-screener.md), [`FEAT-PERM-002`](../features/permitwise/FEAT-PERM-002-departure-risk-engine.md) | **Enabler:** `ENAB-024` (extends `ENAB-008`)
- **Problem Statement:** `scripts/pbi026.permit_rights_matrix.test.ts` (13 declared tests) and `scripts/pbi027.departure_delta.test.ts` (8 declared tests) are executed by **no wired command**: `npm run test:quality` runs only `src/services/planning/capewise-quality.regression.test.ts` (`package.json:15`), and no CI workflow references either file. Four of the 21 tests are `fs.readFileSync` assertions that a source file contains a string (`pbi026:241,:254,:275`; `pbi027:289`) — they prove text exists, not that behaviour holds. The completion cells in `15-NEXT-WORK-QUEUE.md:108-109` therefore rest on an unexecuted measurement.
- **Scope:** Make both suites run inside the existing quality gate and CI, and replace the text-presence assertions with behavioural ones (invoke the handler and assert the response contract, rather than grep `server.ts`). Register the suites so a future agent cannot again report a count from a command that never ran them.
- **Acceptance Criteria:**
  - `GIVEN` a clean checkout at any revision
  - `WHEN` `npm run test:quality` executes
  - `THEN` both permitwise suites run and their pass/fail totals are emitted by that command.
  - `AND` CI fails when either suite fails.
  - `AND` zero assertions in either suite read a source file as text in place of calling the code under test.
  - `AND` the queue's completion cell cites the wired command that produced the number.
- **Note:** until this closes, every "N/N tests passing" claim about PermitWise in this repository is **unverified measurement**, not a result (`AGENTS.md` §18.6).
- **Evidence:** `PW-09`, `RISK-012`, `SRC-043`.

### `PBI-038`: Automated Consent Use & Rezoning Prerequisite Engine (re-minted)
- **Type:** `FEATURE` | **Priority:** `P1` | **Complexity:** `M` | **Wave:** `WAVE-3`
- **Parent Feature:** [`FEAT-PERM-001`](../features/permitwise/FEAT-PERM-001-permit-feasibility-screener.md) | **Prerequisites:** `PBI-026`, `PBI-036`, `PBI-037`, `RES-022`
- **Provenance:** this is the specification that occupied the `PBI-027` label in `05` §4 before commit `5eab8fc` delivered the departure calculator under that number. Per `CONFLICT-017`/`DEC-016` the text is preserved here unchanged rather than deleted, so the un-built requirement survives the numbering correction.
- **Problem Statement:** Prospective buyers cannot immediately see what statutory municipal application type (Section 42(a) Rezoning vs Section 42(i) Consent Use) is mandatory for their intended concept.
- **Scope:** Match a proposed concept land use against the parcel's zoning rights server-side and determine whether it requires a Section 42(a) rezoning application, Section 42(i) consent use, or Section 42(b) permanent departure, returning the statutory submission checklist.
- **Acceptance Criteria (as originally written):**
  - `GIVEN` an erf zoned `SR1` and user intent "Guest House (6 rooms)"
  - `WHEN` processed by the prerequisite engine
  - `THEN` classification returns `CONSENT_USE_REQUIRED` citing MPBL Section 42(i) and DMS Chapter 5.
  - `AND` the required statutory submission documentation checklist is included in the response.
- **Partial Coverage Already Present (2026-10-14):** `matchLandUseIntent` (`dms2015RulesMatrix.ts:842-910`) returns `PRIMARY_RIGHT` / `CONSENT_REQUIRED` / `REZONING_REQUIRED` for an intent string, but it runs **in the browser** (`PermitRightsMatrixView.tsx:95`), returns no checklist, and is not reachable from any route. The remaining work is therefore server-side placement, the checklist payload, and §42(b) discrimination — not a from-scratch classifier.

---

## Solar & Storage Rows — `FEAT-SOL-001` (2026-10-27)

Ten rows: five prerequisites that already touch shared infrastructure, then five delivery phases. All are
`unscored` on purpose — the 12-dimension model in §1 cannot be populated from a Tier 5 seed pack
(`SRC-064`), and inventing values would repeat the failure mode `SPEC-UPDATE-017` corrected. Full
rationale, decision register and acceptance gates live in
[the plan](../plans/2026-10-27-feat-sol-001-solar-storage-intelligence.md); this section states only the
dispatch boundary.

### `PBI-041`: Machine-Enforced Dataset Licence Gate
- **Type:** `ENABLER` | **Priority:** `P0` | **Complexity:** `L` | **Wave:** unassigned — prerequisite
- **Parent Feature:** [`FEAT-SOL-001`](../features/solar/FEAT-SOL-001-solar-storage-intelligence.md) | **Governing ADR:** [`ADR-0027`](../decisions/ADR-0027-solar-storage-architecture.md) (**Proposed**)
- **Problem Statement:** A dataset with an unresolved commercial-rights status can reach a report, a tile or an export today, because the only licensing control is a non-gating `manual` line in `scripts/quality/compliance-check.sh:178`. The solar pack declares six datasets and a licence for each; none of those declarations has been independently verified.
- **Scope:** Make the `docs/planning/08-*` registry machine-readable, enforce it in `scripts/quality/` and CI, and retro-fit the existing Google Solar integration into it. A layer whose status is `UNKNOWN`, `NONCOMMERCIAL_ONLY`, `RESTRICTED` or past its review date cannot reach a commercial output.
- **Acceptance Criteria:**
  - `GIVEN` a registered dataset with status `RESTRICTED`
  - `WHEN` a commercial report payload is assembled
  - `THEN` the build fails and names the dataset and its registry row.
  - `AND` the gate has been observed failing on a deliberately unlicensed fixture before it is treated as working (`AGENTS.md` §18.10 positive-control rule).
  - `AND` Google Solar carries a `DATA-*` row and is excluded from any open-data-only claim.
- **Out of Scope Here:** legal review of the licences themselves; promoting the pack's claims to verified findings.
- **Evidence:** `SRC-064`, `DATA-013`..`018`, `RISK-` entries raised with the plan.

### `PBI-042`: Report Seal Engine — Hash Bytes, Not Payload
- **Type:** `SECURITY` | **Priority:** `P0` | **Complexity:** `M` | **Wave:** unassigned — prerequisite
- **Parent Feature:** [`FEAT-REP-002`](../features/reports-evidence/FEAT-REP-002-cryptographic-report-sealing.md) (for `FEAT-SOL-001`) | **Governing ADR:** `ADR-0027` A7
- **Problem Statement:** `ReportSealEngine` verifies a payload object, not the bytes it claims to cover (`ReportSealEngine.ts:17,31,42`). Sealing a solar evidence manifest through this engine would assert integrity the artifact does not have.
- **Scope:** Make verification cover the stored source snapshot bytes plus the manifest, keep ledger identity outside the process-local `Map`, and confirm existing dossier seals still resolve or are explicitly superseded.
- **Acceptance Criteria:**
  - `GIVEN` a sealed manifest whose source snapshot was edited byte-wise
  - `WHEN` the seal is verified
  - `THEN` verification fails and names the mismatching artifact.
  - `AND` an untouched artifact still verifies.
  - `AND` the check has been observed failing at least once (positive control).
- **Out of Scope Here:** sealing economic outputs — the owner decision seals evidence only.
- **Evidence:** `PBI-006`, `PBI-033`, `ADR-0027` A7.

### `PBI-043`: Isolated `energy` Schema and Migrations
- **Type:** `ENABLER` | **Priority:** `P1` | **Complexity:** `M` | **Wave:** unassigned — prerequisite
- **Parent Feature:** `FEAT-SOL-001` | **Governing ADR:** `ADR-0027` A4
- **Problem Statement:** Assessment, scenario, tariff-version and evidence tables have no home. The repository already carries two parallel database conventions (Drizzle and raw PostGIS SQL) that never meet; putting energy tables into either widens the blast radius.
- **Scope:** Add an additive `energy` schema with its own migrations, covering site, roof capture, assessment, scenario, tariff version and evidence manifest records.
- **Acceptance Criteria:**
  - `GIVEN` a fresh database
  - `WHEN` the energy migrations run
  - `THEN` the schema is created and no existing table is altered or dropped.
  - `AND` the migration is reversible without data loss on a scratch database.
  - `AND` an anonymous assessment is session-scoped and carries no tenant until claimed.
- **Evidence:** `ADR-0027` A4, plan D-33.

### `PBI-044`: `TariffEstimator` Canonical-Rate Correction
- **Type:** `COMPLIANCE` | **Priority:** `P0` | **Complexity:** `S` | **Wave:** unassigned — prerequisite
- **Parent Feature:** [`FEAT-VAL-001`](../features/valuation/FEAT-VAL-001-statutory-rates-objection-pack.md) (for `FEAT-SOL-001`)
- **Problem Statement:** `src/components/property/TariffEstimator.tsx:48-51` hardcodes `0.006843` and a R450 000 rebate against the canonical `0.0063` / R300 000 in `SpatialComputationService.ts:190-191,314-316`. It is also the only place electricity c/kWh appears (`:69-73`, FY2024/25), so a solar tariff engine would inherit a stale, non-canonical base.
- **Scope:** Route property rates through `coctFY2025()` and move electricity figures out of the component into a dated tariff source. Add the VAT reconciliation display rule (D-25) to the shared tariff surface, not to the component.
- **Acceptance Criteria:**
  - `GIVEN` a property valuation of R1 000 000
  - `WHEN` the estimator renders
  - `THEN` the monthly property rates equal the `coctFY2025()` result exactly.
  - `AND` zero rate constants remain in the component.
  - `AND` a published incl-VAT figure that does not equal `ex-VAT × 1.15` is displayed with the discrepancy flagged, never silently corrected.
- **Evidence:** `PBI-003`, plan §3, `AGENTS.md` §5.

### `PBI-045`: Solar Integration Hygiene Batch
- **Type:** `SECURITY` | **Priority:** `P1` | **Complexity:** `S` | **Wave:** unassigned — prerequisite
- **Parent Feature:** `FEAT-SOL-001`
- **Problem Statement:** *Corrected 2026-10-29 against source; three of the four originally recorded claims did not survive inspection — see the plan's §B for the falsification of each.* Five defects sit in the same files the feature must touch. **(1) Three Google env names serve one provider:** `GOOGLE_MAPS_PLATFORM_KEY` (17 Maps routes, `server.ts:4561` solar), `GOOGLE_MAPS_PLATFORM_KEY || GOOGLE_MAPS_API_KEY` (`server.ts:4437-4438`), and `GOOGLE_SOLAR_API_KEY` (`server.ts:1735`) as the sole reader of the third name — so a deployment configured the documented way leaves the `/api/gemini` environmental block permanently `unavailable` (`server.ts:1757`). **(2) The two solar call sites diverge** on `requiredQuality` (`HIGH` at `:4602` vs `LOW` at `:1737`) and on caching (route caches 30 d; inline path does not), returning different panel counts for one erf. **(3) Expired Solar Data is never deleted:** `server.ts:4589-4597` only overwrites on refetch, while Service Specific Terms §20.2 requires deletion after 30 consecutive calendar days. **(4) `envSolar` emits Tier-1 evidence for a lookup it never performs** (`src/agent-core/tools/envSolar.ts:65-87`, static note at `:74`, `tier: 1` at `:83`) — a D9 violation and the most serious item here. **(5) `SolarPotentialPanel.tsx:164` badges `Tier-1 · Google Maps API`** — wrong product (Solar API, not the Maps JavaScript API) and internal evidence-tier vocabulary in user-reachable text (`AGENTS.md` §18.10); the same leak appears at `:116` and `:140`.
- **Scope:** One resolved credential name (legacy name tolerated with a deprecation warning, not deleted in this batch), one shared URL builder so both solar call sites agree on quality, delete-on-read of expired cache records with the 30-day bound cited to the operative clause, `envSolar` returning an explicit `not-executed` status without a tier-1 evidence item, and the panel badge naming Google Solar in all three states. The `solar.googleapis.com` egress declaration at `envSolar.ts:64` is **correct and unchanged** — direct server-side egress is deliberately absent from the `/api/proxy` allowlist.
- **Acceptance Criteria:**
  - `GIVEN` a deployment that sets only `GOOGLE_MAPS_PLATFORM_KEY`
  - `WHEN` any solar consumer resolves a credential
  - `THEN` it resolves the same key, and a legacy `GOOGLE_SOLAR_API_KEY` is accepted only with a logged deprecation.
  - `AND` both solar call sites request the same `requiredQuality` and share one URL builder.
  - `AND` an expired cache record is deleted on read, at an exact 30-day boundary, citing Service Specific Terms §20.2 in the implementing comment.
  - `AND` `envSolar` returns no evidence item with `tier >= 1`, while still rejecting Null-Island and out-of-range input.
  - `AND` no rendered panel text contains `Tier-0`, `Tier-1`, or `Google Maps API`.
- **Evidence:** [TDD plan](../plans/2026-10-29-pbi-045-solar-integration-hygiene.md), `IMPLEMENTATION_VERIFICATION_MATRIX.md:54` (egress row: already `RESOLVED (documentation) 2026-10-28`), `AGENTS.md` §13/§18.10, Google Maps Platform Service Specific Terms §20.2.
- **Implementation status:** `CURRENT` (2026-10-29, working tree, uncommitted). `scripts/pbi045.solarHygiene.test.ts` 30/30; `test-phase3.ts` 25/25; `poc6-demo` PASS; `tsc`, `eslint`, `test:quality` 134/134, `docs:links`, `docs:mermaid`, `governance:gate` all PASS. Plan §H records the implementation, the two plan-time designs that changed, and the residual risks (§E `R-1`, `R-3`..`R-5`) that remain open — notably `GOOGLE_SOLAR_API_KEY` is tolerated as a deprecated fallback, not removed.

### `PBI-046`: `/app/solar` Site Shell, Roof Capture and Per-Site CRS
- **Type:** `FEATURE` | **Priority:** `P1` | **Complexity:** `L` | **Wave:** unassigned — plan S1
- **Parent Feature:** `FEAT-SOL-001` | **Prerequisites:** `PBI-041`..`045`
- **Problem Statement:** No solar route exists; the capability is a 400 px drawer that cannot host a roof editor.
- **Scope:** Dedicated route, site creation, roof polygon editor with `USER_AUTHORED` provenance, per-site UTM zone selection with EPSG:32734 validated for Cape Town, desktop-editing/mobile-read-only states, and tenancy boundaries from plan D-33/D-34.
- **Acceptance Criteria:**
  - `GIVEN` a user drawing a roof on a Cape Town parcel
  - `WHEN` the polygon is saved
  - `THEN` the area is accurate in the selected projected CRS and the record carries `USER_AUTHORED`.
  - `AND` retrieving that site by UUID as a different tenant fails.
  - `AND` a mobile viewport renders results read-only with an explicit state, not a broken editor.
- **Out of Scope Here:** any yield, tariff or financial figure.
- **Evidence:** Plan §5 S1, §7.

### `PBI-047`: PVGIS TMY Adapter, Parameter-Hash Cache and Model Oracles
- **Type:** `FEATURE` | **Priority:** `P1` | **Complexity:** `L` | **Wave:** unassigned — plan S2
- **Parent Feature:** `FEAT-SOL-001` | **Prerequisites:** `PBI-046` | **Governing ADR:** `ADR-0027` A2/A3
- **Problem Statement:** The provider contract is unproven and has broken twice in three months; `solarSimulationService` is orphaned and untrusted.
- **Scope:** GET-only TMY adapter, cache keyed on a hash of every modelling parameter, last-known-good with a visible calculated-on date, and the two oracles: NOAA SPA published vectors plus solstice check for astronomy, PVGIS golden files for yield.
- **Acceptance Criteria:**
  - `GIVEN` a provider outage after a successful call
  - `WHEN` the same assessment is re-run
  - `THEN` the cached result is served with its original calculated-on date and a retry action, and no yield is invented.
  - `AND` changing kWp alone produces a different cache entry.
  - `AND` the astronomy core reproduces the published SPA vectors within the stated tolerance, including azimuth normalisation.
  - `AND` the three golden files reproduce within the stated per-month tolerance.
- **Evidence:** Plan D-16..D-21, §8 open items 1.

### `PBI-048`: Dispatch Engine, Tariff Plan Store and Two-Branch Comparison
- **Type:** `FEATURE` | **Priority:** `P1` | **Complexity:** `L` | **Wave:** unassigned — plan S3
- **Parent Feature:** `FEAT-SOL-001` | **Prerequisites:** `PBI-047`, measured compute benchmark | **Governing ADR:** `ADR-0027` A5
- **Problem Statement:** Battery arbitrage cannot be modelled from a TMY, and a single Express event loop cannot absorb 72 simulation cells per request.
- **Scope:** Interval dispatch over real consecutive calendar years, tariff plan store, CoCT and Eskom branches computed together with neither marked applicable, causal and perfect-foresight modes, `worker_threads` pool with a cancellable timeout.
- **Acceptance Criteria:**
  - `GIVEN` an unknown distributor
  - `WHEN` the comparison renders
  - `THEN` both branches are present and neither is presented as applicable.
  - `AND` per-interval energy conservation holds and state of charge never leaves its window.
  - `AND` export revenue is zero unless export is affirmatively approved.
  - `AND` a fixed-seed run is bit-identical across repeats.
  - `AND` the compute benchmark is a measured number, not the §6.3 estimate.
- **Evidence:** Plan D-22..D-25, D-35, §6.3.
- **Implementation status:** `CURRENT` (2026-11-03, verified locally). `scripts/pbi048.solarDispatch.test.ts` 10/10 PASS; `test:quality` 326/326 PASS; `test:all` PASS; `tsc` 0 errors; `eslint` 0 errors; `governance:gate` PASS; `security:gate` PASS; [TDD plan](../plans/2026-11-03-pbi-048-solar-dispatch-engine.md). Canonical `TariffPlanStore`, `SolarDispatchEngine`, `TwoBranchComparisonService`, and Express endpoints `/api/solar/tariffs/plans` & `/api/solar/dispatch/compare` delivered.

### `PBI-049`: Load Import (Derived Intervals Only) and Financing Model
- **Type:** `FEATURE` | **Priority:** `P1` | **Complexity:** `M` | **Wave:** unassigned — plan S4
- **Parent Feature:** `FEAT-SOL-001` | **Prerequisites:** `PBI-048`
- **Problem Statement:** Consumption data is the most sensitive input the feature touches and there is no parser or validation contract for it.
- **Scope:** Parse an uploaded interval series into derived intervals and discard the raw file, reject malformed/duplicate/overlapping/wrong-timezone inputs with actionable messages, then simple payback, NPV with a replacement schedule, IRR and sensitivity.
- **Acceptance Criteria:**
  - `GIVEN` an uploaded CSV with overlapping intervals
  - `WHEN` the import runs
  - `THEN` it is rejected with a message naming the offending rows.
  - `AND` no raw CSV bytes are persisted anywhere.
  - `AND` every financial output carries its assumptions and a provenance label.
- **Evidence:** Plan D-12, D-26, [TDD plan](../plans/2026-11-03-pbi-049-load-import-and-financing-model.md).
- **Implementation status:** `CURRENT` (2026-11-03, verified locally). `scripts/pbi049.solarFinancing.test.ts` 12/12 PASS; `test:quality` 338/338 PASS; `test:all` PASS; `tsc` 0 errors; `eslint` 0 errors; `governance:gate` PASS; `security:gate` PASS; [TDD plan](../plans/2026-11-03-pbi-049-load-import-and-financing-model.md). Canonical `LoadImportService`, `SolarFinancingEngine`, and Express endpoints `/api/solar/load/parse` & `/api/solar/financing/calculate` delivered.

### `PBI-050`: Evidence Manifest, Sealed Screening Report and Three-Property Pilot
- **Type:** `FEATURE` | **Priority:** `P1` | **Complexity:** `L` | **Wave:** unassigned — plan S5–S6
- **Parent Feature:** `FEAT-SOL-001` | **Prerequisites:** `PBI-042`, `PBI-049`, three pilot consents
- **Problem Statement:** A report is only worth paying for if its provenance survives scrutiny, and the routing logic is unproven across the hard distributor and overlay cases.
- **Scope:** `PROPOSED` permissions checklist with official links, sealed evidence manifest, free plain report and paid sealed report gated on entitlement, rate limits and a daily provider budget, staleness monitor, and the three-property pilot (City-supplied, Eskom-direct, heritage overlay).
- **Acceptance Criteria:**
  - `GIVEN` a report whose material source is unresolved
  - `WHEN` generation is requested
  - `THEN` it fails closed and names the unresolved source.
  - `AND` a report regenerated from stored inputs and versions is bit-identical.
  - `AND` the Eskom pilot property never receives City tariff values.
  - `AND` the panel heuristic appears in no artifact.
  - `AND` regulatory output is labelled `PROPOSED` with official links and contains no determination.
- **Evidence:** `ADR-0027` A6/A7, plan §7, `D-06`, [TDD plan](../plans/2026-11-03-pbi-050-evidence-manifest-and-sealed-screening-report.md).

### `PBI-051`: Serverless Cadastral Vector Tiles (PMTiles)
- **Type:** `ENABLER` | **Priority:** `P0` | **Complexity:** `M` | **Wave:** unassigned — Wave 4
- **Parent Feature:** `FEAT-SPAT-003` | **Prerequisites:** CoCT Cadastre Ingestion | **Governing ADR:** `ADR-0028` D1
- **Problem Statement:** Live PostGIS MVT generation across 850k+ parcels exhausts database connection pools during map pan/zoom operations.
- **Scope:** Convert City of Cape Town cadastre to single `.pmtiles` archive on Azure Blob, wire client HTTP Range request reader in MapLibre GL.
- **Acceptance Criteria:** Client renders vector tiles via Azure Blob range requests with zero PostGIS query load and `< 50ms` average response time.
- **Evidence:** [Research catalog](research/open-source-tool-catalog.md), `ADR-0028`, [implementation backlog](../plans/migration/implementation-backlog.md).

### `PBI-052`: Wildfire Exposure & Fynbos WUI Screener
- **Type:** `FEATURE` | **Priority:** `P1` | **Complexity:** `M` | **Wave:** unassigned — Wave 4
- **Parent Feature:** `FEAT-ENV-001` | **Prerequisites:** none for the landed service — the earlier `PBI-051` label was stale (no PMTiles dependency)
- **Problem Statement:** Properties on Table Mountain and Cape Peninsula slopes face severe unquantified wildfire risk along the Urban-Wildland Interface (WUI).
- **Scope:** NASA FIRMS NRT active fire feed ingestion, geodesic buffer calculations to Fynbos biomes, Sentinel-2 NBR burn scar severity scoring.
- **Acceptance Criteria:** Parcel environmental due diligence returns 0-100 wildfire risk score and active thermal anomalies within 10km within preceding 72 hours.
- **Evidence:** [Feature spec](../plans/features/environmental-intelligence.md), [research](research/earth-observation-research.md).
- **Status (2026-11-06):** bounded core landed on master (`fa48a423`); owner plan [`2026-11-06-pbi-052-wildfire-exposure-fynbos-wui-screener-tdd-plan.md`](../plans/2026-11-06-pbi-052-wildfire-exposure-fynbos-wui-screener-tdd-plan.md) governs the residual owner-gated scope.

### `PBI-053`: 15-Minute City & Transit Accessibility Engine
- **Type:** `FEATURE` | **Priority:** `P1` | **Complexity:** `M` | **Wave:** unassigned — Wave 4
- **Parent Feature:** `FEAT-URB-001` | **Prerequisites:** pgRouting (not `PBI-051` — no PMTiles dependency; pgRouting is provisioned nowhere in the repo)
- **Problem Statement:** Property investors lack multi-modal travel time isochrones (walking, cycling, transit) to MyCiTi stops, schools, and civic amenities.
- **Scope:** Deploy pgRouting topology graph, calculate 5/10/15-minute isochrones, count intersected amenities.
- **Acceptance Criteria:** Sub-250ms isochrone polygon generation emitted as EPSG:4326 GeoJSON contours with amenity scorecards.
- **Evidence:** [Feature spec](../plans/features/property-and-urban-intelligence.md), [research](research/open-source-tool-catalog.md).
- **Status (2026-11-06):** bounded core landed on master (`fa48a423`); `<250ms` acceptance unprovable until pgRouting is provisioned (owner decision).

### `PBI-054`: Sentinel-2 STAC Raster & Dynamic NDVI Engine
- **Type:** `FEATURE` | **Priority:** `P1` | **Complexity:** `M` | **Wave:** unassigned — Wave 4
- **Parent Feature:** `FEAT-EO-001` | **Prerequisites:** TiTiler (not `PBI-051` — no PMTiles dependency; no TiTiler host is configured)
- **Problem Statement:** Historical and current satellite vegetation health and urban heat island overlays require expensive local raster storage.
- **Scope:** Microsoft Planetary Computer STAC query integration, TiTiler on-the-fly band math proxy (`/api/raster/stac/*`), MapLibre dynamic tile layer.
- **Acceptance Criteria:** Dynamic Sentinel-2 NDVI and Landsat LST tiles render in MapLibre GL with `< 250ms` cached tile latency.
- **Evidence:** [Feature spec](../plans/features/earth-observation-integration.md), `ADR-0028`.
- **Status (2026-11-06):** bounded core landed on master (`fa48a423`); TiTiler provisioning and the canonical-owner decision vs `stacSentinelNdvi` are owner-gated.

### `PBI-055`: Real-Time Urban Incident & Alert Rail
- **Type:** `FEATURE` | **Priority:** `P1` | **Complexity:** `M` | **Wave:** unassigned — Wave 4
- **Parent Feature:** `FEAT-INTEL-001` | **Prerequisites:** `PBI-052`, `PBI-054`
- **Problem Statement:** Property owners and due diligence analysts lack real-time situational awareness of municipal service disruptions (water pipe bursts, feeder outages, strike actions).
- **Scope:** Multi-feed municipal alert ingestion, temporal decay clustering, Server-Sent Events (SSE) streaming rail.
- **Acceptance Criteria:** Active municipal alerts stream to client with `< 2000ms` latency and decay automatically upon resolution.
- **Evidence:** [Feature spec](../plans/features/geoint-intelligence-module.md), [research](research/geoint-osint-comparison.md).

### `PBI-056`: CesiumJS 3D Digital Twin & Shadow Massing Simulator
- **Type:** `FEATURE` | **Priority:** `P1` | **Complexity:** `L` | **Wave:** unassigned — Wave 4
- **Parent Feature:** `FEAT-3D-001` | **Prerequisites:** `PBI-051` | **Governing ADR:** `ADR-0028` D4
- **Problem Statement:** 2.5D building extrusions cannot project true solar azimuth shadows across mountainous Cape Town topography for Section 42(b) DMS departure hearings.
- **Scope:** CesiumJS 3D viewport, Copernicus DEM terrain integration, OGC 3D Tiles, astronomical shadow caster.
- **Acceptance Criteria:** High-fidelity 3D massing and shadow projection rendered in isolated lazy-loaded route.
- **Evidence:** `ADR-0028`, [tool catalog](research/open-source-tool-catalog.md).

### `PBI-057`: Martin Dynamic PostGIS Opportunity MVT Server
- **Type:** `ENABLER` | **Priority:** `P2` | **Complexity:** `M` | **Wave:** unassigned — Wave 4
- **Parent Feature:** `FEAT-SPAT-004` | **Prerequisites:** `PBI-051` | **Governing ADR:** `ADR-0028` D2
- **Problem Statement:** Dynamic spatial filter queries on zoning, height, and valuation need high-throughput vector tile streaming.
- **Scope:** Deploy Martin Rust tile server connected to PostGIS spatial indexes, configure parameterized MVT routes.
- **Acceptance Criteria:** Dynamic parcel search queries stream as `.pbf` tiles with `< 30ms` latency.
- **Evidence:** `ADR-0028`, [tool catalog](research/open-source-tool-catalog.md).

### `PBI-058`: QField Mobile Field Inspection Ingestion API
- **Type:** `FEATURE` | **Priority:** `P2` | **Complexity:** `M` | **Wave:** unassigned — Wave 4
- **Parent Feature:** `FEAT-FIELD-001` | **Prerequisites:** `PBI-055`
- **Problem Statement:** On-site inspection observations and structural condition photos cannot be ingested directly into property dossiers.
- **Scope:** GeoJSON survey ingestion API, SHA-256 photo hash verification, private workspace attachment.
- **Acceptance Criteria:** Field survey packages sync to property feasibility dossiers with verified cryptographic digests.
- **Evidence:** [Integration patterns](../architecture/integration-patterns.md), [tool catalog](research/open-source-tool-catalog.md).

### `PBI-059`: GISCARTA External Tile Provider Bridge
- **Type:** `FEATURE` | **Priority:** `P2` | **Complexity:** `S` | **Wave:** unassigned — Wave 4
- **Parent Feature:** `FEAT-GIS-001` | **Prerequisites:** `PBI-051` | **Governing ADR:** `ADR-0029`
- **Problem Statement:** Planning consultants need to import bespoke QGIS spatial layers into CapeWise workspaces without data leakage.
- **Scope:** Read-only WMS/XYZ layer registration schema, scoped token proxying, error fallback handler.
- **Acceptance Criteria:** External GISCARTA layers render in MapLibre with zero customer PII transmitted and resilient error recovery.
- **Evidence:** `ADR-0029`, [integration patterns](../architecture/integration-patterns.md).

### `PBI-060`: Geospatial Intelligence Production Hardening
- **Type:** `QUALITY` | **Priority:** `P1` | **Complexity:** `M` | **Wave:** unassigned — Wave 4
- **Parent Feature:** `FEAT-PLAT-001` | **Prerequisites:** `PBI-051`..`059`
- **Problem Statement:** Multi-module integration requires end-to-end regression validation, POPIA security auditing, and quality gate certification.
- **Scope:** Automated CI regression test suites, load testing, security and governance scans across PBIs 051-060.
- **Acceptance Criteria:** 100% gate pass rate across `tsc`, `eslint`, `test:quality`, `security:scan`, and `governance:gate`.
- **Evidence:** [Acceptance criteria](../plans/migration/acceptance-criteria.md), [risk register](../plans/migration/risk-register.md).

---

## Portfolio reconciliation — 2026-10-15

The actual six-round interview (QDR-026–049) and exact Markdown authorization (QDR-050) govern this amendment. [FEAT-COMM-002](../features/commercial/FEAT-COMM-002-pay-per-export-checkout.md) owns the R200 **total payable** standard agent planning/source brief; [conditional plan](../plans/2026-10-15-first-r200-customer-wedge-and-open-mcp-plan.md) is preparation-only. No current rates estimate, statutory clearance, certified valuation, mandatory MCP/AI, automatic subscription or public cryptographic promise. P0 trust/security retains precedence. [Document 15](15-NEXT-WORK-QUEUE.md) remains dispatch authority; documentation approval does not grant implementation or charging authority.

### PBI-039 — R200 concierge source-brief hypothesis; buyer to be discovered

- **Type:** strengthen-current / research-validation. **Parent:** FEAT-COMM-002 with FEAT-REP-001; `PBI-R200` historical alias only.
- **Priority:** P1 commercial experiment by owner intent, **unscored** pending evidence; an explicit exception to score-band assignment, not fabricated 12-dimension values. P0 trust/security remains mandatory.
- **Status:** PLANNED product intent; preparation/operating gates open, implementation BLOCKED. **Wave:** conditional WAVE-0.5 experiment; no fixed date. **Effort:** concierge work measured per order; application automation not estimated before sample/bottleneck evidence. **Owner:** founder/product, platform only after separate engineering scope.
- **Buyer:** Independent estate agents preparing a listing or mandate and registered planners/small planning consultancies are research candidates under QDR-060; choose a first buyer only after discovery. Neither is selected now. Selection is not demand evidence: ASM-002/RES-011 stay UNVALIDATED; alternatives and reachable prospects still require validation.
- **Dependencies:** COMM-002 R200-AC-01–09, DATA-001/002/003 exact item/map reuse and dates, RES-001/005/011/013/027/028, review/delivery/refund/capacity, plus separate operating/payment authorization. MCP/REP-002 integrity automation and subscriptions are not pilot prerequisites.
- **Acceptance:** eligibility before payment; defensible identity, source-linked map/extent and useful dated municipal fact; actual founder release hold; private PDF and accessible text, report/version ID/source appendix; no current rates/clearance/certified valuation; refund if paid minimum cannot be met; legitimate paid delivered order + feedback + actual cash/time record. Full adverse cases in COMM-002.
- **Disproof / stop:** weak usefulness or willingness to pay, unavailable/restricted minimum evidence, unsustainable manual effort/rework or inadequate QA. Do not automate away a failed offer.
- **Continuation gate:** QDR-052/053 require three genuine paid-and-delivered orders plus twelve logged conversations before new wedge features, expanded specifications or automation. This is not proof of repeat demand or profitability.
- **Expansion:** PBI-021/022/024 existing repeat-work owners, saved-property owner CW-PAR-005; client-handoff requirements proposed in their scope after repeat demand. No new feature namespace created.

Existing PBI-004/005/006/007/012 implementation scores and counts are dated ledger evidence. Current mounted/source gaps in Document 02 qualify their maturity; “CURRENT” history is not release proof. PBI-028 remains scenario-only PARTIAL/BLOCKED; its priority-score/weight disagreements require a distinct decision. Scoring is a comparative estimate with uncertainty and dependency overrides, not an objective measurement; do not sum missing dimensions or convert imported 100-point scores.

*End of Document 05 — Product Backlog*
