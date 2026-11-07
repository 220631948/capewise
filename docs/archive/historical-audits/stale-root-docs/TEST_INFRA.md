<!--
FILE: docs/archive/historical-audits/stale-root-docs/TEST_INFRA.md
PURPOSE: Historical or superseded documentation retained as evidence, not current instruction.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# CapeWise Urban Property Intelligence Platform — Test Infrastructure Specification

> **Document Version:** 1.0.0  
> **Status:** Authoritative  
> **Verified Date:** 2026-09-28  
> **Target Platform:** CapeWise Urban Property Intelligence & Geospatial Decision Platform (MapLibre GL JS / Express 5 / Node.js 22 / TypeScript 5.8)

---

## 1. Executive Overview

The CapeWise Test Infrastructure guarantees continuous verification of the 5-layer decoupled spatial intelligence fabric:
1. **Viewport & Spatial Presentation Layer**: MapLibre GL JS / Deck.gl canvas, RightDetailDrawer, and floating SpatialCommandBar.
2. **Gateway & Federation Layer**: Express 5 gateway exposing `/api/proxy` (domain allowlisting, SSRF guards), `/api/spatial/catalog`, `/api/spatial/catalog/health`, and `/api/context/*` endpoints.
3. **Agent Core Layer**: Hybrid DAG spatial intelligence engine (`src/agent-core`) with dual-mode planning (`gemini-3-flash-preview` formulation + deterministic fallback), strict DAG validation, and anti-hallucination evidence grounding.
4. **Multi-Engine Spatial Compute Layer**: Client-side geodesic buffering (`@turf/turf`) and backend statutory Development Management Scheme (DMS 2015) 3D zoning envelope massing (`ZoningEnvelopeMassingService`).
5. **Data Fabric & Governance Layer**: Centralized `DataGovernor` enforcing 0.01° grid snapping (~1.1km), request coalescing, true LRU caching, fail-soft stale serving, and Null-Island `[0,0]` defenses across upstream spatial feeds.

---

## 2. Test Execution Harness & Runner Protocol

The primary verification suite is implemented as a standalone, deterministic TypeScript harness runnable without requiring external test runners:

```bash
# Primary E2E Test Suite Execution
npx tsx scripts/e2e-spatial-platform.test.ts

# Complementary Specialist Test Suites
npx tsx scripts/test_spatial_context_providers.ts
npx tsx scripts/test_zoning_envelope_massing.ts
npx tsx --test scripts/security-guardrails.test.ts scripts/auth-guard.test.ts

# Static Type & Linter Verification
npm run lint
```

### Exit Codes & CI Invariants
- **Exit Code `0`**: All assertions passed cleanly across all 4 tiers.
- **Exit Code `1`**: One or more assertions failed; failure location and diagnostic metadata printed to `stderr`.
- **Integrity Guarantee**: Zero mock shortcuts, zero tautological assertions (`assert.ok(true)`), and full traceability to authoritative specifications.

---

## 3. The 4-Tier Systematic Test Taxonomy

The test harness enforces a 4-tier testing hierarchy to achieve exhaustive coverage across unit, boundary, integration, and user-journey dimensions:

```
┌────────────────────────────────────────────────────────────────────────┐
│  Tier 4: Real-World Cape Town Application Scenarios (Urban Workflows)  │
├────────────────────────────────────────────────────────────────────────┤
│  Tier 3: Cross-Feature Interactions & Multi-Engine Spatial Pipelines   │
├────────────────────────────────────────────────────────────────────────┤
│  Tier 2: Boundary & Corner Cases (Null-Island, Non-Finite, Timeouts)   │
├────────────────────────────────────────────────────────────────────────┤
│  Tier 1: Feature Coverage (R1 - R5 Isolated Functional Invariants)     │
└────────────────────────────────────────────────────────────────────────┘
```

### Tier 1: Feature Coverage (>=5 test cases per feature)
- **R1: Property-Centric Spatial Context Assembler & Unified Evidence Dossier**
  - Holistic property dossier assembly for standard Cape Town parcels.
  - Statutory DMS zoning constraints extraction (SR1, GR2, GB1, MU2).
  - Municipal valuation roll history and statutory FY2025 sliding rates rebate (R300k exemption).
  - Environmental & flood vulnerability index determination (Cape Flats catchment baseline).
  - Provenance trail generation with explicit licenses (`OGL-CCT`, `CC BY 4.0`, `ODbL 1.0`, `Copernicus Open Access`).
  - Transport accessibility transit score and multimodal stop compilation.
- **R2: Hybrid Data Intelligence & Federation Pipeline**
  - Central `DataGovernor` in-flight query coalescing.
  - Spatial coordinate grid snapping to 0.01° (~1.1km buckets).
  - Fail-soft stale data serving on simulated upstream 503/timeout.
  - Open data catalog metadata verification (`CURATED_OPEN_DATASETS` conforming to `SpatialCatalogItem`).
  - Automated upstream provider health monitoring and latency tracking.
- **R3: Hybrid DAG Spatial Intelligence & Execution Engine**
  - Deterministic DAG planner formulation for standard spatial query patterns.
  - DAG plan validator enforcing step count limits `[1, 8]`.
  - Topological sorting and forward-only `$step` reference integrity (cycle prevention).
  - Turf.js geodesic buffering execution with WGS84 coordinate preservation.
  - Backend statutory zoning envelope massing (`ZoningEnvelopeMassingService`) GFA and height calculation.
  - Spatial intersection between buffered geometries and candidate features.
- **R4: Contextual UI/UX Integration Contracts**
  - `PropertySpatialDossier` view model contract compliance for `RightDetailDrawer`.
  - Natural language spatial query parameter extraction in `SpatialCommandBar`.
  - Telemetry context mapping (Open-Meteo, NASA FIRMS, USGS Seismic, Sentinel-2 STAC).
  - Statutory planning card representation (rebates, setbacks, zoning codes).
  - Provenance badge contract and advisory disclaimer verification.
- **R5: Zoom-Gated Performance, LRU Tile Caching & Security Guardrails**
  - Zoom-gated vector layer registry invariants (`minzoom: 14` for dense cadastre and zoning).
  - In-memory LRU cache capacity bounds and eviction mechanics.
  - Dual-scope tenant isolation in Firestore security rules.
  - Client bundle secret leakage prevention (zero service account keys with `VITE_` prefix).
  - Auth guard Bearer token validation and role-based access control (RBAC).

---

### Tier 2: Boundary & Corner Cases (>=5 test cases per feature)
- **Boundary R1**:
  - Null-Island `[0, 0]` coordinate tuple strictly rejected with `SpatialThresholdFailure`.
  - Non-finite (`NaN`, `Infinity`, `-Infinity`) coordinate rejection.
  - Geographic out-of-bounds rejection (longitude > 180 or < -180, latitude > 90 or < -90).
  - Extreme property valuations (R100,000,000+) under statutory sliding rates.
  - Nominal valuations below R300,000 rebate yielding 100% rates exemption.
  - Unrecognized zoning codes safely falling back to Single Residential (SR1).
- **Boundary R2**:
  - `DataGovernor.roundCoordinateGrid` rejection of non-finite coordinates.
  - Normalization of IEEE 754 negative zero `[-0.0, 0.0]` to canonical `0.0000,0.0000`.
  - Precision sanitization: zero, negative, or invalid precision safely defaulted to 0.01°.
  - In-flight failure deduplication (concurrent failing callers receive identical error state).
  - Upstream timeout simulation triggering stale-while-revalidate serving.
- **Boundary R3**:
  - DAG Validator rejection of Null-Island `[0, 0]` coordinates inside step inputs.
  - DAG Validator rejection of unregistered tool invocations.
  - DAG Validator rejection of backward or cyclical step references ($step pointing to self or future step).
  - Spatial buffer tool rejection of zero or negative radius values.
  - Zoning massing engine rejection of degenerate (<4 vertices) or unclosed polygon rings.
  - Zoning massing engine rejection of negative parcel areas.
- **Boundary R4**:
  - Graceful degradation of dossier assembly when all upstream providers fail (zero crashing).
  - Fallback defaults for unassigned addresses or suburbs (`Erf <number>, City of Cape Town`).
  - Periphery / mountain parcels with zero nearby transit stops handled gracefully.
  - Spatial command parser handling empty, whitespace, and excessive string lengths.
- **Boundary R5**:
  - Tile cache key generation on boundary zoom levels (zoom 0, zoom 24, negative zoom).
  - Auth guard rejection of malformed Bearer headers (missing prefix, empty token, random characters).
  - Privilege escalation defense: tenant admin attempting superadmin role escalation blocked.
  - SSRF protection: proxy blocking private network IPs (`127.0.0.1`, `10.0.0.0/8`, `169.254.169.254`).
  - Audit `.env.example` ensuring service account credentials never carry the `VITE_` prefix.

---

### Tier 3: Cross-Feature Interactions & Multi-Engine Spatial Pipelines
- **Interaction 3.1: Spatial Buffer -> Cadastre Filtering -> Zoning Massing -> Valuation History**:
  - End-to-end pipeline simulating property discovery, buffering parcel center, querying surrounding land parcels, calculating 3D massing for the target parcel, and computing statutory tax rates.
- **Interaction 3.2: Governed Provider Pipeline -> Holistic Property Dossier Assembly**:
  - Verifying that parallel queries to Open-Meteo, NASA FIRMS, USGS, and STAC Sentinel-2 pass through `DataGovernor` caching and coalescing before enriching the final `PropertySpatialDossier`.
- **Interaction 3.3: Hybrid DAG Engine Step-to-Step Data Passing**:
  - Validating output-to-input forward reference resolution across multiple DAG steps (`spatial_buffer` -> `cct_parcels` -> `spatial_intersection` -> `evidence_compile`).
- **Interaction 3.4: Multi-Tenant Workspace Dossier Isolation**:
  - Validating that public open data spatial dossiers are cached globally, while tenant annotations, site assemblies, and project notes remain strictly partitioned by `tenantId`.
- **Interaction 3.5: Zoom-Gated Viewport Coordinate Snapping**:
  - Coupling MapLibre viewport bounds with `DataGovernor.roundCoordinateGrid` to prevent tile request storms during pan/zoom micro-interactions.

---

### Tier 4: Real-World Cape Town Application Scenarios
- **Scenario 4.1: Cafda Village / Retreat Affordable Housing Site Assembly**:
  - Location: 5 Retreat Rd, Cafda Village (Erf 82142, `[18.4985, -34.0582]`).
  - Characteristics: Low-lying Cape Flats wetland catchment, SR1 zoning, statutory R300,000 rates rebate, Metrorail Southern Line corridor proximity.
  - Invariants Tested: Baseline flood index elevated/moderate, accurate monthly rates, fire/seismic risk integration.
- **Scenario 4.2: Woodstock Multi-Family Mixed-Use Densification Screening**:
  - Location: Woodstock Albert Road corridor (`[18.4485, -33.9295]`).
  - Characteristics: Mixed Use (MU2) / General Business (GB1), 25m permissible height, floor factor 2.5, 0.0m street building line setback, MyCiTi corridor access.
  - Invariants Tested: High-density 3D massing envelope computation, multimodal transit score (>70), composite development opportunity derivation.
- **Scenario 4.3: Table Mountain Fringe Wildland-Urban Interface (WUI) Hazard Audit**:
  - Location: Camps Bay / Kloof Nek fringe (`[18.3795, -33.9525]`).
  - Characteristics: Steep topography, high vegetative fuel load, NASA FIRMS fire history, Milnerton fault zone distance (~12km).
  - Invariants Tested: WUI wildfire risk tier elevation, Earth Observation canopy health integration, advisory disclaimers.
- **Scenario 4.4: MyCiTi Trunk Transport Accessibility Corridor Audit (Century City)**:
  - Location: Century City / Paarden Eiland junction (`[18.5115, -33.8925]`).
  - Characteristics: High transit connectivity, dedicated bus rapid transit stops within 500m, pedestrian walkability scoring.
  - Invariants Tested: Transit accessibility score derivation, nearest stop distance computation, multimodal opportunity generation.

---

## 4. Invariant Contracts & Safety Guardrails

| Invariant | Specification | Enforcement Mechanism |
|-----------|---------------|-----------------------|
| **EPSG:4326 Contract** | All spatial coordinates must be represented as `[longitude, latitude]` with standard geographic bounds `[-180..180, -90..90]`. | `Number.isFinite()` and boundary range checks across all providers and tools. |
| **Null-Island Defense** | Coordinate tuple `[0, 0]` and epsilon approximations (`abs(lng) < 1e-7`) are strictly rejected. | Explicit guardrails throwing `SpatialThresholdFailure`. |
| **Request Coalescing** | Concurrent identical in-flight queries must execute the upstream network fetcher exactly once. | `DataGovernor.inFlightQueries` map deduplication. |
| **Fail-Soft Degradation** | Upstream provider outages (503/timeout) must serve cached stale data or return structured fallback without crashing the UI. | `DataGovernor` stale grace period and `Promise.allSettled` in dossier assembler. |
| **Statutory Rates Precision** | Municipal property rates must strictly use the official City of Cape Town FY2025 sliding scale rebate formula. | `coctFY2025()` deterministic computation. |
| **Anti-Hallucination Grounding** | All assertions in spatial analysis must cite verified geometry IDs, dataset names, and retrieval timestamps. | Structured `EvidenceItem` and `DossierProvenanceItem` contract enforcement. |
| **Zoom-Gated Rendering** | Dense cadastre (`erf_boundaries`) and zoning (`zoning_dms`) layers must not render below zoom 14. | Registry configuration `minzoom: 14`. |
| **Tenant Isolation** | Tenant projects, bookmarks, deals, and annotations must be partitioned strictly by `tenantId`. | Firestore security rules ruleset and authorization middleware. |
| **Zero Secret Leakage** | Backend API keys and service account credentials must never be prefixed with `VITE_` or bundled in client code. | Environment audit and static bundle scans. |

---

## 5. Verification Commands & Reporting

```bash
# Execute Full E2E Test Suite
npx tsx scripts/e2e-spatial-platform.test.ts

# Generate Coverage Report and Update TEST_READY.md
npx tsx -e "import('./scripts/e2e-spatial-platform.test.ts')"
```
