<!--
FILE: docs/agent/agent-capability-matrix.md
PURPOSE: Agent capability, contract, or tool-inventory reference.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# Agent Capability Matrix — CapeWise

> **Generated:** 2026-09-06 | **Purpose:** RACI-style matrix mapping agent roles to tools, data sources, and phases.

## 1. Capability by Tool

| Tool | Agent Role | Data Source | Phase | Cost | Egress | RequiresAuth |
|---|---|---|---|---|---|---|
| `cct_parcels` | Analyst | CoCT ODP | 1 | 0 | coct | Yes |
| `cct_zoning` | Analyst | CoCT ODP | 1 | 0 | coct | Yes |
| `cct_valuations` | Analyst | CoCT ODP | 1 | 0 | coct | Yes |
| `spatial_buffer` | Analyst | Local (Turf) | 1 | 0 | none | Yes |
| `spatial_intersection` | Analyst | Local (Turf) | 1 | 0 | none | Yes |
| `parcel_lookup` | Analyst | Indexed store | 1 | 0 | none | Yes |
| `evidence_compile` | Guardian | Local | 1 | 0 | none | Yes |
| `osm_query` | Analyst | OSM/Overpass | 2 | 0 | overpass | Yes |
| `osm_geocoder` | Analyst | OSM/Nominatim | 2 | 0 | nominatim | Yes |
| `places_nearby` | Analyst | Google Places | 2 | ~$0.01 | google | Yes |
| `execute_query` | Analyst | CARTO/BQ | 2 | BQ | carto | Yes |
| `stac_ndvi` | Analyst | Sentinel-2 | 3 | 0 | stac | Yes |
| `stac_landcover` | Analyst | ESA WorldCover | 3 | 0 | stac | Yes |
| `dossier_generate` | Guardian | Local | 5 | 0 | none | Yes |

## 2. Capability by Data Source

| Data Source | Tools | Evidence Tier | Freshness | Phase |
|---|---|---|---|---|
| CoCT ODP | parcels, zoning, valuations | Tier 1 | live | 1 |
| OSM | osm_query, geocoder | Tier 1 | live | 2 |
| Google Places | places_nearby | Tier 1 | live | 2 |
| CARTO/BQ | execute_query | Tier 1 | live | 2 |
| Sentinel-2 | stac_ndvi | Tier 1 | 5-day | 3 |
| WCG | provincial cadastre | Tier 1 | live | 2 |
| Local Turf | buffer, intersection | Tier 1 | n/a | 1 |

## 3. Role × Capability Coverage

| Capability | Orchestrator | Analyst | Guardian |
|---|---|---|---|
| NL parsing | ✅ | | |
| Tool selection | ✅ | | |
| Plan assembly | ✅ | | |
| Buffer / intersect | | ✅ | |
| Parcel/zoning query | | ✅ | |
| Remote sensing | | ✅ | |
| EPSG validation | | | ✅ |
| Null-island check | | | ✅ |
| Evidence linking | | | ✅ |
| Provenance ledger | | | ✅ |
| Budget enforcement | ✅ | | ✅ |
| Final answer synth | ✅ | | |

## 4. Gaps (Capabilities NOT yet implemented)

| Capability | Why blocked | Phase to resolve |
|---|---|---|
| Real remote sensing | GEE disabled → STAC path Phase 3 | 3 |
| OSM tooling | Not wired yet | 2 |
| CARTO MCP client | No SDK installed; needs M2M auth | 2 |
| Cloud Run agent | server.ts is dev-only (AGENTS.md §8) | 4 |
| PostGIS spatial ops | Presence unverified; Firestore+Turf fallback | 0/1 |
| Multimodal (imagery analysis) | Gemini multimodal possible; not scoped | 5 |
| Cohorts/comparables | Needs Phase 2+ data + model | 5 |
