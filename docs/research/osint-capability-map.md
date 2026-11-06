<!--
FILE: docs/research/osint-capability-map.md
PURPOSE: Research or feasibility document.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# OSINT Capability Map — CapeWise External Intelligence

> **Generated:** 2026-09-06 | **Purpose:** Catalog of open-source intelligence (OSINT) sources for urban property intelligence, aligned to D14 (evidence-or-labeled-general-knowledge discipline).

## 1. Categories & Sources

### 1.1 Municipal / Statutory (High trust)
| Source | Data | Endpoint | License | Trust |
|---|---|---|---|---|
| CoCT Open Data Portal | Parcels, zoning, valuations, service requests | `services6.arcgis.com/nyYfO9SxHU2ChQd9` | CC-BY | ✅ Primary |
| WCG Spatial Development Framework | Provincial cadastre | `gis.westerncape.gov.za` | Open | ✅ |
| SA Geospatial Information (NMC) | Land cover, national parks | `egi.co.za` | Open | ✅ |
| Cape Town Housing | RDP / social housing | `housing.capetown.gov.za` | Open | ✅ |
| CoCT Building Plans | Plan approvals | `services6.arcgis.com/nyYfO9SxHU2ChQd9` | CC-BY | ✅ |

### 1.2 Environmental / Remote Sensing
| Source | Data | Type | License | Note |
|---|---|---|---|---|
| Sentinel-2 (STAC) | NDVI, land cover, imagery | Replaced GEE | CC-BY | Phase 3 |
| MODIS (STAC) | Heat, fire, vegetation | Replaced GEE | CC-BY | Phase 3 |
| ESA WorldCover | Global land cover 2020/2021 | COG | CC-BY | Phase 3 |
| Global Surface Water | Water presence history | STAC | CC-BY | Phase 3 |
| OpenStreetMap (OSM) | Roads, POIs, buildings | OSM API/Nominatim | ODbL | ✅ Phase 2 |

### 1.3 Commercial / Semi-Open (Medium trust — needs license check)
| Source | Data | Endpoint | License | Note |
|---|---|---|---|---|
| Google Places API | POIs, businesses | `api/places/nearby` | Commercial | Already configured |
| Google Maps Directions | Routing | `api/maps/routes` | Commercial | Already configured |
| CARTO Data Observatory | Demographics, spending, etc. | `api.carto.com` | Subscription | Phase 2 |
| BigQuery Public Datasets | US/global geodata | `bigquery` | Open | Phase 3 |
| Algolia Places | Address autocomplete | `algolia` | Commercial | Already configured |

## 2. Trust Levels & Evidence Labeling (D14)

| Trust Tier | Sources | Evidence Rule |
|---|---|---|
| **Tier 0 — Ephemeral** | All raw tool output | No persistence; used to answer |
| **Tier 1 — Analysis Objects** | Verified tool results (parcels, zoning, valuations) | Bi-temporal; linked to provenance |
| **Tier 2 — Sealed Findings** | `EvidenceFindingService` (ADR-0004) | Cryptographic sealing (SHA-256) |

## 3. Evidence Labeling Rules

For every agent answer:

1. **If grounded in an OSINT source** → attach `EvidenceItem` with `source`, `url`, `timestamp`, `confidence`
2. **If general knowledge** → label `[general]` explicitly; NO fake evidence
3. **If uncertain** → state uncertainty; never fabricate citations
4. **If partial answer** → degrade gracefully with badge (D15)

## 4. OSINT Integration Points

```
┌──────────────────────────────────────────────┐
│  Agent loop (agent-core)                      │
│    planner → execute → observe → reflect     │
│      │                                        │
│    tool calls → ToolExecutor                   │
│      ├── cct_parcels → /api/proxy → CoCT     │
│      ├── cct_zoning → /api/proxy → CoCT      │
│      ├── spatial_buffer → Turf.js (local)    │
│      ├── osm_query → OpenStreetMap (Phase 2) │
│      └── places_nearby → /api/places/nearby  │
│      │                                        │
│    results → EvidenceEngine                    │
│      └── EvidenceItem {source, url, time,   │
│           confidence} → Tier 0/1 storage      │
└──────────────────────────────────────────────┘
```

## 5. Priority for Agent Tools

| Priority | Tool | Source | Phase |
|---|---|---|---|
| P0 | `parcels_in_buffer` | CoCT ODP via `/api/proxy` | Phase 1 |
| P1 | `osm_query` | OSM Overpass API | Phase 2 |
| P2 | `osm_geocoder` | Nominatim | Phase 2 |
| P3 | `places_nearby` | Google Places | Phase 2 |
| P4 | `stac_ndvi` | Sentinel-2 STAC | Phase 3 |
| P5 | `stac_landcover` | ESA WorldCover | Phase 3 |
| P6 | `water_billing` | CoCT ODP | Phase 3 |

## 6. Constraints

1. **No Esri dependency** — all sources must be reachable without proprietary Esri SDK
2. **CoCT ArcGIS** is already used; it's an ArcGIS-hosted service but accessible via REST/proxy — acceptable
3. **License compliance** — OSM data requires attribution; Google APIs are billed; CARTO sub covers its Data Observatory
4. **Egress allowlist** — every new OSINT source must be added to `/api/proxy` allowlist in `server.ts`
5. **POPIA** — no personal data of natural persons unless lawful basis; all query params must be de-identified
