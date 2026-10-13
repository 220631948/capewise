<!--
FILE: docs/decisions/ADR-002-spatial-coordinate-contract.md
PURPOSE: Supplied CapeWise v0.2 documentation; requirements/proposals remain distinct from current evidence.
LAST-VERIFIED: 2026-10-12 (DOC-004 reconciled: body section aligned with Approved header)
CHANGE NOTES:
  - 2026-10-12 (QUEUE-SYNC-001 / DOC-004): reconciled body section heading and adoption metadata with `- **Status:** Approved` (`PRIORITIZED_ENGINEERING_BACKLOG.md:189-191`).
  - 2026-10-09: reconciled supplied v0.2 with the preserved working tree; no feature implementation or Git history changes.
-->

# ADR-002: Spatial Coordinate and Metric Computation Contract

- **Status:** Approved
- **Date drafted:** 2026-10-08
- **Date approved:** 2026-10-09
- **Owners/approval:** Principal Software Architect / WebGIS Specialist / Project Owner
- **Decided by:** Principal Software Architect, WebGIS Specialist & Project Owner (`AGENTS.md` §3, `GATE-03`)
- **Verification suites:** `scripts/spatial_validation.test.ts`, `scripts/pbi008.massing_ui.test.ts`, `scripts/pbi009.site_assembly.test.ts`

## Context

October blueprint flags mirrored-longitude/CRS correctness as a trust gate. Project summary reports EPSG:4326 longitude/latitude interchange; actual Turf/PostGIS usage and transformations are governed by `AGENTS.md` §3 and `docs/engineering/domains/spatial-and-projections.md`.

## Alternatives

| Option | Advantages | Risks |
|---|---|---|
| A. EPSG:4326 lon/lat everywhere including metric buffers | Simple transport | Invalid metric geometry in degrees; should not be accepted |
| B. WGS84 GeoJSON interchange, explicit metric operation adapters | Clear contract and testable methods | Requires method selection and golden fixtures |
| C. Persist every geometry in one projected CRS | Local processing convenience | Cross-region limits and confusing imports |

## Adopted Decision

Adopt **Option B**: enforce `EPSG:4326` (`[lng, lat]` WGS84 GeoJSON) at all API and storage interchange boundaries with strict Null-Island (`[0, 0]`) and swapped-axis rejection (`validateCoordinates` / `validateBoundingBox`), render on `EPSG:3857` (Web Mercator) in MapLibre GL JS, and use validated geodesic Turf.js metric adapters or local `EPSG:32734` (WGS 84 / UTM zone 34S) / `Lo19` (`EPSG:2048`) projections for metric distance, buffer, and area computations. Preserve source CRS metadata on ingest.

## Verification and consequences

Test actual Cape Town fixtures (`lng ∈ [18.0, 19.5]`, `lat ∈ [-34.5, -33.0]`), sign/axis swap, Null-Island rejection, overlay, holes, self-intersection and metric radii. Compare map, API and reports against the same source record. Additional conversion code is justified by avoiding incorrect but plausible output. Include invalidation of cached incorrect measurements in migration plan.
