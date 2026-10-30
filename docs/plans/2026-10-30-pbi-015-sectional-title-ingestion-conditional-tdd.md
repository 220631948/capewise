<!--
FILE: docs/plans/2026-10-30-pbi-015-sectional-title-ingestion-conditional-tdd.md
PURPOSE: Conditional TDD implementation plan for PBI-015 (Sectional Title Schemes Ingestion). Authored so the plan gap behind the §1.B queue row is closed; every task stays gated on RES-004 closing and on separate implementation approval.
LAST-VERIFIED: 2026-10-30 (planning pass; source census + RES-004 research read; no product code, no vendor contact, no queue promotion)
CHANGE NOTES:
  - 2026-10-30: Created during the PRAR-X plan/reconcile session. PLAN_DRAFT — CONDITIONAL, NOT DISPATCHABLE. Authoring this plan is explicitly not promotion (AGENT_TASK_PROTOCOL §2 Step 7; AGENTS.md §21.2).
-->

# PBI-015 — Sectional Title Schemes Ingestion: Conditional TDD Plan

**Plan Status:** `PLAN_DRAFT — CONDITIONAL, NOT DISPATCHABLE (RES-004 IN_PROGRESS)`

## 1. Context & outcome

Sectional-title schemes, units, participation quotas (PQ) and their link to parent erf boundaries are the missing cadastre layer for FEAT-PROP-001 (disambiguation) and the PBI-015 §1.B queue row (`15-NEXT-WORK-QUEUE.md` §1.B row `#1`/`PBI-015`, P2, score 36/60 — anchor by row key; line numbers drift as the planning lane edits that file). Intended outcome: a server-side ingested, provenance-tagged sectional-title layer in Postgres, queryable by erf/unit, licensed for CapeWise's hybrid cache model, and surfaced read-only in the property dossier — with a `NOT YET LICENSED` outcome being a fully valid research conclusion. The plan must preserve the already-ruled interim behavior from `CONFLICT-005` (manual unit/PQ entry fallback) until licensed feeds replace it.

## 2. Verified baseline (2026-10-30)

| Claim | Verdict | Evidence |
|---|---|---|
| No implementation exists | NOT_IMPLEMENTED | `grep -ri "sectional_title\|sectionalTitle"` across the tree returns exactly one non-code hit: the proposed entitlement key at `docs/features/property-intelligence/FEAT-PROP-001-sectional-title-disambiguation.md:195`. No ingest code, no schema, no route, no test. |
| No prior commits | NOT_IMPLEMENTED | `git log --all --grep=PBI-015` empty (census 2026-10-29 session, re-checked this pass). |
| Blocker is honest | RESEARCH FIRST | `docs/research/RES-004-section-title-licensing-research.md:11` = `IN_PROGRESS`; success criteria at `:28` (under R8.00/query OR under R15,000/month); vendor set + concerns at `:41-46`; RFI machinery ready at `:51`. |
| Pricing is hypothesis, not evidence | ASSUMPTION | The R15–R35/title-pull figure (`RES-004 …:29`) and the R15,000–45,000/month DATA-004 range (`:30`) are repository hypotheses. No register row substantiates those two figures specifically (census 2026-10-30) — though `01-EVIDENCE-AND-SOURCE-REGISTER.md` does carry the adjacent statutory record `SRC-005` (STSMA Act 8 of 2011, `:59`) and the `CONFLICT-005` disposition (`:191-194`): the CoCT open cadastre maps parent erf only; unit-level disambiguation is `RESEARCH_REQUIRED`/`DATA_BLOCKED` until a licensed deeds/sectional provider (`DATA-004`) exists, with **manual unit/PQ entry as the accepted interim**. |

## 3. Scope

**In scope (future, once unblocked):** schema migration + spatial index; ingestion service with vendor-adapter seam; provenance fields (`sourceRef`, `retrievedAt`, licence class); server-side query route under tenancy/authorization; dossier read-only surfacing; behavioral test registration.
**Explicitly out of scope:** participant (owner) PII of any kind (POPIA §6.1 of the research card: scheme-level and unit-level records only); price negotiation or vendor contact (manual, owner-approved workflow in `docs/plans/2026-10-29-res-004-execution-plan.md`); entitlement gating beyond `requireEntitlement('sectional_title_intelligence')` as proposed by FEAT-PROP-001 (that spec owns the product surface; ingestion stays neutral); any client-side caching beyond the existing IndexedDB spatial cache contract (AGENTS.md §9.E).

## 4. Preconditions — all must close before Task 1 (DoR, 12-QUALITY-GATES)

- P1. RES-004 disposition recorded: named vendor + licence terms, OR an explicit `NOT YET LICENSED` outcome (in which case PBI-015 moves to `DEFERRED`, not implemented).
- P2. Price evidence replaces the unsourced hypotheses with a registered `SRC-` row in `01-EVIDENCE-AND-SOURCE-REGISTER.md`.
- P3. Caching/derivative-work rights confirmed in writing — the hybrid DB model depends on them (research card `:34`).
- P4. POPIA/deeds redistribution disposition for scheme vs participant data recorded (research card `:35`).
- P5. Queue reconciliation: §1.B/§1.C row updated with the RES-004 outcome (handoff lane), and an **explicit owner instruction naming this Plan ID** granting scoped implementation approval. None of P1–P5 is satisfied by this document.

## 5. Ordered bounded tasks

- **T1 — Schema:** `sectional_schemes` + `sectional_units` tables (parent-erf FK, SG2013 + `erf` identity columns, PQ as numeric fraction, geometry EPSG:4326) in a versioned Drizzle migration under `src/db/migrations/`, GiST spatial index before any query (AGENTS.md §9.B), plus typed schema in `src/db/schema.ts`. Tests: migration apply/rollback against emulator/CI-db, geometry column constraint cases. DoD: `npm run test:domain` green; migration reversible.
- **T2 — Ingest service:** `src/services/property/SectionalTitleIngestService.ts` with a vendor-adapter seam (interface only; concrete adapter is vendor-dependent and cannot be built before P1). Topology + CRS validation pre-write (AGENTS.md §3: [lng,lat] interchange, Null-Island reject, self-intersecting-ring validation); bounded `LIMIT` batched upserts; provenance columns mandatory. Tests: synthetic fixture GeoJSON (no real vendor data), red-team bad-geometry and [0,0] cases.
- **T3 — API:** read-only `GET /api/property/sectional/:erfRef` + parent-erf expansion under `planningLimiter` + `requireAuth({ structuredErrors: true })` composition (server.ts precedent `:7041` area per PBI-029 census); tenant-neutral public cadastre facts only; structured `{ code, message }` errors, user-safe. Tests: `scripts/pbi015.sectional_routes.test.ts` behavioral HTTP cases incl. unauthenticated + spoofed-tenant.
- **T4 — Dossier surfacing:** read-only panel wiring in the property dossier consuming T3; 10 UI states (§9.M) with explicit Empty (`no scheme registered`) and Offline paths; no client-side statutory inference. Browser QA required for acceptance (AGENTS.md §19.9).
- **T5 — Registration & ledger:** wire T2–T4 tests into `package.json` `test:domain`/`test:quality` (this is exactly the wiring failure class documented in `docs/plans/2026-10-30-verification-honesty-pbi041-045-residue.md` — every PBI-015 count must be reproducible via a wired command before any §1.F-style claim is written); traceability + queue rows via handoff.

Shared-file note: T3 collides on `server.ts` with the payment-factory remediation (`docs/plans/2026-10-30-pbi-039-040-payment-provider-single-factory.md`) — sequence that remediation first or land in separate rebased PRs.

## 6. Verification (per task)

`npx tsc --noEmit` · `npx eslint "src/" --quiet` · targeted `npx tsx --test scripts/pbi015.*.test.ts` → full `npm run test:quality` + `test:domain` · `npm run security:gate` · `npm run docs:links` · browser QA for T4. An unrun gate is not a pass.

## 7. Risks & rollback

Licensing outcome may be "not yet licensed" (plan then dies honestly — zero code landed); schema drift between Lightstone/WinDeed/DALRRD shapes (mitigated by the adapter seam in T2, vendor-neutral tables); POPIA over-ingestion (mitigated by scheme-level-only scope + fixture-only tests). Rollback: each task is an independent rebased PR; T1 ships reversible migrations.

## 8. Open questions & required approvals

1. Vendor selection (owner, after RFIs) — blocks T2 adapter. 2. Is SG2013-section geometry available under the same licence as unit metadata? — blocks T1 geometry column assumptions. 3. Does FEAT-PROP-001 disambiguation land before or with PBI-015 (queue ordering owner decision)? 4. Implementation approval for T1–T5 — **NOT GRANTED**; requires P1–P5 closed plus an explicit instruction naming `2026-10-30-pbi-015-sectional-title-ingestion-conditional-tdd`.

**Next permitted action for any agent:** none against product code. Planning-only: execute `docs/plans/2026-10-29-res-004-execution-plan.md` (RFI dispatch remains owner-approved manual work).
