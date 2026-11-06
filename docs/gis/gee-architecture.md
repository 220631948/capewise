<!--
FILE: docs/gis/gee-architecture.md
PURPOSE: GIS or spatial reference document.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# Google Earth Engine Architecture — CapeWise

> **Generated:** 2026-09-06 | **GEE status:** GCP project exists, EE API NOT enabled, commercial registration required for production

## 1. Current State

- `GEE_PROJECT_ID` is registered in `.env` / `server.ts`
- `EarthEngineProvider` in `GeospatialProviderRegistry` initialized with server-proxied tiles
- `/api/earth-engine/*` routes exist in `server.ts` but return `isConfigured: false` (no credentials)
- `@google/earthengine` (v0.1.x) is a confirmed dependency
- **EE API still disabled** — requires actual action in `console.cloud.google.com/earth-engine/configuration`
- **Material blockers:** commercial registration is a prerequisite for production use AND the near-zero/free-tier budget conflicts with GEE commercial terms (~USD 200/mo+)

## 2. Access Decision (D34)

**Chosen Path: STAC/COG-first hedge (D11, D34)**

| Path | Cost | Effort | Status |
|---|---|---|---|
| **STAC-first (PREFERRED)** | Free (public catalogs) | Medium | ✅ Chosen for demo |
| GEE (Google Earth Engine) | Commercial (~$200/mo) | High (registration + enablement) | ⛔ Deferred |
| CARTO Data Observatory | Included in sub | Low | Fallback |

## 3. STAC/COG Architecture

Public STAC catalogs relevant for Cape Town urban intelligence:

### Candidate Catalogs

| Catalog | Source | Covering Cape Town | Use Case |
|---|---|---|---|
| Sentinel-2 L2A | Microsoft Planetary Computer | Yes | NDVI (vegetation), land cover |
| Sentinel-1 GRD | Western Cape data (regional) | Yes | Flood risk, subsidence |
| Landsat 8/9 | Earth Search (Element84) | Yes | Land cover, heat |
| MODIS | NASA GIBS | Yes | Heat islands, NDVI |
| ESA WorldCover | VITO (via TIFF COG) | Global | Land cover (urban/veg/water) |

### Access Patterns

```typescript
// STAC API: discover items
GET https://planetarycomputer.microsoft.com/api/stac/v1/search
  ?collections=sentinel-2-l2a&bbox=18.3,-34.4,18.8,-33.8
  &datetime=2026-01-01T00:00:00Z/2026-09-01T00:00:00Z

// COG: direct range request (with GDAL or @radiantearth/stac-js)
// GeoTIFF tiles served as RGBY / NDVI
GET https://sentinel2-stac.s3.amazonaws.com/.../B08.tif  // NIR
GET https://sentinel2-stac.s3.amazonaws.com/.../B04.tif  // Red
```

### NDVI Computation Pattern

```
NDVI = (NIR - RED) / (NIR + RED)
```

- NIR = B08 (Sentinel-2), RED = B04 (Sentinel-2)
- Values range -1 to +1; urban alert zones = < 0.2 (sparse vegetation)
- Streamed as COG tile → computed server-side in Tile server
- Output as raster tile layer for MapLibre overlay

## 4. Roadmap Priority (D31 EO Order)

1. **NDVI / Vegetation** — Sentinel-2 B08/B04 ratio
2. **Land Cover** — ESA WorldCover / Sentinel-2 classification
3. **Heat Islands** — MODIS LST or Landsat thermal
4. **Fire Risk** — MODIS active fire / fuel load index

## 5. Integration Points

```
┌────────────────────────────────────────────┐
│  client MapLibre overlay                   │
│  (raster tile source → NDVI heatmap)      │
└───────────────┬────────────────────────────┘
                │ GET /api/tiles/:layerId/:z/:x/:y
┌───────────────▼────────────────────────────┐
│  server tile pipeline                      │
│  (geojson-vt for vector; COG header fetch  │
│   + pixel streaming for raster NDVI)       │
└───────────────┬────────────────────────────┘
                │ range GET
┌───────────────▼────────────────────────────┐
│  STAC / COG public catalog                 │
│  (planetary computer / s3 public bucket)   │
└────────────────────────────────────────────┘
```

## 6. Dependencies to Add (when implemented)

- `@radiantearth/stac-client-js` — STAC API client
- `geotiff` — GeoTIFF parsing for COG pixels
- `mapbox-gl` already present (MapLibre)
- Alternatively, `georaster` + `georaster-layer-for-leaflet` (if Leaflet path chosen)

## 7. GEE If Needed Later (Production)

If commercial budget becomes available post-investment:
1. Enable EE API in GCP console
2. Register commercial project (`console.cloud.google.com/earth-engine/configuration`)
3. Re-enable `EarthEngineProvider` flag
4. Add credentials to server env (never client)
5. Budget ~USD 200/mo minimum for sustained usage

## 8. Blockers

1. **GEE disabled** — taking no action; STAC path removes dependency
2. **No STAC client installed yet** — Phase 3 work (after agent-core)
3. **COG bandwidth** — Sentinel-2 scenes are large (~700MB); need tiling strategy (pre-tiled COG or native overviews)
