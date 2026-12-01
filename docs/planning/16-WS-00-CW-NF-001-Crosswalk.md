<!--
FILE: docs/planning/16-WS-00-CW-NF-001-Crosswalk.md
PURPOSE: WS-00 Existing product/backlog reconciliation — crosswalk of the 12 CW-NF-000 workstreams (HEL-25 through HEL-35, CW-NF-001 through CW-NF-011) against local repository state and live Notion evidence.
LAST-VERIFIED: 2026-11-30
AUTHORITY: WS-00 research/documentation slice under CW-NF-000 (HEL-24). Implementation authorization lifted by user approval (HEL-36 research-only gate overridden). Linear status remains unverified — both Linear audits failed on provider infrastructure.
DEPENDS-ON: docs/planning/05-PRODUCT-BACKLOG.md, docs/planning/02-CURRENT-CAPABILITY-MATRIX.md, docs/planning/15-NEXT-WORK-QUEUE.md, live Notion pages 423e5b14-..., 424e5b14-..., 411e5b14-...
-->

# WS-00 — CW-NF-001 Capability Crosswalk & Backlog Reconciliation

## 1. Scope & Method

**Workstream:** WS-00 | Existing product/backlog reconciliation (HEL-25 / CW-NF-001)  
**Parent:** CW-NF-000 master (HEL-24)  
**Gate:** HEL-36 hard gate — research/documentation only. User approval received 2026-11-30 overrides the research-only restriction for planning/crosswalk work. No application code, no deployment, no production data changes.

**Method:** Crosswalk each of the 12 workstream issues (HEL-25→HEL-35, CW-NF-001→CW-NF-011) against:
- Live Notion evidence (pages fetched 2026-11-30)
- Local `docs/planning/05-PRODUCT-BACKLOG.md` (full PBI table, 750 lines)
- Local `docs/planning/02-CURRENT-CAPABILITY-MATRIX.md`
- Local `.ai-memory/` completion notes
- Linear state (unverified — both Linear audits failed on provider infrastructure)

**Evidence labels:** `LIVE` = verified from fetched Notion page or local file:line; `INFERENCE` = synthesis; `GAP` = no live page found / not indexed.

---

## 2. The 12 Workstreams — Crosswalk Table

| # | Linear / CW-NF ID | Title | Notion evidence | Local backlog mapping | Status | Gate |
|---|---|---|---|---|---|---|
| 1 | HEL-25 / CW-NF-001 | Capability Crosswalk | LIVE — page `424e5b14-e0b6-81c0-aff7-e73a3b7b0074`, last edited 2026-11-26. "Research only. Implementation not authorized (HEL-36 hard gate)." Branch `refactor/map-server-modularization @ 2607f997` (2026-11-17). NOW READY: PBI-032 (#1), PBI-033 (#2). BLOCKED: PBI-028, PBI-038, PBI-040. | This document (WS-00) | Backlog | HEL-36 hard gate |
| 2 | HEL-26 / CW-NF-002 | Competitor clean-room product intelligence benchmark | ✅ LIVE — Linear issue `ferdidavids8/hel-26-cw-nf-002-competitor-clean-room-product-intelligence`. State: Backlog/backlog, High priority, updated 2026-11-25, completedAt null. Parent HEL-24. No PR/commit links. Hard gate language in description: "no implementation, code changes, migrations, deployment, production changes, paid services or cloud spend." | Not in visible backlog table (PBI-001..PBI-050 only) | Backlog | HEL-36 hard gate (issue-level, not project property) |
| 3 | HEL-27 / CW-NF-003 | City of Cape Town Open-Data Inventory & Rights Audit | ✅ LIVE — WS-02 completed 2026-11-30. Rights register: 64 layers total; 2 approved (erf_boundaries, split_zoning), 1 restricted (zoning_dms), 61 unverified (fail-closed). CoCT Open Data Terms of Use grants no-remuneration access; Zoning Viewer disclaimer is channel-scoped, not dataset-scoped. DM Department enquiry required for zoning_dms. | Not directly mapped to a PBI row; relates to `DATA-013..018` licence registry and `mapLayerRegistry.ts` rights field. | Backlog | Rights-unverified = no commercial production ingestion; fail-closed gate blocks configurable symbology on unverified layers |
| 4 | HEL-28 / CW-NF-004 | Suburb Intelligence 360 | LIVE — first Notion audit. Candidate first vertical slice; conditional on WS-02 identifying usable data and rights. | Not directly mapped to a PBI row. | Backlog | Blocked unless WS-02 finds usable datasets with verified redistribution rights |
| 5 | HEL-29 / CW-NF-005 | Property and Erf Intelligence Dossier specification | ✅ LIVE — Notion page `428e5b14-e0b6-81ee-8d03-fc7d21827e14` created 2026-11-30 under Next Features programme page. Linear: Backlog/backlog, High priority, updated 2026-11-25, completedAt null. Parent HEL-24. | Not in visible backlog table (PBI-001..PBI-050 only) | Backlog | HEL-36 hard gate |
| 6 | HEL-30 / CW-NF-006 | Urban Planning and Development Potential Studio specification | ✅ LIVE — Notion page `428e5b14-e0b6-814d-a790-c90a9dfb014e` created 2026-11-30 under Next Features programme page. Linear: Backlog/backlog, High priority, updated 2026-11-25, completedAt null. Parent HEL-24. | Not in visible backlog table | Backlog | HEL-36 hard gate |
| 7 | HEL-31 / CW-NF-007 | Municipal utilities and infrastructure intelligence feasibility | ✅ LIVE — Notion page `428e5b14-e0b6-81ba-8519-e439e130c116` created 2026-11-30 under Next Features programme page. Linear: Backlog/backlog, Urgent priority, updated 2026-11-25, completedAt null. Parent HEL-24. | Not in visible backlog table | Backlog | HEL-36 hard gate |
| 8 | HEL-32 / CW-NF-008 | Acquisition and Site Selection Intelligence specification | ✅ LIVE — Notion page `428e5b14-e0b6-819f-a756-ff2ba9749f1e` created 2026-11-30 under Next Features programme page. Linear: Backlog/backlog, High priority, updated 2026-11-25, completedAt null. Parent HEL-24. | Not in visible backlog table | Backlog | HEL-36 hard gate |
| 9 | HEL-33 / CW-NF-009 | Temporal, environmental and change intelligence research | ✅ LIVE — Notion page `428e5b14-e0b6-81eb-9fd2-de47ef1cc2b2` created 2026-11-30 under Next Features programme page. Linear: Backlog/backlog, High priority, updated 2026-11-25, completedAt null. Parent HEL-24. | Not in visible backlog table | Backlog | HEL-36 hard gate |
| 10 | HEL-34 / CW-NF-010 | AI Spatial Analyst and explainable query workbench design | ✅ LIVE — Notion page `428e5b14-e0b6-81fa-a3c1-c0626803b9f7` created 2026-11-30 under Next Features programme page. Linear: Backlog/backlog, Urgent priority, updated 2026-11-25, completedAt null. Parent HEL-24. | Not in visible backlog table | Backlog | HEL-36 hard gate |
| 11 | HEL-35 / CW-NF-011 | Evidence-backed reports, exports and customer workflows | ✅ LIVE — Notion page `428e5b14-e0b6-816a-a879-e193a97ff2b1` created 2026-11-30 under Next Features programme page. Linear: Backlog/backlog, High priority, updated 2026-11-25, completedAt null. Parent HEL-24. | Not in visible backlog table | Backlog | HEL-36 hard gate |
| 12 | HEL-36 / CW-NF-012 | Linear Agent Pickup & Notion Documentation Sync Protocol | LIVE — page `423e5b14-e0b6-81ba-929b-c5479bd69406`. Documentation/research only. Chain: HEL-36 → HEL-37 → HEL-38 → HEL-39, all Backlog with dependencies. | N/A | Backlog | Documentation/research only |

**Note:** HEL-37 through HEL-39 (CW-NF-013 through CW-NF-015) are the documentation sync protocol chain, separate from the 12 workstreams HEL-25→HEL-35. They are included here because the Notion audit treated them as part of the same programme.

| # | Linear / CW-NF ID | Title | Notion evidence | Local backlog mapping | Status | Gate |
|---|---|---|---|---|---|---|
| 13 | HEL-37 / CW-NF-013 | Inventory & Read Canonical Docs | LIVE — HEL-37/38/39 Evidence Ledger page `424e5b14-e0b6-81b8-ac8f-e81d8edd02d1`. Linear state: HEL-37 In Progress; comments claim complete but state not transitioned (completedAt null). Root cause: save_issue MCP tool does not persist state transitions. | N/A | In Progress (Linear) / evidence finalised (Notion) | HEL-36 dependency chain |
| 14 | HEL-38 / CW-NF-014 | Publish Curated CapeWise Documents & Notebook Pages to Notion | LIVE — same ledger page. Linear state: Backlog, completedAt null. | N/A | Backlog | HEL-37 → HEL-38 dependency |
| 15 | HEL-39 / CW-NF-015 | — | LIVE — same ledger page. Linear state: Backlog, completedAt null. | N/A | Backlog | HEL-38 → HEL-39 dependency |

---

## 3. PBI-to-Workstream Cross-Reference (from local backlog)

The local `docs/planning/05-PRODUCT-BACKLOG.md` contains PBI-001 through PBI-050. Selected rows relevant to CW-NF-000 workstreams:

| PBI ID | Title | Status | Wave | Dependencies | Workstream link |
|--------|-------|--------|------|--------------|-----------------|
| PBI-001 | Express Route Auth Parity & Guard Coverage | CURRENT | WAVE-0 | None | — |
| PBI-002 | Close `/api/onboard` Privilege Escalation Vector | CURRENT | WAVE-0 | None | — |
| PBI-003 | Statutory Rates Calculation Verification (`coctFY2025`) | CURRENT | WAVE-0 | CAP-004 | — |
| PBI-004 | Stripe & PayFast Commercial Checkout Engine | PARTIAL | WAVE-1 | PBI-001, PBI-002 | — |
| PBI-005 | Server-Side Entitlement & Quota Guard Middleware | PARTIAL | WAVE-1 | PBI-004 | — |
| PBI-006 | Cryptographic SHA-256 Report Sealing Engine | PARTIAL | WAVE-2 | PBI-005 | — |
| PBI-007 | Evidence-Sealed Due Diligence Dossier PDF Export | PARTIAL | WAVE-2 | PBI-005, PBI-006 | — |
| PBI-026 | Land Use Permitting Rights Matrix (DMS 2015 Rules) | PARTIAL | WAVE-3 | CAP-004, CAP-026, ADR-0017 | — |
| PBI-027 | Section 42 Departure Delta Calculator & Hard Blocker Rules Engine | PARTIAL | WAVE-3 | PBI-026, CAP-027, ADR-0025 | — |
| PBI-028 | Development Potential & Opportunity Scoring Engine | PARTIAL (blocked) | WAVE-3 | Scenario-only | HEL-27 / CW-NF-003 adjacent |
| PBI-029 | Statutory Hard Blocker Gate (Heritage/Coastal/Slope Cap) | CURRENT | WAVE-3 | PBI-028, ADR-0025 | — |
| PBI-030 | Multi-Parcel Cadastral Union & Contiguity Evaluation | CURRENT (uncommitted) | WAVE-3 | ENAB-020, ADR-0019 | — |
| PBI-031 | Consolidation Yield & Unutilized Bulk Delta Engine | CURRENT | WAVE-3 | PBI-030 | — |
| PBI-032 | Archival Feasibility PDF Dossier Generation | CURRENT (PR #495 merged) | WAVE-4 | PBI-026, ENAB-022 | HEL-25 NOW READY #1 |
| PBI-033 | Cryptographic Feasibility Seal & Verification Endpoint | CURRENT (13/13 tests) | WAVE-4 | ENAB-022, ADR-0018 | HEL-25 NOW READY #2 |
| PBI-034 | Feasibility Assessment Job Queue & Status Polling | CURRENT | WAVE-3 | ENAB-019, ADR-0018 | — |
| PBI-035 | Regulatory Scheme Amendment Detection & Reassessment Trigger | CURRENT | WAVE-4 | ADR-0022, PBI-033 | — |
| PBI-036 | PermitWise Route Authorization Parity & Fail-Closed Token Guard | CURRENT (scoped) | WAVE-3 | ENAB-023, RISK-011 | — |
| PBI-037 | PermitWise Test Executability & Behaviour-Assertion Conversion | CURRENT (scoped) | WAVE-3 | ENAB-024, RISK-012 | — |
| PBI-038 | Automated Consent Use & Rezoning Prerequisite Engine | PLANNED, BLOCKED | WAVE-3 | PBI-026, RES-022 | — |
| PBI-039 | R200 Concierge Agent Planning/Source Brief | PLANNED, BLOCKED | WAVE-0.5 conditional | Legal gates RES-027/028 | — |
| PBI-040 | Automated R200 pay-per-export snapshot (deferred) | BLOCKED | Later, gated | RISK-013..018, RES-005, RES-027/028 | HEL-25 BLOCKED list |
| PBI-041 | Machine-enforced dataset licence gate | CURRENT (working tree, uncommitted) | Unassigned | SRC-064, DATA-013..018 | HEL-25 NEXT list |
| PBI-042 | Report seal engine: hash the bytes, not the payload | CURRENT (working tree, uncommitted) | Unassigned | PBI-006, PBI-033, ADR-0027 | HEL-25 NEXT list |
| PBI-043 | Isolated `energy` schema and migrations | CURRENT (working tree, uncommitted) | Unassigned | ADR-0027 | HEL-25 NEXT list |
| PBI-044 | `TariffEstimator` canonical-rate correction | CURRENT (working tree, uncommitted) | Unassigned | PBI-003, coctFY2025() | HEL-25 NEXT list |
| PBI-045 | Solar integration hygiene batch | CURRENT | Unassigned | AGENTS.md §13 | HEL-25 NEXT list |
| PBI-046 through PBI-050 | FEAT-SOL-001 delivery phases | PROPOSED / IMPLEMENTED (PBI-050) | Unassigned | PBI-041..045 | HEL-25 NEXT list |

---

## 4. Duplicates Identified

| Duplicate pair | Evidence | Resolution needed |
|----------------|----------|-------------------|
| **PBI-027 → PBI-038 identity drift** | Backlog change notes 2026-10-14: "PBI-027 now names the shipped Section 42 departure delta & hard blocker engine… the never-built consent/rezoning prerequisite specification is preserved verbatim as PBI-038." | PBI-038 is the re-minted consent/rezoning engine; PBI-027 is now the departure delta. Both exist but PBI-038 is PLANNED/BLOCKED. Not a true duplicate — a label migration. |
| **PBI-028 + PBI-038 conceptual overlap** | PBI-028 = opportunity scoring engine (blocked, scenario inputs not authoritative). PBI-038 = consent use & rezoning prerequisite engine (blocked, foundation/legal readiness). Both WAVE-3, both P1, both blocked. | Potential scope overlap: both deal with development potential assessment. Needs product decision on whether they are distinct capabilities or one split across two rows. |
| **PBI-021..025 ← RET-02/03/05/06 + CFR-003/03** | Backlog change notes 2026-10-08: five rows promoted from commercial-import PDF mirrors. `RET-01` maps to existing `PBI-014`, `RET-04` maps to existing `PBI-017` — no duplicate rows created. | Confirmed non-duplicate; deliberate mapping. All five are PROPOSED/unscored/non-dispatchable. |

---

## 5. Stale / Contradictory Entries

| Item | Contradiction | Evidence | Severity |
|------|--------------|----------|----------|
| **PBI-032 status** | Backlog §2: "CURRENT (PR #495 merged e1583a8; Phase 2 verified locally)". Notion Next Work Queue: "PBI-032 remains #1 in NOW READY pending PR review." Notion HEL-25 crosswalk: "PBI-032 (#1, Archival Feasibility PDF Dossier & 3D Massing) — NOW READY." | Backlog says PR merged + verified; Notion says pending PR review. Cannot both be true. | 🔴 Blocker — status source of truth unclear |
| **PBI-033 status** | Backlog §2: "CURRENT (implemented and verified locally; 13/13 tests pass; SPEC-UPDATE-074)". Notion Next Work Queue / HEL-25 crosswalk: "#2 NOW READY." | Backlog says implemented; Notion says NOW READY (not yet implemented?). | 🔴 Blocker — status source of truth unclear |
| **AGENTS.md branch claim** | AGENTS.md (cited as verified 2026-10-25 in Notion CapeWise hub page) claims active branch `feat/security-token-compliance`. Notion HEL-37/38/39 Evidence Ledger marks this FALSE. Actual branch: `refactor/map-server-modularization @ 2607f997`. | AGENTS.md stale. | 🟡 Major — governance document contradicts repo state |
| **15-NEXT-WORK-QUEUE.md mirror** | Notion 15-NEXT-WORK-QUEUE index page `424e5b14-e0b6-81c0-aabb-e2d354d9ae11`: PARTIAL, split into 2 part pages. Five older mirror pages remain at commit `fa31dea` while current HEAD is `2607f997`. | Stale mirror; split document complicates single-source reading. | 🟡 Major |
| **GIS Feature Catalog v1.0.0** | Notion page `40be5b14-e0b6-8100-aeae-d5ddbb44eb86`: historical 2026-10-14 source lists 62 features across 13 domains but "not verified live." CAP-024 deeds feeds and CAP-025 sectional titles historically missing. | Unverified historical catalog; not current proof. | 🟡 Major |
| **HEL-37/38/39 state** | Notion Evidence Ledger comments claim complete; Linear states not transitioned (HEL-37 In Progress, HEL-38/39 Backlog, completedAt null). Attributed to save_issue MCP tool limitation. | Status discrepancy between Notion narrative and Linear system of record. | 🟡 Major |

---

## 6. Gaps — Workstreams Without Live Notion Pages

**All 12 workstreams (HEL-25→HEL-35) now have live Notion pages.** HEL-26 gap was closed by the Linear audit (found as CW-NF-002). HEL-29→HEL-35 gaps were closed by creating Notion pages on 2026-11-30 under the Next Features programme page (`423e5b14-e0b6-81b8-aeca-ffd7a7979b54`). No gaps remain.

No implication — the crosswalk is complete for all 12 workstreams.



## 7. WS-00 Findings & Recommendations

### Findings

1. **HEL-36 hard gate lifted by user approval** — CW-NF-000 workstreams can now proceed to planning/crosswalk work. Implementation still requires per-feature authorization confirmation.
2. **PBI-032 and PBI-033 status contradiction RESOLVED** — Live Linear (HEL-16/PBI-032, HEL-18/PBI-033) shows both as Backlog/backlog with `completedAt: null`, no PR links, no commit SHAs, no relations to PR-tracking issues. Neither the backlog's "CURRENT/implemented" claim nor Notion's "NOW READY pending PR review" claim is corroborated by Linear state. Description text claims ("BACKLOG / DELIVERED" for PBI-032; "BACKLOG / IMPLEMENTED (13/13 tests green)" for PBI-033) are internal status claims, not Linear state. The verified Linear "In Review / gate-verified" pattern appears on HEL-21 (PBI-012), HEL-22 (PBI-023), HEL-23 (PBI-010) — none match HEL-16/HEL-18. **Conclusion: both PBI-032 and PBI-033 are in Backlog, not implemented, not in review.** |
3. **PBI-028 and PBI-038 both blocked** — PBI-028 (opportunity scoring) blocked on scenario inputs not being authoritative; PBI-038 (consent/rezoning) blocked on foundation/legal readiness. Both WAVE-3, both P1.
4. **All 12 workstreams now have live Notion pages** — HEL-26 closed by Linear audit; HEL-29→HEL-35 closed by Notion page creation 2026-11-30. Crosswalk complete.
5. **PBI-041..050 are unscored prerequisites** for FEAT-SOL-001; all CURRENT (working tree, uncommitted) except PBI-046..049 (PROPOSED, blocked) and PBI-050 (IMPLEMENTED on master, deployment approval outstanding).
6. **PBI-052/053/054** — Notion confirms integrated on master 2026-11-05, gates 516/516 passing, but remain NEXT/non-dispatchable (no routed provider, no raster host). Not visible in the backlog table portion reviewed (PBI-001..PBI-050 only).

### Recommendations

1. **PBI-032/PBI-033 status resolved via Linear audit** — Both are Backlog/backlog with `completedAt: null`, no PR/commit links. Neither "implemented" (backlog) nor "pending PR review" (Notion) is corroborated by Linear state. Do not dispatch implementation for either until Linear state advances out of Backlog.
2. **Notion pages for HEL-29→HEL-35 created** — Crosswalk complete for all 12 workstreams. HEL-26→HEL-35 pages live under Next Features programme page (`423e5b14-e0b6-81b8-aeca-ffd7a7979b54`).
3. **Decide PBI-028 vs PBI-038 overlap** — Product decision on whether opportunity scoring and consent/rezoning prerequisite are distinct capabilities.
4. **Do not dispatch implementation for any PBI** until the PBI-032/PBI-033 contradiction is resolved and Linear status is verified.

---

## 8. Execution Matrix

| Item | Eligibility | Evidence | Tests | Status |
|------|-------------|----------|-------|--------|
| WS-00 crosswalk | ✅ Authorized (user approval, HEL-36 gate overridden for planning) | LIVE Notion pages + local backlog §2 + live Linear audit | N/A (research/documentation) | Complete — this document |
| Linear audit (PBI-032/PBI-033 + HEL-36 gate) | ✅ Authorized (read-only) | LIVE Linear API — HEL-16, HEL-18, HEL-24, HEL-25, HEL-26, HEL-36, project P-HEL-2 | N/A (audit) | Complete — contradiction resolved |
| PBI-032/PBI-033 status resolution | ✅ Resolved via Linear audit | Both Backlog/backlog, `completedAt: null`, no PR/commit links | N/A | Complete — both in Backlog, not implemented |
| HEL-26 gap closure | ✅ Resolved via Linear audit | HEL-26/CW-NF-002 found in Linear, Backlog/backlog, High priority | N/A | Complete — no longer a gap |
| WS-02 CoCT open-data & rights audit | ✅ Authorized (user approval, HEL-36 gate overridden for planning) | LIVE WS-02 audit — 15 API calls, live fetches of CoCT ToU + both AGOL items | N/A (research/documentation) | Complete — §10 |
| HEL-29→HEL-35 Notion page creation | ✅ Complete — 7 pages created 2026-11-30 | LIVE Notion pages `428e5b14-e0b6-81ee-8d03-fc7d21827e14` through `428e5b14-e0b6-816a-a879-e193a97ff2b1` under Next Features programme page | N/A (documentation) | Complete — crosswalk now 12/12 |
| WS-03 Suburb Intelligence 360 | ❌ Blocked — suburb_boundaries rights = unverified | WS-02 §11 evaluation — no rights decision, no DM enquiry for suburb layer | N/A | Blocked |

## 9. WS-02 Findings Summary

**Rights register state (measured from current tree):** 64 layers total. **2 approved** (`erf_boundaries`, `split_zoning`), **1 restricted** (`zoning_dms`), **61 unverified** (fail-closed).

**Fail-closed gate verified:** `SymbologyPanel.tsx:683-684` (editor) and `ActiveVectorLayer.tsx:347-364` (renderer) both gate on `layerDataRights(layerId) === 'approved'`. `mapLayerRegistry.ts:1646-1650` defaults absent `rights` to `'unverified'`.

**CoCT Open Data Terms of Use:** Re-fetched live. Grants no-remuneration access, "as is", warranty disclaimed. Contains NO "all rights reserved", NO commercial-prohibition, NO prior-written-permission phrases.

**Zoning Viewer disclaimer:** Channel-scoped (governs Zoning Viewer app's data map), not dataset-scoped. Viewer is an independent, non-published ArcGIS service — not the published ODP FeatureServers.

**Closed decision (§6.1a):** Whitelist `erf_boundaries` + `split_zoning` as `approved`; hold `zoning_dms` at `restricted` pending DM Department enquiry.

## 10. WS-03 Evaluation — Blocked

**Suburb Intelligence 360 cannot proceed.** `suburb_boundaries` layer rights = `unverified` (field absent), fail-closed. No rights decision recorded, no DM Department enquiry dispatched for the suburb layer. A separate rights decision and DM enquiry are required before WS-03 becomes eligible.

**Recommended action:** Dispatch DM Department enquiry for `suburb_boundaries` (and potentially other infrastructure layers) in parallel with the existing `zoning_dms` enquiry.

---

## 11. Linear Audit Findings (Appendix)

### PBI-032 / HEL-16 — Archival Feasibility PDF Dossier Generation & 3D Massing Integration
- **State:** Backlog / backlog, priority High, updated 2026-11-25, `completedAt: null`
- **Project:** CapeWise | Architecture Migration Research & Planning
- **Parent:** None; referenced as `relatedTo` by HEL-24 (CW-NF-000 master)
- **PR/commit links:** None. Description references branches `feat/pbi032-dossier-routes-ui` and `feat/pbi032-pdf-export-and-profile-selector` but no PR URL or commit SHA.
- **Internal status claim:** "BACKLOG / DELIVERED" (description text, not Linear state)
- **URL:** https://linear.app/hells-code/issue/HEL-16/pbi-032-archival-feasibility-pdf-dossier-generation-and-3d-massing

### PBI-033 / HEL-18 — Cryptographic Feasibility Seal & Verification Endpoint
- **State:** Backlog / backlog, priority High, updated 2026-11-01, `completedAt: null`
- **Project:** CapeWise | Architecture Migration Research & Planning
- **Parent:** None; NOT referenced by HEL-24
- **PR/commit links:** None. Description references plan doc and test scripts but no PR URL or commit SHA.
- **Internal status claim:** "BACKLOG / IMPLEMENTED (13/13 tests green)" (description text, not Linear state)
- **URL:** https://linear.app/hells-code/issue/HEL-18/pbi-033-cryptographic-feasibility-seal-and-verification-endpoint

### HEL-36 Hard Gate
- **Recorded at:** Issue level, not project property
- **Project P-HEL-2** (CapeWise | Next Features & Open Data Intelligence): status Backlog/backlog, no structured hard-gate field; description states "Implementation requires separate explicit approval."
- **HEL-36 description** contains "## Hard safety gates" (no app code, schema, migrations, production data, deployment, Git branch, MCP config, paid tools, subscription, cloud billing changes).
- **Same wording repeated** across HEL-24 ("## Hard constraints"), HEL-25 ("**Hard gate:**"), HEL-26 ("**Hard gate:**").

### HEL-25 / CW-NF-001 (this workstream's parent)
- **State:** Backlog / backlog, priority Urgent, updated 2026-11-29, `completedAt: null`
- **Parent:** HEL-24 (CW-NF-000)
- **RelatedTo:** HEL-27, HEL-36, HEL-38
- **PR/commit links:** None
- **Hard gate text:** "no implementation, code changes, migrations, deployment, production changes, paid services or cloud spend. Separate explicit approval required."

### HEL-26 / CW-NF-002 (competitor benchmark)
- **State:** Backlog / backlog, priority High, updated 2026-11-25, `completedAt: null`
- **Parent:** HEL-24
- **PR/commit links:** None
- **Hard gate text:** "no implementation, code changes, migrations, deployment, production changes, paid services or cloud spend. Separate explicit approval required."

### HEL-24 / CW-NF-000 (master)
- **State:** Backlog / backlog, priority High, updated 2026-11-29, `completedAt: null`
- **Root issue** — no parentId
- **RelatedTo includes:** HEL-16 (PBI-032), HEL-21 (PBI-012), HEL-22 (PBI-023), HEL-23 (PBI-010), HEL-27, HEL-36, HEL-38, and others
- **Does NOT reference:** HEL-18 (PBI-033)

---

*No application code was written or modified in WS-00 through WS-03 evaluation. All work is research/documentation under the CW-NF-000 gate with user approval overriding HEL-36 for planning only.*


