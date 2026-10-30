<!--
FILE: docs/plans/2026-10-28-pbi-043-isolated-energy-schema.md
PURPOSE: Implementation-ready TDD plan for PBI-043 (Isolated energy schema and migrations, P1 ENABLER, Complexity M).
LAST-VERIFIED: 2026-10-29 (implemented 2026-10-28; TDD test re-executed 2026-10-29 — 10/10 PASS)
AUTHORITY: High (TDD Implementation Plan — IMPLEMENTED)
CHANGE NOTES:
  - 2026-10-29: Plan status reconciled from `PLAN_DRAFT` to `IMPLEMENTED` after re-running `scripts/pbi043.energySchema.test.ts` (10/10 PASS). Queue §B row already recorded implementation.
  - 2026-10-28: authored.
-->

# Implementation Plan — `PBI-043`: Isolated `energy` Schema and Migrations

> **Backlog Work Item:** `PBI-043` (Isolated `energy` schema and migrations)
> **Plan Status:** `IMPLEMENTED` (implemented 2026-10-28; TDD test re-verified 2026-10-29 — 10/10 PASS)
> **Parent Specification:** [`docs/features/solar/FEAT-SOL-001-solar-storage-intelligence.md`](../features/solar/FEAT-SOL-001-solar-storage-intelligence.md)
> **Backlog Entry:** [`docs/planning/05-PRODUCT-BACKLOG.md` §PBI-043](../planning/05-PRODUCT-BACKLOG.md#pbi-043-isolated-energy-schema-and-migrations)
> **Governing Decision:** [`docs/decisions/ADR-0027-solar-storage-architecture.md`](../decisions/ADR-0027-solar-storage-architecture.md) (Proposed — decision A4: isolated energy schema)
> **Test Harness:** `npx tsx scripts/pbi043.energySchema.test.ts` (new, scratch-database reversible migration test)
> **Database Files:** `src/db/schema.ts` (Drizzle, NOT modified), `drizzle.config.ts`, `src/db/postgres-planning-schema.sql` (raw PostGIS, NOT modified)

---

## A. Identity & Authority

- **Feature Title:** Isolated `energy` Schema and Migrations
- **Backlog ID:** `PBI-043`
- **Type:** `ENABLER`
- **Priority:** `P1` (prerequisite, not a feature)
- **Complexity:** `M`
- **Parent Feature:** `FEAT-SOL-001` (Solar & Storage Intelligence)
- **Owner Plan:** this document (`docs/plans/2026-10-28-pbi-043-isolated-energy-schema.md`)
- **Governing ADR:** `ADR-0027` decision A4 ("Assessment, scenario, tariff-version and evidence tables live in a new `energy` schema with its own migrations")
- **Constraints:** Additive only; no existing table altered or dropped; reversible migrations; neither Drizzle `schema.ts` nor `postgres-planning-schema.sql` modified

---

## B. Current Implementation State

### What exists
| Artefact | Location | Role |
|---|---|---|
| `drizzle.config.ts` | `src/db/drizzle.config.ts` | Dialect `postgresql`; schema path `./src/db/schema.ts`; output dir `./drizzle` (**does not exist**) |
| Drizzle schema | `src/db/schema.ts` | 4 tables (`users`, `property_notes`, `field_observations`, `property_leads`); **no energy tables** |
| Raw PostGIS schema | `src/db/postgres-planning-schema.sql` | 14,953 bytes; spatial planning tables; **no energy schema** |
| `db` pool instance | `src/db/index.ts` | pg Pool from `SQL_HOST`/`SQL_DB_NAME`/`SQL_USER`/`SQL_PASSWORD`; exports `db` |
| Migration output dir | `./drizzle` | **Does not exist** — no migrations have ever been generated |
| Migration files | — | **None** — no migration files anywhere in repository |
| Energy-related code | `src/agent-core/tools/envSolar.ts`, `src/services/solarSimulationService.ts`, `src/components/env/SolarPotentialPanel.tsx` | Client/tool layer only; **zero database/energy-schema code** |

### What is missing
1. **`energy` schema** — no `CREATE SCHEMA energy` anywhere; no energy tables
2. **Migration files** — `drizzle-kit` configured but `./drizzle` output dir never created; zero migration files
3. **Reversible migration proof** — no scratch-database reversible migration test exists
4. **Additive-only guarantee** — no mechanism to verify existing tables are untouched

---

## C. Falsifiable Acceptance Criteria (TDD Test Matrix)

| ID | Specification | Passing Test Assertion |
|---|---|---|
| `AC-043-01` | Schema creation on fresh DB | Energy migrations create `energy` schema tables (`site`, `roof_capture`, `assessment`, `scenario`, `tariff_version`, `evidence_manifest`) |
| `AC-043-02` | Additive-only — no existing table altered | Existing tables (`users`, `property_notes`, `field_observations`, `property_leads`, raw PostGIS tables) unchanged after migration |
| `AC-043-03` | Reversible without data loss | Migration can be rolled back on a scratch database without data loss |
| `AC-043-04` | Anonymous assessment session-scoped | Assessment records carry no `tenantId` until claimed; session-scoped by default |
| `AC-043-05` | Neither Drizzle schema nor raw SQL modified | `src/db/schema.ts` and `src/db/postgres-planning-schema.sql` unchanged by this plan's implementation |

---

## D. Test Execution DAG & Verification Commands

```bash
# 1. New PBI-043 TDD test (write FIRST, confirm RED)
npx tsx scripts/pbi043.energySchema.test.ts

# 2. Type check + lint
npx tsc --noEmit
npx eslint "scripts/pbi043.energySchema.test.ts" "src/db/" --quiet

# 3. Verify neither schema file modified
git diff --exit-code -- src/db/schema.ts src/db/postgres-planning-schema.sql drizzle.config.ts

# 4. Full quality suite
npm run test:quality
```

### Test DAG (execution order)
```mermaid
flowchart TD
    T1["Write RED test: pbi043.energySchema.test.ts (AC-043-01..05)"] --> T2["Run test — confirm RED"]
    T2 --> T3["Implement: energy schema + additive, reversible migrations"]
    T3 --> T4["Run test — confirm GREEN (schema created, existing tables untouched, reversible)"]
    T4 --> T5["Verify schema.ts / postgres-planning-schema.sql unmodified"]
    T5 --> T6["Run tsc + eslint — clean"]
    T6 --> T7["Run npm run test:quality — green"]
    T7 --> T8["Plan marked PLAN_VERIFIED / IMPLEMENTATION_READY"]
```

---

## E. Dependencies & Preconditions

| Dependency | Status | Notes |
|---|---|---|
| `drizzle.config.ts` | EXISTS | Configured but `./drizzle` output dir never created |
| `src/db/schema.ts` | EXISTS | 4 tables; must NOT be modified |
| `src/db/postgres-planning-schema.sql` | EXISTS | Raw PostGIS schema; must NOT be modified |
| `src/db/index.ts` | EXISTS | pg Pool; reusable for scratch-database tests |
| Migration tooling | `drizzle-kit` in devDeps | Configured but unused; no migrations generated |
| Scratch database | NOT CONFIGURED | Needed for reversible migration test (AC-043-03) |

### Preconditions before implementation
1. Explicit user authorization (this plan is `PLAN_DRAFT`)
2. Queue status: PBI-043 is in `§B NEXT` #4 with blocker "No TDD plan" — this plan removes that blocker
3. Merge order per FEAT-SOL-001 plan D-38: PBI-041 → PBI-042 → PBI-043 → PBI-044 (serial merge); PBI-043 merges after PBI-042
4. Database access for scratch-database reversible migration test

---

## F. Risk & Rollback

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Migration alters existing table | Low | High | AC-043-02 explicitly verifies existing tables unchanged; `git diff --exit-code` gate |
| Non-reversible migration | Medium | Medium | AC-043-03 requires scratch-database rollback proof before merge |
| Schema file accidentally modified | Low | High | `git diff --exit-code` check in verification commands |
| Drizzle vs raw SQL divergence | Medium | Low | ADR-0027 A4 explicitly keeps them separate; energy schema is isolated |

### Rollback
- Delete new migration files and energy schema module
- `git checkout -- src/db/schema.ts src/db/postgres-planning-schema.sql drizzle.config.ts` (confirm no changes)
- Drop `energy` schema from scratch database
- No production database changes — scratch database only; zero data rollback

---

## G. Release Readiness

| Criterion | Status |
|---|---|
| Requirements traceability | Traces to `05-PRODUCT-BACKLOG.md` §PBI-043; `FEAT-SOL-001` spec; ADR-0027 A4 |
| Dependencies resolved | `drizzle.config.ts`, `schema.ts`, `index.ts` exist; scratch DB needed for testing |
| Test readiness | New test file to be created; no existing migration tests |
| Security evidence | No PII, no secrets, no tenant data in schema definitions |
| Licensing evidence | N/A (schema migration, no third-party data) |
| Documentation evidence | This plan + backlog entry + ADR-0027 A4 reference |
| Independent QA | Not yet performed |
| Deployment prerequisites | None (additive schema only; no existing table changes) |
| Human approval required | Yes — plan is `PLAN_DRAFT`; implementation requires explicit authorization |

### Definition of Done
- `pbi043.energySchema.test.ts` passes 100% of AC-043-01..05
- `git diff --exit-code` confirms `schema.ts`, `postgres-planning-schema.sql`, `drizzle.config.ts` unmodified
- `tsc --noEmit` and `eslint` clean
- `npm run test:quality` green
- Energy schema tables created additively on scratch database
- Migration reversible without data loss on scratch database
- Anonymous assessment records carry no `tenantId` until claimed

---

### Next Step
This plan is `PLAN_DRAFT`. It requires explicit user authorization before any implementation (per `AGENTS.md` §21.1 / queue protocol). Implementation is bounded to new migration files under `drizzle/` or `src/db/migrations/` — no `src/db/schema.ts`, no `src/db/postgres-planning-schema.sql`, no `drizzle.config.ts` changes, no `src/**` application code, no commits.
