<!--
FILE: docs/audits/2026-11-30-dirty-tree-inventory-unslop-wave.md
PURPOSE: Snapshot of the uncommitted working tree on feat/symbology-loop-and-map-furniture before the "unslop wave 2" (/app/map) and Slice-1 symbology work. Owner decision 2026-11-30: inventory it, LEAVE IT UNCOMMITTED, never touch unrelated files.
LAST-VERIFIED: 2026-11-30 (git status --porcelain)
STATUS: VERIFIED (command output below)
AUTHORITY: VERIFIED — raw git status, grouped by path; workstream labels are INFERRED from paths, not per-file verified
-->

# Dirty-tree inventory — 2026-11-30

- **Branch:** `feat/symbology-loop-and-map-furniture`
- **HEAD:** `11885b20` "refactor(map): extract useMapChromeState from MapPage (Stage 1/commit 1)"
- **Scale:** 54 modified files (+995 / −353), 30 untracked paths
- **Owner decision:** write this inventory, leave everything uncommitted; agents must not modify files outside their assigned slice.

## Modified (tracked) — grouped by inferred workstream

| Group | Files |
|---|---|
| Agent rules/docs sync | `.claude/rules/*.md` (13 files), `.gitignore`, `AGENTS.md`, `DESIGN.md`, `docs/DOCUMENTATION_MAP.md`, `docs/PRODUCT.md`, `docs/architecture/deep-init.md`, `docs/architecture/gods-eye-view-capability-matrix.md`, `docs/audits/AUDIT-2026-11-12-LIVE-SITE.md`, `docs/competitive/competitor-feature-gaps.md`, `docs/engineering/FRONTEND_APPLICATION_INTELLIGENCE.md`, `docs/engineering/domains/git-and-ci.md`, `docs/operations/jules-sync.md`, `docs/performance/04-SEO-AUDIT.md`, `docs/product/CAPEWISE_PROJECT_DOCUMENTATION.md`, `docs/specifications/02-TECHNICAL-REQUIREMENTS.md`, `docs/specifications/evidence/01..10-*.md` |
| App source — shell/auth/tenancy | `src/App.tsx`, `src/layouts/AppLayout.tsx`, `src/lib/tenancy.ts`, `src/contexts/CompareContext.tsx`, `src/components/ui/Button.tsx`, `src/pages/app/TenantUsersPage.tsx`, `src/components/admin/TenantInviteManager.tsx` |
| App source — compare | `src/components/compare/CompareTray.tsx`, `src/components/compare/PropertyComparisonModal.tsx` |
| App source — map/planning | `src/components/map/ExportDataModal.tsx`, `src/components/map/selection/MultiParcelPortfolioSummary.tsx`, `src/components/planning/permitwise/ConsolidationYieldCard.tsx`, `src/components/planning/permitwise/RegulatoryCurrencyAlertBanner.tsx` |
| Server/scripts | `src/server/routes/suburbRoutes.ts`, `scripts/emulator-seed.mjs` |

## Untracked — grouped by inferred workstream

| Group | Paths |
|---|---|
| Specs (superpowers) | `docs/superpowers/specs/2026-11-29-spatial-intelligence-expansion-phase0-reconciliation.md`, `docs/superpowers/specs/2026-11-30-cadastral-symbology-and-map-furniture-design.md` |
| Agent tooling | `.claude/agents/`, `.claude/skills/gis-invariants-check/`, `.claude/skills/quality-gates/`, `docs/agents/`, `docs/engineering/agent-operating-contract.md`, `docs/engineering/archive/2026-11-30-instruction-compaction-recovery/` |
| Suburb headroom feature | `scripts/build-suburb-headroom.ts`, `scripts/build-suburb-headroom.test.ts`, `scripts/suburb-headroom-endpoint.test.ts`, `src/lib/suburb-headroom-store.ts`, `src/components/map/drawer/HeadroomTab.tsx`, `src/components/suburb/SuburbAcknowledgementGate.tsx` |
| Acquisition intelligence page | `src/pages/app/AcquisitionIntelligencePage.tsx`, `src/components/acquisition/__tests__/` |
| Provenance/reporting | `src/components/map/drawer/ProvenanceFooter.tsx`, `docs/competitive/2026-11-10-stage-b-feature-expansion-proposal.md`, `docs/competitive/reviews/` |
| Misc/QA/memory | `.learning/`, `capture/`, `craft.json`, `feed.json`, `inbox/`, `investigation.cany/`, `scripts/build-output/`, `scripts/qa/verify-main-landmark-contract.test.mjs`, `src/components/map/RecentActivityUtils.ts`, `src/pages/__tests__/LegalDataPage.unit.test.ts`, `usage.json` |

## Note for agents

The committed unslop passes 1–8 (commits `30fcf061`…`744d28f1`) are NOT in this list — they are already committed. This dirty tree is separate in-flight work. Do not stage, commit, stash, or revert any of it.
