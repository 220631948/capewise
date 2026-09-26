<!--
 * ============================================================
 * FILE: docs/product/features/CW-PLN-004-heritage-overlay.md
 * PURPOSE:
 *   Spec for CW-PLN-004 (Heritage overlay detection and boundary display).
 *   PARTIAL/BETA/P1 capability detecting heritage overlays and displaying
 *   boundaries in the Planning tab. Mirrors CW-PLN-002 structure per
 *   feature-registry.md.
 *
 * RESPONSIBILITIES:
 *   - Record heritage overlay inputs/outputs and boundary display.
 *   - Acceptance criteria for overlay detection and map display.
 *
 * ARCHITECTURE ROLE:
 *   Spec surface under docs/product/features/ linked from feature-registry.md.
 *   Evidence: HeritageService + coctHeritageBoundaries data path.
 *
 * KEY ELEMENTS:
 *   - id/title/status/delivery/priority YAML matching registry row.
 *   - Current Implementation, Evidence, Requirements, Acceptance Criteria.
 *
 * DEPENDENCIES:
 *   - feature-registry.md PLN row; src/services/planning/HeritageService.ts
 *   - src/data/coctHeritageBoundaries.ts
 *
 * DATA FLOW:
 *   Input: registry capability text + evidence file headers.
 *   Output: audit spec (no runtime code).
 *
 * CHANGE NOTES:
 *   - Audit tone only; no new feature proposals.
 *   - Status mirrors registry exactly (PARTIAL/BETA).
 *
 * AI AGENT NOTES:
 *   - Cite only verified repo paths; leave uncommitted per user decision.
 *   - PARTIAL reflects incomplete boundary coverage or display gaps.
 * ============================================================
 -->
---
id: CW-PLN-004
title: Heritage overlay detection and boundary display
status: PARTIAL
delivery: BETA
priority: P1
recommendation: KEEP
owner: Urban Planning Lead
confidence: MEDIUM
last_verified: 2026-09-21
---

# CW-PLN-004: Heritage Overlay Detection and Boundary Display

## Summary

PARTIAL/BETA/P1 capability that detects heritage overlays for a selected parcel
and displays applicable boundaries in the Planning tab. Boundary coverage and
display completeness remain partial per the capability registry audit pass.

## Current Implementation

- **Service**: `src/services/planning/HeritageService.ts` — heritage overlay
  detection logic.
- **Data**: `src/data/coctHeritageBoundaries.ts` — CoCT heritage boundary
  dataset consumed by detection.
- **Host**: `src/components/map/drawer/PlanningTab.tsx` — drawer tab hosting
  the heritage surface alongside envelope and rights surfaces.

## Evidence

- `src/services/planning/HeritageService.ts` — heritage overlay detection
  service.
- `src/data/coctHeritageBoundaries.ts` — heritage boundary data.
- `src/components/map/drawer/PlanningTab.tsx` — drawer tab host for the
  planning surfaces.

## Current Behavior

- Selecting a parcel with heritage overlay applicability surfaces detection
  status and boundary display in the Planning tab.
- Coverage is partial; boundary dataset and display completeness gaps remain.

## Requirements

- Overlay detection must remain deterministic and data-driven from the
  heritage boundary dataset.
- All geometry stays WGS84 `[lng, lat]` (EPSG:4326); `[0,0]` and out-of-range
  coordinates are rejected (AGENTS.md S2).
- Overlay figures are never hardcoded in UI — resolve through the shared
  service and data layer only.

## Acceptance Criteria

- AC-1: Heritage detection resolves overlay status from the boundary dataset
  for parcels in scope.
- AC-2: Boundary display renders in the Planning tab host without breaking
  envelope and rights surfaces.
- AC-3: Lint (`npx eslint --quiet "src/"`) and typecheck (`npx tsc --noEmit`)
  pass for the evidence paths after any edit.
