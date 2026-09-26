<!--
 * ============================================================
 * FILE: docs/product/features/CW-PLN-002-zoning-envelope.md
 * PURPOSE:
 *   Spec for CW-PLN-002 (Zoning envelope: FAR, coverage, height, setbacks).
 *   COMPLETE/PRODUCTION/P0 capability against DMS 2015 bulk rules and MapLibre
 *   3D extrusion. Mirrors CW-PLN-001 structure per feature-registry.md.
 *
 * RESPONSIBILITIES:
 *   - Record statutory bulk envelope inputs/outputs and Provenance.
 *   - Acceptance criteria for envelope geometry and massing display.
 *
 * ARCHITECTURE ROLE:
 *   Spec surface under docs/product/features/ linked from feature-registry.md.
 *   Evidence: ZoningEnvelopeMassingService + PlanningTab drawer path.
 *
 * KEY ELEMENTS:
 *   - id/title/status/delivery/priority YAML matching registry row.
 *   - Current Implementation, Evidence, Requirements, Acceptance Criteria.
 *
 * DEPENDENCIES:
 *   - feature-registry.md PLN row; src/services/ZoningEnvelopeMassingService.ts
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
 *   - Cite only verified repo paths; chunk writes 15-20 lines.
 *   - Leave uncommitted per user decision.
 * ============================================================
 -->
---
id: CW-PLN-002
title: Zoning envelope (FAR, coverage, height, setbacks)
status: COMPLETE
delivery: PRODUCTION
priority: P0
recommendation: KEEP
owner: Urban Planning Lead
confidence: HIGH
last_verified: 2026-09-21
---

# CW-PLN-002: Zoning Envelope (FAR, Coverage, Height, Setbacks)

## Summary

COMPLETE/PRODUCTION/P0 capability that computes a statutory bulk envelope
(FAR, coverage, height, setbacks) for a selected parcel from DMS 2015
zoning parameters and presents the result as a MapLibre fill-extrusion
massing layer plus a drawer card. No open spec gaps recorded in the
capability registry audit pass.

## Current Implementation

- **Service**: `src/services/ZoningEnvelopeMassingService.ts` — pure TS
  bulk calculation from `DmsBaseZoneParams` to `StatutoryBulkEnvelope`.
- **UI**: `src/components/map/drawer/PlanningTab.tsx` hosts the massing
  card alongside the parcel planning and site-assembly surfaces.
- **Layer**: MapLibre fill-extrusion `#0e98d9` at 0.45 opacity driven by
  `createZoningEnvelopeFeature` output (EPSG:4326; `[0,0]` rejected).

## Evidence

- `src/services/ZoningEnvelopeMassingService.ts` — exports
  `DmsBaseZoneParams`, `StatutoryBulkEnvelope`, `ZoningEnvelopeFeature`,
  `DMS_ZONING_DATABASE`, `getDmsZoningParams`, `calculateStatutoryBulk`,
  `createZoningEnvelopeFeature`. GFA = parcelArea × floorFactor with the
  SR1 1500m² cap; coordinates constrained to EPSG:4326 with Null-Island
  `[0,0]` rejection. Consumers: `src/pages/app/MapPage.tsx`,
  `src/components/map/drawer/RightDetailDrawer.tsx`.
- `src/components/map/drawer/PlanningTab.tsx` — `PlanningTab` FC (drawer
  tab host) rendering the massing card; props `DrawerTabComponentProps`;
  deps `@/lib/utils` (cn) and lucide-react icons.
- `src/types/spatial.ts` — shared spatial/valuation contracts consumed by
  the envelope path (canonical spatial types per AGENTS.md §6).

## Current Behavior

- Selecting a parcel with a known base zone resolves DMS 2015 parameters
  and produces FAR/coverage/height/setback outputs via
  `calculateStatutoryBulk`.
- A 3D massing extrusion is drawn on the MapLibre map under the standard
  design-system color (`#0e98d9`) with stable opacity.
- Bulk figures surface in the planning drawer alongside the base zone
  card (CW-PLN-001) and development-rights card (CW-PLN-003).

## Requirements

- Envelope math must remain pure and deterministic (hermetic TS; no
  network side effects).
- All geometry stays WGS84 `[lng, lat]` (EPSG:4326); `[0,0]` and
  out-of-range coordinates are rejected (AGENTS.md §2).
- Rate/bulk figures are never hardcoded in UI — resolve through the
  shared service layer only (P0 TRUST rule, AGENTS.md §5).

## Acceptance Criteria

- AC-1: `calculateStatutoryBulk` returns FAR, coverage, height and
  setback fields for every zone present in `DMS_ZONING_DATABASE`.
- AC-2: SR1 GFA respects the 1500m² cap documented in the service.
- AC-3: Envelope feature coordinates reject `[0,0]` and values outside
  lng `[-180, 180]` / lat `[-90, 90]` with structured errors.
- AC-4: Massing layer renders without `beforeId` positioning during
  basemap resets (flicker guard, AGENTS.md §2).
- AC-5: Lint (`npx eslint --quiet "src/"`) and typecheck
  (`npx tsc --noEmit`) pass for the evidence paths after any edit.
