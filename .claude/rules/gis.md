---
paths:
  - "src/services/Spatial*"
  - "src/agent-core/tools/**"
  - "src/components/map/**"
---

## Source of record (adapter — introduces no facts)

Upstream chain this file compresses, in precedence order:

1. `AGENTS.md` — "GIS & Projection Mandates"
2. `src/agent-core/AGENTS.md`
3. `docs/engineering/domains/spatial-and-projections.md`

AGENTS.md: adapters may compress, never extend. Any line below that is not traceable to the chain above is a defect — promote the fact upstream, then delete it here. Do not fix drift by editing this file.


# GIS rules (adapter)

- Interchange & DB boundary is EPSG:4326 WGS84 `[lng, lat]`; reject `[0,0]`; lng `[-180, 180]`, lat `[-90, 90]` (`toEPSG3857` throws on lat beyond ±85.0511 — it clamps nothing). EPSG:3857 is viewport-render only.
- ArcGIS client caps differ and are load-bearing: `arcGisQuery.ts` default 50 / hard cap 200; `cctOpenDataClient.ts` `COCT_SEARCH_RESULT_CAP=10` feeds the `pageFull` paging contract — do not raise without preserving it. Polygon queries need esri rings JSON + `where` + `f=geojson`; Property layer has NO valuation fields.
- Rates via `coctFY2025()` only; `calculateValuation` is a live legacy divergence (`LiveCompareColumn.tsx:143`, `exemptValueZar` means the rebate there).
- Validate geometries (self-intersecting rings today; crossing/orphan checks pending) before any parcel update write.

Read the gis counterpart under `.github/instructions/` plus `docs/engineering/ENGINEERING-CHECKLIST.md`, and `docs/engineering/domains/spatial-and-projections.md` / `municipal-valuation.md` before deeper changes.
Compressed adapter. AGENTS.md decides on conflict; no fact here may exist nowhere else upstream.
