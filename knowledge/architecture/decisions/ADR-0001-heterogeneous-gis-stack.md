# Architecture Decision Record
## ADR-0001: Migration to Heterogeneous GIS Stack

**Status:** Accepted
**Date:** 2026-07-04
**Authors:** Principal GIS Architect

### 1. Context
The Cape Town Urban Property Intelligence platform began as a rapid prototype using a monolith-like Backend-as-a-Service approach (Next.js + Firebase Auth + Firestore). While this allowed fast UI iteration, GIS operations require intense, CPU-bound topological math (e.g., spatial joins, buffering, walkability routing). Firestore does not support complex spatial queries natively, and attempting to perform heavy geoprocessing within the Node.js/Next.js thread pool leads to UI freezing and Vercel timeout errors. Furthermore, business logic (billing, tenant administration) is becoming intertwined with mapping logic.

### 2. Problem
We need an architecture that supports:
1. High-performance, true spatial querying (not just bounding boxes).
2. CPU-intensive background tasks that don't block the API.
3. Strict multi-tenant data isolation.
4. Local-first reproducibility without cloud vendor lock-in.

### 3. Decision
We will migrate to a **Heterogeneous GIS SaaS Stack**:
*   **Spatial Data Engine:** PostgreSQL + PostGIS (Replacing Firestore for spatial data).
*   **Business & Tenant API:** Laravel 11 (PHP) to handle relational data, subscriptions, and RBAC.
*   **Spatial Processing Engine:** FastAPI (Python) to leverage the scientific GIS ecosystem (GeoPandas, Shapely, Pyproj).
*   **Asynchronous Jobs:** Celery + Redis to handle long-running geospatial tasks (raster heatmap generation, bulk cadastre uploads).

### 4. Alternatives Considered
*   **Node.js Monolith (Express + Turf.js):** Rejected. Turf.js is excellent for client-side math but lacks the vast ecosystem and performance of Python's GDAL/GEOS bindings for enterprise-scale intersections. Node.js is single-threaded and ill-suited for 10-minute geoprocessing tasks.
*   **Firebase Extensions (e.g., Geofire):** Rejected. Geofire only supports basic point-radius queries via geohashes. It cannot handle polygon intersections, which is mandatory for zoning overlap analysis.
*   **Go Monolith:** Rejected. While Go is incredibly fast for tile serving and API routing, its GIS ecosystem is immature compared to Python. We will use Go specifically for tile serving (`pg_tileserv`) but not for complex geoprocessing.

### 5. Consequences
*   **Positive:** Massive performance increase for spatial queries. Decoupled architecture allows independent scaling (e.g., scaling up Celery workers during municipal data imports). Enables true local development parity.
*   **Negative:** Increased infrastructure complexity. Requires deploying and monitoring multiple containers (PHP, Python, PostgreSQL, Redis) instead of relying purely on serverless BaaS.
*   **Negative:** Team must maintain knowledge across three languages (TypeScript, PHP, Python).

### 6. Risks
*   **JWT Propagation:** Cross-service authentication requires strict discipline to ensure Laravel and FastAPI independently verify the exact same Firebase JWKS payloads.
*   **Data Migration:** Transitioning existing prototype drawings from Firestore into PostGIS geometries requires a carefully scripted ETL pipeline.

### 7. Related ADRs
*   *None yet.* (Future: Vector Tile Engine Selection, AI Orchestration Layer).
