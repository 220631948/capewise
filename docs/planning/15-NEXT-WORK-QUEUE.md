<!--
FILE: docs/planning/15-NEXT-WORK-QUEUE.md
PURPOSE: The active operational execution queue categorizing immediate engineering priorities into NOW READY, NEXT, RESEARCH FIRST, BLOCKED, LATER, and DEFERRED, plus program alignment against the PROPOSED 13-week overlay in Document 10.
LAST-VERIFIED: 2026-10-08
AUTHORITY: High (Active Work Dispatch)
CHANGE NOTES:
  - 2026-10-08 (Task #27, commercial-import reconciliation): §4 `LATER` gained the seven import-promoted rows
    (`PBI-021`…`PBI-025`, `ENAB-017`, `ENAB-018`) with an explicit note that **none is dispatchable** — no plan in
    `docs/plans/`, unscored by design, and gated behind `RES-011`…`RES-020`. §3 rule #1 updated: gap `G-4` /
    `CONFLICT-008` is closed for the `RET-` set, the rule itself is unchanged and still binding, and the remaining
    `GROW-`/`ENT-`/`MOAT-`/`REV-08`/`REV-10` families stay gaps by design. Added a standing caveat that
    `PBI-004`'s provider-naming does not settle `RES-005` (`CONFLICT-011`, OPEN).
  - 2026-10-08: added §3 program alignment (MS-01…MS-13 / CDG-01 mapping onto the existing NOW READY
    rows, with the two rules that a milestone may never pull work absent from these queues and that
    CDG-01 gates every monetizing item), §4 `LATER`, §5 `DEFERRED`. LATER/DEFERRED wave, status, and
    dependency values are transcribed from `05-PRODUCT-BACKLOG.md` rather than re-derived; one
    wave-label discrepancy between `05` and `10` is recorded there instead of silently corrected.
-->

# Document 15 — Next Work Queue

> **Status:** ACTIVE & AUTHORITATIVE  
> **Master Index:** [00-PLANNING-INDEX.md](00-PLANNING-INDEX.md)  
> **Operational Rule:** Autonomous implementation agents must **only** pull items from the `NOW READY` queue. Items in `NEXT`, `RESEARCH FIRST`, or `BLOCKED` must not be started without explicit unblocking.

---

## 1. The Active Work Queues

### A. `NOW READY` Queue (Zero Blockers — Immediate Engineering Execution)
*These items have complete specifications, zero unresolved dependencies, and verified implementation plans.*

| Queue Pos | Work Item ID | Title | Domain | Priority | Complexity | Owner Plan |
|---|---|---|---|---|---|---|
| **#1** | `PBI-001` | **Express Route Authorization Parity & Guard Coverage** | Security | `P0` | `M` | `06 §9 IMP-001` (`COMPLETED` on `feat/pbi-001-route-auth-parity`, 29/29 security & parity tests passed) |
| **#2** | `PBI-002` | **Close `/api/onboard` Privilege Escalation Vector** | Security | `P0` | `S` | `06 §9 IMP-002` (Implemented on `fix-p0-multi-tenant-isolation`, 28/28 contract tests passed) |
| **#3** | `PBI-004` | **Provider-Agnostic Commercial Checkout Engine** | Billing | `P1` | `L` | `docs/plans/2026-10-07-feat-comm-001-commercial-entitlement-gateway.md` (Implemented on `feat/pbi-004-005-commercial-entitlement-gateway`, 22/22 contract tests passed) |
| **#4** | `PBI-005` | **Server-Side Entitlement & Quota Guard Middleware** | Monetization | `P1` | `M` | `docs/plans/2026-10-07-feat-comm-001-commercial-entitlement-gateway.md` (Implemented on `feat/pbi-004-005-commercial-entitlement-gateway`, 22/22 contract tests passed) |
| **#5** | `PBI-007` | **Evidence-Sealed Due Diligence Dossier PDF Export** | Product | `P1` | `L` | `docs/plans/2026-10-07-feat-rep-001-due-diligence-dossier.md` (Integrated with requireEntitlement & ReportSealStore on `feat/pbi-007-evidence-sealed-dossier-pdf`) |

---

### B. `NEXT` Queue (Queued for Next Wave — Ready Upon Wave 0/1 Completion)
*Items that will immediately enter `NOW READY` once the current wave finishes.*

| Queue Pos | Work Item ID | Title | Domain | Priority | Prerequisite Blocker |
|---|---|---|---|---|---|
| **#6** | `PBI-006` | **Cryptographic SHA-256 Report Sealing Engine** | Security | `P1` | `COMPLETED` (Implemented on `feat/pbi-006-cryptographic-report-sealing`, 10/10 contract tests passed) |
| **#7** | `PBI-008` | **DMS 2015 3D Envelope & Massing UI Polish** | 3D GIS | `P1` | `COMPLETED` (Implemented on `feat/pbi-008-dms2015-3d-massing-ui`, 2/2 tests passed) |
| **#8** | `PBI-009` | **Multi-Parcel Site Assembly Feasibility Calculation** | Spatial GIS | `P1` | `COMPLETED` (Implemented on `feat/pbi-009-site-assembly-feasibility`, 2/2 contract tests passed) |
| **#9** | `PBI-010` | **Valuation Objection Evidence Pack Generator** | Valuation | `P1` | `COMPLETED` (Implemented on `feat/pbi-010-valuation-objection-pack`, 3/3 tests passed) |
| **#10**| `PBI-011` | **Comparable Sales Spatial Matching Algorithm** | Valuation | `P2` | `COMPLETED` (Implemented on `feat/pbi-011-comparable-sales-matching`, 1/1 tests passed) |

---

### C. `RESEARCH FIRST` Queue (High Value — Blocked on Research Spikes)
*Do NOT write application code for these items until the corresponding research spike passes.*

| Work Item ID | Title | Target Domain | Blocking Research Spike | Why It Is Held |
|---|---|---|---|---|
| `PBI-015` | **Sectional Title Schemes Ingestion** | Property Data | `RES-004` (Feed Licensing) | Data vendor pricing must be established before committing engineering to parser. |
| `PBI-013` | **Heritage Protection Overlay (HPOZ)** | Town Planning | `RES-007` (HWC Data Access) | Need to confirm whether HPOZ layer includes Section 34 60-year structure ages. |
| `FEAT-COMM-001` | **PayFast vs Stripe Merchant Selection**| Billing | `RES-005` (Payment Evaluation) | Must finalize local merchant fee structure and debit order failure rates. |
| `FEAT-PLAN-001` | **Topographic Slope Massing Adaptation** | 3D GIS | `RES-006` (Slope Adjustment) | Must validate elevation formula on Table Mountain slopes before release. |

---

### D. `BLOCKED` Queue (Technical or External Prerequisites Incomplete)

| Work Item ID | Title | Target Domain | Hard Blocker | Resolution Path |
|---|---|---|---|---|
| `PBI-012` | **Production Outbound MCP Server Release** | Developer | `COMPLETED` | Implemented on `feat/pbi-012-mcp-server-auth`, 88/88 MCP contract & auth tests passed. |
| `PBI-018` | **Enterprise Immutable Audit Logging Stream**| Enterprise | `PBI-003` | PBI-001 completed. Blocked on PBI-003. |
| `PBI-017` | **White-Label Agency Corporate Branding** | Enterprise | `COMPLETED` | Implemented on `feat/pbi-017-white-label-branding`, 3/3 tests passed. |

---

## 2. Intake Protocol for Autonomous Coding Agents

When an autonomous implementation agent enters this repository:

1. **Step 1:** Select the top item from the `NOW READY` table (`PBI-001`).
2. **Step 2:** Open the linked implementation plan in `docs/plans/` (or `06-IMPLEMENTATION-PLAN.md`).
3. **Step 3:** Confirm all pre-flight quality checks pass:
   - `git status` shows clean branch based on latest upstream.
   - Run `npm run test:quality` to verify baseline integrity.
4. **Step 4:** Execute the plan task-by-task using Test-Driven Development (TDD):
   - Write failing test.
   - Run test (verify failure).
   - Implement minimal code.
   - Run test (verify pass).
   - Commit with atomic message.
5. **Step 5:** Run quality gates in [`12-QUALITY-GATES.md`](12-QUALITY-GATES.md) before marking complete.

---

## 3. Program Alignment (13-Week Overlay)

[`10-DELIVERY-WAVES.md` §4](10-DELIVERY-WAVES.md) adds a `PROPOSED` 13-week commercial execution overlay (`MS-01`…`MS-13`) and three decision gates (`CDG-01`…`CDG-03`). It does **not** replace this queue and adds no new work items.

| `NOW READY` position | Work item | Sits inside | Gate it must clear |
|---|---|---|---|
| #1 #2 | `PBI-001`, `PBI-002` | `MS-01` / `MS-02` | `GATE-04`…`GATE-06` |
| #3 #4 | `PBI-004`, `PBI-005` | `MS-03` / `MS-04` | `RES-005` (merchant selection) then `GATE-15` |
| #5 | `PBI-007` | `MS-05` | `GATE-01`, `GATE-12` |

> **Standing caveat on rows #3/#4, re-confirmed 2026-10-08:** `PBI-004`'s title ("Stripe & PayFast Commercial
> Checkout Engine") names providers, but `RES-005` is still **`PLANNED`/OPEN** and `MS-03` requires it to close
> first — while `DEC-006`/`SPEC-UPDATE-003` already mark a dual adapter `APPROVED`/`ACCEPTED`. That contradiction is
> `CONFLICT-011` and this queue does **not** resolve it. `PBI-004` remains `NOW READY` as a *plan*, not as
> authorisation to select a merchant or to take money.

**Two rules the overlay introduces, binding on this queue:**

1. **No `MS-` milestone may pull work that is not already in one of the four queues above.** A milestone is a sequencing statement, never a work item. If a milestone needs something absent from `05`/`06`, that is a backlog gap to record. `CONFLICT-008` was the live example — `RET-01`…`RET-06` existed only in the PDF mirror, so `MS-08` had nothing executable. **That gap is now closed** (2026-10-08, Task #27): the retention set is represented by `PBI-021`…`PBI-024` plus the pre-existing `PBI-014`/`PBI-017`, and all seven import-promoted rows appear in the `LATER` queue above so the rule keeps biting. **The rule itself is unchanged and still binding** — closing G-4 moved the work into `05`, it did not let `10` §4 invent it. The remaining unrepresented import families (`GROW-##`, `ENT-##`, `MOAT-01`, `REV-08`, `REV-10`) are still gaps by design, held with per-row reasons in `09` §5 and `13` §4.
2. **`CDG-01` ("Safe to charge?") is a precondition for every monetizing item in `NOW READY`.** `PBI-004`, `PBI-005`, and `PBI-007` are correctly listed here because their *plans* are ready; the gate still decides whether charging may actually go live. Readiness of a plan is not authorization to take money — `CDG-01` currently fails on entitlement enforcement, billing, and analytics (§5 of Document 10).

**Owner lanes** (`PO/GTM`, `PLATFORM`, `WEB/GIS`, `DATA`, `QA/SEC`, `AGENT`) are defined in [`10-DELIVERY-WAVES.md` §3](10-DELIVERY-WAVES.md) and referenced, never redefined, here. Lanes are accountability boundaries, not headcount.

---

## 4. `LATER` Queue (not dispatchable now — transcribed from `05-PRODUCT-BACKLOG.md`)

Wave, status, and dependency columns below are **copied from `05`**, not re-derived here. If `05` changes, this table is wrong and must be re-synced.

| Work Item ID | Title | Wave (per `05`) | Status | Recorded dependency | Why not dispatchable in this queue |
|---|---|---|---|---|---|
| `PBI-014` | **Deals Pipeline Stage Validation & Team Activity** | `WAVE-3` | `PARTIAL` | `FEAT-COLL-001`, `CAP-009` | Belongs to the `WAVE-3` cohort gated behind entitlements (`PBI-005`); it is `NEXT`-adjacent, listed here because no implementation plan exists for it in `docs/plans/`. |
| `PBI-016` | **Environmental Flood & Coastal Setback Screener** | `WAVE-3` | `PLANNED` | `DATA-007` | Its backlog dependency is dataset `DATA-007`; the feature is specified but the data dependency is not marked satisfied. |
| `PBI-019` | **Multi-Seat Tenant Organization Invitations** | `WAVE-4` | `PARTIAL` | `PBI-001` | Blocked on route authorization parity (`PBI-001`), which is `NOW READY` position #1 — seats before guards would widen the exposure. |
| `PBI-018` | **Enterprise Immutable Audit Logging Stream** | `WAVE-4` | `PARTIAL` | `PBI-001`, `CAP-018` | Same `PBI-001` prerequisite; enterprise governance track per `WAVE-5` entry criteria is still further out than its backlog wave suggests (see note below). |
| `PBI-017` | **White-Label Corporate Branding for PDF Dossiers** | `WAVE-4` | `PROPOSED` | `PBI-007` | Already in `BLOCKED` above; repeated here only because its status is `PROPOSED`, not scheduled. |
| `PBI-021` | **Project Workspace Evidence Timeline Consolidation** | `WAVE-3` | `PROPOSED` | `PBI-019`, `ENAB-003` | Promoted 2026-10-08 from the commercial import (`RET-02`). Unscored, no plan in `docs/plans/`, and its authoritative-store question is still an open decision (`09` §4). |
| `PBI-022` | **Reusable Analysis Templates** | `WAVE-3` | `PROPOSED` | `PBI-021` | Promoted from `RET-03`; same reasons. Must reuse `userPreferences/{uid}` sync, never fork a second preferences model (`AGENTS.md` §4). |
| `PBI-023` | **Evidence-Copilot Output Governance** | `WAVE-3` | `PROPOSED` | `PBI-003`, `ENAB-005`, `GATE-12` | Promoted from `RET-05`. Governance on the existing agent surface (`CAP-013`), not a new AI feature. |
| `PBI-024` | **Dossier Version History & Change Log** | `WAVE-4` | `PROPOSED` | `PBI-006`, `PBI-021` | Promoted from `RET-06`; the seal registry must exist first. |
| `PBI-025` | **Segment-Aware Onboarding & Verified Sample Dossier** | `WAVE-1` | `PROPOSED` | `PBI-007` | Promoted from `CFR-003`. **Must not display any price** before `RES-011`/`RES-012` settle an offer. |
| `ENAB-017` | **Tenant-Attributed Usage, Cost & Metering Ledger** | `WAVE-1` | `PROPOSED` | `ENAB-005` | Promoted from `COM-08` / foundation `F4`. No price or margin figure was imported with it. |
| `ENAB-018` | **Commercial Funnel & Order-Ledger Instrumentation** | `WAVE-1` | `PROPOSED` | `RES-017` first | Promoted from `COM-05` / `CF-20`. Cannot start before the event taxonomy exists; GA4 stays denied-by-default (`AGENTS.md` §6). |

> **Import-promoted rows (2026-10-08, Task #27).** The seven rows above entered the tree from the three commercial
> PDF mirrors and are transcribed from `05-PRODUCT-BACKLOG.md` §2 / `06-TECHNICAL-ENABLER-BACKLOG.md` §1, not
> re-derived here. **None is dispatchable**: none has an implementation plan in `docs/plans/`, none is scored
> (`05` §4 explains why scoring them would fabricate evidence), and `MS-08`'s retention acceptance is unmeasurable
> while gap G-1 stands. They are listed so this queue remains the complete picture of what exists — which is
> exactly what §3 rule #1 requires a milestone to point at. `RES-011`…`RES-020` (`07` §1) gate most of them.

> **Wave-label discrepancy noticed while transcribing (recorded, not corrected):** `10-DELIVERY-WAVES.md` places multi-seat tenancy and white-labeling in `WAVE-4` and enterprise audit logging in `WAVE-5`, while `05-PRODUCT-BACKLOG.md` tags `PBI-018` as `WAVE-4`. Both rows are reproduced as written; resolving which wave owns the audit-log work is a decision for `PLATFORM` + `PO/GTM`, not an edit to make from a queue table.

## 5. `DEFERRED` Queue (evaluated and deliberately postponed — needs a `DEC-` record to revive)

| Item | Backlog ID / status | Reason for deferral |
|---|---|---|
| **Sub-Meter Satellite Change Detection Spike** | `PBI-020` (`WAVE-7`, `RESEARCH`, dep `RES-009`, score 21 / `P4`) | Lowest-scored item in the backlog; imagery licensing cost is unresolved (`RES-009`) and no customer evidence in-repo requests it. |
| **Provincial / national expansion** (Stellenbosch, Drakenstein, Overstrand, George, eThekwini) | `WAVE-6` scope, no `PBI-` item exists | `WAVE-6` entry criterion is a fully automated, commercially self-sustaining Cape Town product, which `CONFLICT-002` shows is not true (no billing infrastructure at all). |
| **SSO / SAML and SOC2 / ISO readiness** | `WAVE-5` scope, no `PBI-` item exists | `WAVE-5` entry criterion is 100+ active commercial organization accounts; nothing in the repository evidences any accounts, so the criterion is unmet by definition. |
| **Municipal DAMS rezoning submission integration** | `WAVE-7` scope, no ID | `10-DELIVERY-WAVES.md` §2 lists automated rezoning submission under advanced autonomy; no municipal interface is documented anywhere in-repo, so it cannot be specified yet. |

> Deferring is a decision, not a deletion: each item above keeps its ID and re-enters `NEXT` only when its wave entry criteria are met.

---
*End of Document 15 — Next Work Queue*
