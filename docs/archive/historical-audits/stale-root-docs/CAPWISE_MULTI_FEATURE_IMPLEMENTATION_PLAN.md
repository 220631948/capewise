<!--
FILE: docs/archive/historical-audits/stale-root-docs/CAPWISE_MULTI_FEATURE_IMPLEMENTATION_PLAN.md
PURPOSE: Historical or superseded documentation retained as evidence, not current instruction.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# CapeWise Urban Property Intelligence
## Multi-Feature Expansion & System Improvement Implementation Plan
**Artifact Document:** `CAPWISE_MULTI_FEATURE_IMPLEMENTATION_PLAN.md`  
**Author:** Principal Software Architect, GIS Engineer, Full-Stack Lead  
**Date:** 2026-10-01  
**Operating Mode:** Plan-First · High Reasoning · Non-Destructive

---

## 1. Executive Summary

This implementation plan establishes the architectural blueprint for expanding CapeWise into a unified, high-precision Urban Property and Planning Intelligence platform. Following exhaustive multi-subagent reconnaissance and deep Socratic interrogation (`/grill-me`), we resolve critical architectural disconnects: bridging the runtime schism between `agent-core` and the 10 planning services, replacing synthetic sine-wave walkability circles with a true multimodal street-network and slope-aware isochrone engine, empowering property professionals with a statutory Municipal Planning By-Law (MPBL Section 42) departure motivation copilot, and delivering live map-driven infill housing suitability screening. 

Simultaneously, this program executes a rigorous system hardening package: patching a critical P0 tenant isolation vulnerability in `firestore.rules`, securing `POST /api/gemini` against unauthorized public quota drain, resolving keyboard accessibility bugs in `OmniSearchPalette.tsx`, and eliminating visual duplication in `RightDetailDrawer.tsx`.

---

## 2. Current-State Findings & Architectural Audit

### 2.1 The Two Disconnected Agent Systems (Architectural Runtime Schism)
- **Finding:** The repository contains two disconnected agent runtimes:
  1. `src/agent-core/` (`AgentEngine` in `loop.ts`): Powers `UnifiedIntelligenceRail.tsx` on `/app/map` via SSE streaming (`POST /api/agent/stream`).
  2. `PlanningAgentRuntime.ts`: Standalone engine mounted on `server.ts` (`POST /api/planning/agent/execute`) serving `/app/planning`.
- **Impact:** `agent-core` has zero access to statutory planning services (`PlanningScreeningService`, `ParcelPotentialService`, `FifteenMinuteCityService`, `ClimateResilienceService`). When users prompt the map assistant regarding statutory setbacks, zoning capacity, or flood risk, it falls back to basic zoning strings without executing statutory checks.
- **DAG Validator Desynchronization:** While `env_solar`, `env_airquality`, `gemini_area_summary`, and `neighborhood_profile` were added to `tools/registry.ts`, `ALLOWED_TOOL_NAMES` in `dagValidator.ts` still only permits 9 tools, causing runtime validation rejections when the LLM emits new tools.

### 2.2 Synthetic Walksheds & Topography Disconnect
- **Finding:** `FifteenMinuteCityService.ts` claims to compute network-routed pedestrian walksheds from CoCT OpenStreetMap data. In reality, `generateIsochronePolygon` generates a synthetic sine-wave circle:
  $$\text{radius} = r \times (0.85 + 0.15 \times \sin(\text{angle} \times 3))$$
- **Impact:** Physical barriers (N1/N2 freeways, railway lines, Salt River canal, Table Mountain slopes) are completely ignored, producing false walkability claims.

### 2.3 Passive Planning Constraints & Dead-Ends
- **Finding:** In `ParcelPlanningTab.tsx`, when `PlanningScreeningService` flags a development constraint (e.g., proposed FAR exceeds 1.0 or height exceeds 10m on SR1), the UI halts with a passive badge.
- **Impact:** Users are offered no actionable statutory remedy (such as an application for permanent departure under MPBL Section 42).

### 2.4 Trapped Housing Suitability MCDA Engine
- **Finding:** The 8-criteria social housing suitability engine in `HousingSuitabilityService.ts` is trapped in a static 25-parcel mock on `/app/planning`.
- **Impact:** Users on `/app/map` cannot evaluate infill housing suitability across real parcels in their active viewport or selection buffer.

### 2.5 Security, Accessibility & UX Vulnerabilities
- **P0 Tenant Write Bypass (`firestore.rules` lines 143–152):** `isRequestTenantMatch()` returns `true` if `isRequestOwnerMatch()` is true. Any authenticated user setting `ownerUid: request.auth.uid` can write across tenants.
- **P0 Public Quota Drain (`server.ts` lines 1268–1350):** `POST /api/gemini` allows unauthenticated callers to execute `parseQuery`, `chat`, and `insights`, risking Google AI Studio quota exhaustion.
- **Keyboard Bug (`OmniSearchPalette.tsx`):** Pressing `Enter` on a highlighted layer search result fails to toggle the layer.
- **UI Duplication (`RightDetailDrawer.tsx`):** Redundant 500m buffer controls (lines 1168–1186 vs 1430–1536) and duplicate Cape Flats stormwater hazard cards (lines 871–919 vs 1190–1209).

---

## 3. Coherent Feature Selection & Scope Boundary

```mermaid
flowchart TD
    subgraph SelectedFeatures ["Approved Feature Package (Option A)"]
        F1["Feature 1: Integrated Planning & Spatial Copilot in agent-core"]
        F2["Feature 2: True Multimodal Network Isochrone Walkshed Engine"]
        F3["Feature 3: Statutory Departure & Bylaw Motivation Copilot (MPBL Sec 42)"]
        F4["Feature 4: Viewport-Grounded Infill Housing Suitability Screener"]
    end

    subgraph HardeningPackage ["System Improvement & Hardening Package"]
        H1["P0: Strict Tenant Isolation in firestore.rules"]
        H2["P0: Authentication Gate on POST /api/gemini"]
        H3["P1: OmniSearchPalette Layer Keyboard Activation & WAI-ARIA"]
        H4["P1: RightDetailDrawer Deduplication & Intelligence Tab Consolidation"]
    end

    F1 --> F2
    F1 --> F3
    F1 --> F4
    F1 -.-> H4
    H1 -.-> F4
    H2 -.-> F1
```

### Feature 1: Integrated Planning & Spatial Copilot in `agent-core`
- **Problem:** Two separate agent runtimes; map copilot lacks planning tools; DAG validator desynchronized.
- **Solution:** 
  1. Author 4 new tools in `src/agent-core/tools/`:
     - `planning_prescreen`: Evaluates proposals against CoCT MPBL rules (FAR, height, setbacks, parking).
     - `parcel_potential`: Computes 0–100 development potential score with sub-score breakdowns.
     - `accessibility_isochrones`: Computes network-routed travel sheds and amenity coverage.
     - `climate_resilience`: Audits multi-hazard exposure (Keysers River floodline, WUI fire, heat).
  2. Synchronize `ALLOWED_TOOL_NAMES` in `dagValidator.ts` and tool definitions in `llmPlanner.ts`.
  3. Stream GeoJSON results directly to `agentScratchpadStore` with live status in `UnifiedIntelligenceRail.tsx`.
- **Complexity:** Medium | **Risk:** Low | **File Surface:** ~6 files

### Feature 2: True Multimodal Pedestrian & Transit Isochrone Walkshed Engine
- **Problem:** Synthetic sine-wave distorted circle ignores physical barriers, rail lines, and slope.
- **Solution:** 
  1. Replace the sine formula in `FifteenMinuteCityService.ts` with a hybrid deterministic network routing engine.
  2. Implement **Tobler’s Hiking Function** for slope-adjusted pedestrian velocity:
     $$W = 6 \cdot e^{-3.5 \cdot |\tan(\theta) + 0.05|}$$
  3. Traverse real pedestrian and road network segments, clipping against railway and freeway barrier corridors.
  4. Bundle a high-fidelity Cape Town topological road-graph fixture for 100% offline resilience and zero API fragility.
  5. Render 5, 10, and 15-minute travel-time polygons onto MapLibre with category-specific civic amenity coverage.
- **Complexity:** Medium-High | **Risk:** Medium | **File Surface:** ~4 files

### Feature 3: Statutory Departure & Bylaw Motivation Copilot (MPBL Section 42)
- **Problem:** Constraint warnings in `ParcelPlanningTab` leave property professionals stranded with no statutory recourse.
- **Solution:**
  1. When constraints are identified (e.g. proposed FAR > permissible FAR or height exceeds limit), render a *"Draft Departure Motivation (MPBL Section 42)"* action.
  2. Extract cadastral parameters, current zoning category (e.g. SR1, GB1), surrounding land-use baseline, and calculate exact metric deltas.
  3. Ground generation in CoCT MPBL Section 42 criteria (transit-oriented densification, spatial equity, economic resilience).
  4. Present structured motivation draft with clear advisory disclaimers, 1-click copy, save to Property Notes, and export to the SHA-256 attested PDF dossier.
- **Complexity:** Medium | **Risk:** Low | **File Surface:** ~4 files

### Feature 4: Viewport-Grounded Infill Housing Suitability Screener
- **Problem:** Housing Suitability MCDA engine is isolated in a static 25-parcel mock on `/app/planning`.
- **Solution:**
  1. Add an action to `SpatialActionHUD` / `SelectionToolbar`: *"Screen for Infill Housing"*.
  2. Pass selected parcels or spatial buffer to `POST /api/planning/suitability/evaluate`.
  3. Rank parcels by the 8 statutory criteria (extent, public ownership, transit proximity, slope, hazards).
  4. Stream ranked GeoJSON to `agentScratchpadStore`, coloring parcels on MapLibre (Emerald = High Priority, Amber = Moderate, Slate = Constrained).
  5. Provide 1-click compilation of cryptographic SHA-256 PDF dossiers.
- **Complexity:** Medium | **Risk:** Low | **File Surface:** ~5 files

---

## 4. Existing-System Improvement & Hardening Specification

1. **`firestore.rules` Security Patch:**
   - Remove `isRequestOwnerMatch()` from `isRequestTenantMatch()`.
   - Ensure writes strictly require: `isSuperAdmin() || (request.auth.token.tenantId == request.resource.data.tenantId)`.
2. **`server.ts` Gemini Quota Security Patch:**
   - Apply `requireAuth()` to `POST /api/gemini` across `parseQuery`, `chat`, and `insights`.
3. **`OmniSearchPalette.tsx` Keyboard Activation & WAI-ARIA:**
   - In `onKeyDown`, add handling for `filterMode === 'layers'` on `Enter` key to toggle the active layer.
   - Add `role="option"`, `id`, and `aria-selected` to search results; add `role="listbox"` to the container.
4. **`RightDetailDrawer.tsx` Deduplication & Tab Elevation:**
   - Remove duplicate 500m buffer toggle (lines 1168–1186), retaining the expanded buffer scanner (lines 1430–1536).
   - Remove duplicate Cape Flats stormwater hazard card (lines 1190–1209), retaining the primary card (lines 871–919).
   - Elevate the `intelligence` tab to host the new **Statutory Planning & Departure Copilot**, removing the redundant duplicate of `<PropertySpatialContextCard />`.

---

## 5. Architectural Contracts & Invariants

### 5.1 Spatial Contract
- **EPSG:4326 Mandatory Storage & Compute Boundary:** All coordinates in Firestore, API payloads, agent tools, and Turf.js calculations are strictly `[longitude, latitude]`.
- **EPSG:3857 Viewport Rendering:** MapLibre GL natively projects EPSG:4326 geometries onto Spherical Mercator.
- **Null-Island Invariant:** Reject coordinates centering on `[0, 0]`.
- **Modular Turf Imports:** Import strictly from `@turf/buffer`, `@turf/distance`, `@turf/kinks`, `@turf/boolean-point-in-polygon`, etc., avoiding full `@turf/turf` bundle bloat.

### 5.2 Tenancy Contract
- Identity resolved claims-first: `super_admin`, `tenant_admin`, `standard_user`.
- Never trust client-supplied `tenantId` or `role`.

### 5.3 Zero-Fiction & AI Advisory Contract
- AI must never fabricate zoning, coordinates, amenities, or approvals.
- Outputs must distinguish computed fact (Tier 0), external evidence (Tier 1), and AI interpretation (Tier 2).
- Statements not backed by evidence are badged `[general-knowledge]`.
- All statutory outputs must carry the advisory notice: *"Advisory-only planning intelligence tool. Not a municipal approval or legal certification. Must be confirmed with the City of Cape Town Land Use Management Department."*

### 5.4 Mandatory File Header Contract
Every modified or created source file must carry the repository's standard `FILE:` header with truthful `PURPOSE`, `RESPONSIBILITIES`, `KEY ELEMENTS`, `DEPENDENCIES`, `DATA FLOW`, `CHANGE NOTES`, and `AI AGENT NOTES`.

---

## 6. System Architecture & Request Flows

### 6.1 Multi-Agent & Spatial Processing Flow

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant UI as UnifiedIntelligenceRail
    participant Store as agentScratchpadStore
    participant API as Express API (/api/agent/stream)
    participant Engine as AgentEngine (agent-core)
    participant Tools as Planning & Spatial Tools
    participant Map as MapLibre GL Canvas

    User->>UI: "Can I build 4 units on Erf 1029 and what are the setbacks?"
    UI->>API: POST /api/agent/stream (query, viewportCenter)
    API->>Engine: run(query, ctx)
    Engine->>Engine: planHybrid (Fast-Path / Gemini 3 Flash DAG)
    Engine-->>API: Stream event: step_start (planning_prescreen)
    API-->>UI: SSE: step_start
    Engine->>Tools: execute(planning_prescreen, { erf: "1029", units: 4 })
    Tools-->>Engine: StatutoryRuleEvaluation[] + Tier-1 Evidence
    Engine-->>API: Stream event: step_complete + evidence_captured
    API-->>UI: SSE: step_complete (Evidence Card rendered)
    Engine->>Tools: execute(accessibility_isochrones, { erf: "1029" })
    Tools-->>Engine: Isochrone GeoJSON (5, 10, 15 min walksheds)
    Engine-->>API: Stream event: done + features
    API-->>UI: SSE: done
    UI->>Store: addFeatures(isochroneFeatures, 'isochrone')
    Store->>Map: Render AgentScratchpadLayers on canvas
    Map-->>User: Visual walkshed + Departure Copilot trigger in Drawer
```

---

## 7. Implementation Phases & Dependency Order

```mermaid
flowchart LR
    P0["Phase 0: Baseline Verification"] --> P1["Phase 1: Domain Contracts & Types"]
    P1 --> P2["Phase 2: Security & Backend Hardening"]
    P2 --> P3["Phase 3: GIS Isochrone Engine (Feature 2)"]
    P3 --> P4["Phase 4: Agent-Core Planning Tools (Feature 1)"]
    P4 --> P5["Phase 5: Statutory Departure Copilot (Feature 3)"]
    P5 --> P6["Phase 6: Infill Housing Screener (Feature 4)"]
    P6 --> P7["Phase 7: Existing UX Improvements & Deduplication"]
    P7 --> P8["Phase 8: Automated & Regression Testing"]
    P8 --> P9["Phase 9: Browser QA Verification"]
    P9 --> P10["Phase 10: Security, Performance & Final Handover"]
```

### Phase 0: Baseline Verification (Completed)
- `npx tsc --noEmit`: 0 errors.
- `npx eslint --quiet "src/"`: 0 errors.
- Security suite (`npm run test:security`): 40/40 passed.
- E2E platform suite (`scripts/e2e-spatial-platform.test.ts`): 63/63 passed.
- Quality regression suite (`capewise-quality.regression.test.ts`): 33/33 passed.

### Phase 1: Domain Contracts & Types
- Update `src/types/planning.ts` with `StatutoryDepartureRequest`, `StatutoryDepartureMotivation`, and `IsochroneCalculationParams`.
- Update `src/agent-core/types.ts` to register new planning tool names in `AgentToolName`.

### Phase 2: Security & Backend Hardening
- Fix `firestore.rules` lines 143–152 to enforce strict tenant isolation.
- Protect `POST /api/gemini` in `server.ts` with `requireAuth()`.

### Phase 3: GIS Isochrone Engine (Feature 2)
- Refactor `FifteenMinuteCityService.ts` to replace the sine-wave circle with network traversal, Tobler's Hiking Function, barrier clipping, and bundled Cape Town topological fixture.
- Add unit/regression tests in `capewise-quality.regression.test.ts`.

### Phase 4: Agent-Core Planning Tools (Feature 1)
- Author `src/agent-core/tools/planningPrescreen.ts`, `parcelPotential.ts`, `accessibilityIsochrones.ts`, and `climateResilience.ts`.
- Register them in `src/agent-core/tools/registry.ts`.
- Update `ALLOWED_TOOL_NAMES` in `dagValidator.ts` and system prompts in `llmPlanner.ts`.

### Phase 5: Statutory Departure Copilot (Feature 3)
- Create `src/services/planning/StatutoryDepartureService.ts`.
- Mount `POST /api/planning/departure/draft` in `server.ts`.
- Build `StatutoryDepartureCard.tsx` and integrate it into `ParcelPlanningTab.tsx` and the newly elevated `intelligence` tab of `RightDetailDrawer.tsx`.

### Phase 6: Infill Housing Screener (Feature 4)
- Wire spatial selection and buffer tools on `MapPage.tsx` to `HousingSuitabilityService`.
- Connect results to `agentScratchpadStore` and MapLibre `AgentScratchpadLayers`.

### Phase 7: Existing UX Improvements & Deduplication
- Fix `OmniSearchPalette.tsx` keyboard Enter activation for layers and add ARIA roles.
- Remove duplicate 500m buffer and stormwater hazard cards in `RightDetailDrawer.tsx`.
- Elevate `RightDetailDrawer` `intelligence` tab to house the new planning copilot.

### Phase 8: Automated & Regression Testing
- Run `npm run test:security`, `scripts/e2e-spatial-platform.test.ts`, and `scripts/poc6-demo.ts`.
- Add dedicated test cases for new planning tools, isochrones, and departure copilot.

### Phase 9: Browser QA Verification
- Execute real browser testing with seeded users across desktop and responsive viewports.
- Verify console logs, network requests, and zero-fiction citations.

### Phase 10: Security, Performance & Final Handover
- Final audit against all repository invariants.
- Update `CHANGELOG.md`, `ARCHITECTURE.md`, `ROADMAP.md`, `TECH_DEBT.md`.

---

## 8. File Surface Matrix

| File Path | Action | Role & Purpose |
|---|---|---|
| `firestore.rules` | Modify | Patch P0 tenant isolation vulnerability in `isRequestTenantMatch()` |
| `server.ts` | Modify | Secure `POST /api/gemini` with `requireAuth()`, mount departure drafting endpoint |
| `src/types/planning.ts` | Modify | Add domain contracts for statutory departure and isochrone parameters |
| `src/agent-core/types.ts` | Modify | Extend `AgentToolName` union with planning tools |
| `src/agent-core/planner/dagValidator.ts` | Modify | Update `ALLOWED_TOOL_NAMES` to synchronize with tool registry |
| `src/agent-core/planner/llmPlanner.ts` | Modify | Register new planning and environmental tools in LLM planner prompt |
| `src/agent-core/tools/planningPrescreen.ts` | Create | Wrap `PlanningScreeningService` as a stateless `agent-core` tool |
| `src/agent-core/tools/parcelPotential.ts` | Create | Wrap `ParcelPotentialService` as a stateless `agent-core` tool |
| `src/agent-core/tools/accessibilityIsochrones.ts` | Create | Wrap `FifteenMinuteCityService` as a stateless `agent-core` tool |
| `src/agent-core/tools/climateResilience.ts` | Create | Wrap `ClimateResilienceService` as a stateless `agent-core` tool |
| `src/agent-core/tools/registry.ts` | Modify | Register new tools in `createDefaultToolRegistry()` |
| `src/services/planning/FifteenMinuteCityService.ts` | Modify | Replace synthetic sine walkability with real topological network engine |
| `src/services/planning/StatutoryDepartureService.ts` | Create | Multi-criteria MPBL Section 42 departure drafting engine |
| `src/components/planning/StatutoryDepartureCard.tsx` | Create | Interactive UI card for configuring, previewing, and saving departure drafts |
| `src/components/planning/ParcelPlanningTab.tsx` | Modify | Integrate Departure Copilot and link to network isochrones |
| `src/components/map/RightDetailDrawer.tsx` | Modify | Deduplicate buffer/stormwater cards; elevate `intelligence` tab |
| `src/components/search/OmniSearchPalette.tsx` | Modify | Fix layer Enter key activation and WAI-ARIA combobox attributes |
| `src/pages/app/MapPage.tsx` | Modify | Wire Infill Housing Screener to buffer/selection HUD |
| `src/services/planning/capewise-quality.regression.test.ts` | Modify | Add regression assertions for isochrones, departures, and tool execution |

---

## 9. Risk Register & Rollback Strategy

| Risk ID | Description | Severity | Likelihood | Mitigation Strategy |
|---|---|---|---|---|
| **R1** | `firestore.rules` edit causes permission denied for legitimate single-user tenants | High | Low | Run `npm run test:security` and test Firestore emulator with standard and tenant-admin accounts. |
| **R2** | Network isochrone graph traversal induces main-thread UI jank | Medium | Low | Bound traversal radius to 15 minutes (~1200m), limit node count to 2,000, and use spatial index lookup. |
| **R3** | AI departure copilot emits legally invalid or overly confident advice | High | Low | Enforce strict advisory framing; inject mandatory disclaimers; label all outputs as drafts. |
| **R4** | LLM planner emits malformed DAG with new planning tools | Medium | Low | Fast-path regex covers standard prompts; `validateDagPlan()` catches violations and falls back safely. |

### Rollback Strategy
Each phase is implemented on a dedicated feature branch (`feat/urban-intelligence-expansion`) with atomic commits. If any gate fails, changes can be rolled back cleanly via `git revert` without impacting trunk stability.

---

## 10. Definition of Done Matrix

| Gate | Verification Command / Method | Acceptance Criteria |
|---|---|---|
| **TypeScript** | `npx tsc --noEmit` | Exit code 0, zero compilation errors |
| **ESLint** | `npx eslint --quiet "src/"` | Exit code 0, zero linter errors |
| **Security Suite** | `npm run test:security` | All 40+ security and auth tests pass |
| **Quality Regression** | `npx tsx --test src/services/planning/capewise-quality.regression.test.ts` | All existing + new regression tests pass |
| **E2E Spatial Platform** | `npx tsx --test scripts/e2e-spatial-platform.test.ts` | All 63 E2E assertions pass |
| **Agent-Core Demo** | `npx tsx scripts/poc6-demo.ts` | Offline fail-soft and DAG resolution verified |
| **Build Verification** | `npm run build` | Vite SPA build + esbuild server bundle compile cleanly |
| **Browser QA** | Chrome DevTools / manual test | UI tested with zero console errors, full keyboard accessibility |
| **File Headers** | `head -n 12 <file>` | Mandatory `FILE:` header on every modified/created file |
