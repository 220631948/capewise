<!-- FILE: docs/refactoring/OWNERSHIP.md | PURPOSE: Live file-ownership + incident ledger for the map workspace UX redesign mission (concurrent-session coordination) | LAST-VERIFIED: 2026-11-08 | CHANGE NOTES: 2026-11-08 incident log added; merged security-token-compliance line; drawer arbitration flagged. -->
# File Ownership Ledger — Map Workspace UX Redesign

- Mission worktree: `/home/mr/Desktop/capewise-uxaudit`
- Mission branch: `feat/map-ux-audit-v3` (recovered checkpoint `9d2ae06e`+`b685381c`, merged `feat/security-token-compliance` at `811ef5d7`)
- Main checkout `/home/mr/Desktop/capewise`: controlled by the security/token-compliance session. This mission does not write there.
- Coordination rule (owner decision 2026-11-08): re-merge `feat/security-token-compliance` whenever its tip moves; their fixes win where identical, this mission's changes extend; reconcile at integration review.

## Incident log (2026-11-08)

- ~09:05 Security session committed `b3d4ccab` onto `feat/map-workspace-redesign-v2`, reset that branch to `origin/master` (checkpoint survived in reflog), switched the main checkout to `feat/security-token-compliance`.
- Recovery: checkpoint commits restored as `feat/map-ux-audit-v3`; mission moved to the dedicated worktree above.
- 10:38 Their branch added `88316996` (DrawerShell primitive extraction + drawer token fixes + `docs/planning/2026-11-08-drawer-modularization-design.md`, EGM Stage 9 passed, pending user approval). Merged into this line as `811ef5d7`.
- Pre-merge eslint/test:quality baseline runs straddled the branch switch → POLLUTED, discarded; clean baselines re-running on the merged tree. tsc baseline: PASS (exit 0, proper exit capture) against checkpoint content.

## Claimed by this mission

- `docs/refactoring/OWNERSHIP.md` (this file)
- `e2e-verification/ux-baseline.spec.ts` (browser baseline capture — complete, 37 captures)
- `src/components/map/drawer/RightDetailDrawer.tsx` (P2 drawer dedup + typography — committed c2259621)
- `src/components/map/drawer/*` (P2 drawer section split — committed: DrawerContext, Overview/Planning/Valuation/Environment/DealsSection, lazy loading, RightDetailDrawer thin composition root; tab aliases preserved)
- `src/components/ui/MapErrorBoundary.tsx` (P0 DEF-01 — new, committed 86d47c25)
- `src/pages/Landing.tsx` (P0 DEF-01 — wrap canvas in boundary, committed 86d47c25)
- `src/components/landing/cinematic/CinematicMapCanvas.tsx` (P0 DEF-01 — WebGL2 probe, committed 86d47c25)
- `src/pages/app/MapPage.tsx` (P3 z-scale — toast→z-toast, overlay→z-controls, panel→z-drawer, collab→z-dock, crosshair→z-controls, committed)
- `src/components/map/{ViewportStatusBar,LayerAttributionBar,MassingMetricsHUD,TimeSeriesSliderHUD,ContextualSpatialActionBar,SpatialSuitabilityStudioDrawer,OsintDrawer,ParcelHoverTooltip,FeaturePopup,AddBookmarkDialog,AddLayerDialog,SaveMapDialog,MunicipalitySelector,ParcelIntelligenceDashboard,OverviewMiniMap,RadiusResultsPanel,RecentActivityPanel,SpatialDiagnosticsOverlay,StreetViewCard,ActiveVectorLayer,MapController,CadastreDataTableModal,EnvironmentalLegend,OpenDataPortalExplorerModal,DrawerShell}.tsx` (P3 z-scale — raw z-* → z-*/z-dialog/z-modal/z-toast tier utilities)
- `src/pages/app/map/{MapWorkspacePanels,MapCanvasZone}.tsx` (P3 z-scale — same migration)
- `src/pages/app/{DealsPage,FeatureVerificationPage,Map3DPage,AnnotationsPage,TasksPage,TenantSettingsPage,SavedMapsPage,ProjectDetailPage,AnalyticsPage}.tsx` (P3 z-scale — same migration)

## Held by other sessions (DO NOT TOUCH)

- All paths under `/home/mr/Desktop/capewise` (main checkout)
- Drawer modularization implementation — their design doc is resolved and pending approval; drawer ownership arbitration pending (their doc vs this mission's P2)

## Parked / overlapping branches

- `feat/map-redesign-tokens` (u1), `feat/map-redesign-ui-primitives` (u2), `feat/map-redesign-map-surface` (u3) — superseded by landed PRs #581/#583; cherry-pick source only
- `feat/map-workspace-v2` — unmerged workspace-store refactor; P3 candidate
- `feat/security-token-compliance` — ACTIVE; LPD-005 + UI states + DrawerShell; overlaps P4/P5 (this mission owns tokens+states per owner) and P2 (drawer, pending arbitration)
