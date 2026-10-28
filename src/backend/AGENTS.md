<!--
FILE: src/backend/AGENTS.md
PURPOSE: Scoped instructions for the backend subsystem. Covers Express route ownership,
         auth/authz enforcement, tenant isolation, input validation, and Firestore patterns.
LAST-VERIFIED: 2026-10-28
CHANGE NOTES:
  - 2026-10-09: created as part of §20 nested instruction system.
  - 2026-10-17: citation-pointer correction: Azure SAS route pointer repointed from the stale `server.ts:5680` to `server.ts:5889`, re-verified against the working tree (HEAD f8aba76); pointer-only, no behavioral rule change.
  - 2026-10-28: Azure SAS pointer updated to `server.ts:5902`.
-->

# src/backend/ — Subsystem Instructions

Compressed adapter. Root `AGENTS.md` decides on conflict. Full backend contract lives in
`AGENTS.md` §6, `docs/engineering/domains/tenancy-and-authorization.md`, and
`docs/API_CONTRACTS.md`.

## Scope

These instructions apply when reading or modifying any file under `src/backend/`.

## Tenancy invariants (non-negotiable)

- Every Firestore read or write that touches user or tenant data **must** filter by
  `tenantId` (and/or `userId`). UI-only gates are never security controls.
- Authentication ≠ authorization. Verify custom claims first, profile second; never
  derive role from email address.
- The create-path denylist lives in **`firestore.rules`** as `isSelfEscalatingCreate()`, not in
  TypeScript here — it must keep blocking any non-admin caller from setting a role above
  `standard_user`. `scripts/security-guardrails.test.ts` asserts that helper exists in the rules
  source, so moving it into this directory would break that guard.
- The enforcement triangle (`firestore.rules` + `server.ts` + search index) must stay in
  agreement — a change to one requires reviewing the other two.

## Algolia / search

`src/backend/algolia.ts` owns the Algolia integration. Every search query must include a
tenant-scoped filter; never pass raw user input as an Algolia `filters` string without
server-side composition.

## Firestore patterns

- Use `FieldValue.increment()` inside a transaction for quota counters (never read-modify-write
  outside a transaction for counters).
- Batch writes preferred over sequential `setDoc` calls for multi-document operations.
- Never embed `POSTGRES_URL`; use `SQL_HOST`/`SQL_DB_NAME`/`SQL_USER`/`SQL_PASSWORD`
  (see `src/db/index.ts`).

## Input validation

Validate and sanitize every inbound request body server-side before touching Firestore
or PostgreSQL. Parameterized Drizzle SQL only — no raw interpolation.

## Error contracts

Return structured JSON `{ code, message }` — user-safe message, server-only stack trace.
Preserve `{ fallback: true }` / `isQuotaExceeded` / `isUnavailable` semantics without
hot-loops (AGENTS.md §9 §J).

## Storage SAS routes — wrong directory, do not add them here

`POST /api/storage/azure/sas` is registered in **`server.ts`** (verified at `server.ts:5902`,
`azureStorageLimiter, requireAuth()`), and `requireAuth()` comes from
**`src/server/authGuard.ts`**. Neither lives under `src/backend/`, so this directory is not where
that route changes. See [`../server/AGENTS.md`](../server/AGENTS.md) for the route, the
`users/{uid}/` key confinement rule and the SAS-minting invariants (root `AGENTS.md` §12).
