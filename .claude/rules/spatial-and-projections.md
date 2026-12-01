---
description: EPSG invariants for CapeWise spatial interchange, rendering, and topology safety
paths:
  - "src/agent-core/**"
  - "src/services/Spatial*"
  - "src/services/planning/**"
  - "src/services/geospatialProviders/**"
  - "src/source_connectors/cctOpenDataClient.ts"
  - "src/utils/geo*.ts"
  - "server.ts"
---

## Source of record (adapter — introduces no facts)

Upstream chain this file compresses, in precedence order:

1. `AGENTS.md` — "GIS & Projection Mandates"
2. `docs/engineering/domains/spatial-and-projections.md`

AGENTS.md: adapters may compress, never extend. Any line below that is not traceable to the chain above is a defect — promote the fact upstream, then delete it here. Do not fix drift by editing this file.


# Spatial Invariants (adapter)

- All storage/API/Turf data is WGS84 `[lon, lat]`; reject `[0,0]`; lng `[-180,180]`. `toEPSG3857` throws beyond `[-85.0511, 85.0511]` and clamps nothing (`src/services/SpatialComputationService.ts:484-487`); `calculateBuffer` allows full `[-90, 90]`.
- CoCT polygon queries need esri JSON geometry with `spatialReference.wkid:4326` and always a `where` clause (`1=1`); raw GeoJSON returns HTTP 400. Erf lookups use `PRTY_NMBR`/`SG26_CODE` equality, never `LIKE`; zoning join key is `SL_LAND_PRCL_KEY`.
- Property layer has NO valuation fields — never add `VALUATION`/`MARKET_VALUATION` to `outFields`; use `coctFY2025()`.
- The two ArcGIS clients enforce different caps (50/200 vs `COCT_SEARCH_RESULT_CAP=10` powering `pageFull` paging); run `SpatialComputationService.validateGeometry` before any parcel geometry write.

Read `docs/engineering/domains/spatial-and-projections.md` before editing these paths.
Compressed adapter. AGENTS.md decides on conflict; no fact here may exist nowhere else upstream.
