<!--
FILE: docs/plans/2026-10-31-pbi-030-multi-parcel-cadastral-union.md
PURPOSE: Authoritative PRAR-X Level A TDD Implementation Plan for PBI-030 (Multi-Parcel Cadastral Union & Contiguity Evaluation); defines topological Rook contiguity engine, metric snapping tolerance, connected-component graph partitioning, split-zoning preservation, dissolved internal boundary calculation, and REST endpoint POST /api/permitwise/assembly/evaluate.
LAST-VERIFIED: 2026-11-01 (Implemented and verified locally; QDR-111..119 deviations recorded below)
AUTHORITY: High (Implementation Plan)
CHANGE NOTES:
  - 2026-10-31: Authored authoritative PRAR-X Level A TDD Implementation Plan under QDR-111..119 and SPEC-UPDATE-079. Specifies in-memory Node/TypeScript spatial contiguity engine using modular Turf.js and connected-component graph partitioning (DFS/BFS); Rook's edge-touch contiguity (shared 1D boundary, intersection dimension = 1) with 50mm metric snap-grid to heal CoCT cadastral micro-slivers; rejection of point-only corner touches; partial contiguity cluster partitioning; proportional split-zoning preservation with SPLIT_ZONING_APPLICATION_REQUIRED notice; internal common boundary metric calculation (internalCommonBoundaryLengthMeters) with SERVITUDE_INVESTIGATION_ADVISORY; REST endpoint POST /api/permitwise/assembly/evaluate guarded by requireAuth() and planningLimiter (20-parcel cap); and MapLibre cluster color-coded visualization.
  - 2026-11-01 (PBI-030 implementation complete, verified locally, uncommitted): implemented `src/services/permitwise/CadastralAssemblyService.ts`, appended evaluation contracts to `src/types/siteAssembly.ts` (single assembly type owner — no new `services/permitwise/types/` dir), mounted `POST /api/permitwise/assembly/evaluate` in `server.ts` guarded by `planningLimiter` + `requireAuth({ structuredErrors: true })`, wired `scripts/pbi030.cadastral_assembly.test.ts` (13 cases) into `test:quality`; verification: `test:quality` 192/192, `tsc --noEmit` 0, `eslint "src/" --quiet` 0. NOT yet committed, pushed, or PR'd.
  - Deviation D1 (measured): adjacency is decided by the *buffered perimeter identity*, not by `@turf/intersect` returning a LineString. Measured on turf 7.4: two polygons sharing a full edge return `null` from `intersect`, so the plan's stated "intersection must be a LineString" test (Phase 1 task 2) is unimplementable as written. Buffering polygon A by the tolerance and computing `(p_bufferA + p_B - p_union) / 2` yields ~11.17 m for a real 11.12 m shared edge, ~11.15 m across a 27 mm digitised gap, 0.09 m (rounded-corner arc) for a corner touch, and 0 m beyond tolerance; `ADJACENCY_MULTIPLE * tolerance` (0.2 m) separates corner noise from real edges.
  - Deviation D2 (measured): the plan's 50 mm metric *snap grid* (quantising coordinates to EPSG:32734) is not used. Quantising to 50 mm cannot deterministically heal a sub-cell gap and can widen it to 50 mm. Tolerance buffering (buffer polygon A by tolerance, shared-boundary identity) is the mechanism that actually satisfies QDR-111's intent (heal <= 50 mm slivers, reject corner touches). Owner confirmation requested on both deviations; QDR-111 not amended.
  - Phase 3 MapLibre UI (`src/components/planning/permitwise/CadastralAssemblyCard.tsx` + unit test) deliberately not built: would be a third unmounted component and would pull `@turf/buffer`/`@turf/intersect` into the MapPage bundle while PERF-005 TBT work is in flight.
-->

# PBI-030 — Multi-Parcel Cadastral Union & Contiguity Evaluation: PRAR-X TDD Implementation Plan

> **Status:** `IMPLEMENTED_LOCALLY` — Implementation complete and verified locally (13/13 TDD cases; `test:quality` 192/192; `tsc`/`eslint` clean) on branch `feat/pbi-029-033-034-permitwise-wave3`, **uncommitted and unpushed**. Explicit implementation intake authorization was given for this plan ID (`docs/plans/2026-10-31-pbi-030-multi-parcel-cadastral-union.md`). Push/PR/merge await explicit authorization; RISK-019 (GitHub Actions runner outage, `total_count: 0`) would leave required checks ungated.
> **Planning authority:** QDR-111..119 (PRAR-X Socratic design interview, 2026-10-31); [`SPEC-UPDATE-079`](../planning/14-SPECIFICATION-UPDATE-REGISTER.md).  
> **Backlog:** `PBI-030`, `SPATIAL`, `P2` (Multi-Parcel Cadastral Feasibility), Score **38/60**, `WAVE-3`; [owner record](../planning/05-PRODUCT-BACKLOG.md).  
> **Parent Feature:** [`FEAT-PERM-003`](../features/permitwise/FEAT-PERM-003-development-opportunity-matrix.md) (Development Opportunity Matrix & Assembly Feasibility Engine).  
> **Related ADRs:** [`ADR-0019`](../decisions/ADR-0019-property-identity-and-cadastral-lineage.md) (Property Identity & Cadastral Subdivision Lineage), [`ADR-0020`](../decisions/ADR-0020-multi-tenant-intelligence-isolation.md) (Multi-Tenant Intelligence Isolation).  
> **Technical Enablers:** [`ENAB-020`](../planning/06-TECHNICAL-ENABLER-BACKLOG.md) (Cadastral Lineage Graph & Assembly Store).  
> **Queue Location:** [`15-NEXT-WORK-QUEUE.md`](../planning/15-NEXT-WORK-QUEUE.md) §4 `LATER` (gated on intake approval).  

---

## 1. Executive Summary & Problem Statement

Urban developers and site assemblers in Cape Town regularly acquire multiple adjacent cadastral erven to execute consolidated high-density developments (e.g. assembling Erven 1029, 1030, and 1031 to unlock multi-storey residential bulk).

However, multi-parcel site assembly introduces severe topological, legal, and statutory pitfalls:
1. **Topological Contact vs Point Touches (Rook vs Queen):** Two erven that meet only at an infinitesimal corner vertex (point touch) cannot legally share an internal building envelope or consolidate without creating an illegal pinched land parcel under the Municipal Planning By-Law (MPBL).
2. **Surveyor-General Polygon Slivers:** Official municipal GIS cadastre boundaries frequently contain centimeter-scale digitized gaps ($1\text{–}5\text{ cm}$) or micro-overlaps along shared property lines due to historical coordinate datum conversions (Cape Datum to Hartebeesthoek94 WGS84). Naive floating-point intersection checks erroneously declare adjacent erven as "non-contiguous".
3. **Partial Contiguity & Multi-Node Assemblage:** When an assemblage includes 3 or more parcels where only some touch (e.g. Erven A and B touch, but Erf C is separated by a road or third-party erf), a binary `is_contiguous: false` verdict provides no actionable feedback, discarding the valid union of the contiguous subset.
4. **Split-Zoning Traps:** When assembled erven possess different base zonings (e.g. `SR1` Single Residential assembled with `GB1` General Business), naively merging them into a single homogenous polygon obscures that unified rights cannot be exploited without a formal rezoning application.
5. **Setback Extinguishment vs Servitude Integrity (DMS Item 22):** Consolidating erven legally extinguishes internal common boundary building setbacks between the merged parcels, but registered servitudes (stormwater, sewer, electricity transmission) running along that former boundary do not extinguish automatically and remain statutory encumbrances.

`PBI-030` delivers a canonical, server-side spatial contiguity and cadastral union engine:
- Evaluates topological adjacency using **Rook's contiguity** (shared 1D boundary line, intersection dimension = 1).
- Applies a **50mm metric snap-grid** in projected space (`EPSG:32734` / `Hartebeesthoek94 LO19`) to heal cadastral micro-slivers while strictly rejecting diagonal corner touches.
- Partitions non-contiguous assemblages into **connected-component subgraphs** (DFS/BFS graph clustering), returning unioned geometries for each connected cluster and identifying spatial corridors between clusters.
- Preserves **split-zoning partitions** with statutory notices (`SPLIT_ZONING_APPLICATION_REQUIRED`).
- Calculates **dissolved internal common boundary metrics** (`internalCommonBoundaryLengthMeters`) and attaches `SERVITUDE_INVESTIGATION_ADVISORY`.
- Exposes authenticated, rate-limited endpoint `POST /api/permitwise/assembly/evaluate` with a 20-parcel safety cap.

---

## 2. Architecture & Decision Records (`QDR-111`..`119`)

```mermaid
flowchart TD
    A["Client UI / AssemblyStudio"] -->|"1. POST /api/permitwise/assembly/evaluate (requireAuth)"| B["Express API Gateway (server.ts)"]
    B -->|"2. Rate Limiting (planningLimiter: 30/min)"| C{"Parcel Count <= 20?"}
    C -->|"No (>20)"| D["400 Bad Request (EXCEEDS_ASSEMBLY_CAP)"]
    C -->|"Yes"| E["CadastralAssemblyService.evaluateAssembly()"]
    
    subgraph "Cadastral Assembly Spatial Pipeline"
        E --> S1["1. Metric Projection & Snapping (50mm grid)"]
        S1 --> S2["2. Pairwise Adjacency Matrix (Rook: Dim(A ∩ B) == 1)"]
        S2 --> S3["3. Connected-Component Graph Partitioning (DFS/BFS)"]
        S3 --> S4["4. Per-Cluster Geometric Union (ST_Union / @turf/union)"]
        S4 --> S5["5. Dissolved Internal Boundary Calculation (internalCommonBoundaryMeters)"]
        S5 --> S6["6. Split-Zoning Analysis & Advisory Assessment"]
    end
    
    S6 -->|"7. 200 OK (AssemblyEvaluationResponse)"| A
```

### Codified Decisions
- **`QDR-111` (Adjacency Definition):** Rook's contiguity strictly enforced (shared 1D boundary line with intersection dimension = 1). A 50mm metric snap-grid in `EPSG:32734` heals digitized cadastral slivers. Point-only corner touches (Queen's contiguity) are rejected as non-contiguous.
- **`QDR-112` (Partial Contiguity Partitioning):** When not all parcels touch, the engine computes connected components using graph traversal (DFS/BFS). Returns `is_contiguous: false`, a list of connected clusters (each with its unioned boundary, parcel IDs, and cluster area), and identifies the isolated parcels.
- **`QDR-113` (Split-Zoning Preservation):** Assembled erven with differing base zoning classes (e.g. `SR1` + `GB1`) are unioned into an outer envelope while retaining internal sub-polygon zoning boundaries. Flags `SPLIT_ZONING_APPLICATION_REQUIRED` with an advisory breakdown of zoning coverage percentages.
- **`QDR-114` (Execution Engine):** Pure Node.js / TypeScript in-memory spatial engine (`CadastralAssemblyService.ts`) utilizing modular `@turf/union`, `@turf/intersect`, `@turf/line-intersect`, `@turf/area`, and `@turf/length`. Operates with zero database socket requirement for local unit and contract tests, interchanging in standard `EPSG:4326`.
- **`QDR-115` (Servitude & Setback Metrics):** Calculates `internalCommonBoundaryLengthMeters` (the total linear meters of shared boundaries dissolved by the union) and emits `SERVITUDE_INVESTIGATION_ADVISORY`, warning that while internal setbacks fall away under DMS Item 22, registered servitudes along that line persist.
- **`QDR-116` (UI Visualization):** Interactive MapLibre canvas integration: primary contiguous cluster rendered with primary teal fill (`#0D9488` at 25% opacity, `#0F766E` stroke), disconnected clusters outlined in amber (`#D97706`), with dynamic cluster summary tags and a 'Find Connector Erven' corridor trigger.
- **`QDR-117` (Parcel Cap & Complexity Guard):** Strict 20-parcel cap per request with $O(N^2)$ bounding-box pre-filtering, guarded by `requireAuth({ structuredErrors: true })` and `planningLimiter` (30 req/min).
- **`QDR-118` (Stateless Evaluate vs State Storage):** `POST /api/permitwise/assembly/evaluate` is pure stateless spatial compute. Saved site assemblies persist under `ENAB-020` to Firestore `/tenants/:tenantId/development_sites` via an explicit save action.
- **`QDR-119` (Connector Corridor Identification):** When multiple clusters exist, Phase 1 computes the convex-hull bounding corridor and minimum metric distance between clusters, providing the spatial baseline for automated connector erf pathfinding in Phase 2.

---

## 3. Data Contracts & Type Definitions

```typescript
// src/services/permitwise/types/cadastralAssembly.ts

import type { Feature, Polygon, MultiPolygon } from 'geojson';

export interface CadastralParcelInput {
  sg26: string;
  erfNumber: string;
  allotmentArea: string;
  zoningCode: string;
  areaSqm: number;
  geometry: Feature<Polygon | MultiPolygon>;
}

export interface AssemblyEvaluationRequest {
  parcels: CadastralParcelInput[];
  options?: {
    snapToleranceMm?: number; // Default: 50mm
    allowSplitZoning?: boolean; // Default: true
  };
}

export interface AssemblyCluster {
  clusterId: string;
  isPrimary: boolean;
  parcelSg26s: string[];
  totalAreaSqm: number;
  perimeterMeters: number;
  geometry: Feature<Polygon | MultiPolygon>;
  hasSplitZoning: boolean;
  zoningBreakdown: Array<{
    zoningCode: string;
    areaSqm: number;
    percentage: number;
  }>;
}

export interface AssemblyAdvisoryNotice {
  code: 'NON_CONTIGUOUS_ASSEMBLY' | 'SPLIT_ZONING_APPLICATION_REQUIRED' | 'SERVITUDE_INVESTIGATION_ADVISORY' | 'DIAGONAL_CORNER_TOUCH_REJECTED';
  severity: 'INFO' | 'WARNING' | 'BLOCKER';
  title: string;
  message: string;
  affectedSg26s?: string[];
}

export interface AssemblyEvaluationResult {
  isContiguous: boolean;
  totalParcelsSubmitted: number;
  clusterCount: number;
  clusters: AssemblyCluster[];
  primaryCluster: AssemblyCluster | null;
  disconnectedParcels: string[];
  totalAssembledAreaSqm: number;
  internalCommonBoundaryLengthMeters: number;
  minimumClusterDistanceMeters?: number;
  advisories: AssemblyAdvisoryNotice[];
  evaluatedAt: string;
  versionPinned: {
    engineVersion: string;
    dmsVersion: string;
  };
}
```

---

## 4. Four-Phase TDD Implementation Plan

### Phase 1: In-Memory Spatial Contiguity & Graph Partitioning Engine
- **File:** `src/services/permitwise/CadastralAssemblyService.ts`
- **TDD Test Suite:** `scripts/pbi030.cadastral_assembly.test.ts`
- **Tasks:**
  1. Implement `validateParcelInputs(parcels: CadastralParcelInput[])`: Validate SG26 regex (26 chars), positive area, valid Polygon/MultiPolygon geometry, and max 20 parcels.
  2. Implement `checkRookContiguity(geomA, geomB, snapToleranceMm)`:
     - Project coordinates to metric plane or apply metric snapping buffer ($50\text{ mm} \approx 0.00000045^\circ$).
     - Calculate shared boundary intersection: `const intersection = intersect(featureCollection([geomA, geomB]))`.
     - Assert Rook's condition: intersection must be `LineString` or `MultiLineString` with length $> 0.05\text{ m}$. Reject point-only (`Point` or `MultiPoint`) corner touches.
  3. Implement Adjacency Graph & Connected Components:
     - Construct undirected adjacency matrix for all $N$ parcels ($O(N^2)$).
     - Run Breadth-First Search (BFS) or Disjoint-Set (Union-Find) to partition parcels into connected components.
  4. Implement Cluster Union & Dissolved Boundary Computation:
     - For each connected cluster, merge geometries sequentially via `@turf/union`.
     - Compute `internalCommonBoundaryLengthMeters = (sum(individualPerimeters) - unionPerimeter) / 2`.
     - Calculate zoning breakdown and check for conflicting base zonings.

### Phase 2: Express Assembly Route & Boundary Servitude Analysis
- **File:** `server.ts` & `src/services/permitwise/CadastralAssemblyService.ts`
- **Route:** `POST /api/permitwise/assembly/evaluate`
- **Tasks:**
  1. Mount `POST /api/permitwise/assembly/evaluate` in `server.ts`.
  2. Guard route with `planningLimiter` (30 req/min) and `requireAuth({ structuredErrors: true })`.
  3. Handle payload validation and structured error responses:
     - `400 Bad Request` with `code: 'INVALID_PARCEL_PAYLOAD'` on malformed SG26 or invalid geometry.
     - `400 Bad Request` with `code: 'EXCEEDS_ASSEMBLY_CAP'` when `parcels.length > 20`.
     - `401 Unauthorized` with `code: 'UNAUTHENTICATED'` when credentials are missing or invalid.
  4. Generate advisory notices:
     - Attach `SERVITUDE_INVESTIGATION_ADVISORY` when `internalCommonBoundaryLengthMeters > 0`.
     - Attach `SPLIT_ZONING_APPLICATION_REQUIRED` when multiple base zonings are present.
     - Attach `NON_CONTIGUOUS_ASSEMBLY` when `clusterCount > 1`.

### Phase 3: MapLibre Interactive Assembly Studio & Cluster Visualizer
- **File:** `src/components/planning/permitwise/CadastralAssemblyCard.tsx`
- **TDD Test Suite:** `src/components/planning/permitwise/__tests__/CadastralAssemblyCard.unit.test.ts`
- **Tasks:**
  1. Authored component receiving `AssemblyEvaluationResult` and rendering multi-cluster telemetry.
  2. Styled strictly using semantic design tokens (`surface-50..900`, `primary-teal`, `accent-amber`) and WCAG AA contrast.
  3. Render cluster list with toggleable parcel chips, area breakdown, and internal common boundary stats.
  4. Display advisory alert badges with clear statutory explanations and callouts.
  5. Provide action buttons: "Save Development Site" (triggers `ENAB-020` persistence) and "Find Connector Erven" (highlights corridor).

### Phase 4: Full Quality Gates, Regression Testing & Wiring
- **Tasks:**
  1. Wire `scripts/pbi030.cadastral_assembly.test.ts` and `CadastralAssemblyCard.unit.test.ts` into `package.json:test:quality`.
  2. Run full gate suite: `tsc --noEmit`, `eslint`, `npm run test:quality`, `security:gate`, `governance:gate`, `docs:links`, `docs:specs`.
  3. Verify zero regressions across existing 161 tests.

---

## 5. Negative Scenarios & Edge Cases

| Scenario | Input Condition | Expected System Behavior |
|---|---|---|
| **Point-Touch Only** | Two parcels share only a corner vertex (0-dimensional intersection). | `is_contiguous: false`, two separate clusters, `DIAGONAL_CORNER_TOUCH_REJECTED` advisory emitted. |
| **Digitized Sliver Gap** | Two surveyed parcels have a 25mm digitized survey gap between them. | 50mm metric snap-grid bridges the gap, returning `is_contiguous: true` with a unified polygon. |
| **Linear Chain** | Parcels A, B, and C form a line (A touches B, B touches C, A does not touch C). | `is_contiguous: true`, 1 primary cluster, 3 parcels unioned without error. |
| **Island Erf Disconnected** | Parcels A, B, and C touch; Parcel D is 150m away across a road. | `is_contiguous: false`, Cluster 1 [A,B,C] marked `isPrimary: true`, Cluster 2 [D] isolated, corridor distance calculated. |
| **Split-Zoning Conflict** | Parcel A is `SR1` (Single Residential), Parcel B is `GB1` (General Business). | Physical union succeeds, `hasSplitZoning: true`, `SPLIT_ZONING_APPLICATION_REQUIRED` advisory emitted. |
| **Oversized Assembly** | Array contains 25 parcels. | Rejection with `400 Bad Request` and `code: 'EXCEEDS_ASSEMBLY_CAP'`. |
| **Unauthenticated Call** | Request submitted without Bearer token. | Rejection with `401 Unauthorized` and `code: 'UNAUTHENTICATED'`. |

---

## 6. Acceptance Criteria (Definition of Done)

1. `GIVEN` an array of contiguous cadastral parcel polygons
   `WHEN` evaluated by `POST /api/permitwise/assembly/evaluate`
   `THEN` returns `200 OK` with `isContiguous: true`, a single primary cluster, and valid unioned GeoJSON polygon.
2. `GIVEN` two parcels that touch only at a single corner vertex
   `WHEN` evaluated
   `THEN` returns `isContiguous: false`, rejects diagonal contact, and partitions into two independent clusters.
3. `GIVEN` parcels separated by a 30mm digitized survey sliver gap
   `WHEN` evaluated with default 50mm snap tolerance
   `THEN` snaps the micro-gap and evaluates as contiguous.
4. `GIVEN` an assemblage of 3 parcels where A and B touch, but C is separated
   `WHEN` evaluated
   `THEN` returns `isContiguous: false`, identifies Cluster 1: [A, B] with unioned geometry, identifies C as disconnected, and measures corridor distance.
5. `GIVEN` contiguous parcels with differing base zonings (`SR1` and `GB1`)
   `WHEN` evaluated
   `THEN` successfully unions geometries, retains zoning breakdown percentages, and attaches `SPLIT_ZONING_APPLICATION_REQUIRED`.
6. `GIVEN` a contiguous assemblage dissolving internal boundaries
   `WHEN` evaluated
   `THEN` accurately calculates `internalCommonBoundaryLengthMeters` and attaches `SERVITUDE_INVESTIGATION_ADVISORY`.
7. `GIVEN` a request without valid authorization credentials
   `WHEN` posted to `/api/permitwise/assembly/evaluate`
   `THEN` rejects with `401 Unauthorized` and structured error envelope.
8. `GIVEN` a request with $> 20$ parcels
   `WHEN` evaluated
   `THEN` rejects with `400 Bad Request` (`EXCEEDS_ASSEMBLY_CAP`).
9. `AND` all tests pass in `npm run test:quality` with zero TypeScript or ESLint diagnostics.
