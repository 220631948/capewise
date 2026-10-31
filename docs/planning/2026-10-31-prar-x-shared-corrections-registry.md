<!--
FILE: docs/planning/2026-10-31-prar-x-shared-corrections-registry.md
PURPOSE: Cross-cutting corrections registry for the PRAR-X planning batch (PBI-015, PBI-028, PBI-013). Documents patterns every recovered plan branch must apply, with rationale and affected features, so fixes are not duplicated or drifted across branches.
LAST-VERIFIED: 2026-10-31
AUTHORITY: Planning (PRAR-X Phase 4, QDR-078 isolated documentation scope)
CHANGE NOTES:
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
