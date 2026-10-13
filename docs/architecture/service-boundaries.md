<!--
FILE: docs/architecture/service-boundaries.md
PURPOSE: Historical conceptual service boundaries specification (Next.js / Laravel / FastAPI).
LAST-VERIFIED: 2026-10-09
LIFECYCLE: HISTORICAL / CONCEPTUAL PROPOSAL
CANONICAL-PRODUCTION-BOUNDARIES: ARCHITECTURE.md, docs/API_CONTRACTS.md, docs/specifications/02-TECHNICAL-REQUIREMENTS.md
-->

# Service Boundaries & API Contracts (Historical Conceptual Proposal)

> [!WARNING]
> **HISTORICAL / CONCEPTUAL ARCHITECTURE PROPOSAL**
> This document describes boundaries for an unadopted heterogeneous microservices architecture (Next.js + Laravel 11 + FastAPI).
> **Production Service Boundaries:** CapeWise is implemented as a **Vite/React SPA** communicating with an **Express 5 API (`server.ts`)**, leveraging direct **PostGIS / Drizzle ORM** queries and **Firebase / Firestore**.
> Consult [`docs/API_CONTRACTS.md`](../API_CONTRACTS.md) and [`docs/specifications/02-TECHNICAL-REQUIREMENTS.md`](../specifications/02-TECHNICAL-REQUIREMENTS.md) for actual API routes and contracts.

## 1. Overview
This document defines the strict service boundaries, responsibilities, and communication protocols between the three primary applications in the heterogeneous stack: the **Next.js Frontend**, the **Laravel Business API**, and the **FastAPI Spatial Engine**.

## 2. Core Philosophy
*   **No Direct Database Access from Frontend:** The Next.js application *never* connects directly to PostgreSQL or Redis.
*   **Domain-Driven Separation:** Laravel owns "Who" and "How much" (Tenants, Users, Billing). FastAPI owns "Where" and "What" (Geometry, Projections, Analytics).
*   **Stateless Communication:** All inter-service communication utilizes standard REST over HTTP/HTTPS with Bearer JWTs, or Redis for async job queuing.

## 3. The Services

### A. Presentation Layer (Next.js)
*   **Role:** Client-side rendering, map viewport management, user interaction.
*   **Ingress:** Port `3000` (Local) / HTTPS 443 (Prod).
*   **Communicates With:**
    *   Laravel API (for user profile, saving drawings, fetching projects).
    *   FastAPI (for real-time spatial analytics, buffering, spatial AI chats).
    *   MapServer/pg_tileserv (for raw vector/raster tiles).

### B. Business & Tenant API (Laravel 11)
*   **Role:** Tenant administration, subscription gating, relational CRUD.
*   **Ingress:** Port `8000` (Local).
*   **Database Access:** Read/Write to PostgreSQL (relational tables: `users`, `tenants`, `subscriptions`, `projects`).
*   **Responsibilities:**
    *   JWT Validation and Tenant context injection.
    *   CRUD operations for workspaces, user invitations, and saved map states.
    *   Stripe/Payment gateway webhooks.

### C. Spatial Engine (FastAPI)
*   **Role:** High-performance spatial math, GeoPandas DataFrame manipulation, AI Orchestration.
*   **Ingress:** Port `8080` (Local).
*   **Database Access:** Read/Write to PostgreSQL (spatial tables: `parcels`, `zoning`, `spatial_indices`).
*   **Responsibilities:**
    *   `POST /api/spatial/buffer`: Calculates topological buffers.
    *   `POST /api/spatial/intersect`: Determines which parcels fall within a drawn polygon.
    *   `POST /api/ai/zoning-report`: Dispatches AI grounding tasks based on spatial intersections.
    *   Dispatching long-running jobs to Celery.

## 4. Cross-Service Authentication
To prevent unauthorized access between services (e.g., someone hitting the FastAPI endpoints directly without a tenant):

1.  **Client -> Service:** The Next.js client passes the Firebase JWT in the `Authorization: Bearer <token>` header to both Laravel and FastAPI.
2.  **Verification:** Both Laravel and FastAPI independently verify the signature of the JWT using Google's public JWKS.
3.  **Service -> Service (Internal):** If Laravel needs to request a spatial calculation from FastAPI (e.g., during a background billing audit), it signs a short-lived internal JWT using a shared HS256 secret (`INTERNAL_API_KEY`), which FastAPI validates via a specific dependency injection route.

## 5. API Routing Example (Nginx API Gateway)

To avoid CORS nightmares and simplify the Next.js client, an Nginx reverse proxy sits in front of the services:

*   `GET /api/v1/users/me` -> Routes to **Laravel** (`:8000`)
*   `POST /api/v1/projects` -> Routes to **Laravel** (`:8000`)
*   `POST /api/v1/spatial/buffer` -> Routes to **FastAPI** (`:8080`)
*   `GET /api/v1/tiles/{z}/{x}/{y}.pbf` -> Routes to **pg_tileserv** (`:7800`)

## 6. Risks & Tradeoffs
*   **Network Latency:** Internal HTTP calls between Laravel and FastAPI add ~5-15ms. *Mitigation:* Minimize Service-to-Service sync calls. The client should orchestrate calls to the correct service directly via the API Gateway.
*   **Schema Synchronization:** Both Laravel and FastAPI connect to the same PostgreSQL database. *Decision:* Laravel owns the Database Migrations (using Phinx or Eloquent Migrations). FastAPI treats the database as read-heavy or strictly writes to spatial-specific tables to avoid migration conflicts.

## 7. Next Actions
*   Create OpenAPI (Swagger) specifications for both the Laravel and FastAPI services.
*   Document the asynchronous task payloads in `/docs/backend/celery.md`.
