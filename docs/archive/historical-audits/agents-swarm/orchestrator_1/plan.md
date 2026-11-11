<!--
FILE: docs/archive/historical-audits/agents-swarm/orchestrator_1/plan.md
PURPOSE: Historical or superseded documentation retained as evidence, not current instruction.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# Master Plan & Verification Matrix: CapeWise Platform Hardening (plan.md)

## Phase 1: Spatial & Statutory Invariants Verification (R3)
- [x] Execute 12/12 spatial invariant unit tests via `scripts/test_gis_valuation_invariants.ts`.
  - [x] EPSG:4326 <-> EPSG:3857 forward and inverse spherical Mercator metric projections.
  - [x] Strict Null-Island `[0,0]` spatial buffer rejection.
  - [x] Turf.js 250m buffer generation around Cape Town parcel centroids.
  - [x] Geometry topology & self-intersection (bowtie) validation.
  - [x] City of Cape Town statutory rates engine with R300,000 residential rebate (R2.5M -> R2.2M taxable).
  - [x] Commercial zero-rebate rate factors (R10M stays R10M taxable).
  - [x] Multi-factor comparable property 100-point ranking algorithm.
- [x] Execute 12/12 evidence finding preflight & cryptographic sealing tests via `scripts/test_evidence_finding_preflight.ts`.
  - [x] Provenance integrity and EPSG:4326 metadata.
  - [x] Deterministic finding compilation for statutory rates (R1.45M baseline -> R1.15M taxable after R300k rebate).
  - [x] Spatial buffer finding (4 amenities within 500m catchment).
  - [x] Research brief question resolution tracking.
  - [x] Publication preflight quality gate blocking orphan findings without evidence.
  - [x] Immutable report snapshot generation with 64-character SHA-256 content hash and tamper detection.

## Phase 2: Autonomous Property Journey & WebGIS Verification (R1)
- [x] Execute real-user property journey for "5 Retreat Road, Cafda Village, Cape Town" (Erf 1029, SR1 Single Residential) via `scripts/run_property_journey_detailed.cjs`.
  - [x] OmniSearch (`⌘K` / `Ctrl+K`) query resolution and geocoded highlight at centroid `[-34.0583, 18.4985]` in EPSG:4326 / EPSG:3857.
  - [x] Property inspector dossier display with statutory valuation breakdown (R1.45M baseline, R1.15M taxable).
  - [x] Zoning rules display (SR1 Single Residential under DMS 2015).
  - [x] 500m catchment buffer calculation.
  - [x] Comparable sales model integration.
  - [x] RightDetailDrawer tab cycling (Market, Zoning, Municipal Rates, Analytics, Environmental).

## Phase 3: App-Wide 29-Route Zero-Error & Accessibility Baseline (R2)
- [x] Execute automated Playwright Chromium traversal across all 29 routes via `scripts/qa_browser_suite.cjs` and `scripts/audit_all_pages_perf.cjs`.
  - [x] Public Routes: `/`, `/sign-in`, `/sign-up`, `/sources`.
  - [x] Standard User Routes: `/app/map`, `/app/map3d`, `/app/areas`, `/app/projects`, `/app/parcel/wcgp-1029`, `/app/deals`, `/app/tasks`, `/app/analytics`, `/app/compare`, `/app/drawings`, `/app/annotations`, `/app/bookmarks`, `/app/watchlists`, `/app/saved-maps`.
  - [x] Tenant Admin Routes: `/app/tenant-dashboard`, `/app/team`, `/app/roles`, `/app/permissions`, `/app/settings`, `/app/data-status`.
  - [x] Super Admin Routes: `/admin-dashboard`, `/admin-tenants`, `/admin-users`, `/admin-roles`, `/admin-impersonation-logs`.
  - [x] 0 uncaught exceptions, 0 unhandled rejections, 0 React errors across all 29 routes.
  - [x] 100/100 WCAG 2.2 AA Accessibility score with 0 unlabeled buttons and 0 unlabeled inputs.

## Phase 4: Performance, Memory Resilience & Canvas Ergonomics (R4)
- [x] Benchmark Performance & Core Web Vitals via `scripts/audit_all_pages_perf.cjs` and `scripts/audit_map_perf.cjs`.
  - [x] Sub-second FCP achieved across primary routes (e.g., `/app/map` FCP: 928ms, `/app/compare` FCP: 756ms, `/app/projects` FCP: 784ms).
  - [x] Steady JavaScript heap footprint < 40MB across all routes and stress workflows (31MB - 38MB observed).
  - [x] Zero WebGL canvas context loss during rapid vector layer toggling.
- [x] Verify Map Canvas Ergonomics & Bounding-Box Obscuration via `scripts/verify_canvas_ergonomics.cjs`.
  - [x] Default map state canvas visibility: 93% unobstructed (>80% requirement).
  - [x] Wide viewport canvas visibility: 88% unobstructed.
  - [x] Active panel and overlay docking coordination without z-index collisions.

## Phase 5: Code Quality & Repository Craftsmanship
- [x] `npx tsc --noEmit` exits 0 with 0 errors.
- [x] `npx eslint src/ --quiet` exits 0 with 0 errors.
- [x] `npm run build` completes production build with code 0.
- [x] Mandatory `FILE:` documentation headers preserved across all files.
- [x] End-to-end security and auth verifications pass via `scripts/verify-all-flows.ts`.
