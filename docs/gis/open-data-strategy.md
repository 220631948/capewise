<!--
FILE: docs/gis/open-data-strategy.md
PURPOSE: GIS or spatial reference document.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# Open Data Strategy — CapeWise

> **Generated:** 2026-09-06 | **Purpose:** Multi-source open data strategy aligned to D5 (CARTO = engine, CapeWise = record), D11 (STAC-first), D14 (evidence discipline).

## 1. Strategic Objectives

1. **Diversify** from CoCT-only to multi-source (municipal, provincial, remote sensing, open civic)
2. **Evidence-grade** data with provenance (D14)
3. **Free/cheap** — near-zero budget, prefer public catalogs over commercial
4. **STAC-first** for remote sensing (D11)
5. **CARTO as compute engine**, CapeWise as system of record (D5)

## 2. Data Layers & Sourcing

| Layer | Source(s) | Priority | Egress Cost | Effort |
|---|---|---|---|---|
| Cadastre / Parcels | CoCT ODP (primary), WCG (provincial) | P0 (live) | 0 | Low |
| Zoning | CoCT ODP `ZoningMap_sdb_2023` | P0 (live) | 0 | Low |
| Valuation | CoCT ODP market value via property valuation | P0 (live) | 0 | Low |
| Service Requests | CoCT ODP C3 (`Service_Requests_2023_until_20_May_2026`) | P0 (live) | 0 | Low |
| Water Billing | CoCT ODP suburb-level consumption 2021-2026 | P0 (live) | 0 | Low |
| Building Plans | CoCT ODP approvals | P0 (live) | 0 | Low |
| Environmental | STAC catalogs (Sentinel-2, MODIS, WorldCover) | P1 (Phase 3) | Free | Medium |
| OSM | Overpass API | P1 (Phase 2) | Free | Low |
| Demographics | CARTO Data Observatory | P2 (Phase 2) | Sub | Medium |
| US/Global | BigQuery public datasets | P3 | Free | Low |

## 3. Data Lifecycle

```
┌────────────────────────────────────────────────────────────┐
│  INGEST:  /api/proxy → raw GeoJSON (CoCT ODP)              │
│           /api/stac → COG tiles (remote sensing)           │
│           /api/overpass → OSM features (Phase 2)          │
└─────────────────────────┬──────────────────────────────────┘
                          │ normalize + validate
┌─────────────────────────▼──────────────────────────────────┐
│  NORMALIZE:  reproject Lo→WGS84 (cctOpenDataClient)        │
│              validate EPSG:4326 [lng,lat]                  │
│              null-island [0,0] rejection                   │
│              sanitizeCoordinates()                         │
└─────────────────────────┬──────────────────────────────────┘
                          │
┌─────────────────────────▼──────────────────────────────────┐
│  STORE:  Tier 1 AnalysisObjects (Firestore, bi-temporal)   │
│          /cadastre_parcels indexed store (opensearch)      │
│          BigQuery batch tables (Phase 3)                   │
└─────────────────────────┬──────────────────────────────────┘
                          │
┌─────────────────────────▼──────────────────────────────────┐
│  SERVE:  agent tools (cct_parcels, zoning, buffer)         │
│          map layers (GeoJSON/MVT)                          │
│          GIS agent (gis_reports)                           │
└────────────────────────────────────────────────────────────┘
```

## 4. Data Source Ranking & Preference

Data sources ranked by:
- **Trust** (statutory > commercial > civic)
- **Cost** (free > cheap > commercial)
- **Coverage** (Cape Town > Western Cape > global)
- **License** (open > restrictive)
- **Freshness** (live > stale)

**Ranking:**

1. **CoCT Open Data Portal** (live, free, statutory-grade, high coverage)
2. **WCG Provincial** (live, free, provincial cadastre)
3. **OSM** (free, dynamic, community-grade)
4. **STAC/Sentinel-2** (free, environmental, recent)
5. **CARTO Data Observatory** (commercial but in sub, demographic)
6. **BigQuery public** (free, global, static)

## 5. Integration Priorities

**Phase 1 (POC 6 demo):** CoCT ODP only (parcels, zoning, valuations)
**Phase 2:** OSM (roads, POIs via Overpass); CARTO Workflows
**Phase 3:** STAC (NDVI via Sentinel-2); BigQuery batch
**Phase 4:** Cloud Run production agent service; multi-source evidence chains

## 6. Governance

1. **Egress allowlist** — every source added to `/api/proxy` explicitly; never open proxy
2. **Attribution** — OSM: © OpenStreetMap contributors (ODbL); CoCT: © City of Cape Town
3. **Evidence labeling** — every query result carries `EvidenceItem` provenance
4. **Privacy** — POPIA-compliant; no natural-person PII without lawful basis
5. **Reproducibility** — all data pulls timestamped, versioned, logged for audit
