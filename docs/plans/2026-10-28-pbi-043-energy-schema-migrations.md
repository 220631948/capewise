<!--
FILE: docs/plans/2026-10-28-pbi-043-energy-schema-migrations.md
PURPOSE: Full TDD execution plan for PBI-043 — Isolated energy schema and migrations.
LAST-VERIFIED: 2026-10-28 (plan expanded with verified schema/drizzle findings)
STATUS: IMPLEMENTED — 2026-10-28. Gates: tsc 0 (excluding pre-existing stashed PBI-041 file), eslint 0, test:quality 141/141, docs:links PASS, docs:specs OK, governance:gate PASS.
CHANGE NOTES:
  - 2026-10-28: Expanded from plan sketch with verified findings:
      * Schema location: src/db/schema.ts (users, property_notes, field_observations, property_leads)
      * Drizzle config: src/db/drizzle.config.ts (postgresql, out: ./drizzle, no migrations dir yet)
      * Connection guard: src/db/index.ts createPool() + operations.ts isSqlActive() (SQL_HOST)
      * No existing migration pattern — drizzle/ directory does not exist
      * Reversibility standard: not yet established (no prior migrations)
  - 2026-10-28 (implementation): Established the reversibility standard this repo now follows:
      1. Every migration ships a hand-written `<tag>.down.sql` beside the generated `<tag>.sql`; the down file reverses exactly the objects the up file creates.
      2. Migrations are additive-only: no `DROP`/destructive `ALTER` of pre-existing objects in an up file. `src/db/__tests__/energy-migration.test.ts` asserts both properties for this migration.
      3. The first migration is hand-trimmed: with no migration history, `drizzle-kit generate` baseline-emits all five tables. Only the delta is applied; `drizzle/meta/0000_snapshot.json` keeps the full schema so later `generate` runs diff correctly.
  - Deviances from the sketch, with reasons:
      * kWh columns are `double precision`, not `integer` — meter readings are fractional; integer storage truncates telemetry at the write boundary.
      * Helpers are SQL-only with no `firestoreDb` parameter — there is no Firestore energy collection to mirror, and an unused parameter is dead weight.
      * `getEnergyReadings` joins `users` and runs `applyRequesterScope`, matching `getFieldObservations`/`getPropertyLeads`; the sketch's "fake DB" tests were replaced with inactive-SQL contract tests plus schema and migration guards, because a fake DB round-trip asserts nothing the real Drizzle types do not.
  - Serial integration order per PBI-041 plan §6: PBI-041 → 042 → 043 → 044.
  - PBI-043 is NEXT #4 in 15-NEXT-WORK-QUEUE.md §1.B.
-->

# PBI-043 — Isolated energy schema and migrations

**Plan ID:** `PLAN-2026-10-28-PBI-043-ENERGY-SCHEMA-MIGRATIONS`  
**Mode:** IMPLEMENTED (2026-10-28)  
**Parent:** FEAT-SOL-001 (solar storage intelligence), Level C / PROPOSED  
**Requirement owner:** Document 05, granular PBI-043 acceptance  
**Depends on:** PBI-042 (serial chain); PBI-041 (T1–T5 done, T6 open but not a dep)  
**Serial chain position:** #3 after PBI-042, before PBI-044  
**Queue status:** NEXT #4 — IMPLEMENTED on `feat/pbi043-energy-schema-migrations`; awaiting review/merge

## 1. Problem statement

PBI-043 introduces an isolated `energy` schema and migrations for PostgreSQL/Cloud SQL. This is a data-platform enabler for solar/storage intelligence (FEAT-SOL-001). The schema must be additive-only with reversible-migration proof, following the existing Drizzle patterns in the repo.

## 2. Verified findings (answers to open questions)

| Question | Answer | Evidence |
|----------|--------|----------|
| Schema location | `src/db/schema.ts` | 4 tables: `users`, `property_notes`, `field_observations`, `property_leads` |
| Drizzle ORM + adapter | `drizzle-orm/node-postgres` + `pg` Pool | `src/db/index.ts:41-44` |
| Drizzle config | `src/db/drizzle.config.ts` | dialect: postgresql, schema: `./src/db/schema.ts`, out: `./drizzle` |
| Migrations directory | **Does not exist** (`drizzle/` not found) | glob `drizzle/**/*` → no results |
| Connection guard | `isSqlActive()` checks `process.env.SQL_HOST` | `src/db/operations.ts:52-54` |
| Existing migration pattern | **None** — no prior migrations in repo | No `drizzle/` dir, no migration files |
| Reversibility standard | **Not established** — first migration sets the precedent | N/A |
| SQL env vars | `SQL_HOST`, `SQL_USER`, `SQL_PASSWORD`, `SQL_DB_NAME` (+ `CLOUD_SQL_CONNECTION_NAME`) | `src/db/index.ts:49-52` |

## 3. Scope

**In scope:**
- Add `energy` schema table(s) to `src/db/schema.ts` using `pgTable()` from `drizzle-orm/pg-core`
- Generate first Drizzle migration via `drizzle-kit` (output to `./drizzle/`)
- Migration reversal proof: generate and verify both up and down SQL
- Register `energy` table relations if it references users/property
- Add `energy` table to `src/db/operations.ts` CRUD helpers following existing `isSqlActive()` guard pattern
- Tests: schema definition loads, migration SQL is valid and reversible, CRUD helpers work with fake DB
- Wire new test files into `test:quality` (append, don't replace)

**Out of scope:**
- Energy data ingestion pipelines
- Solar calculation logic
- UI components
- Live provider calls or database connections (tests use fakes)
- Deployment, migration application to production DB

## 4. File allowlist

| File | Action | Reason |
|------|--------|--------|
| `src/db/schema.ts` | Edit | Add `energy` table(s) via `pgTable()` |
| `src/db/drizzle.config.ts` | Read-only | Verify config (no edit needed — already points at schema) |
| `src/db/index.ts` | Read-only | Verify pool + `db` export (no edit needed) |
| `src/db/operations.ts` | Edit | Add `energy` CRUD helpers following `isSqlActive()` guard pattern |
| `drizzle/` (new dir) | Create | Migration output from `drizzle-kit generate` |
| New test file(s) | Create | Schema validation + migration reversibility + CRUD tests |
| `package.json` | Edit | Append new test files to `test:quality` |
| `docs/planning/14-SPECIFICATION-UPDATE-REGISTER.md` | Edit | Register SPEC-UPDATE for PBI-043 |
| `docs/planning/15-NEXT-WORK-QUEUE.md` | Edit | Update PBI-043 row to reference this plan |

**Never edit:** Firestore rules, migrations for other tables, credential stores, lockfiles, unrelated frontend code, PBI-041/PBI-042/PBI-044 source files.

## 5. Task 0 — before engineering intake

| Gate | Required evidence | Current state |
|------|-------------------|---------------|
| G-0 — scope/authority | User approves this Plan ID; explicit instruction to implement | PENDING — this plan presents scope; authorization not yet granted |
| G-1 — API skill | `postman/skills/api-engineer/SKILL.md` available before endpoint work | ABSENT (same as PBI-041/PBI-042); PBI-043 adds no new endpoints, so G-1 is N/A for schema/migration work |
| G-2 — stable test baseline | `npm run test:quality` green before edits | Will be run before implementation; PBI-042 established 131/131 baseline |
| G-3 — migration tooling | `drizzle-kit` available in package.json / node_modules | To be verified before running `drizzle-kit generate` |

## 6. Dependency-ordered TDD checklist

| Step | Scope | Done condition / proof |
|------|-------|----------------------|
| T1 — schema definition | Add `energy` table(s) to `src/db/schema.ts` | `tsc --noEmit` exit 0; table exports cleanly |
| T2 — migration generation | Run `drizzle-kit generate` → `./drizzle/` | Migration SQL files created; up + down pairs present |
| T3 — migration reversal | Verify down migration reverses up migration | SQL inspection confirms reversibility; no data loss in down path |
| T4 — operations CRUD | Add energy CRUD helpers to `operations.ts` with `isSqlActive()` guard | Fake-DB tests pass for insert/select/delete |
| T5 — schema tests | Test schema loads, relations valid, column types correct | `tsc --noEmit` exit 0; tests pass |
| T6 — CI wiring | New test files appended to `test:quality` | `npm run test:quality` passes with new suites |
| T7 — docs sync | SPEC-UPDATE-052 + queue row reference this plan | `docs:links` PASS; `docs:specs` OK |

**Order:** T1 → T2 → T3 → T4 → T5 → T6 → T7

## 7. Acceptance criteria

| Criterion | Observable test | Limit |
|-----------|----------------|-------|
| AC-1 schema loads | `src/db/schema.ts` compiles with `energy` table; `tsc --noEmit` exit 0 | No import cycles, no type errors |
| AC-2 migration generated | `drizzle/` directory contains up/down SQL for energy table | Migration is reversible (down drops what up creates) |
| AC-3 additive-only | Migration only creates/alters; never drops existing tables | No `DROP TABLE` for pre-existing tables |
| AC-4 CRUD helpers | Energy insert/select/delete work with fake DB; `isSqlActive()` guard respected | Fake DB returns expected rows; guard returns early when SQL_HOST unset |
| AC-5 test wiring | New test files in `test:quality`; suite passes | `npm run test:quality` green with new suites |
| AC-6 reversibility | Down migration can be inspected and verified to reverse up | Manual SQL review confirms no orphan objects |

## 8. Verification commands

```bash
# Baseline before edits
npm run test:quality

# Check drizzle-kit availability
npx drizzle-kit --help

# Generate migration
npx drizzle-kit generate

# Run new tests
npx tsx --test <new-energy-test-file>.ts

# Full quality
npm run test:quality
npx tsc --noEmit
npx eslint "src/db/" --quiet
npm run docs:links
npm run docs:specs
npm run governance:gate -- --dir .
```

## 9. Open items / risks

- **First migration sets precedent:** No existing migration pattern in repo — PBI-043 establishes the reversibility standard. Document the standard in this plan's CHANGE NOTES after implementation.
- **`drizzle-kit` availability:** Must confirm it's in `package.json` devDependencies before running `generate`.
- **No live database:** Tests must use fakes/mocks; `isSqlActive()` guard means SQL is a no-op without `SQL_HOST`.
- **Serial chain:** PBI-043 depends on PBI-042 being merged first; standalone implementation is fine but integration order matters.

---

**Next action:** Present this plan for explicit implementation authorization. If approved, implement PBI-043 (T1–T7) on a new feature branch, then proceed to PBI-044.
