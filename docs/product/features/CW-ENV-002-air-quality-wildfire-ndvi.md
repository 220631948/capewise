<!--
 * ============================================================
 * FILE: docs/product/features/CW-ENV-002-air-quality-wildfire-ndvi.md
 * PURPOSE:
 *   Spec for CW-ENV-002 (Air quality, wildfire, and NDVI risk panel).
 *   COMPLETE/PRODUCTION/P1 capability in the Environment tab. Mirrors
 *   CW-PLN-002 structure per feature-registry.md.
 *
 * RESPONSIBILITIES:
 *   - Record air quality, wildfire, and NDVI risk inputs/outputs.
 *   - Acceptance criteria for Environment tab risk panel display.
 *
 * ARCHITECTURE ROLE:
 *   Spec surface under docs/product/features/ linked from feature-registry.md.
 *   Evidence: AirQualityPanel + SolarPotentialPanel + EnvironmentalSummaryCard.
 *
 * KEY ELEMENTS:
 *   - id/title/status/delivery/priority YAML matching registry row.
 *   - Current Implementation, Evidence, Requirements, Acceptance Criteria.
 *
 * DEPENDENCIES:
 *   - feature-registry.md ENV row; src/components/env/AirQualityPanel.tsx
 *   - src/components/env/SolarPotentialPanel.tsx
 *   - src/components/map/EnvironmentalSummaryCard.tsx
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
 * ============================================================
 -->
---
id: CW-ENV-002
title: Air quality, wildfire, and NDVI risk panel
status: COMPLETE
delivery: PRODUCTION
priority: P1
recommendation: KEEP
owner: Environmental Intelligence Lead
confidence: HIGH
last_verified: 2026-09-21
---

# CW-ENV-002: Air Quality, Wildfire, and NDVI Risk Panel

## Summary

COMPLETE/PRODUCTION/P1 capability that presents air quality, wildfire, and
NDVI risk signals in the Environment tab with summary card surfacing.

## Current Implementation

- **UI**: `src/components/env/AirQualityPanel.tsx` — air quality risk panel.
- **UI**: `src/components/env/SolarPotentialPanel.tsx` — solar panel path
  co-listed in registry evidence for the environment surface.
- **Card**: `src/components/map/EnvironmentalSummaryCard.tsx` — environmental
  summary card surfacing.
- **Host**: `RightDetailDrawer` Environment tab surface.

## Evidence

- `src/components/env/AirQualityPanel.tsx` — air quality panel.
- `src/components/env/SolarPotentialPanel.tsx` — solar panel (registry
  co-evidence).
- `src/components/map/EnvironmentalSummaryCard.tsx` — environmental summary
  card.

## Current Behavior

- Environment tab surfaces air quality, wildfire, and NDVI risk signals with
  summary card presentation.

## Requirements

- Risk signals must remain data-driven from environment panel inputs.
- All geometry stays WGS84 `[lng, lat]` (EPSG:4326); `[0,0]` and out-of-range
  coordinates are rejected (AGENTS.md S2).

## Acceptance Criteria

- AC-1: Environment tab renders air quality, wildfire, and NDVI risk signals
  via the panel evidence paths.
- AC-2: Summary card surfaces without breaking drawer tab hosts.
- AC-3: Lint (`npx eslint --quiet "src/"`) and typecheck (`npx tsc --noEmit`)
  pass for the evidence paths after any edit.
