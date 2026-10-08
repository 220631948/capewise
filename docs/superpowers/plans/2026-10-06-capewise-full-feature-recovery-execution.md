<!--
FILE: docs/superpowers/plans/2026-10-06-capewise-full-feature-recovery-execution.md
PURPOSE: Implementation Plan for CapeWise Full-Stack Feature Recovery, Verification, and Git Integration
LAST-VERIFIED: 2026-10-06
STATUS: Approved for Execution
-->

# CapeWise Full-Stack Feature Recovery, Implementation & Verification Plan

This executable implementation plan translates the mission specification into an ordered, verified, multi-phase execution track across the CapeWise GIS platform.

---

## Mission Architecture & Guardrails

- **Target Repository:** `/home/mr/Desktop/firebase-project`
- **Non-Negotiables:**
  1. Plan before code.
  2. Smallest correct change.
  3. Spatial invariants: EPSG:4326 interchange, EPSG:3857 render-only, Hartebeesthoek94 Lo19 (EPSG:2048) statutory boundaries.
  4. South African planning frameworks: SPLUMA principles, LUPA, MPBL, DMS 2015.
  5. Regulatory boundaries: CapeWise is a due-diligence platform, NOT a replacement for SAGC, SACPLAN, or PLS authorities.
  6. Multi-tenant and RBAC boundaries preserved (`super_admin`, `tenant_admin`, `standard_user`).
  7. Verification before saying "Done". Retest original bugs and run quality regression gates.
  8. Maintenance of `.ai-memory/` according to the domain taxonomy.

---

## Phase 0: Baseline & Instruction Synchronization (Completed)

- [x] Align `AGENTS.md` §18 with the canonical 9-rule operating contract.
- [x] Align `CLAUDE.md`, `GEMINI.md`, and `.github/copilot-instructions.md` as compressed pointers to `AGENTS.md` §18.
- [x] Update `docs/engineering/AI-INSTRUCTIONS-ARCHITECTURE.md` to reference the §1–§18 universal repo policy.
- [x] Verify TypeScript compilation and ESLint baselines.

---

## Phase 1: Security, Identity & Quality Regression Repair

### Task 1.1: Reconcile Auth Guard and Regression Test Assertions in `server.ts`
- **Scope:** `server.ts` routes `/api/admin/auth-diagnostics` and `/api/add-member`.
- **Why:** The recent auth-guard refactor uses shared middleware (`adminRequireRole`, `requireAuth`), but `capewise-quality.regression.test.ts` checks for exact security assertions:
  1. `auth-diagnostics` must verify Bearer token and check administrator role with explicit string error messages.
  2. `add-member` must include anti-escalation guard (`Only super_admin can assign super_admin`) and `crypto.randomBytes` generation.
- **Verification:**
  ```bash
  npm run test:quality
  ```
  Expected: 40/40 tests PASS.

---

## Phase 2: Cadastral, Spatial & CRS Foundation

### Task 2.1: Hartebeesthoek94 Lo19 Coordinate Service & Hook
- **Scope:** `src/services/coordinateTransformService.ts`, `src/hooks/useLoCoords.ts`.
- **Why:** Statutory Cape Town surveys and municipal diagram plans require EPSG:2048 (Lo19, westing Y, southing X in metres).
- **Verification:**
  - Unit tests validating transformation between WGS84 (EPSG:4326) and Lo19 (EPSG:2048).
  - Explicit bounds and axis order validation.

### Task 2.2: Surveyor-General Cadastral Integrity & SG26 Autocomplete
- **Scope:** `src/components/search/SG26Autocomplete.tsx`, `src/source_connectors/cctOpenDataClient.ts`.
- **Why:** SG26 codes must be validated against canonical 26-character Surveyor-General specifications without synthesizing fake codes or silent alterations.
- **Verification:**
  - Automated tests checking valid SG26 formatting and fallback to `unavailable` rather than fabricated values.

### Task 2.3: Server Geometry Sanitizer Middleware
- **Scope:** `server/middleware/geometrySanitizer.ts`, `server.ts`.
- **Why:** Protect backend endpoints against invalid GeoJSON, self-intersecting polygons, out-of-bounds coordinates, and Null Island (`[0,0]`).
- **Verification:**
  - Unit tests verifying structured error responses for malformed geometries.

---

## Phase 3: Property Due Diligence & Multi-Parcel Comparison

### Task 3.1: Multi-Parcel Comparison Matrix (`ComparePage.tsx`)
- **Scope:** `src/pages/app/ComparePage.tsx`, `src/contexts/CompareContext.tsx`.
- **Why:** Enable side-by-side comparison of up to 4 parcels covering extent, zoning, FAR, coverage, height, GV2025, municipal rates, transit accessibility, and environmental constraints.
- **Verification:**
  - Verify sync with map highlighting.
  - Verify four-property ceiling enforcement.

### Task 3.2: Evidence-Backed Due-Diligence Dossier Service
- **Scope:** `src/services/dossierPdfService.ts`.
- **Why:** Generate professional PDF diligence dossiers with explicit provenance tiers, statutory disclaimers, and version timestamps.
- **Verification:**
  - Verify PDF generation handles both complete and partial parcel records gracefully.

---

## Phase 4: Planning & Statutory Intelligence

### Task 4.1: Rezoning & Departure Wizard (`RezoningWizard.tsx`)
- **Scope:** `src/pages/planning/RezoningWizard.tsx`.
- **Why:** Guide users through structured land use applications (DMS 2015, departures, building-line relaxations, height, coverage, parking) with non-authoritative AI motivation drafting.
- **Verification:**
  - Check that AI-generated draft text includes source clauses and statutory disclaimers.

### Task 4.2: Heritage Protection Screener (`HeritagePage.tsx`)
- **Scope:** `src/pages/app/HeritagePage.tsx`.
- **Why:** Screen heritage protection overlays, conservation areas, and heritage grades against authoritative CoCT datasets.
- **Verification:**
  - Ensure heritage status is only asserted when authoritative datasets exist; never infer from visual inspection.

---

## Phase 5: Map UX, Overlay State Machine & Visual Simulation

### Task 5.1: Canonical Overlay State Machine & Docked HUD
- **Scope:** `src/components/map/DockedHUDToolbar.tsx`, `src/store/overlayRegistryStore.ts`.
- **Why:** Resolve UI overlay collisions on `/app/map` across modals, drawers, toolbars, HUDs, and property panels.
- **Verification:**
  - Strict precedence order: Modal > Command Palette > Property Drawer > Analysis Panel > Tool Panel > HUD > Map Controls > Tooltips.
  - Responsive test at 1440×900, 1024×768, and 390×844.

### Task 5.2: 3D Massing & Solar Envelope Simulator
- **Scope:** `src/components/3d/MassingSimulator.tsx`.
- **Why:** Simulate building envelopes based on FAR, setbacks, height limits, and Southern Hemisphere solar shadow angles (SunCalc).
- **Verification:**
  - Ensure envelopes are explicitly labeled as `ESTIMATE`.

---

## Phase 6: Environmental Intelligence & Specialized Services

### Task 6.1: Flood & Inundation Scenario Engine
- **Scope:** `src/services/floodRiskService.ts`.
- **Why:** Scenario analysis (1:50, 1:100, coastal storm surge) with explicit model limitations and source resolution.
- **Verification:**
  - Return-period scenarios return structured risk evaluations without claiming statutory certification.

### Task 6.2: Automated Valuation Model (AVM) Service
- **Scope:** `src/services/avmService.ts`.
- **Why:** Comparable sales spatial and temporal weighting, ZAR/m² computation, and confidence scores distinct from official CoCT GV2025.
- **Verification:**
  - Ensure market estimates and municipal valuations remain clearly separated.

---

## Phase 7: AI Agent Governor & Outbound MCP Server

### Task 7.1: Agent Budget Governor
- **Scope:** `src/agent-core/governor/BudgetGovernor.ts`.
- **Why:** Enforce ZAR cent budgets and `MAX_STEPS = 8` to prevent runaway recursive execution.
- **Verification:**
  - Pure unit tests proving execution stops when step or budget limit is reached.

### Task 7.2: Outbound CapeWise MCP Server
- **Scope:** `server/mcp/spatialServer.ts`.
- **Why:** Expose CapeWise spatial intelligence (erf lookup, zoning rules, buffer computation) to external MCP clients.
- **Verification:**
  - Verify MCP protocol compliance over SSE and stdio transports.

---

## Phase 8: Final Verification, Git Integration & Handover

- [ ] Execute full quality regression suite (`npm run test:quality`).
- [ ] Run typecheck (`npx tsc --noEmit`) and linter (`npx eslint src/ --quiet`).
- [ ] Run security scan (`npm run security:scan`).
- [ ] Generate comprehensive reports:
  - `docs/ai/capewise-feature-matrix.md`
  - `docs/ai/git-recovery-report.md`
  - `docs/ai/capewise-final-handover.md`
- [ ] Update `.ai-memory/` records according to the domain taxonomy.
