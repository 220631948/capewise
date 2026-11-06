<!--
FILE: docs/archive/historical-audits/TECH_DEBT.md
PURPOSE: Historical or superseded documentation retained as evidence, not current instruction.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# Tech Debt Register — CapeWise Urban Property Intelligence

> Authoritative debt tracker for the CapeWise repo. One row per item; keep
> entries short; do not fabricate. Reconciled 2026-09-13.

| ID | Area | Description | Severity | First noted |
|---|---|---|---|---|
| TD-1 | API auth | Resolved 2026-09-14: `POST /api/gemini` `chat`/`insights` are Firebase ID-token gated (401 without valid token); `parseQuery` intentionally public (cheap model + limiter + validation; revisit on abuse). | High | 2026-09-13 |
| TD-2 | Types | `@typescript-eslint/no-explicit-any` usage in `SpatialComputationService` and `SpatialAnalysisBus` (see AGENTS.md §7). | Low | 2026-09-06 |
| TD-3 | Docs | `docs/ai/gemini-integration.md` is stale (describes FastAPI/Next.js/Ollama; actual stack is Express + React/Vite). Non-authoritative (AGENTS.md §11). | Low | 2026-09-06 |