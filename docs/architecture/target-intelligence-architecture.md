<!--
FILE: docs/architecture/target-intelligence-architecture.md
PURPOSE: Target modular system architecture for CapeWise GEOINT, OSINT,
         Earth Observation, and Urban Intelligence integration.
LAST-VERIFIED: 2026-11-03
CHANGE NOTES:
  - 2026-11-03: Created modular target intelligence architecture with Mermaid diagrams.
-->

# Target Urban Intelligence Architecture

This document defines the modular, open-standards target architecture for CapeWise, incorporating cloud-native tiling, real-time urban incident intelligence, Earth Observation STAC pipelines, and 3D digital twin visualization.

---

## 1. System Context & Layered Architecture

```mermaid
flowchart TB
    subgraph Ingestion["1. Spatial & Intelligence Ingestion Layer"]
        CoCT["CoCT Open Data Portal (ArcGIS REST)"]
        STAC["Planetary Computer / AWS STAC (Sentinel-2)"]
        FIRMS["NASA FIRMS (NRT Active Fire WFS)"]
        NewsRSS["Municipal Feeds & Alerts (RSS / Open Feeds)"]
        FieldQGIS["QField / QGIS (Field Observations)"]
    end

    subgraph Processing["2. Processing, Vectorization & Provenance Layer"]
        ETL["Ingestion & Transformation Workers (EPSG:4326)"]
        PMTilesPacker["PMTiles Cadastral Archive Generator"]
        EventClusterer["Temporal Event Correlation & Spatial Clustering"]
        TiTilerWorker["TiTiler Dynamic COG / Band Math Worker"]
        Scrubber["PII Redaction & Provenance Tagging Engine"]
    end

    subgraph Storage["3. Cloud-Native Datastores & Storage"]
        PostGIS[("PostgreSQL 16 + PostGIS 3.4 + pgRouting")]
        AzureBlob[("Azure Blob Storage (.pmtiles & Sealed Reports)")]
        Firestore[("Firestore (User Prefs & Workspaces)")]
    end

    subgraph APILayer["4. Server & Tile API Layer (Express 5)"]
        ExpressAPI["CapeWise Express API Host (/api/*)"]
        MartinTileServer["Martin Vector Tile Engine (Dynamic MVT)"]
        AgentCore["CapeWise Agent-Core (Hybrid Planner & LLM)"]
    end

    subgraph Client["5. Unified Client Experience (React 19)"]
        MapLibre["MapLibre GL Canvas (2D / 2.5D Cadastre & Analysis)"]
        CesiumTwin["CesiumJS 3D Digital Twin (Massing & Topography)"]
        IncidentDrawer["Urban Incident & Intelligence Rail"]
        ReportViewer["Cryptographically Sealed Dossier Viewer"]
    end

    CoCT --> ETL
    STAC --> TiTilerWorker
    FIRMS --> ETL
    NewsRSS --> EventClusterer
    FieldQGIS --> ETL

    ETL --> Scrubber
    Scrubber --> PostGIS
    ETL --> PMTilesPacker
    PMTilesPacker --> AzureBlob
    EventClusterer --> PostGIS
    TiTilerWorker --> ExpressAPI

    PostGIS --> MartinTileServer
    PostGIS --> ExpressAPI
    Firestore --> ExpressAPI
    AzureBlob --> ExpressAPI
    AzureBlob -. HTTP Range Requests .-> MapLibre

    MartinTileServer --> MapLibre
    ExpressAPI --> MapLibre
    ExpressAPI --> CesiumTwin
    ExpressAPI --> IncidentDrawer
    ExpressAPI --> ReportViewer
    AgentCore <--> ExpressAPI
```

---

## 2. Key Subsystem Boundaries & Data Contracts

### 2.1 Ingestion & Provenance Boundary
- All ingested spatial features are transformed to **EPSG:4326** (`[longitude, latitude]`).
- Every record is enriched with a `provenance` metadata block:
  ```json
  {
    "sourceId": "COCT_CADASTRE_2026_11",
    "retrievedAt": "2026-11-03T10:00:00Z",
    "evidenceTier": "Tier 1 (Authoritative Open Data)",
    "publisher": "City of Cape Town Spatial Data Portal",
    "licence": "Open Data Permitted Commercial"
  }
  ```

### 2.2 Vector Tiling Pipeline (Hybrid Static / Dynamic)
1. **Static Layers (PMTiles on Azure Blob):** 
   - Cadastral parcel polygons, base zoning schemes, and municipal administrative boundaries are pre-rendered into `.pmtiles` archives.
   - Client MapLibre GL instances query Azure Blob Storage directly via HTTP Range requests (`pmtiles://https://capewisefddev.blob.core.windows.net/tiles/coct-cadastre.pmtiles`).
   - Reduces database connection load by over 80%.
2. **Dynamic Layers (Martin over PostGIS):**
   - Live filtered opportunity searches (e.g., "Find GB5 parcels over 1000m² within 500m of MyCiTi stations") are served on-the-fly as Mapbox Vector Tiles (`/api/tiles/opportunities/{z}/{x}/{y}.pbf`) via Martin.

### 2.3 Earth Observation & Dynamic Band Math (TiTiler)
- Rather than maintaining duplicate satellite raster storage, CapeWise delegates satellite requests to a stateless `TiTiler` worker.
- TiTiler pulls Cloud-Optimized GeoTIFFs (COGs) from AWS Open Data and executes dynamic band calculations (NDVI, NDWI, NDBI) on-the-fly, returning standard PNG tiles to MapLibre GL.

### 2.4 3D Digital Twin & Shadow Engine (CesiumJS)
- Extends CapeWise's property massing tool with accurate terrain altitude (Table Mountain, Devil's Peak, Lion's Head).
- Uses Cesium's astronomical solar position engine to project real-time building shadows onto neighboring erven, calculating loss-of-light impacts for statutory departure assessments under Section 42(b) of the Municipal Planning By-Law.
