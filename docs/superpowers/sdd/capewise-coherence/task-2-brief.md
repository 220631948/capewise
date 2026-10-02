# Task 2 Brief — CW-SPA-004 Overlap Percent Badge (P1)

## TASK
Add Turf-based intersection percent + visual badge when user drawing overlaps active environmental/planning overlay.

## PURPOSE
Close SPA-004 PARTIAL: users clip site vs flood/biodiversity but get no % affected. Strengthens ANALYSIS->EVIDENCE.

## USER VALUE
Planner/env consultant sees "23% of site in flood plain" with overlay highlight, exportable evidence.

## SCOPE
- `src/utils/spatialFilter.ts`: add `computeOverlapPercent(siteGeoJSON, overlayGeoJSON): {percent, intersectGeom, areaSite, areaIntersect}` using Turf area/intersect, EPSG:4326 [lng,lat], guard invalid/self-intersecting rings with structured error.
- `src/components/map/intersection/IntersectionResultsPanel.tsx`: show badge (0% = "No overlap — no data vs no-risk distinguished", >0% = % + m²), empty/error/loading states, keyboard accessible, surface-*/state-* tokens.
- Wire to existing BufferAnalysisTool/draw flow with minimal prop change; FILE headers updated.

## OUT OF SCOPE
- Multi-layer batch clipping, worker offload, new map engine, OSM changes.

## FILES
- src/utils/spatialFilter.ts, src/components/map/intersection/IntersectionResultsPanel.tsx, small wiring in BufferAnalysisTool or SpatialQueryBuilder (read first, minimal diff).

## ACCEPTANCE
- [ ] Drawn polygon vs flood layer shows correct % (verify with 500m buffer fixture).
- [ ] No-overlap shows "No overlap" not 0% risk; invalid geom shows topology error + Escape cancels.
- [ ] Mobile + keyboard operable; lint/tsc pass.

## TESTS
- Unit: square-in-square 25%, disjoint 0%, invalid ring throws. E2E manual: map draw -> badge screenshot.

## RISKS
- Main-thread freeze on high-vertex polys: cap vertices (e.g. simplify or warn >5000), note worker future.

## STOP
- If overlay source unavailable, use static fixture GeoJSON and mark UNVERIFIED data, do NOT fabricate prod overlay.
