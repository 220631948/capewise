# SDD ledger — plan: /home/mr/.gemini/antigravity/brain/4bbbd3af-2b56-44ac-9104-a5b0bf7e96d0/implementation_plan.md

## Campaign: CapeWise Spatial UI Evolution & Multi-Feature SDD
- **Target Branch**: `feat/spatial-ui-evolution-sdd`
- **Current Head**: `e5e6481a7f40c81be7a3b17331e95b1b97ac3d2d`
- **Orchestrator Routine**: SDD Controller & Verification Gate
- **Created**: 2026-09-20

### Decisions & Rulings
- **Ruling 1**: Adopt Option C (Comprehensive Phased Evolution) — Milestone 1 repairs critical spatial workspace & layout collapse, Milestone 2 advances Property Intelligence and statutory evidence.
- **Ruling 2**: Adopt Option A for Workspace & Controls — Fix WorkspacePanelLayout flex collapse, dock controls into a clean perimeter toolbar, eliminate floating center popups and intrusive schema banners.
- **Ruling 3**: Adopt Option A for Right Intelligence — Unify RightDetailDrawer, UnifiedIntelligenceRail, and MarketChatPanel into a single cohesive Right Workbench with clean mode switching.
- **Ruling 4**: Execute a 5-task sequential SDD workflow on dedicated feature branch `feat/spatial-ui-evolution-sdd`.

### Task Status
- [x] Task 1: Canvas Flex-Collapse Repair & WorkspacePanelLayout Synchronization
  - SPEC COMPLIANCE: PASS
  - TASK QUALITY: PASS
  - TESTS: `test-task-1-layout.ts` (4/4 passed), `tsc --noEmit` (0 errors), `eslint` (0 errors)
  - SUMMARY: Repaired storage reclaim, synchronous pre-paint layout effect, eliminated child `display: none`, and enabled seamless 100% canvas expansion.
- [x] Task 2: Floating Control Consolidation & Canvas De-Cluttering
  - SPEC COMPLIANCE: PASS
  - TASK QUALITY: PASS
  - TESTS: `tsc --noEmit` (0 errors), `eslint` (0 errors)
  - COMMIT: 4c7e74d — Relocated similarParcelsState HUD and context toast from top-center to bottom-center
  - SUMMARY: Canvas center freed from similar-parcel HUD and success toast occlusion. Both elements now animate from bottom.
- [x] Task 3: Unified Right Intelligence Workbench Integration
  - SPEC COMPLIANCE: PASS
  - TASK QUALITY: PASS
  - TESTS: `tsc --noEmit` (0 errors), `eslint` (0 errors)
  - SUMMARY: Created MapRightRail.tsx unifying UnifiedIntelligenceRail + MarketChatPanel into a single tabbed container. MapPage.tsx wired with rightRailTab state and synced tab switching.
- [x] Task 4: Property Intelligence & Statutory Planning Dossier
  - SPEC COMPLIANCE: PASS
  - TASK QUALITY: PASS
  - TESTS: `tsc --noEmit` (0 errors), `eslint` (0 errors)
  - COMMIT: 87dc895 — ParcelStatutoryBadgeBar created and wired into RightDetailDrawer
  - SUMMARY: Compact statutory badge strip (zoning, extent m², monthly rates, FAR, max height) renders above DrawerTabBar for instant at-a-glance property intelligence without clicking tabs.
- [x] Task 5: Whole-Branch Review, Integration Regression & Quality Gate
  - SPEC COMPLIANCE: PASS
  - GATE: `npx tsc --noEmit` → exit 0, 0 errors
  - GATE: `npx eslint --quiet "src/"` → exit 0, 0 errors
  - GATE: `npm run build` → ✅ built in 5.26s (2 pre-existing import.meta warnings in firebase.ts/adminEmails.ts, not introduced by this campaign)
  - SUMMARY: All 4 SDD tasks pass full-branch quality gate. Branch `feat/spatial-ui-evolution-sdd` is clean and integration-safe.

