<!--
FILE: docs/plans/2026-10-28-pbi-043-energy-schema-migrations.md
PURPOSE: Conditional TDD execution plan sketch for PBI-043 — Isolated energy schema and migrations.
LAST-VERIFIED: 2026-10-28 (authored; not yet implemented)
STATUS: PLAN_DRAFT — awaiting explicit implementation authorization
CHANGE NOTES:
  - 2026-10-28: Created from 15-NEXT-WORK-QUEUE.md §1.B #4; no TDD plan exists yet.
  - Serial integration order per PBI-041 plan §6: PBI-041 → 042 → 043 → 044.
-->

# PBI-043 — Isolated energy schema and migrations

**Plan ID:** `PLAN-2026-10-28-PBI-043-ENERGY-SCHEMA-MIGRATIONS`  
**Mode:** PLAN (not implemented)  
**Parent:** FEAT-SOL-001 (solar storage intelligence), Level C / PROPOSED  
**Requirement owner:** Document 05, granular PBI-043 acceptance  
**Depends on:** PBI-042 (serial chain); PBI-041 (T1–T5 done, T6 open but not a dep)  
**Serial chain position:** #3 after PBI-042, before PBI-044  
**Queue status:** NEXT #4 — no TDD plan exists; this file is a plan sketch only

## 1. Problem statement

PBI-043 introduces an isolated `energy` schema and migrations — additive-only, reversible-migration proof required. This is a data-platform enabler for solar/storage intelligence (FEAT-SOL-001), separated from the sealing engine to avoid coupling.

## 2. Scope sketch (to be expanded on authorization)

**Likely in scope:**
- New `energy` schema module under `src/db/` or `src/types/`
- Drizzle migration(s) for energy tables (additive-only, no destructive changes)
- Migration reversal proof (down migration)
- Tests for schema validity and migration round-trip

**Likely out of scope:**
- Energy data ingestion pipelines
- Solar calculation logic
- UI components
- Live provider calls

## 3. Open questions (require owner input before implementation)

- What tables/fields does the `energy` schema contain? (Not specified in FEAT-SOL-001 Level C)
- Which database adapter (Drizzle) and connection pool (SQL_* env) apply?
- Are there existing migration patterns to follow in `src/db/`?
- What reversibility standard applies (down migration or forward-only)?

---

**Next action:** Present this plan sketch for explicit implementation authorization. If approved, expand into a full TDD plan before implementing.
