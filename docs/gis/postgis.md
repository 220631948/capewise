<!--
FILE: docs/gis/postgis.md
PURPOSE: GIS or spatial reference document.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# PostGIS Spatial Database Architecture

## 1. Overview
The **Cape Town Urban Property Intelligence** platform relies on PostgreSQL with the **PostGIS 3.4** extension as its core source of truth. This replaces document-based coordinate filtering (Firestore) with high-performance topological relations.

## 2. Goals
*   **Precision:** Use official EPSG spatial reference systems.
*   **Performance:** Leverage Generalized Search Tree (GiST) indexing for sub-millisecond bounding box queries.
*   **Scalability:** Partition large tables (e.g., Western Cape parcels containing millions of features) by municipal boundaries.

## 3. Spatial Reference Systems (SRS) Mandate
1.  **Storage (EPSG:4326):** All geometry columns (`geom`) in the database MUST store data in WGS 84 (Longitude/Latitude). This ensures compatibility with GeoJSON and standard web APIs.
2.  **Calculation (EPSG:32734):** When calculating areas (square meters) or distances (meters), the geometry MUST be transformed on-the-fly to UTM Zone 34S.
    *   *Example:* `ST_Area(ST_Transform(geom, 32734))`
3.  **Vector Tiles (EPSG:3857):** When generating MVT tiles via `ST_AsMVTGeom`, geometries are transformed to Web Mercator.

## 4. Core Schema Design

### A. The Parcels Table (Master Cadastre)
Stores the official City of Cape Town property boundaries.

```sql
CREATE TABLE gis_parcels (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    erf_number VARCHAR(100) NOT NULL,
    suburb_id UUID REFERENCES gis_suburbs(id),
    zoning_code VARCHAR(50),
    area_sqm NUMERIC(10, 2), -- Pre-calculated for performance
    geom GEOMETRY(MultiPolygon, 4326) NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Crucial GiST Index for Spatial Queries
CREATE INDEX idx_gis_parcels_geom ON gis_parcels USING GIST (geom);
-- B-Tree index for exact ERF lookups
CREATE INDEX idx_gis_parcels_erf ON gis_parcels (erf_number);
```

### B. The Zoning Overlay Table
Stores multi-polygons dictating the municipal development scheme.

```sql
CREATE TABLE gis_zoning (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    zone_category VARCHAR(100), -- e.g., 'General Business', 'Single Residential'
    zone_code VARCHAR(20),      -- e.g., 'GB1', 'SR1'
    max_height_m NUMERIC(5, 2),
    floor_factor NUMERIC(4, 2),
    geom GEOMETRY(MultiPolygon, 4326) NOT NULL
);

CREATE INDEX idx_gis_zoning_geom ON gis_zoning USING GIST (geom);
```

## 5. Critical PostGIS Workflows

### A. Real-Time Radius Search (FastAPI backend)
To find all properties within 500 meters of a user's pin drop:

```sql
SELECT erf_number, zoning_code 
FROM gis_parcels 
WHERE ST_DWithin(
    ST_Transform(geom, 32734), 
    ST_Transform(ST_SetSRID(ST_MakePoint(:lng, :lat), 4326), 32734), 
    500
);
```

### B. Zoning Intersection Calculation
To determine what percentage of a property falls into a specific flood hazard zone or zoning overlay:

```sql
SELECT 
    p.erf_number,
    z.zone_code,
    (ST_Area(ST_Transform(ST_Intersection(p.geom, z.geom), 32734)) / p.area_sqm) * 100 AS overlap_percentage
FROM gis_parcels p
JOIN gis_zoning z ON ST_Intersects(p.geom, z.geom)
WHERE p.id = :target_parcel_id;
```

## 6. Multi-Tenant Spatial Separation
User-generated spatial data (like project boundaries or custom drawn exclusion zones) must be strictly tenant-isolated using RLS.

```sql
CREATE TABLE tenant_annotations (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL,
    name VARCHAR(255),
    geom GEOMETRY(Geometry, 4326) NOT NULL
);

ALTER TABLE tenant_annotations ENABLE ROW LEVEL SECURITY;

CREATE POLICY annotation_isolation ON tenant_annotations
    FOR ALL
    USING (tenant_id = current_setting('app.current_tenant_id')::uuid);
```

## 7. Performance Guidelines
*   **Validity:** Always run `ST_MakeValid()` on ingested shapefiles. Invalid polygons will silently fail spatial joins and intersections.
*   **Simplification:** For rendering viewports zoomed out extremely far (e.g., zoom level < 10), query a simplified version of the geometry using `ST_SimplifyPreserveTopology(geom, 0.001)`.

## 8. Next Actions
*   Create Python Alembic migrations in the FastAPI service to scaffold these spatial tables.
*   Write the Celery import script (`gpd.read_file() -> to_postgis()`) to ingest the initial Cape Town `.shp` files into the local PostGIS container.
