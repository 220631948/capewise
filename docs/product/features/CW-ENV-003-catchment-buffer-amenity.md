<!--
 * ============================================================
 * FILE: docs/product/features/CW-ENV-003-catchment-buffer-amenity.md
 * PURPOSE:
 *   Spec for CW-ENV-003 (500m catchment buffer + amenity scanner).
 *   COMPLETE/PRODUCTION/P0 capability triggering buffer analysis from MapPage
 *   and Environment tab. Mirrors CW-PLN-002 structure per feature-registry.md.
 *
 * RESPONSIBILITIES:
 *   - Record catchment buffer inputs/outputs and amenity scan display.
 *   - Acceptance criteria for buffer tool and tab trigger.
 *
 * ARCHITECTURE ROLE:
 *   Spec surface under docs/product/features/ linked from feature-registry.md.
 *   Evidence: spatialBuffer tool + buffer components + EnvironmentTab.
 *
 * KEY ELEMENTS:
 *   - id/title/status/delivery/priority YAML matching registry row.
 *   - Current Implementation, Evidence, Requirements, Acceptance Criteria.
 *
 * DEPENDENCIES:
 *   - feature-registry.md ENV row; src/agent-core/tools/spatialBuffer.ts
 *   - src/components/map/buffer/; src/components/map/drawer/EnvironmentTab.tsx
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
 *   - Buffer geometry enforces EPSG:4326 with Null-Island rejection.
 * ============================================================
 -->
---
id: CW-ENV-003
title: 500m catchment buffer + amenity scanner
status: COMPLETE
delivery: PRODUCTION
priority: P0
recommendation: KEEP
owner: Environmental Intelligence Lead
confidence: HIGH
last_verified: 2026-09-21
---

# CW-ENV-003: 500m Catchment Buffer + Amenity Scanner

## Summary

COMPLETE/PRODUCTION/P0 capability that runs 500m catchment buffer analysis
with amenity scanning, triggered from the MapPage buffer tool and Environment
tab.

## Current Implementation

- **Tool**: `src/agent-core/tools/spatialBuffer.ts` — parametric geodesic
  buffer analysis tool.
- **UI**: `src/components/map/buffer/` — buffer tool surfaces
  (ParametricBufferPanel, ParametricBufferLayers).
- **Host**: `src/components/map/drawer/EnvironmentTab.tsx` — Environment tab
  trigger surface.

## Evidence

- `src/agent-core/tools/spatialBuffer.ts` — spatial buffer tool.
- `src/components/map/buffer/` — buffer panel and layer components.
- `src/components/map/drawer/EnvironmentTab.tsx` — Environment tab trigger.

## Current Behavior

- MapPage buffer tool and Environment tab trigger produce 500m catchment
  buffers with amenity scan outputs.

## Requirements

- Buffer math must remain deterministic geodesic computation (Turf.js path).
- All geometry stays WGS84 `[lng, lat]` (EPSG:4326); `[0,0]` and out-of-range
  coordinates are rejected (AGENTS.md S2).

## Acceptance Criteria

- AC-1: Buffer tool produces 500m catchment outputs consumable by the
  Environment tab trigger.
- AC-2: Amenity scan surfaces alongside buffer geometry.
- AC-3: Lint (`npx eslint --quiet "src/"`) and typecheck (`npx tsc --noEmit`)
  pass for the evidence paths after any edit.
