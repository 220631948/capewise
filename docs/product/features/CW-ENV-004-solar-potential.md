<!--
 * ============================================================
 * FILE: docs/product/features/CW-ENV-004-solar-potential.md
 * PURPOSE:
 *   Spec for CW-ENV-004 (Solar potential assessment). PARTIAL/BETA/P2
 *   capability with component present and data source UNKNOWN. Mirrors
 *   CW-PLN-002 structure per feature-registry.md.
 *
 * RESPONSIBILITIES:
 *   - Record solar assessment display and sourcing gaps.
 *   - Acceptance criteria for Environment tab solar surface.
 *
 * ARCHITECTURE ROLE:
 *   Spec surface under docs/product/features/ linked from feature-registry.md.
 *   Evidence: SolarPotentialPanel component path.
 *
 * KEY ELEMENTS:
 *   - id/title/status/delivery/priority YAML matching registry row.
 *   - Current Implementation, Evidence, Requirements, Acceptance Criteria.
 *
 * DEPENDENCIES:
 *   - feature-registry.md ENV row; src/components/env/SolarPotentialPanel.tsx
 *
 * DATA FLOW:
 *   Input: registry capability text + evidence file headers.
 *   Output: audit spec (no runtime code).
 *
 * CHANGE NOTES:
 *   - Audit tone only; no new feature proposals.
 *   - Status mirrors registry exactly (PARTIAL/BETA, source UNKNOWN).
 *
 * AI AGENT NOTES:
 *   - Cite only verified repo paths; leave uncommitted per user decision.
 *   - PARTIAL reflects unknown data sourcing, not missing component.
 * ============================================================
 -->
---
id: CW-ENV-004
title: Solar potential assessment
status: PARTIAL
delivery: BETA
priority: P2
recommendation: KEEP
owner: Environmental Intelligence Lead
confidence: MEDIUM
last_verified: 2026-09-21
---

# CW-ENV-004: Solar Potential Assessment

## Summary

PARTIAL/BETA/P2 capability that presents solar potential assessment in the
Environment tab. Component exists; underlying data source remains UNKNOWN per
the capability registry audit pass.

## Current Implementation

- **UI**: `src/components/env/SolarPotentialPanel.tsx` — solar potential
  panel (component exists, data source UNKNOWN).
- **Host**: `RightDetailDrawer` Environment tab surface.

## Evidence

- `src/components/env/SolarPotentialPanel.tsx` — component exists, data
  source UNKNOWN (per registry).

## Current Behavior

- Environment tab renders a solar potential surface with incomplete sourcing;
  display is present and coverage is partial.

## Requirements

- Solar display must signal sourcing completeness and avoid presenting
  unverified generation figures as measured.
- All geometry stays WGS84 `[lng, lat]` (EPSG:4326) where applicable.

## Acceptance Criteria

- AC-1: Solar panel renders in the Environment tab host.
- AC-2: Unknown sourcing is signaled; no fabricated generation figures.
- AC-3: Lint (`npx eslint --quiet "src/"`) and typecheck (`npx tsc --noEmit`)
  pass for the evidence paths after any edit.
