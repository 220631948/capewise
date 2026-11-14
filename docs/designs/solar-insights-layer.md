# Solar Insights Layer

*   **Author:** CapeWise product team
*   **Status:** Approved
*   **Date:** 2026-11-12

--------------------------------------------------------------------------------

## Overview

Cape Town property owners, solar installers, and municipal planners cannot easily answer three questions at once: **which rooftops have untapped solar potential**, **what the economics look like under their specific distributor's tariff**, and **what permissions and structural constraints apply**. The information exists but is fragmented across Google Solar API (roof planes, shading), PVGIS (irradiance time series), CoCT Open Data Portal (cadastral, zoning, heritage), and distributor tariff annexures (CoCT vs Eskom).

This feature delivers a **tiered Solar Insights layer** at **`/app/solar` (single entry, three tabs)** with progressive disclosure:

1. **Screen Tab** — **Free, public, no login**. Suburb-level heatmap, parcel opportunity scores, map choropleth coloured by metric (capacity, ROI, payback, CO₂ offset). **Pre-computed nightly via batch job** (PMTiles/vector tiles) — zero live PVGIS calls for public users. Uses cached PVGIS TMY + Open Buildings footprints + CoCT parcels + tariff plans. Zero Google Solar API dependency.

2. **Sites Tab** — **Authenticated, session-scoped**. Roof capture inspector (PBI-046), site creation, polygon editor. **Mobile: photo-to-polygon flow** (photo + GPS + simplified vertex entry → `USER_AUTHORED` polygon). Desktop: full polygon editor. Both write same provenance class.

3. **Insights Tab** — **Paid tier, authenticated, entitlement-gated**. Professional tooling: rooftop layout optimizer (auto panel placement), structural feasibility screening, electrical single-line diagram generation, 3D massing + seasonal shading simulation, comprehensive trends dashboard (adoption, tariff, cost curves, grid constraints), two-branch CoCT/Eskom comparison with causal/ceiling dispatch modes, load import → NPV/IRR + sensitivity, permissions checklist (PROPOSED rules + official links), evidence manifest, plain report, and **sealed report** (paid, requires seal engine repair P0-B observed failing+passing).

The architecture reuses existing CapeWise solar services: `SolarSiteService` (roof capture, UTM 34S, tenant isolation), `pvgisAdapter` (TMY GET, parameter-hash cache, golden fixtures), `solarDispatchEngine` (causal + perfect-foresight, energy conservation), `solarFinancingEngine` (NPV, Newton-Raphson IRR, 3×3 sensitivity), `TwoBranchComparisonService` (CoCT/Eskom diff), `SolarFinancingEngine`, `LoadImportService`, `SolarPermissionsService`, `SolarManifestGenerator`, `SolarDossierPdfService`.

**Trust boundary**: Every displayed figure carries one of four provenance labels (Verified / Modelled / Assumed / Unavailable) mapped to internal Tier-0/1/2. Google Solar API data is segregated under its own `DATA-*` licence row (D-09) and never contaminates open-data claims. Customer-drawn roofs are `USER_AUTHORED` provenance (D-10). Reports seal the evidence manifest (bytes), not the economics (D-29). **Sealed reports require seal engine repair (P0-B) complete.**

## The Problem

1. **Fragmented solar intelligence**: Property owners check Google Solar API (if coverage exists), installers use proprietary tools, municipalities have no unified view. CapeWise has parcel/zoning/valuation data but no solar layer.

2. **Quota-unsafe public access**: Any on-demand PVGIS/Google Solar call from anonymous users will exceed academic API quotas and get CapeWise banned. Screening must be pre-computed.

3. **Mobile workflow broken for installers**: D-07 forces desktop-only roof drawing, but installers capture roofs on-site (mobile). Need photo-to-polygon mobile flow.

4. **Six parallel solar codepaths**: SolarPotentialPanel, solarSimulationService, MassingSimulator, building3dService, mapLayerRegistry stub, plus new screening/insights = unmaintainable. Must consolidate to single astronomy core.

5. **Prerequisites block everything**: Licence gate (P0-A), seal engine (P0-B), energy schema (P0-C), TariffEstimator fix (P0-D), solar hygiene (P0-E) must land before any feature code.

6. **No compute budget or observability**: 72 cells × hourly × multi-year = 5-15s/site unbounded. No distributed tracing, no PVGIS cache metrics, no per-assessment timeout.

7. **Seal engine hashes payload not bytes**: Paid sealed reports untrustworthy until P0-B repair observed failing+passing.

## Goals

*   **G1**: Single `/app/solar` entry with three tabs (Screen | Sites | Insights) delivering progressive disclosure for public, authenticated, and professional users.
*   **G2**: Public screening surface (Screen tab) showing suburb heatmap + parcel opportunity scores via **pre-computed nightly tiles** (zero live PVGIS calls for anonymous users).
*   **G3**: Authenticated site creation (Sites tab) with **mobile photo-to-polygon roof capture** and desktop polygon editor, both writing `USER_AUTHORED` provenance.
*   **G4**: Professional insights workbench (Insights tab) with rooftop layout optimizer, structural screening, electrical single-line, 3D shading, trends dashboard, two-branch CoCT/Eskom comparison, load import → NPV/IRR/sensitivity, permissions checklist, evidence manifest, plain report, and **sealed report** (entitlement-gated).
*   **G5**: **Consolidated astronomy core** (`solarSimulationService` revived, NOAA SPA fixtures + Cape Town solstice check passed) as single source for sun position, shading, PV yield — consumed by screening, layout optimizer, 3D massing.
*   **G6**: **Compute budget enforced**: max 30s/assessment, max 3 concurrent/tenant, priority queue with timeout; **observability**: `assessmentId` propagation, structured logs, latency SLO (p50/p95/p99), PVGIS Prometheus metrics.
*   **G7**: **All prerequisites complete** before feature code: P0-A (licence gate), P0-B (seal engine repair observed failing+passing), P0-C (energy schema + system of record declared), P0-D (TariffEstimator delegates to `coctFY2025()`), P0-E (single Google key, cache ≤25d, proxy allowlist).
*   **G8**: Every figure carries provenance badge (Verified/Modelled/Assumed/Unavailable); Google Solar segregated; sealed reports seal evidence manifest bytes only.
*   **G9**: Three pilot properties validated: City-supplied (CoCT tariff), Eskom-direct (Eskom tariff, never receives CoCT values), heritage overlay (HPOZ constraints).

## Non-Goals

*   Survey-grade 3D shading from DSM (deferred)
*   Utility-scale reconnaissance (deferred)
*   Dispatch optimisation (MILP/LP) — causal + ceiling only
*   Installer or referral marketplace
*   Automated legal, tax, or structural determination
*   DXF/CAD export (PDF + JSON only for MVP)
*   Deeds transfer data, registration history, title searches (screening uses building plans only)
*   AI-generated valuation estimates (PII scrubbing + legal review not in scope)
*   User authentication or saved-suburb workflows for screening (session-scoped only)
*   Export to PDF/CSV for screening surface (later slice)
*   Separate `/app/solar/screen` and `/app/solar/insights` routes (merged into single `/app/solar` with tabs)
*   Live PVGIS calls for anonymous public users (pre-computed tiles only)
*   Desktop-only roof capture (mobile photo-to-polygon flow required)
*   Google Solar API as dependency for layout optimizer (PVGIS + Open Buildings fallback mandatory)

## Open Questions

*   **OQ1**: What is the exact tile format for pre-computed screening? PMTiles (MapLibre native) vs vector tiles (more flexible styling)? Decision needed before S2 implementation.
*   **OQ2**: Photo-to-polygon mobile flow — ML-based roof extraction (TensorFlow.js on-device) vs manual vertex entry with photo reference? Trade-off: accuracy vs bundle size/offline capability.
*   **OQ3**: Energy schema system of record — PostgreSQL `energy` schema (Drizzle) vs Firestore subcollection? Must declare before P0-C migrations.
*   **OQ4**: Trends dashboard data pipeline — nightly batch (deeds + building plans) vs real-time webhook from CoCT? Deeds data latency acceptable for adoption heatmap?
*   **OQ5**: Entitlement integration for sealed reports — depends on FEAT-COMM-001 status (R5). If not implemented, sealed report gate = manual approval?
*   **OQ6**: PVGIS golden fixture tolerance — per-month G(h) ±5%? ±10%? Need explicit number for D-17 gate.
*   **OQ7**: Astronomy core NOAA SPA fixture set — which specific test vectors (latitude/longitude/date/expected azimuth/elevation)? Must match Cape Town solstice check.
*   **OQ8**: Compute budget enforcement — in-process `worker_threads` timeout vs external queue (BullMQ/Redis)? Trade-off: simplicity vs durability across restarts.

## Critical User Journeys (CUJs)

### CUJ 1: Public User Browses Solar Screening

*   **Given**: User visits `/app/solar` (no login), Screen tab active, Cape Town viewport
*   **When**: User pans/zooms map; selects metric dropdown (ROI / Capacity / Payback / CO₂); clicks parcel
*   **Then**: Map choropleth updates from pre-computed tiles (<200ms); parcel popup shows opportunity score, provenance badges, "Get Detailed Assessment" CTA; 10 UI states handled (Loading/Success/Empty/Error/Offline/Slow/Retry/Partial); WCAG AA focus-ring on all controls

### CUJ 2: Property Owner Creates Solar Site (Mobile)

*   **Given**: User authenticated (session-scoped), on `/app/solar` Sites tab, mobile device, GPS enabled
*   **When**: User taps "Add Site" → grants camera/location permission → takes roof photo → places 4-8 vertices on photo overlay → confirms → site created
*   **Then**: Site saved with `USER_AUTHORED` provenance, UTM 34S metric area calculated, CRS badge shows EPSG:32734, cross-tenant retrieval fails; desktop editor available for refinement

### CUJ 3: Solar Installer Runs Professional Assessment

*   **Given**: Professional user authenticated (tenant member), entitlement for sealed reports, on `/app/solar` Insights tab, site selected
*   **When**: User configures system (kWp, battery, azimuth, tilt) → imports load CSV (validated) → selects CoCT/Eskom/both → runs assessment
*   **Then**: Assessment queued with `assessmentId`; SSE stream shows stage progress (PVGIS → Astronomy → Dispatch → Financing → Permissions → Manifest → Seal); results render in two-column CoCT/Eskom diff (causal + ceiling); plain report downloadable; sealed report downloadable (entitlement consumed); all figures provenance-badged

### CUJ 4: Municipal Planner Views Trends Dashboard

*   **Given**: Municipal user authenticated (tenant_admin or super_admin), on `/app/solar` Insights tab, Trends sub-tab
*   **When**: User selects metric (Adoption / Tariff ROI / Capex LCOE / Grid Constraints) → time range → suburb filter
*   **Then**: Heatmap/chart renders from pre-aggregated nightly batch; data provenance shown (Deeds + Building Plans / Tariff Annexure / PVGIS + Cost Curves / Transformer Loading); export JSON for GIS integration

### CUJ 5: Anonymous User Hits Rate Limit

*   **Given**: Anonymous user on `/app/solar` Screen tab, rapidly panning/zooming
*   **When**: Per-IP rate limit exceeded (configurable, default 60 req/min)
*   **Then**: 429 response with `Retry-After` header; UI shows "Slow down — rate limited" toast with countdown; tiles still load from CDN cache (no origin hit)

--------------------------------------------------------------------------------

## Technical Plan (Architecture)

### High-Level Architecture

```text
┌─────────────────────────────────────────────────────────────────────────────┐
│                           /app/solar (Single Entry)                          │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────────────────────────────┐  │
│  │   Screen    │  │    Sites    │  │            Insights                 │  │
│  │    Tab      │  │    Tab      │  │              Tab                    │  │
│  │  (Public)   │  │ (Authed)    │  │        (Paid, Entitled)             │  │
│  └──────┬──────┘  └──────┬──────┘  └──────────────┬──────────────────────┘  │
└─────────┼────────────────┼────────────────────────┼──────────────────────────┘
          │                │                        │
          ▼                ▼                        ▼
┌─────────────────────┐ ┌─────────────────┐ ┌─────────────────────────────┐
│ Pre-computed Tiles  │ │ SolarSiteService │ │ Assessment Pipeline         │
│ (PMTiles/Vector)    │ │ - Roof Capture   │ │ ┌─────────────────────────┐ │
│ - Nightly Batch Job │ │ - UTM 34S Area   │ │ │ 1. PVGIS TMY Adapter    │ │
│ - CDN Cached        │ │ - Tenant Isolation│ │ │ 2. Astronomy Core      │ │
│ - Zero Live PVGIS   │ │ - Photo-to-Poly  │ │ │ 3. Dispatch Engine     │ │
└─────────────────────┘ └─────────────────┘ │ │ 4. Financing Engine     │ │
                                            │ │ 5. Permissions Service  │ │
┌─────────────────────┐                     │ │ 6. Manifest Generator   │ │
│ Shared Services     │                     │ │ 7. Seal Engine (P0-B)   │ │
│ - pvgisAdapter      │◄────────────────────┤ │ 8. PDF Generator        │ │
│ - Astronomy Core    │                     │ └─────────────────────────┘ │
│ - Dispatch Engine   │                     │              │              │
│ - Financing Engine  │                     │              ▼              │
│ - Tariff Plan Store │                     │ ┌─────────────────────────┐ │
│ - Load Import       │                     │ │ Observability           │ │
│ - Two-Branch Comp   │                     │ │ - assessmentId (UUID)   │ │
│ - Seal Engine       │                     │ │ - Structured Logs       │ │
│ - PDF Generator     │                     │ │ - Latency SLO (p50/95/99)│ │
└─────────────────────┘                     │ │ - PVGIS Prometheus Metrics│ │
                                            │ └─────────────────────────┘ │
┌─────────────────────┐                     └─────────────────────────────┘
│ Data Stores         │
│ - PostgreSQL        │◄──── energy schema (intervals, tariffs, dispatch, assessments)
│   (Drizzle)         │
│ - Firestore         │◄──── user sessions, site metadata, entitlements
│ - Azure Blob        │◄──── sealed reports, PMTiles, load CSVs (parsed→discarded)
└─────────────────────┘
```

### Data Flow: Assessment Pipeline

```text
User Request (siteId, config, loadCSV?) 
    │
    ▼
Create Assessment Record (assessmentId, status=QUEUED, tenantId, siteId)
    │
    ▼
Worker Thread Pool (max 3 concurrent/tenant, 30s timeout)
    │
    ├──► Stage 1: PVGIS TMY Fetch (parameter-hash cache → golden fixture → live → fallback_disk)
    │       │
    │       ▼
    │    Stage 2: Astronomy Core (sun position, shading per roof plane, PV yield) — **D-16 gate enforced**
    │       │       (D-16 gate: NOAA SPA fixtures + solstice check MUST pass)
    │       ▼
    │    Stage 3: Dispatch Engine (causal + perfect-foresight, SOC bounds, export rule)
    │       │
    │       ▼
    │    Stage 4: Financing Engine (NPV, IRR, 3×3 sensitivity, replacements)
    │       │
    │       ▼
    │    Stage 5: Permissions Checklist (PROPOSED rules + official links only)
    │       │
    │       ▼
    │    Stage 6: Evidence Manifest (all sources, versions, hashes, provenance)
    │       │
    │       ▼
    │    Stage 7: Seal Engine (hashes source-snapshot **bytes**, not payload) → P0-B gate
    │       │
    │       ▼
    │    Stage 8: PDF Generator (plain + sealed if entitled)
    │       │
    ▼
Assessment Complete (status=COMPLETED, results stored, SSE stream closed)
```

### Key Components & Reuse

| Component | Source | Role in Solar Insights |
|-----------|--------|------------------------|
| `SolarSiteService` | `src/services/solar/SolarSiteService.ts` | Site CRUD, roof validation, UTM 34S area, tenant isolation, photo-to-polygon mobile flow |
| `pvgisAdapter` | `src/services/solar/pvgisAdapter.ts` | TMY GET, parameter-hash cache, golden fixtures, offline fallback (D-19, D-17, D-21) |
| `solarSimulationService` (revived) | `src/services/solarSimulationService.ts` | **Single astronomy core**: sun position, solstice, shading, PV yield (D-15, D-16) |
| `solarDispatchEngine` | `src/services/solar/solarDispatchEngine.ts` | Causal + perfect-foresight dispatch, energy conservation, SOC bounds |
| `solarFinancingEngine` | `src/services/solar/solarFinancingEngine.ts` | 20-25yr cash flows, NPV, Newton-Raphson IRR, 3×3 sensitivity, replacements |
| `tariffPlanStore` | `src/services/solar/tariffPlanStore.ts` | CoCT/Eskom TOU rates, export tariffs, fixed charges, distributor registry |
| `TwoBranchComparisonService` | `src/services/solar/twoBranchComparisonService.ts` | CoCT vs Eskom diff, causal + ceiling, unknown distributor = both branches |
| `LoadImportService` | `src/services/solar/loadImportService.ts` | Derived intervals only, malformed/duplicate/overlapping/wrong-tz rejection |
| `SolarPermissionsService` | `src/services/solar/solarPermissionsService.ts` | PROPOSED rules + official links (heritage, environmental, building, utility) |
| `SolarManifestGenerator` | `src/services/solar/solarManifestGenerator.ts` | Evidence manifest for sealing (sources, versions, hashes, provenance) |
| `SolarDossierPdfService` | `src/services/solar/solarDossierPdfService.ts` | PDF report generation (plain + sealed) |
| `solarProviderKey` | `src/services/solar/solarProviderKey.ts` | Single Google credential resolver, deprecated fallback, 25-day cache (P0-E) |

### Prerequisites (Must Complete Before Any Feature Code)

| ID | Workstream | Exit Condition |
|----|------------|----------------|
| P0-A | Licence gate | Dataset with `UNKNOWN`/`NONCOMMERCIAL_ONLY`/`RESTRICTED`/expired cannot reach commercial output; Google Solar retro-fitted + classified |
| P0-B | Seal-engine repair | Verification covers source-snapshot bytes + manifest; positive control proves check can fail |
| P0-C | Energy schema | New `energy` schema + migrations (additive only); **system of record per energy entity declared** |
| P0-D | `TariffEstimator` correction | Property-rate constants delegate to `coctFY2025()`; electricity rates leave component |
| P0-E | Solar hygiene | One Google credential; solar host in `tool.egress`; cache ≤25d (ToS); panel relabelled |

### Observability Contract

| Metric | Type | Description |
|--------|------|-------------|
| `solar_assessment_duration_seconds` | Histogram | p50/p95/p99 per stage (PVGIS, Astronomy, Dispatch, Financing, Permissions, Manifest, Seal, PDF) |
| `solar_assessment_total_duration_seconds` | Histogram | End-to-end assessment latency |
| `solar_pvgis_cache_hits_total` | Counter | PVGIS parameter-hash cache hits |
| `solar_pvgis_fixture_usage_total` | Counter | Golden fixture usage |
| `solar_pvgis_fallback_total` | Counter | fallback_disk usage |
| `solar_pvgis_live_latency_seconds` | Histogram | Live PVGIS API latency |
| `solar_pvgis_errors_total` | Counter | PVGIS errors by status code |
| `solar_worker_queue_depth` | Gauge | Pending assessments per tenant |
| `solar_worker_active_total` | Gauge | Running assessments per tenant |
| `solar_seal_verification_total` | Counter | Seal verification pass/fail |
| `solar_entitlement_consumed_total` | Counter | Sealed report entitlements consumed |

### API Contracts

**GET `/api/solar/screening/tiles/{z}/{x}/{y}.pbf`** (or `.pmtiles`)
- Response: Vector tile / PMTile with suburb metrics (ROI, capacity, payback, CO₂)
- Cache-Control: `public, max-age=86400, stale-while-revalidate=604800`
- Provenance in tile properties: `provenance: "Verified|Modelled|Assumed|Unavailable"`

**POST `/api/solar/sites`** (auth + tenant)
- Body: `{ name, description, erfNumber, address, primaryCrs, centerCoordinate, roofCaptures[] }`
- `roofCaptures`: `{ id, name, coordinates[][], pitchDegrees, azimuthDegrees, crs, provenance }`
- Response: `{ site: SolarSite }`

**GET `/api/solar/sites/:siteId`** (auth + tenant)
- Response: `{ site: SolarSite }`

**POST `/api/solar/assessments`** (auth + tenant + entitlement check for sealed)
- Body: `{ siteId, config: { systemKwp, batteryKwh, azimuth, tilt, distributor }, loadCsvBase64? }`
- Response: `{ assessmentId, status: "QUEUED", sseUrl: "/api/solar/assessments/:assessmentId/stream" }`

**GET `/api/solar/assessments/:assessmentId/stream`** (SSE)
- Events: `stage: { stage, progress, message }`, `complete: { resultUrl, sealedUrl? }`, `error: { code, message }`

**GET `/api/solar/assessments/:assessmentId/report`** (auth + tenant)
- Query: `?format=plain|sealed`
- Response: PDF download (Content-Disposition: attachment)

**GET `/api/solar/trends/:metric`** (auth + tenant_admin/super_admin)
- Query: `?metric=adoption|tariff_roi|capex_lcoe|grid_constraints&timeRange=2024-01..2026-12&suburb=...`
- Response: `{ data: GeoJSON|TimeSeries, provenance: {...} }`

--------------------------------------------------------------------------------

## Alternatives Considered

### Alternative A: Single `/app/solar` with Three Tabs (Adopted)

*   **Pros**: Progressive disclosure; single entry point; shared services; unified provenance model; mobile+desktop in one IA
*   **Cons**: Tab switching adds one click; Insights tab hidden until entitlement
*   **Reason for Selection**: Eliminates three parallel routes (`/app/solar`, `/app/solar/screen`, `/app/solar/insights`); reduces cognitive overhead; reuses SolarPage shell

### Alternative B: Separate Routes for Screen/Insights (Rejected)

*   **Pros**: Explicit URLs for sharing; separate bundle splitting possible
*   **Cons**: Three solar entry points = cognitive overhead; duplicated shell/components; inconsistent provenance badges; mobile/desktop split awkward
*   **Reason for Rejection**: Goldfish [ux-1] — three entry points confuse users; single `/app/solar` with tabs is standard progressive disclosure pattern

### Alternative C: Live PVGIS for Public Screening (Rejected)

*   **Pros**: Real-time data; no batch infrastructure
*   **Cons**: **Free quota faucet → JRC ban**; no rate limiting on anonymous; unbounded cost
*   **Reason for Rejection**: Goldfish [cost-1] — anonymous PVGIS calls will get CapeWise banned; pre-computed nightly tiles mandatory

### Alternative D: Desktop-Only Roof Capture (Rejected)

*   **Pros**: Simpler implementation; full polygon editor on large screen
*   **Cons**: **Installers work on-site (mobile)**; breaks primary B2B workflow; D-07 explicitly contradicts user reality
*   **Reason for Rejection**: Goldfish [ux-2] — mobile photo-to-polygon flow required; desktop editor for refinement

### Alternative E: Google Solar API as Layout Optimizer Dependency (Rejected)

*   **Pros**: Roof planes + shading from provider; less custom code
*   **Cons**: **Coverage unverified over Cape Town (R3)**; if absent, optimizer decorative; licence gate (P0-A) may reject
*   **Reason for Rejection**: Goldfish [cost-3] — PVGIS + Open Buildings fallback mandatory; Google Solar = enhancement only

### Alternative F: Full MVP in One Phase (Rejected)

*   **Pros**: Single delivery; all features together
*   **Cons**: Prerequisites block everything; scope creep; schedule risk; no value until S6
*   **Reason for Rejection**: Goldfish [contrarian-1] — Move A rejected; phased delivery (Screen → Sites → Insights) delivers value incrementally

### Alternative G: Partner/Buy Solar SaaS (Rejected)

*   **Pros**: Faster time-to-market; proven tooling
*   **Cons**: Vendor lock-in; data sovereignty; licence conflict; branding dilution; cost per seat
*   **Reason for Rejection**: Goldfish [contrarian-3] — Move C rejected; CapeWise owns the data pipeline and provenance model

--------------------------------------------------------------------------------

## Non-Functional Requirements

### Security & Privacy

*   **PII Scrubbing**: `scrubParcelData` (src/services/geminiService.ts) before any parcel payload reaches LLM (AGENTS.md §9)
*   **Tenant Isolation**: Cross-tenant retrieval fails by UUID (acceptance gate); `SolarSiteService` enforces `tenantId` on all queries
*   **Seal Engine**: Hashes source-snapshot **bytes**, not payload (D-28, P0-B); positive control proves failure mode
*   **Google Solar Key**: Server-only (`GOOGLE_MAPS_PLATFORM_KEY`), never `VITE_` (AGENTS.md §9); `tool.egress` declared (P0-E)
*   **Load CSV**: Parsed → derived intervals stored; raw CSV discarded (D-12); Azure Blob SAS for upload (AGENTS.md §9)
*   **Entitlement Gate**: Sealed report requires verified entitlement consumption (FEAT-COMM-001 or manual approval)

### Performance & Latency

*   **Screen Tab**: Pre-computed tiles via CDN — <200ms tile load; zero origin hits for anonymous
*   **Assessment Pipeline**: Max 30s per assessment (worker thread timeout); SSE streaming for progress
*   **Compute Budget**: Max 3 concurrent assessments per tenant; priority queue with timeout
*   **PVGIS Cache**: Parameter-hash cache (D-20); golden fixtures (D-17); last-known-good (D-21)
*   **Database**: `energy` schema indexed on `assessmentId`, `tenantId`, `siteId`, `createdAt`
*   **Bundle**: Code-split Insights tab (lazy load); Screen/Sites in initial bundle

### Rollout & Rollback

*   **Feature Flags**: `solar_screen_enabled`, `solar_sites_enabled`, `solar_insights_enabled`, `solar_sealed_reports_enabled`
*   **Phase Gates**: S1 (shell) → S2 (tiles) → S3 (assessment) → S4 (financing) → S5 (report/seal) → S6 (pilots)
*   **Rollback**: Disable feature flag; assessment queue drains; no data migration (additive schema)
*   **Canary**: Deploy to staging → run three pilot assessments → verify provenance/seal/compute → promote

--------------------------------------------------------------------------------

## Detailed Implementation Plan

### Target Files to Create/Modify

#### 1. `src/pages/app/SolarPage.tsx` (Modify)
*   **Type / Scope**: React 19 Page Component (Route: `/app/solar`)
*   **Proposed Changes**: 
    *   Replace demo fixture with three-tab layout: `<Tabs defaultValue="screen"> <TabsList> <TabsTrigger value="screen">Screen</TabsTrigger> <TabsTrigger value="sites">Sites</TabsTrigger> <TabsTrigger value="insights">Insights</TabsTrigger> </TabsList> <TabsContent value="screen"><ScreenTab /></TabsContent> <TabsContent value="sites"><SitesTab /></TabsContent> <TabsContent value="insights"><InsightsTab /></TabsContent> </Tabs>`
    *   `ScreenTab`: MapLibre + pre-computed tile source (PMTiles/vector), metric selector dropdown, parcel click → popup with opportunity score + provenance badges + "Get Detailed Assessment" CTA (links to Sites tab)
    *   `SitesTab`: SolarPage existing site shell + roof capture inspector + **mobile photo-to-polygon flow** (camera + GPS + vertex overlay) + desktop polygon editor
    *   `InsightsTab`: Lazy-loaded professional workbench (assessment config, load import, two-branch results, trends, report download)
    *   Progressive enhancement: Insights tab hidden/disabled without entitlement; feature flag `solar_insights_enabled`

#### 2. `src/components/solar/ScreenTab.tsx` (Create)
*   **Type / Scope**: React Component (Screen Tab Content)
*   **Proposed Changes**:
    *   MapLibre GL map with pre-computed tile source (PMTiles preferred for MapLibre native)
    *   Metric selector: ROI (ZAR/yr) | Capacity (kWp) | Payback (years) | CO₂ Offset (t/yr)
    *   Parcel click handler → fetch parcel metadata from `/api/solar/screening/parcel/:erf` → popup with opportunity score, provenance badges, "Get Detailed Assessment" button
    *   10 UI states: Loading (skeleton tiles), Success, Empty (no data in viewport), Error (tile load failed), Unauthorized (not applicable), Forbidden (not applicable), Offline (cached tiles), Slow Network (spinner), Retry (button), Partial Failure (some tiles missing)
    *   WCAG AA: focus-ring on metric selector, map keyboard navigation, parcel popup focus trap
    *   Design tokens only: `surface-*`, `primary-*`, `state-*`, `focus-ring`

#### 3. `src/components/solar/SitesTab.tsx` (Create)
*   **Type / Scope**: React Component (Sites Tab Content)
*   **Proposed Changes**:
    *   Desktop: SolarPage existing site list + roof capture inspector (reuse)
    *   Mobile: Photo-to-polygon flow — `<input type="file" accept="image/*" capture="environment" />` + GPS (`navigator.geolocation`) + vertex overlay canvas (4-8 taps) → `USER_AUTHORED` polygon → `SolarSiteService.createSite()`
    *   Site list: tenant-scoped, create/edit/delete, CRS badge (EPSG:32734), provenance badge
    *   Cross-tenant retrieval test: attempt fetch other tenant's site → expect 404

#### 4. `src/components/solar/InsightsTab.tsx` (Create)
*   **Type / Scope**: React Component (Insights Tab Content, Lazy Loaded)
*   **Proposed Changes**:
    *   Assessment configuration panel: system kWp, battery kWh, azimuth, tilt, distributor (CoCT/Eskom/Both)
    *   Load import: CSV drag-drop → `LoadImportService` validation → derived intervals preview
    *   Run assessment button → POST `/api/solar/assessments` → SSE stream to `/api/solar/assessments/:id/stream`
    *   Results view: Two-column CoCT/Eskom diff (causal estimate primary, ceiling secondary) per D-23
    *   Trends sub-tab: Metric selector (Adoption/Tariff ROI/Capex LCOE/Grid Constraints), time range, suburb filter
    *   Report download: Plain (free) + Sealed (entitlement-gated, consumes credit)
    *   Provenance badges on every figure (Verified/Modelled/Assumed/Unavailable)

#### 5. `src/services/solar/screeningTileService.ts` (Create)
*   **Type / Scope**: TypeScript Service (Nightly Batch Job)
*   **Proposed Changes**:
    *   `generateScreeningTiles()`: For each suburb polygon (CoCT Official Planning Suburbs), compute opportunity score using PVGIS TMY (cached) + Open Buildings roof area + active tariff
    *   Output: PMTiles archive (`.pmtiles`) or MBTiles uploaded to Azure Blob `app-uploads/tiles/solar/screening/{date}.pmtiles`
    *   CDN invalidation on upload
    *   Scheduled via cron (0 2 * * *) or GitHub Actions workflow
    *   Metrics: suburb count, tile count, generation duration, PVGIS cache hit rate

#### 6. `src/services/solar/assessmentPipeline.ts` (Create)
*   **Type / Scope**: TypeScript Service (Worker Thread Pool)
*   **Proposed Changes**:
    *   `AssessmentPipeline` class: `run(assessmentId, config)` → stages with SSE progress emission
    *   Stage 1: PVGIS TMY fetch (parameter-hash cache → golden fixture → live → fallback_disk)
    *   Stage 2: Astronomy core (sun position, shading per roof plane, PV yield) — **D-16 gate enforced**
    *   Stage 3: Dispatch engine (causal + perfect-foresight, SOC bounds, export rule)
    *   Stage 4: Financing engine (NPV, IRR, 3×3 sensitivity, replacements)
    *   Stage 5: Permissions checklist (PROPOSED + links)
    *   Stage 6: Manifest generator (sources, versions, hashes, provenance)
    *   Stage 7: Seal engine (hashes source-snapshot **bytes**) — **P0-B gate enforced**
    *   Stage 8: PDF generator (plain + sealed if entitled)
    *   Worker thread pool: `worker_threads`, max 3 concurrent/tenant, 30s timeout, priority queue
    *   `assessmentId` propagated through all stages for observability

#### 7. `src/services/solar/astronomyCore.ts` (Create / Revive from `solarSimulationService.ts`)
*   **Type / Scope**: TypeScript Module (Single Astronomy Core)
*   **Proposed Changes**:
    *   Extract NOAA SPA algorithms from `solarSimulationService.ts` (sun position, solstice, peak irradiance)
    *   Add shading calculation per roof plane (azimuth, tilt, hourly sun position → shadow mask)
    *   Add PV yield model: `yield = area × orientationFactor × (1 - shadingFactor) × irradiance × derate`
    *   **D-16 HARD GATE**: Unit tests against NOAA SPA published test vectors + Cape Town solstice sunrise/sunset check
    *   Delete: `MassingSimulator` inline maths, `building3dService` SEED_BUILDINGS, `mapLayerRegistry` solar_potential stub
    *   Export: `calculateSunPosition(lat, lon, date)`, `calculateShading(roofPlane, dateRange)`, `calculatePvYield(roofPlane, tmyData)`

#### 8. `src/db/energySchema.ts` (Create)
*   **Type / Scope**: Drizzle Schema (PostgreSQL `energy` schema)
*   **Proposed Changes**:
    *   Tables: `assessments`, `assessment_stages`, `interval_series`, `tariff_plans`, `dispatch_results`, `financing_results`, `sealed_reports`
    *   Indexes: `assessmentId` (PK), `tenantId`, `siteId`, `createdAt`, `status`
    *   **System of record declared per entity** (per OQ3 resolution)
    *   Migrations: additive only, no existing table alterations

#### 9. `server.ts` (Modify) — API Routes
*   **Type / Scope**: Express 5 Route Handlers
*   **Proposed Changes**:
    *   `GET /api/solar/screening/tiles/{z}/{x}/{y}.pbf` → serve PMTiles/vector tiles from Azure Blob (CDN cached)
    *   `GET /api/solar/screening/parcel/:erf` → parcel opportunity score + provenance
    *   `POST /api/solar/assessments` → create assessment, enqueue in worker pool, return SSE URL
    *   `GET /api/solar/assessments/:id/stream` → SSE progress events
    *   `GET /api/solar/assessments/:id/report?format=plain|sealed` → PDF download (entitlement check for sealed)
    *   `GET /api/solar/trends/:metric` → trends data (tenant_admin/super_admin only)
    *   Rate limiting: per-IP (screening), per-tenant (assessments), global PVGIS budget
    *   Prometheus metrics endpoint: `/metrics` (solar_* metrics)

#### 10. `src/types/solarScreening.ts` (Create)
*   **Type / Scope**: TypeScript Types (Screening Tile Data Contracts)
*   **Proposed Changes**:
    *   `ScreeningTileProps`: `{ suburbId, metric, value, provenance, tileVersion }`
    *   `ParcelOpportunityScore`: `{ erf, score, roofAreaM2, annualGhKwhM2, orientationFactor, shadingFactor, tariffRate, provenance }`

#### 11. `src/types/solarAssessment.ts` (Create)
*   **Type / Scope**: TypeScript Types (Assessment Pipeline Contracts)
*   **Proposed Changes**:
    *   `AssessmentConfig`: `{ siteId, systemKwp, batteryKwh, azimuth, tilt, distributor }`
    *   `AssessmentResult`: `{ assessmentId, stages[], twoBranchComparison, financing, permissions, manifest, plainReportUrl, sealedReportUrl? }`
    *   `StageProgress`: `{ stage, progress, message, durationMs, cacheHit }`

#### 12. `e2e-verification/solar-insights.spec.ts` (Create)
*   **Type / Scope**: Playwright E2E Tests
*   **Proposed Changes**:
    *   Public screening: load `/app/solar` → Screen tab → tiles render → metric switch → parcel click → popup
    *   Mobile site creation: authenticate → Sites tab → photo-to-polygon flow → site saved → desktop edit
    *   Professional assessment: authenticate + entitlement → Insights tab → config → load CSV → run → SSE progress → results render → plain report download → sealed report download (entitlement consumed)
    *   Cross-tenant isolation: tenant A creates site → tenant B cannot fetch → 404
    *   Provenance badges: every figure shows badge, matches internal tier
    *   Compute budget: 3 concurrent assessments → 4th queued → timeout at 30s
    *   Seal engine: positive control (tampered manifest → seal fails)

#### 13. `scripts/generate-screening-tiles.ts` (Create)
*   **Type / Scope**: CLI Script (Nightly Batch)
*   **Proposed Changes**:
    *   Fetches CoCT suburb polygons (Official Planning Suburbs FeatureServer)
    *   For each suburb: PVGIS TMY (cached) + Open Buildings roof area + tariffPlanStore active rate
    *   Computes opportunity score per parcel, aggregates to suburb tile
    *   Outputs PMTiles to Azure Blob `app-uploads/tiles/solar/screening/{YYYY-MM-DD}.pmtiles`
    *   Logs: suburb count, PVGIS cache hit rate, generation time, tile byte size

#### 14. `src/components/env/SolarPotentialPanel.tsx` (Modify)
*   **Type / Scope**: React Component (Existing Environmental Panel)
*   **Proposed Changes**:
    *   Relabel "illustrative" per D-01
    *   Remove `Tier-0` badge entirely
    *   Heuristic values (400W/panel, 1500 kWh/m²·yr) never appear in report artifacts
    *   Links to `/app/solar` for detailed assessment

#### 15. `src/services/solar/solarSimulationService.ts` (Modify / Consolidate)
*   **Type / Scope**: TypeScript Module (Astronomy Core)
*   **Proposed Changes**:
    *   Strip to NOAA SPA algorithms only (sun position, solstice, peak irradiance)
    *   Add shading + PV yield functions (consumed by assessmentPipeline, screeningTileService)
    *   Delete: MassingSimulator inline maths, building3dService pseudo-data, mapLayerRegistry stub
    *   **D-16 TESTS**: NOAA SPA fixtures + Cape Town solstice check in `__tests__/astronomyCore.test.ts`

### Verification Plan

*   **Compilation/Build**: `npm run build` (must pass)
*   **Type Check**: `npx tsc --noEmit` (must pass)
*   **Lint**: `npx eslint "src/" --quiet` (must pass)
*   **Unit Tests**: `npm run test:quality` (must pass, includes astronomy core NOAA SPA fixtures)
*   **Security Scan**: `npm run security:scan` + `npm run security:gate` (must pass)
*   **Compliance**: `npm run compliance:check` (must pass)
*   **Docs Links**: `npm run docs:links` (must pass)
*   **Governance**: `npm run governance:gate -- --dir .` (must pass)
*   **E2E Tests**: `npx playwright test e2e-verification/solar-insights.spec.ts` (must pass)
*   **Accessibility**: `node scripts/qa/a11y-assert.mjs --url http://localhost:5173/app/solar --forbid all` (must pass)
*   **Contrast Probe**: `node scripts/qa/contrast-probe.mjs --base http://localhost:5173` (must pass)
*   **Pilot Validation**: Three pilot assessments (City, Eskom, Heritage) — all routes compute correctly; Eskim never receives CoCT tariff; provenance badges accurate; sealed reports verify

--------------------------------------------------------------------------------

*Drafted with EGM*