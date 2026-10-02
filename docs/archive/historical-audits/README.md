<!--
  FILE: docs/archive/historical-audits/README.md
  PURPOSE: Archive of historical platform audit reports and session artifacts.
  Last verified: 2026-10-02
-->

# Historical Audit & Session Archive

This directory contains legacy audit reports, sprint completion summaries, and session tracking documents generated during earlier development and auditing sprints.

The canonical, live documentation for the platform now resides in:
- `docs/product/feature-registry.md` — Definitive registry of all platform capabilities
- `docs/product/features/` — Per-feature specifications (CW-*)
- `docs/product/README.md` — Product documentation governance
- `PROJECT_CONTEXT.md` — Technical context and architectural anchors
- `FRONTEND_APPLICATION_INTELLIGENCE.md` — Frontend intelligence map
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
