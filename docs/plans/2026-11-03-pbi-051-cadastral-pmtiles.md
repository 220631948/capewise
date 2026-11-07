<!--
FILE: docs/plans/2026-11-03-pbi-051-cadastral-pmtiles.md
PURPOSE: Authoritative PRAR-X Level A TDD Implementation Plan for
         PBI-051: Serverless Cadastral Vector Tiles (PMTiles).
LAST-VERIFIED: 2026-11-03
CHANGE NOTES:
  - 2026-11-03: Authored TDD plan following explicit user intake authorization (Option A1).
-->

# PBI-051 — Serverless Cadastral Vector Tiles (PMTiles) TDD Implementation Plan

> **Status:** APPROVED & ACTIVE  
> **Parent Feature:** `FEAT-SPAT-003` / `ADR-0028` (D1 Serverless Static Vector Tiles via PMTiles)  
> **Priority:** `P0` | **Complexity:** Medium (5 SP)  
> **Target Delivery:** Wave 4 (Geospatial Intelligence & Cloud-Native Raster Infrastructure)  
> **Governing ADR:** [`docs/decisions/ADR-0028-cloud-native-geoint-and-raster-architecture.md`](../decisions/ADR-0028-cloud-native-geoint-and-raster-architecture.md)

---

## 1. Problem Statement

Querying PostGIS dynamically for 850,000+ City of Cape Town cadastral parcels during user viewport panning and zooming exhausts database CPU cycles and connection pools. Traditional raster or dynamic tile architectures generate unnecessary compute load for static base cadastre.

## 2. Technical Architecture & Constraints

1. **Protocol:** PMTiles v3 (single-file cloud-native vector tile container).
2. **Transport:** HTTP Range Requests (`206 Partial Content`) direct to Azure Blob Storage or local static mock.
3. **Coordinates:** EPSG:4326 `[longitude, latitude]` internally tiled to Web Mercator EPSG:3857 coordinates.
4. **Bounding Box:** City of Cape Town extent (`18.2` to `19.2` East, `-34.5` to `-33.5` South). Null-Island coordinates (`[0, 0]`) must be rejected fail-closed.
5. **Zero PII:** Parcel features must contain only statutory spatial identifiers (`sg26`, `erfNumber`, `zoning`, `suburb`, `areaM2`), with zero owner identity or financial details.

---

## 3. Implementation Phases

- **Phase 1: Domain Contracts & Types** (`src/types/cadastreTiles.ts`)
- **Phase 2: PMTiles Reader & Service** (`src/services/spatial/pmtilesCadastreService.ts`)
- **Phase 3: Generation & Packaging Utility** (`scripts/tiles/build-coct-pmtiles.ts`)
- **Phase 4: Client React Hook & Layer Registry Integration** (`src/hooks/usePmtilesLayer.ts`, `src/registry/mapLayerRegistry.ts`)
- **Phase 5: Express Endpoints** (`server.ts`: `GET /api/tiles/cadastre/meta`, `GET /api/tiles/cadastre/health`)
- **Phase 6: TDD Test Suite & Quality Gate Wiring** (`scripts/pbi051.pmtiles.test.ts`)
