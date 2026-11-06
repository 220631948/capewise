<!--
FILE: docs/product/implementation-roadmap.md
PURPOSE: Product planning or feature document.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# Implementation Roadmap — CapeWise AI-Spatial Intelligence

> **Generated:** 2026-09-06 | **Goal:** Evidence-backed NL GIS query demo (POC 6) + governed agent architecture within 1–3 months.

## Phase 0 — Research & Inventory (DONE)

| # | Artifact | Status |
|---|---|---|
| 0.1 | Deep repository discovery | ✅ |
| 0.2 | Stakeholder interview (26 answers) | ✅ |
| 0.3 | CARTO MCP research | ✅ |
| 0.4 | GEE access research | ✅ |
| 0.5 | research-decisions.md (D1–D14) | ✅ |
| 0.6 | data-source-inventory.md | ✅ |
| 0.7 | mcp-tool-inventory.md | ✅ |
| 0.8 | carto-capability-map.md | ✅ |
| 0.9 | gee-architecture.md | ✅ |
| 0.10 | osint-capability-map.md | ✅ |
| 0.11 | open-data-strategy.md | ✅ |
| 0.12 | PostGIS presence verification | ✅ |
| 0.13 | GEE registration decision (STAC hedge documented) | ⛔ Deferred |

## Phase 1 — Agent-Core Skeleton + POC 6 (CURRENT)

**Duration:** ~1 week | **Deliverable:** evidence-backed NL GIS query demo

| # | Task | Status |
|---|---|---|
| 1.1 | Scaffold `src/agent-core/` (types, gateway, tools, loop, planner) | ✅ |
| 1.2 | Implement `Tool[]` registry + 5 must-have tools | ✅ |
| 1.3 | Wire `POST /api/agent/run` in server.ts | ✅ |
| 1.4 | Create `scripts/poc6-demo.ts` smoke test | ✅ |
| 1.5 | Run lint + tsc verification | ✅ |
| 1.6 | Update AGENTS.md (agent-core contracts) | ✅ |

### POC 6 Demo (1.4):
```
NL Query: "parcels within 500m of rail stations in Cape Town CBD"
→ parse → planner → execute tools (buffer + parcels) → observe
→ EvidenceItem[] (source=CoCT ODP, geometry-only)
→ Answer with citations
```

## Phase 2 — Evidence + Multi-Source Queries

| # | Task | Priority | Status |
|---|---|---|---|
| 2.1 | OSM Overpass tool (`osm_query`) | — | ✅ |
| 2.2 | OSM Nominatim geocoder tool (`osm_geocoder`) | — | ✅ |
| 2.3 | EvidenceEngine (Tier 0/1/2 persistence to Firestore) | High | ✅ |
| 2.4 | Per-tenant budget estimator + guardrails (D10) | High | In Progress |
| 2.5 | CARTO MCP client + execute_query tool | Medium | Backlog |
| 2.6 | CARTO Workflow publish-as-tool integration | Medium | Backlog |

## Phase 3 — Environmental + AI Intelligence (ADR-0009)

**Status:** Hardened 2026-09-13. All routes + UI + evidence pack wired end-to-end.

| # | Item | Status |
|---|---|---|
| E1 | `/api/maps/solar` structured 503 + `GET /api/context/air-quality` + `areaSummary` | ✅ |
| E2 | Server-derive summary trust (evidence pack assembled server-side) | ✅ |
| E3 | Air quality: Open-Meteo (CAMS) base + OpenAQ measured merge (~10km); Google AQ skipped | ✅ |
| E4 | Auth: `areaSummary` ID-token gated; client sends `Authorization: Bearer` | ✅ |
| E5 | Citation validator (evidenceId cross-check + retry, 422 quarantine) | ✅ |
| E6 | Firestore `areaSummaries` cache + `tenantQuotas` daily counter | ✅ |
| E7 | Click-fencing UX | ✅ |
| E8 | Solar raster PILOT bake (Azure Blob `app-uploads/tiles/solar/` PMTiles) | Pilot |
| E9 | StatsSA ward demographics (summary-fuel only) | ✅ |
| E10 | `SolarPotentialPanel` in env tab (replaces hardcoded payback widget) | ✅ (2026-09-13) |
| E11 | `AirQualityPanel` in env tab | ✅ |
| E12 | `AreaSummaryPanel` references model + auth token + env tab integration | ✅ (2026-09-13) |
| E13 | AQ wired into `areaSummary` evidence pack (was `null`) | ✅ (2026-09-13) |
| E14 | Solar evidence in pack uses real Google Solar API (not Gemini LLM fabrication) | ✅ (2026-09-13) |
| E15 | server.ts TS errors fixed (TS2769 freshness cast, TS2307 bad import) | ✅ (2026-09-13) |

## Phase 3.5 — Neighborhood Profile & Accessibility Intelligence (ADR-0010)

**Status:** Completed 2026-09-13. Production amenity & proximity workflow across 6 vertical slices.

| # | Item | Status |
|---|---|---|
| N1 | Google Places (New) Nearby Search & Place Details proxy in `server.ts` with field masks & radius allowlist | ✅ |
| N2 | Multi-tenant Firestore cache (`placeCache`) with 30-day TTL & Cape Town CBD fixture mode | ✅ |
| N3 | Proximity computation (`src/services/neighborhoodProfile.ts`): Turf geodesic straight-line distance, non-composite proximity indicators | ✅ |
| N4 | Route disclosure invariant: `routeDistanceMeters: null` with `routeUnavailableReason: 'routes_api_unconfigured'` | ✅ |
| N5 | Drawer panel UI (`src/components/neighborhood/`): explicit trigger button, radius selector, category cards, accessibility summary | ✅ |
| N6 | MapLibre canvas layers (`NeighborhoodMapLayers.tsx`): buffer circle & category-colored amenity circles | ✅ |
| N7 | Autonomous agent tool `neighborhood_profile` in `src/agent-core/tools/` with dual-tier evidence compilation | ✅ |
| N8 | Multi-tenant isolation verification and ADR-0010 documentation | ✅ |

## Phase 3 — Remote Sensing (STAC/COG)

| # | Task | Priority | Status |
|---|---|---|---|
| 3.1 | Sentinel-2 NDVI tool (`stac_sentinel_ndvi`) | High | ✅ |
| 3.2 | ESA WorldCover land cover tool | Medium | Planned |
| 3.3 | MODIS heat island tool | Medium | Planned |
| 3.4 | COG tile pipeline for MapLibre raster overlay | High | In Progress |

## Phase 4 — Production Agent Service & Streaming Intelligence

| # | Task | Priority | Status |
|---|---|---|---|
| 4.1 | Production Express Agent Runtime (Azure App Service) | High | ✅ |
| 4.2 | Dual-Mode Hybrid Planner & DAG Validator | High | ✅ |
| 4.3 | Outbound MCP server (stdio CLI + remote SSE) | High | ✅ |
| 4.4 | Real-time Streaming Model (`POST /api/agent/stream`) | High | ✅ |
| 4.5 | Unified Intelligence Rail UI & MapLibre Scratchpad | High | ✅ |
| 4.6 | Shared `agent-core` package extraction | Medium | Backlog |

## Phase 5+ — Advanced Intelligence

| # | Task | Priority |
|---|---|---|
| 5.1 | Property potential scoring | Medium |
| 5.2 | Comparable sales model | Medium |
| 5.3 | Dossier generation / verification (ADR-0008) | Medium |
| 5.4 | Planning Intelligence domain rollout | Low |

## Dependencies

```
P0 [research-decisions.md (DONE)]
 │
P1 [agent-core skeleton] ←── needs P0
 │
 ├── P2 [evidence + OSM] ←── needs P1
 ├── P3 [STAC NDVI] ←─────── needs P1 (independent)
 │
 ├── P4 [Cloud Run] ←─────── needs P1 + P2
 │
 └── P5 [advanced] ←──────── needs P2 + P3 + P4
```

## Risks & Mitigations

| Risk | Likelihood | Mitigation |
|---|---|---|
| CARTO M2M auth fails | Low | Test one tool; fallback to direct BQ API |
| GEE never enabled | High | STAC-first path validated (no dependency) |
| PostGIS not present | Medium | Use Firestore + Turf.js; P0.12 verified 2026-09-06: Drizzle schema has no geometry columns, `postgres-planning-schema.sql` is not loaded at runtime, all spatial math is Turf.js — PostGIS is not a runtime dependency |
| Subagent infra broken | High | Write all artifacts directly (this session) |
| Budget overrun (Per-tenant) | Medium | D10 estimator + guardrails from Phase 2 |
| API has prod host (Azure App Service) | None | `server.ts` live at `capewise-fd-dev-api.azurewebsites.net` (health 200); SPA wired via `apiConfig.ts`; no Firebase App Hosting/Cloud Run planned (no Blaze upgrade) |
