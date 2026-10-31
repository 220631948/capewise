<!--
FILE: docs/planning/15-NEXT-WORK-QUEUE.md
PURPOSE: The active operational execution queue categorizing immediate engineering priorities into NOW READY, NEXT, RESEARCH FIRST, BLOCKED, LATER, and DEFERRED, plus program alignment against the PROPOSED 13-week overlay in Document 10.
LAST-VERIFIED: 2026-10-31 (PBI-029 PRAR-X Level A implementation plan modernized under QDR-085..090 and SPEC-UPDATE-071; stays BLOCKED)
AUTHORITY: High (Active Work Dispatch)
CHANGE NOTES:
  - 2026-10-31 (PBI-029 PRAR-X plan modernization, SPEC-UPDATE-071): §1.D row for `PBI-029` updated. Reconciled and upgraded legacy conditional plan to complete PRAR-X Level A TDD plan under owner interview approvals QDR-085..090. Solidified `StatutoryHardBlockerService` as canonical evaluator; codified tri-tier advisory taxonomy (retiring 'CLEAR' badge per Pattern 2); added sub-screener adapters for PBI-013/016/038; specified route POST /api/permitwise/parcels/:sg26/blockers with requireAuth(); specified StatutoryBlockerAlertCard.tsx; specified scripts/pbi029.statutory_hard_blocker_gate.test.ts. Item stays BLOCKED pending implementation authorization; no product code changed.
  - 2026-10-31 (`PERF-005` re-attempt authorization): §1.A gained row #2 recording the owner-authorized `/app/map` Lighthouse attempt with acceptance **median ≥ 89**, the verified production baseline (median 46, build SHA `8e4cf194…`), and the distinction that the prior `OPT-` task is shipped but not accepted. No other row moved; `PBI-032` remains non-dispatchable.
  - 2026-10-29 (PBI-045 implementation, SPEC-UPDATE-061): §1.B #6 records the delivered fix — one credential resolver, one URL builder at `requiredQuality=HIGH`, delete-on-read of expired `_api_cache` records citing Service Specific Terms §20.2, `envSolar` no longer emitting tier-1 evidence for a lookup it does not perform, and all three panel badges naming the Solar API. Tests: `pbi045.solarHygiene` 30/30, `test-phase3` 25/25, `test:quality` 134/134, all other gates green. No queue membership change and no promotion; the item waits on deployment approval like `PBI-041`..`044`.
  - 2026-10-29 (PBI-045 plan authored, SPEC-UPDATE-060): §1.B #6 row restored to a full 7-column row (`Complexity` `S`, `Owner Plan` link) — it had been collapsed to 6 cells, which is why the item read as planless. The row now records that three of the four inherited defect claims were falsified during authoring (egress was never a dual-write breach; the provider bound is 30 days, not 25; the `Tier-0 · CoCT Solar Model` badge was removed 2026-10-27) and that the plan is `PLAN_DRAFT`, awaiting IMPLEMENT authorization. No queue membership change and no promotion. Superseded by the implementation entry above.
  - 2026-10-29 (docs reconciliation, SPEC-UPDATE-059): set PBI-041/042/043 plan statuses to `IMPLEMENTED` (each contradicted its own §B row; TDD tests re-run 6/6, 13/13, 10/10 PASS); corrected the PBI-041..045 execution-status cells in `05-PRODUCT-BACKLOG.md` and the stale `PBI-032` cell; merged the two fused header blocks in this file into one §8-compliant header; annotated §1.B completed rows as awaiting deployment approval rather than next-dispatchable. No queue membership change, no promotion, no product code.
  - 2026-10-29 (PBI-044 implementation): `TariffEstimator` rebate footer now derives from `coctFY2025().exemptValueZar` (R300 000 statutory exclusion; hardcoded `R450k` removed). Electricity/water/sanitation/refuse constants extracted to dated `src/components/property/coctUtilityTariffs.ts`. D-25 VAT reconciliation added as exported `reconcileVat()` plus optional `publishedInclVatZar` prop (discrepancy flagged, published figure never overwritten). `scripts/pbi044.tariffEstimator.test.ts` 21/21 PASS; tsc 0; eslint 0; test:quality 134/134; docs:links PASS; docs:mermaid 82 blocks / 0 failures. §B row #5 updated; §1.A PBI-032 row annotated as delivered (no dispatchable work remains). See `SPEC-UPDATE-058`.
  - 2026-10-28 (PBI-032 Phase 2 Local Verification): Delivered Phase 2 UI dual-profile segmented selector (Profile A R199 vs Profile B R450), §41 Planning Profession Act safe harbor null safety, authenticated Bearer token injection for seal registration on `/api/permitwise/parcels/:sg26/dossier`, guest sign-in guard, and institutional vector PDF binary download via `pdf-lib` in `FeasibilityDossierExportModal.tsx`. 127/127 tests passing, tsc 0, eslint clean, security gate PASS.
  - 2026-10-28 (PBI-039-COMMERCIAL-WEDGE): Synchronized with SPEC-UPDATE-050 (PBI-039 Commercial Payment Gateway & Entitlement Service delivered and verified in worktree feat/pbi039-commercial-payment-gateway: dual-mode PayFast/Mock checkout, 24h parcel entitlement query, HMAC-SHA256 download authorization, in-modal checkout polling, and print watermarking; 132/132 tests pass).
  - 2026-10-28 (PORTFOLIO-ATLAS-AND-COMMERCIAL-WEDGE): Synchronized queue references with SPEC-UPDATE-048 (PBI-032 Phase 2 dual-profile vector PDF export and ledger integration verified in worktree feat/pbi032-pdf-export-and-profile-selector) and SPEC-UPDATE-049 (29-owner domain atlas in PROJECT_MAP.md, FEAT-COMM-002 Section 5.1 R199 commercial wedge unit economics, and implemented docs:mermaid verification gate).
  - 2026-10-28 (PBI-038 plan registration): attached `PLAN-2026-10-26-PBI-038-CONSENT-PREREQUISITE-ENGINE` to the existing §1.D `BLOCKED` row with Task 0 gates G-0.1…G-0.5. Plan authoring is **not** authorization: `PBI-038` stays `BLOCKED`, no queue membership changed, and the `RISK-019` reference was repointed to `RISK-021` because this register renumbered the 2026-amendment risk.
  - 2026-10-28: Qualified the historical PBI-028 test ledger; the use-specific parking path is not null-only.
  - 2026-10-27 (MERGE-SYNC, master `8187663`): recorded the 2026-10-26 merges (`e1583a8` PR #495 PBI-032 dossier/seal + PBI-039 payment surface with the owner overriding the payment HOLD; `3629a23` #496; `cb46760` #498; `e99a3a2` #499; `8187663` #500) against the `PBI-032` row, and added two **operational** rows to §1.D BLOCKED — restore GitHub Actions runner capacity (`RISK-019`; hosted CI has recorded no required-check result since 2026-10-22, so the Jules auto-merge automation is inoperative) and deploy the merged `impersonation_logs` rules change (`firebase deploy --only firestore:rules`; the merged contract is not yet enforced at runtime). Neither operational row carries a planning ID — `ENAB-*` allocation in Document 06 is a separate owner decision, so nothing here is dispatchable. Nothing was promoted to `NOW READY`.
  - 2026-10-27 (FEAT-SOL-001): added `PBI-041`..`045` to §1.B `NEXT` (no TDD plan exists for any of them) and `PBI-046`..`050` to §1.D `BLOCKED` behind Level A promotion. Nothing was promoted to `NOW READY`; `PBI-032` remains #1 and every existing blocker state is unchanged. Queue listing is not authorization (§21.1).
  - 2026-10-25 (PBI-032 implementation, SPEC-UPDATE-039): Dossier seal-registration surface delivered on branch `feat/pbi032-dossier-routes-ui` in an isolated worktree (PR #495 → master): authenticated POST /api/permitwise/parcels/:sg26/dossier, pure seal mapping module with fail-closed guards, modal ledger action, scripts/pbi032.routes.test.ts. Local gates green (tsc 0, eslint clean, test:quality 88/88, governance PASS). PBI-032 stays #1 until PR review; no new promotion; PBI-039 payment surface remains owner-review gated under FEAT-COMM-002.
  - 2026-10-24 (PBI-032 / PBI-039 Unified Plan Reconciliation, SPEC-UPDATE-038): Reconciled TDD implementation plan for PBI-032 unifying PermitWise Feasibility Dossier & 3D Massing with PBI-039 Dual-Tier Commercial Wedge under a Dual-Profile Dossier Engine. Added Dual-Model rates calculation with SAPOA v City of Cape Town High Court judicial notice, POPIA separable identity layer, zero-mock hazard screening (quarantining synthetic flood fixtures), and pluggable payment gateway with admin concierge override. PBI-032 remains #1 in §1.A NOW READY; PBI-039 reconciled as unified commercial profile. Zero product code changes; planning mode only.
  - 2026-10-21 (SPEC-UPDATE-037 plan-coverage batch): Authored six PLAN_DRAFT TDD plans closing the canonical-owner plan-coverage gaps verified by the portfolio accounting check (FEAT-DATA-001, FEAT-VAL-002, FEAT-PLAN-002, FEAT-PROP-001, FEAT-PROP-002, FEAT-SPAT-002 — docs/plans/2026-10-21-feat-*.md) and registered the R200 P0 evidence gap register (docs/research/2026-10-21-r200-p0-evidence-gap-register.md). Document 13 §9 counts corrected (28 owners; 57 CW-* + 27 CAP-*) and §9.4 DATA-001..012 crosswalk added. Nothing promoted to NOW READY; PLAN_DRAFT is not implementation authorization; the PBI-032 NOW READY row and all blocker states are unchanged.
  - 2026-10-19 (PBI-032 Plan Authoring & Promotion): Authored formal TDD implementation plan for PBI-032 (Archival Feasibility PDF Dossier Generation & 3D Massing Integration, FEAT-PERM-004 / FEAT-PLAN-001, P1, Score 47/60) under docs/plans/2026-10-19-pbi-032-feasibility-dossier-and-3d-massing.md; promoted PBI-032 to §1.A NOW READY per explicit user approval.
  - 2026-10-19 (QDR-064/065, SPEC-UPDATE-035): Withdrew PBI-029 from NOW READY, retained P0/52 and its conditional plan, and recorded the PBI-028/Proposed-ADR/source/scoring gates in BLOCKED. Approval covers documentation remediation only.
  - 2026-10-19 (inherited PBI-029 promotion, superseded by QDR-064/065): The prior working-tree note asserted a three-round interview and NOW READY promotion. That approval evidence is not verified by this discovery; the promotion is withdrawn.
  - 2026-10-19 (RES-027 & RES-028 Research Resolution): Resolved Task 0 research spikes for PBI-039 in dedicated research files (Planning Profession Act scope boundary and CoCT Policy 27781 / CSG data rights codified).
  - 2026-10-19 (Wave 1 Reconciliation): Synchronized PBI-039 status with approved Dual-Tier R199/R450 architecture, recorded completion of Wave 1 documentation modernization under maximum autonomy, and kept runtime application code untouched.
  - 2026-10-16 (Batch 1 Reconciliation): Reconciled `PBI-039` (Wave 0.5 R200 concierge wedge) and `PBI-040` (deferred automation); recorded authoring of formal TDD plans for `FEAT-COMM-003` (`PBI-017`) and `FEAT-REP-002` (`PBI-006`); mapped active documentation work across the 4 approved batches with zero application code changes.
  - 2026-10-16 (QDR-060): Current-task answer keeps both buyer groups as research candidates; corrected legal/source-rights scope and retained the QDR-052/053 continuation gate.
  - 2026-10-16 (R200 pre-sell probe): added `PBI-040` to BLOCKED (deferred automation, gated by `RISK-013`..`RISK-018`, `ENAB-004`/`ENAB-005` and `RES-005`) and attached the new legal gates `RES-027`/`RES-028` to `PBI-039`. Nothing was promoted; queue listing is not authorization (§21.1), and this pass touched no dispatchable `NOW READY` item.
  - 2026-10-15 (PORTFOLIO-2026-10): Synchronized owner-approved R200 intent, evidence limits, portfolio ownership and conditional sequencing; no application dispatch approval.
  - 2026-10-15 (PLAN-R200-WEDGE): registered PBI-R200 (First R200 Customer Wedge: Single-Erf Property & Zoning Snapshot Dossier & Low-Friction ZAR Checkout) into §1.A NOW READY backed by verified implementation plan docs/plans/2026-10-15-first-r200-customer-wedge-and-open-mcp-plan.md, parent spec FEAT-COMM-002 §6, and open MCP research RES-022. Commercial pricing figures are explicitly marked HYPOTHESIS.
  - 2026-10-15 (SPEC-UPDATE-023, current disposition): owner-approved planning amendment and implementation handover; PBI-036 resumed alone and verified with expanded behavioural acceptance tests. Initial landing type-gate failure was corrected outside this task; final tsc passes. Inherited PBI-037 registration retained. PBI-038 now explicitly nondispatchable; PBI-028 still requires a plan, requirement/dependency review and approval.
  - 2026-10-15 (PBI-036-037-COMPLETION): PBI-036 and PBI-037 completed and verified under PLAN-2026-10-14-PBI-036-PERMITWISE-AUTH-AND-TEST-REGISTRATION. Route auth parity (requireAuth() on departure-eval, fail-closed GET feasibility) and test suite executability (wired into package.json test:quality and CI, 4 readFileSync converted to behavior) verified with all 27 tests passing; unblocks PBI-028.
  - 2026-10-15 (PLAN-PBI-036-037): promoted PBI-036 and PBI-037 to §1.A NOW READY backed by approved TDD plan `docs/plans/2026-10-14-pbi-036-permitwise-route-authorization-and-test-registration.md` following Socratic interview and explicit owner approval; PBI-028 promoted to §1.B NEXT #1 (blocked on completion of PBI-036/037).
  - 2026-10-14 (PERMITWISE-DOC-AUDIT): corrected the §1.E `PBI-026`/`PBI-027` ledger cells, which still asserted "13/13" and "8/8 unit & contract tests **passed** … **verified**" after the `AUDIT-2026-10` note above claimed those counts had already been reclassified — the two cells are now recorded as **suite authored, executed by no wired command**, citing `SRC-043`/`PW-09`/`RISK-012`, and `PBI-027`'s cell names the unauthenticated route. This pass edited no code and ran no suite.
  - 2026-10-14 (AUDIT-2026-10): registered audit-derived remediation in §1.B under the `05`-owned primary IDs `PBI-036`/`PBI-037` (scope originated by this audit's R-SEC-09/10 + B6 verdicts; re-issued into the backlog by the sibling pass via `SPEC-UPDATE-017`/`018`), ahead of `PBI-028`, whose prerequisite now names them; §1.E ledger counts reclassified as authored-not-wired evidence after SRC-043 (no wired command executed pbi026/pbi027 at `5eab8fc`). Backlog ID mapping follows `05-PRODUCT-BACKLOG.md` `CONFLICT-017` resolution; no status was upgraded.
  - 2026-10-14 (PBI-027-COMPLETION): PBI-027 (Section 42 Departure Delta Calculator & Hard Blocker Rules Engine, FEAT-PERM-002) completed and verified; 8/8 unit and contract tests passing; promoted to §1.E RECENTLY COMPLETED, unblocking downstream PBI-028 (Opportunity Scoring Engine).
  - 2026-10-14 (PBI-026-COMPLETION): PBI-026 (Land Use Permitting Rights Matrix) completed and verified under TDD plan PLAN-2026-10-14-PBI-026-PERMIT-RIGHTS-MATRIX; 13/13 unit and contract tests passing; promoted to §1.E RECENTLY COMPLETED, unblocking downstream PBI-027 and PBI-028.
  - 2026-10-14 (PERMITWISE-TRIAGE): triaged PermitWise Wave 3–4 backlog items into §1.B NEXT (`PBI-026`..`028` awaiting execution plans in `docs/plans/`), §1.C RESEARCH FIRST (`RES-021`..`024` statutory, data, and liability spikes), and §4 LATER (`PBI-029`..`035`, `ENAB-019`..`022` sequenced behind prerequisite foundations and research spikes per Document 05, 06, and 10).
  - 2026-10-13 (QDR-025): linked conditional PBI-014 plan, moved implementation from NOW READY to BLOCKED, retained priority 39/60 and aligned complexity M; stale intake/overlay references to completed work now identified as historical.
  - 2026-10-12 (QUEUE-SYNC-001): reconciled active work queues with `02`, `05`, `06`, and `10`:
    (1) kept `PBI-001` at `#1` in `§1.A NOW READY` scoped specifically to the residual `SEC-008` unauthenticated `POST /api/maps/session` guard (`server.ts:3982`);
    (2) promoted `PBI-018` (`#2`, score `41/60`, `FEAT-ENT-001` / `ENAB-014` / `OBS-001`) and `PBI-019` (`#3`, score `40/60`, `FEAT-ADM-002` / `SEC-002`) into `§1.A NOW READY` backed by `SPEC-UPDATE-013`-compliant TDD plans in `docs/plans/`;
    (3) promoted `PBI-014` (`#4`, score `39/60`) into `§1.B NEXT`;
    (4) moved the 11 verified Wave 0–2 PBIs (`PBI-002`, `PBI-004`, `PBI-005`, `PBI-006`, `PBI-007`, `PBI-008`, `PBI-009`, `PBI-010`, `PBI-011`, `PBI-012`, `PBI-017`) into `§1.E RECENTLY COMPLETED (WAVE 0–2)` with their branch commits and contract test counts;
    (5) resolved the `WAVE-4`/`WAVE-5` discrepancy note in `§4`.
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
*Only genuinely unblocked, explicitly authorized implementation backed by an approved TDD plan may appear here.*

| Queue Pos | Work Item ID | Title | Domain | Priority | Complexity | Owner Plan |
|---|---|---|---|---|---|---|
| **#1** | `PBI-032` | **Archival Feasibility PDF Dossier Generation & 3D Massing Integration** | Permitting / Spatial | `P1` (47/60) | `M` | [2026-10-19-pbi-032-feasibility-dossier-and-3d-massing.md](../plans/2026-10-19-pbi-032-feasibility-dossier-and-3d-massing.md) |
| **#2** | `PERF-005` | **`/app/map` Lighthouse Performance → median ≥ 89** | Performance / Map | `P0` | `L` | [09-PERFORMANCE-IMPLEMENTATION-PLAN.md](../performance/09-PERFORMANCE-IMPLEMENTATION-PLAN.md) |

> **PERF-005 progress (2026-10-31 — implementation increment).**
> Code fixes applied: automation guard removed from 12 files; Viewport event handlers stabilized with useCallback; layer paint objects memoized; SourceManager updatedPaint memoized; useStableDrawOrder re-entrancy guard; triggerMapResize throttled; workspaceLayoutStorage read cache; cadastre truncation made visible (true total + capped state); viewport-change thresholding on onMove/onMoveEnd.
> Measured: median Performance **63** (5 runs: 61, 63, 64, 62, 70) on hardware GPU vs baseline 46; TBT **~650 ms** from 5,550 ms; FCP 0.8s / LCP 1.3s / CLS 0.003. All quality gates pass (tsc 0, eslint 0, test:quality 134/134, security:gate PASS, governance:gate PASS, docs:links PASS).
> Gap to 89 remains ~26 points; requires architectural work (vector tile streaming via src/backend/vectorTiles.ts, PMTiles pyramid, or server-side tiling). Vector tile endpoint security (unauthenticated, un-tenant-scoped) must be resolved before routing traffic through it.
> Integrity fixes (guard removal + truncation visibility) ready to ship as PR 1; performance follow-up as PR 2.

**PBI-032 promotion:** Promoted to §1.A NOW READY backed by approved TDD implementation plan `docs/plans/2026-10-19-pbi-032-feasibility-dossier-and-3d-massing.md` following user approval; reconciled on 2026-10-24 (SPEC-UPDATE-038) to unify PBI-032 and PBI-039 under a Dual-Profile Dossier Engine with Dual-Model rates, POPIA separable identity, zero-mock hazard screening, and pluggable payment gateway. PBI-029 is retained in §1.D BLOCKED under QDR-064/065.

> **PBI-032 delivery annotation (2026-10-29 — annotation only; the row is NOT relocated).**
> No implementation work remains: the TDD plan records `Implementation Complete & Verified Locally`,
> PR #495 (`e1583a8`) merged the dossier/seal surface, and Phase 2 UI + vector PDF work was verified
> locally under `SPEC-UPDATE-048`. This row is retained for traceability only and is **not dispatchable**;
> do not start it again from this queue position.

> **PBI-032 / PBI-039 merge status annotation (2026-10-27/28 — annotation only; the row is NOT relocated).**
> PR #495 (`e1583a8`) merged the PBI-032 dual-profile dossier + seal-registration surface **and** the PBI-039
> payment surface (`src/services/commercial/PaymentGatewayService.ts`, `scripts/pbi039.payment_gateway.test.ts`)
> to `master`; the owner explicitly overrode the prior HOLD on the payment half. On 2026-10-28, Phase 2 UI dual-profile
> integration (`FeasibilityDossierExportModal.tsx`), §41 Planning Profession Act safe-harbor null safety, authenticated
> Bearer token injection for seal ledger registration, and institutional vector PDF binary generation via `pdf-lib`
> were completed and verified locally (`SPEC-UPDATE-048`, 127/127 tests passing, tsc 0, eslint 0). `PBI-039` stays
> `PARTIAL` in §1.D with live PSP activation still gated by `RES-005`/`CDG-01` and `RISK-017` (checkout returns 503
> by default), and the `RISK-013`/`RISK-014` integrity defects remain open. Merge gating was local-only plus an
> operator `--admin` bypass — see `RISK-019` and the §1.D operational rows below, and the delivered-change trace
> in [`13-TRACEABILITY-MATRIX.md`](13-TRACEABILITY-MATRIX.md) §10.

**PBI-014 planning exception:** QDR-019 selected the former #1 for documentation remediation despite its missing plan. QDR-025 authorized the 16-document package. The [conditional plan](../plans/2026-10-13-pbi-014-deals-stage-validation-and-team-activity.md) is now authored; it has open Task 0 gates and cannot satisfy this zero-blockers heading. Implementation remains in §1.D below.

---

### B. `NEXT` Queue (Queued Next — Ready Upon Plan Authoring)
*Candidate backlog items awaiting dedicated implementation plans and the stated dependencies. A NEXT row does not grant dispatch authority.*

| Queue Pos | Work Item ID | Title | Domain | Priority | Prerequisite Blocker |
|---|---|---|---|---|---|
| **#1** | `PBI-015` | **Sectional Title Schemes Ingestion** | Property Data | `P2` (36/60) | Data vendor evaluation (`RES-004`) |
| **#2** | `PBI-041` | **Machine-enforced dataset licence gate** | Data Governance / Solar | `P0` | TDD plan authored + implemented: [`docs/plans/2026-10-28-pbi-041-dataset-licence-gate.md`](../plans/2026-10-28-pbi-041-dataset-licence-gate.md). Licence gate script `scripts/quality/licence-gate.mjs` + machine-readable registry `docs/planning/08-licence-registry.json` + positive-control fixture `scripts/quality/fixtures/unlicensed-dataset.json` + test `scripts/pbi041.licenceGate.test.ts` (6/6 PASS). Gate passes on main registry (warns only), fails on unlicensed fixture (exit 1). Implementation complete — awaits deployment approval. |
| **#3** | `PBI-042` | **Report seal engine: hash the bytes, not the payload** | Reports & Evidence | `P0` | TDD plan authored + implemented: [`docs/plans/2026-10-28-pbi-042-report-seal-engine-hash-bytes.md`](../plans/2026-10-28-pbi-042-report-seal-engine-hash-bytes.md). `pdfBinarySha256` field on `ReportSealRecord`, `computeArtifactDigest()` + `createReportSealRecordWithArtifact()` on `ReportSealEngine`, `verifyArtifactIntegrity()` on `ReportSealStore`, `pdfBytes` option on `FeasibilityDossierService.generateDossier()`. Test `scripts/pbi042.sealEngineArtifactHash.test.ts` (13/13 PASS). `pbi006.report_sealing.test.ts` still 10/10. `tsc`, `eslint`, `test:quality`, `docs:links`, `docs:mermaid` all green. Implementation complete — awaits deployment approval. |
| **#4** | `PBI-043` | **Isolated `energy` schema and migrations** | Data Platform / Solar | `P1` | TDD plan authored + implemented: [`docs/plans/2026-10-28-pbi-043-isolated-energy-schema.md`](../plans/2026-10-28-pbi-043-isolated-energy-schema.md). Migration `src/db/migrations/energy_schema.sql` creates isolated `energy` schema (site, roof_capture, assessment, scenario, tariff_version, evidence_manifest) with additive-only CREATE SCHEMA/TABLE IF NOT EXISTS and downgrade path. Test `scripts/pbi043.energySchema.test.ts` (10/10 PASS). `src/db/schema.ts` and `postgres-planning-schema.sql` unmodified. Implementation complete — awaits deployment approval. |
| **#5** | `PBI-044` | **`TariffEstimator` canonical-rate correction** | Valuation / Solar | `P0` | TDD plan authored + implemented: [`docs/plans/2026-10-28-pbi-044-tariff-estimator-canonical-rate.md`](../plans/2026-10-28-pbi-044-tariff-estimator-canonical-rate.md). Rebate footer now reads `coctFY2025().exemptValueZar` (R300 000 statutory exclusion, no hardcoded R450k); utility constants (incl. electricity c/kWh) moved to dated module `src/components/property/coctUtilityTariffs.ts`; D-25 VAT reconciliation via exported `reconcileVat()` with optional `publishedInclVatZar` prop, discrepancy flagged and never overwritten. Test `scripts/pbi044.tariffEstimator.test.ts` (21/21 PASS). `tsc`, `eslint`, `test:quality` 134/134, `docs:links`, `docs:mermaid` all green. Implementation complete — awaits deployment approval. |
| **#6** | `PBI-045` | **Solar integration hygiene batch** | Solar / Security | `P1` | `S` | TDD plan authored + implemented: [2026-10-29-pbi-045-solar-integration-hygiene.md](../plans/2026-10-29-pbi-045-solar-integration-hygiene.md). One credential resolver `src/services/solar/solarProviderKey.ts` (legacy `GOOGLE_SOLAR_API_KEY` tolerated with a deprecation log), shared URL builder so both solar call sites agree on `requiredQuality=HIGH`, delete-on-read of expired `_api_cache` records citing Service Specific Terms §20.2, `envSolar` now returns `not-executed` with no tier-1 evidence, and all three panel badges name the Solar API. Test `scripts/pbi045.solarHygiene.test.ts` (14 suites / 30 assertions PASS); `test-phase3.ts` 25/25 after its solar assertions were corrected; `poc6-demo`, `tsc`, `eslint`, `test:quality` 134/134, `docs:links`, `docs:mermaid`, `governance:gate` all green. Implementation complete — awaits deployment approval. |

**Completed-row note (2026-10-29):** `PBI-041`..`045` are implemented and gate-verified but remain in `NEXT` pending deployment approval; their plan docs and `05-PRODUCT-BACKLOG` now match that state (`IMPLEMENTED` / `CURRENT`). They are **not** next-dispatchable and are deliberately not promoted to §1.A, because no implementation work remains. `PBI-046` is the first item blocked on these prerequisites being released.

**Solar ordering note (2026-10-27):** positions `#2`..`#5` are the plan's fixed integration order (`PBI-041` → `042` → `043` → `044`); authoring may run in parallel on separate branches, but they merge serially. `PBI-045` is absorbed alongside because it edits the same files as `041`. `PBI-046`..`050` are **not** in this queue — they sit in §1.D BLOCKED behind Level A promotion. Listing here grants no dispatch authority (§21.1).

---

### C. `RESEARCH FIRST` Queue (High Value — Blocked on Research Spikes)
*Do NOT write application code for these items until the corresponding research spike passes.*

| Work Item ID | Title | Target Domain | Blocking Research Spike | Why It Is Held |
|---|---|---|---|---|
| `PBI-015` | **Sectional Title Schemes Ingestion** | Property Data | `RES-004` (Feed Licensing) | Data vendor pricing must be established before committing engineering to parser. |
| `PBI-013` | **Heritage Protection Overlay (HPOZ)** | Town Planning | `RES-007` (HWC Data Access) | Need to confirm whether HPOZ layer includes Section 34 60-year structure ages. |
| `FEAT-COMM-001` | **PayFast vs Stripe Merchant Selection**| Billing | `RES-005` (Payment Evaluation) | Must finalize local merchant fee structure and debit order failure rates (`CONFLICT-011`). |
| `FEAT-PLAN-001` | **Topographic Slope Massing Adaptation** | 3D GIS | `RES-006` (Slope Adjustment) | Must validate elevation formula on Table Mountain slopes before release. |
| `FEAT-PERM-002` | **MPT Departure Case Law & Decision Precedent Engine** | Town Planning / AI | `RES-021` (MPT Precedent Extraction) | Raw MPT PDF scraping format and POPIA legal sanitization must be determined before ingestion pipeline. |
| `FEAT-PERM-001` / `002` | **Statutory Land Use Departure Liability & Legal Disclaimer Framework** | Legal / Compliance | `RES-022` (Statutory Disclaimers) | SACPLAN indemnity and advisory boundary must be vetted by SA legal counsel before issuing commercial feasibility reports. |
| `FEAT-PERM-001` / `004` | **PermitWise Commercial Packaging & Transactional Pricing** | Commercial / GTM | `RES-023` (Pricing WTP) | Willingness-to-pay validation across architect/developer cohorts required before pricing hardcoded in checkout. |
| `FEAT-PERM-003` | **Historical Cadastral Lineage & Deed Consolidation Records Access** | Spatial GIS | `RES-024` (Cadastral Lineage) | Historic parent/child SG26 parcel linkage schema must be verified against Surveyor-General records. |

---

### D. `BLOCKED` Queue (Technical or External Prerequisites Incomplete)

| Work Item ID | Title | Target Domain | Hard Blocker | Resolution Path |
|---|---|---|---|---|
| `PBI-029` | **Statutory Hard Blocker Gate (Heritage/Coastal/Slope/Flood/Road/Sewer Cap)** — P0, 52/60 | Permitting / Compliance (`FEAT-PERM-002`) | Dependency `PBI-028` remains blocked; `ADR-0025`/`ADR-0017` remain Proposed; authoritative source/legal applicability and score/contract decisions are unresolved. | PRAR-X Level A TDD plan modernized under QDR-085..090: [`docs/plans/2026-10-19-pbi-029-statutory-hard-blocker-gate.md`](../plans/2026-10-19-pbi-029-statutory-hard-blocker-gate.md). Defines unified delegation, tri-tier advisory taxonomy (Pattern 2), sub-screener adapters (`PBI-013`, `PBI-016`, `PBI-038`), route `POST /api/permitwise/parcels/:sg26/blockers`, `StatutoryBlockerAlertCard.tsx`, and `scripts/pbi029.statutory_hard_blocker_gate.test.ts`. Implementation remains **BLOCKED**; queue listing is not dispatch authorization (§21.1). |
| PBI-039 (PBI-R200 historical alias) | Dual-Tier R199/R450 founder concierge wedge — Task 0 Research Resolved (RES-027 / RES-028) | COMM-002 / REP-001, P1 | Fail-closed cadastre gap ledger, SAPOA v CoCT judicial notice, two-stage cryptographic seal, and founder out-of-band payment link bypass (Yoco/SnapScan/EFT). [RES-027](../research/RES-027-planning-profession-act-scope.md) (Planning Profession Act scope) and [RES-028](../research/RES-028-cadastral-municipal-reuse-rights.md) (CSG / CoCT Policy 27781 data rights) resolved. | Approved conditional plan ([2026-10-15-first-r200-customer-wedge-and-open-mcp-plan.md](../plans/2026-10-15-first-r200-customer-wedge-and-open-mcp-plan.md)); QDR-052/053 gate automation on 3 genuine paid orders + 12 logged interviews. Production code untouched. |
| `PBI-040` | **Automated R200 pay-per-export snapshot (deferred automation)** | `FEATURE` | `FEAT-COMM-002`, `FEAT-REP-001`, `FEAT-REP-002`, `FEAT-COMM-001` | `P2` subordinate to PBI-039 | `L` | unscored — no demand evidence | Later, no fixed wave | `BLOCKED` | `RISK-013`..`RISK-018`, `ENAB-004/005`, `RES-005`, exact source/legal gates and QDR-052/053 continuation evidence (3 paid deliveries + 12 logged conversations). No dispatch or implementation authorization. The current checkout endpoint returns503 PSP_NOT_CONFIGURED; billing ports/stores exist, but no functioning provider integration or verified webhook fulfillment. |
| `PBI-038` | **Automated Consent Use & Rezoning Prerequisite Engine** | Town Planning (`FEAT-PERM-001`) | Plan authored but **not authorized**: [`PLAN-2026-10-26-PBI-038-CONSENT-PREREQUISITE-ENGINE`](../plans/2026-10-26-pbi-038-consent-use-rezoning-prerequisite-engine.md); detailed architecture & G-0.1..G-0.5 resolution in [`2026-10-31-pbi-038-consent-engine-spec.md`](2026-10-31-pbi-038-consent-engine-spec.md). Open Task 0 gates: **G-0.1** 2026-amendment diff (`RISK-021`), **G-0.2** 12-zone use-table review (`R1`/`R2` normalized), **G-0.3** curated-checklist legal review (`RES-022`), **G-0.4** record that Proposed `ADR-0017`/`RES-022` are not relied on, **G-0.5** `CONSENT_USE_REQUIRED`/`CONSENT_REQUIRED` spec reconciliation. PBI-026 completeness and `RES-022` legal disposition remain prerequisites. | Preserve reminted identity (`DEC-016`). Promotion requires every gate closed **plus** an explicit owner instruction naming the Plan ID (`AGENTS.md` §21.1); plan authoring is not approval. No automatic promotion from either remediation. |
| `PBI-016` | **Environmental Flood & Coastal Setback Screener (`FEAT-SPAT-002`)** | Spatial GIS | `DATA-007` (CoCT Flood & Coastal Lines) | Prerequisite roadmap authored: [`2026-10-31-pbi-016-flood-coastal-prerequisite-spec.md`](2026-10-31-pbi-016-flood-coastal-prerequisite-spec.md); canonical plan authored: [`PLAN-2026-10-31-FEAT-SPAT-002-ENVIRONMENTAL-FLOOD-SCREENER`](../plans/2026-10-31-feat-spat-002-environmental-flood-screener-tdd-plan.md). Ingest and validate `DATA-007` GeoJSON/PMTiles source layer before implementation. |
| `PBI-028` | **Development Potential & Opportunity Scoring Engine** | Town Planning (`FEAT-PERM-003`) | Authoritative parcel, zoning/overlay, PT-area, infrastructure, slope and synergy inputs are not resolved or provenance-wired; MPBL/DMS parking is use-specific; feature and ADR scoring weights conflict; score differs between Document 05 (45) and the plan/queue (48). | Keep the authenticated scenario API explicitly unverified. Reconcile the scoring decision, portfolio score, source licensing, and missing-data policy; integrate verified inputs before any statutory verdict or full feature acceptance. ADR-0025 remains Proposed. |
| — (no planning ID) | **Restore GitHub Actions runner capacity — required status check cannot be satisfied** | Delivery / Operations (`ENAB-008` domain; risk `RISK-019`, decision `DEC-018`) | Account-side runner outage: `/actions/runners` returns `total_count: 0` while `actions/permissions` is `enabled: true, allowed_actions: all`; the `Lint, Typecheck & Build` job exits with `runner_id: 0`, `steps: []`; the rule-set `Protect Default Branch (master & main)` (id `22940676`) requires context `CI & Security Checks` under `strict_required_status_checks_policy`, so no merge can be gated normally. Not fixable in source. | Operator action outside this repository: restore Actions minutes/quota or attach a self-hosted runner, then confirm a real push/pull_request run records the `CI & Security Checks` context. Per `DEC-018` keep the schedules failing loudly — do **not** disable them to silence the noise. Interim merge procedure: local gates + explicit `--admin` bypass, and `gh pr update-branch` before the required check records any result on the new head (a fresh head with no check reports "expected" and `--admin` is refused). Automation owner: [`docs/operations/jules-sync.md`](../operations/jules-sync.md). |
| — (no planning ID) | **Deploy the merged `impersonation_logs` rules change — merged contract not enforced at runtime** | Security / Tenancy (`FEAT-ENT-001` / `PBI-018`; risk `RISK-020`; `SPEC-UPDATE-041`) | `8187663` (PR #500) set `allow create: if false;` at `firestore.rules:216`, but the deployed rules version is unchanged, so the any-authenticated-user audit-trail write is still live in production. Deploy authorization was not granted by the merge or by this documentation pass. | With explicit deploy authorization: `firebase deploy --only firestore:rules` against project `capewise-fd-dev`, then verify client allow/deny in the Firestore emulator. Static regression is `npx tsx --test scripts/firestore_rules.static.test.ts` — note that suite is **not** wired into `npm run test:quality` (`package.json:15`), so wiring it is separate, unapproved work. |

> **Operational rows without a planning ID (added 2026-10-27).** The last two rows above deliberately use `—` in the
> Work Item ID column, following the §5 `DEFERRED` precedent ("no `PBI-` item exists"). Minting an `ENAB-nnn` for
> them belongs to `06-TECHNICAL-ENABLER-BACKLOG.md` (§5 ID allocation table in `00-PLANNING-INDEX.md`) and is a
> separate owner decision — recording them here without an ID keeps the queue honest without creating a dangling
> reference. They are **not** dispatchable by an autonomous agent: both need operator/owner action, not code.

---

### E. `RECENTLY COMPLETED (WAVE 0–2)` — Historical verification recorded for `feat/jules-automation-pipeline`
*Completed PBIs synchronized across `02`, `03`, `05`, `06`, and `15` during `QUEUE-SYNC-001` (2026-10-12).*

The verification counts below are retained dated ledger claims, not tests rerun by this planning task. The current branch may differ; consult Git and actual test evidence before relying on them.

| Work Item ID | Title | Parent Feature | Branch Commit | Verification Evidence |
|---|---|---|---|---|
| `PBI-001` | **Express Route Auth Parity & `SEC-008` Maps Session Guard** | `FEAT-ADM-001` | `CURRENT` | `3/3` parity & security tests passed (`scripts/test_pbi001_route_auth_parity.ts` / `scripts/route-auth-parity.test.ts`) |
| `PBI-002` | **Close `/api/onboard` Privilege Escalation Vector** | `FEAT-ADM-001` | `dea33ca` | `28/28` contract tests passed (`scripts/test_security_tenant_isolation.ts`) |
| `PBI-003` | **Statutory Rates Calculation Verification (`coctFY2025`)** | `FEAT-VAL-003` | `CURRENT` | Statutory tariff & regression suite passing (`src/services/SpatialComputationService.ts:314`) |
| `PBI-004` | **Provider-Agnostic Commercial Checkout Engine** | `FEAT-COMM-001` | `021e03c` / `e1d02a6` | `22/22` contract tests passed (`scripts/pbi004_005.commercial_entitlement.test.ts`; live PSP gated on `RES-005`) |
| `PBI-005` | **Server-Side Entitlement & Quota Guard Middleware** | `FEAT-COMM-001` | `021e03c` / `e1d02a6` | `22/22` contract tests passed (`scripts/pbi004_005.commercial_entitlement.test.ts`) |
| `PBI-006` | **Cryptographic SHA-256 Report Sealing Engine** | `FEAT-REP-002` | `3d0bd5b` | `10/10` contract tests passed (`scripts/pbi006.report_sealing.test.ts`) |
| `PBI-007` | **Evidence-Sealed Due Diligence Dossier PDF Export** | `FEAT-REP-001` | `661db4a` | Integrated with `requireEntitlement` & `ReportSealStore` (`scripts/pbi007.dossier_export.test.ts`) |
| `PBI-008` | **DMS 2015 3D Envelope & Massing UI Polish** | `FEAT-PLAN-001` | `a1e4736` | `2/2` contract tests passed (`scripts/pbi008.massing_ui.test.ts`) |
| `PBI-009` | **Multi-Parcel Site Assembly Feasibility Calculation** | `FEAT-SPAT-001` | `85858a1` | `2/2` contract tests passed (`scripts/pbi009.site_assembly.test.ts`) |
| `PBI-010` | **Valuation Objection Evidence Pack Generator** | `FEAT-VAL-001` | `beac6c9` | `3/3` contract tests passed (`scripts/pbi010.objection_pack.test.ts`) |
| `PBI-011` | **Comparable Sales Spatial Matching Algorithm** | `FEAT-VAL-002` | `c7a3345` | `1/1` contract test passed (`scripts/pbi011.comps_matching.test.ts`) |
| `PBI-012` | **Production Outbound MCP Server API Key Guard** | `FEAT-DEV-001` | `7d2a0d1` | `88/88` MCP contract & auth tests passed (`scripts/pbi012.mcp_auth.test.ts`) |
| `PBI-017` | **White-Label Corporate Branding for PDF Dossiers** | `FEAT-COMM-003` | `683f431` | `3/3` contract tests passed (`scripts/pbi017.whitelabel_pdf.test.ts`) |
| `PBI-018` | **Enterprise Immutable Audit Logging Stream (`ENAB-014` / `OBS-001`)** | `FEAT-ENT-001` | `CURRENT` | `6/6` service/route tests (`scripts/pbi018.audit_logging.test.ts`) & `3/3` static rule tests (`scripts/firestore_rules.static.test.ts`) |
| `PBI-019` | **Multi-Seat Tenant Invitations & Atomic Redemption (`SEC-002`)** | `FEAT-ADM-002` | `CURRENT` | `7/7` contract/unit/UI tests passed (`scripts/pbi019.tenant_invites.test.ts`) |
| `PBI-026` | **Land Use Permitting Rights Matrix (DMS 2015 Rules)** | `FEAT-PERM-001` | `be2da97` (feature remains PARTIAL in Document 05) | `npm run test:quality` on 2026-10-15 executes the expanded rights-matrix suite (16 top-level + five nested cases). Earlier 14-test count is historical. Registration/conversion inherited from PBI-037; statutory completeness and licensing remain open. |
| `PBI-027` | **Section 42 Departure Delta Calculator & Hard Blocker Rules Engine** | `FEAT-PERM-002` | `5eab8fc` (feature remains PARTIAL in Document 05) | `npm run test:quality` on 2026-10-15 executes the expanded departure suite (17 top-level + 12 nested cases). Earlier 12-test count is historical. PBI-036 auth checks pass locally; tests do not establish real spatial derivation, statutory authority or deployed behavior. |
| `PBI-036` | **PermitWise Route Authorization Parity & Fail-Closed Token Guard** | `FEAT-PERM-001` / `002` | `9056e5c` plus current worktree | Explicit owner handover; new regressions reproduced and passed. `npm run test:quality`: 51 runner tests, zero failures/skips/cancellations; shared auth/access 11 runner tests pass. Final tsc, lint, build, scoped/history security and docs-link gates pass. [Plan §8](../plans/2026-10-14-pbi-036-permitwise-route-authorization-and-test-registration.md#8-resume-ledger--2026-10-15) records exact checks and local/deployed boundary. No new commit or deployment by this session. |
| `PBI-037` | **PermitWise Test Executability & Behaviour-Assertion Conversion** | Quality / CI | `9056e5c` (inherited completion record) | Inherited registration/conversion retained; source confirms `test:quality` and CI wiring, zero `readFileSync` checks. Current `npm run test:quality`: 51 runner tests, zero failures, including nested cases and one regression file that internally prints 40 passed checks. This session does not newly dispatch PBI-037 or certify hosted CI. |
| `PBI-028` | **Development Potential & Opportunity Scoring Engine** | `FEAT-PERM-003` | Historical `feat/permitwise-pbi027` scenario work | Earlier local test results do not establish acceptance. Status remains **PARTIAL/BLOCKED**: inputs are unverified and caller-reported constraints require review. The `proposedLandUseClass` path can return parking quotas without verified PT-area evidence; this remains open. No live data integration, legal/statutory certification or deployment is claimed. See the [PBI-028 plan](../plans/2026-10-15-pbi-028-opportunity-scoring-engine.md). |

---

## 2. Intake Protocol for Autonomous Coding Agents

When an autonomous implementation agent enters this repository:

1. **Step 1:** Select only a currently eligible item from §1.A `NOW READY`. Its old PBI-001/018/019 sequence is superseded by their §1.E ledger status. If no eligible row exists, stop for selection/unblocking; PBI-014's completed planning package does not authorize coding.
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

| Historical position (not active dispatch) | Work item recorded in §1.E | Sits inside | Gate recorded by overlay |
|---|---|---|---|
| #1 | `PBI-001` (residual `SEC-008`) | `MS-01` | `GATE-04`…`GATE-06` |
| #2 | `PBI-018` (`FEAT-ENT-001` / `OBS-001`) | `WAVE-4` (`MS-02` / `MS-13`) | `GATE-05`, `GATE-06` |
| #3 | `PBI-019` (`FEAT-ADM-002` / `SEC-002`) | `MS-02` / `MS-09` | `GATE-04`, `GATE-05`, `GATE-06` |

> **Standing caveat on `PBI-004`/`PBI-005` (`§1.E`), re-confirmed 2026-10-12:** `PBI-004`'s title ("Stripe & PayFast Commercial
> Checkout Engine") names providers. Billing ports/stores and an acknowledgement-only webhook exist; checkout returns 503 PSP_NOT_CONFIGURED (SRC-047). Historical implementation records (`021e03c`/`e1d02a6`) do not establish verified payment fulfillment,
> but `RES-005` is still **`PLANNED`/OPEN** and `MS-03` requires it to close before live merchant activation —
> while `DEC-006`/`SPEC-UPDATE-003` already mark a dual adapter `APPROVED`/`ACCEPTED`. That contradiction is
> `CONFLICT-011` and this queue does **not** resolve it.

**Two rules the overlay introduces, binding on this queue:**

1. **No `MS-` milestone may pull work that is not already in one of the queues above.** A milestone is a sequencing statement, never a work item. If a milestone needs something absent from `05`/`06`, that is a backlog gap to record. `CONFLICT-008` was the live example — `RET-01`…`RET-06` existed only in the PDF mirror, so `MS-08` had nothing executable. **That gap is now closed** (2026-10-08, Task #27): the retention set is represented by `PBI-021`…`PBI-024` plus the pre-existing `PBI-014`/`PBI-017`, and all seven import-promoted rows appear in the `LATER` queue below so the rule keeps biting. **The rule itself is unchanged and still binding** — closing G-4 moved the work into `05`, it did not let `10` §4 invent it. The remaining unrepresented import families (`GROW-##`, `ENT-##`, `MOAT-01`, `REV-08`, `REV-10`) are still gaps by design, held with per-row reasons in `09` §5 and `13` §4.
2. **Automated launch and manual pilot each require explicit charging approval.** The inherited automated `CDG-01` checklist remains blocked on its specified platform, merchant and instrumentation gates (`SEC-008`/`PBI-001`, `SEC-002`/`PBI-019`, `RES-005`, `G-1`/`ENAB-018`; Document 10 §5). PBI-039 may instead prepare a separately approved manual pilot without subscription automation or ENAB-018 software completion. Before any manual payment, review a concrete eligible evidence bundle, agreed R200 total/scope/deadline, approved payment method with receipt/reconciliation, private handling/delivery and retention, founder QA, refund handling and a manual cost/time/feedback record. Relevant security/privacy/source risks must be resolved for that actual process. No approval to charge, contact buyers or operate the pilot is granted here; manual process evidence is required, not an exemption from assurance.

**Owner lanes** (`PO/GTM`, `PLATFORM`, `WEB/GIS`, `DATA`, `QA/SEC`, `AGENT`) are defined in [`10-DELIVERY-WAVES.md` §3](10-DELIVERY-WAVES.md) and referenced, never redefined, here. Lanes are accountability boundaries, not headcount.

---

## 4. `LATER` Queue (not dispatchable now — transcribed from `05-PRODUCT-BACKLOG.md`)

Wave, status, and dependency columns below are **copied from `05`**, not re-derived here. If `05` changes, this table is wrong and must be re-synced.

| Work Item ID | Title | Wave (per `05`) | Status | Recorded dependency | Why not dispatchable in this queue |
|---|---|---|---|---|---|
| `PBI-021` | **Project Workspace Evidence Timeline Consolidation** | `WAVE-3` | `PROPOSED` | `PBI-019`, `ENAB-003` | Promoted 2026-10-08 from the commercial import (`RET-02`). Unscored, no plan in `docs/plans/`, and its authoritative-store question is still an open decision (`09` §4). |
| `PBI-022` | **Reusable Analysis Templates** | `WAVE-3` | `PROPOSED` | `PBI-021` | Promoted from `RET-03`; same reasons. Must reuse `userPreferences/{uid}` sync, never fork a second preferences model (`AGENTS.md` §4). |
| `PBI-023` | **Evidence-Copilot Output Governance** | `WAVE-3` | `PROPOSED` | `PBI-003`, `ENAB-005`, `GATE-12` | Promoted from `RET-05`. Governance on the existing agent surface (`CAP-013`), not a new AI feature. |
| `PBI-024` | **Dossier Version History & Change Log** | `WAVE-4` | `PROPOSED` | `PBI-006`, `PBI-021` | Promoted from `RET-06`; depends on `PBI-021`. |
| `PBI-025` | **Segment-Aware Onboarding & Verified Sample Dossier** | `WAVE-1` | `PROPOSED` | `PBI-007` | Promoted from `CFR-003`. **Must not display any price** before `RES-011`/`RES-012` settle an offer. |
| `ENAB-017` | **Tenant-Attributed Usage, Cost & Metering Ledger** | `WAVE-1` | `PROPOSED` | `ENAB-005` | Promoted from `COM-08` / foundation `F4`. No price or margin figure was imported with it. |
| `ENAB-018` | **Commercial Funnel & Order-Ledger Instrumentation** | `WAVE-1` | `PROPOSED` | `RES-017` first | Promoted from `COM-05` / `CF-20`. Cannot start before the event taxonomy exists; GA4 stays denied-by-default (`AGENTS.md` §6). |
| `PBI-029` | **Statutory Hard Blocker Gate (Heritage/Coastal/Slope/Flood/Road/Sewer Cap)** | `WAVE-3` | `BLOCKED` | `PBI-028`, Proposed `ADR-0025` | Retained for cross-reference; current disposition is §1.D BLOCKED. The [conditional plan](../plans/2026-10-19-pbi-029-statutory-hard-blocker-gate.md) is not an approved engineering-intake plan. |
| `PBI-030` | **Multi-Parcel Cadastral Union & Contiguity Evaluation** | `WAVE-3` | `PLANNED` | `ENAB-020`, `ADR-0019` | Gated on `ENAB-020` cadastral lineage graph engine. |
| `PBI-031` | **Consolidation Yield & Unutilized Bulk Delta Engine** | `WAVE-3` | `PLANNED` | `PBI-030` | Sequenced after `PBI-030` cadastral union evaluation. |
| `PBI-032` | **Archival Feasibility PDF Dossier Generation** | `WAVE-4` | `PLANNED` | `PBI-026`, `ENAB-022` | Gated on `WAVE-3` permitting screener and `ENAB-022` tamper-evident seal engine. |
| `PBI-033` | **Cryptographic Feasibility Seal & Verification Endpoint** | `WAVE-4` | `PLANNED` | `ENAB-022`, `ADR-0018` | Gated on `ENAB-022` and `ADR-0018` async orchestration. |
| `PBI-034` | **Feasibility Assessment Job Queue & Status Polling** | `WAVE-3` | `PLANNED` | `ENAB-019`, `ADR-0018` | Gated on `ENAB-019` job queue infrastructure. |
| `PBI-035` | **Regulatory Scheme Amendment Detection & Reassessment Trigger** | `WAVE-4` | `PLANNED` | `ADR-0022`, `PBI-033` | Gated on `PBI-033` dossier baseline and by-law watcher triggers. |
| `ENAB-019` | **Asynchronous Feasibility Assessment Job Queue** | `WAVE-3` | `PLANNED` | `ADR-0018` | Infrastructure enabler for multi-second spatial/statutory evaluations. |
| `ENAB-020` | **Cadastral Lineage Graph & Assembly Store** | `WAVE-3` | `PLANNED` | `RES-024`, `ADR-0019` | Spatial data enabler; gated on `RES-024` data validation. |
| `ENAB-021` | **Spatial Risk Vector & Hard Blocker Pipeline** | `WAVE-3` | `PLANNED` | `ADR-0024`, `ADR-0025` | Spatial compute enabler for overlay clipping and constraint detection. |
| `ENAB-022` | **Tamper-Evident Feasibility Cryptographic Seal Engine** | `WAVE-4` | `PLANNED` | `ADR-0018`, `ADR-0021` | Trust & security enabler for immutable SHA-256 report verification. |

> **Import-promoted rows (2026-10-08, Task #27).** The seven rows above entered the tree from the three commercial
> PDF mirrors and are transcribed from `05-PRODUCT-BACKLOG.md` §2 / `06-TECHNICAL-ENABLER-BACKLOG.md` §1, not
> re-derived here. **None is dispatchable**: none has an implementation plan in `docs/plans/`, none is scored
> (`05` §4 explains why scoring them would fabricate evidence), and `MS-08`'s retention acceptance is unmeasurable
> while gap G-1 stands. They are listed so this queue remains the complete picture of what exists — which is
> exactly what §3 rule #1 requires a milestone to point at. `RES-011`…`RES-020` (`07` §1) gate most of them.

> **PermitWise Wave 3–4 items (added 2026-10-14, PERMITWISE-TRIAGE):** rows `PBI-029`…`PBI-035` and `ENAB-019`…`ENAB-022`
> are transcribed from `05-PRODUCT-BACKLOG.md` §2 and `06-TECHNICAL-ENABLER-BACKLOG.md` §1. They represent downstream
> permitting, departure, assembly, and dossier capabilities sequenced behind unblocked prerequisites (`PBI-026`..`028`),
> research spikes (`RES-021`..`024`), or dedicated enablers. None is dispatchable until prerequisite plans are approved.

> **Wave-label alignment note (resolved 2026-10-12, `QUEUE-SYNC-001`):** `10-DELIVERY-WAVES.md` §2 now explicitly places core immutable audit logging (`PBI-018` / `FEAT-ENT-001` / `ENAB-014` / `OBS-001`) in `WAVE-4` alongside multi-seat tenancy (`PBI-019` / `FEAT-ADM-002`), while external SIEM export, SSO/SAML, and SOC2/ISO readiness remain in `WAVE-5`. Both `PBI-018` and `PBI-019` have been promoted to `§1.A NOW READY` above.

## 5. `DEFERRED` Queue (evaluated and deliberately postponed — needs a `DEC-` record to revive)

| Item | Backlog ID / status | Reason for deferral |
|---|---|---|
| **Sub-Meter Satellite Change Detection Spike** | `PBI-020` (`WAVE-7`, `RESEARCH`, dep `RES-009`, score 21 / `P4`) | Lowest-scored item in the backlog; imagery licensing cost is unresolved (`RES-009`) and no customer evidence in-repo requests it. |
| **Provincial / national expansion** (Stellenbosch, Drakenstein, Overstrand, George, eThekwini) | `WAVE-6` scope, no `PBI-` item exists | `WAVE-6` entry criterion is a fully automated, commercially self-sustaining Cape Town product, which remains gated on live payment activation (`RES-005` / `CDG-01`). |
| **SSO / SAML, external SIEM streaming, and SOC2 / ISO readiness** | `WAVE-5` scope, no `PBI-` item exists | `WAVE-5` entry criterion is 100+ active commercial organization accounts; nothing in the repository evidences any accounts, so the criterion is unmet by definition. |
| **Municipal DAMS rezoning submission integration** | `WAVE-7` scope, no ID | `10-DELIVERY-WAVES.md` §2 lists automated rezoning submission under advanced autonomy; no municipal interface is documented anywhere in-repo, so it cannot be specified yet. |

> Deferring is a decision, not a deletion: each item above keeps its ID and re-enters `NEXT` only when its wave entry criteria are met.

---

## Portfolio reconciliation — 2026-10-15

The actual six-round interview (QDR-026–049) and exact Markdown authorization (QDR-050) govern this amendment. [FEAT-COMM-002](../features/commercial/FEAT-COMM-002-pay-per-export-checkout.md) owns the R200 **total payable** standard agent planning/source brief; [conditional plan](../plans/2026-10-15-first-r200-customer-wedge-and-open-mcp-plan.md) is preparation-only. No current rates estimate, statutory clearance, certified valuation, mandatory MCP/AI, automatic subscription or public cryptographic promise. P0 trust/security retains precedence. [Document 15](15-NEXT-WORK-QUEUE.md) remains dispatch authority; documentation approval does not grant implementation or charging authority.

### PBI-039 operating-preparation boundary

The inherited PBI-R200 NOW READY row is withdrawn by the actual interview and exact documentation authorization, not executed. Numeric owner PBI-039 remains a conditional product/operating preparation item in BLOCKED. The R200 plan is not an approved TDD implementation plan. No PBI-039 code, payment, prospect contact, merchant activation or agent/skill write may be pulled from this queue.

Next action after this package: separately scope the redacted sample and source bundle; resolve founder QA/private delivery/refund/capacity and payment/operating approval. Then validate a legitimate paid delivered order and repeat-use/economics before proposing automation. MCP/cryptographic public verification/subscription implementation are not pilot minimums. Existing P0 trust items and unrelated approved work retain their own priority and authority.

*End of Document 15 — Next Work Queue*
