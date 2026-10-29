<!--
FILE: src/db/AGENTS.md
PURPOSE: Scoped instructions for the PostgreSQL + Drizzle database layer (src/db/).
LAST-VERIFIED: 2026-10-28
CHANGE NOTES:
  - 2026-10-28: created as part of AGENTS.md Stage B audit; fills the verified
    database/GiST boundary gap identified in §20.3 registry (src/db/ was not
    previously registered but owns the SQL connection pool, schema and ops).
-->

# src/db/ — Database Subsystem Instructions

Compressed adapter. Root [`../AGENTS.md`](../../AGENTS.md) decides on conflict. The full database
contract lives in root AGENTS.md §9 (§B Database Engineering) and
`docs/engineering/domains/git-and-ci.md`; this file adds only what is local to `src/db/`.

## Scope

These instructions apply when reading or modifying any file under `src/db/`:
`index.ts`, `operations.ts`, `schema.ts`, `drizzle.config.ts`, and `postgres-planning-schema.sql`.

## Architecture invariants

- **Connection contract:** `src/db/index.ts` builds a `pg` Pool from `SQL_HOST` /
  `SQL_DB_NAME` / `SQL_USER` / `SQL_PASSWORD` (+ `SQL_ADMIN_USER`/`SQL_ADMIN_PASSWORD`
  for migrations via drizzle-kit). **`POSTGRES_URL` does not exist** — never introduce it
  (root AGENTS.md §12, `.github/instructions/backend-api.instructions.md`).
- **Pool limits:** 25 max connections, 15s connect timeout, 30s idle timeout
  (`src/db/index.ts`).
- **Drizzle only:** all SQL access goes through the Drizzle instance exported from
  `src/db/index.ts`; no raw `pg` query calls outside this directory.
- **No N+1:** batch lookups; never loop per-row queries (root AGENTS.md §9 §B).
- **Bounded LIMIT:** every query carries a bounded `LIMIT`; never `SELECT *` on spatial
  tables (root AGENTS.md §9 §B).
- **GiST indexes:** all PostgreSQL geometry columns must carry GiST indexes for spatial
  predicates (`.github/instructions/backend-api.instructions.md`).

## Operations (`src/db/operations.ts`)

- SQL is gated by `isSqlActive()` (`!!process.env.SQL_HOST`) — the app works without
  Postgres configured; Firestore is the durable fallback.
- Read-side ownership: `RequesterScope` + `applyRequesterScope()` — `super_admin` sees
  all rows; everyone else sees only rows matching their `uid` (deny-by-default).
- Always write to Firestore first, then best-effort SQL upsert. Keep fallback paths in
  sync with SQL behavior.

## Migration safety

- Version every migration; never apply undocumented manual schema changes.
- Consider backward compatibility, deployment order, and rollback before touching
  production schema (root AGENTS.md §12).
- Drizzle config: `drizzle.config.ts` points schema at `./src/db/schema.ts`, output to
  `./drizzle`, dialect `postgresql`.

## Verification commands

Before completing changes in `src/db/`, run and verify:

```bash
# Type check the database layer
npx tsc --noEmit

# Lint the database layer
npx eslint "src/db/" --quiet

# Full project typecheck + lint (db changes can affect callers)
npm run lint
```

Paste the output tail. An unrun check is never a pass (root AGENTS.md §18.6).
