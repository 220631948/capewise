<!--
FILE: docs/gis/vector-tiles.md
PURPOSE: GIS or spatial reference document.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# Vector Tile Rendering & Pipeline Specification

## 1. Overview
Rendering hundreds of thousands of parcel geometries dynamically over the City of Cape Town presents severe performance challenges. Loading static GeoJSON datasets exceeding 10MB into the client browser will lead to viewport freezing, high memory overhead, and severe CPU rendering lag on the MapLibre canvas. 

This document defines the high-performance **Mapbox Vector Tile (MVT) Pipeline** for Cape Town Urban Property Intelligence. It details how the PostgreSQL spatial engine generates binary-encoded vector tiles on-the-fly, how they are cached, and how MapLibre JS consumes them.

---

## 2. Goals
*   **Sub-100ms Rendering:** Stream spatial tiles to the viewport with minimal latency.
*   **Network Efficiency:** Compress spatial coordinate data into binary Protocol Buffers (`.pbf` / `.mvt`).
*   **Dynamic Styling:** Allow the client to dynamically style layers (e.g., color-coding parcels by property rates or valuation bands) inside MapLibre without re-fetching geometry data.

---

## 3. Core Tiling Architecture

```text
  [ MapLibre GL (Client) ]
         ^
         | (HTTP GET /tiles/{z}/{x}/{y}.pbf)
         |
  [ Nginx Proxy / CDN ]  <===(Cache HIT: Returns cached binary PBF)
         |
         | (Cache MISS)
         v
  [ pg_tileserv / MapServer ]
         |
         | (ST_AsMVT SQL Query)
         v
  [ PostgreSQL / PostGIS ]
```

---

## 4. PostGIS Vector Tile SQL Implementation

Instead of reading complete spatial rows, the tile server (e.g., `pg_tileserv` or custom Go/Python endpoints) instructs PostGIS to clip, simplify, and binary-encode geometries directly on the database server using the native `ST_AsMVT` function.

### Standard Spatial Tile Generation Query

```sql
CREATE OR REPLACE FUNCTION get_parcel_tile(z integer, x integer, y integer)
RETURNS bytea AS $$
DECLARE
    bbox geometry;
    tile bytea;
BEGIN
    -- 1. Calculate the bounding box of the tile in Web Mercator (EPSG:3857)
    bbox := ST_TileEnvelope(z, x, y);

    -- 2. Fetch, transform, clip, simplify and binary-encode the intersecting parcels
    WITH tile_geoms AS (
        SELECT 
            id,
            erf_number,
            zoning_code,
            market_value,
            -- Transform to Web Mercator, simplify coordinate precision based on Zoom level, and clip to tile envelope
            ST_AsMVTGeom(
                ST_Transform(geom, 3857),
                bbox,
                4096, -- Extent size (default high resolution grid)
                64,   -- Buffer size around tile edge to prevent clipping artifacts
                true  -- Clip geometries intersecting boundary
            ) AS geom
        FROM gis_parcels
        WHERE geom && ST_Transform(bbox, 4326) -- Spatial overlap bounding-box check
    )
    SELECT ST_AsMVT(tile_geoms, 'parcels') INTO tile
    FROM tile_geoms;

    RETURN tile;
END;
$$ LANGUAGE plpgsql IMMUTABLE STRICT;
```

### Scale-Dependent Simplification Rules
To optimize transmission sizes at lower zoom levels, geometries must be simplified dynamically based on zoom depth:
*   **Zoom 14 - 20 (Local / Parcel Level):** No simplification. Retain maximum vertex detail for property negotiations.
*   **Zoom 10 - 13 (Suburb Level):** Apply `ST_SimplifyPreserveTopology(geom, 10)` to filter tiny vertices.
*   **Zoom 1 - 9 (Metropolitan Level):** Apply `ST_SimplifyPreserveTopology(geom, 100)` or drop parcel layer entirely, switching to regional suburb boundary summary aggregates.

---

## 5. MapLibre Client Integration

Once the vector tiles are served from the API Gateway (`/api/v1/tiles/parcels/{z}/{x}/{y}.pbf`), MapLibre GL consumes them natively using a vector source.

### MapLibre Layer Mounting Pattern

```typescript
import maplibregl from 'maplibre-gl';

export function initializeParcelLayer(map: maplibregl.Map, tenantId: string) {
  // 1. Add the vector tile source
  map.addSource('capewise-parcels', {
    type: 'vector',
    tiles: [
      `https://api.capewise.co.za/api/v1/tiles/parcels/{z}/{x}/{y}.pbf?tenant_id=${tenantId}`
    ],
    minzoom: 12,
    maxzoom: 20
  });

  // 2. Add the visual fill layer
  map.addLayer({
    id: 'parcels-fill',
    type: 'fill',
    source: 'capewise-parcels',
    'source-layer': 'parcels', // Matches layer name returned by ST_AsMVT
    paint: {
      // Dynamic coloring based on valuation thresholds
      'fill-color': [
        'interpolate',
        ['linear'],
        ['get', 'market_value'],
        0, '#f1f5f9',          // Under R100k (Slate 100)
        1000000, '#c7d2fe',    // R1m (Indigo 200)
        5000000, '#818cf8',    // R5m (Indigo 400)
        10000000, '#4f46e5'    // R10m+ (Indigo 600)
      ],
      'fill-opacity': 0.75
    }
  });

  // 3. Add boundaries outline
  map.addLayer({
    id: 'parcels-line',
    type: 'line',
    source: 'capewise-parcels',
    'source-layer': 'parcels',
    paint: {
      'line-color': '#1e1b4b', // Deep Indigo outline
      'line-width': 0.5
    }
  });
}
```

---

## 6. Optimization & Caching Strategy
*   **Edge Caching (Cloudflare / Nginx):** Vector tiles for static cadastres rarely change. Cache `GET /tiles/*` responses for up to **7 days** at the edge using the tile signature as the cache key.
*   **Cache Invalidation:** When a municipal valuation roll update occurs, trigger a cache purge on the CDN matching the tag `surrounding_suburb_name`.
*   **Database Pre-warming:** Run scheduled SQL scripts to hit the most requested metropolitan tiles (Zoom levels 12-15 covering Central Cape Town) every morning, ensuring they are pre-loaded in PostgreSQL shared memory buffers.

---

## 7. Next Actions
*   Deploy **pg_tileserv** as a secondary service alongside PostgreSQL in the `docker-compose.yml` to automatically expose the `gis_parcels` geometry columns as REST vector routes.
*   Verify that custom layer style definitions are cached locally inside Next.js to minimize render flicker during viewport panning.
