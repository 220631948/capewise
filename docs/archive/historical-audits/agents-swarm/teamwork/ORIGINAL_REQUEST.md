<!--
FILE: docs/archive/historical-audits/agents-swarm/teamwork/ORIGINAL_REQUEST.md
PURPOSE: Historical or superseded documentation retained as evidence, not current instruction.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# Original User Request

## Initial Request — 2026-09-28T12:45:04Z

Evolve CapeWise from a property/parcel portal into an authoritative South African Urban Property Intelligence & Geospatial Decision Platform by selectively adapting God's Eye View capabilities (automated open data discovery, unified geospatial provider abstraction, centralized data governor, spatial multi-layer reasoning, and temporal/environmental analysis) anchored on Cape Town / Western Cape municipal registries and MapLibre/Deck.gl.

Working directory: /home/mr/Desktop/firebase-project
Integrity mode: development

## Requirements

### R1. Property-Centric Spatial Context Assembler & Unified Evidence Dossier
Make any selected property (ERF/parcel) the central intelligence anchor. Concurrently query and compile surrounding land use, Development Management Scheme (DMS) zoning constraints, municipal valuation roll history, transport corridors (MyCiTi, Metrorail), environmental and flood risk overlays, and live Open-Meteo atmospheric telemetry into an auditable spatial context dossier with explicit provenance and confidence metrics.

### R2. Hybrid Data Intelligence & Federation Pipeline
Establish a server-side automated data discovery, registry, and provenance subsystem in Express/Firestore that connects to official Western Cape / City of Cape Town open data APIs (ArcGIS Hub, CKAN, FeatureServer). Normalize metadata, monitor upstream endpoint health and schema changes, and stream validated spatial layers to the MapLibre frontend via DataGovernor and secure proxy endpoints.

### R3. Hybrid DAG Spatial Intelligence & Execution Engine
Extend the existing CapeWise agent core (`src/agent-core`) with a dual-mode hybrid planner (`gemini-3-flash-preview` DAG formulation with deterministic fallback). Partition spatial operations: lightweight spatial buffers and geometry filters execute client-side via Turf.js, while heavy cadastre spatial joins, zoning envelope massing, and multi-criteria land-use intersections run on the Express backend. Every assertion must be strictly grounded with an evidence chain linking directly to validated geometry IDs and dataset provenance records without generative hallucinations.

### R4. Contextual UI/UX Integration in RightDetailDrawer & Command Bar
Integrate the multi-layer intelligence dossier directly into the existing `RightDetailDrawer` as a unified property intelligence view showing live telemetry, zoning massing, risk overlays, and provenance badges. Complement this with a floating Spatial Command Bar that supports geocoding, natural-language spatial queries, and layer discovery, triggering the AI execution drawer during multi-step DAG reasoning.

### R5. Zoom-Gated Performance, LRU Tile Caching & Security Guardrails
Enforce strict zoom-gated rendering for dense vector layers (restricting full parcel and zoning geometries to zoom 14+), bounding-box query caps, and client-side LRU tile caching via `DataGovernor` and `tileCacheService`. Maintain strict dual-scope tenant isolation: public open data layers are globally cached and accessible across tenants, while custom user connectors, site assemblies, annotations, and deal notes remain isolated in Firestore. Zero secrets or API keys are exposed to the browser bundle.

## Verification Resources

- Automated Test Suites:
  - `tsx scripts/test_spatial_context_providers.ts` (verifies provider registry, grid snapping, fail-soft stale serving, null-island defense, and property dossier assembly)
  - `tsx --test scripts/security-guardrails.test.ts scripts/auth-guard.test.ts` (verifies server auth guards, tenant isolation, and secret leakage prevention)
  - `npm run lint` (`eslint src/ && tsc --noEmit`)
- Reference Architectures & Invariant Specifications:
  - `docs/architecture/capewise-gev-integration.md`
  - `docs/architecture/gods-eye-view-capability-matrix.md`
  - `docs/architecture/spatial-intelligence-architecture.md`
  - `docs/architecture/provenance-model.md`
  - `docs/architecture/capewise-gods-eye-view-evolution.md`

## Acceptance Criteria

### A1. Property-Centric Dossier Assembly & Provenance
- [ ] Selecting any Cape Town parcel (ERF) queries zoning (DMS), valuation roll history, transport proximity (MyCiTi/rail), environmental risk, and Open-Meteo weather concurrently.
- [ ] Dossier includes complete provenance badges (publisher, retrieval timestamp, license, confidence score, advisory disclaimer).
- [ ] Stale or offline provider states fail-soft gracefully without breaking the map viewport or crashing the dossier.

### A2. Automated Open Data Discovery & Federation
- [ ] Server endpoint `/api/spatial/catalog` indexes active Western Cape and City of Cape Town open data sources.
- [ ] Automated health checks detect offline or degraded upstream endpoints and flag them in the catalog.
- [ ] DataGovernor coalesces concurrent identical requests and normalizes spatial coordinates into standard EPSG:4326 grids, rejecting Null-Island [0,0] and NaN inputs.

### A3. Hybrid DAG Spatial Intelligence
- [ ] Natural language spatial queries are parsed by Gemini into a validated execution DAG with typed tools.
- [ ] Client executes fast spatial buffering and geometry filters via Turf.js; heavy spatial joins and zoning envelopes execute on the Express backend.
- [ ] Every assertion links directly to verified geometry IDs and dataset provenance records without generative hallucinations.

### A4. Performance & Tenant Guardrails
- [ ] Full parcel and zoning geometries render only at zoom 14+, with bounding-box caps preventing client-side memory exhaustion.
- [ ] Tenant-specific bookmarks, deals, and annotations remain strictly isolated in Firestore and are inaccessible across tenants.
- [ ] Zero API keys or secrets are exposed to the client bundle.
- [ ] All verification test suites and TypeScript checks pass with 0 errors.
