<!--
  FILE: docs/archive/historical-audits/README.md
  PURPOSE: Archive of historical platform audit reports and session artifacts.
  Last verified: 2026-10-06
-->

# Historical Audit & Session Archive

This directory contains legacy audit reports, sprint completion summaries, and session tracking documents generated during earlier development and auditing sprints.

The canonical, live documentation for the platform now resides in:
- `docs/product/feature-registry.md` — Definitive registry of all platform capabilities
- `docs/product/features/` — Per-feature specifications (CW-*)
- `docs/product/README.md` — Product documentation governance
- `docs/product/PROJECT_CONTEXT.md` — Technical context and architectural anchors
- `docs/engineering/FRONTEND_APPLICATION_INTELLIGENCE.md` — Frontend intelligence map
- `AGENTS.md` & `CLAUDE.md` — AI agent rules and operational protocols

## Archived Assets

- `DOCUMENTATION_COMPLETION_NOTE.md`
- `DOCUMENTATION_FINAL_SUMMARY.md`
- `DOCUMENTATION_UPDATE_SUMMARY.md`
- `TASK_COMPLETION.md`
- `TASK_COMPLETION_FINAL.md`
- `TECH_DEBT.md`
- `RISK_REGISTER.md`
- `learning.md`
- `verification.md`
- `walkthrough.md`
- `XCONTEXT_MANIFEST.md`
- `xcontext_manifest.json`

## Byte-identical duplicates — canonical pointers (2026-10-06)

Three archived files are **exact byte-for-byte copies** (confirmed by SHA-256, not by filename
similarity) of documents that also live in the active tree. They are **retained, not deleted**:
deleting them would break the archive's provenance record of the original audit sprint, and
archive-not-delete is repo policy (AGENTS.md §17). The active file is canonical for every citation —
**link to it, never copy it**. Treat the archived copy as a historical snapshot only.

| Archived copy (here) | Canonical active file | SHA-256 prefix (identical on both) | Bytes |
| :--- | :--- | :--- | :--- |
| `walkthrough.md` | [`docs/product/property-intelligence-walkthrough.md`](../../product/property-intelligence-walkthrough.md) | `594207d48f3f…` | 4164 |
| `verification.md` | [`docs/qa/property-intelligence-verification.md`](../../qa/property-intelligence-verification.md) | `d7348ffbdfb9…` | 3962 |
| `learning.md` | [`docs/product/property-intelligence-learnings.md`](../../product/property-intelligence-learnings.md) | `e414828749b1…` | 2646 |

Inbound references to the archived copies: **none** anywhere in tracked content (`git grep` across the
repo returned nothing), so no reference needs redirecting. Both sides were already tracked at `HEAD`
before the 2026-10-06 IA migration — this duplication is **pre-existing**, not migration-caused.

**Not a duplicate (checked and rejected):** `stale-root-docs/walkthrough.root-copy.md` shares the
`walkthrough` stem but is a different document — `/app/map` standard-user verification
(2026-09-30, 4847 B, `4e2508209d4d…`) versus the Property Intelligence package guide. Filename
resemblance is not evidence; the §16 hash-and-heading check disproved it.

## 2026-10-02 stale-cleanup additions

These arrived during the instruction-system refactor's cleanup (recoverable-by-design;
all contents are DATA, not live instruction — AGENTS.md §17):

- `agents-swarm/` — 90 text artifacts (briefs, plans, progress ledgers, audit reports,
  `ORIGINAL_REQUEST.md`) from retired multi-agent session dirs under `.agents/`
  (auditor_*/orchestrator_*/sentinel_*/teamwork/type_*/victory_auditor/
  repository_auditor); heavy binaries from those dirs (screenshots/PDFs, ~3 MB) were
  discarded to system Trash as superseded junk.
- `stale-root-docs/` — superseded root planning docs (`walkthrough.root-copy.md`,
  `implementation_plan.md`, `tasks.md`, `CAPWISE_MULTI_FEATURE_IMPLEMENTATION_PLAN.md`,
  `TEST_READY.md`, `TEST_INFRA.md` — the latter retained only as provenance; its live
  rules were promoted to `docs/engineering/domains/`).
- `chatgpt-export/` — exported chat contracts (5 files); their durable facts already
  live in AGENTS.md/docs/engineering.

Also removed (no archive needed — pure symlink/binary duplication): the tracked `.kiro/`
symlink farm (targets remained in `.agents/skills/`), `.agents/test_write.png` and
`.agents/test_custom_write.txt` (misnamed PNG). FRONTEND_APPLICATION_INTELLIGENCE.md and
PROJECT_CONTEXT.md stay at root — still cited as live by tracked docs.
*(Superseded 2026-10-06: both were subsequently relocated — see the canonical list at the top of this file.
That sentence records the 2026-10-02 decision, not the current layout.)*
