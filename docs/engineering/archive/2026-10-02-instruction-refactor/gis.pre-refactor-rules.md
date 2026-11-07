<!--
FILE: docs/engineering/archive/2026-10-02-instruction-refactor/gis.pre-refactor-rules.md
PURPOSE: Engineering baseline, checklist, or governance document.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

---
paths:
  - "src/services/Spatial*"
  - "src/agent-core/tools/**"
  - "src/components/map/**"
---

# GIS rules

- Interchange & DB boundary is EPSG:4326 WGS84 `[lng, lat]` (stored, transmitted, Turf-computed). Reject `[0,0]`; enforce lng `[-180, 180]`, lat `[-90, 90]`.
- EPSG:3857 is viewport-render only (MapLibre reprojects on the fly).
- Validate parcel geometries (crossings, self-intersecting rings, orphan vertices) before updates.
- Valuation math lives in `src/services/SpatialComputationService.ts`: zoning picks commercial vs residential factor; R300,000 residential exclusion; `monthly = taxable * factor / 12` + fixed service overheads. Rates via `coctFY2025()` only.
- CoCT ArcGIS (`services6.arcgis.com/nyYfO9SxHU2ChQd9`): polygon queries need esri `{"rings":[],"spatialReference":{"wkid":4326}}` + `where=1=1`, `outSR`/`inSR` 4326, ≤200 records, `f=geojson`. Property layer has NO valuation fields.
- OSM: `osm_query` ≤500 elements / ≤180s (Overpass `data=` POST, kumi mirror fallback); `osm_geocoder` limit ≤5, rejects `[0,0]`/out-of-range. Tier-1 `source:'osm'` + ODbL assertion.
