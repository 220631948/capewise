<!--
FILE: docs/architecture/integration-patterns.md
PURPOSE: Integration patterns, API contracts, and adapter specifications for external
         GIS tools, cloud-native tile services, and third-party data providers.
LAST-VERIFIED: 2026-11-03
CHANGE NOTES:
  - 2026-11-03: Created comprehensive integration patterns specification.
-->

# External System & Geospatial Integration Patterns

This document specifies the technical integration patterns, network protocols, authentication methods, and data serialization formats for connecting CapeWise to external GIS platforms, cloud tile archives, and remote-sensing APIs.

---

## 1. Pattern 1: Serverless Static Vector Tiles via PMTiles

### Objective
Serve 850,000+ Cape Town cadastral parcels and zoning boundaries to client browsers with sub-15ms response times and zero database query overhead.

### Protocol & Flow
```
[MapLibre GL Client (Browser)]
           │
           │ (1) HTTP Range Request: Range: bytes=1048576-1081344
           ▼
[Azure Blob Storage / S3 CDN]
           │
           │ (2) Returns 206 Partial Content (Compressed MVT bytes)
           ▼
[pmtiles protocol adapter in MapLibre decodes vector tile locally]
```

### Client Configuration
```typescript
import { Protocol } from 'pmtiles';
import maplibregl from 'maplibre-gl';

const protocol = new Protocol();
maplibregl.addProtocol('pmtiles', protocol.tile);

map.addSource('coct-parcels', {
  type: 'vector',
  url: 'pmtiles://https://capewisefddev.blob.core.windows.net/tiles/coct-parcels-2026.pmtiles',
  attribution: '© City of Cape Town Open Data'
});
```

---

## 2. Pattern 2: Dynamic Cloud-Optimized GeoTIFF (COG) Tiling via TiTiler

### Objective
Provide dynamic Sentinel-2 vegetation vitality (NDVI) and Landsat Urban Heat Island (LST) overlay maps without pre-rendering or storing satellite imagery.

### Endpoint Contract
- **Service Route:** `GET /api/raster/stac/tiles/{z}/{x}/{y}.png`
- **Query Parameters:**
  - `collection`: `sentinel-2-l2a`
  - `bbox`: `[18.3, -34.4, 19.0, -33.7]`
  - `datetime`: `2026-10-01/2026-11-01`
  - `expression`: `(B08-B04)/(B08+B04)` (for NDVI) or `(B03-B08)/(B03+B08)` (for NDWI)
  - `colormap_name`: `viridis` or `rdylgn`

---

## 3. Pattern 3: Hybrid External Tile Provider (GISCARTA Bridge)

### Objective
Allow municipal planning consultants to publish specialized spatial layers prepared in desktop QGIS (e.g., regional biodiversity priority corridors, historical spatial development frameworks) directly into CapeWise workspaces.

### Architecture Contract
- **Ingestion Mode:** Read-only tile streaming via authenticated WMS or XYZ URLs.
- **Data Boundary:** No proprietary customer valuations, tenant records, or personal identifying information are sent to GISCARTA.
- **Layer Registration Schema:**
  ```json
  {
    "layerId": "giscarta-external-layer-104",
    "displayName": "Western Cape Biodiversity Priority Corridors",
    "providerType": "GISCARTA_XYZ",
    "tileUrl": "https://tiles.giscarta.com/maps/{mapId}/{z}/{x}/{y}.png?token={encryptedToken}",
    "attribution": "CapeNature / GISCARTA",
    "minZoom": 8,
    "maxZoom": 18,
    "opacity": 0.75
  }
  ```

---

## 4. Pattern 4: Field Observation Sync (QField Package Ingestion)

### Objective
Enable physical site inspection teams to capture verified on-the-ground property observations (building condition, visible municipal service connections, encroachment photos) offline and sync into CapeWise feasibility dossiers.

### Endpoint Contract
- **Route:** `POST /api/field/observations/sync`
- **Headers:** `Authorization: Bearer <FirebaseIdToken>`, `Content-Type: application/json`
- **Payload Schema:**
  ```json
  {
    "workspaceId": "ws_alpha_789",
    "sg26": "C01600000000012300000",
    "inspectedAt": "2026-11-03T14:30:00+02:00",
    "inspectorUid": "usr_inspect_456",
    "observations": [
      {
        "category": "STRUCTURE_CONDITION",
        "value": "HERITAGE_INTACT",
        "notes": "Victorian facade intact; verified > 60 years under NHRA s34",
        "location": { "lng": 18.4241, "lat": -33.9249 },
        "photoHash": "sha256_e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
      }
    ]
  }
  ```
