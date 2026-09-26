<!--
 * ============================================================
 * FILE: docs/product/features/CW-SPA-003-geodesic-buffer.md
 * PURPOSE:
 *   Spec for CW-SPA-003 (Parametric geodesic buffer analysis).
 *   COMPLETE/PRODUCTION/P0 capability via spatialBuffer tool and buffer panel.
 *   Mirrors CW-PLN-002 structure per feature-registry.md.
 *
 * RESPONSIBILITIES:
 *   - Record geodesic buffer inputs/outputs and panel display.
 *   - Acceptance criteria for parametric buffer workflows.
 *
 * ARCHITECTURE ROLE:
 *   Spec surface under docs/product/features/ linked from feature-registry.md.
 *   Evidence: spatialBuffer tool + BufferAnalysisTool path.
 *
 * KEY ELEMENTS:
 *   - id/title/status/delivery/priority YAML matching registry row.
 *   - Current Implementation, Evidence, Requirements, Acceptance Criteria.
 *
 * DEPENDENCIES:
 *   - feature-registry.md SPA row; src/agent-core/tools/spatialBuffer.ts
 *   - src/components/map/analysis/BufferAnalysisTool.tsx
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
id: CW-SPA-003
title: Parametric geodesic buffer analysis
status: COMPLETE
delivery: PRODUCTION
priority: P0
recommendation: KEEP
owner: GIS Systems Architect
confidence: HIGH
last_verified: 2026-09-21
---

# CW-SPA-003: Parametric Geodesic Buffer Analysis

## Summary

COMPLETE/PRODUCTION/P0 capability providing parametric geodesic buffer
analysis via the agent buffer tool and MapPage buffer panel.

## Current Implementation

- **Tool**: `src/agent-core/tools/spatialBuffer.ts` — parametric geodesic
  buffer tool.
- **UI**: `src/components/map/analysis/BufferAnalysisTool.tsx` — buffer
  analysis panel surface.

## Evidence

- `src/agent-core/tools/spatialBuffer.ts` — buffer tool.
- `src/components/map/analysis/BufferAnalysisTool.tsx` — buffer analysis
  tool UI.

## Current Behavior

- MapPage buffer panel produces parametric geodesic buffers consumable by
  catchment (CW-ENV-003) and analysis workflows.

## Requirements

- Buffer math remains deterministic geodesic computation with `$step` ref
  resolution in agent loops.
- Geometry enforces EPSG:4326 `[lng, lat]` with `[0,0]` rejection.

## Acceptance Criteria

- AC-1: Buffer tool produces parametric outputs rendered by the analysis
  panel.
- AC-2: Buffer geometry enforces EPSG:4326 and `[0,0]` rejection.
- AC-3: Lint (`npx eslint --quiet "src/"`) and typecheck (`npx tsc --noEmit`)
  pass for the evidence paths after any edit.
