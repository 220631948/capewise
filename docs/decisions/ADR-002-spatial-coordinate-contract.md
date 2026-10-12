<!--
FILE: docs/decisions/ADR-002-spatial-coordinate-contract.md
PURPOSE: Supplied CapeWise v0.2 documentation; requirements/proposals remain distinct from current evidence.
LAST-VERIFIED: 2026-10-09 (repository source inspection; runtime limits recorded below)
CHANGE NOTES: 2026-10-09: reconciled supplied v0.2 with the preserved working tree; no feature implementation or Git history changes.
-->

# ADR-002: Spatial Coordinate and Metric Computation Contract

- **Status:** Approved
- **Date drafted:** 2026-10-08
- **Date approved:** 2026-10-09
- **Owners/approval:** Principal Software Architect / WebGIS Specialist / Project Owner

## Context

October blueprint flags mirrored-longitude/CRS correctness as a trust gate. Project summary reports EPSG:4326 longitude/latitude interchange; actual Turf/PostGIS usage and transformations need repository verification.

## Alternatives

| Option | Advantages | Risks |
|---|---|---|
| A. EPSG:4326 lon/lat everywhere including metric buffers | Simple transport | Invalid metric geometry in degrees; should not be accepted |
| B. WGS84 GeoJSON interchange, explicit metric operation adapters | Clear contract and testable methods | Requires method selection and golden fixtures |
| C. Persist every geometry in one projected CRS | Local processing convenience | Cross-region limits and confusing imports |

## Proposed direction

Prefer B: validate lon/lat geometry for API, use validated geodesic or appropriate local metric CRS for distance/area. Do not pick a projected CRS until the operations and extent constraints are known. Preserve source CRS metadata on ingest.

## Verification and consequences

Test actual Cape Town fixtures, sign/axis swap, Null-Island, overlay, holes, self-intersection and metric radii. Compare map, API and reports against the same source record. Additional conversion code is justified by avoiding incorrect but plausible output. Include invalidation of cached incorrect measurements in migration plan.
