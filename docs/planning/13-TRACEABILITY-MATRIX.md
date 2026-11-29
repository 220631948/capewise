<!--
FILE: docs/planning/13-TRACEABILITY-MATRIX.md
PURPOSE: Comprehensive end-to-end traceability matrix linking strategic goals, PRD requirements, technical requirements, application flows, features, PBIs, enablers, and delivery waves, plus the commercial-import crosswalk (Task #27).
LAST-VERIFIED: 2026-10-31 (§14 unrecovered-work register and recovered `PBI-016` owner decisions; §12–§13 same-day passes preserved; historical portfolio counts and delivery rows not reverified)
AUTHORITY: High (Requirements Traceability & Governance)
CHANGE NOTES:
  - 2026-10-31 (`SPEC-UPDATE-071`): added §14 recording seven work streams that exist outside any trunk-reachable commit (three untracked plans in a disposable worktree, this unit's uncommitted docs, the concurrent agent's local-only commit plus live dirty files, seven stashes, backup and redundant branches), and the recovery of four `PBI-016` owner interview decisions that **no tracked document contains** — lost when the canonical plan was restructured. Documents that RESUME MODE's prescribed `ACTIVE_TASK.md`/`TASK_LEDGER.md` inputs do not exist. Nothing deleted or moved; no status, wave, or ownership edge changed.
  - 2026-10-31 (SPEC-UPDATE-069 pass): added §12 tracing six record-integrity corrections — `CONFLICT-025` (the unresolved `PERF-005` attempt-budget contradiction, registered without an adopted side, §1.A left with no dispatchable row), the ≥89 criterion's non-measurability on this host, `PBI-015`'s duplicated §1.B/§1.C membership, the stale `PBI-028` "48" score claim, the newly opened `RES-007` research record, and the appended evidence correction to concurrently authored `SPEC-UPDATE-067`. Recorded but deliberately did not resolve the two competing `docs/planning/` feature-spec drafts. No capability status, queue membership, blocker state, or ADR disposition changed.
  - 2026-10-31: Linked the selected PBI-015/028/013 planning batch, existing owner-plan recovery references and scenario-only acceptance gaps. No capability status or queue membership changed.
  - 2026-10-28: Qualified PBI-028 scenario-only trace and unresolved parking/source acceptance.
  - 2026-10-27 (FEAT-SOL-001): registered `FEAT-SOL-001` (Solar & Storage) as the 29th canonical owner and 15th domain, mapped `CW-ENV-005` to `FEAT-SPAT-002`, and corrected the §9 rule line, which still read "27 canonical feature owners" and "62 product capabilities" after the 2026-10-19 pass updated only the heading. Capability counts re-derived from `docs/product/feature-registry.md`: 59 `CW-*`, plus 27 `CAP-*` from Document 02.
  - 2026-10-19 (Wave 1 Reconciliation): Updated Section 9 to 28 canonical owners, recording de-duplicated FEAT-COLL-002, and synchronized Dual-Tier R199/R450 commercial wedge acceptance criteria.
  - 2026-10-16 (Batch 1 Reconciliation): Added §9 Canonical Feature Ownership & Complete Portfolio Traceability (100% Accounting) mapping all 62 capabilities (CW-* / CAP-*) and 24 enablers (ENAB-*) into 27 canonical feature owners across 13 domains.
  - 2026-10-16 (QDR-058): Resolved buyer conflict; corrected source-rights/professional-scope wording and retained continuation gate.
  - 2026-10-16 (QDR-060): Current-task answer keeps both buyer groups as discovery candidates, superseding QDR-059 for this package; source-rights/professional-scope wording corrected and QDR-052/053 continuation gate retained.
  - 2026-10-15 (PORTFOLIO-2026-10): Synchronized owner-approved R200 intent, evidence limits, portfolio ownership and conditional sequencing; no application dispatch approval.
  - 2026-10-15 (SPEC-UPDATE-023): owner-approved PermitWise crosswalk synchronization; shared route/test acceptance prerequisites attached to screener and opportunity rows.
  - 2026-10-14 (PERMITWISE-DOC-AUDIT): re-traced the `FEAT-PERM` rows against the delivered code after `CONFLICT-017`/`DEC-016` — `PBI-027` (departure calculator, shipped by `5eab8fc`) moved from the `FEAT-PERM-001` row to `FEAT-PERM-002`; the never-built consent/rezoning engine now appears as `PBI-038` under `FEAT-PERM-001`; `PBI-028` (opportunity scoring) moved onto the `FEAT-PERM-003` row; remediation rows `PBI-036`/`PBI-037` and enablers `ENAB-023`/`ENAB-024` attached to `FEAT-PERM-002`; `DATA-012` (unlicensed hardcoded DMS 2015 scheme text) added as a data dependency. See `docs/audits/PERMITWISE_EVIDENCE_DOSSIER.md`.
  - 2026-10-14 (PRAR-X PermitWise Expansion Gate 1): Added PermitWise Permitting & Feasibility capabilities (`FEAT-PERM-001`..`004`, `PBI-026`..`035`, `ENAB-019`..`022`) to §1 Master Traceability Table.
  - 2026-10-13 (QDR-025): corrected deals PRD-FR-012 trace, added DB-ENT-016 and conditional plan/acceptance proof map including checklist exemptions, committed reopen replay and unknown-response recovery; retained research and architecture gates.
  - 2026-10-12 (QUEUE-SYNC-001): recorded creation of `docs/features/administration/FEAT-ADM-002-tenant-invite-workflow.md` in `03-FEATURE-PORTFOLIO.md` §13 (`COM-06` row in §4 — closes dangling `FEAT-ADM-002` reference from `CONFLICT-010` item 7) and aligned `PBI-018` (`FEAT-ENT-001`) to `WAVE-4` (`CFR-017` row in §3.1; external SIEM/SSO/SOC2 remain `DEFERRED` in `WAVE-5`).
  - 2026-10-08 (Task #27): added §2–§7, the full crosswalk of all three commercial PDF mirrors. **185 mirror
    items, each appearing exactly once as a row** (verified programmatically): 116 `CFR-001…116` from
    `SRC-026`, 49 source IDs from `SRC-025` (`COM/REV/GROW/RET/ENT/RISK/MOAT`), 20 `RM-001…020` from `SRC-027`,
    plus a separate §6 disposition for the 31 `CFR-P` pricing rows and the `CFB-P##`/tier rows.
    §1 is unchanged. Nothing was dropped: every item is mapped, promoted, held as research, or explicitly
    "not promoted because X". **No price, revenue, TAM, conversion or fee figure was adopted as fact** —
    all retain the source's HYPOTHESIS label. Namespace collisions between mirror tags and planning families
    (`REV-##`, `COM-##`, `RISK-##` vs `RISK-###`, `ENT-##` vs `FEAT-ENT-001`) are flagged, not merged.
-->

# Document 13 — End-to-End Traceability Matrix

> **Status:** ACTIVE & AUTHORITATIVE  
> **Master Index:** [00-PLANNING-INDEX.md](00-PLANNING-INDEX.md)  
> **Purpose:** Demonstrates full structural coherence from top-level business drivers down to atomic backlog items and delivery waves.

---

## 1. Master Traceability Table

| Strategic Business Goal | PRD Requirement | Technical Requirement | Application Flow | Feature ID | Backlog Item (PBI) | Technical Enabler | Data Dependency | Delivery Wave |
|---|---|---|---|---|---|---|---|---|
| **Platform Trust & Security** | `PRD-NFR-002` (Auth) | `TRD-SEC-001` (Auth Guards) | `FLOW-002` (Onboarding) | `FEAT-ADM-001` | `PBI-001`, `PBI-002` | `ENAB-001`, `ENAB-002` | None | `WAVE-0` |
| **Statutory Rates Accuracy** | `PRD-FR-010` (Rates) | `TRD-ARCH-003` (Statutory) | `FLOW-007` (Valuation) | `FEAT-VAL-003` | `PBI-003` | None (`coctFY2025`) | `DATA-002` (GV2025 Roll) | `WAVE-0` |
| **R200 source-brief hypothesis** | `PRD-FR-035` (historical transactional context) | `TRD-INT-008` (later automation) | Candidate enquiry → source eligibility → agreed scope → payment → review → private delivery | `FEAT-COMM-002`, `FEAT-REP-001` | `PBI-039` (`PBI-R200` historical alias); deferred automation `PBI-040` | Existing report tools; founder QA requirement; payment route separately approved | `DATA-001/002/003` per-item rights; `RES-001/005/011/027/028`; MCP optional `RES-026` | Conditional; buyer unselected; operating gates open; PBI-040 expansion evidence/security gates retained |
| **Commercial Monetization** | `PRD-FR-035` (Billing)| `TRD-INT-008` (Payments) | `FLOW-003` (Tenant Reg) | `FEAT-COMM-001`| `PBI-004`, `PBI-005` | `ENAB-004`, `ENAB-005` | None | `WAVE-1` |
| **Tamper-Evident Evidence** | `PRD-NFR-008` (Trust) | `TRD-SEC-007` (Provenance) | `FLOW-010` (Export PDF) | `FEAT-REP-002` | `PBI-006` | `ENAB-007` (SHA-256) | None | `WAVE-2` |
| **Year-Round Revenue Anchor**| `PRD-FR-025` (Dossier)| `TRD-INT-005` (PDF-Lib) | `FLOW-010` (Export PDF) | `FEAT-REP-001` | `PBI-007` | `ENAB-006`, `ENAB-007` | `DATA-001`, `002`, `003` | `WAVE-2` |
| **Seasonal Rates Appeals** | `PRD-FR-012` (Appeals)| `TRD-ARCH-003` (Statutory) | `FLOW-007` (Valuation) | `FEAT-VAL-001` | `PBI-010` | `ENAB-006`, `ENAB-007` | `DATA-002`, `DATA-004` | `WAVE-2` |
| **Architectural 3D Moat** | `PRD-FR-018` (3D Bulk)| `TRD-PERF-005` (3D Budget) | `FLOW-019` (3D Massing) | `FEAT-PLAN-001`| `PBI-008` | `ENAB-015` (LOD Opt) | `DATA-001`, `DATA-003` | `WAVE-2` |
| **Land Consolidation Underwriting**| `PRD-FR-022` (Assembly)| `TRD-ARCH-003` (Spatial) | `FLOW-006` (Draw/Measure)| `FEAT-SPAT-001`| `PBI-009` | `ENAB-005`, `ENAB-006` | `DATA-001`, `DATA-003` | `WAVE-2` |
| **Automated Property Valuation**| `PRD-FR-014` (Comps)| `TRD-INT-003` (Evidence) | `FLOW-008` (Comps/Deals) | `FEAT-VAL-002` | `PBI-011` | None | `DATA-004` (Deeds Feed) | `WAVE-2` |
| **AI Developer Ecosystem** | `PRD-FR-032` (MCP) | `TRD-SEC-005` (MCP Boundary)| `FLOW-014` (Agent/MCP) | `FEAT-DEV-001` | `PBI-012` | `ENAB-013` (API Auth) | `DATA-001`, `002`, `003` | `WAVE-3` |
| **Heritage Risk Screening** | `PRD-FR-020` (Heritage)| `TRD-INT-001` (GIS Sources)| `FLOW-018` (Planning) | `FEAT-PLAN-002`| `PBI-013` | None | `DATA-006` (HPOZ Layer) | `WAVE-3` |
| **Investment Pipeline CRM** | `PRD-FR-012` (Deals) | `TRD-ARCH-002`, `TRD-SEC-003`; `DB-ENT-016` | `FLOW-008` (Deals Board) | `FEAT-COLL-001` | `PBI-014` | `ENAB-001`, `ENAB-003`, `ENAB-005`, `ENAB-014`; IMP-012 disposition | `RES-013`; RES-017/MS-08 disposition | `WAVE-3`; implementation BLOCKED |
| **Sectional Title Disambiguation**| `PRD-FR-008` (Erf/Unit)| `TRD-INT-001` (Deeds Feed)| `FLOW-005` (Search) | `FEAT-PROP-001`| `PBI-015` | `ENAB-012` | `DATA-004` (Deeds Scheme)| `WAVE-3` |
| **Climate Hazard Screening** | `PRD-FR-024` (Climate)| `TRD-INT-001` (GIS Sources)| `FLOW-009` (Analytics) | `FEAT-SPAT-002`| `PBI-016` | None | `DATA-007` (Flood Lines) | `WAVE-3` |
| **Agency Branding Moat** | `PRD-FR-037` (Branding)| `TRD-INT-005` (PDF Gen) | `FLOW-010` (Export PDF) | `FEAT-COMM-003`| `PBI-017` | `ENAB-006` | None | `WAVE-4` |
| **Institutional Governance** | `PRD-NFR-005` (Audit) | `TRD-OBS-004` (Audit Logs) | `FLOW-015` (Admin) | `FEAT-ENT-001` | `PBI-018` | `ENAB-014` | None | `WAVE-4` |
| **Multi-Seat Tenancy** | `PRD-FR-004` (Team) | `TRD-SEC-003` (Tenancy) | `FLOW-012` (Tenant Admin)| `FEAT-ADM-002` | `PBI-019` | `ENAB-001`, `ENAB-003` | None | `WAVE-4` |
| **Land Use Permitting Feasibility** | `SRC-031` (DMS Screener) | `TRD-ARCH-003` (Statutory) | `FLOW-018` (Planning) | `FEAT-PERM-001` | `PBI-026`, `PBI-038`, `PBI-034`; acceptance gates `PBI-036`/`037` | `ENAB-019`, `ENAB-023`, `ENAB-024` | `DATA-001`, `DATA-003`, `DATA-012` | `WAVE-3` |
| **Departure Risk & Precedent** | `SRC-031` (Risk Engine) | `TRD-ARCH-003` (Statutory) | `FLOW-018` (Planning) | `FEAT-PERM-002` | `PBI-027`, `PBI-029`, `PBI-036`, `PBI-037` | `ENAB-021`, `ENAB-023`, `ENAB-024` | `DATA-006`, `DATA-007`, `DATA-012` | `WAVE-3` |
| **Development Opportunity Matrix** | `SRC-031` (Assembly) | `TRD-ARCH-003` (Spatial) | `FLOW-006` (Draw/Measure)| `FEAT-PERM-003` | `PBI-028`, `PBI-030`, `PBI-031`; prerequisites `PBI-026`/`027`, acceptance gates `PBI-036`/`037` | `ENAB-020`, `ENAB-023`, `ENAB-024` | `DATA-001` | `WAVE-3` |
| **Archival Feasibility Dossier** | `SRC-031` (Feasibility PDF) | `TRD-SEC-007` (Trust/Seal) | `FLOW-010` (Export PDF) | `FEAT-PERM-004` | `PBI-032`, `PBI-033`, `PBI-035` | `ENAB-022`, `ENAB-006` | `DATA-001`, `002`, `003` | `WAVE-4` |
| **Verified Street Address Points** | `DATA-019` (CCT ODP verified) | `TRD-ARCH-003` (Spatial) | `FLOW-005` (Search) | `FEAT-PERM-001`, `CAP-026`, `CAP-027` | `PBI-015` (planned, address lookup) | `queryCctStreetAddressNumbers` implemented 2026-11-29 (`docs/plans/2026-11-28-cct-odp-street-address-points-tier3.md`, IMPLEMENTED) | `DATA-019` (Street Address Numbers, ODP_SPLIT_6/layer 1 — verified live 2026-11-28) | Connector API only — no UI/search consumer; UI integration remains a separate unscheduled task |

The `FEAT-PERM-003` / `PBI-028` trace remains **PARTIAL/BLOCKED**: scenario inputs and
synthetic records are not authoritative, and use-specific parking output lacks verified PT-area
evidence. The [API contract](../API_CONTRACTS.md) records the implementation divergence; no
trace row or local regression changes the Proposed status of the scoring ADR.

---

## 2. Commercial Import Crosswalk — Method & Counts (added 2026-10-08, Task #27)

Every item printed by the three commercial PDF mirrors is listed exactly once in §3–§6. Mirror IDs are
**source-mirror identifiers, never planning IDs** (`CONFLICT-008`). Planning dispositions are only:
**mapped** (an existing planning ID already covers it), **promoted** (a new sequential ID in an
already-owned family), **research** (held at a new `RES-`), or **not promoted because X**.

| Mirror | File | Items counted at reconciliation | Crosswalk rows below | Balance |
|---|---|---|---|---|
| `SRC-026` | `docs/specifications/08-COMMERCIAL-FEATURE-REPORT-2026-10-07.md` | **116** `CFR-001`…`CFR-116` (no gaps, confirmed at `08:945-966`) **+ 31** pricing rows `CFR-P01`…`CFR-P30` incl. suffixed `CFR-P22a` (`08:967-973`) | **116** rows in §3 + **31** rows in §6.1 | 116 = 116 ✓ / 31 = 31 ✓ |
| `SRC-025` | `docs/specifications/07-COMMERCIAL-FEATURE-BLUEPRINT.md` | **111** `CFB-001`…`CFB-111` (contiguous, `07:943`), of which **49** are source-printed product IDs: `COM-01`…`08`, `REV-01`…`10`, `GROW-01`…`08`, `RET-01`…`06`, `ENT-01`…`06`, `RISK-01`…`10`, `MOAT-01` | **49** rows in §4 (the product IDs). The remaining 62 `CFB-###` rows are narrative/table mirrors with no actionable item; they are covered as ranges in §4.1. | 49 = 49 ✓ (+62 accounted as non-item narrative) |
| `SRC-027` | `docs/specifications/09-COMMERCIAL-FEATURE-ROADMAP.md` | **20** `RM-001`…`RM-020` (`09:160-162`) | **20** rows in §5 | 20 = 20 ✓ |

**Total actionable mirror items reconciled: 116 + 31 + 49 + 20 = 216.**
Promoted into new planning IDs: **9** (`PBI-021`…`PBI-025`, `ENAB-017`, `ENAB-018`, plus `RES-011`…`RES-020`
counted as 10 research openings — see §7 for the balance sheet). Mapped to existing planning IDs: the majority of
`CFR-001`…`CFR-020`, all `RET-##`, all `COM-##`, most `REV-##`/`ENT-##`. **Every price/revenue/conversion figure
is carried below with its `HYPOTHESIS` label; none was converted into a planning fact.**

---

## 3. `SRC-026` Crosswalk — `CFR-001` … `CFR-116` (mirror 08, all 116 items, each exactly once)

### 3.1 The twenty feature recommendations (`CFR-001`…`CFR-020` ⇄ source `CF-01`…`CF-20`)

| Mirror ID (`CF-##`) | Item | Disposition | Planning ID(s) / reason not promoted |
|---|---|---|---|
| `CFR-001` (`CF-01`) | Billing, subscriptions, paid access | **mapped** | `PBI-004`, `PBI-005`, `ENAB-004`, `ENAB-005`, `ENAB-011`; PSP choice stays at `RES-005` (`CONFLICT-011`); its Payfast mention is capability evidence only, **not** a decision (`08:658`) |
| `CFR-002` (`CF-02`) | Purchasable evidence dossier | **mapped** | `PBI-007`, `PBI-006`, `FEAT-REP-001`, `ENAB-006`, `ENAB-007`; price "Test R249" stays **HYPOTHESIS**, held at `RES-011` |
| `CFR-003` (`CF-03`) | Segment onboarding + useful first session | **promoted** | New `PBI-025` (`05` §2 + §4). Pilot threshold "four of five" recorded as a proposed rule, not a target |
| `CFR-004` (`CF-04`) | Branded secure client sharing | **mapped** | `PBI-017`, `FEAT-COMM-003`, `ENAB-009`; also = `RET-04`; its phase ownership is disputed by the source itself (`08:704`) |
| `CFR-005` (`CF-05`) | Sourced planning / buildability screen | **mapped** | `FEAT-PLAN-001`, `PBI-008`, `RES-006`; the report's demand to start with an explained **2D** summary is not yet in any `PBI-` acceptance text — recorded, not rewritten |
| `CFR-006` (`CF-06`) | Licensed comparables + CMA | **mapped** | `PBI-011`, `FEAT-VAL-002`, `DATA-004`, `RES-004`; licensing cost is **HYPOTHESIS**, no amount printed (`08:664`) |
| `CFR-007` (`CF-07`) | Team evidence continuity + invitations | **mapped** | `PBI-019`, `ENAB-003`, `PBI-021`; the source's "email delivery is explicitly absent" claim is a PDF-claimed statement, not adopted |
| `CFR-008` (`CF-08`) | Verified portfolio / source-change alerts | **not promoted** | No planning surface owns alert delivery and **`02`/`03` have no watchlist capability row at all** (`CONFLICT-010` item 8). Held behind `ENAB-010`, `ENAB-017`, `RES-017`; its locator `S5 DB-ENT-028` is outside the source's own register vocabulary (`08:726-732`) |
| `CFR-009` (`CF-09`) | Rates review + eligible dispute support | **mapped** | `FEAT-VAL-001`, `PBI-010`, `CONFLICT-001`, `RISK-003`; prices R249/higher-pack **HYPOTHESIS** → `RES-011`; the "ended 30 Apr 2026" statutory date is unverified here (`CONFLICT-010` item 4 note) |
| `CFR-010` (`CF-10`) | Sectional-title unit & scheme intelligence | **mapped** | `FEAT-PROP-001`, `PBI-015`, `RES-004`, `CONFLICT-005`, `DATA-004`; the roadmap's "Broadens TAM by 45 %" is **explicitly rejected** by this source (`08:147`) and was not carried |
| `CFR-011` (`CF-11`) | Financial feasibility / residual-value sensitivities | **not promoted** | No validated cost/rent/interest input source exists; held at new `RES-015`. "R2,999/month tier" stays **HYPOTHESIS** (`08:667`) |
| `CFR-012` (`CF-12`) | Batch portfolio screening & packs | **not promoted** | = blueprint `ENT-01`; requires `ENAB-010` + `ENAB-017` and a measured workload ("Queue infrastructure requires a measured workload", `08:364`). Held at `09` §5 |
| `CFR-013` (`CF-13`) | Multi-parcel assembly scenarios | **mapped** | `FEAT-SPAT-001`, `PBI-009`, `DEC-004`; the source's caveat that a polygon union grants no consolidation rights is the binding reading |
| `CFR-014` (`CF-14`) | CRM / office export integrations | **not promoted** | Its own gate is "three paying firms request the same connector" (`08:383`); no firms exist. Held at new `RES-019` |
| `CFR-015` (`CF-15`) | Metered spatial API / MCP product | **mapped** | `FEAT-DEV-001`, `PBI-012`, `ENAB-013`, `ENAB-017`; commercial layer not promoted — "Auth, scopes, metering first" |
| `CFR-016` (`CF-16`) | Professional-review handoff | **not promoted** | Legality of a referral/coordination fee is unstated even by the source (`08:401`) and its citation is defective (`08:403-404`). Held at new `RES-014` |
| `CFR-017` (`CF-17`) | Enterprise procurement & trust readiness | **mapped** | Core immutable audit logging (`FEAT-ENT-001`, `PBI-018`, `ENAB-014`) aligned to `WAVE-4`; SSO/SAML & SOC2/SLA procurement pack remains `DEFERRED` in `15` §5 (`WAVE-5`, held at `RES-020`); annual-agreement basis **HYPOTHESIS** (`08:672`) |
| `CFR-018` (`CF-18`) | Neighbourhood / risk evidence briefs | **mapped** | `FEAT-SPAT-002`, `PBI-016`, `DATA-007`; sold-as-brief packaging not promoted, no amount printed (`08:673`) |
| `CFR-019` (`CF-19`) | Partner embeds, referral attribution, leads | **not promoted** | Public index surface is blocked on gap **G-2** (canonical origin unverified); referral attribution depends on `RES-017`. POPIA s.69 constraint applies (`08:510`) |
| `CFR-020` (`CF-20`) | Revenue, retention & customer operations | **promoted** | New `ENAB-018` (`06` §1/§2a) + `RES-017`. The claim "GA4 consent already exists" was checked against `AGENTS.md` §6 and holds; "product KPIs do not" is why `ENAB-018` is `PROPOSED` |

### 3.2 Decision brief, baseline inventory, roadmap reconciliation, buyers, method (`CFR-021`…`CFR-058`)

| Mirror ID | Item | Disposition | Planning ID(s) / reason |
|---|---|---|---|
| `CFR-021` | Recommended first offer (dossier) | **mapped** | `DEC-001`, `FEAT-REP-001`, `PBI-007`; "capped Professional subscription" price → `RES-012` |
| `CFR-022` | Commit-now / earn-next pair 1 (statutory & coordinate defects; paid output must show source dates) | **mapped** | `PBI-001`–`PBI-003`, `GATE-03`, `GATE-12`. **Column attribution ambiguous in the source** (`08:98-101`) — mirrored unassigned, not resolved |
| `CFR-023` | Pair 2 (complete dossiers, checkout, entitlements, paid pilot) | **mapped** | `PBI-004`, `PBI-005`, `PBI-007`, `MS-03`–`MS-05` |
| `CFR-024` | Pair 3 (onboarding, branded sharing, team continuity) | **mapped** | `PBI-025`, `PBI-017`, `PBI-021` |
| `CFR-025` | Pair 4 (licensed comparables, monitoring, feasibility when dependencies proven) | **mapped** | `PBI-011`/`DATA-004`, `RES-004`, `ENAB-010`; monitoring half unmatched (`CONFLICT-010` item 8) |
| `CFR-026` | Expired objection window must not gate launch | **mapped** | `CONFLICT-001`, `RISK-003`, `DEC-001`. The specific date "30 April 2026" is **not** in any Tier 1/2 source here and is recorded as an unverified statutory claim, not adopted (`CONFLICT-010` item 4) |
| `CFR-027` | Baseline: guest map & parcel search | **mapped** | `CAP-001`, `CAP-002`, `FEAT-ADM-001`; its "EXISTING" is a PDF-claimed status |
| `CFR-028` | Baseline: zoning, valuation, rates | **mapped** | `CAP-004`, `CAP-005`, `PBI-003`, `GATE-12`; "P0 defaults and CRS defects" is an assertion to re-derive from code, not adopted |
| `CFR-029` | Baseline: comparables & deal board | **mapped** | `CAP-008`, `CAP-009`; the "recorded at 60 %" completion figure is the source's own documentation estimate and **was not imported as a planning metric** |
| `CFR-030` | Baseline: reports & exports | **mapped** | `CAP-010`, `PBI-006`, `PBI-007`; "recorded at 70 %" likewise not imported |
| `CFR-031` | Baseline: projects, notes, tasks, saved views | **mapped** | `PBI-021`; the unresolved authoritative-store question is recorded in `09` §4 as an open decision |
| `CFR-032` | Baseline: watchlists & monitoring | **not promoted** | **No `CAP-`/`FEAT-` row exists for watchlists or monitoring** in `02`/`03`. Coverage gap → `CONFLICT-010` item 8 |
| `CFR-033` | Baseline: agent & outbound MCP | **mapped** | `CAP-013`, `CAP-014`, `PBI-012`, `ENAB-013`. "access and cost controls PARTIAL" is security-sensitive and must be re-derived from code/`firestore.rules`, never from this PDF (`08:824-826`) |
| `CFR-034` | Baseline: 3D, massing, planning, heritage | **mapped** | `CAP-006`, `CAP-007`, `CAP-020`, `PBI-008`, `PBI-013` |
| `CFR-035` | Baseline: identity, roles, tenant admin | **mapped** | `CAP-016`, `CAP-017`, `CAP-018`, `ENAB-001`–`ENAB-003`, `CONFLICT-009` |
| `CFR-036` | Baseline: billing & revenue operations | **mapped** | `CAP-021`, `CAP-022`, `CONFLICT-002` — historical source statement; current partial scaffolding/stubs qualified by SRC-047 |
| `CFR-037` | Reconciliation of roadmap `Old REV-01` | **mapped** | → `FEAT-VAL-001`/`PBI-010`, i.e. `CFR-009`; `CONFLICT-001` already adopts the evergreen framing |
| `CFR-038` | Reconciliation of `Old REV-02` (massing) | **mapped** | `FEAT-PLAN-001`; consistent with `CONFLICT-003` (PARTIAL, not greenfield) |
| `CFR-039` | Reconciliation of `Old REV-03` (sectional) | **mapped** | `FEAT-PROP-001`; consistent with `CONFLICT-005`; rejects the 45 % TAM claim |
| `CFR-040` | Reconciliation of `Old REV-04` (assembly) | **mapped** | `FEAT-SPAT-001`; "a polygon union does not grant consolidation rights" is the binding caveat |
| `CFR-041` | Reconciliation of `Old REV-05` (pending conveyancing) | **not promoted** | Deferred as a data-partner experiment; no verified feed. Held at new `RES-016` |
| `CFR-042` | Reconciliation of `Old REV-06` (MCP) | **mapped** | `FEAT-DEV-001`; consistent with `CONFLICT-004` |
| `CFR-043` | Reconciliation of "four tiers + instant report sales" | **not promoted** | Tier regime is contested four ways → `RES-012`. Not adopted as the packaging model |
| `CFR-044` | GV2025 timing & the City's free calculator | **mapped** | `CONFLICT-001`, `RISK-003`; the roll-effective date is a statutory claim needing Tier 1 verification; the free-calculator fact constrains pricing (`RES-011`) |
| `CFR-045` | Identifier collisions inherited from the roadmap | **recorded as conflict** | Now `CONFLICT-010` item 4: **two incompatible `REV-##` families exist** (mirror 07 `REV-01…10` vs mirror 09 `REV-01…06`) beyond the collision the source itself names. Cite the mirror with every `REV-` tag |
| `CFR-046` | Claims to exclude from the sales narrative | **recorded as conflict** | `CONFLICT-010` items 1 and 6. The semigration count and asking-price deviation live in mirror 09 `RM-001`/`RM-002` and are marked hypotheses here, never facts; the older Notion claims (PayFast billing, 228 tests, live RLS) are not in this repository and are not adopted |
| `CFR-047` | Buyer segment: independent planners/valuers/consultants | **mapped** | `RES-003`, `FEAT-REP-001`; "High repeat-use hypothesis" retains its hypothesis label |
| `CFR-048` | Buyer segment: boutique agencies & property teams | **mapped** | `FEAT-COMM-003`, `PBI-017` |
| `CFR-049` | Buyer segment: small developers / acquisitions | **mapped** | `FEAT-SPAT-001`, `FEAT-PLAN-001` |
| `CFR-050` | Buyer segment: homeowners, landlords, buyers | **mapped** | `FEAT-VAL-001`; "Retention likely episodic" is the source's own hypothesis |
| `CFR-051` | Buyer segment: REITs, lenders, government | **mapped** | `FEAT-ENT-001`; "Longer sale hypothesis" preserved |
| `CFR-052` | Positioning hypothesis | **not promoted** | Explicitly self-labelled **HYPOTHESIS (unvalidated)** by the mirror (`08:189`); it prescribes its own test, which needs `RES-011`/`RES-013`. Not a planning statement |
| `CFR-053` | Priority-tier rule (P0 foundations override score) | **mapped** | Equivalent to `05` §1's `P0` class and `12` gates; the mirror's own "P0 used in two senses" defect is recorded (`08:715-719`) |
| `CFR-054` | Scoring method (100-pt `7V+4A+3R+4C+2E`) | **not promoted** | Planning owns a different 60-pt / 12-dim model (`05` §1) and mirror 07 owns a third. **Not merged — not arithmetically convertible** (`CONFLICT-010` item 6) |
| `CFR-055` | Effort-column definition (effective engineering weeks) | **not promoted** | `05` uses `XS/S/M/L/XL` complexity, not week ranges, and the source forbids summing them as a calendar forecast (`08:203`). Imported weeks would be fabricated |
| `CFR-056` | Why attractive features wait | **mapped** | Explains the `not promoted` rows for `CFR-008`, `CFR-010`, `CFR-011`, `CFR-015` above |
| `CFR-057` | Re-score and retire rule | **mapped** | Adopted as the review discipline for `CDG-02`/`CDG-03`; requires `RES-017` before it can operate |
| `CFR-058` | Near-term bundle (`CF-01+02+03+20`, then 04/05/07) | **mapped** | Matches `MS-03`→`MS-05` + `PBI-025`/`ENAB-018`; corroborates the existing chain rather than adding work |

### 3.3 Packaging, economics, acquisition, dependencies, risks (`CFR-059`…`CFR-090`)

| Mirror ID | Item | Disposition | Planning ID(s) / reason |
|---|---|---|---|
| `CFR-059` | Publish one tested, consistent offer | **not promoted** | An instruction to decide, not work. Held at `RES-012`; the four-way price contradiction is `CONFLICT-010` items 1/6 |
| `CFR-060` | Provider selection (buy hosted processing; keep entitlements in-house) | **mapped** | `ENAB-004`, `ENAB-005`, `RES-005` (**OPEN, not resolved**). Payfast is "a candidate… not an approved or integrated provider" (`08:658`) — see `CONFLICT-011` |
| `CFR-061` | ≥70 % contribution guardrail | **not promoted** | **HYPOTHESIS**; the same page yields 34.9 % under paid data and the mirror flags the scope unresolved (`08:677`, `08:743-748`). Needs `ENAB-017` before it means anything |
| `CFR-062` | Track cost per dossier, contribution, refunds, failures, support minutes | **promoted (as enabler)** | `ENAB-017` + `ENAB-018`; acquisition-payback formula kept with **no inputs and no target** (`08:678`) |
| `CFR-063` | Acquisition step 1 — recruit 10-15 interviews | **mapped** | `RES-003` methodology; thresholds are proposed rules, not benchmarks (`08:632`) |
| `CFR-064` | Step 2 — demonstrate on a prospect-selected parcel | **mapped** | `PBI-025`, `CAP-001`; "no claimed statutory certainty" = `GATE-12` |
| `CFR-065` | Step 3 — sell the first bounded paid outcome | **mapped** | `CDG-02`; note the divergence from `10`'s "≥8 paying Pro accounts" — both are **targets with no baseline** (`CONFLICT-007`), neither adopted |
| `CFR-066` | Step 4 — convert repeat work to Professional/Team | **mapped** | `MS-09`, `RES-013`; tier names unresolved (`RES-012`) |
| `CFR-067` | Step 5 — broaden distribution | **not promoted** | Blocked on gap G-2 + `RES-017`; owned by `docs/performance/` (out of this task's scope) |
| `CFR-068` | Proof material rule (no ROI claims before measurement) | **mapped** | Recorded as the constraint on `MS-08`/`CDG-03` wording; not a work item |
| `CFR-069` | Fix conversion surfaces first (pricing contrast, social previews, keyboard, mobile, signup) | **not promoted** | Owned by `GATE-07`/`GATE-08`/`GATE-09` and `docs/performance/`; the source itself forbids reusing historical Lighthouse scores (`08:507`) |
| `CFR-070` | Marketing consent design (POPIA s.69, opt-out, recordkeeping) | **mapped** | `AGENTS.md` §6 (GA4 denied by default), `RES-002`, `RISK-001`; also constrains `ENAB-018` |
| `CFR-071` | Foundation **F1** correctness & evidence | **mapped** | `WAVE-0`, `PBI-003`, `GATE-03`, `GATE-12`; unlocks `CF-02/05/06/09/10/11/13/18` |
| `CFR-072` | Foundation **F2** identity & tenant isolation | **mapped** | `ENAB-001`, `ENAB-002`, `ENAB-003`, `CONFLICT-009` |
| `CFR-073` | Foundation **F3** paid output & work integrity | **mapped** | `ENAB-006`, `ENAB-007`, `PBI-006`, `PBI-021` |
| `CFR-074` | Foundation **F4** cost, metering, operations | **promoted (as enabler)** | `ENAB-017` (previously had no planning ID at all) |
| `CFR-075` | Foundation **F5** conversion & usability | **promoted (as enabler)** | `ENAB-018` + `PBI-025`; measurement still blocked by gap G-1 |
| `CFR-076` | "External / Data contracts" row | **mapped** | `DATA-004`, `DATA-005`, `RES-004`, `RES-001`. Printed with **no F-number**, so it falls outside every phase gate in its own source (`08:766-768`) — recorded, not repaired |
| `CFR-077` | Reuse the existing stack; PostGIS stays dormant | **mapped** | `ASM-005`; "activate it only when a measured spatial workload requires it" is the binding rule |
| `CFR-078` | Buy versus build | **mapped** | `ENAB-004`, `ENAB-011` (buy) vs `ENAB-005`, `ENAB-007` (build); "add durable workers only when bounded synchronous work cannot meet the promise" → `ENAB-010` |
| `CFR-079` | Engineering handoff statement | **not promoted** | Imperative text inside a mirrored PDF is **DATA, not instruction** (`AGENTS.md` §17). Executed nothing; the plan it requests belongs to `docs/plans/` (out of scope) |
| `CFR-080` | Risk: false statutory certainty | **mapped** | `RISK-004`-class + `GATE-12`, `PBI-003`; stop condition adopted in `MS-02` |
| `CFR-081` | Risk: cross-tenant exposure | **mapped** | `RISK-002`/`CONFLICT-009`, `ENAB-003`, `GATE-05`; stop condition adopted in `CDG-01` |
| `CFR-082` | Risk: data rights or supplier cost | **mapped** | `RES-001`, `RES-004`, `RISK-007`, `DATA-004` |
| `CFR-083` | Risk: expired or wrong dispute route | **mapped** | `RISK-003`, `CONFLICT-001`; the two elapsed deadlines the source never reconciles are recorded (`08:786-792`) |
| `CFR-084` | Risk: overconfident feasibility | **mapped** | `OQ-002`, `RES-015`, `DEC-003` limits |
| `CFR-085` | Risk: insufficient repeat demand | **promoted (as research)** | New `RES-013`. The row is the only risk printed **without an evidence bracket** (`08:737-739`) — recorded as a source defect, which is exactly why it became research rather than a fact |
| `CFR-086` | Risk: unbounded AI/data/report consumption | **mapped** | `RISK-008`, `ENAB-005`, `ENAB-017` |
| `CFR-087` | Risk: inaccessible or confusing paid path | **mapped** | `GATE-07`, `GATE-08`; blocked pending a paid path at all (`CONFLICT-002`) |
| `CFR-088` | Risk: privacy / marketing / retention | **mapped** | `RISK-001`, `RES-002`, `AGENTS.md` §6 |
| `CFR-089` | Risk: solo capacity & unsupported SLA | **not promoted** | An operator-capacity assumption this repository cannot verify in any direction. Recorded; the SLA half is held at `RES-020` |
| `CFR-090` | Open-data conditions (as-is, no warranty) | **mapped** | `ASM-001`, `RES-001`, `DATA-001`–`DATA-003` licence columns |

### 3.4 Phases, owner decisions, measurement, closing statements (`CFR-091`…`CFR-116`)

| Mirror ID | Item | Disposition | Planning ID(s) / reason |
|---|---|---|---|
| `CFR-091` | Phase 0 — Foundation & discovery (weeks 0-4) | **mapped** | `WAVE-0`, `MS-01`, `MS-02`. Note: this source's phases are **0–4**, which contradicts this register's earlier description of `SRC-026` as "Wave 0–3" (`CONFLICT-010` item 3, corrected) |
| `CFR-092` | Phase 1 — Paid outcome pilot (weeks 5-8) | **mapped** | `WAVE-1`/`WAVE-2`, `MS-03`–`MS-05`. Its effort sum (6–13 weeks inside a 4-week window) is a defect the source itself admits (`08:720-725`) — not imported as a schedule |
| `CFR-093` | Phase 2 — Professional retention (weeks 9-12+) | **mapped** | `WAVE-3`, `MS-08`; the "60 % of activated pilot firms repeat within 30 days" figure is **HYPOTHESIS**, unmeasurable under gap G-1 |
| `CFR-094` | Phase 3 — Developer & portfolio expansion (months 4-6) | **mapped** | `WAVE-4`; time-unit switch mid-roadmap recorded (`08:762-765`) |
| `CFR-095` | Phase 4 — Enterprise & data products (months 7-12+) | **mapped** | `WAVE-5` + `15` §5 `DEFERRED` (SSO/SOC2 entry criterion unmet) |
| `CFR-096` | Keep the pilot observable | **mapped** | Constraint on `RES-017`/`ENAB-018` |
| `CFR-097` | What counts as the commercial milestone | **mapped** | Adopts the tree's existing position: the milestone is a paid customer receiving a usable decision file and returning for another case — matches `MS-05` + `MS-08`, not "a visually impressive map" |
| `CFR-098` | Do not compress foundations to hit an ARR date | **mapped** | Already the §1/§4 mandate of `10-DELIVERY-WAVES.md` ("Do not compress multi-year capability maturity into an artificial 90-day sprint") |
| `CFR-099` | Prototype labelling while dependencies are open | **mapped** | Status-vocabulary rule in `00` §2 (`PROPOSED`/`RESEARCH_REQUIRED`); enforced on `MS-08` |
| `CFR-100` | Phase 1 scope ceiling (one segment, one report contract, one provider, one path) | **mapped** | `CDG-01`; note "one payment provider" **conflicts** with `DEC-006`'s dual adapter — `CONFLICT-011` |
| `CFR-101` | Retention, not subscription targets | **mapped** | `CONFLICT-007`, `RES-013`; forbids presenting §4 targets as progress, which `10` already states |
| `CFR-102` | Municipal expansion & deferred categories | **mapped** | `WAVE-6` + `15` §5 `DEFERRED`; `SPEC-UPDATE-010`; "the generic spatial engine does not make every municipality commercially ready" |
| `CFR-103` | Advance condition (demand + data + access control + unit economics) | **mapped** | `CDG-03`; adopted as the narrowing/deferral rule |
| `CFR-104` | Owner decision: first customer & outcome | **mapped** | `DEC-001`; validation depends on `RES-003`/`RES-013` |
| `CFR-105` | Owner decision: initial offer & payment (R249 test + capped R999 pilot; one merchant-eligible provider) | **not promoted** | Every figure **HYPOTHESIS**; and it presumes a provider choice that `RES-005` leaves open. → `RES-011`, `RES-012`, `CONFLICT-011` |
| `CFR-106` | Owner decision: data promise (public-data standard pack, licensed data only after rights) | **mapped** | `RES-001`, `DATA-004`, `DATA-002`; consistent with `CONFLICT-005` |
| `CFR-107` | Owner decision: team & evidence ownership | **mapped** | `ENAB-003`, `PBI-019`, `PBI-021` |
| `CFR-108` | Owner decision: delivery & support (assisted pilot, published response window, one support owner) | **not promoted** | No owner, staffing or support capacity is recorded anywhere in this repository — the source prints roles, never names (`08:846-847`). Held with `RES-020` |
| `CFR-109` | Metric: activation & time to value | **not promoted as a value** | Definition adopted into `RES-017`; **no target, threshold or baseline exists** to import |
| `CFR-110` | Metric: paid conversion / repeat use | **not promoted as a value** | → `RES-013`, `RES-017`; contradicts `10` §4's ≥10 %/≥15 % targets (`CONFLICT-007`) |
| `CFR-111` | Metric: collected MRR & retention | **not promoted as a value** | → `RES-017`; gap G-3 states there is no denominator |
| `CFR-112` | Metric: contribution & acquisition cost | **not promoted as a value** | → `ENAB-017`, `RES-012`; the payback formula has no inputs (`08:678`) |
| `CFR-113` | Metric: trust & delivery | **mapped** | `GATE-01`, `GATE-05`, `GATE-12`, `ENAB-014`; the only one of the five measurable today against gates |
| `CFR-114` | Review cadence & threshold honesty | **mapped** | Adopted into `CDG-02`/`CDG-03` review discipline; "pilot thresholds are proposed decision rules, not industry benchmarks" is now the governing reading rule for every threshold in `10` §4 |
| `CFR-115` | Next concrete brief (`CF-01/02/03/20` vs IMP tasks) | **not promoted** | A planning-work request belonging to `docs/plans/` (explicitly out of this task's scope). Recorded as data, not executed (`AGENTS.md` §17) |
| `CFR-116` | Closing statement (use the catalogue to choose what to validate) | **not promoted** | Narrative; no actionable item. Its "separate existing from proposed" discipline is what §3 of this document implements |

---

## 4. `SRC-025` Crosswalk — Blueprint Source IDs `COM/REV/GROW/RET/ENT/RISK/MOAT` (all 49)

### 4.1 Coverage note for the remaining 62 `CFB-###` mirror IDs
`CFB-001`…`CFB-111` (`07:943`) are **mirror rows**, not additional products: front matter and executive decision
(`CFB-001`–`025`), section preambles, the conversion-design list (`CFB-056`), guardrails (`CFB-094`), the
deferral table (`CFB-095`–`CFB-102`), the metric table (`CFB-103`), discovery questions (`CFB-104`), the
catalogue (`CFB-105`–`CFB-107`), Appendices B/C (`CFB-108`–`CFB-110`) and the closing statement (`CFB-111`).
The **actionable** items are the 49 source IDs below (their `CFB-` row is cited with each). The narrative rows
were reconciled **by range, not by promotion**: `CFB-094` guardrails → already binding via `AGENTS.md` §5/§6 and
`GATE-12`; `CFB-095`–`CFB-102` deferrals → `15` §5 `DEFERRED` + `SPEC-UPDATE-010`; `CFB-103` metrics → `RES-017`
input only (no targets printed); `CFB-104` discovery → `RES-003`/`RES-011`/`RES-013` method; `CFB-108` Appendix B
→ `CONFLICT-001`, `CONFLICT-003`, `CONFLICT-004`, `CONFLICT-005` (already the tree's adopted positions);
`CFB-109`/`CFB-110` source registers → already covered by `SRC-006`–`SRC-011` and `SRC-028`–`SRC-030`;
`CFB-111` → narrative.

| Source ID | Blueprint Item (`CFB` row) | Disposition | Planning ID(s) / reason |
|---|---|---|---|
| `COM-01` | Billing, subscription lifecycle, checkout (`07:197`, `07:618`) | **mapped** | `PBI-004`, `ENAB-004`; P0 GATE reading matches `CDG-01`. **Not** the same `COM-01` as `04` §2's local role label — `CONFLICT-010` item 5 |
| `COM-02` | Plan entitlements, quotas, usage metering (`07:198`, `07:619`) | **mapped** | `PBI-005`, `ENAB-005`, `CAP-022` |
| `COM-03` | One-off report credits / wallet (`07:199`) | **mapped** | `FEAT-COMM-002`, `PBI-004`; wallet/credit model not specified anywhere — recorded as an unresolved packaging question inside `RES-012` |
| `COM-04` | Trials, upgrades, in-product paywalls (`07:200`) | **mapped** | `ENAB-005`, `ENAB-009`, `SPEC-UPDATE-006`, `SPEC-UPDATE-007` |
| `COM-05` | Revenue & funnel analytics (`07:201`) | **promoted (as enabler)** | `ENAB-018` + `RES-017` (gap G-1 says none exists) |
| `COM-06` | Seat-based organisation billing (`07:202`) | **mapped** | `PBI-019`, `FEAT-ADM-002`, `MS-09`; the R6,000/mo Team model in `10` §4 remains **modelled, not quoted**. (`FEAT-ADM-002` specification authored 2026-10-12 at `docs/features/administration/FEAT-ADM-002-tenant-invite-workflow.md` and registered in `03-FEATURE-PORTFOLIO.md` §13, resolving `CONFLICT-010` item 7 for `FEAT-ADM-002`) |
| `COM-07` | Enterprise contract / admin surface (`07:203`) | **not promoted** | `WAVE-5` entry criterion unmet (`15` §5 `DEFERRED`); → `RES-020` |
| `COM-08` | Data-cost ledger & cost controls (`07:204`) | **promoted (as enabler)** | `ENAB-017` — previously had no planning ID |
| `REV-01` | Evidence-Sealed Due Diligence Dossier (**blueprint sense**) (`07:223`, `07:626`) | **mapped** | `FEAT-REP-001`, `PBI-007`, `DEC-001`. ⚠ **Label collision:** mirror 09's `REV-01` is the rates-objection pack — cite the mirror (`CONFLICT-010` item 4) |
| `REV-02` | Zoning Rights & Development Capacity Report (`07:234`, `07:627`) | **mapped** | `FEAT-PLAN-001`, `PBI-008`, `MS-11`; price R499–R1,999 **HYPOTHESIS** (`07:238`) |
| `REV-03` | Valuation Dispute & Revaluation Evidence Pack (`07:243`, `07:628`) | **mapped** | `FEAT-VAL-001`, `PBI-010`; R499 / R999–R1,499 labelled by the source itself "working hypothesis" (`07:754`) → `RES-011` |
| `REV-04` | Comparable Sales / CMA Workbench + Client Pack (`07:252`, `07:629`) | **mapped** | `FEAT-VAL-002`, `PBI-011`, `CAP-008`; "CURRENT" is a PDF-claimed status, not adopted |
| `REV-05` | Sectional Title Unit Resolution & Scheme Analytics (`07:261`, `07:630`) | **mapped** | `FEAT-PROP-001`, `PBI-015`, `RES-004`, `DATA-004`, `CONFLICT-005` |
| `REV-06` | 3D Zoning Massing + Development Yield Economics (**blueprint sense**) (`07:270`, `07:631`) | **mapped** | `FEAT-PLAN-001`, `PBI-008`; the *yield economics* half is **not** promoted — `RES-015`. ⚠ mirror 09's `REV-06` = MCP server |
| `REV-07` | Multi-Parcel Site Assembly Studio (`07:279`, `07:632`) | **mapped** | `FEAT-SPAT-001`, `PBI-009`, `DEC-004` |
| `REV-08` | Planning Application / DAMS Pack Assistant (`07:288`, `07:633`) | **not promoted** | Closest surface is `CAP-020` (Rezoning Wizard, `PARTIAL`); no `PBI-` exists and `FEAT-PLAN-003` — the ID a reviewer would reach for — is **dangling** (`CONFLICT-010` item 7). Needs a portfolio decision first |
| `REV-09` | Site Risk & Infrastructure Constraint Pack (`07:297`, `07:634`) | **mapped** | `FEAT-SPAT-002`, `PBI-016`, `DATA-007`; the blueprint itself defers a standalone version (`07:554`) |
| `REV-10` | Field Evidence Capture & Site Visit Report (`07:306`, `07:635`) | **not promoted** | Requires offline capture + mobile UX + a retention policy; `CAP-015`/`CAP-019` are partial and no mobile wave exists. Held for operator decision; matrix scores it P2/69 |
| `GROW-01` | Public parcel teaser page (`07:329`) | **not promoted** | Blocked on gap **G-2** (canonical origin) and owned by `docs/performance/` SEO scope. → `MS-06` |
| `GROW-02` | Rates / valuation impact calculator (`07:330`) | **not promoted** | The City already offers a free rates-only calculator (`08:662`) — paid value unproven → `RES-011`; also G-2 |
| `GROW-03` | Zoning rights teaser (`07:331`) | **not promoted** | G-2; depends on `FEAT-PLAN-001` output being safe to publish publicly (`GATE-12`) |
| `GROW-04` | Shareable report preview (`07:332`) | **mapped** | `ENAB-009` (watermark/preview) + `PBI-017`; referral attribution half → `RES-017` |
| `GROW-05` | Watchlists + change alerts (`07:333`) | **not promoted** | **No `CAP-`/`FEAT-` row for watchlists exists** (`CONFLICT-010` item 8) while the blueprint calls the surface "CURRENT/PARTIAL -> MONETISE". Coverage gap must be closed before any `PBI-` |
| `GROW-06` | Saved portfolio / recurring digest (`07:334`) | **not promoted** | Same coverage gap + `ENAB-010` scheduling + `RES-017`. P2 in its own matrix |
| `GROW-07` | Agency referral / team invite loop (`07:335`) | **mapped (partial)** | Invite half = `PBI-019`; referral half blocked by POPIA s.69 (`08:510`) and `RES-017` |
| `GROW-08` | Use-case landing pages / SEO (`07:336`) | **not promoted** | Owned by `docs/performance/` (SEO-001…012) + gap G-2; out of this task's edit scope |
| `RET-01` | Deals pipeline / acquisitions CRM (`07:355`) | **mapped** | **`PBI-014`** (existing) — no duplicate created |
| `RET-02` | Project workspaces + evidence timeline (`07:356`) | **promoted** | **`PBI-021`** |
| `RET-03` | Reusable analysis templates (`07:357`) | **promoted** | **`PBI-022`** |
| `RET-04` | Branded / white-label client outputs (`07:358`) | **mapped** | **`PBI-017`** (existing) — no duplicate created |
| `RET-05` | AI evidence copilot & report drafting (`07:359`) | **promoted** | **`PBI-023`** (governance framing, not a new AI surface) |
| `RET-06` | Change log & report versioning (`07:360`) | **promoted** | **`PBI-024`** |
| `ENT-01` | Bulk portfolio screening (`07:371`) | **not promoted** | Needs `ENAB-010` + `ENAB-017` + a measured workload (`08:364`) |
| `ENT-02` | Commercial REST API (`07:372`) | **not promoted** | Commercial layer beyond `ENAB-013`; gated by `RES-005`, `ENAB-017` ("Auth, scopes, metering first", `07:442`) |
| `ENT-03` | Commercial MCP access (`07:373`) | **mapped (partial)** | Token guard = `PBI-012`/`ENAB-013`; the *metering* layer = `ENAB-017`; commercial packaging not promoted |
| `ENT-04` | Scheduled monitoring + webhooks (`07:374`) | **not promoted** | Same watchlist coverage gap as `GROW-05` + `ENAB-010` |
| `ENT-05` | SSO, audit, SLA & recovery pack (`07:375`) | **not promoted** | Already `DEFERRED` (`15` §5, `WAVE-5` criterion unmet) → `RES-020` |
| `ENT-06` | Private data overlays & governed imports (`07:376`) | **not promoted** | Touches tenant isolation + Azure Blob upload path; needs `ENAB-003` complete and a governance decision not taken |
| `RISK-01` | Data licensing & redistribution (`07:519`) | **mapped** | `RES-001`, `ASM-001`, `RISK-007` |
| `RISK-02` | Advisory vs official output (`07:520`) | **mapped** | `OQ-002`, `GATE-12`, `AGENTS.md` §14 advisory-only guardrail |
| `RISK-03` | Expired valuation campaigns (`07:521`) | **mapped** | `RISK-003`, `CONFLICT-001` |
| `RISK-04` | Trust defects in current code (`07:522`) | **mapped** | `WAVE-0`, `PBI-001`–`PBI-003`, `CDG-01`; its Impact value "Severe" belongs to a vocabulary with no printed scale (`07:530-531`) — not imported |
| `RISK-05` | Cost leakage (`07:523`) | **promoted (as enabler)** | `ENAB-017`; also `RISK-008` |
| `RISK-06` | Commodity feature trap (`07:524`) | **mapped** | Recorded as the differentiation constraint on `04` §2; strategic, not a work item |
| `RISK-07` | Overbuilding before demand (`07:525`) | **mapped** | The §1 mandate of `10-DELIVERY-WAVES.md`; validated by `RES-013` |
| `RISK-08` | Enterprise readiness gap (`07:526`) | **mapped** | `15` §5 `DEFERRED`, `RES-020` |
| `RISK-09` | POPIA / personal data (`07:527`) | **mapped** | `RISK-001`, `RES-002`, `AGENTS.md` §6 |
| `RISK-10` | Outdated zoning terminology (SR1/SR2 → R1/R2) (`07:528`) | **mapped** | `FEAT-PLAN-001` scope; **new signal for engineering:** rule-set versioning + effective dates are required (`DATA-003` freshness column already anticipates this). Not minted as a `PBI-` — needs a planning decision on who owns the amendment ledger |
| `MOAT-01` | Planning amendment / change monitor (`07:457-475`) | **promoted (as research)** | **`RES-018`** — the only source ID that exists exclusively inside its own matrix, with no spec, no dependencies, no buyer, and absent from its own master catalogue (`07:664`) |

> ⚠ **Namespace warning preserved from `CONFLICT-010` item 4:** the blueprint's `RISK-01`…`RISK-10` are **not** the
> planning tree's `RISK-001`…`RISK-008` (`11-…` §1, owned family, 3-digit), and its `ENT-01`…`ENT-06` are **not**
> `FEAT-ENT-001`. Two-digit mirror tags and three-digit planning tags must never be conflated.

---

## 5. `SRC-027` Crosswalk — Roadmap Mirror IDs `RM-001`…`RM-020` (all 20)

| Mirror ID | Item | Disposition | Planning ID(s) / reason |
|---|---|---|---|
| `RM-001` | Executive summary & market whitespace (Lightstone R95–R350/pull; Property24 asks deviate 15–30 %) | **not promoted** | Both figures are **unvalidated market claims**; the report mirror explicitly instructs excluding "asking-price deviation ranges, incumbent spend claims" from the narrative (`08:163`). Kept as **HYPOTHESIS** (`CONFLICT-010` item 6) |
| `RM-002` | Market drivers (semigration "25,000 families"; GV2025 rate shock; "R10,000+ for town planning advice") | **not promoted** | The semigration count is a documented-exclusion item (`08:163`); the R10,000 figure is a **HYPOTHESIS** cost anchor, never a planning number |
| `RM-003` | Tier: Free Explorer, R0 | **mapped** | `04` §3 Public Guest row; entitlement set unresolved → `RES-012` |
| `RM-004` | Tier: Professional Analyst, "R999 / mo (R9,990 / yr)" | **not promoted** | **HYPOTHESIS**, and it contradicts `04` §3's R850 — `CONFLICT-010` item 1; → `RES-012` |
| `RM-005` | Tier: Developer & Syndicate, "R2,999 / mo (R29,990 / yr)" | **not promoted** | **HYPOTHESIS**; contradicts `04` §3's R2,450 and `MS-09`'s R6,000 model; → `RES-012` |
| `RM-006` | Tier: Enterprise & API, "R15,000+ / mo Custom SLA" | **not promoted** | **HYPOTHESIS**; `08:654` attributes it to this roadmap, not to customer evidence; SLA promise additionally blocked by `RES-020` |
| `RM-007` (`REV-01`) | GV2025 Rates Objection Dossier; "R499 (Residential) / R1,499 (Commercial)" | **mapped** | `FEAT-VAL-001`, `PBI-010`; re-scoped by `CONFLICT-001` to evergreen dispute support; price **HYPOTHESIS** → `RES-011` |
| `RM-008` (`REV-02`) | DMS 2015 3D Massing + Residual Land Value | **mapped / split** | Massing = `FEAT-PLAN-001`, `PBI-008` (`CONFLICT-003` already corrected "unstarted" → `PARTIAL`). **Residual land value not promoted** → `RES-015` |
| `RM-009` (`REV-03`) | Sectional Title Unit Disambiguation | **mapped** | `FEAT-PROP-001`, `PBI-015`; `CONFLICT-005` holds: data-blocked. Its "Broadens TAM by 45 %" (`09:89`) is **rejected**, not imported |
| `RM-010` (`REV-04`) | Multi-Parcel Site Assembly | **mapped** | `FEAT-SPAT-001`, `PBI-009` |
| `RM-011` (`REV-05`) | Pending Conveyancing & Broker Deals, "R999/mo premium broker add-on" | **not promoted** | Deferred by **both** Tier 4 sources (`08:149`, `07:555`) → `RES-016`; fee **HYPOTHESIS** |
| `RM-012` (`REV-06`) | Enterprise Outbound MCP Server | **mapped** | `FEAT-DEV-001`, `PBI-012`, `ENAB-013`; `CONFLICT-004` corrected "Phase 3 greenfield" → already built |
| `RM-013` | Quantitative prioritisation matrix (Weighted CPS 88.0–141.0) | **not promoted** | Third scoring model; sprint counts "not reconcilable with the 4-week phase windows as printed" (`09:144-145`) → `CONFLICT-010` item 6 |
| `RM-014` | GTM wedge 1 — free rates calculator → R499 pack | **not promoted** | City already offers a free calculator (`08:662`); blocked by G-2 + `RES-011` |
| `RM-015` | GTM wedge 2 — free SR1 secondary-dwelling check | **not promoted** | G-2; also depends on the zoning-terminology correction the blueprint raises (`RISK-10`: SR1/SR2 → R1/R2) |
| `RM-016` | GTM wedge 3 — displace agencies spending "R15,000+/mo on Lightstone tokens" at 50 % lower cost | **not promoted** | Incumbent-spend claim is on the report's exclusion list (`08:163`); **HYPOTHESIS** |
| `RM-017` | Phase 1 (Weeks 1–4): `REV-01` + `REV-06` + `IMP-001`; "R250k ARR + R50k transactional" | **not promoted** | Contradicted by `CONFLICT-002` (zero billing code) and by `CONFLICT-007`; ARR figures **HYPOTHESIS**. Its `IMP-001` label collides with the spine's `IMP-001` = authorization parity (`09:146`) |
| `RM-018` | Phase 2 (Weeks 5–8); "R750k ARR + 150 Pro subscribers" | **not promoted** | Same as above; its DAMS assistant is mis-tagged `REV-06` (`09:149-150`) |
| `RM-019` | Phase 3 (Weeks 9–12); "R2.2M+ ARR Institutional Scale" | **not promoted** | Cites `REV-08` ("C3 Infrastructure Risk Overlay"), which is **undefined in the source** (`09:147`) — unreconcilable, so nothing was imported |
| `RM-020` | Immediate next step: ship `REV-01` + autocomplete badges | **not promoted** | Superseded inside this tree by `DEC-001` (year-round dossier anchor) and `CONFLICT-001`; retained as provenance of the earlier position |

---

## 6. Pricing & Economics Rows — Held as HYPOTHESIS (31 `CFR-P` + blueprint `CFB-P` + roadmap tiers)

### 6.1 `SRC-026` pricing rows — all 31, each exactly once
`CFR-P01`, `CFR-P02`, `CFR-P03`, `CFR-P04`, `CFR-P05`, `CFR-P06`, `CFR-P07`, `CFR-P08`, `CFR-P09`, `CFR-P10`,
`CFR-P11`, `CFR-P12`, `CFR-P13`, `CFR-P14`, `CFR-P15`, `CFR-P16`, `CFR-P17`, `CFR-P18`, `CFR-P19`, `CFR-P20`,
`CFR-P21`, `CFR-P22`, `CFR-P22a`, `CFR-P23`, `CFR-P24`, `CFR-P25`, `CFR-P26`, `CFR-P27`, `CFR-P28`, `CFR-P29`,
`CFR-P30`.

| Group | Rows | Disposition (uniform) | Held At |
|---|---|---|---|
| Tier price points | `CFR-P01`–`CFR-P05` | **HYPOTHESIS (unvalidated), not promoted.** None adopted into `04` §3, which prints a different regime | `RES-012` |
| Packaging rules (VAT/expiry of "unlimited" promises, annual discount, upgrade trigger) | `CFR-P06`–`CFR-P08` | **HYPOTHESIS**; the *discipline* (no unlimited reports/AI/licensed data) adopted as a constraint on `ENAB-005`/`ENAB-017` | `RES-012` |
| Provider capability (Payfast recurring billing) | `CFR-P09` | **Provider capability cited; CapeWise integration explicitly not established.** Not a decision | `RES-005` (OPEN), `CONFLICT-011` |
| Source-acknowledged conflicting prices (R299 / R1,190 / R3,950 / R999 / R2,999) | `CFR-P10` | **Conflict recorded, not reconciled.** C1/C2 are Notion pages the report itself marks unverified; neither is in this repository | `RES-012`, `CONFLICT-010` item 1 |
| Third-party competitor prices (Lightstone R138/R175; CMA Info R680+R85; City free calculator) | `CFR-P11`–`CFR-P13`, `CFR-P30` | **Market evidence cited by the source — not CapeWise prices and not customer demand.** May constrain a price; may never be restated as one | `RES-011` |
| Per-item price mechanisms with no amount (comps, alerts, batches, assembly, API, handoff, briefs, partners) | `CFR-P15`, `CFR-P16`, `CFR-P19`, `CFR-P20`, `CFR-P21`, `CFR-P23`, `CFR-P24` | **HYPOTHESIS with no figure to import** — the source prints mechanism only; `08:848-849` confirms amounts are TBD | `RES-011`, `RES-012` |
| Dossier & rates-review test prices | `CFR-P14`, `CFR-P17` | **HYPOTHESIS** ("Test R249…") — the word *test* is load-bearing and preserved | `RES-011` |
| Feasibility tier-earning & referral/annual-agreement bases | `CFR-P18`, `CFR-P22`, `CFR-P22a` | **HYPOTHESIS**; referral fee legality unresolved | `RES-015`, `RES-014`, `RES-020` |
| MRR/ARR scenario table & unit-cost illustration & 70 % guardrail & payback formula & phase gate | `CFR-P25`–`CFR-P29` | **Arithmetic-verified by the mirror but assumption-invalid** — "not a sales forecast", "Every cost below is hypothetical". **No figure imported into any planning row**; all four conflict with `10` §4's operator targets | `CONFLICT-007`, `RES-012`, `RES-013`, `RES-017` |

### 6.2 `SRC-025` and `SRC-027` pricing rows
`CFB-P01` (Lightstone R770 / R1,995, source-cited external observation), `CFB-P02` (R149–R499 dossier),
`CFB-P03` (R499 / R999–R1,499 "working hypothesis"), `CFB-P04` (R2,999 Developer "working hypothesis"),
`CFB-P13` (R499–R1,999 feasibility report), plus the roadmap tier table `RM-003`–`RM-006` (§5 above) and the
roadmap's ARR milestones (`RM-017`–`RM-019`, §5 above).
**Disposition: all held as HYPOTHESIS; none promoted.** Every CapeWise figure above is contradicted by every
other source in the set, which is precisely why `RES-011`/`RES-012` exist and why `04` §3 now carries a
warning rather than a number of record. The blueprint's own preamble is the governing quote: "Those numbers
remain useful as pricing hypotheses, not facts." (`07:382`).

---

## 7. Balance Sheet — Nothing Silently Dropped

| Disposition | Count | Items |
|---|---|---|
| **Promoted into new planning IDs** | 5 `PBI-` (`PBI-021`–`PBI-025`) + 2 `ENAB-` (`ENAB-017`, `ENAB-018`) | from `RET-02/03/05/06`, `CFR-003`, `CFR-074`/`COM-08`, `CFR-020`/`COM-05` |
| **Promoted into new research IDs** | 10 `RES-` (`RES-011`–`RES-020`) | from `CFR-011`, `CFR-014`, `CFR-016`, `CFR-017`, `CFR-041`, `CFR-085`, `CFR-089`(part), `MOAT-01`, `CFR-P01`–`P30`/`COM` packaging, `CFR-069`/`CFR-109`–`113` measurement |
| **Mapped to existing planning IDs** | majority of `CFR-001`–`CFR-020`, all `RET-##`, all `COM-##`, 9 of 10 blueprint `REV-##`, 5 of 6 roadmap `REV-##`, all 10 blueprint `RISK-##`, most `CFR-02x`–`CFR-09x` | see §3–§5 |
| **Explicitly NOT promoted, with reason** | every remaining row | see §3, §4, §5, §6 and `09` §5 |
| **Held as conflict** | 8 defects in `CONFLICT-010` + `CONFLICT-011` + narrowed `CONFLICT-008` | register-vs-mirror attribution, `REV-`/`COM-`/`RISK-`/`ENT-` namespace collisions, three scoring models, two dangling `FEAT-` IDs, watchlist coverage gap, PSP decision |
| **Pricing/economics rows** | 31 `CFR-P` + `CFB-P##` + `RM-003`–`RM-006` + `RM-017`–`RM-019` | **100 % retained as HYPOTHESIS; zero adopted as planning figures** |

**Honest limit of this table:** the disposition column records what the *documents* support. It was not verified
against application code (this task is docs-only by mandate), so every "mapped" row asserts only that a planning
ID exists for the concept — **not** that the capability is implemented. `CURRENT` was never inferred from a
mirror's "PDF-claimed status" anywhere in §3–§6.

---
## 8. PBI-014 requirements to planned proof (2026-10-13)

Owner sources: [canonical FEAT-COLL-001](../features/collaboration/FEAT-COLL-001-deals-pipeline-crm.md), [conditional plan](../plans/2026-10-13-pbi-014-deals-stage-validation-and-team-activity.md), [Proposed ADR-005](../decisions/ADR-005-deal-workflow-and-activity-atomicity.md), [QDR-019..025](../engineering/DECISION-RECORDS.md#qdr-019--pbi-014-planning-selection). PRD-FR-028 is evidence provenance; the prior deals attribution was incorrect. This amendment changes no import crosswalk row or commercial figure.

| Requirement / contract | Acceptance | Plan task / future proof |
|---|---|---|
| PRD-FR-012, FLOW-008, FR-COLL-002/006 | AC-014-01/04 | Tasks 1–3 graph, owner/admin authority, terminal reopen and atomic history; Task 5 all UI stage paths. |
| FR-COLL-001/008, TRD-SEC-003, DB-CON-004, DB-ENT-016 | AC-014-02/08 | Tasks 3–4 real membership/API/client-rules tests; Task 6 two-tenant board/activity isolation. |
| FR-COLL-003, QDR-023/024 | AC-014-03/04 | Tasks 1/3 stable three-code no-waiver/missing/duplicate/custom target gate, reopen cases and decoder-preserved mark-lost/earlier-target exemptions; Tasks 4–5 protected metadata and attestation recovery. |
| FR-COLL-005/007, DB-ENT-016 | AC-014-05/06 | Tasks 2–3 digest-bound replay, committed reopen replay without eligibility recheck, stale version, no-op and atomic activity/receipt/required audit failure/retry. |
| Reliability/accessibility, FR-COLL-002 | AC-014-07/09 | Tasks 4–6 distinct accepted/rejected/unknown bulk outcomes, after-commit lost-response reconciliation with original command IDs, newest-snapshot confirmed-rejection rollback, keyboard/focus/announcements, ten UI states, bounded pagination and two-session latency measurement. |
| FR-COLL-009, legacy/capacity | AC-014-10 | Task 0 accepted decisions; Tasks 2–3 preserve ambiguous legacy/overflow records; Task 7 compatibility and rollback barrier. |
| IMP-012, ENAB-005, RES-013/RES-017/MS-08 | Definition of Ready | Task 0 explicit dispositions and execution authority. No dependency/research PASS inferred from plan completion. |
| FR-COLL-004 dossier memo | Separate existing feature scope | PDF/rates changes and implementation certification excluded from this assignment. |

All proof above is **planned / NOT RUN**. Documentation linkage is evidence of planning traceability, not implementation, deployed security, statutory authenticity or commercial validation.

---

## Portfolio reconciliation — 2026-10-15

The actual six-round interview (QDR-026–049) and exact Markdown authorization (QDR-050) govern this amendment. [FEAT-COMM-002](../features/commercial/FEAT-COMM-002-pay-per-export-checkout.md) owns the R200 **total payable** standard agent planning/source brief; [conditional plan](../plans/2026-10-15-first-r200-customer-wedge-and-open-mcp-plan.md) is preparation-only. No current rates estimate, statutory clearance, certified valuation, mandatory MCP/AI, automatic subscription or public cryptographic promise. P0 trust/security retains precedence. [Document 15](15-NEXT-WORK-QUEUE.md) remains dispatch authority; documentation approval does not grant implementation or charging authority.

### Portfolio decision-to-proof crosswalk

| Intent / evidence | Feature / owner | Backlog / source | Required next proof |
|---|---|---|---|
| QDR-026–029 buyer/promise/concierge/channel | COMM-002 + REP-001 | PBI-039 / SRC-046 | Eligible source brief useful to real independent agent; warm contact count remains unknown |
| QDR-030–033 differentiation/minimum/no current rates/refund | COMM-002 R200-AC-01/02/04/07 | PBI-039 / RES-001/011 | Matched identity, source-linked extent, useful dated fact before charge; paid failure refund |
| QDR-034–037 dates/reviewer/version/recipients | REP-001/002 | PBI-039, PBI-024 | Actual release checklist, ID/revision/private copy and buyer/client scope; no public seal claim |
| QDR-038–041 enquiry/accessibility/optional AI/NEXT | COMM-002, AI-001, COLL-001 | PBI-039/021/022/023/024; CW-PAR-005 supporting owner | No account enquiry, text parity, manual path and repeat-use proof before expansion |
| QDR-042–045 exact total/deadline/evidence/cost | COMM-002 | PBI-039 / RES-011/013/017 | R200 confirmed, agreed deadline, independent delivery/feedback/cash/time; sustainable ceiling unresolved |
| QDR-046–049 full cohort/extra paths/agent deferral/handover | 27 canonical FEAT owners + support/history | SPEC-UPDATE-027 | Fifty-path Markdown-only reconciliation, no protected/source/agent changes |
| QDR-050 exact documentation approval | Named 50 paths only | PBI-R200 → PBI-039; RES-022 MCP → RES-026 | Authorization bound, preserved baseline and unchanged external files |
| QDR-051 first-buyer deferral (2026-10-16) | `CONFLICT-023` | Both buyer candidates retained for research; estate-agent choice (QDR-026) superseded **for future work** | Selection happens only on discovery evidence; no offer copy or price may be authored from a deferred segment |
| QDR-054/QDR-056/QDR-059 separate-session buyer answers | CONFLICT-023, superseded here by QDR-060 | Preserve estate-agent selections as history; current package keeps both groups as research candidates and selects after discovery | Do not treat parallel-session selection as current package disposition |
| QDR-058 buyer arbitration (2026-10-16) | CONFLICT-023, superseded by QDR-060 for this package | Kept both groups as research candidates; select after discovery | Retained as decision history; no longer governs this package |
| QDR-060 current-task buyer arbitration (2026-10-16) | CONFLICT-023 resolved for this package | Keep estate agents and registered planners as research candidates; select after discovery | No segment selected; no demand or launch inferred |
| QDR-052 continuation gate (2026-10-16) | `CONFLICT-024` closed; `PBI-039` docs paused | 3 genuine paid-and-delivered orders + 12 logged conversations gate further wedge spec/plan authoring; single paid delivery stays the first-revenue milestone (`R200-AC-09`) | Corroborated independently by a second session; documentation pause does not gate read-only validation or factual correction |
| QDR-053 correction allowance (2026-10-16) | `SPEC-UPDATE-028` | Factual corrections and decision synchronization permitted; new wedge features, expanded specs and automation remain gated | Registry licence correction ratified as a one-off scope exception, not precedent |
| `SPEC-UPDATE-028` pre-sell integrity probe | `RISK-013`..`RISK-018`, `RES-027`/`RES-028`, `SRC-049`..`SRC-053` | `PBI-040` minted BLOCKED; pilot gates "Offer legality" + "Data reuse rights" added to Document 12 | Legal reserved-work list, SG/NGI deed, City written permission and current-year rates evidence remain unobtained; nothing here authorizes code, contact or charging |
| SRC-047 current billing/seal/MCP evidence | COMM-001, REP-001/002, DEV-001 | CAP-010/014/021/022/023 | Mounted behavior/artifact/provenance tests in future approved scope |
| SRC-048 external primary sources | Research, not implementation owner | RES-026 | Pin version/license/data/service, Cape Town quality/cost/security before integration |

---

## 9. Canonical Feature Ownership & Complete Portfolio Traceability (100% Accounting)

> **Governance Authority:** [docs/DOCUMENTATION_MAP.md §4.1](../DOCUMENTATION_MAP.md)  
> **Rule:** Every one of the 86 registered capabilities — 59 product capabilities (`CW-*`) and 27 technical capabilities (`CAP-*`) — and 24 technical enablers (`ENAB-*`) must map into exactly one of the **29 canonical feature owners (`FEAT-*`)** across 15 domains. This prevents documentation fragmentation, eliminates orphan capabilities, and preserves strict single-source-of-truth governance.

### 9.1 Canonical Feature Owner Inventory (29 Owners across 15 Domains)

| Canonical Feature ID | Product Domain | Title & Canonical Specification | Mapped Capabilities (`CW-*` / `CAP-*`) | Mapped Enablers (`ENAB-*`) | Primary PBIs | Target Delivery Wave |
|---|---|---|---|---|---|---|
| `FEAT-ADM-001` | Administration | [Route Authorization Parity](../features/administration/FEAT-ADM-001-route-authorization-parity.md) | `CW-ENT-001`, `CW-EXP-001`, `CAP-016` | `ENAB-001`, `ENAB-002` | `PBI-001`, `PBI-002` | `WAVE-0` |
| `FEAT-ADM-002` | Administration | [Tenant Invite Workflow](../features/administration/FEAT-ADM-002-tenant-invite-workflow.md) | `CW-ENT-002`, `CAP-017` | `ENAB-001`, `ENAB-003` | `PBI-019` | `WAVE-4` |
| `FEAT-AI-001` | AI Agent | [Spatial Planner Agent](../features/ai-agent/FEAT-AI-001-spatial-planner-agent.md) | `CW-AIX-001`, `CW-AIX-002`, `CW-AIX-003`, `CW-AIX-004`, `CAP-013` | `ENAB-017` | `PBI-023` | `WAVE-3` |
| `FEAT-COLL-001` | Collaboration | [Deals Pipeline CRM](../features/collaboration/FEAT-COLL-001-deals-pipeline-crm.md) | `CW-COL-001`..`005`, `CW-DEC-002`, `CAP-009` | `ENAB-003`, `ENAB-005` | `PBI-014`, `PBI-021`, `PBI-022` | `WAVE-3` (Blocked) |
| `FEAT-COLL-002` | Collaboration | [Deals Pipeline Stage Validation (Historical)](../features/collaboration/FEAT-COLL-002-deals-pipeline-stage-validation.md) | Stage validation historical brief | None | `PBI-014` | `WAVE-3` (Superseded) |
| `FEAT-COMM-001` | Commercial | [Subscription Entitlement Gateway](../features/commercial/FEAT-COMM-001-subscription-entitlement-gateway.md) | `CAP-021`, `CAP-022` | `ENAB-004`, `ENAB-005`, `ENAB-011` | `PBI-004`, `PBI-005` | `WAVE-1` |
| `FEAT-COMM-002` | Commercial | [Pay-Per-Export Checkout](../features/commercial/FEAT-COMM-002-pay-per-export-checkout.md) | `CAP-010`, `CAP-021` | `ENAB-004`, `ENAB-005`, `ENAB-017`, `ENAB-018` | `PBI-039`, `PBI-040` | Wave 0.5 (Concierge) / `WAVE-1` |
| `FEAT-COMM-003` | Commercial | [White-Label Branded Reports](../features/commercial/FEAT-COMM-003-white-label-branded-reports.md) | `CAP-010` (White-label styling) | `ENAB-006`, `ENAB-009` | `PBI-017` | `WAVE-4` |
| `FEAT-DATA-001` | Data Platform | [Offline Cadastre Vector Pipeline](../features/data-platform/FEAT-DATA-001-offline-cadastre-vector-pipeline.md) | `CW-DAT-001`..`004`, `CAP-001`, `CAP-015` | `ENAB-012` | `PBI-024` | `WAVE-2` |
| `FEAT-DEV-001` | Developer Platform | [Outbound MCP Server](../features/developer-platform/FEAT-DEV-001-outbound-mcp-server.md) | `CAP-014` | `ENAB-013` | `PBI-012` | `WAVE-3` |
| `FEAT-ENT-001` | Enterprise | [Immutable Audit Logging](../features/enterprise/FEAT-ENT-001-immutable-audit-logging.md) | `CW-ENT-003`, `CW-ENT-004`, `CW-ENT-005`, `CAP-018` | `ENAB-014` | `PBI-018` | `WAVE-4` |
| `FEAT-PERM-001` | Permitting | [Permit Feasibility Screener](../features/permitwise/FEAT-PERM-001-permit-feasibility-screener.md) | `CAP-026` | `ENAB-019`, `ENAB-023`, `ENAB-024` | `PBI-026`, `PBI-036`, `PBI-037`, `PBI-038` | `WAVE-3` |
| `FEAT-PERM-002` | Permitting | [Departure Risk Engine](../features/permitwise/FEAT-PERM-002-departure-risk-engine.md) | `CAP-027` | `ENAB-021`, `ENAB-023`, `ENAB-024` | `PBI-027`, `PBI-029` | `WAVE-3` |
| `FEAT-PERM-003` | Permitting | [Development Opportunity Matrix](../features/permitwise/FEAT-PERM-003-development-opportunity-matrix.md) | `CW-DEC-001`, `CW-DEC-003` | `ENAB-020` | `PBI-028`, `PBI-030`, `PBI-031` | `WAVE-3` |
| `FEAT-PERM-004` | Permitting | [Immutable Feasibility Dossier](../features/permitwise/FEAT-PERM-004-immutable-feasibility-dossier.md) | Dossier generation extensions | `ENAB-006`, `ENAB-022` | `PBI-032`, `PBI-033`, `PBI-035` | `WAVE-4` |
| `FEAT-PLAN-001` | Planning & Zoning | [DMS 2015 3D Massing Extrusion](../features/planning-zoning/FEAT-PLAN-001-dms2015-3d-massing-extrusion.md) | `CW-PLN-001`, `CW-PLN-002`, `CW-PLN-003`, `CW-MAP-005`, `CAP-005`, `CAP-006` | `ENAB-015`, `ENAB-016` | `PBI-008` | `WAVE-2` |
| `FEAT-PLAN-002` | Planning & Zoning | [Heritage Overlay Screener](../features/planning-zoning/FEAT-PLAN-002-heritage-overlay-screener.md) | `CW-PLN-004` | None | `PBI-013` | `WAVE-3` |
| `FEAT-PROP-001` | Property Intelligence | [Sectional Title Disambiguation](../features/property-intelligence/FEAT-PROP-001-sectional-title-disambiguation.md) | `CW-PAR-001`, `CW-PAR-002`, `CW-PAR-003`, `CAP-002`, `CAP-003`, `CAP-025` | `ENAB-012` | `PBI-015` | `WAVE-3` |
| `FEAT-PROP-002` | Property Intelligence | [Deeds Transfer Pipeline](../features/property-intelligence/FEAT-PROP-002-deeds-transfer-pipeline.md) | `CW-VAL-005`, `CAP-024` | `ENAB-010` | `PBI-020` | `WAVE-3` |
| `FEAT-REP-001` | Reports & Evidence | [Due Diligence Dossier](../features/reports-evidence/FEAT-REP-001-due-diligence-dossier.md) | `CW-PAR-004`, `CAP-010` | `ENAB-006`, `ENAB-009` | `PBI-007` | `WAVE-2` |
| `FEAT-REP-002` | Reports & Evidence | [Cryptographic Report Sealing](../features/reports-evidence/FEAT-REP-002-cryptographic-report-sealing.md) | `CAP-023` | `ENAB-007` | `PBI-006` | `WAVE-2` |
| `FEAT-RES-001` | Future Research | [Sub-Meter Satellite Change Detection](../features/future-research/FEAT-RES-001-sub-meter-satellite-change-detection.md) | `CAP-012` | None | Future Spikes | `WAVE-5` |
| `FEAT-RES-002` | Future Research | [Deeds Office E-Lodgement Integration](../features/future-research/FEAT-RES-002-deeds-office-e-lodgement-integration.md) | E-Lodgement exploratory | None | Future Spikes | `WAVE-5` |
| `FEAT-RES-003` | Future Research | [Synthetic Property Yield Underwriting](../features/future-research/FEAT-RES-003-synthetic-property-yield-underwriting.md) | Automated valuation models | None | Future Spikes | `WAVE-5` |
| `FEAT-SOL-001` | Solar & Storage | [Solar & Storage Intelligence](../features/solar/FEAT-SOL-001-solar-storage-intelligence.md) | `CW-ENV-006` | None | `PBI-041`..`PBI-050` | Unassigned (Level C) |
| `FEAT-SPAT-001` | Spatial Analysis | [Site Assembly Studio](../features/spatial-analysis/FEAT-SPAT-001-site-assembly-studio.md) | `CW-PLN-005`, `CW-SPA-001`, `CW-SPA-002`, `CW-SPA-003`, `CW-SPA-004`, `CAP-007`, `CAP-011` | `ENAB-005` | `PBI-009` | `WAVE-2` |
| `FEAT-SPAT-002` | Spatial Analysis | [Environmental Hazard Screening](../features/spatial-analysis/FEAT-SPAT-002-environmental-hazard-screening.md) | `CW-ENV-001`..`005`, `CW-SPA-005` (`005` `PROPOSED`, no PBI) | None | `PBI-016` | `WAVE-3` |
| `FEAT-VAL-001` | Valuation | [Statutory Rates Objection Pack](../features/valuation/FEAT-VAL-001-statutory-rates-objection-pack.md) | `CW-VAL-001`, `CW-VAL-003`, `CAP-004` | `ENAB-006`, `ENAB-007` | `PBI-003`, `PBI-010` | `WAVE-2` |
| `FEAT-VAL-002` | Valuation | [Automated Valuation CMA](../features/valuation/FEAT-VAL-002-automated-valuation-cma.md) | `CW-VAL-002`, `CW-VAL-004`, `CAP-008` | None | `PBI-011` | `WAVE-2` |

### 9.2 Complete Capability-to-Feature Crosswalk (59 `CW-*` Capabilities Mapped)

Every capability from `docs/product/feature-registry.md` and `docs/planning/02-CURRENT-CAPABILITY-MATRIX.md` maps to a canonical feature owner:

| Domain | Capability ID Range | Capability Descriptions | Canonical Feature Owner (`FEAT-*`) |
|---|---|---|---|
| **Property (`PAR`)** | `CW-PAR-001`..`003` | Cadastral search, parcel identity card, statutory badge bar | `FEAT-PROP-001` |
| | `CW-PAR-004` | Due diligence PDF export | `FEAT-REP-001` |
| | `CW-PAR-005`..`006` | Bookmarks, notes, multi-parcel portfolio summary | `FEAT-COLL-001` |
| **Planning (`PLN`)** | `CW-PLN-001`..`003` | Base zone lookup, zoning envelope, development rights card | `FEAT-PLAN-001` |
| | `CW-PLN-004` | Heritage overlay detection | `FEAT-PLAN-002` |
| | `CW-PLN-005` | Site Assembly Studio consolidation | `FEAT-SPAT-001` |
| **Valuation (`VAL`)** | `CW-VAL-001`, `CW-VAL-003` | CoCT statutory rates computation (`coctFY2025`), UDZ simulator | `FEAT-VAL-001` |
| | `CW-VAL-002`, `CW-VAL-004` | Comparable sales finder (CMA), AI market valuation (AVM) | `FEAT-VAL-002` |
| | `CW-VAL-005` | Transaction history & deeds feed | `FEAT-PROP-002` |
| **Environment (`ENV`)** | `CW-ENV-001`..`005` | Flood hazard, air quality/wildfire, 500m buffer, solar potential, NDVI change detection (`005` is `PROPOSED`/`DEFER`) | `FEAT-SPAT-002` |
| | `CW-ENV-006` | Solar & storage intelligence (`PLANNED`, Level C) | `FEAT-SOL-001` |
| **Map & Layers (`MAP`)** | `CW-MAP-001`..`004`, `006` | Cadastral canvas, layer panel, action pill, workspace, presets | Core GIS Platform (Governed by `FEAT-ADM-001` / `FEAT-DATA-001`) |
| | `CW-MAP-005` | 3D terrain + building extrusion | `FEAT-PLAN-001` |
| **Spatial (`SPA`)** | `CW-SPA-001`..`004` | Geometry drawing, distance/area measurement, geodesic buffer, overlap | `FEAT-SPAT-001` |
| | `CW-SPA-005` | OSM Overpass spatial queries | `FEAT-SPAT-002` |
| **Decision (`DEC`)** | `CW-DEC-001`, `CW-DEC-003` | Feasibility summary, multi-parcel scenario comparison | `FEAT-PERM-003` |
| | `CW-DEC-002` | Deals Kanban CRM pipeline | `FEAT-COLL-001` |
| **AI Capabilities (`AIX`)**| `CW-AIX-001`..`004` | GIS spatial agent, market chat, parcel insight, Firebase AI Logic | `FEAT-AI-001` |
| **Collaboration (`COL`)** | `CW-COL-001`..`005` | Projects workspace, drawings, tasks, team panel, watchlists | `FEAT-COLL-001` |
| **Data Platform (`DAT`)** | `CW-DAT-001`..`004` | CoCT ArcGIS REST, Azure Blob, OSM geocoder, data health dashboard | `FEAT-DATA-001` |
| **Enterprise (`ENT`)** | `CW-ENT-001` | Multi-tenant RBAC | `FEAT-ADM-001` |
| | `CW-ENT-002` | Tenant admin panel | `FEAT-ADM-002` |
| | `CW-ENT-003`..`005` | Super admin dashboard, GA4 consent, impersonation audit logs | `FEAT-ENT-001` |
| **Experience (`EXP`)** | `CW-EXP-001`..`005` | WCAG focus ring, responsive canvas, clear-center, onboarding, states | `FEAT-ADM-001` |
| **PermitWise (`PERM`)** | `CAP-026`..`027` | Rights matrix surface, departure delta & blocker scenarios | `FEAT-PERM-001`, `FEAT-PERM-002` |

### 9.3 Complete Technical Enabler Crosswalk (24 Enablers Mapped)

Every enabler from `docs/planning/06-TECHNICAL-ENABLER-BACKLOG.md` maps directly to its governing feature owner:

| Enabler ID | Title | Governing Feature Owner (`FEAT-*`) | Target Delivery Wave |
|---|---|---|---|
| `ENAB-001` | Express API Route Authorization & Guard Parity | `FEAT-ADM-001`, `FEAT-ADM-002` | `WAVE-0` |
| `ENAB-002` | Privilege Escalation Closure & Secure Invite Minting | `FEAT-ADM-001` | `WAVE-0` |
| `ENAB-003` | Multi-Tenant Firestore Security Rules Hardening | `FEAT-ADM-002`, `FEAT-COLL-001` | `WAVE-0` |
| `ENAB-004` | Provider-agnostic payment plumbing | `FEAT-COMM-001`, `FEAT-COMM-002` | `WAVE-1` |
| `ENAB-005` | Entitlement and quota middleware | `FEAT-COMM-001`, `FEAT-COMM-002`, `FEAT-COLL-001` | `WAVE-1` |
| `ENAB-006` | PDF assembly plumbing (`pdf-lib`) | `FEAT-REP-001`, `FEAT-COMM-003`, `FEAT-VAL-001` | `WAVE-1` |
| `ENAB-007` | Canonical JSON hash/store/lookup | `FEAT-REP-001`, `FEAT-REP-002`, `FEAT-VAL-001` | `WAVE-2` |
| `ENAB-008` | Automated Vitest / Playwright CI Testing Pipeline | Quality Architecture (Platform-wide) | `WAVE-1` |
| `ENAB-009` | Dynamic PDF Watermark Injection for Preview Tiers | `FEAT-COMM-001`, `FEAT-COMM-003`, `FEAT-REP-001` | `WAVE-1` |
| `ENAB-010` | Asynchronous Background Job & Webhook Worker | `FEAT-PROP-002` | `WAVE-2` |
| `ENAB-011` | Transactional Email Service (SendGrid / Postmark) | `FEAT-COMM-001` | `WAVE-1` |
| `ENAB-012` | Scheduled Cadastre-to-Algolia Sync Pipeline | `FEAT-DATA-001`, `FEAT-PROP-001` | `WAVE-2` |
| `ENAB-013` | Outbound MCP API Key Auth & Rate Limiter | `FEAT-DEV-001` | `WAVE-3` |
| `ENAB-014` | Immutable Audit Logging Stream (`/tenants/{tenantId}/auditLogs`) | `FEAT-ENT-001` | `WAVE-4` |
| `ENAB-015` | WebGL & Three.js 3D Bundle Budget & LOD Optimization | `FEAT-PLAN-001` | `WAVE-2` |
| `ENAB-016` | In-Memory Cache (Redis) for Spatial API Responses | `FEAT-PLAN-001` | `WAVE-3` |
| `ENAB-017` | Tenant-Attributed Usage, Cost & Metering Ledger | `FEAT-COMM-001`, `FEAT-COMM-002`, `FEAT-AI-001` | `WAVE-1` |
| `ENAB-018` | Commercial Funnel & Order-Ledger Instrumentation | `FEAT-COMM-001`, `FEAT-COMM-002` | `WAVE-1` |
| `ENAB-019` | Asynchronous Feasibility Assessment Job Queue | `FEAT-PERM-001` | `WAVE-3` |
| `ENAB-020` | Cadastral Lineage Graph & Assembly Store | `FEAT-PERM-003` | `WAVE-3` |
| `ENAB-021` | Spatial Risk Vector & Hard Blocker Pipeline | `FEAT-PERM-002` | `WAVE-3` |
| `ENAB-022` | Tamper-Evident Feasibility Cryptographic Seal Engine | `FEAT-PERM-004` | `WAVE-4` |
| `ENAB-023` | PermitWise Route Authorization Parity & Fail-Closed Guards | `FEAT-PERM-001`, `FEAT-PERM-002` | `WAVE-3` |
| `ENAB-024` | PermitWise Test Executability in Quality Gate and CI | `FEAT-PERM-001`, `FEAT-PERM-002` | `WAVE-3` |

---

## 10. Delivered-change trace — merges to `master` 2026-10-26 (added 2026-10-27)

Duty 11 (`AGENTS.md` §19.14) requires a changed feature to update this matrix. This is the smallest trace that
keeps the delivered work visible: one row per merged PR, pointers instead of restatement. **Merge-gate caveat
(`RISK-019`, `DEC-018`):** hosted CI recorded no result on these heads, so every row below is *local-gate evidence
plus an operator `--admin` bypass*, never a CI pass. Statuses use the shared vocabulary (VERIFIED / PARTIAL /
UNKNOWN).

| Merged change | Planning owner (`FEAT-*` / `PBI-*` / `ENAB-*`) | Trace evidence | Status and remaining proof |
|---|---|---|---|
| PR #495 `e1583a8` — PBI-032 dual-profile dossier engine + seal registration, with the PBI-039 payment surface | `FEAT-PERM-004` / `PBI-032`; `FEAT-COMM-002` / `PBI-039` | `server.ts` dossier route, `src/services/permitwise/dossierSealMapping.ts`, `scripts/pbi032.*` + `scripts/pbi039.payment_gateway.test.ts`, wired at `package.json:15`; contract section in [`docs/API_CONTRACTS.md`](../API_CONTRACTS.md); amendment record `SPEC-UPDATE-039` | `PARTIAL` — owner explicitly overrode the prior HOLD on the payment half; live PSP still gated by `RES-005`/`CDG-01`, checkout remains 503-by-default (`RISK-017`), and the `RISK-013`/`RISK-014` integrity defects are unresolved. Browser/E2E proof NOT RUN. |
| PR #496 `3629a23` — `src/utils/__tests__/memoSpatial.test.ts` (`bboxKey` coverage) wired into `test:quality` | `ENAB-008` (CI test pipeline) / `ENAB-024` (test executability) | `package.json:15`; suite count 88 → 89 as reported 2026-10-26 | `PARTIAL` — supersedes the stuck Jules session `6353625350482163405`; local run only (`RISK-019`). |
| PR #498 `cb46760` — four latent CI defects in `.github/workflows/` | `ENAB-008`; delivery integrity `RISK-019` | `jules-pr-reconcile.yml` (unguarded `gh api /rulesets` aborting the reconcile job under `bash -e`; `UPDATE_EXIT=$?` after a bare assignment aborting the branch-update sweep), `lighthouse-ci.yml:106` (`PORT: 3001`, since `server.ts:332` falls back to `3000`), artifact names embedding `matrix.url`, stale `codeql.yml` `FILE:` header | `PARTIAL` — **none of these caused today's red CI** (that is the runner outage, `RISK-019`); they are correctness fixes found while diagnosing it. No workflow has run green since. |
| PR #499 `e99a3a2` — advisory clearance + `pnpm-lock.yaml` deletion | `ENAB-008`; `AGENTS.md` §1 npm-only policy | `package-lock.json`, `PROJECT_STRUCTURE.md` inventory row; registered as `SPEC-UPDATE-040` | `VERIFIED` in source (`npm audit` reports 0 at `e99a3a2`, re-read 2026-10-27); Dependabot pnpm-flavoured edits stop only once the default-branch lockfile inventory refreshes — not re-checked here. |
| PR #500 `8187663` — `impersonation_logs` client `create` denied | `FEAT-ENT-001` / `PBI-018`; `ENAB-003`; risks `RISK-020` | `firestore.rules:216` (`allow create: if false;`), Admin SDK writer `server.ts:8693`, corrected `scripts/firestore_rules.static.test.ts`; registered as `SPEC-UPDATE-041` | `PARTIAL` — `VERIFIED` as a merged static contract, `UNKNOWN` as deployed enforcement until `firebase deploy --only firestore:rules` (Document 15 §1.D). The static suite is **not** in `test:quality`; run it with `npx tsx --test scripts/firestore_rules.static.test.ts`. |
| Dependabot PRs #492 `a3d526f`, #493 `4805a50`, #494 `8326c15`, #497 `22991d2` (squash-merged after local gating); #491 closed by Dependabot as superseded by #497 | `ENAB-008` / supply-chain posture (`12-QUALITY-GATES.md`) | commit shas above | `PARTIAL` — local gating only; the hosted `CI & Security Checks` context never recorded on these heads (`RISK-019`). |

---

## 11. Planning-only continuity — 2026-10-31

The owner selected **PBI-015 / PBI-028 / PBI-013** for a bounded planning batch
([QDR-077/078](../engineering/DECISION-RECORDS.md#qdr-077--bounded-planning-batch-2026-10-31)).
This is not an implementation claim, task lock or queue promotion. PBI-016 remains in the
historical scope outside this batch; its `DATA-007` gate is unchanged.

| Owner | Existing artifact and verified planning discrepancy | Remaining transition |
|---|---|---|
| FEAT-PROP-001 / PBI-015 | `19cd853:docs/plans/2026-10-21-feat-prop-001-sectional-title-disambiguation-tdd-plan.md` already exists on the planning branch; absence in this baseline is checkout divergence, not a missing plan. | Recover/reconcile that owner and the recorded scheme–erf/PQ/EUA/refresh intent in a subsequent planning unit. RES-004/licensing and implementation approval remain open. |
| FEAT-PERM-003 / PBI-028 | [Existing plan, current qualification](../plans/2026-10-15-pbi-028-opportunity-scoring-engine.md#recovered-interview-intent-and-acceptance-delta--2026-10-31) now acknowledges demo-store wiring and records the parking-evidence, per-use and confidence gaps. | Remains PARTIAL/BLOCKED; no Proposed ADR ratified, source gate cleared or product task claimed. |
| FEAT-PLAN-002 / PBI-013 | `19cd853:docs/plans/2026-10-30-feat-plan-002-heritage-overlay-screener-tdd-plan.md` already exists; a new competing screener plan is unnecessary. | Recover/reconcile the owner and age-warning, zone/site inheritance and refresh intent. DATA-006, RES-007 and legal wording/evidence remain open. |

The separate [map criterion continuation](../performance/06-PERFORMANCE-FINDINGS.md#2026-10-31-acceptance-criterion-continuation)
records desktop median ≥89, **not** a fourth batch feature or a measured pass.
`SPEC-UPDATE-064` records this documentation unit; `SPEC-UPDATE-063` remains on `19cd853`
with the original plan-restoration evidence and is not silently duplicated here.

## 12. Queue-integrity and evidence-honesty corrections — 2026-10-31

Documentation-only pass inside the same approved planning batch (QDR-077/QDR-078/QDR-080). **No capability status,
queue membership, blocker state, or ADR disposition was changed.** Recorded in `SPEC-UPDATE-069`.

| Concern | Canonical owner now | What was corrected | Traceability effect |
|---|---|---|---|
| `PERF-005` dispatch authorization | `01-EVIDENCE-AND-SOURCE-REGISTER.md` §3 **`CONFLICT-025` (UNRESOLVED)** | Three same-dated 2026-10-31 records disagree on whether the exhausted attempt budget was renewed: QDR-079 `DECISION-RECORDS.md:917` (not renewed, no implementation or publication authorized) vs `15-NEXT-WORK-QUEUE.md:79-82` and `06-PERFORMANCE-FINDINGS.md:266` (reset by explicit owner authorization). Registered without an adopted side; §1.A row retained and marked dispatch-suspended. | §1.A `NOW READY` now states plainly that it contains **no dispatchable row**. No requirement, feature, or wave moved. |
| Measurability of the ≥89 acceptance criterion | `06-PERFORMANCE-FINDINGS.md` PERF-005 addendum | No script asserts the threshold; the last two local-preview **desktop** Lighthouse attempts returned null LHRs (`:712-713`); hosted CI has recorded no required-check result since 2026-10-22 (`RISK-019`). Historical metrics and the "attempt limit reached" line preserved verbatim per §19.14 duty 7. | Prevents a green gate run being read as criterion satisfaction (`CW`/`CAP` rows unchanged). |
| `PBI-015` queue membership | `15-NEXT-WORK-QUEUE.md` §1.C `RESEARCH FIRST` (single authoritative row) | `PBI-015` was listed simultaneously in §1.B `NEXT` #1 and §1.C; §1.B #1 is now labelled a plan-coverage pointer granting no dispatch authority, consistent with `RES-004` `IN_PROGRESS` whose remaining step is an owner-gated manual vendor RFI. | Removes a false second dispatch candidate; `FEAT-PROP-001` status unchanged (`PLAN_DRAFT`, blocked). |
| `PBI-028` priority score drift | `05-PRODUCT-BACKLOG.md:97` (45) + plan `:22`/`:45`, reconciled by `DEC-PERM028-12` | The §1.D claim that the score "differs between Document 05 (45) and the plan/queue (48)" was removed as stale — `48/60` occurs nowhere in the repository. The real remaining gate is `ADR-0025` weight ratification, which stays Proposed. | `FEAT-PERM-003` / `PBI-028` remains `PARTIAL/BLOCKED`; no ADR ratified. |
| `RES-007` had no research record | `docs/research/RES-007-hwc-structure-age-access-research.md` (new), linked from `07-RESEARCH-VALIDATION-BACKLOG.md:39` | The spike was tracked as `PLANNED` with no file, while the only HWC §34 RFI and safe-harbor copy sat in another agent's uncommitted draft. Transcribed with path + content-hash provenance and an explicit **NOT STARTED** execution record; every named data asset and licensing instrument remains unverified, and the disclaimer copy is unapproved pending `RES-022`. | `PBI-013` / `FEAT-PLAN-002` keeps its `RESEARCH FIRST` gate; the artifact makes the gate legible rather than clearing it. |
| Evidence claims of `SPEC-UPDATE-067` | `SPEC-UPDATE-069` correction table | An unwired suite (`ActiveVectorLayer.test.ts`, absent from the hardcoded `package.json:15` list — baseline `test:quality` reported 134/134 *excluding* it) was reported inside "All quality gates passing"; PERF-007 was declared "Implemented" while uncommitted on a branch with no upstream, with a fallback event that nothing dispatches and a tile-first default that routes cadastre traffic to the unauthenticated `server.ts:5233` endpoint its own findings doc says must be fixed first. Corrected **by append**; the 067 entry was not edited, since it is another agent's in-flight work. | Stops an unverified implementation being inherited as fact by the next session (`§02` capability matrix integrity rule). |

**Competing-document observation (unresolved, owner decision — deliberately not acted on).** §11 already recorded that
"a new competing screener plan is unnecessary" for `PBI-013`. Two untracked drafts in `docs/planning/`
(`2026-10-31-pbi-013-heritage-prerequisite-spec.md`, `2026-10-31-pbi-015-sectional-title-ddl-spec.md`) nonetheless
re-state material already owned by the `docs/plans/` owner plans and by the canonical
`docs/features/planning-zoning/FEAT-PLAN-002-heritage-overlay-screener.md`, self-declare `AUTHORITY: High`
(unsupported for a planning draft under `docs/AGENTS.md` §19.4), and the PBI-013 draft's gate G-0.6 mandates a new
`scripts/pbi013.heritage_screener.test.ts` that the owner plan explicitly rejects ("extends that script rather than
creating a parallel harness"). Their terminal home is an owner decision; this pass extracted only the `RES-007`
material and touched none of them.

**Concurrent-commit findings (recorded, not acted on) — see `SPEC-UPDATE-069`.** While this unit ran, the concurrent agent committed `23f2b7d`, which: implemented the §1.A `PERF-005` code whose row this pass marked dispatch-suspended, citing **QDR-080** as authorizing it although QDR-080 verbatim requires "zero-product-code safety"; claimed to codify **QDR-087/088**, neither of which exists (`DECISION-RECORDS.md` stops at QDR-084); authored two further `docs/planning/` feature specs for `PBI-016`/`PBI-038`, where QDR-077 `:897` preserves `PBI-016` outside this batch and `PBI-038` promotion still needs an explicit owner instruction naming the Plan ID; and removed the clause naming `SRC-062`/`SRC-063` as the primary-source evidence for the `R1`/`R2` discrepancy from the §1.D `PBI-038` row. It also committed its own `SPEC-UPDATE-068`, colliding with this entry's originally-allocated identifier — hence the renumber to **069**, and an expected three-file rebase conflict (`06`, `14`, `15`). Counter-balancing record: that commit's audit addendum reports Performance **56/100** and states plainly that **≥89 remains unmet**, classifying PERF-005 `PARTIAL / IN_PROGRESS` — an honest measurement, credited as such, though one headless score is not a three-run median.

## 13. Owner-plan completeness audit — 2026-10-31 (`SPEC-UPDATE-070`)

Second unit of the same approved planning batch (QDR-077/078/080). **Documentation-only: no capability status, queue membership, blocker state, or ADR disposition changed; no product code touched.** Three read-only auditors ran the PRAR-X 22-point plan checklist against the three batch owner plans and re-derived every citation from source.

| Trace | Evidence | Requirement status |
|---|---|---|
| **Prior verification claim was not satisfied.** `SPEC-UPDATE-066` recorded "verify every cited path/symbol/line … correct drift" as done. `PBI-013`'s own change note records the regression it actually performed — `checkHeritageStatus :79→:22`, `Grade :52→:12`, `scrubParcelData :122→:31`, `JobType :118→:39` — moving correct symbol pointers onto `FILE:` documentation-header blocks. 7 of 16 citations drifted likewise in `PBI-015`; `PBI-028` cites a wrong route line, a non-existent `AGENTS.md §12` mandate, and a dead anchor. | Plan change notes + per-file re-read | `REQ-TRACE-VERIFY` **UNVERIFIED → CORRECTED**. Treat all `file:line` refs in the three plans as unverified until re-run against a recorded SHA. |
| **Approved decisions were recorded without executable obligations.** QDR-082 (PBI-028) had no task, acceptance criterion, or test, while the code does the opposite — favourable imputation (`OpportunityScoringService.ts:478-484`, `:509-512`, `:527`, `:546`, `:419`), unconditional weights (`:647-652`), no `confidenceScore` (`:181-199`), `DATA_UNAVAILABLE` absent repo-wide. QDR-083 (PBI-013) was contradicted by a five-state enum the plan invented in §D.1. | Source inspection; `DECISION-RECORDS.md:931-940` | `REQ-PERM028-14` / `REQ-PLAN002-VERDICT` **NOT_IMPLEMENTED**, now expressed as plan **Task 6** and **T2c** with acceptance criteria. Still unauthorized. |
| **Prohibited outputs were being preserved, not removed.** The `PBI-013` plan asserted the legacy method "keeps passing unchanged", pinning `'clear'` (`HeritageService.ts:59`/`:181`/`:189`) which Pattern 2 and QDR-083 forbid and `PropertyPDFReport.tsx:399-404` already renders. Registry Pattern 5's "removed" claim was false on the line it described. | Both files read directly | `REQ-CONSULT-ADVISORY` **VIOLATED** in shipped code; retirement is now an acceptance-blocking task. No code changed by this unit. |
| **Two false completion claims retired.** `PBI-028` plan closed with "complete and verified" while the queue holds it `BLOCKED` and the backlog `PARTIAL`; and §4 instructed an agent to promote it to §1.A `NOW READY`. Both struck, with the owner-only rule cited (`§21.1`, protocol §8). | `15-NEXT-WORK-QUEUE.md:170`, `05-PRODUCT-BACKLOG.md:97` | Prevents a plan document from manufacturing its own dispatch authority. |
| **Competing-harness contradiction settled on evidence.** Draft G-0.6 demanded `scripts/pbi013.heritage_screener.test.ts`; the owner plan extends the tracked `scripts/test-planning-heritage.ts` (645 lines, own runner at `:90`). `test:quality` (`package.json:15`) contains neither. | Both files inspected | `REQ-TEST-NOPARALLEL` — owner plan prevails per §19.14 duty 8; recorded in new §C.3. Draft untouched. |
| **Feature readiness is now tracked separately from execution status and dispatch.** | `15-NEXT-WORK-QUEUE.md` §6 | New ledger, 8 items × 9 axes. Explicitly **not** a canonical status set and **not** authorization; states the test-failure rule ("cannot run → report blocker, never mark verified"). |

**Readiness outcome for the batch:** `PBI-015` `PLAN_INCOMPLETE` · `PBI-013` `PLAN_CONFLICTED → PLAN_INCOMPLETE` · `PBI-028` `PLAN_STALE → APPROVAL_MISSING`. All three remain `PLAN_DRAFT` behind external blockers (`RES-004`, `RES-007`/`DATA-006`, `ADR-0025`). **No open PR conflicts any batch feature** (open set: #536, #534, #533, #532, #530), so the "resolve conflicting PR first" condition is not triggered. §1.A still contains no dispatchable row, and this audit **added** reasons not to dispatch: two plans would have produced contracts contradicting owner-approved decisions if executed as written.

**Recorded, not edited (owner decisions):** `AGENTS.md` §11 still describes `test:quality` as a single-file command and never mentions `test:authz`/`test:domain`/`test:unit`/`test:all` (PR #515's "119 suites" claim is satisfied via `test:all`) — root-handbook changes are outside QDR-078 scope and §17 treats that file as security-sensitive. `HeritageService.ts:59`'s `'clear'` literal stays in code. The four competing `docs/planning/` drafts stay in place.

## 14. Unrecovered work and recovered owner decisions — 2026-10-31 (`SPEC-UPDATE-071`)

RESUME MODE unit. **No status, wave, ownership edge, or queue membership changed.**

| Trace | Evidence | Disposition |
|---|---|---|
| RESUME MODE's prescribed inputs are absent | `docs/plans/ACTIVE_TASK.md` and `docs/plans/TASK_LEDGER.md` do not exist (direct path check + `git ls-files`) | Recorded in queue §7 preamble. Real resume sources named: this queue, `14-…REGISTER.md`, `DECISION-RECORDS.md`, `.ai-memory/`. No competing ledger created (§19.14 duty 8) |
| Owner decisions lost to a plan restructuring | `PBI-016`: four interview decisions exist **only** in untracked `2026-10-30-pbi-016-flood-coastal-screener-tdd-plan.md` (`0e737dbf…`). `grep` across tracked `docs/` = 0 hits for "percentage affected", "separate layers", "User Interview Decisions"; the committed canonical plan kept only the return-period values | Transcribed verbatim into queue §7.2 with provenance + integration instruction. **Intent, not authorization** — `PBI-016` remains §1.D `BLOCKED` on `DATA-007` and outside the batch per QDR-077 `:897` |
| Same loss mode has already occurred once | `19cd853` restored five `PLAN_DRAFT` plans byte-identically from dangling `1a2a764` | Justifies treating R-1 as live risk, not hypothetical |
| Work outside any trunk-reachable commit | R-1 three untracked plans (worktree `75b7509`, 4 behind trunk); R-2 this unit (uncommitted, branch has no upstream); R-3 `23f2b7d` local-only + 7 dirty files; R-4 **seven stashes**; R-5 four `backup/prerebase-*`; R-6 three redundant recovery branches; R-7 uninspected worktree | Registered with loss risk, owner, and safe continuation each. **Nothing deleted, moved, stashed, or committed.** R-3 declared hands-off pending `CONFLICT-025` |
| Unassessed | Whether the `PBI-013`/`PBI-015` orphans hold content beyond their tracked owners | Recorded as **UNKNOWN**, not as absent; hashes preserved for later comparison |

**Readiness unchanged:** §1.A still has zero dispatchable rows; every batch item remains `PLAN_INCOMPLETE` / `APPROVAL_MISSING` / `BLOCKED_ON_AUTHORIZATION_CONFLICT` (§6). Implementation stays unauthorized.

*End of Document 13 — End-to-End Traceability Matrix*
