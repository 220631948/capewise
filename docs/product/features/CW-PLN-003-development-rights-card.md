<!--
 * ============================================================
 * FILE: docs/product/features/CW-PLN-003-development-rights-card.md
 * PURPOSE:
 *   Spec for CW-PLN-003 (Development rights card: secondary dwelling,
 *   FAR bulk, setback lines). COMPLETE/PRODUCTION/P1 capability surfacing
 *   permitted development rights in the Planning tab. Mirrors CW-PLN-002
 *   structure per feature-registry.md.
 *
 * RESPONSIBILITIES:
 *   - Record development-rights inputs/outputs and provenance.
 *   - Acceptance criteria for rights card display and service math.
 *
 * ARCHITECTURE ROLE:
 *   Spec surface under docs/product/features/ linked from feature-registry.md.
 *   Evidence: DevelopmentRightsCard + DevelopmentRightsService planning path.
 *
 * KEY ELEMENTS:
 *   - id/title/status/delivery/priority YAML matching registry row.
 *   - Current Implementation, Evidence, Requirements, Acceptance Criteria.
 *
 * DEPENDENCIES:
 *   - feature-registry.md PLN row; src/components/planning/DevelopmentRightsCard.tsx
 *   - src/services/planning/DevelopmentRightsService.ts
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
 *   - Rate/bulk figures resolve through service layer, never hardcoded UI.
 * ============================================================
 -->
---
id: CW-PLN-003
title: Development rights card (secondary dwelling, FAR bulk, setback lines)
status: COMPLETE
delivery: PRODUCTION
priority: P1
recommendation: KEEP
owner: Urban Planning Lead
confidence: HIGH
last_verified: 2026-09-21
---

# CW-PLN-003: Development Rights Card (Secondary Dwelling, FAR Bulk, Setback Lines)

## Summary

COMPLETE/PRODUCTION/P1 capability that presents permitted development rights
(secondary dwelling eligibility, FAR bulk, setback lines) for a selected parcel
in the Planning tab. No open spec gaps recorded in the capability registry
audit pass.

## Current Implementation

- **Service**: `src/services/planning/DevelopmentRightsService.ts` — resolves
  permitted rights from base zone and parcel attributes.
- **UI**: `src/components/planning/DevelopmentRightsCard.tsx` — rights card
  rendering secondary dwelling, bulk, and setback outputs.
- **Host**: `src/components/map/drawer/PlanningTab.tsx` — drawer tab hosting
  the rights card alongside envelope and assembly surfaces.

## Evidence

- `src/components/planning/DevelopmentRightsCard.tsx` — development rights
  card component consumed by the Planning tab.
- `src/services/planning/DevelopmentRightsService.ts` — development rights
  resolution logic backing the card.
- `src/components/map/drawer/PlanningTab.tsx` — drawer tab host for the
  planning surfaces.

## Current Behavior

- Selecting a parcel with a known base zone surfaces secondary dwelling
  eligibility, FAR bulk, and setback lines in the Planning tab.
- Rights figures surface alongside the base zone card (CW-PLN-001) and
  zoning envelope massing (CW-PLN-002).

## Requirements

- Rights math must remain deterministic and zone-driven (DMS 2015 parameters).
- All geometry stays WGS84 `[lng, lat]` (EPSG:4326); `[0,0]` and out-of-range
  coordinates are rejected (AGENTS.md S2).
- Rate/bulk figures are never hardcoded in UI — resolve through the shared
  service layer only (P0 TRUST rule, AGENTS.md S5).

## Acceptance Criteria

- AC-1: Rights card renders secondary dwelling, FAR bulk, and setback lines
  for zones present in the planning services.
- AC-2: Service resolution is consumed by the card; no hardcoded bulk figures
  in UI.
- AC-3: Lint (`npx eslint --quiet "src/"`) and typecheck (`npx tsc --noEmit`)
  pass for the evidence paths after any edit.
