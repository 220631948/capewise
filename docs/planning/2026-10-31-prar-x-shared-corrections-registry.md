<!--
FILE: docs/planning/2026-10-31-prar-x-shared-corrections-registry.md
PURPOSE: Cross-cutting corrections registry for the PRAR-X planning batch (PBI-015, PBI-028, PBI-013). Documents patterns every recovered plan branch must apply, with rationale and affected features, so fixes are not duplicated or drifted across branches.
LAST-VERIFIED: 2026-10-31 (Application status section added: patterns 1/2/4/5 were **not** applied to the owner plans as this registry claimed; the "verify every cited path/symbol/line" step was not satisfied and in PBI-013 moved correct citations onto header lines)
AUTHORITY: Planning (PRAR-X Phase 4, QDR-078 isolated documentation scope)
CHANGE NOTES:
  - 2026-10-31 (`SPEC-UPDATE-070`): added "Application status — independently verified". Each pattern's **Application:** sentence is written as completed work; the audit found Pattern 5 explicitly false (PBI-015 still labelled a PQ-apportioned figure "municipal rates"), Patterns 1/4 unapplied, Pattern 2 actively resisted (the PBI-013 plan preserved the `'clear'` badge in place), and Pattern 6 partly contradicted ("blurred" UI-hiding wording). Patterns themselves are unchanged and remain the standard — only the completion claims were corrected. The step "verify every cited path/symbol/line against source" is recorded as NOT satisfied; see the PBI-013/PBI-015 change notes for the citation regressions. No queue promotion, no blocker cleared, no product code touched.
  - 2026-10-31: Created on chore/prar-x-shared-registry-20261031 (d111bff). Six correction patterns extracted from the plan-recovery audit (untracked drafts vs 19cd853 owner plans). No product code, no queue promotion, no ADR ratification.
-->

# Shared Corrections Registry — PRAR-X Planning Batch (PBI-015 / PBI-028 / PBI-013)

## Status

`PLAN_DRAFT`. This registry records cross-cutting documentation corrections only. It is not implementation authorization, not an ADR, and not a queue promotion. Every plan branch in the batch applies these patterns and cites this registry.

## Pattern 1 — Role gating: `standard_user` or above

**Affected:** PBI-015, PBI-028, PBI-013  
**Source of truth:** `AGENTS.md` §6 (three-tier access model), `src/backend/AGENTS.md` (tenancy invariants), `src/server/AGENTS.md` (`requireAuth()` composition)

All three read-only screening routes compose `requireAuth()` and accept any authenticated caller at minimum `standard_user`. No route may self-escalate roles; role resolution is claims-first, profile-second. Unit-specific detail (PBI-015 sectional units) remains gated to Pro tier per `FEAT-PROP-001` §26, not to a different custom claim.

**Application:** Each plan branch records `requireAuth()` + `tenantId` scoping on its routes and documents that `standard_user` is the minimum role. No new role claims are introduced.

## Pattern 2 — Advisory-only labeling; no clearance badges

**Affected:** PBI-013 (no "heritage-clear" badge), PBI-028 (no statutory verdict), PBI-015 (no owner PII, derived estimates labeled)  
**Source of truth:** `AGENTS.md` §14 (AI guardrails), `FEAT-PLAN-002` §5, `FEAT-SPAT-002` §5, `FEAT-PROP-001` §22/26

Outputs are advisory only. Plans must never issue "heritage-clear", "flood-clear", "zoning-approved", or equivalent clearance badges. Outside layer extent is recorded as `UNAVAILABLE`, not as clearance. Any AI-generated content carries `AI-generated insight (Advisory only)`.

**Application:** Each plan branch's result model includes an `advisory` field and an `evidenceTier` field; coverage states distinguish outside extent from in-coverage non-intersection.

## Pattern 3 — EPSG:4326 interchange + Null-Island guard

**Affected:** PBI-013 (HPOZ zones), PBI-016-preserved (flood/coastal, outside batch), PBI-028 (parcel center coordinates)  
**Source of truth:** `AGENTS.md` §3, `src/server/AGENTS.md` (geometrySanitizer), `docs/engineering/domains/spatial-and-projections.md`

All coordinates at GeoJSON/interchange boundaries are WGS84 `[longitude, latitude]`. Any buffer/analysis centering on `[0,0]` is rejected with a structured, explainable failure. Longitude `[-180,180]`, latitude `[-90,90]`. `toEPSG3857` throws beyond ±85.0511; it clamps nothing.

**Application:** Each plan branch documents the EPSG:4326 boundary and includes a Null-Island rejection guard in its spatial-intersection path.

## Pattern 4 — Synthetic-data provenance badge

**Affected:** PBI-028 (existing `DEMO_FIXTURE_CADASTRE`), PBI-013/PBI-015 if demo fixtures are used before real sources arrive  
**Source of truth:** `src/source_connectors/cctOpenDataClient.ts:215-225` (`CADASTRE_PARCELS_STORE_PROVENANCE`), `AGENTS.md` §9.G (PII scrubbing), `AGENTS.md` §6 (PII)

The mounted parcel store is explicitly a deterministic synthetic fixture, not a municipal cadastre. Consumers must badge resulting evidence as `DEMO_FIXTURE_CADASTRE` — never authoritative. Plugging in a real feed replaces the constant, not the badge logic. PII is scrubbed via `scrubParcelData` before any LLM payload.

**Application:** Each plan branch documents that its parcel/store resolution is demo-provenance until the external blocker (RES-004 / RES-007 / DATA-007 / DATA-006) clears, and that no PII reaches LLM payloads.

## Pattern 5 — `coctFY2025()` delegation for municipal rates

**Affected:** PBI-015 (unit-specific rates = valuation × PQ)  
**Source of truth:** `AGENTS.md` §5 (`coctFY2025()` is the single canonical FY2025 entry point; never hardcode rate factors), `src/services/SpatialComputationService.ts`

The audit flagged PBI-015 draft D15 calling `valuation × PQ` "municipal rates" without canonical delegation. Any rates derivation must delegate through `coctFY2025()` and label results as derived estimates, not certified municipal figures. Temporal bands: FY2024 `0.0061`/`0.0122`, FY2025 `0.0063`/`0.0126`, FY2026 `0.0065`/`0.0130` residential/commercial.

**Application:** PBI-015 plan branch removes the "municipal rates" hardcoding language and replaces it with `coctFY2025()` delegation + derived-estimate labeling.

## Pattern 6 — Entitlement enforcement skeleton

**Affected:** PBI-015 (unit-specific detail missing entitlement enforcement in draft D15)  
**Source of truth:** `AGENTS.md` §6 (authentication ≠ authorization), `src/backend/AGENTS.md` (enforcement triangle: `firestore.rules` + `server.ts` + search index)

PBI-015's guest overview vs authenticated unit-detail split must enforce on the server, not by UI hiding. The entitlement hook composes `requireAuth()` then applies tenant/role checks; it does not re-implement token parsing. Unit detail requires Pro tier (`standard_user`); scheme overview is guest-visible.

**Application:** PBI-015 plan branch documents the entitlement hook composition and which endpoints are guest-visible vs authenticated.

## Application status — independently verified 2026-10-31 (`SPEC-UPDATE-070`)

Each pattern above carries an "**Application:**" sentence written as if the correction had been made. A line-by-line audit of the three owner plans shows **several of those applications did not happen**. The registry's intent is correct; its completion claims were aspirational. Verified status, with the evidence that falsifies each claim:

| Pattern | Registry claim | Verified reality in the owner plans | Status |
|---|---|---|---|
| **1** Role gating `standard_user` + `requireAuth()` | "Each plan branch records `requireAuth()` + `tenantId` scoping … `standard_user` is the minimum role." | **`PBI-013`: ABSENT** — neither `requireAuth` nor `standard_user` appears anywhere in that plan; only the words "authenticated" and `tenantId`. **`PBI-028`: PARTIAL** — route auth exists, role minimum and tenancy do not. **`PBI-015`: PARTIAL** — prose satisfies it, but it calls `requireEntitlement(...)` bare when the real composition is `createRequireEntitlement` (`src/server/requireEntitlement.ts:29`, wired `server.ts:253`), and the entitlement key `sectional_title_intelligence` exists only in the spec, not in code. | **NOT APPLIED as claimed** |
| **2** Advisory-only, no clearance badge | "Each plan branch's result model includes an `advisory` field … outside extent is recorded as `UNAVAILABLE`, not clearance." | **`PBI-013`: the plan actively preserved the violation** — it stated `checkHeritageStatus` "keeps passing unchanged throughout T0–T2", while shipped code returns the literal `'clear'` (`HeritageService.ts:59`, `:181`, `:189`) and renders it in client PDFs (`PropertyPDFReport.tsx:399-404`). **`PBI-028`: CONTRADICTORY** — mandates `verdict: "STATUTORILY_BLOCKED"`/`POTENTIAL_BLOCKER_REQUIRES_REVIEW` clearance-shaped verdicts while Pattern 2 forbids statutory verdicts. | **RESISTED the pattern** |
| **3** EPSG:4326 + Null-Island | "Each plan branch documents the EPSG:4326 boundary and includes a Null-Island rejection guard." | **`PBI-015`: PRESENT** (§D.7, §E). **`PBI-013`: PARTIAL** — boundary yes, buffer *method* unjustified (real code uses geodesic `pointToPolygonDistance(…,{units:'meters'})` at `HeritageService.ts:153`; a 50 m threshold without a stated distance method is unverifiable). **`PBI-028`: ABSENT** — zero occurrences of `EPSG`, `4326`, or Null-Island in that plan, though the matrix row marks it "Yes (parcel center)" and the store carries `center {lng,lat}` (`cctOpenDataClient.ts:211`). | **PARTIALLY APPLIED** |
| **4** Synthetic provenance badge | "Each plan branch documents that its parcel/store resolution is demo-provenance until the external blocker clears." | **`PBI-015`: ABSENT** — zero occurrences of `DEMO_FIXTURE_CADASTRE`. **`PBI-028`: ABSENT** — the tier name never appears, though `server.ts:7322` mounts the synthetic store. `PBI-013` names `DATA-006`/`RES-007` gating adequately. | **NOT APPLIED to 2 of 3** |
| **5** `coctFY2025()` delegation | "PBI-015 plan branch **removes** the 'municipal rates' hardcoding language and replaces it with `coctFY2025()` delegation + derived-estimate labeling." | **Not done.** The plan still opened with "**unit municipal rates** derived via `coctFY2025()`" — the prohibited label survived, and the sentence was unimplementable anyway because `coctFY2025(valuationZar, zoning)` takes **no PQ parameter**. | **CLAIMED DONE, NOT DONE** — corrected in-plan on 2026-10-31 |
| **6** Entitlement enforcement | "PBI-015 plan branch documents the entitlement hook composition and which endpoints are guest-visible vs authenticated." | **PARTIAL** — prose exists, but the plan also used "unit detail **blurred**", which is UI-hiding language this pattern explicitly forbids ("UI hiding is not authority", `AGENTS.md` §19.7). | **PARTIALLY APPLIED** |

**The step that should have caught this — "How plan branches use this" item 2, "Verify every cited path/symbol/line against source; correct drift" — was itself not satisfied, and in `PBI-013` made things worse.** Five citations that already pointed at real symbols were repointed onto the `FILE:` documentation-header block near the top of each file (e.g. `checkHeritageStatus` `:79` → `:22`, `JobType` `:118` → `:39`, grading union `:52` → `:12`). `PBI-015` shows 7 of 16 citations drifted by the same mechanism; `PBI-028` cites a `server.ts` line belonging to the report-seal route and an `AGENTS.md §12` route mandate that does not exist (§12 is cloud/deployment facts). **A verification pass that moves correct pointers onto header lines is worse than no pass, because the result looks audited.** Until re-run against a recorded commit SHA, treat every `file:line` in all three plans as unverified.

Two further claims in this registry need the same qualification: `PBI-028` "already wired" (row 1, Pattern 1) is true only for route mounting, not role gating; and the application matrix's blanket "Yes" cells describe intent, not verified plan text. The matrix is retained unedited for provenance.

**What was fixed in this pass (documentation only, no authorization gained):** `PBI-015` §D.5 rewritten to the compliant wording; `PBI-013` verdict enum corrected to the QDR-083 names, the "keeps passing unchanged" carve-out rescinded, new task **T2c** added for `'clear'` retirement, and §C.3 added to settle the competing-harness contradiction in the owner plan's favour; `PBI-028` given §7 (dependencies, risk, rollback, Task 0 gates, **Task 6** for the unimplemented QDR-082) plus withdrawal of its false "complete and verified" closing line and of its void queue-promotion instruction. Patterns 1-6 themselves are unchanged and remain the standard.



## Application matrix

| Pattern | PBI-015 | PBI-028 | PBI-013 |
|---|---|---|---|
| 1 Role gating | Yes | Yes (already wired) | Yes |
| 2 Advisory/no-clear-badge | Yes (no owner PII) | Yes (no statutory verdict) | Yes (no heritage-clear) |
| 3 EPSG:4326 + Null-Island | Yes (parent erf footprint) | Yes (parcel center) | Yes (HPOZ zones) |
| 4 Synthetic provenance | Yes (until RES-004) | Yes (already wired) | Yes (until RES-007/DATA-006) |
| 5 coctFY2025 delegation | Yes | N/A | N/A |
| 6 Entitlement hook | Yes | N/A | N/A |

## External blockers preserved

None of these patterns clear the external blockers:

- PBI-015: RES-004 (sectional title feed licensing, vendor pricing unresolved)
- PBI-028: ADR-0025 (Proposed), verified parcel/zoning/PT-area inputs unresolved
- PBI-013: RES-007 (HWC data access), DATA-006 (HPOZ lineage/coverage/terms)

Until a blocker clears and the queue item is promoted to `NOW READY` with explicit implementation approval, no product code changes are authorized.

## How plan branches use this

1. Recover the owner plan from `19cd853` (or the existing plan at baseline for PBI-028).
2. Verify every cited path/symbol/line against `1894b18` source; correct drift.
3. Apply patterns 1–6 where the matrix marks "Yes"; cite this registry in the plan's change notes.
4. Incorporate interview deltas (versioned many-to-many, hybrid PQ, EUA-by-ID, lazy refresh; per-use scoring; flag 55-59, zone/site inheritance).
5. Keep `PLAN_DRAFT` / `PARTIAL-BLOCKED`. No queue promotion.

## Verification

- `npm run docs:links` — 0 active broken links
- `npx tsc --noEmit` / `npx eslint src/ --quiet` — 0 errors (docs-only; no product source touched)
- `npm run security:gate -- --worktree` — PASS
- `npm run governance:gate -- --dir .` — PASS
