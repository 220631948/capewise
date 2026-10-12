---
description: EPSG invariants, CoCT ArcGIS contracts, and valuation-math rules for spatial code
applyTo: "src/agent-core/**,src/services/Spatial*,src/services/planning/**,src/components/map/**,src/types/spatial.ts"
---

Compressed adapter. AGENTS.md decides on conflict; no fact here may exist nowhere else upstream.

- Interchange, storage, and Turf computation are EPSG:4326 `[lng, lat]` everywhere at API, database, and JSON boundaries (AGENTS.md §3).
- EPSG:3857 is render-only (MapLibre viewport); clamp latitude to ±85.0511 when projecting to Mercator; raw range checks remain lng `[-180, 180]`, lat `[-90, 90]`.
- Reject `[0,0]` Null-Island buffer/query centers with a structured exception.
- CoCT ArcGIS polygon queries MUST pass esri geometry JSON `{"rings":[...],"spatialReference":{"wkid":4326}}`, `where=1=1`, `outSR`/`inSR`=4326, `f=geojson`, and `resultRecordCount` capped (hard cap 200); surface `pageFull` truncation.
- Erf lookups use `PRTY_NMBR`/`SG26_CODE` equality, never `LIKE`.
- Do not render dense cadastre/parcel layers below zoom 14.
- Valuation math only via `coctFY2025()` (`src/services/SpatialComputationService.ts`); never ADD new hardcoded rate factors. Pre-existing hardcoded rates are disclosed debt; use the current paths in AGENTS.md §5 and `docs/audits/IMPLEMENTATION_VERIFICATION_MATRIX.md`, rather than historical line references.
- Run geometry validation (self-intersecting rings, crossing boundaries, orphan vertices) before any parcel geometry write.

Canonical: `docs/engineering/ENGINEERING-CHECKLIST.md` §H, `docs/engineering/domains/spatial-and-projections.md`, `docs/engineering/domains/municipal-valuation.md`, AGENTS.md §3, §5.

Behaviour is governed by AGENTS.md §18 (plan before code, smallest correct change, fetch upstream before branching, subagent ownership, own the bug through verification, evidence before "done", maintain `.ai-memory`, governance markers stay out of user-reachable output). Those ten rules apply to every path in this file and are not restated here.
