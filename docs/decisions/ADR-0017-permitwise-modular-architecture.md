<!--
FILE: docs/decisions/ADR-0017-permitwise-modular-architecture.md
PURPOSE: Candidate ADR evaluating PermitWise module integration vs microservices rewrite.
LAST-VERIFIED: 2026-10-14
AUTHORITY: High (Candidate Architecture Decision Record)
-->

# ADR-0017: PermitWise Internal Domain Module vs Microservices Rewrite

- **Status:** Proposed (Gate 2 Pending)
- **Decision date:** 2026-10-14
- **Owners:** Lead AI Architect, Staff Backend Engineer
- **Related issues/specs:** `CONFLICT-012`, `FEAT-PERM-001`, `PBI-026`, `ARCHITECTURE.md`
- **Evidence:** `server.ts` (8,672 lines), `src/services/`, PermitWise Seed Briefs 05, 27, 29

## Context

PermitWise seed briefs 05 (`System_Architecture.md`), 27 (`Backend_Microservice_Boundaries.md`), and 29 (`Event_Driven_Architecture.md`) propose re-architecting the backend into 6 standalone microservices (Auth, Property, Spatial Analysis, Billing, AI Agents, Report Generation) communicating over an asynchronous event bus (RabbitMQ / Kafka / Redis PubSub).

Conversely, CapeWise is currently a high-performance Express 5 modular monolith (`server.ts`) with service-layer encapsulation in `src/services/`, direct TypeScript type-safety across boundaries, and in-process spatial computation via `@turf/turf` and PostGIS connection pools. Splitting the system into distributed microservices would require distributed transactions, remote network calls between spatial and auth layers, multi-container deployment orchestration, and complex failure modes without a demonstrated scale requirement.

Confirmed User Decision #1 dictates: **"PermitWise is an integrated CapeWise module."**

## Decision drivers

1. **Trunk and Operational Stability:** CapeWise is already functioning as a unified production app; a greenfield microservices split would halt ongoing product delivery.
2. **Low-Latency Spatial Joins:** Spatial calculations (zoning intersections, setback buffering) require co-located PostGIS pools and memory-cached cadastral layers. Remote HTTP hops between an "Auth service", "Property service", and "Spatial service" would destroy interactive map response times (<200ms target).
3. **Team Topology & Cognitive Load:** Operating 6 independent services, pipelines, and distributed tracing is unviable for the current development velocity.
4. **Clean Domain Boundaries:** Need clear modular separation so PermitWise logic does not pollute general MapLibre or cadastral viewers.

## Considered options

| Option | Benefits | Costs and risks | Consequences |
|---|---|---|---|
| **A: 6 Standalone Microservices (Seed Brief Proposal)** | Independent scalability per service; polyglot languages possible. | Extreme operational complexity, network latency on spatial joins, distributed transaction failures, breaks Confirmed Decision #1. | REJECTED: Premature optimization, high failure risk. |
| **B: Separate Frontend App + Shared Backend** | Standalone UI brand for PermitWise. | Duplicates MapLibre canvas, user authentication state, session cookies, and hosting costs. | REJECTED: Fails single-app mandate. |
| **C: Dedicated Internal Domain Module in Express Monolith (Recommended)** | Zero network latency, full TypeScript compile-time safety, reuses spatial engines (`SpatialComputationService`, `ZoningEnvelopeMassingService`), single deployment artifact. | Monolith file size must be guarded; requires disciplined directory boundaries. | **PROPOSED**: Clean encapsulation in `src/services/permitwise/` and `docs/features/permitwise/`. |

## Decision

Adopt **Option C**: Encapsulate all PermitWise permitting, zoning departure screening, and opportunity calculations inside a dedicated domain directory:
- Backend: `src/services/permitwise/` (e.g. `PermitFeasibilityService.ts`, `DepartureRiskService.ts`, `OpportunityMatrixService.ts`).
- Routing: Mount under a scoped Express router `/api/permitwise/*` in `server.ts`, delegating to controllers in `src/controllers/permitwise/`.
- Frontend: Dedicated "Permit Feasibility" drawer tab inside `src/components/layout/RightDetailDrawer.tsx` and custom overlay layers on the primary MapLibre viewport.
- Shared Services: PermitWise consumes existing core engines (`src/services/SpatialComputationService.ts`, `src/services/planning/ParcelPotentialService.ts`, `src/agent-core/`) directly via local imports.

## Invariants / security implications

- **Tenancy:** Every PermitWise endpoint must pass through `RequireAuth` and `TenantAuthGuard` middleware, enforcing three-role RBAC (`standard_user`, `tenant_admin`, `super_admin`).
- **Server Authorization:** Client requests never calculate departure verdicts; all statutory assessments execute server-side.
- **Coordinate Boundary:** All spatial inputs and outputs must strictly adhere to EPSG:4326 `[lng, lat]` ordering (ADR-002).

## Rollout and rollback

- **Rollout:** Introduce `src/services/permitwise/` behind a feature flag `VITE_ENABLE_PERMITWISE=false`. Expose only when verified by domain tests.
- **Rollback:** Disable feature flag; zero database schema rollbacks required if Drizzle tables are additive.

## Verification

- `npm run test:quality` passes with zero regressions in existing spatial tests.
- Unit tests in `src/services/permitwise/__tests__/` verify DMS 2015 departure rule outputs against known cadastral parcels.
- API route tests verify strict 401/403 rejection for unauthenticated / cross-tenant requests.

## Consequences and follow-up

- **Positive:** Maximum code reuse, immediate time-to-market, zero distributed network latency.
- **Negative:** `server.ts` routing surface grows; requires modular route mounting (`app.use('/api/permitwise', permitwiseRouter)`).
- **Follow-up:** Author `FEAT-PERM-001` through `FEAT-PERM-004` under `docs/features/permitwise/`.
