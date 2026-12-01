<!--
FILE: docs/plans/2026-12-01-pbi-015-sectional-title-tdd-plan.md
PURPOSE: PRAR-X Level A TDD implementation plan for PBI-015 (FEAT-PROP-001) — Sectional Title Unit Disambiguation & Scheme Register (Option A).
LAST-VERIFIED: 2026-11-30 (planning only; no implementation code written yet)
AUTHORITY: High (Implementation Plan — pending user review & approval)
STATUS: PLAN_DRAFT (awaiting user sign-off before any code writes)
DECISIONS LOCKED (from user interview):
  - UI surface: Integrated tab inside RightDetailDrawer (parent parcel → units roster)
  - Data scope: Attempt real ingestion feed (RES-004 gated); demo fixture fallback (DEMO_FIXTURE_CADASTRE)
  - Tenant isolation: Fix cross-tenant leakage NOW (tenant-scoped reads/writes)
  - Map interaction: Clickable markers open unit detail drawer
  - Free-tier UX: Blurred unit count + teaser; unit roster + PQ + EUAs + rates Pro-gated
  - Scheme discovery (parent erf → hasSectionalScheme): FREE for standard_user
RELATED SPECS:
  - docs/planning/2026-10-31-pbi-015-sectional-title-ddl-spec.md (architectural & DDL spec)
  - docs/features/property-intelligence/FEAT-PROP-001-sectional-title-disambiguation.md (feature requirements)
  - scripts/pbi015.sectional_title_schema.test.ts (existing 31-test suite, 3 pre-existing failures in test:domain)
BACKLOG: PBI-015 (Wave 3, Score 36/60, Priority P2), FEAT-PROP-001
CAP: CAP-025 (currently MISSING → target: CURRENT after this slice)
-->

# PRAR-X Level A TDD Plan: Sectional Title Unit Disambiguation (PBI-015)

## 1. Goal

A testable end state: a signed-in user can search a parent erf, discover whether it contains a registered sectional scheme, view a roster of units with door numbers, participation quotas, floor areas, EUAs, and canonical `coctFY2025()`-derived rates, and click a map marker over the parent erf to open the unit detail drawer. Scheme discovery is free; unit roster and metrics require Pro/Team entitlement. All reads and writes are tenant-scoped with zero cross-tenant leakage. The existing 31-test suite plus new tests pass end-to-end.

**Success criteria (all must be verifiable):**
- `GET /api/parcels/:parcelId/sectional-scheme` returns `hasSectionalScheme: true` for SEA_POINT_DEMO_ERF and SG26 key, tenant-scoped.
- `GET /api/schemes/:schemeId/units` returns 402 for non-Pro, 200 with full roster for Pro/Team.
- `POST /api/schemes/ingest` enforces tenant_id matching, rejects PQ sum violations, is idempotent by idempotencyKey.
- SectionalUnitsTab renders inside RightDetailDrawer when a parent erf has a sectional scheme.
- Map markers render over parent erf polygon; clicking a marker opens the unit detail drawer.
- Blurred unit count + teaser shows for free/standard users; full roster hidden until entitlement.
- `npx tsc --noEmit` introduces zero new errors beyond the 4 pre-existing.
- `npx eslint src/ --quiet` introduces zero new errors.
- `npm run build` passes.
- All sectional-title test scripts pass (existing 31 + new tenant isolation + map + UI tests).

---

## 2. Opponent / Obstacle (the real constraint, not a restatement)

**Cross-tenant isolation is broken in the in-memory store.** `SectionalTitleStore.getSchemeById()` allows any tenant to read `tenantId: 'system'` demo rows (line 136: `scheme.tenantId !== 'system'` bypass). `SectionalTitleIngestService.ingestScheme()` resolves existing schemes by number without a tenant argument (line 125: `this.store.getSchemeByNumber(schemeNumber)`), so two tenants can collide on the same scheme number. The demo seed is `tenantId: 'system'` and visible to every tenant. This is a trust/security exposure that must be fixed before any production surface.

**Secondary obstacle:** No real Deeds/Open Data ingestion feed exists (RES-004 / DATA-004 unresolved). The slice must ship with the demo fixture as fallback while the real-feed path is gated behind RES-004. We cannot pretend real data exists.

**Tertiary obstacle:** The frontend has zero sectional-title UI — no SectionalUnitsTab, no RightDetailDrawer integration, no map layer. The backend routes exist but are uncalled by any client.

---

## 3. Three Possible Moves

### Move A — Thin vertical slice (recommended)
Fix tenant isolation in the store + ingest service, build SectionalUnitsTab + map layer on the demo fixture, wire frontend to existing backend routes, fix the 3 failing tests, add new tests, ship gated behind entitlement. Real-feed ingestion remains a stub returning `SCHEME_RESOLVER_NOT_IMPLEMENTED` / `DEEDS_FEED_GATED` until RES-004 clears.

**Cost:** ~10–15 story points. Reuses all existing backend code. No new dependencies. Reversible in one revert.

### Move B — Full ingestion pipeline first
Build the real Deeds/Open Data ingestion connector (RES-004), ETL pipeline, DDL migration to live Postgres, then UI on top. Delays user-facing value until licensing clears.

**Cost:** ~25–35 story points + external dependency risk. Blocks UI delivery on an unresolved legal/commercial spike. High risk of building UI for data we can't legally display.

### Move C — Map-only, no UI tab
Build sectional units map layer (markers/polygons) and click-to-detail, but skip the RightDetailDrawer tab. Users see units on the map but no structured roster/PQ/EUA/rates table.

**Cost:** ~8–12 story points. Incomplete user journey — JTBD 2 (view PQ, floor area, rates) cannot be satisfied without a roster view. Fails FEAT-PROP-001 acceptance criteria.

---

## 4. Best Move: Move A

**Reasoning chain:** If I fix tenant isolation first (the trust/security exposure), then build the UI on the existing backend routes (which are already mounted and tested), I deliver a complete user journey (search → scheme discovery → unit roster → map click → detail) without blocking on RES-004. The real-feed path is gated behind a clear `DEEDS_FEED_GATED` error so we never fabricate data. If RES-004 clears later, the ingestion service already exists and just needs the feed adapter plugged in. This is the thinnest reversible path to a differentiated, verifiable capability.

---

## 5. Risks & Contingencies

| Risk | Contingency |
|---|---|
| RES-004 licensing never clears → no real data | Demo fixture remains the permanent fallback, clearly labeled `DEMO_FIXTURE_CADASTRE`. No fabrication of authority. |
| Tenant isolation fix breaks existing 31 tests | Tests assert `tenantId: 'system'` visibility; update tests to expect tenant-scoped behavior. TDD: fix tests first, then code. |
| Map markers conflict with existing cadastre layer | Use a distinct layer ID (`sectional_units`) with `promoteId` and `generateId` so feature-state hover/click works. Register in mapLayerRegistry with rights-gated `fail-closed` default. |
| RightDetailDrawer is a 6,500+ line file | Extract the SectionalUnitsTab into its own component file, import and mount conditionally. Do not refactor the drawer monolith. |
| `coctFY2025()` rates delegation produces unexpected values for unit-level valuation | Unit valuation = parent × PQ is an estimate, badged `PROVENANCE_DERIVED_ESTIMATE` + `AI-generated insight (Advisory only)`. Never present as municipal roll fact. |
| Push blocked by GitHub Actions runner or `impersonation_logs` rules | Verify CI is green locally (tsc, eslint, build, targeted tests). If runner is down, document and defer push; do not force-push. |

---

## 6. Exact File Paths (creation / modification)

### New files
- `src/components/map/drawer/SectionalUnitsTab.tsx` — React component: scheme header, searchable units table, blurred teaser for free, full roster for Pro, EUA + PQ + rates columns.
- `src/components/map/SectionalUnitsLayer.tsx` — MapLibre layer: markers/polygons over parent erf, clickable → open unit detail drawer.
- `src/lib/sectionalTitleMapUtils.ts` — helpers: marker creation, popup content, layer registration, feature-state management.
- `scripts/pbi015.sectional_title_tenant_isolation.test.ts` — new TDD suite: tenant-scoped reads/writes, cross-tenant rejection, system-tenant isolation.
- `scripts/pbi015.sectional_title_map_layer.test.ts` — new TDD suite: layer registration, marker click, feature-state, Null Island rejection.
- `src/components/map/drawer/__tests__/SectionalUnitsTab.unit.test.tsx` — unit test for the Tab component (rendering, entitlement gating, blur/teaser).

### Modified files
- `src/services/property/SectionalTitleStore.ts` — tenant-scoped `getSchemeById`, `getSchemeByParentErf`, `getSchemeByNumber`; remove `system` bypass; tenant argument on all lookups.
- `src/services/property/SectionalTitleIngestService.ts` — pass `tenantId` through to store lookups; reject cross-tenant scheme number collisions.
- `src/pages/app/map/MapWorkspacePanels.tsx` or `RightDetailDrawer.tsx` — mount SectionalUnitsTab conditionally when `hasSectionalScheme`.
- `src/components/map/mapLayerRegistry.ts` — register `sectional_units` layer with fail-closed rights default.
- `server.ts` — verify POST /api/schemes/ingest exists (line 6744, already mounted); no changes needed unless entitlement gating needs adjustment.
- `scripts/pbi015.sectional_title_schema.test.ts` — fix 3 pre-existing failures (test:domain); update tenant-related assertions.
- `docs/planning/02-CURRENT-CAPABILITY-MATRIX.md` — update CAP-025 from MISSING to PARTIAL/CURRENT after verification.
- `docs/planning/15-NEXT-WORK-QUEUE.md` — update PBI-015 status.

---

## 7. TDD Test-First Sequence

Each backend/frontend change follows RED → GREEN → REFACTOR:

1. **Tenant isolation (RED):** Write `scripts/pbi015.sectional_title_tenant_isolation.test.ts` asserting: (a) tenant A cannot read tenant B's scheme, (b) `system` tenant rows are not visible to non-system tenants, (c) ingest with mismatched tenantId throws TENANT_MISMATCH. Run → confirm failure.
2. **Tenant isolation (GREEN):** Fix `SectionalTitleStore.ts` and `SectionalTitleIngestService.ts`. Run → confirm pass.
3. **Existing suite (RED):** Fix the 3 pre-existing `test:domain` failures in `scripts/pbi015.sectional_title_schema.test.ts` related to tenant/isolation. Run → confirm failure then pass.
4. **Map layer (RED):** Write `scripts/pbi015.sectional_title_map_layer.test.ts` asserting layer registration, marker click handler, Null Island rejection. Run → confirm failure.
5. **Map layer (GREEN):** Implement `SectionalUnitsLayer.tsx` + registration. Run → confirm pass.
6. **UI tab (RED):** Write `SectionalUnitsTab.unit.test.tsx` asserting blurred teaser for free, full roster for Pro, EUA/PQ/rates columns. Run → confirm failure.
7. **UI tab (GREEN):** Implement `SectionalUnitsTab.tsx`, mount in RightDetailDrawer. Run → confirm pass.
8. **Integration (GREEN):** Run all sectional-title scripts + `npm run test:quality` targeted subsets. Confirm zero new failures.

---

## 8. Acceptance Criteria (Definition of Done)

- [ ] Tenant isolation: no cross-tenant reads or writes; `system`-tenant demo rows visible only to system/super_admin.
- [ ] Backend: all 4 sectional routes mounted with `planningLimiter` + `requireAuth`; units route entitlement-gated (402 non-Pro, 200 Pro/Team); ingest route admin-gated + tenant-validated + idempotent + PQ-validated.
- [ ] Frontend: SectionalUnitsTab renders in RightDetailDrawer for parent erven with sectional schemes; blurred count + teaser for free; full roster + PQ + EUA + `coctFY2025()` rates for Pro.
- [ ] Map: `sectional_units` layer renders markers/polygons over parent erf; clicking a marker opens unit detail drawer; Null Island rejected.
- [ ] Tests: all existing 31 tests pass (fixed where needed); new tenant isolation + map + UI tests pass; zero new tsc/eslint errors; `npm run build` passes.
- [ ] Data honesty: demo fixture labeled `DEMO_FIXTURE_CADASTRE`; no real Deeds data claimed; real-feed path returns `DEEDS_FEED_GATED` until RES-004 clears.
- [ ] Local browser: `npm run dev` runs; Playwright verifies search → scheme discovery → drawer tab → map click → detail flow.

---

## 9. Rollback

All changes are additive or isolated:
- Tenant isolation fixes: backward-compatible (tests updated to match new behavior).
- UI + map layer: new components, conditional mounting, removable in one revert.
- No DDL migration to live Postgres required (in-memory store remains; DDL file already exists for future adoption).
- No new npm dependencies.

---

**This document is PLAN_DRAFT. No implementation code may be written until you review and approve.** Please confirm:

1. Do you approve this plan as the basis for implementation?
2. Any changes to file paths, test structure, or acceptance criteria before I proceed?
3. Shall I begin with Task 1 (tenant isolation fix) after your sign-off?
