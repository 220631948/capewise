<!--
FILE: docs/audits/AUDIT-2026-10-PROTECTED-CHANGE-PROPOSALS.md
PURPOSE: Register of documentation/governance changes the AUDIT-2026-10 pass found necessary but was NOT authorized to apply (outside the user-approved protected-edit list, or touching files owned by another pass). Each item is proposed with exact evidence and ready-to-apply wording.
LAST-VERIFIED: 2026-10-15 (planning table approved/applied; separate protected follow-ups remain proposed)
CHANGE NOTES: 2026-10-14: created by B5-P of AUDIT-2026-10 (audited revision 5eab8fc).
  - 2026-10-15 (Codex continuation): preserved historical content; added current evidence, limitations and review disposition.
-->

# Protected-change proposals — awaiting owner approval

> **Companion register:** the sibling PERMITWISE-DOC-AUDIT pass maintains [`PROTECTED_FILE_PROPOSED_CORRECTIONS.md`](PROTECTED_FILE_PROPOSED_CORRECTIONS.md) (seven diff-ready proposals with proof commands). Its items overlap this file's P-01/P-02/P-03/P-06; both are registered in `../DOCUMENTATION_MAP.md` §3 as **proposal queues only**. Owners should consolidate the two lists in one decision pass — neither file is applied policy.

| # | Target file | Current (verbatim-ish) | Proposed | Evidence / reason |
|---|---|---|---|---|
| P-01 | `AGENTS.md` §13 | "`allowedDomains` in `server.ts` `/api/proxy` (~line 610)" | "…(`/api/proxy` `allowedDomains`, `server.ts:702`)" | Array actually begins server.ts:702 (B6-confirmed); §13 was NOT in the approved edit scope (only §1/§3/§15) |
| P-02 | `src/agent-core/AGENTS.md:37–45` + `src/agent-core/tools/registry.ts:55–57` | dual-write rule states "missing either breaks production outbound calls" and proxy list is "the enforcement boundary" | Scope the rule to **proxy-bound** tools; state that tools fetched directly by server-side code bypass `/api/proxy` (e.g. solar/places hosts at `server.ts:1674,4349`); add "deny-on-unknown" posture | R-OPS-02; B6 verdicts 4; the rule's stated consequence is falsifiable at this revision |
| P-03 | `docs/planning/03-FEATURE-PORTFOLIO.md:369,383,397` | claims `POST /api/permitwise/feasibility/screen`, `POST .../departures/evaluate`, `POST .../assembly/evaluate` | Replace with delivered surface (`GET .../parcels/:sg26/zoning-feasibility`, `POST .../parcels/:sg26/departure-eval`) + note assembly route is Planned only | R-DOC-05 / CONFLICT-2026-10-02; sibling pass corrected `05`, `03` untouched |
| P-04 | root `README.md` Technology Stack lines | "MapLibre GL JS 6.9", "React Router v8", "PostgreSQL (production) via Drizzle" | Re-pin from `package.json` (maplibre-gl `^6.11.2`; app imports `react-router` ^8.4.0 while `react-router-dom` ^7.18.4 is declared-but-unused), and replace the production-DB line with "adapter exists; system of record contested — see CONFLICT-2026-10-08" | AGENTS.md §2 forbids adapters/README carrying drifted restatements; B2c items 8/9; README is read-only for this campaign |
| P-05 | `docs/planning/15-NEXT-WORK-QUEUE.md` §1.E rows `PBI-026`/`PBI-027` | "13/13 … passing" / "8/8 … passing" | Rewrite as "authored; **not wired to any executing command** at 5eab8fc" until CI integration (queue change-notes already disclose; cell text should follow) | SRC-043 (sibling) + B6 verdict 8 |
| P-06 | `docs/engineering/domains/tenancy-and-authorization.md` Algolia paragraph | cites `server.ts:1221/1233/1243`, `algolia.ts:40,46` | Re-verify against current search path (`/api/search` handler ~:1171, `enforceSearchAccess`) then update | Only the two verified helper groups were corrected this pass; remaining anchors left flagged in CONFLICT-2026-10-07 |
| P-07 | `docs/engineering/domains/agent-core.md` | egress probe / `widen()` pointer prose | Update after P-02 lands so the two mirrors agree | Same dual-write drift class |
| P-08 | `package.json` scripts | add `"test:permitwise": "tsx scripts/pbi026.permit_rights_matrix.test.ts && tsx scripts/pbi027.departure_delta.test.ts"` | Config change — **out of scope entirely for a docs audit**; owner action for PBI-037 (`AUD-ENAB-024`) | R-SEC-09 mitigation dependency |
| P-09 | `docs/audits/PERMITWISE_EVIDENCE_DOSSIER.md` DOC-AUDIT-PW-02 | "currently shadowed and not reachable" | Refine: reachable during the startup window before lazy `adminApp` init (`server.ts:355` null → :371/:558/:602–617) — B6 evidence | File owned by the sibling pass; recorded, not edited (§18.3/§15 collision rule) |

## 2026-10-15 disposition overlay — read before applying the earlier table

This is a **PROPOSED CHANGE**, not applied policy or implementation authorization. Current source and planning were independently re-read at HEAD `5eab8fc` with concurrent dirty remediation. Earlier proposals remain visible for provenance.

| Earlier proposal | Revalidated disposition |
|---|---|
| P-05 | **Already satisfied in current queue text.** PBI-026/027's §1.E cells now describe authored suites and the missing wired command. Do not reapply the obsolete replacement. Later direct executions recorded in the plan must be distinguished from wired CI execution. |
| P-08 | **Superseded design proposal.** The existing PBI-036/037 plan records a choice to keep tests in `scripts/` and register them through `test:quality`/CI. Do not introduce a competing `test:permitwise` script based on this older proposal. Config edits remain prohibited in this audit. |
| P-09 | **Evidence correction required.** An ordinary startup-window bypass is not established: synchronous early Admin initialization precedes route registration and listening. Describe only the observed absent-dependency branch and the possible caught initialization-failure condition. Keep deployed exploitability unverified. |
| Companion PC-04 | **Historical, already superseded.** The queue uses PBI-036/037; it no longer dispatches the proposed duplicate AUD identifiers. Preserve the old proposal as history rather than recreating an ID family. |
| Companion PC-02 | **Needs updated scope.** The dirty departure POST now mounts `requireAuth()`. Annotate baseline versus partial working-tree remediation, preserve ADR-0017's Proposed status, and do not imply entitlement or tenant isolation from authentication alone. |

## Concrete documentation-only approval proposal

**APPROVED AND APPLIED — 2026-10-15:** the owner explicitly accepted this table. Planning 05/09/11/13/14/15 and the existing PBI-036/037 plan were synchronized under [SPEC-UPDATE-023](../planning/14-SPECIFICATION-UPDATE-REGISTER.md#spec-update-023-approved-permitwise-planning-synchronization-and-pbi-036-resume). A separate explicit handover authorized resuming PBI-036 implementation; that authority did not come from this documentation table. The [plan §8](../plans/2026-10-14-pbi-036-permitwise-route-authorization-and-test-registration.md#8-resume-ledger--2026-10-15) records final local verification and its limits. The earlier proposal wording below is retained for traceability; separate protected follow-ups remain unapproved.

**Purpose:** make the integrated PermitWise requirements, dependency graph and dispatch records describe the same work. Preserve existing PBI identities, scores, delivery waves, recorded owner decisions and historical evidence. No application implementation is included.

| Existing owner / exact target | Proposed amendment | Evidence / acceptance |
|---|---|---|
| `docs/planning/05-PRODUCT-BACKLOG.md` PermitWise crosswalk | Preserve PBI-027 departure, PBI-028 opportunity, PBI-038 consent/rezoning. Add explicit references to 036/037 acceptance and remaining statutory/data gates where missing; do not mark delivered from dirty source. | Existing crosswalk and DEC-016; compare with graph, traceability and queue after amendment. |
| `docs/planning/09-DEPENDENCY-MAP.md` §6 | Change obsolete graph labels for PBI-027/028; represent PBI-038. Add PBI-036/037 as prerequisite gates for downstream work and correct their graph edges, not just captions. Keep candidate ADR and research nodes visibly unresolved. | Graph currently calls 027 consent and 028 departure; backlog and DEC-016 contradict it. Every new edge must name its owning requirement. |
| `docs/planning/11-RISK-ASSUMPTION-DECISION-REGISTER.md` relevant PermitWise rows | Record partial working-tree auth remediation without closing RISK-011/012. Preserve OQ-004's unresolved PBI-029 scope, all research gates, and Proposed ADR status. | E1 working source; no new ratification or statutory claim. |
| `docs/planning/13-TRACEABILITY-MATRIX.md` PermitWise rows | Synchronize feature/PBI/enabler/dependency references with the accepted crosswalk and corrected graph. | No orphan 038 requirement or duplicate 027/028 meaning across rows. |
| `docs/planning/14-SPECIFICATION-UPDATE-REGISTER.md` amendment entry | Register these approved documentation changes and their evidence, review and actual validation results. Reuse existing amendment identity where it owns the same change; allocate only through the existing registry. | Do not invent a parallel amendment register. |
| `docs/planning/15-NEXT-WORK-QUEUE.md` affected PermitWise entries | Preserve recorded 036/037 approval and their existing status until their owner closes acceptance. Represent PBI-038 in a nondispatchable state. Reconcile §1.B's "unblocked" wording with 028's explicit blockers. | No automatic promotion of 028/038 merely because one prerequisite changes. |
| `docs/plans/2026-10-14-pbi-036-permitwise-route-authorization-and-test-registration.md` Tasks 0/3 and downstream references | Retain historical measured counts with dates. Replace the fixed "61 total passing checks" acceptance with proof that every required suite executed, zero failures, and actual emitted totals. Correct the claim that 038 is already present in queue §1.B. | Task 1 adds negative tests; a fixed historical total cannot prove their execution. Preserve resolved D6/D7 design choices and plan approval history. |

**Review procedure:** recheck target fingerprints and concurrent ownership; apply surgical Markdown amendments serially; independently inspect graph identities/edges and changed requirements; run the existing documentation-link and script-reference checks; report actual results and remaining gates. This scope grants no code edits, migration, Git mutation, deployment, commercial activation, accepted ADR rewrite or downstream implementation.

**Separate protected follow-up, not bundled into this approval:** correct portfolio phantom endpoints (`03-FEATURE-PORTFOLIO.md`); decide whether the four PermitWise briefs receive full Level A content or honest level labels; annotate ADR-0017 without ratifying it; resolve PBI-029 scope and entity-level database authority through their existing owners.
