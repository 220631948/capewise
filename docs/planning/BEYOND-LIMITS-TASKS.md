# CAPEWISE: BEYOND LIMITS — TASK BACKLOG

Generated: 2026-12-22 (SAST)
Repository: /mnt/storage_500gb/home-mr/Desktop/capewise
Mission: Push CapeWise beyond current architectural boundaries — build a differentiated geospatial intelligence platform

---

## PRIORITY 1: CRITICAL FOUNDATIONS (Security, Stability, Data Integrity)

### P1-01 — Complete PayFast Production Integration (Replace Mock Provider)
**Status:** TODO  
**Owner:** Backend/Commercial  
**Evidence:** CAP-021/CAP-022 are PARTIAL — checkout runs on mock-provider path, no verified webhook fulfillment, no 503 PSP_NOT_CONFIGURED  
**Files:** `server.ts`, `src/services/billing/PaymentGateway.ts`, `functions/src/invite.ts`  
**Acceptance Criteria:**
- [ ] Real PayFast checkout factory (not mock) configured and gated behind env flag
- [ ] Webhook fulfillment verified (not just acknowledgement)
- [ ] 503 PSP_NOT_CONFIGURED returned when PayFast unconfigured in production
- [ ] `npm run test:quality` billing tests pass
- [ ] `npm run ui:tokens` passes (no regressions)
**Risk:** Revenue blocker — commercial operations cannot go live without real payment fulfillment

### P1-02 — Virus/Malware Scanning on Azure Blob Uploads
**Status:** TODO  
**Owner:** Security/Infrastructure  
**Evidence:** CAP-019 (Azure Blob SAS) — "Virus/malware scanning not integrated into upload pipeline"  
**Files:** `server.ts` (`/api/storage/azure/sas`), `src/services/azureStorageService.ts`  
**Acceptance Criteria:**
- [ ] ClamAV or equivalent scan integrated into upload pipeline
- [ ] Infected files rejected before blob write
- [ ] Scan result logged with provenance
**Risk:** Security — user-uploaded files could carry malware

### P1-03 — Complete Tenant Isolation on All Routes
**Status:** TODO  
**Owner:** Security/Backend  
**Evidence:** CAP-016/CAP-017 — SEC-008 (`POST /api/maps/session`) guard noted; CAP-026/CAP-027 unauthenticated  
**Files:** `src/server/authGuard.ts`, `server.ts`, `src/db/operations.ts`  
**Acceptance Criteria:**
- [ ] All 30+ private routes verified guarded (currently 30/30 per matrix, but verify)
- [ ] `/api/agent/*` cross-tenant runId replay binding verified
- [ ] No unauthenticated paths to permitwise/zoning data
**Risk:** Security — data leakage across tenants

### P1-04 — Fix Remaining TypeScript & ESLint Issues
**Status:** TODO  
**Owner:** Engineering  
**Evidence:** Master passes tsc (0 errors) and eslint (0 errors), but 1813 warnings remain; ensure no regressions from new code  
**Files:** All new/changed files  
**Acceptance Criteria:**
- [ ] `npm run lint` passes with 0 new errors
- [ ] `npm run ui:tokens` passes with 0 failures
**Risk:** Code quality degradation

---

## PRIORITY 2: CORE PRODUCT IMPROVEMENTS

### P2-01 — Complete Sectional Title Unit Door Mapping (CAP-003 Gap)
**Status:** TODO  
**Owner:** GIS/Frontend  
**Evidence:** CAP-003 — "Missing sectional title unit door mapping; parent erf only"  
**Files:** `src/components/map/drawer/SectionalUnitsTab.tsx`, `src/services/property/`  
**Acceptance Criteria:**
- [ ] Unit-level door/flat mapping from sectional title data
- [ ] Parcel highlight includes unit boundary polygons
- [ ] Tests for unit disambiguation

### P2-02 — Real NDVI/NDWI Pixel Sampling (Replace Heuristic in CAP-012)
**Status:** DONE (Cycle 3 — verified live 2026-12-26; `PropertySpatialContextCard` `/api/context/property-dossier` follow-up remains open)  
**Owner:** GIS/Environmental  
**Evidence:** `sentinelCogSampler.ts` + `utmProjection.ts` + `GET /api/raster/stac/sample` + `NdviVegetationCard.tsx` + `/api/context/earth-observation` COG injection. Live probes: Green Point `NDVI=0.4521`, Kirstenbosch `NDVI=0.9799` (`196/196` valid SCL pixels, `offset: -0.1`).  
**Files:** `src/services/earthObservation/`, `src/agent-core/tools/stacSentinelNdvi.ts`, `src/components/environmental/`  
**Acceptance Criteria:**
- [x] Actual B04/B08/B03/B12/SCL pixel sampling from Sentinel-2 STAC COGs
- [x] Real NDVI = (NIR - Red) / (NIR + Red), NDWI, and NBR computation
- [x] Fail-closed when pixels unavailable (never silent heuristic or fake defaults)
- [x] Zero `geotiff` client-bundle leakage (`dist/assets/*.js` clean)

### P2-03 — 3D Export to IFC/OBJ (CAP-006 Gap)
**Status:** TODO  
**Owner:** 3D GIS/Frontend  
**Evidence:** CAP-006 — "Export to IFC/OBJ not yet wired"  
**Files:** `src/services/ZoningEnvelopeMassingService.ts`, `src/components/map/3d/`  
**Acceptance Criteria:**
- [ ] Export building massing to IFC format
- [ ] Export to OBJ/glTF for external tools
- [ ] Download button in 3D Massing Viewer

### P2-04 — Topographic Slope Compensation (RES-006)
**Status:** TODO  
**Owner:** GIS/Engineering  
**Evidence:** CAP-006 — "Topographic slope compensation gated on RES-006"  
**Files:** `src/services/ZoningEnvelopeMassingService.ts`  
**Acceptance Criteria:**
- [ ] Slope-aware building envelope calculation
- [ ] DEM integration (SRTM or local)
- [ ] Visual slope shading option on map

### P2-05 — Real Deeds Feed Integration (CAP-024 MISSING)
**Status:** TODO  
**Owner:** Data/Backend  
**Evidence:** CAP-024 (real Deeds feed) is MISSING; RES-004 unresolved; no licensed deeds ingestion claimed  
**Files:** `src/services/property/`, `src/server/routes/`  
**Acceptance Criteria:**
- [ ] Licensed deeds data source identified and licensed
- [ ] Ingestion pipeline for deed transfers
- [ ] Parcel ownership history UI
**Risk:** Licensing — must verify permitted use before ingesting deeds data

---

## PRIORITY 3: HIGH-VALUE EXPANSION

### P3-01 — COG/STAC Pixel Sampling for Environmental Intelligence (PBI-054)
**Status:** DONE (Cycle 3 — pure-Node `geotiff` HTTP Range COG engine; zero TiTiler container required)  
**Owner:** GIS/AI  
**Evidence:** [Cycle 3 Evolution Report](../beyond-limits/2026-12-25-beyond-limits-v3-evolution-report.md); `npm run test:quality` (`947/947`), live Element84 COGs (`S2B_34HBH_20261225_0_L2A`, `S2C_34HBH_20261210_0_L2A`)  
**Files:** `src/services/earthObservation/`, `src/services/environmental/`  
**Acceptance Criteria:**
- [x] Cloud Optimized GeoTIFF support via pure-Node `geotiff` HTTP Range reads (server-only)
- [x] STAC catalog query for Sentinel-2 L2A
- [x] Pixel sampling across parcel bbox with UTM 34S snapping & SCL cloud masking
- [x] No paid infrastructure required (free OSS)

### P3-02 — DuckDB-Spatial Analytics for Suburb Aggregations
**Status:** TODO  
**Owner:** Data/Engineering  
**Evidence:** Beyond Limits v2 — "DuckDB-Spatial + GeoParquet + PMTiles enables zero-server analytical filtering"  
**Files:** `src/services/spatial/`, `src/components/suburb/`  
**Acceptance Criteria:**
- [ ] DuckDB-spatial for suburb-level spatial aggregations
- [ ] GeoParquet export for offline analysis
- [ ] HTTP-range vector tiles alongside MapLibre
- [ ] Performance benchmark vs PostGIS

### P3-03 — 3D Envelope Clash Detection in Map3DPage
**Status:** TODO  
**Owner:** 3D GIS  
**Evidence:** Beyond Limits v2 — "3D envelope clash detection in Map3DPage — PROPOSED"  
**Files:** `src/pages/app/Map3DPage.tsx`, `src/components/map/3d/`  
**Acceptance Criteria:**
- [ ] Clash detection between proposed and existing envelopes
- [ ] Visual highlight of clashes (red/green)
- [ ] Report generation of clash summary

### P3-04 — Provincial Expansion Beyond Cape Town Metro
**Status:** TODO  
**Owner:** Data/Product  
**Evidence:** Beyond Limits v2 — "Western Cape CapeFarmMapper & DEA&DP Viewer... Extend DATA-028 (wcg-provincial-cadastre) and provincial conservation overlays in Wave 3+ after licence review"  
**Files:** `src/source_connectors/cctOpenDataClient.ts`, `src/services/openDataCatalogService.ts`  
**Acceptance Criteria:**
- [ ] Provincial cadastre layer (Western Cape outside metro)
- [ ] Conservation (CBA/SANBI) overlays
- [ ] Floodline layers from DEA&DP
- [ ] Licence review completed before activation

---

## PRIORITY 4: ADVANCED INNOVATION

### P4-01 — GeoAI Natural-Language Spatial Query Interface
**Status:** PARTIAL (Cycle 3 expanded to 21 tools, 7/8-step `parcel_due_diligence` DAG)  
**Owner:** AI/Backend  
**Evidence:** Cycle 2 added 19 tools & 5 intents; Cycle 3 added `development_pipeline`, `grid_capacity`, upgraded `stac_sentinel_ndvi` to real COG sampling (21 tools total), 3 new intents, and `UnifiedIntelligenceRail` presets  
**Files:** `src/agent-core/`, `src/components/agent/AgentExecutionDrawer.tsx`, `server.ts`  
**Acceptance Criteria:**
- [ ] Natural language: "Show me all erfs in Green Point with zoning TR2 and flood risk low"
- [ ] Multi-step geospatial DAG execution
- [ ] GeoJSON scratchpad features streamed to MapLibre canvas
- [ ] Transparent lineage (source trails for every result)
- [ ] Rate limits and token budgets per tenant (ENAB-017)

### P4-02 — AI-Assisted Report Generation
**Status:** TODO  
**Owner:** AI/Frontend  
**Evidence:** CAP-010 (PDF generator exists but no AI-assisted narrative)  
**Files:** `src/services/dossierPdfService.ts`, `src/components/report/`  
**Acceptance Criteria:**
- [ ] AI-generated narrative summary of parcel due diligence
- [ ] Automated comparable sales commentary
- [ ] Zoning implications explained in plain language
- [ ] PII scrubbing before LLM payload

### P4-03 — Predictive Valuation Modeling
**Status:** TODO  
**Owner:** Data/AI  
**Evidence:** CAP-008 uses fixtures, not licensed observed comparables; no ML valuation model  
**Files:** `src/services/valuation/`, `src/services/solar/`  
**Acceptance Criteria:**
- [ ] ML model trained on historical sales (if licensed data available)
- [ ] Predicted value with confidence interval
- [ ] Feature importance explanation
- [ ] Backtest against known sales

### P4-04 — Digital Twin / 4D Visualization
**Status:** TODO  
**Owner:** 3D GIS/Frontend  
**Evidence:** Map3DPage exists but no time-series 3D or digital twin  
**Files:** `src/pages/app/Map3DPage.tsx`, `src/components/map/3d/`  
**Acceptance Criteria:**
- [ ] Time-slider for historical imagery/parcel changes
- [ ] 4D (3D + time) visualization of development
- [ ] Shadow/sun-path analysis
- [ ] Export to standard 3D formats

---

## PRIORITY 5: EXPERIMENTAL RESEARCH

### P5-01 — Competitor & Reference Platform Research
**Status:** IN PROGRESS  
**Owner:** Product/Research  
**Deliverable:** Referenced research catalogue (docs/research/competitor-intelligence.md)  
**Acceptance Criteria:**
- [ ] Research 5+ commercial GIS platforms (Esri, Carto, Felt, Regrid, TestFit)
- [ ] Research 3+ open-source GIS projects (QGIS, GeoServer, DuckDB-spatial)
- [ ] Clean-room analysis (no proprietary code copied)
- [ ] Document UX patterns, technical approaches, differentiation opportunities

### P5-02 — User Segment Expansion Research
**Status:** TODO  
**Owner:** Product  
**Deliverable:** User segment analysis (docs/research/user-segments.md)  
**Acceptance Criteria:**
- [ ] Research 5+ user segments (developers, architects, planners, municipalities, environmental consultants, investors)
- [ ] For each: problems, workflows, datasets, monetization
- [ ] Prioritize by value + feasibility + differentiation

### P5-03 — Additional Open Data Source Integration
**Status:** TODO  
**Owner:** Data  
**Evidence:** DATA-028 (wcg-provincial-cadastre), provincial conservation overlays  
**Files:** `src/source_connectors/`, `src/services/openDataCatalogService.ts`  
**Acceptance Criteria:**
- [ ] Catalogue additional SA open data sources (Stats SA, SANSA, DEA&DP)
- [ ] For each: access method, coverage, update frequency, CRS, licensing, attribution
- [ ] Prototype integration for highest-value source

---

## IMPLEMENTATION ORDER (Recommended)

1. **P1-04** (Fix lint/TS) — quick, unblocks everything
2. **P1-01** (PayFast) — revenue critical
3. **P1-02** (Virus scanning) — security critical
4. **P1-03** (Tenant isolation) — security critical
5. **P5-01** (Competitor research) — informs all other priorities
6. **P5-02** (User segments) — informs product direction
7. **P2-02** (Real NDVI) — core product improvement
8. **P3-01** (COG/STAC) — high-value expansion, free OSS
9. **P4-01** (GeoAI NLP) — advanced innovation, builds on Cycle 2
10. **P3-02** (DuckDB-spatial) — performance, free OSS

---

## EVIDENCE ONTOLOGY (Per Planning System)

All tasks must classify findings:
- `CURRENT` — Verified in code/tests today
- `PARTIAL` — Code exists, incomplete integration
- `PROTOTYPE` — Experimental/UI mockup only
- `MISSING` — Zero implementation

Never mark roadmap milestones as complete without test/runtime evidence.
