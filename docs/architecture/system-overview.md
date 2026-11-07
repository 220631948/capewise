<!--
FILE: docs/architecture/system-overview.md
PURPOSE: Historical conceptual architectural proposal (Next.js / Laravel / FastAPI / Celery).
LAST-VERIFIED: 2026-10-09
LIFECYCLE: HISTORICAL / CONCEPTUAL PROPOSAL
CANONICAL-PRODUCTION-STACK: ARCHITECTURE.md (React 19 + Vite + Express + Drizzle/PostGIS + Firestore)
-->

# System Overview: Cape Town Urban Property Intelligence (Historical Conceptual Proposal)

> [!WARNING]
> **HISTORICAL / CONCEPTUAL ARCHITECTURE PROPOSAL**
> This document describes an unadopted, conceptual microservices topology proposal (Next.js App Router, Laravel 11, FastAPI, Celery, Redis).
> **Ground Truth Production Stack:** The actual repository implements **React 19 + Vite ^8.3.5 SPA**, **Express 5 (`server.ts`)**, **Drizzle ORM (`pg`) + PostGIS**, and **Firebase Auth / Firestore**.
> Consult root [`ARCHITECTURE.md`](../../ARCHITECTURE.md) and [`docs/DOCUMENTATION_MAP.md`](../DOCUMENTATION_MAP.md) for the authoritative system baseline.

## 1. Overview
The **Cape Town Urban Property Intelligence** platform is an advanced, local-first GIS SaaS designed for property developers, urban planners, and municipal analysts. It transitions from a monolithic prototype to a heterogeneous, enterprise-grade architecture. The system is designed to provide statutory valuation tracking, comparable sales modeling, real-time spatial analytics, and zoning intelligence using the City of Cape Town's statutory valuation bands.

This document serves as the high-level entry point into the system's architecture, defining the core stack, service boundaries, and the local-first, open-source-first philosophy.

## 2. Goals
*   **Heterogeneous Service Decoupling:** Separate heavy CPU-bound GIS processing (Python) from business logic, billing, and tenant management (PHP/Laravel) and the presentation layer (Next.js).
*   **Local-First Development Parity:** Ensure the entire stack can be run locally using Docker and LocalStack without relying on cloud-vendor lock-in during the development phase.
*   **High-Performance Spatial Engine:** Centralize spatial truths within PostgreSQL + PostGIS, enabling complex topological queries instead of basic bounding box approximations.
*   **Asynchronous Geoprocessing:** Prevent HTTP timeouts on massive spatial operations (e.g., city-wide walkability matrices) by delegating to Celery workers backed by Redis.
*   **Modular AI & Agent Expansion:** Build isolated integration layers for Gemini/OpenAI (cloud) and Ollama (local) to support future autonomous GIS agents and MCP tools.

## 3. Assumptions
*   **Spatial Projections:** All backend spatial storage, intersections, and buffering use **EPSG:4326 (WGS 84)**. Front-end map rendering (MapLibre) reprojects dynamically to **EPSG:3857 (Web Mercator)**. True distance calculations (e.g., "within 500 meters") project temporarily to **EPSG:32734 (UTM Zone 34S)**.
*   **Authentication:** Firebase Auth handles initial identity and JWT minting, but all backend services treat it as a decentralized JWT provider verified via JWKS, eliminating stateful session lock-in.
*   **Data Sovereignty:** Tenant data is strictly isolated using PostgreSQL Row-Level Security (RLS) managed by the Laravel service.

## 4. Proposed Architecture
The platform is structured into five distinct operational domains:

1.  **Presentation Tier (Frontend):** Next.js App Router for UI, MapLibre for open-source vector map rendering, and Google Maps Platform restricted only to specific proprietary needs (e.g., Street View).
2.  **Business & Admin Tier (Backend):** Laravel 11 acts as the primary API gateway for tenant configuration, subscription billing, RBAC authorization, and user preferences.
3.  **Spatial Computation Tier (Backend):** Python FastAPI service optimized for array-based spatial math using GeoPandas, Shapely, and PySAL.
4.  **Asynchronous Job Tier (Workers):** Celery distributed task queue backed by Redis, handling long-running background jobs like raster processing and bulk shapefile imports.
5.  **Data & Persistence Tier:** PostgreSQL with PostGIS for relational and spatial data, supplemented by S3 (LocalStack MinIO) for blob storage (GeoTIFFs, reports).

## 5. Data Model
At a high level, the schema separates global platform data from tenant-scoped data:

*   **Platform Data:** Spatial boundaries (suburbs, wards), official Erf cadastres, municipal valuation rolls, and zoning code dictionaries.
*   **Tenant Data:** User organizations, custom annotations (drawings), workspace view states, API key overrides, and cached AI intelligence reports.
*   **Security:** RLS policies enforced on all tenant-specific tables, bounded by the authenticated JWT's `tenant_id` claim.

## 6. Services & Responsibilities

### A. Next.js Frontend
*   **Routing & State:** React Server Components + Zustand for client map state.
*   **Mapping:** VisQuill GDK / MapLibre GL JS for rendering heavy vector tiles (MVT/PBF).
*   **Caching:** React Query for HTTP layer caching of property metadata.

### B. Laravel Business Service
*   **Tenant Management:** Creating workspaces, inviting users, managing roles.
*   **Billing:** Stripe integration for SaaS subscriptions.
*   **Standard CRUD:** Saving user map preferences, fetching historical audit logs.

### C. FastAPI Spatial Service
*   **Geoprocessing:** Buffering, intersection tests, walkability network routing (OSMnx).
*   **Geo-format Translation:** Ingesting Shapefiles/KML and outputting valid GeoJSON.
*   **AI Orchestration:** Managing prompts and responses to Ollama/Gemini for property intelligence summarization.

## 7. Background Jobs (Celery + Redis)
Heavy GIS workloads are offloaded to background workers:
*   `process_bulk_cadastre_upload`: Parses, validates, and inserts large municipal shapefiles into PostGIS.
*   `compute_comparable_sales_matrix`: Runs multi-variable KNN algorithms over historical property sales.
*   `generate_raster_heatmap`: Uses Rasterio to generate spatial heatmaps (e.g., crime density, valuation density) and uploads to S3.

## 8. GIS Pipelines
*   **Vector Pipeline:** `PostGIS -> pg_tileserv / MapServer -> MapLibre (Browser)`
*   **Raster Pipeline:** `S3 (GeoTIFF) -> GDAL/Rasterio (FastAPI) -> MapLibre Image Source`
*   **Analysis Pipeline:** `FastAPI (Request) -> Celery Worker (Shapely/GeoPandas) -> PostGIS (Insert) -> WebSocket (Notify)`

## 9. AI Integrations
*   **Models:** Gemini 3.1 Pro (high-reasoning tasks, search grounding), Ollama (local offline analysis).
*   **Use Cases:** Translating complex municipal zoning by-laws into plain English constraints for specific Erf numbers; extracting structured JSON data from unstructured municipal PDFs.

## 10. Environment Setup (Local-First)
Local development relies entirely on `docker-compose`.
*   `db`: `postgis/postgis:16-3.4`
*   `redis`: `redis:7-alpine`
*   `localstack`: `localstack/localstack` (Mock S3 for raster storage)
*   `laravel`: PHP 8.3 + Nginx
*   `fastapi`: Python 3.11 + Uvicorn
*   `celery`: Python 3.11 Celery Worker

## 11. Deployment Strategy
*   **Containerization:** All services packaged as minimal Docker images.
*   **Cloud Agnostic:** Designed to deploy on Azure Container Apps, AWS ECS, or GCP Cloud Run.
*   **Database:** Managed PostgreSQL (e.g., Azure Flexible Server, Amazon RDS) with PostGIS enabled.
*   **CI/CD:** GitHub Actions configured to run Pytest (FastAPI), Pest (Laravel), and Jest (Next.js) before pushing images to a registry.

## 12. Risks and Gaps
*   **Python GIS Dependency Size:** GDAL and GeoPandas result in massive Docker image sizes. *Mitigation:* Use multi-stage builds and strict pip caching.
*   **Cross-Service Authentication:** Laravel and FastAPI must agree perfectly on JWT validation logic. *Mitigation:* Extract a shared auth middleware library or run behind a strict API Gateway (e.g., Kong).
*   **LocalStack Resource Usage:** Emulating AWS locally can be memory-intensive. *Mitigation:* Only spin up the S3 module of LocalStack.

## 13. Next Actions
1.  Establish the `/docs/architecture/service-boundaries.md` to define exact API contracts between Next.js, Laravel, and FastAPI.
2.  Define the PostGIS schema detailed in `/docs/gis/postgis.md`.
3.  Create the scaffolding for the `docker-compose.yml` to prove out the local-first database and redis layer.
