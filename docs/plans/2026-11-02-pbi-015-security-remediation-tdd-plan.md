<!--
FILE: docs/plans/2026-11-02-pbi-015-security-remediation-tdd-plan.md
PURPOSE: Decision-ready remediation plan for the three CRITICAL authorization/tenancy/provenance defects open in the PBI-015 sectional-title surface.
LAST-VERIFIED: 2026-11-05 (addendum: capability suspended; see §9)
AUTHORITY: High — IMPLEMENTED & VERIFIED TDD Implementation Plan; capability suspended by QDR-132.
CHANGE NOTES:
  - 2026-11-05: Added §9 containment addendum (QDR-132/133): real reads and ingestion suspended, synthetic sandbox demo only. Recorded that the §8 tenant-isolation evidence does not cover cross-tenant scheme-number resolution or the `system` fixture namespace. No product code changed.
  - 2026-11-02: Authored after an eligibility audit found PBI-015 implemented and committed while still §1.B NEXT behind RES-004.
  - 2026-11-02: Owner authorized remediation of all 3 CRITICALs (C-1, C-2, C-3) and parity gap (M-1) via Socratic interview.
  - 2026-11-02: Implemented and verified: C-1 adminRequireRole added; C-2 tenant isolation enforced in Store/Service/Schema; C-3 fail-closed 404 returned for un-ingested coordinates; M-1 route parity tests added. All 31/31 PBI-015 tests pass, 67/67 authz pass, 476/476 all pass, tsc 0, eslint 0.
-->

# `PBI-015` security remediation — TDD plan (IMPLEMENTED & VERIFIED)

> **Status:** `IMPLEMENTED & VERIFIED` — owner authorized on 2026-11-02; all quality and security gates passed.
> **Feature:** `PBI-015` / `FEAT-PROP-001` Sectional Title Schemes Ingestion & Unit Disambiguation
> **Owner plan (unmodified, referenced):** [`2026-10-21-feat-prop-001-sectional-title-disambiguation-tdd-plan.md`](2026-10-21-feat-prop-001-sectional-title-disambiguation-tdd-plan.md)
> **Data-licensing prerequisite:** `RES-004` — fail-closed 404 implemented until real ingestion or vendor licensing is connected.
> **Defect baseline:** commits `1dd0110` (feature) and `a18ec89` (partial hardening), branch `feat/pbi-015-sectional-title`

## 1. Problem statement

`a18ec89` passes every repository gate — `tsc` 0, `eslint` 0, `npm run test:all` **451/451, 0 fail** — and still
ships an un-rolled administrative write, no tenant isolation, and fabricated property data served as fact.
That is not a test-quality accident: the new routes are provably outside the authorization safety net (§4 of this
plan). A green suite is evidence the code compiles and its strings exist; it is not evidence of authorization or
tenancy (AGENTS.md §I "missing isolation tests", §6, §9 §G).

This plan is scoped to close exactly the three CRITICALs and the blind spot that hides them. It does not
re-litigate style, does not refactor the ingest service, and adds no dependency.

## 2. The three CRITICALs (re-verified 2026-11-02 at `a18ec89`)

| # | Defect | Evidence (FACT, re-grepped this hour) | Rule violated |
|---|---|---|---|
| C-1 | **Un-rolled admin write.** `POST /api/schemes/ingest` accepts any authenticated principal. | `server.ts:7662` → `planningLimiter, requireAuth({ structuredErrors: true })` only. Repo's own gate exists and guards every other admin write: `adminRequireRole` defined `server.ts:588`, applied `:3055 :3110 :3172 :3192 :3235`. | §6 "Authentication ≠ authorization"; no-write-escalation; §9 §G least privilege |
| C-2 | **No tenancy.** Scheme rows are process-global and unscoped. | `grep -c 'tenant_id\|tenantId'` → **0** in `src/db/migrations/sectional_title_schema.sql` and **0** in `src/services/property/SectionalTitleStore.ts`. `SectionalTitleIngestService.ts` never reads `tenantId` at all (0 occurrences), although `src/types/sectionalTitle.ts:122` declares it required (`tenantId: string;`). The field is accepted at the boundary and then simply not used. | §6 tenancy boundaries; §9 §G tenant-isolation triangle (auth token / query `tenantId` / storage path) |
| C-3 | **Fabricated data served as fact.** Any in-bounds coordinate returns one fixed Sea Point scheme. | `server.ts:7570-7571` comment `Default Sea Point fixture resolution for demo`, `getSchemeByParentErf('WCPTC016000000000930000111')`, returned with `hasSectionalScheme: true` for every lng/lat inside the WC bbox. Now also exported as a first-class constant `SEA_POINT_DEMO_ERF` (`SectionalTitleStore.ts:40`) and consumed by its own tests. | §19.8 "never fabricate … parcels"; §13/D9 no unsupported assertions; POPIA-adjacent trust surface |

**Also open (M-1, the reason the suite stays green):** `grep -c schemes scripts/route-auth-parity.test.ts` → **0**.
The `test:authz` parity net does not enumerate the five `/api/schemes/*` / `/api/parcels/*/sectional-scheme`
routes, so C-1 cannot fail any existing gate.

## 3. Dependencies & authorization evidence

- **`RES-004` is still unresolved — re-verified, not remembered.** `docs/planning/07-RESEARCH-VALIDATION-BACKLOG.md:36`
  = `IN_PROGRESS`; `docs/plans/2026-10-29-res-004-rfi-and-tracking.md:34` = `Status: DRAFT`, vendor matrix marked
  *"Prep complete — ready for manual dispatch"*, and the templates carry the explicit instruction *"should NOT be
  sent automatically. They require review and manual dispatch."* No vendor row shows a contact date or response.
  **Therefore no licensed sectional-title feed exists, and C-3 cannot be closed by "getting real data" yet.**
- **No implementation authorization exists for `PBI-015` at all.** `docs/planning/14-SPECIFICATION-UPDATE-REGISTER.md:1110`
  ("Strictly zero product code modifications … BLOCKED pending explicit implementation intake authorization and
  `RES-004`"); `05-PRODUCT-BACKLOG.md:89` still `BLOCKED`; `docs/planning/AGENTS.md` §2.1 and AGENTS.md §21.1
  (§1.B `NEXT` grants no dispatch authority).
- **Contradiction to be corrected by the owner, not by this plan:** the committed §1.B row asserts
  `05-PRODUCT-BACKLOG` "now match(es) that state (`IMPLEMENTED`/`CURRENT`)". It does not. Reconcile as part of
  whichever disposition is chosen (§5 D-0).
- **Runtime exposure today: none.** `1dd0110`/`a18ec89` are on no remote (`git branch -r --contains` empty; no
  upstream), and the deployed Express build predates them — `GET /api/schemes/*` on the live host returns the SPA
  `index.html`, identical to a bogus route. **This is a containment fact, not a reason to defer the fix**: it is
  fixed cheaply now precisely because nothing depends on the current behaviour yet.

## 4. Test strategy — TDD, tests land first and must fail before any fix

Order is mandatory: **D + R first, then A**. Do not "fix then test".

1. **R-1 close the net (M-1).** Add the 5 sectional-title routes to the enumeration in
   `scripts/route-auth-parity.test.ts`. Expected result at `a18ec89`: **FAIL on C-1** (route present, role gate
   absent). This is the regression test that would have caught the whole class, so it lands before the fix.
2. **D-1 isolation test (C-2).** In `scripts/pbi015.sectional_title_schema.test.ts`, extend the existing real-HTTP
   harness (`app.listen(0)` + `fetch`) with a two-tenant case: tenant A ingests scheme S; tenant B requests
   `GET /api/schemes/S/units`. Expected **404 (not-found), never 200/402-with-payload**. At `a18ec89` this **FAILS**
   — proving the store is global. §I requires this test to exist, not just the middleware.
3. **A-1 role gate (C-1).** `standard_user` POST `/api/schemes/ingest` → **403**; `tenant_admin` → 201.
   Compose the existing `adminRequireRole(['tenant_admin','super_admin'])`; do not hand-roll a check.
4. **A-2 fail-closed resolution (C-3).** `/api/schemes/by-coordinate` with no resolver available must return
   **404 `SCHEME_RESOLVER_NOT_IMPLEMENTED`** (or 501), and must **never** return `hasSectionalScheme: true`.
   Delete the hardcoded `getSchemeByParentErf('WCPTC016000000000930000111')` call path and the
   `SEA_POINT_DEMO_ERF` demo constant's use as a production answer. Demos belong behind an explicit flag or a
   fixture route that labels itself — never as a coordinate lookup result.
5. **A-3 tenancy end-to-end.** Add `tenant_id` to `sectional_title.schemes` / `.sections` (additive, `IF NOT
   EXISTS`, backfilled `NOT NULL DEFAULT` for the local-only table), carry it in the Drizzle model
   (`src/db/schema_sectional_title.ts`), keep it in the payload instead of destructuring it away, and scope every
   store read by it. Re-run D-1 → PASS.
6. **Composition, not duplication (M).** Replace the inline entitlement block with the already-imported
   `createRequireEntitlement` (`src/server/requireEntitlement.ts:29`, imported `server.ts:281`, used `:6967` and
   `:8022`) and drop the swallowing `catch {}`. §18.2 / §I diverging-duplicate-logic.

**Preserve what is already right** (regression guard, do not "improve" these): statutory delegation to
`SpatialComputationService.coctFY2025()` — verified at `SectionalTitleService.ts:130` and `:183`, no hardcoded rate
factor anywhere in the new files (AGENTS.md §5 P0 trust rule); `[lng, lat]` order and the Null-Island + WC bbox
guards; `scrubSectionalTitleFeed` POPIA path; the STSMA §10 advisory wording.

**M-2 — internal symbol in an API response (found while verifying the above; classification corrected after testing
the gate):** `SectionalTitleService.ts:135` and `:196` return `formula: 'coctFY2025() delegation'` to clients.

I initially filed this under AGENTS.md §18.10 and predicted `governance:gate` would catch it. **I ran it and it
did not:** `npm run governance:gate -- --dir .` → *PASS, 714 candidate paths, 682 source files scanned*. That
result is **correct, and my framing was wrong** — §18.10 governs *governance markers* (`AGENTS.md §N`, `Spec §N`,
`Rule 6`), not internal code identifiers. So this is not a §18.10 breach and no scanner gap should be asserted on
that basis.

What it actually violates is the API-contract rules: §J user-safe client messages and §I magic strings — a client
should read the *basis* of a number, not a repo symbol. Fix by replacing the value with e.g. "computed from the
City of Cape Town GV2025 statutory sliding-tier bands" (the phrasing §18.10 itself prescribes). Extending the
governance scanner to catch internal identifiers generally is a **separate owner decision**; do not widen it here
to make a point, and do not add anything to its allowlist.

**Verification gate set** (paste output tails, no unrun check counts as a pass):
`npx tsc --noEmit` · `npx eslint "src/" --quiet` · `npm run test:authz` · `npm run test:domain` ·
`npm run test:all` · `npm run security:gate` · `npm run governance:gate` · `npm run docs:links`.
Confirm the suite actually **fails** at steps 1–4 before the fixes, then passes after.

## 5. Scope of change (smallest complete set)

| Path | Change | Owner-approval needed |
|---|---|---|
| `scripts/route-auth-parity.test.ts` | enumerate 5 sectional-title routes | no (test hardening) |
| `scripts/pbi015.sectional_title_schema.test.ts` | + two-tenant isolation, + 403/201, + 404 fail-closed | no |
| `server.ts` (the PBI-015 block only) | add `adminRequireRole`; delete hardcoded fixture answer; compose `createRequireEntitlement`; scope reads by tenant | **yes — security boundary** |
| `src/services/property/SectionalTitleStore.ts` | tenant-keyed store; retire `SEA_POINT_DEMO_ERF` as a production answer | **yes** |
| `src/services/property/SectionalTitleIngestService.ts` | retain and validate `tenantId`; single PQ tolerance + non-numeric guard (currently SQL 0.9999–1.0001 vs app 0.9990–1.0010, and non-numeric → `NaN` → comparisons false → reported `BALANCED`, i.e. fail-open) | **yes** |
| `src/db/migrations/sectional_title_schema.sql` | additive `tenant_id` + index; keep idempotent; supply the downgrade the header already claims | **yes — schema** |
| `docs/planning/05-PRODUCT-BACKLOG.md:89` / `15-NEXT-WORK-QUEUE.md` §1.B/§1.C/§1.E / `13-TRACEABILITY-MATRIX.md` | reconcile to one truthful status | **yes — governance** |

Out of scope, deliberately: no new dependency; no migration runner/framework work; no change to `/app/map`,
PERF-005, or any other feature; no refactor of the dossier/payment surfaces; no deploy.

**Disposition D-0 (must be chosen first):** either *(a)* roll forward — approve this remediation and keep
`1dd0110`/`a18ec89`, or *(b)* revert to `41025e7` and re-dispatch `PBI-015` only after `RES-004` closes.
Both are cheap because the branch is unpushed. Choosing (b) makes the rest of this plan moot.

## 6. Approval gates — what is required before line 1 of code

1. **Intake authorization for `PBI-015`** (or `RES-004` closure, or an explicit owner decision to ship a
   fixture-labelled demonstrator and defer real ingestion). Today: **absent.**
2. **Security-boundary approval** — `server.ts` authorization middleware + tenant isolation changes are §11
   Tier 2 / §9 approval-gated ("security-boundary or tenant-isolation changes"). Requires explicit confirmation.
3. **Schema approval** — additive `tenant_id` on a not-yet-applied local table. Lower risk than it sounds (never
   applied, no remote, no data), but §12 requires it be stated.
4. **Single-writer designation** — `server.ts` and the `src/services/property/*` tree were actively rewritten by
   another session at 10:39 and 10:42 today while this audit ran. Concurrent editing of the same files is
   prohibited without a coordination protocol (AGENTS.md §18.4 Collision Rule). **Any implementer must take a
   dedicated worktree and re-snapshot immediately before each mutation.**

## 7. Rollback

- Branch is local-only: `git reset --soft 41025e7` restores the pre-PBI-015 state (owner action; not automatic —
  §21.5 forbids agent-initiated reset).
- Per-step: each numbered test in §4 is a separate commit, so a bad step reverts alone.
- Schema: migration is additive and the table has never been applied anywhere; the downgrade is
  `DROP SCHEMA IF EXISTS sectional_title CASCADE` — **destructive, so it must be written and reviewed before any
  apply, and applied only against a non-production database.**
- No deploy exists to roll back; production never received these routes.

## 8. Definition of done & Verification Evidence

C-1, C-2, C-3 and M-1 all closed with failing-then-passing evidence; every planning/backlog/traceability record
states one consistent, truthful status for `PBI-015`; no route in the surface returns a scheme it did not resolve;
`coctFY2025()` delegation intact; gates green *and* shown to be green for the right reason (the parity net now
covers the routes).

### Verification Evidence (Executed & Passed 2026-11-02):
- `scripts/pbi015.sectional_title_schema.test.ts`: 31/31 PASS
  - C-1: Standard user receives 403 on `POST /api/schemes/ingest`; admin receives 201.
  - C-2: Tenant A cannot read Tenant B's schemes (404); super_admin can read across tenants.
  - C-3: Coordinate lookup returns 404 `SCHEME_RESOLVER_NOT_IMPLEMENTED` instead of hardcoded Sea Point demo scheme.
- `scripts/route-auth-parity.test.ts`: 4/4 PASS (includes explicit check that `POST /api/schemes/ingest` requires `adminRequireRole`).
- `npm run test:authz`: 67/67 PASS across 3 test files.
- `npm run test:domain`: 98/98 PASS across 5 test files.
- `npm run test:quality`: 306/306 PASS across 13 test files.
- `npm run test:all`: 476/476 PASS across 22 test files.
- `npx tsc --noEmit`: 0 errors.
- `npx eslint "src/" --quiet`: 0 errors.
- `node scripts/qa/verify-user-facing-governance-leaks.mjs --worktree`: PASS (0 leaks in 688 files).

---

## 9. Addendum 2026-11-05 — containment disposition (`QDR-132`, `QDR-133`)

> **Capability status: `SUSPENDED` for real reads and ingestion.** The §4/§8 remediation evidence is retained as dated history. It is **not** a statement that this surface is safe to expose while `RES-004` remains unresolved.

**Owner decision.** Real sectional-title reads and ingestion are suspended. The disambiguation UX is retained only as an explicitly synthetic, isolated demo: opt-in in production, reachable through a separate sandbox, signed-in users only, unit selection only — no valuations, no rates, no real parcel lookup, no persistence, no payment, and no report export (`QDR-132`, `QDR-133`).

**Why the §8 isolation evidence is not sufficient for exposure.** The remediation scoped `getSchemeById` by tenant when a tenant argument is supplied, but three paths bypass that:

1. `SectionalTitleIngestService.ts:103` resolves an existing scheme with `getSchemeByNumber(schemeNumber)` and no tenant argument, so two tenants using the same scheme number collide, and the second ingest can take over the first tenant's record.
2. `SectionalTitleStore.ts:136` permits any tenant to read a row whose `tenantId` is `'system'`, and `:159` defaults every unlabelled upsert to `'system'`. A `'system'` row is therefore global by construction.
3. The demo seed is `tenantId: 'system'` (`SectionalTitleStore.ts:65`), so demo schemes are readable by every tenant through the ordinary lookup path.

**Additional definition of done before real read/ingest is re-enabled:**

- Ingest resolves and stores by `(tenantId, schemeNumber)`; no tenant-less lookup remains on the ingest path.
- `'system'` is reserved for the sandbox fixture namespace and is never returned to a tenant-scoped read; demo rows are namespaced and filtered, not merely defaulted.
- The sandbox is mounted separately, opt-in, signed-in, visibly labelled synthetic, and cannot answer a coordinate/parcel lookup.
- Tests prove: same scheme number in two tenants does not collide; tenant B cannot read tenant A; the demo fixture is unreachable from the real lookup path.

**Explicitly not authorised by this addendum:** no code, route, schema, seed, or demo change. Containment implementation requires its own scoped approval and a dedicated worktree.
