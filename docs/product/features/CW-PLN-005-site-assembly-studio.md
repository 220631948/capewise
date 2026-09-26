<!--
 * ============================================================
 * FILE: docs/product/features/CW-PLN-005-site-assembly-studio.md
 * PURPOSE:
 *   Spec for CW-PLN-005 (Site Assembly Studio: multi-parcel consolidation).
 *   PARTIAL/EXPERIMENTAL/P2 capability for multi-parcel site assembly in the
 *   Assembly tab. Mirrors CW-PLN-002 structure per feature-registry.md.
 *
 * RESPONSIBILITIES:
 *   - Record site assembly inputs/outputs and consolidation display.
 *   - Acceptance criteria for lazy Assembly tab surface.
 *
 * ARCHITECTURE ROLE:
 *   Spec surface under docs/product/features/ linked from feature-registry.md.
 *   Evidence: PlanningTab lazy SiteAssemblyStudio assembly path.
 *
 * KEY ELEMENTS:
 *   - id/title/status/delivery/priority YAML matching registry row.
 *   - Current Implementation, Evidence, Requirements, Acceptance Criteria.
 *
 * DEPENDENCIES:
 *   - feature-registry.md PLN row; src/components/map/drawer/PlanningTab.tsx
 *
 * DATA FLOW:
 *   Input: registry capability text + evidence file headers.
 *   Output: audit spec (no runtime code).
 *
 * CHANGE NOTES:
 *   - Audit tone only; no new feature proposals.
 *   - Status mirrors registry exactly (PARTIAL/EXPERIMENTAL).
 *
 * AI AGENT NOTES:
 *   - Cite only verified repo paths; leave uncommitted per user decision.
 *   - EXPERIMENTAL reflects early consolidation workflow maturity.
 * ============================================================
 -->
---
id: CW-PLN-005
title: Site Assembly Studio (multi-parcel consolidation)
status: PARTIAL
delivery: EXPERIMENTAL
priority: P2
recommendation: KEEP
owner: Urban Planning Lead
confidence: MEDIUM
last_verified: 2026-09-21
---

# CW-PLN-005: Site Assembly Studio (Multi-Parcel Consolidation)

## Summary

PARTIAL/EXPERIMENTAL/P2 capability that supports multi-parcel site assembly
and consolidation workflows in the lazy-loaded Assembly tab. Maturity remains
experimental per the capability registry audit pass.

## Current Implementation

- **Host**: `src/components/map/drawer/PlanningTab.tsx` — drawer tab hosting
  the lazy-loaded SiteAssemblyStudio surface.
- **Surface**: SiteAssemblyStudio — multi-parcel consolidation workflow
  (lazy import path under the Assembly tab).

## Evidence

- `src/components/map/drawer/PlanningTab.tsx` — drawer tab host with lazy
  SiteAssemblyStudio assembly surface.

## Current Behavior

- Multi-parcel consolidation workflow is available via the Assembly tab as a
  lazily loaded studio surface.
- Workflow maturity is experimental; consolidation completeness gaps remain.

## Requirements

- Assembly workflow must remain parcel-driven and deterministic from selected
  parcel inputs.
- All geometry stays WGS84 `[lng, lat]` (EPSG:4326); `[0,0]` and out-of-range
  coordinates are rejected (AGENTS.md S2).
- Consolidation figures are never hardcoded in UI — resolve through the shared
  service layer only.

## Acceptance Criteria

- AC-1: Assembly tab lazy-loads the SiteAssemblyStudio surface without
  breaking Planning tab envelope and rights surfaces.
- AC-2: Multi-parcel inputs resolve to a consolidation display in the studio
  surface.
- AC-3: Lint (`npx eslint --quiet "src/"`) and typecheck (`npx tsc --noEmit`)
  pass for the evidence paths after any edit.
