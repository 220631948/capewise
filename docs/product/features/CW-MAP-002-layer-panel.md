<!--
 * ============================================================
 * FILE: docs/product/features/CW-MAP-002-layer-panel.md
 * PURPOSE:
 *   Spec for CW-MAP-002 (Layer panel: categories, visibility, opacity,
 *   legend). COMPLETE/PRODUCTION/P0 capability for layer management.
 *   Mirrors CW-PLN-002 structure per feature-registry.md.
 *
 * RESPONSIBILITIES:
 *   - Record layer panel inputs/outputs and registry-driven display.
 *   - Acceptance criteria for visibility, opacity, and legend.
 *
 * ARCHITECTURE ROLE:
 *   Spec surface under docs/product/features/ linked from feature-registry.md.
 *   Evidence: LayerPanel + mapLayerRegistry path.
 *
 * KEY ELEMENTS:
 *   - id/title/status/delivery/priority YAML matching registry row.
 *   - Current Implementation, Evidence, Requirements, Acceptance Criteria.
 *
 * DEPENDENCIES:
 *   - feature-registry.md MAP row; src/components/map/LayerPanel.tsx
 *   - src/registry/mapLayerRegistry.ts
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
id: CW-MAP-002
title: Layer panel (categories, visibility, opacity, legend)
status: COMPLETE
delivery: PRODUCTION
priority: P0
recommendation: KEEP
owner: Frontend UI Lead
confidence: HIGH
last_verified: 2026-09-21
---

# CW-MAP-002: Layer Panel (Categories, Visibility, Opacity, Legend)

## Summary

COMPLETE/PRODUCTION/P0 capability providing layer category management with
visibility toggles, opacity controls, and legend display via the LayerPanel
registry path.

## Current Implementation

- **UI**: `src/components/map/LayerPanel.tsx` — layer panel with categories,
  visibility, opacity, and legend.
- **Registry**: `src/registry/mapLayerRegistry.ts` — map layer registry
  backing panel definitions.

## Evidence

- `src/components/map/LayerPanel.tsx` — layer panel component.
- `src/registry/mapLayerRegistry.ts` — layer registry.

## Current Behavior

- MapPage LayerPanel surfaces layer categories with visibility, opacity, and
  legend controls driven by the registry.

## Requirements

- Layer definitions resolve through the registry; no hardcoded layer lists
  in panel UI.
- Opacity and visibility state persist per map preferences conventions.

## Acceptance Criteria

- AC-1: Panel renders categories with visibility, opacity, and legend via
  registry inputs.
- AC-2: Registry remains the single layer definition source for the panel.
- AC-3: Lint (`npx eslint --quiet "src/"`) and typecheck (`npx tsc --noEmit`)
  pass for the evidence paths after any edit.
