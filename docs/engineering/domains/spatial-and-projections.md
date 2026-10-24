<!--
FILE: docs/engineering/domains/spatial-and-projections.md
PURPOSE: Canonical EPSG interchange/render invariants, CoCT ArcGIS REST contracts, and topology
  gate for CapeWise. Upstream truth for the spatial-and-projections path domain (AGENTS.md §3).
CANONICAL-FOR: src/agent-core/**, src/services/Spatial*, src/services/planning/**,
  src/services/geospatialProviders/**, src/source_connectors/cctOpenDataClient.ts,
  src/utils/geo*.ts, server.ts
LAST-VERIFIED: 2026-10-14
CHANGE NOTES: - 2026-10-02: promoted from .claude/rules/spatial-and-projections.md during instruction-system refactor; fact corrections applied
  - 2026-10-02: added dense-layer zoom-14 render gate (was orphaned in .github/instructions adapter only)
  - 2026-10-14: AUDIT-2026-10 corrected the toEPSG3857 latitude-bound wording (throws/rejects, not clamps) against SpatialComputationService.ts:380–382 at revision 5eab8fc
-->

# Spatial Invariants (CapeWise)

Two projection regimes. Never mix them. Domain spec lives in AGENTS.md §3; this document is the
canonical detail layer.

## EPSG:4326 — interchange and database boundary

Everything stored, transmitted, or computed is WGS84 `[longitude, latitude]`.

- Stored in Firestore collections.
- Passed through JSON endpoints, the Express proxy, and `server.ts` routes.
- Used for Turf.js buffers, intersections, and area or distance calculations.

Mandatory guardrails:

1. **Null-Island rejection.** A buffer or analytic calculation centred precisely on
   `[0, 0]` is a bug, not a location. Never clamp or coerce it into a valid result.
   Coverage is **partial and path-specific**: `calculateBuffer` and
   `DatasetAdapterService.validateCoordinates` reject it, and
   `DatasetAdapterService` throws `[Spatial Invariant Violation] Null Island [0,0]`.
   `SpatialComputationService.calculateBuffer` raises a plain `Error`, not a structured
   exception. When you add a new spatial entry point, add the guard; when you harden an
   existing one, normalise the error type rather than assuming uniformity.
2. **Range validation.** Longitude must satisfy `[-180, 180]`. Latitude bounds differ by
   path and the difference is intentional: `calculateBuffer` allows the full
   `[-90, 90]`, while `toEPSG3857` **rejects (throws on)** values outside
   `[-85.0511, 85.0511]` — it clamps nothing — because Web Mercator is undefined beyond
   that (`SpatialComputationService.ts:380–382`, corrected by AUDIT-2026-10 on 2026-10-14;
   earlier prose said "clamps"). Do not widen `toEPSG3857` to `[-90, 90]` — the
   `Math.log(Math.tan(...))` term diverges there.
3. **Axis order.** GeoJSON requires `[lon, lat]`. Inverting to `[lat, lon]` silently
   relocates every Cape Town parcel into the ocean and raises nothing.
4. **Unresolvable anchors must not be silently coerced.** `rankComparables` falls back to
   the default Cape Town centroid `(18.4241, -33.9249)` when anchor geometry cannot be
   resolved. Any caller whose ranking depends on the true anchor must pre-validate it.

### ArcGIS REST contract

- Both layers are under `services6.arcgis.com/nyYfO9SxHU2ChQd9`. See
  `COCT_FEATURE_ENDPOINTS` in `src/agent-core/tools/arcGisQuery.ts` for the canonical URLs
  rather than hand-assembling service paths.
- Polygon queries require `geometry` as esri JSON carrying
  `spatialReference: { wkid: 4326 }`. Raw GeoJSON returns HTTP 400 with
  `'geometry' parameter is invalid`.
- Always pass a `where` clause. Omitting it returns "No where clause specified." `1=1` is
  emitted by both clients; `cctOpenDataClient.ts` composes `1=1 AND (...)` for searches.
- `outSR` and `inSR` are 4326. Request `f=geojson`.
- The join key to the zoning layer is `SL_LAND_PRCL_KEY`, not `SG26_CODE`.
- ERF number is `PRTY_NMBR`.

### Two ArcGIS clients, different caps

`src/agent-core/tools/arcGisQuery.ts` and `src/source_connectors/cctOpenDataClient.ts` both
call the same CoCT FeatureServers but enforce different limits:

- `arcGisQuery.ts`: `resultRecordCount` defaults to 50, hard-capped at 200.
- `cctOpenDataClient.ts`: `COCT_SEARCH_RESULT_CAP` is 10, deliberately, so that
  `pageFull` (`features.length >= COCT_SEARCH_RESULT_CAP`) can signal a truncated page
  that needs paging. Do not raise it without preserving that paging contract.

`COCT_LIVE_OUT_FIELDS` in `cctOpenDataClient.ts` is the single authority for parcel
`outFields`; anything off that list is rejected by the server.

Erf lookups use `PRTY_NMBR` or `SG26_CODE` **equality**, never `LIKE`. `LIKE '102%'`
matches `102`, `1020`, `1021`… — a prefix match on numeric keys is a silent
false-positive generator. A bare `PRTY_NMBR='1029'` matches 48 parcels city-wide, so
pair the Erf with a locality or use the authoritative count endpoint rather than
assuming a hit is unique.

### Real fields on the Property layer

`OBJECTID, SG26_CODE, SL_LAND_PRCL_KEY, ADR_NO, ADR_NO_SFX, STR_NAME, LU_STR_NAME_TYPE,
OFC_SBRB_NAME, ALT_NAME, WARD_NAME, LU_LGL_STS_DSCR, PRTY_NMBR, ZONING, SUB_CNCL_NMBR,
Shape__Area, Shape__Length`.

Zoning layer fields: `OBJECTID, SL_LAND_PRCL_KEY, SG26_CODE, LU_IZNG_CD_KEY,
INT_ZONE_VALUE, INT_ZONE_CODE, INT_ZONE_DESC, LU_LGL_STS_KEY, Shape__Area, Shape__Length`.

Do **not** add `VALUATION` or `MARKET_VALUATION` to `outFields`. Statutory and market
valuations come from the municipal valuation roll via `coctFY2025()`. See
`docs/engineering/domains/municipal-valuation.md`.

## EPSG:3857 — visual viewport render boundary

MapLibre GL and the base canvas are Spherical Mercator natively. Reprojection of GeoJSON
features happens on the fly inside the renderer. Never store 3857 and never hand 3857
coordinates to an API.

Basemap layering: mount raster tiles underneath vector overlay definitions. Avoid
relative `beforeId` overlay positioning during rapid tile state resets; it causes canvas
flicker.
- Dense cadastre/parcel layers must not render below zoom 14 (min-zoom gating; source: TEST_INFRA.md registry rule, promoted 2026-10-02; file now archived at `docs/archive/historical-audits/stale-root-docs/TEST_INFRA.md`).

`toEPSG3857` is the sanctioned way to reach planar metres from WGS84. Callers must not
re-implement the scale factor `20037508.34 / 180` inline.

## Topology integrity

`SpatialComputationService.validateGeometry(geometry)` is the pre-write gate. It rejects
null or malformed payloads, counts coordinates by geometry type, computes a bounding box,
and flags self-intersecting polygon rings.

Before any parcel geometry write, run it and do not commit a geometry that fails. The
cadastre is corrupted silently by a bad ring, so extend the validator rather than
bypassing it. Crossing-boundary and orphan-vertex checks are not yet implemented; add them
to `validateGeometry` when you touch it.
