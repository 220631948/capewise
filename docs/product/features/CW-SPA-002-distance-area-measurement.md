<!--
 * ============================================================
 * FILE: docs/product/features/CW-SPA-002-distance-area-measurement.md
 * PURPOSE:
 *   Spec for CW-SPA-002 (Distance and area measurement). COMPLETE/PRODUCTION/P1
 *   capability via Turf measurement wrappers in SpatialComputationService.
 *   Mirrors CW-PLN-002 structure per feature-registry.md.
 *
 * RESPONSIBILITIES:
 *   - Record measurement inputs/outputs and pill trigger.
 *   - Acceptance criteria for distance and area outputs.
 *
 * ARCHITECTURE ROLE:
 *   Spec surface under docs/product/features/ linked from feature-registry.md.
 *   Evidence: SpatialComputationService measurement path.
 *
 * KEY ELEMENTS:
 *   - id/title/status/delivery/priority YAML matching registry row.
 *   - Current Implementation, Evidence, Requirements, Acceptance Criteria.
 *
 * DEPENDENCIES:
 *   - feature-registry.md SPA row; src/services/SpatialComputationService.ts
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
id: CW-SPA-002
title: Distance and area measurement
status: COMPLETE
delivery: PRODUCTION
priority: P1
recommendation: KEEP
owner: GIS Systems Architect
confidence: HIGH
last_verified: 2026-09-21
---

# CW-SPA-002: Distance and Area Measurement

## Summary

COMPLETE/PRODUCTION/P1 capability providing distance and area measurement via
Turf measurement wrappers, triggered from the MapPage SpatialActionPill.

## Current Implementation

- **Service**: `src/services/SpatialComputationService.ts` — Turf measurement
  wrappers for distance and area.
- **Trigger**: MapPage SpatialActionPill measurement action.

## Evidence

- `src/services/SpatialComputationService.ts` — Turf measurement wrappers.

## Current Behavior

- SpatialActionPill measurement trigger produces distance and area outputs
  via the shared computation service.

## Requirements

- Measurements remain deterministic Turf geodesic computations in EPSG:4326.
- Coordinates enforce `[0,0]` rejection and lng/lat ranges (AGENTS.md S2).

## Acceptance Criteria

- AC-1: Distance and area outputs resolve via the service measurement
  wrappers.
- AC-2: Pill trigger routes to the measurement workflow.
- AC-3: Lint (`npx eslint --quiet "src/"`) and typecheck (`npx tsc --noEmit`)
  pass for the evidence paths after any edit.
