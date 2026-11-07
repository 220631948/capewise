<!--
FILE: docs/planning/2026-11-07-map-page-visual-redesign-plan.md
PURPOSE: Scoped visual-redesign plan for the CapeWise MapPage workspace. PLAN-mode document — presents scope, acceptance criteria, and rollback; awaits explicit user approval before any implementation code is written.
LAST-VERIFIED: 2026-11-07 (against src/pages/app/MapPage.tsx at commit 57c19050)
CHANGE NOTES:
  - Initial plan authored after MapPage left-panel extraction (commit 57c19050) and the map-page audit (docs/engineering/domains/map-page-redesign-audit.md).
-->

# MapPage Visual Redesign — Scoped Plan

## 1. Objective
Improve the visual hierarchy, usability, accessibility, and responsiveness of the CapeWise map workspace (`/app/map`) without changing GIS behavior, camera semantics, spatial calculations, or API contracts.

## 2. Current state (verified)
- `src/pages/app/MapPage.tsx` reduced to ~6,845 lines after left-panel extraction (commit `57c19050`); still the single owner of map state and renders inline floating controls, HUDs, modals, and the map viewport.
- Left-panel accordions extracted to `src/pages/app/map/MapWorkspacePanels.tsx` (presentational; state + callbacks remain in MapPage).
- Four orphaned zone orchestrators exist in `src/pages/app/map/` (MapCanvasZone, MapToolsZone, MapStatusZone, MapSearchZone) but are **not wired into MapPage** — left untouched to avoid GIS-behavior risk.
- Design tokens: `src/index.css` single source (`primary-500=#0e98d9`, `surface-50..950`, `state-*`, `focus-ring`, z-index tokens `--z-canvas`..`--z-toast`).
- Existing components (RightDetailDrawer, LayerPanel) already follow WCAG AA + 44px touch targets + surface tokens.
- `MapPageEagerImports.test.tsx` (15 tests) covers the annotation-marker centroid contract and PERF-005 lazy boundaries; not wired into `test:quality`.
- Build passes; MapPage chunk ~269 kB.

## 3. Scope — IN
Focused, behavior-preserving visual improvements only:

| Area | Change | Rationale |
|------|--------|-----------|
| Left panel (`MapWorkspacePanels.tsx`) | Consistent section grouping, clearer section labels, spacing-scale alignment, surface-token-only styling (no raw hex/slate/zinc), focus rings on all controls | Visual hierarchy; maintainability |
| Map canvas chrome | Consolidate floating control z-index tokens, consistent 44px touch targets, visible focus-visible rings, reduce overlapping HUDs (orientation telemetry vs traffic pill vs crosshair) | Usability; a11y; reduce occlusion |
| Floating HUDs (measurement, buffer, similarity, time-series trigger) | Consistent sizing, backdrop-blur, shadow scale, accessible labels | Consistency |
| Empty / loading / error states | Ensure each has a clear title, dismiss action, and retry path where applicable (map init failure, offline, no layers, permission-restricted) | Operational states (AGENTS.md §9.M) |
| Responsive | Mobile sheet behavior (<1024px) — hide floating HUDs, slide-over panel, touch-target sizing | Responsiveness |

## 4. Scope — OUT (explicitly excluded)
- Any GIS behavior, CRS/coordinate ordering, `assertValidLngLat`, Null-Island guards, `@turf/*` operations, camera `fitBounds`/`flyTo` semantics, `dynamicCameraPadding`
- New map layers, data sources, or synthetic overlay data changes
- API contract changes (`/api/gisAgent`, Firestore, `cctOpenDataClient`)
- Wiring up the orphaned zone orchestrators (risk of changing GIS behavior)
- New dependencies or paid services
- Backend, database, or authentication changes

## 5. Component boundaries (emerge from existing repo structure)
- `MapWorkspacePanels.tsx` (already extracted) — left panel; visual pass only
- `MapPage.tsx` — owns state; inline floating controls/HUDs get visual pass, no state changes
- `RightDetailDrawer.tsx` — retained (already WCAG AA); no structural change
- `LayerPanel.tsx` — retained; no structural change
- Floating HUD components (SiteMeasurementHUD, SpatialDiagnosticsOverlay, MapLegend, OverviewMiniMap, UnifiedMapControlStack) — retained; token/sizing pass only

## 6. Acceptance criteria (all must hold)
- [ ] `npx tsc --noEmit` → 0 errors
- [ ] `npx eslint "src/pages/app/" --quiet` → 0 errors
- [ ] `npm run build` → PASS
- [ ] `npx tsx --test src/pages/app/__tests__/MapPageEagerImports.test.tsx` → 15/15 PASS
- [ ] `npm run ui:tokens` → all token/contrast checks PASS
- [ ] `npm run docs:links` → PASS
- [ ] GIS invariants unchanged: EPSG:4326 `[lng, lat]`, Null-Island rejection, camera semantics, layer paint colors/opacities unchanged
- [ ] No new dependencies; no raw hex/slate/zinc for surfaces or borders; `surface-*`/`primary-*`/`state-*` tokens only
- [ ] All interactive controls have 44px min touch targets and visible focus-visible rings
- [ ] Empty/loading/error states present with clear titles and dismiss/retry actions

## 7. Rollback strategy
- Single commit `57c19050` on branch `feat/map-page-workspace-panels-extraction`; revert restores the pre-redesign inline structure.
- No schema, API, or data changes → no data rollback needed.
- Branch is isolated; not merged to trunk until gates pass and you approve.

## 8. Required approvals
- **Your explicit approval** of this plan before any implementation code is written (PLAN mode per AGENTS.md §21.2).
- No feature implementation authorization needed — this is frontend-only, within existing product capabilities and architecture (MapPage redesign is the designated priority workstream per your mission prompt).
- No backend/schema/infrastructure changes → no additional approvals required.

## 9. NOW READY feature status (honest report)
`docs/planning/15-NEXT-WORK-QUEUE.md` §1.A lists PBI-032 and PBI-033, but both rows carry traceability-only annotations stating **not dispatchable** (implementation complete, merged to master, retained for traceability). **There is no genuinely dispatchable NOW READY feature** available to authorize for implementation. Per AGENTS.md §21.1 and the supermemory operating directive, I will not promote lower-readiness work or fabricate dispatchability. If you want a specific PBI unblocked, point me at it and I'll reassess eligibility.

## 10. Next step on approval
On your explicit approval of §§1–8, I will implement §3 (IN scope only), execute §7 verification gates, and commit on an isolated branch.
