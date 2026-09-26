<!--
 * ============================================================
 * FILE: docs/product/features/CW-MAP-006-saved-views-presets.md
 * PURPOSE:
 *   Spec for CW-MAP-006 (Saved map views and basemap presets).
 *   PARTIAL/PRODUCTION/P2 capability hosting /app/saved-maps with
 *   userPreferences persistence. Mirrors CW-PLN-002 structure per
 *   feature-registry.md.
 *
 * RESPONSIBILITIES:
 *   - Record saved views and basemap preset inputs/outputs.
 *   - Acceptance criteria for saved-maps page and persistence.
 *
 * ARCHITECTURE ROLE:
 *   Spec surface under docs/product/features/ linked from feature-registry.md.
 *   Evidence: SavedMapsPage + userPreferences persistence path.
 *
 * KEY ELEMENTS:
 *   - id/title/status/delivery/priority YAML matching registry row.
 *   - Current Implementation, Evidence, Requirements, Acceptance Criteria.
 *
 * DEPENDENCIES:
 *   - feature-registry.md MAP row; src/pages/app/SavedMapsPage.tsx
 *   - src/hooks/useMapSessionPersistence.ts; userPreferences Firestore
 *
 * DATA FLOW:
 *   Input: registry capability text + evidence file headers.
 *   Output: audit spec (no runtime code).
 *
 * CHANGE NOTES:
 *   - Audit tone only; no new feature proposals.
 *   - Status mirrors registry exactly.
 *
 * AI AGENT NOTES:
 *   - Cite only verified repo paths; leave uncommitted per user decision.
 *   - Viewport pushes debounce 2000ms+ per user preference conventions.
 * ============================================================
 -->
---
id: CW-MAP-006
title: Saved map views and basemap presets
status: PARTIAL
delivery: PRODUCTION
priority: P2
recommendation: KEEP
owner: Frontend UI Lead
confidence: MEDIUM
last_verified: 2026-09-21
---

# CW-MAP-006: Saved Map Views and Basemap Presets

## Summary

PARTIAL/PRODUCTION/P2 capability providing saved map views and basemap presets
at `/app/saved-maps` with Firestore `userPreferences` persistence. Coverage
remains partial per the capability registry audit pass.

## Current Implementation

- **Page**: `src/pages/app/SavedMapsPage.tsx` — `/app/saved-maps` surface.
- **Persistence**: Firestore `userPreferences` with session persistence via
  `src/hooks/useMapSessionPersistence.ts`.

## Evidence

- `src/pages/app/SavedMapsPage.tsx` — saved maps page.
- `src/hooks/useMapSessionPersistence.ts` — map session persistence hook
  (userPreferences Firestore path).

## Current Behavior

- `/app/saved-maps` surfaces saved views and basemap presets persisted to
  user preferences.

## Requirements

- View state persists as `viewState` (latitude, longitude, zoom, pitch,
  bearing) with `mapTheme`, `baseMap`, `defaultViews`, and `opacities`.
- Viewport pushes debounce by `2000ms+` (AGENTS.md S4).

## Acceptance Criteria

- AC-1: Saved-maps page renders persisted views and basemap presets.
- AC-2: Persistence resolves through the userPreferences Firestore path.
- AC-3: Lint (`npx eslint --quiet "src/"`) and typecheck (`npx tsc --noEmit`)
  pass for the evidence paths after any edit.
