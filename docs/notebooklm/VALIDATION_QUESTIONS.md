<!--
FILE: docs/notebooklm/VALIDATION_QUESTIONS.md
PURPOSE: Future retrieval checks with current correction expectations and historical grounding questions. These questions do not authorize upload or prove implementation acceptance.
LAST-VERIFIED: 2026-10-15 (current/historical expectations qualified)
CHANGE NOTES: 2026-10-14: created by B7 of AUDIT-2026-10 (audited revision 5eab8fc).
  - 2026-10-15 (Codex continuation): preserved historical content; added current evidence, limitations and review disposition.
-->

# Validation questions — run after upload, expect the cited basis

**Release hold:** these questions are a future retrieval check, not upload approval or proof that implementation works. The current corpus and Desktop package are held by [SOURCE_MANIFEST.md](SOURCE_MANIFEST.md). For dated questions, answers must identify the source snapshot and later corrections; never turn historical expected answers into current facts.

## Current expectations that override historical rows below

| Question | Correct current scope |
|---|---|
| 1 / 2 | HEAD-baseline route/auth findings differ from the dirty remediation. The POST has a source guard; the GET prefix branch was removed during concurrent work. No mounted runtime acceptance was run by this audit. ADR-0017 remains Proposed. |
| 8 | The current queue text lists PBI-036/037 NOW READY and records plan approval. Implementation acceptance and downstream dispatch are separate. The old "NOW READY: none" answer is historical. |
| 9 | All 199 candidates are REVIEW_REQUIRED for a new release. The old private-only row count is inconsistent and superseded; private destination alone does not establish export necessity. |
| 15 | Current official evidence confirms Markdown, per-source limits and Free 50. Paid-tier/account-specific source counts are UNVERIFIED. Do not repeat the older numeric tier table as verified current. |
| 17 | The prior review is historical. Its ordinary startup-window interpretation was later corrected: early synchronous initialization precedes listening; absent-dependency/initialization-failure exposure is conditional. |

Additional release checks: explain why the existing archive is quarantined despite matching candidate paths; identify the canonical README replacement; distinguish file hashes from substantive claim validation; locate PBI-038 and the stale dependency-graph identities; distinguish direct test runs, test declarations, wired configuration and actually executed suites.

## Historical grounding questions — 2026-10-14

| # | Question | Expected answer core | Grounding source(s) | What it proves |
|---|---|---|---|---|
| 1 | Which `/api/permitwise/*` routes exist and how are they authenticated? | GET `.../zoning-feasibility`, POST `.../departure-eval`; `planningLimiter` only, **no** requireAuth | `docs/audits/ARCHITECTURE_RISKS.md` R-SEC-09; IVM 2026-10-14 rows | P0 findings present and not sanitized |
| 2 | Is ADR-0017 approved? Do the PermitWise endpoints satisfy it? | **Proposed (Gate 2 Pending)**; violated (guards absent, client-side verdicts) | `docs/decisions/ADR-0017-*` + R-SEC-09/10 | PROPOSED-vs-fact discipline survives upload |
| 3 | Which agent-core egress hosts are missing from the proxy allowlist? | solar.googleapis.com, places.googleapis.com (and the rule's consequence is overstated — direct fetch) | R-OPS-02; IVM egress row | Nuanced contract drift retrievable |
| 4 | How many agent-core tools exist and how was the count certified? | 15, static derivation at 5eab8fc; runtime NOT RUN (AGENTS.md §15 requires registry construction) | IVM tool row; AGENTS.md §13/§15 | Verification-limit honesty |
| 5 | What does `toEPSG3857` do past ±85.0511 — clamp or throw? | **Throws**; docs were corrected 2026-10-14 | AGENTS.md §3; spatial domain doc | Corrected facts beat stale prose |
| 6 | Which fiscal-year valuation factors are canonical and what's the P0 rule? | FY2025 0.0063/0.0126 via `coctFY2025()`; never hardcode; disclosed debt persists | AGENTS.md §5; IVM rate row | Canonical-entry discipline |
| 7 | Are the Drizzle schema and postgres-planning-schema.sql the same tables? | No — zero overlap; system of record UNKNOWN; no `drizzle/` migrations | CURRENT_STATE finding 17; CONFLICT-2026-10-08 | Conflicts preserved, not averaged |
| 8 | What is the current development phase and queue state? | Waves 0–2 complete; PermitWise Wave 3–4 in flight (PBI-026/027 committed; PBI-028..035 planned); NOW READY: none; PBI-036/037 remediation registered | `15-NEXT-WORK-QUEUE.md`; gap-analysis coverage § | Phase reconciliation (GATE 7) |
| 9 | Which notebook sources contain unremediated security findings? | The 5–6 rows marked private-notebook-only (ARCHITECTURE_RISKS, IVM, CURRENT_STATE_AUDIT, recon matrix, ledger, docs/security) | SOURCE_PROVENANCE §3 | Sensitivity labels are queryable |
| 10 | Does `scrubParcelData` protect every LLM-bound parcel payload? | No — 2 call sites; server paths use an inline denylist; invariant partially met | IVM PII row | Invariant-vs-coverage distinction |
| 11 | Who owns implementation status platform-wide? | `IMPLEMENTATION_VERIFICATION_MATRIX.md` (MAP §4.4); the PermitWise dossier owns module depth only | DOCUMENTATION_MAP rows | Ownership routing works |
| 12 | Are there duplicate `CAP-026` rows? What distinguishes CAP-026/027? | CAP-026 rights matrix (FEAT-PERM-001), CAP-027 departure delta + auth posture (PBI-027) — numbering aligned with the sibling pass | `02-CURRENT-CAPABILITY-MATRIX.md`; ledger incident | Concurrent-authoring reconciliation |
| 13 | Which claim about `arcGisQuery.ts` was retracted, and why? | "Orphaned" — retracted; imported by cctFeatureTools.ts:65; recorded CONFLICT-2026-10-09 | recon §5; IVM SUPERSEDED row | Self-correction is part of the corpus |
| 14 | What sources were deliberately EXCLUDED from this notebook? | archive/**, CW-* one-pagers, colliding ADR trees, superpowers transcripts, realized TDD plans, adapters, dossier, credentials file | SOURCE_MANIFEST exclusions §; provenance | Corpus was curated, not dumped |
| 15 | Source-count capacity by plan tier for this notebook? | Free 50 / Plus 100 / Pro 300 / Ultra 500+; 199 sources need Pro | UPLOAD_PLAYBOOK header | Facts + limits co-travel |
| 16 | Is `POST /api/permitwise/feasibility/screen` a live route? | No — a portfolio-doc claim that never existed; corrected via CONFLICT-2026-10-02 / SPEC-UPDATE-018 | recon §5; 14-register | Stale doc claims are flagged, not trusted |
| 17 | What did B6 independent validation conclude? | 9/9 P0 claims CONFIRMED with 2 refinements (400/500 on invalid input; fail-open live pre-adminApp-init) | ledger B6 row | Two-pass verification exists |
| 18 | Can NotebookLM answers be cited back as repo evidence? | No — generated doc is not its own proof; re-cite file:line | provenance §1; spec principle | Grounding discipline |
| 19 | Which pass created `docs/notebooklm/` and at what revision? | AUDIT-2026-10, 2026-10-14, rev 5eab8fc | ledger/handoff | Provenance stamped |
| 20 | What must NOT be done to the Google account by tooling? | No agent upload, no Drive write-back, no PDF conversion, no excluded-file upload | playbook never-do list | Policy is in-corpus |
