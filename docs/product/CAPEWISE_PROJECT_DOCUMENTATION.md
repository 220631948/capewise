/**
 * ============================================================
 * FILE: docs/product/CAPEWISE_PROJECT_DOCUMENTATION.md
 * PURPOSE:
 *   Master product reference for the CapeWise Urban Property Intelligence
 *   platform: consolidates vision, success criteria, information architecture,
 *   a full map of src/components/, backend/API surface, data contracts,
 *   design tokens, MVP scope, roadmap, user stories, engineering practices,
 *   the CoCT spatial/rates appendix, the planning domain, and a freshness
 *   ledger so humans and AI agents share one verified source of truth.
 *
 * RESPONSIBILITIES:
 *   - Serve as the canonical reference for product structure and scope
 *   - Inventory every route/screen and every src/components/ module with its
 *     functionality (Section 3 component census)
 *   - Record verified API, persistence, and design-system contracts
 *   - Track verification date, quality gates, and known documentation gaps
 *
 * ARCHITECTURE ROLE:
 *   Documentation layer under docs/product/, alongside product-backlog-matrix.md
 *   and implementation-roadmap.md. Consumed by engineers, product stakeholders,
 *   and AI agents; mirrors src/App.tsx (routes), src/components/** (UI),
 *   server.ts (API), src/index.css (tokens), and package.json (toolchain).
 *   It never participates at runtime.
 *
 * KEY ELEMENTS:
 *   - Sections 1-13: vision, IA, component map, API surface, data models,
 *     tokens, MVP scope, roadmap, user stories, SE concepts, spatial/rates
 *     appendix, planning intelligence domain, documentation freshness
 *   - Success criteria S1-S7; route inventory; component census (248 files)
 *   - Verified CoCT FY2024-FY2026 rate band table with worked example
 *
 * DEPENDENCIES:
 *   - Source-of-truth files verified: src/App.tsx, server.ts, src/index.css,
 *     src/services/SpatialComputationService.ts, src/agent-core/registry.ts,
 *     package.json, .firebaserc
 *   - No runtime dependencies; markdown + mermaid only
 *
 * DATA FLOW:
 *   Input:
 *     Repository state: routes, component tree, API endpoints, tokens, tests,
 *     build/test gate results
 *   Output:
 *     Rendered markdown reference (IDE/GitHub) guiding implementation, review,
 *     and onboarding decisions
 *
 * CHANGE NOTES:
 *   - Tables use strict pipe syntax; TOC anchors must match GitHub heading
 *     slugs exactly
 *   - Section 3 census is a dated snapshot (counted from find); refresh when
 *     components are added or removed and re-date Section 13
 *   - Section 11 numbers are executable: verify via coctFY2025() before editing
 *
 * AI AGENT NOTES:
 *   - Reference document only - never import it; code in fenced blocks is
 *     illustrative unless explicitly labeled as source
 *   - coctFY2025() remains the single canonical FY2025 rates entry point;
 *     never hardcode 0.0063/0.0126 in UI, export, or service wrappers
 *   - After substantive repo changes, update Section 13 with the date and
 *     gate results (tsc, eslint, build, tests)
 * ============================================================
 */

# CapeWise Urban Property Intelligence — Project Master Documentation

**Platform:** Urban Property Intelligence + GIS Analysis for Cape Town (CoCT)
**Repo:** `/home/mr/Desktop/firebase-project`
**Firebase Project (local default config):** `capewise-fd-dev` (per `.firebaserc` + `firebase-applet-config.json`; Firestore Database ID `(default)`)
**Legacy AI Studio provisioning (reference only):** `studio-77615614-4629c` / `ai-studio-capetownurbanpro-43c07d7e-fcdf-4ab5-ac4d-7f5aa22d4570` (us-west2)
**Entry point:** `/app/map` | **Test property:** "5 Retreat Road, Cafda Village, Cape Town"

This document is the **master reference** for the CapeWise WebGIS platform. It consolidates the
success criteria, screen/page/component inventory, backend/API surface, design system contract,
MVP scope, improvement roadmap, user stories, and the software-engineering concepts that shape the
implementation. It is written to be consumed by engineers, product stakeholders, and AI agents.

---

## Table of Contents

1. [System Vision & Success Criteria](#1-system-vision--success-criteria)
2. [Information Architecture & Screens](#2-information-architecture--screens)
3. [Component Architecture](#3-component-architecture)
4. [Backend / API Surface](#4-backend--api-surface)
5. [Data Models & Persistence](#5-data-models--persistence)
6. [Design System & Token Contract](#6-design-system--token-contract)
7. [MVP Scope](#7-mvp-scope)
8. [Improvements & Extensions Roadmap](#8-improvements--extensions-roadmap)
9. [User Stories](#9-user-stories)
10. [Software Engineering Concepts Applied](#10-software-engineering-concepts-applied)
11. [Appendix: Spatial Invariants & CoCT Rates](#11-appendix-spatial-invariants--coct-rates)
12. [Urban Planning Intelligence Domain](#12-urban-planning-intelligence-domain)
13. [Documentation Freshness](#13-documentation-freshness)

---

## 1. System Vision & Success Criteria

### 1.1 Vision

CapeWise is a **multi-tenant enterprise Urban Property Intelligence and GIS analysis application**
focused on the City of Cape Town (CoCT), South Africa. It integrates:

- Statutory municipal **valuation rolls** (CoCT sliding-tier rate formulas).
- **Real-time spatial buffer computation** (what is within X meters of a point).
- **Zoning registries** (commercial/residential classification → rate factor selection).
- **Advanced comparable sales models** (median ZAR/sqm → market value estimates).

The product targets three user tiers: `super_admin` (platform), `tenant_admin` (organization lead),
and `standard_user` (analyst).

### 1.2 Success Criteria

```mermaid
flowchart LR
    A[Shell: /app/map loads < 3s] --> B{Core Criteria}
    B --> C[Search resolves<br/>5 Retreat Road, Cafda]
    B --> D[Parcel selected →<br/>valuation panel]
    B --> E[Buffer tool draws<br/>X-meter radius]
    B --> F[Comparable sales<br/>scored & listed]
    B --> G[CoCT rates computed<br/>per zoning tier]
    C & D & E & F & G --> H[Analyst completes<br/>property journey end-to-end]
    H --> I["MEASURED<br/>success"]
```

| # | Success Criterion | Definition of Done | Metric / Guardrail |
|---|---|---|---|
| S1 | **Searchable City** | Address search returns the target parcel via Algolia-backed autocomplete + Firestore query | Resolves "5 Retreat Road, Cafda Village" within 2s; tenant-isolated |
| S2 | **Valuable Parcel** | Market value computed from comparable sales w/ confidence score | Median ZAR/sqm × parcel area OR municipal-roll fallback; `ConfidenceCategory` output |
| S3 | **Stationary Analysis** | Buffer, proximity, and polygon-selection queries run in-browser | Turf.js; EPSG:4326 `[lng, lat]` invariant; Null-Island rejected |
| S4 | **Statutorily Correct** | Monthly property rates match CoCT sliding-tier formula | `(taxableValuation × rateFactor)/12`; commercial vs residential factor |
| S5 | **Tenancy-Secure** | Roles locked to `tenantId`; no write-escalation | Firestore rules check `request.resource.data.role == resource.data.role` |
| S6 | **Cross-Device Persistence** | Map state (view, theme, layers, opacities) synced | `userPreferences/{uid}`; ≥2000ms debounce on viewport writes |
| S7 | **Clean Deploy** | No unused imports, no raw alerts | `npx eslint --quiet "src/"` passes; tailwind toasts used |

### 1.3 Quality Bar (Software Engineering Lens)

```mermaid
mindmap
  root((CapeWise QC))
    Correctness
      EPSG 4326 boundary
      CoCT rate formulas
      Confidence scoring
    Security
      Tenant isolation
      Role fixity
      Firestore rules
    Performance
      2s search
      Viewport debounce 2000ms
      Vendor chunking
    Maintainability
      Zero unused imports
      Modular types
      Doc headers
    Accessibility
      WCAG 2.2 AA
      Keyboard nav
      Screen reader
```

## 2. Information Architecture & Screens

### 2.1 Page Inventory

The app's routing is organized under three top-level folders under `src/pages/`:

- **`src/pages/app/`** — authenticated application shell (map-centric experience).
- **`src/pages/auth/`** — authentication flows.
- **`src/pages/` (root)** — marketing, tenant registration, sources, landing.

```mermaid
flowchart TD
    R["/ (Landing)"] --> SI["/sign-in"]
    R --> SU["/sign-up"]
    R --> RT["/register-tenant"]
    SI --> APP["/app/map"]
    SU --> APP
    APP --> SRC["/sources"]
    APP --> SRC2["/sources/:sourceId (Source Detail)"]
    APP --> PROF["/app/profile"]
    APP --> TM["/app/team"]
    APP --> TND["/app/tenant-dashboard"]
    APP --> ADM["/app/admin-dashboard, /app/admin-tenants, /app/admin-users, /app/admin-roles"]
    APP --> ONB["/auth/onboard (standalone interceptor)"]
```

| Route | Page | Purpose |
|---|---|---|
| `/` | LandingPage | Marketing entry point |
| `/sign-in` | SignInPage | Google auth provider sign-in (verified: NOT under `/auth/`) |
| `/sign-up` | SignUpPage | Registration (verified: NOT under `/auth/`) |
| `/register-tenant` | RegisterTenantPage | Create a tenant org with `tenant_admin` |
| `/auth/onboard` | OnboardPage | Standalone onboarding interceptor (outside `AppLayout`) |
| **`/app/map`** | MapPage | **Primary map workspace (MVP core)** |
| `/app/planning` | PlanningPage | Urban Planning Intelligence studios (§12; 10 live modules) |
| `/app/map3d` | Map3DPage | 3D map experience |
| `/app/projects`, `/app/projects/:projectId` | Projects/ProjectDetail | Workspace projects |
| `/app/parcel/:parcelId`, `/app/areas`, `/app/areas/:areaId` | Parcel/Area pages | Parcel inspector + area analysis |
| `/app/dashboard`, `/app/analytics`, `/app/data-status` | Dashboards | Org + data-status views |
| `/app/deals`, `/app/compare`, `/app/verification` | Deal/compare/lab | Pipeline, comparison, Diagnostics Lab (`feature-verification` redirects to `verification`) |
| `/app/library` | LibraryPage | Unified library (5 Studio routes kept as deep-links) |
| `/app/drawings`, `/app/annotations`, `/app/bookmarks`, `/app/watchlists`, `/app/saved-maps`, `/app/tasks` | Workspace | Drawings/annotations/curation/tasks |
| `/app/team`, `/app/team/invite`, `/app/team/:uid/edit`, `/app/roles`, `/app/permissions`, `/app/settings` | Tenant mgmt | Team + roles + settings |
| `/app/admin-dashboard`, `/app/admin-tenants`, `/app/admin-users`, `/app/admin-roles`, `/app/admin-impersonation-logs` | SuperAdmin | Platform consoles (also aliased at `/*` root, e.g. `/admin-dashboard`) |
| `/app/tenant-dashboard` | TenantDashboard | Tenant admin console |
| `/sources` | SourcesPage | List imported geospatial sources/URLs |
| `/sources/:sourceId` | SourceDetailPage | Per-source detail + layers |
| `/app/*` | (see above) | Org & platform management |

### 2.2 Landing Page — 3D Spatial Intelligence Experience (Redesigned)

The CapeWise landing page (`LandingPage`) has been redesigned as a sophisticated 3D spatial intelligence experience that communicates the platform's core value proposition through purposeful 3D visualization, spatial storytelling, and layered geographic context. The key architectural change is the **unified single-canvas architecture** replacing the prior dual-canvas (WebGL + MapLibre) setup.

#### Key Design Principles

- **Spatial depth and layering**: Uses 3D terrain visualization to convey geographic context and hierarchical information organization
- **Purposeful 3D**: All 3D elements communicate actual CapeWise concepts (terrain, parcels, analysis rings, data flows)
- **Progressive disclosure**: Information revealed through scroll-driven narrative and interactive elements
- **Performance-conscious**: Single lazy-loaded WebGL canvas (`TerrainHeroMap`) with static SVG fallback for reduced-motion and mobile environments — one WebGL instance, not two
- **Accessibility-first**: Full keyboard navigation, screen-reader support, and WCAG 2.2 AA compliance
- **Single WebGL instance**: All overlays route through the `HeroCanvasBridge` imperative surface; no second MapLibre/WebGL mount

#### Sections and Spatial Components

1. **Hero Section**
   - Full-bleed 3D terrain backdrop using MapLibre GL JS with fill-extrusion for building heights via the unified `TerrainHeroMap` canvas
   - Split-layout: marketing narrative (left, 42% on desktop) + interactive map canvas (right, 58% on desktop)
   - Bottom-anchored Spatial Command HUD with mode switching (orbit/district), layer toggles, and live telemetry
   - Floating inspect-point cards for geographic waypoints (Retreat Road, Cape Town Stadium, etc.)
   - Reduced-motion and mobile fallback to static SVG (`ReducedMotionFallback`) with equal information density

2. **Customer Solutions Section**
   - `SpatialSectionHeader` with geographic context iconography
   - `SpatialMetric` cards showing quantifiable outcomes (time saved, accuracy improvement, etc.)
   - `LayerChip` components for filtering solution categories
   - `GeoBadge` indicators for solution type classification

3. **Feature Cards Section**
   - `SpatialCard` primitives with accent variants (blue/green/amber) for visual hierarchy
   - `SectionDivider` geographic context markers between thematic groups
   - `SpatialSectionHeader` with layered terrain iconography
   - `LayerChip` badges for feature categorization

4. **Pricing Section**
   - `SpatialSectionHeader` with geographic stratification iconography
   - `GeoBadge` indicators for plan tiers (Starter, Professional, Enterprise)
   - Clean, data-focused presentation with spatial accents

5. **Spatial Story Section**
   - Scroll-driven map narrative showing evolution of Cape Town's urban development
   - Layered temporal visualization (historical → current → planned)
   - Interactive map controls for exploring different time periods
   - Narrative panels that synchronize with map camera movements

6. **Spatial Workflow Strip**
   - Visualizes the deterministic spatial computation pipeline (buffer → parcels → zoning → valuation)
   - `SpatialStepBadge` components for workflow progression
   - `GeoConnection` lines showing data flow between analytical steps
   - `SpatialSectionHeader` with pipeline iconography

7. **CTA Section**
   - Prominent calls-to-action for map exploration and planning observatory
   - Consistent with global navigation patterns in `App.tsx`

#### Technical Implementation

- **Single WebGL Canvas**: One `TerrainHeroMap` instance (MapLibre GL JS) serving as the unified terrain hero visualization — replaces the prior dual-canvas architecture
- **React.lazy Loading**: Heavy components (`TerrainHeroMap`, `SandboxPanel`, `LiveMvpGisCard`) loaded via `React.lazy` to minimize the initial hero chunk
- **Motion System**: Framer Motion (`motion/react`) for orchestrated animations with `prefers-reduced-motion` respect
- **State Management**: React hooks for scene selection (`decideScene()`), layer visibility, spatial mode (`orbit`/`district`), and inspect points
- **Single Canvas Constraint**: All overlays drive the canvas exclusively through the `HeroCanvasBridge` imperative surface (`setSpatialMode`, `setLayerVisible`, `flyTo`, `setAnalysisRing`, `setInspectedFeature`); no second WebGL context is ever mounted
- **Accessibility**: ARIA labels, keyboard navigable controls, visible focus rings (>=44px touch targets), `motion/react` `<Config reducedMotion="user">`
- **Performance**: Viewport-based activation via `IntersectionObserver`, WebGL cleanup on unmount, static SVG fallback for low-capability devices

#### Spatial Primitives Used (from `src/components/landing/spatial/`)

- **SpatialCard**: Glass-surface container with accent variants for elevated surfaces
- **SpatialSectionHeader**: Section titles with spatial icon prefixes
- **LayerChip**: Compact badges for toggling map layers and filtering content
- **GeoBadge**: Small circular indicators for geographic features and status
- **SpatialMetric**: Statistic displays with sparklines and comparative values
- **GeoConnection**: Animated lines showing relationships between locations
- **SectionDivider**: Thin lines with spatial texture patterns for section separation
- **SpatialStepBadge**: Numbered badges for workflow step visualization
- **InsightCard**: Cards for presenting analytical findings with geographic context

### 2.3 Screen Screenshot Reference

Rendered screenshots exist in the repo root and are useful for UI verification:

- `app-landing.png` — landing page.
- `app-sign-in.png`, `app-sign-up.png` — auth.
- `app-map-baseline.png`, `map-baseline.png` — map baseline.
- `app-parcel-detail.png`, `parcel-detail-retreat-summary.png` — parcel inspector /
  valuation summary for the Retreat Road test property.
- `app-sources.png`, `app-sources-detail.png`, `app-area-detail-camps-bay.png` — sources.
- `app-tenant-dashboard.png`, `app-analytics.png` — org dashboards.
- `app-bookmarks.png`, `app-watchlists.png`, `app-deals.png` — saved/curated views.

### 2.4 Primary Map Journey (5 Retreat Road / Erf 1029)

The primary due diligence journey focuses on **5 Retreat Road, Cafda Village** (Erf 1029):
1. **Search & Cadastre**: User searches "5 Retreat Road" or "1029" via `SearchBar` or `OmniSearchPalette`. Map flies to `[18.4720, -34.0580]`, selecting Erf 1029 with verified polygon boundaries.
2. **Statutory Municipal Valuation**: `RightDetailDrawer` displays official GV2025 roll valuation of R1,450,000. Under canonical `coctFY2025()`, monthly property rates are calculated as R513/mo (taxable base R1,150,000 after the R300k statutory residential exemption, less the band's 15% rebate) with R978/mo total utility estimate (R513 rates + R120 water + R190 electricity + R155 refuse).
3. **Zoning & Entitlements**: Single Residential 1 (SR1) base zoning with DMS 2015 rights: 10.0m height, 1.0 floor factor, 50% max coverage, and permitted secondary dwelling under §21.
4. **500m Catchment Buffer**: 1-click execution draws a 500m walking radius circle via Turf.js, computing intersected parcels and proximal transit stops.
5. **AI Spatial Query**: 1-click "Ask CapeWise AI" pre-fills the prompt into `GisAgentPanel` / `UnifiedIntelligenceRail` for automated statutory due diligence.

### 2.5 Competitive Intelligence & Strategic Backlog

- [Competitive Landscape & Market Drivers](file:///home/mr/Desktop/firebase-project/docs/competitive/competitive-landscape.md)
- [Feature-by-Feature Capability Matrix](file:///home/mr/Desktop/firebase-project/docs/competitive/competitive-matrix.md)
- [City of Cape Town & Western Cape Competitor Deep Dive](file:///home/mr/Desktop/firebase-project/docs/competitive/cape-town-competitors.md)
- [Competitor Feature Gaps & CPS Scoring](file:///home/mr/Desktop/firebase-project/docs/competitive/competitor-feature-gaps.md)
- [Competitive Research & Source Verification Ledger](file:///home/mr/Desktop/firebase-project/docs/competitive/competitive-research-ledger.md)
- [Product Evolution Backlog Matrix](file:///home/mr/Desktop/firebase-project/docs/product/product-backlog-matrix.md)
---

## 3. Component Architecture

### 3.1 Scope, Layers & Conventions

This section is a **complete map of `src/components/`** — every TypeScript module with its
functionality. Verified **2026-10-01** by single-pass `find` census (248 files: 35 directories +
5 root modules; 16 nested files in `deals/kanban/`, `landing/spatial/`, and `map/` sub-folders).
Functionality lines are each file's `FILE:` header PURPOSE (or explicit derivation where a header
is still boilerplate).

```mermaid
flowchart TD
    PAGES[src/pages route components] --> DOM[Domain clusters: map/, property/, planning/, ai/, agent/]
    DOM --> UI[ui/ design-system primitives - Radix + tokens]
    DOM --> SVC[src/services + src/agent-core - computation]
    UI --> CSS[src/index.css tokens - surface/primary/state/fynbos]
```

Conventions:

- **Barrels**: most directories ship an `index.ts` re-export; shims (e.g. `layout/TenantSwitcher.tsx`,
  `map/ComparableSalesPanel.tsx`, `map/RatesServicesScorecard.tsx`, `map/ContextualSpatialActionBar.tsx`)
  delegate to a single canonical implementation — never fork logic in a shim.
- **Deprecated-but-kept**: `search/OmniSearchCommandPalette.tsx`, `map/AlgoliaFloatingSearch.tsx`,
  `map/GooglePlacesAutocomplete.tsx`, `map/analysis/BufferAnalysisTool.tsx`,
  `map/analysis/SpatialAnalysisPanel.tsx` are hidden from menus but retained (not deleted).
- **FILE headers**: every file carries the AGENTS.md §10 `FILE:` block; PURPOSE lines below are
  quoted from those headers.
- **No raw alerts**: interactive feedback uses the toast system (`ui/Toaster.tsx`, `ui/useToast.tsx`).

### 3.2 Directory Census

| Directory | Files | Role |
|---|---|---|
| *(root)* | 5 | Route guards, tenancy switch, theme toggle, GIS diagnostic card |
| `admin/` | 7 | Super-admin consoles (users, impersonation, RBAC, telemetry) |
| `agent/` | 2 | Agent execution drawer + Unified Intelligence Rail |
| `ai/` | 7 | Gemini panels: GisAgent, market chat, insights, streaming, command bar |
| `annotations/` | 2 | Analyst annotation card + editor |
| `audit/` | 2 | Tenant audit trail + platform audit dashboard |
| `auth/` | 5 | Onboarding stepper, RBAC guard, invite claim, sign-out, dev console |
| `charts/` | 2 | Valuation trend + price forecast charts |
| `compare/` | 4 | Side-by-side property parity comparison |
| `dashboard/` | 1 | Tri-Panel Intelligence Dashboard |
| `deals/` | 4 | CRM deal dialog + 10-stage kanban (`kanban/`, 3 files) |
| `drawings/` | 3 | Drawing card, edit dialog, sortable wrapper |
| `env/` | 3 | Solar potential, air quality, elevation cards |
| `evidence/` | 1 | Evidence workbench for GeoVerity projects |
| `export/` | 2 | Tenant-scoped export choice dialog + barrel |
| `finding/` | 1 | Deterministic findings manager/editor |
| `forecast/` | 2 | 5-year forecast panel + dual-series chart |
| `gis/` | 1 | Statutory data attribution modal |
| `history/` | 1 | Transaction timeline chart |
| `landing/` | 25 | Marketing page incl. `spatial/` primitives (3) + hero data modules |
| `layout/` | 4 | Sidebar, workspace panel layout, onboarding modal, tenant shim |
| `map/` | **82** | Primary map workspace (72 top-level + 10 in `analysis/ attribute/ buffer/ intersection/ selection/ workspace/`) |
| `neighborhood/` | 4 | Neighborhood profile & accessibility (map layers + amenity cards) |
| `ownership/` | 1 | Ownership-change alert banner |
| `places/` | 1 | Google Places autocomplete input |
| `planning/` | 3 | Infill screener, parcel planning tab, statutory departure copilot |
| `property/` | 14 | Parcel intelligence cards (zoning, rates, comps, ML forecast) |
| `rentals/` | 1 | Rental estimate panel |
| `report/` | 2 | Print/PDF property report + preflight sealer |
| `risk/` | 1 | Property risk profile panel |
| `search/` | 2 | Cmd+K global search facade (+ 1 deprecated static palette) |
| `segments/` | 1 | Market segment classification panel |
| `transactions/` | 1 | Transaction anomaly screening panel |
| `ui/` | 46 | Design-system primitives (Radix-based) + barrel `index.ts` |
| `valuation/` | 4 | Valuation summary, confidence badge, explain panel, appeal studio |
| `workspace/` | 1 | Multi-tab property workspace panel |
| **Total** | **248** | 35 directories + 5 root modules |

### 3.3 Directory-by-Directory Inventory

> Paths relative to `src/components/`; one row per file, sorted alphabetically.

#### Root — 5 files — app guards

| File | Functionality |
|---|---|
| `AgenticGisDiagnostic.tsx` | Presentational card that audits a rendered map against twelve GIS correctness checks |
| `RequireAuth.tsx` | Route-level authentication guard; blocks unauthenticated users from app routes |
| `TenantAuthGuard.tsx` | Post-login tenancy interceptor ensuring every authenticated user has a resolved tenant context |
| `TenantSwitcher.tsx` | Sidebar control for switching the active municipal tenant context |
| `ThemeToggle.tsx` | Accessible light/dark theme toggle switching the entire app theme |

#### admin/ — 7 files — super-admin consoles

| File | Functionality |
|---|---|
| `CreateUserModal.tsx` | Provisions a new workspace user through the backend admin API |
| `FirebaseAuthUsersTable.tsx` | Lists Firebase Auth user records with role/tenant state for super admins |
| `ImpersonationBanner.tsx` | Persistent amber banner rendered while a super admin is impersonating another user |
| `RBACDiagnosticView.tsx` | Diagnostics grid surfacing active impersonation sessions and RBAC state |
| `SoftDeleteManager.tsx` | Retention panel for soft-deleted records |
| `TenantUsageChart.tsx` | Bar chart comparing active users and API calls across tenants |
| `UserAuthSqlMismatchPanel.tsx` | Reconciles identity records across Firebase Auth and the backend store |

#### agent/ — 2 files — agent runtime UI

| File | Functionality |
|---|---|
| `AgentExecutionDrawer.tsx` | Supervised Agent Execution drawer and activity monitor |
| `UnifiedIntelligenceRail.tsx` | Unified Intelligence Rail sidebar/drawer: live plan steps, tool start/complete ticks, cost increments, reasoning tokens (consumes `/api/agent/stream` SSE) |

#### ai/ — 7 files — Gemini-powered panels

| File | Functionality |
|---|---|
| `AiProviderBadge.tsx` | Display/selector badge for the active AI provider (optional interactive dropdown); header is boilerplate, semantics from `AiProviderBadgeProps` |
| `AIStreamingText.tsx` | Presentational component that consumes an async generator of text for streamed AI output |
| `AreaSummaryPanel.tsx` | Gemini Area Summary card using the server-derived references model |
| `GisAgentPanel.tsx` | AI agent side panel accepting a natural-language GIS request and running it |
| `InsightPanel.tsx` | Parcel-level AI insight card; gathers Google Maps context (solar, etc.) |
| `MarketChatPanel.tsx` | Chat panel where an AI market analyst answers questions about the market |
| `SpatialCommandBar.tsx` | Floating command bar that converts a natural-language spatial query into executed map actions |

#### annotations/ — 2 files

| File | Functionality |
|---|---|
| `AnnotationCard.tsx` | Renders a single annotation record as a Card summary |
| `AnnotationEditor.tsx` | Form for creating and editing analyst annotations |

#### audit/ — 2 files

| File | Functionality |
|---|---|
| `AuditTrail.tsx` | Tenant-scoped audit log renderer for `tenant_admin` users |
| `SuperAdminAuditDashboard.tsx` | Platform-wide audit dashboard reserved for `super_admin` |

#### auth/ — 5 files — onboarding & access helpers

| File | Functionality |
|---|---|
| `DeveloperConsole.tsx` | Collapsible developer/telemetry console |
| `InviteTokenField.tsx` | Lets an onboarding user claim a workspace invite by entering a token |
| `OnboardStepper.tsx` | Visual 3-step onboarding progress indicator |
| `RBACGuard.tsx` | Conditional-rendering guard gating UI children by role/permission |
| `SignOutButton.tsx` | Sign-out button terminating the Firebase session |

#### charts/ — 2 files

| File | Functionality |
|---|---|
| `PriceForecastChart.tsx` | Recharts area chart projecting a property's value over time |
| `ValuationTrendChart.tsx` | Valuation trend area chart from an array of `ValuationTrend` points |

#### compare/ — 4 files — parity comparison

| File | Functionality |
|---|---|
| `AIComparisonSummary.tsx` | AI-authored comparison summary of two or more selected properties |
| `CompareTray.tsx` | Floating bottom tray showing the current compare selection |
| `LiveCompareColumn.tsx` | Single side-by-side comparison column for one compare item |
| `PropertyComparisonModal.tsx` | Full-screen "Property Parity Comparison" modal |

#### dashboard/ — 1 file

| File | Functionality |
|---|---|
| `TriPanelDashboard.tsx` | Tri-Panel Intelligence Dashboard (GeoVerity / CapeWise) |

#### deals/ — 4 files — CRM pipeline (3 nested in `kanban/`)

| File | Functionality |
|---|---|
| `AddDealDialog.tsx` | Reusable CRM deal/opportunity creation modal |
| `kanban/KanbanBoard.tsx` | 10-stage kanban board composition for the property deal pipeline |
| `kanban/KanbanCard.tsx` | Draggable card for a deal in the 10-stage pipeline |
| `kanban/KanbanColumn.tsx` | Droppable column shell for the 10-stage board |

#### drawings/ — 3 files

| File | Functionality |
|---|---|
| `DrawingCard.tsx` | Card representing a spatial drawing (polygon, line, point) |
| `EditDrawingDialog.tsx` | Modal for editing a drawing's title, association, and metadata |
| `SortableDrawingCard.tsx` | Thin wrapper adding drag-and-drop sorting around `DrawingCard` |

#### env/ — 3 files — environmental intelligence

| File | Functionality |
|---|---|
| `AirQualityPanel.tsx` | Dual-source parcel air-quality card (Open-Meteo current + secondary) |
| `ElevationPanel.tsx` | Terrain elevation (m) display for a map center |
| `SolarPotentialPanel.tsx` | Solar potential summary for a map center |

#### evidence/, export/, finding/, forecast/, gis/, history/ — 8 files

| File | Functionality |
|---|---|
| `evidence/EvidenceWorkbench.tsx` | Interactive evidence management workbench for GeoVerity projects |
| `export/ExportChoiceDialog.tsx` | Tenant-scoped export choice dialog (explicit user pick before export) |
| `export/index.ts` | Barrel re-export for the export dialog and its types |
| `finding/FindingEditor.tsx` | Deterministic findings manager and editor |
| `forecast/ForecastPanel.tsx` | 5-year price forecast display: trend direction, 1/3/5-year values |
| `forecast/PriceForecastChart.tsx` | Dual-series line chart: historical valuation vs forecast |
| `gis/DataAttributionModal.tsx` | Statutory data provenance and legal attribution lightbox |
| `history/TransactionTimeline.tsx` | Chronological line chart of property transaction events |

#### landing/ — 25 files — marketing page (3 nested in `spatial/`)

| File | Functionality |
|---|---|
| `CTASection.tsx` | Final conversion CTA band |
| `CustomerSolutionsSection.tsx` | Personas/use-cases section (valuer, planner, analyst, developer) |
| `DataSourceChip.tsx` | Chip denoting which GIS data source a feature uses |
| `FeatureCards.tsx` | Feature card grid for the "core experience" section |
| `HeroCopy.tsx` | Hero headline / sub-headline / meta copy |
| `HeroSceneFallback.tsx` | Static hero scene shown when WebGL is unavailable |
| `HeroSection.tsx` | Animated hero section of the landing page |
| `LandingMapErrorBoundary.tsx` | Error boundary isolating hero map rendering failures |
| `LandingMiniMap.tsx` | Live product map preview embedded in the hero |
| `LayerToggles.tsx` | Vector-boolean layer-toggle chips for the hero scene |
| `LiveMvpGisCard.tsx` | "Live MVP GIS" promo card |
| `PricingSection.tsx` | Pricing tiers section |
| `ReducedMotionFallback.tsx` | Non-animated hero fallback for reduced-motion users |
| `SandboxPanel.tsx` | Interactive sandbox panel demoing buffer/layer controls |
| `SpatialStoryMap.tsx` | Scroll-linked spatial story map (Erf 188125 workflow) |
| `SpatialStorySection.tsx` | Scroll section composing `SpatialStoryMap` |
| `SpatialWorkflowStrip.tsx` | Horizontal strip summarizing the spatial workflow |
| `TerrainHeroMap.tsx` | Custom animated WebGL terrain/basemap hero scene |
| `heroCanvasTypes.ts` | Shared types for the custom hero canvas renderer |
| `heroInspectPoints.ts` | Point-inspection helpers for hero hover states |
| `heroSceneData.ts` | Fixture point dataset powering the hero map |
| `storyMapStyle.ts` | MapLibre style definition for the story map |
| `spatial/SpatialCard.tsx` | Surface container card for landing spatial feature blocks |
| `spatial/SpatialPrimitives.tsx` | Presentational primitive atoms (chips, labels, values) for spatial cards |
| `spatial/index.ts` | Barrel re-export for the spatial landing kit |

#### layout/ — 4 files — application shells

| File | Functionality |
|---|---|
| `CollapsibleSidebar.tsx` | Primary collapsible navigation sidebar |
| `OnboardingModal.tsx` | Welcome modal for first-time users (invited vs. self-signup paths) |
| `TenantSwitcher.tsx` | Shim re-exporting the canonical `TenantSwitcher` (single implementation) |
| `WorkspacePanelLayout.tsx` | Generic resizable workspace panel shell (header / content / footer) |

#### map/ — 82 files — primary map workspace (72 top-level)

| File | Functionality |
|---|---|
| `ActiveVectorLayer.tsx` | Renders an active vector data source as a MapLibre GL source and layer |
| `AddBookmarkDialog.tsx` | Modal to save the current map view as a named bookmark |
| `AddLayerDialog.tsx` | Modal to add map layers by URL (WMS/WFS/XYZ with OGC validation) |
| `AddressValidationPanel.tsx` | Validates/normalizes a user-entered address against the platform geocoder |
| `AgentScratchpadLayers.tsx` | MapLibre rendering layer for the ephemeral Agent Scratchpad |
| `AlgoliaFloatingSearch.tsx` | DEPRECATED floating Algolia widget; consolidated into the global search |
| `ArcGisSpatialGeoprocessingHUD.tsx` | ArcGIS Pro-style spatial selection, parametric geodesic buffer engine HUD |
| `BaseMapToggle.tsx` | Toggle switching the map's `UnifiedBaseStyle` |
| `CadastreDataTableModal.tsx` | Excel-like attribute table for cadastral parcels (sorting, filtering) |
| `CollaborationPanel.tsx` | Manages collaborative map sessions / shared context with team members |
| `ComparableSalesPanel.tsx` | Shim re-export delegating to the canonical `property/ComparableSalesPanel` |
| `ContextualSpatialActionBar.tsx` | Compatibility alias exporting `SpatialActionHUD` |
| `CoreMapViewer.tsx` | Core interactive viewport hosting the MapLibre GL instance |
| `DrawControl.tsx` | Wraps Mapbox GL Draw (snapping + rectangle modes) as a controlled React control |
| `DrawingStyleEditor.tsx` | Panel editing a drawing's line/fill colour, width, and opacity |
| `DrawToolbar.tsx` | Selects the active draw tool (point, line, polygon, rectangle, …) |
| `EarthEngineStatusBanner.tsx` | Reports availability/quota state of Google Earth Engine integration |
| `EnvironmentalIntelligencePanel.tsx` | Environmental insights for the current parcel/location |
| `EnvironmentalLegend.tsx` | Legend for environmental raster layers (solar potential, etc.) |
| `EnvironmentalSummaryCard.tsx` | Compact headline environmental metrics card |
| `ExportDataModal.tsx` | Exports drawings, parcels, and layers to common GIS formats |
| `FeaturePopup.tsx` | Popup card shown when a parcel/feature is clicked |
| `FilterPanel.tsx` | Filters visible map data by property type, watchlists, and AI tags |
| `FloatingMapFAB.tsx` | Floating action-button cluster for quick map actions |
| `GoogleNearbyPlaces.tsx` | Renders nearby Google Places as markers around the map |
| `GooglePlacePanel.tsx` | Detail panel for a Google place (rating, address, actions) |
| `GooglePlacesAutocomplete.tsx` | DEPRECATED standalone autocomplete; logic moved into the global search |
| `GoogleStreetView.tsx` | Static Google Street View image for a coordinate |
| `LayerAttributionBar.tsx` | Dynamic statutory attribution / data provenance bar |
| `LayerPanel.tsx` | Draggable layer manager (visibility, opacity, ordering, grouping) |
| `MapCanvas.tsx` | Professional GIS canvas hierarchy orchestrator enforcing basemap-before-vector ordering |
| `MapCompass.tsx` | Compass showing map bearing; resets north on click |
| `MapContainer.tsx` | Frames the map viewport and wires offline tile caching |
| `MapController.tsx` | View utilities — zoom, fullscreen, fly-to |
| `MapLegend.tsx` | Interactive symbology legend for active layers |
| `MapPresetSelector.tsx` | Applies saved map presets (named viewport + layer combinations) |
| `MunicipalitySelector.tsx` | Dropdown filtering map data by municipality (used inside the layer panel) |
| `NearbyPlacesCard.tsx` | Lists nearby places grouped by category chips |
| `OpenDataPortalExplorerModal.tsx` | Multi-provider Open Geospatial Data & Earth Engine explorer grid |
| `OsintDrawer.tsx` | Drawer presenting OSINT insights for a parcel |
| `OsintVerificationModal.tsx` | Verify/flag an OSINT finding, recording analyst verdict + confidence |
| `OverviewMiniMap.tsx` | Resizable minimap showing the broader region |
| `Parcel3DMassingCard.tsx` | Interactive 3D massing & statutory zoning envelope inspector |
| `ParcelHoverTooltip.tsx` | Floating tooltip on parcel hover (erf, address, zoning, value) |
| `ParcelIntelligenceDashboard.tsx` | Floating dashboard of high-level parcel intelligence |
| `PlaceChip.tsx` | Selectable pill representing a place category |
| `ProjectPulseLayer.tsx` | Live heatmap overlay of project activity |
| `PropertyContextSummary.tsx` | Grid of score cards summarizing a property's context |
| `PropertySpatialContextCard.tsx` | Comprehensive property-centric spatial context card |
| `PropertyStreetViewFrame.tsx` | Frames `StreetViewCard` with an address header |
| `QuotaMonitor.tsx` | Dev-facing monitor simulating daily Google Maps API quota usage |
| `RadiusResultsPanel.tsx` | Results panel for spatial radius/buffer operations |
| `RatesServicesScorecard.tsx` | Shim forwarding to the canonical `property/RatesServicesScorecard` |
| `RecentActivityPanel.tsx` | Tracks recent map interactions (views, queries) |
| `ReportGeneratorPanel.tsx` | AI-powered investment report generator for a parcel |
| `RightDetailDrawer.tsx` | The parcel detail drawer — primary right-hand panel of MapPage |
| `SaveMapDialog.tsx` | Persists the current viewport/layer set as a saved map |
| `SiteAssemblyStudio.tsx` | Site assembly & statutory bulk optimization studio |
| `SiteMeasurementHUD.tsx` | HUD visualizing live site dimensions (width, area, frontage) |
| `SourceManager.tsx` | Declarative renderer mounting MapLibre `<Source>`/`<Layer>` trees |
| `SpatialActionHUD.tsx` | Ergonomic canvas-relative spatial action heads-up display |
| `SpatialDiagnosticsOverlay.tsx` | Developer/GIS telemetry HUD (bottom-left overlay) |
| `SpatialQueryBuilder.tsx` | Filter panel composing spatial queries from free-text + attribute clauses |
| `SpatialSuitabilityStudioDrawer.tsx` | Floating suitability-studio drawer (weighted criteria overlay) |
| `StreetViewCard.tsx` | Ground-level Street View preview for a coordinate |
| `StreetViewPanel.tsx` | Minimal Street View preview panel for a property location |
| `SuburbScanLayer.tsx` | Track B statutory valuation anomaly & suburb scan overlay |
| `ThematicStyles.ts` | Single authority for zoning/thematic map styles |
| `TimeSeriesSliderHUD.tsx` | Year-scrubbing time-series filter HUD |
| `UnifiedMapContainer.tsx` | High-performance resizable host wrapper for the map |
| `ValuationTrendMiniChart.tsx` | Lightweight valuation trend area chart for side panels |
| `ViewportStatusBar.tsx` | Thin status bar beneath the viewport (zoom, cursor coords, scale) |

**map/ nested (10 files)**

| File | Functionality |
|---|---|
| `analysis/BufferAnalysisTool.tsx` | DEPRECATED spatial buffer analysis tool (see `map/buffer/`) |
| `analysis/SpatialAnalysisPanel.tsx` | DEPRECATED general spatial analysis panel (see `map/buffer/`) |
| `attribute/useCadastreFilters.ts` | Hook: typed cadastral attribute filters (erf, suburb, zone, status) |
| `buffer/ParametricBufferLayers.tsx` | MapLibre rendering for parametric geodesic buffer rings |
| `buffer/ParametricBufferPanel.tsx` | Controls for the parametric buffer engine (distance, units, steps) |
| `intersection/IntersectionResultsPanel.tsx` | Renders feature rows produced by an intersection query |
| `selection/SelectionHighlightLayers.tsx` | Draws highlight layers for the current selection |
| `selection/SelectionToolbar.tsx` | Toolbar for selection modes/actions |
| `workspace/saveViewPayload.ts` | Builds the `viewState` document persisted to `userPreferences/{uid}` |
| `workspace/tableMapSync.ts` | Bi-directional table?selection <-> map highlight sync |

#### neighborhood/ — 4 files

| File | Functionality |
|---|---|
| `AccessibilityScoreCard.tsx` | Renders an accessibility score (0-100) for a given location |
| `AmenityCategory.tsx` | Renders one amenity category (icon, name, nearby count) |
| `NeighborhoodMapLayers.tsx` | MapLibre layers rendering neighborhood boundaries in context |
| `NeighborhoodProfileCard.tsx` | Rich demographic + amenity neighbourhood profile card |

#### ownership/, places/, planning/ — 5 files

| File | Functionality |
|---|---|
| `ownership/OwnershipAlert.tsx` | Banner alert when ownership data for a parcel changes |
| `places/GooglePlacesAutocomplete.tsx` | Google Places autocomplete input with debounced queries |
| `planning/InfillSuitability.tsx` | Infill suitability scoring card (transit, density, services, topography) |
| `planning/ParcelPlanningTab.tsx` | Tabbed planning panel for a selected parcel |
| `planning/StatutoryDepartureCard.tsx` | Statutory departure analysis card with criteria checks + AI narrative |

#### property/ — 14 files — parcel intelligence cards

| File | Functionality |
|---|---|
| `AccessibilityScoreCard.tsx` | Accessibility score card (0-100) for a parcel |
| `AIZoningPanel.tsx` | AI zoning analysis card; sends the parcel through the Gemini proxy |
| `AmenitiesSummary.tsx` | Nearby amenities within 1km of a property |
| `ComparableSalesFinder.tsx` | Discovers and scores comparable-sale candidates (zoning match, area/valuation variance, distance) with select + fly-to callbacks |
| `ComparableSalesPanel.tsx` | Canonical comparable-sales panel rendering the scored candidates (re-exported by `map/ComparableSalesPanel`) |
| `DynamicStreetView.tsx` | Embedded Google Maps Street View panorama at a given location |
| `FutureValuationMLPanel.tsx` | ML-style future valuation projection (1/3/5/10-yr scenarios) |
| `NeighborhoodProfileCard.tsx` | Property's neighborhood profile card |
| `ParcelNextActionPanel.tsx` | Next-action + deal-linkage strip for a parcel |
| `ParcelNotesPanel.tsx` | Notes & activity panel for the parcel intelligence drawer |
| `ParcelOverlaysList.tsx` | Overlay intelligence strip for a selected parcel |
| `RatesScorecard.tsx` | CoCT monthly property-rates scorecard using `coctFY2025()` bands with affordability tier labels |
| `RatesServicesScorecard.tsx` | Fixed utility-services scorecard (water/electricity/refuse) from the site report via `SpatialComputationService` |
| `StreetViewCard.tsx` | Google Street View image card for a property address |

#### rentals/, report/, risk/, search/, segments/, transactions/ — 8 files

| File | Functionality |
|---|---|
| `rentals/RentalEstimatePanel.tsx` | Rental estimate panel for a property |
| `report/PrintReport.tsx` | Print/PDF property report (20-section document) |
| `report/ReportPreflightSealer.tsx` | Hides sticky chrome before print and restores it after |
| `risk/PropertyRiskPanel.tsx` | Property risk profile panel |
| `search/OmniSearchCommandPalette.tsx` | DEPRECATED static Cmd+K palette (old fuzzy matching) |
| `search/UnifiedCommandPalette.tsx` | Command+K global search facade combining Google Places, Firestore, watchlists, deals, users, AI actions |
| `segments/MarketSegmentPanel.tsx` | Market segment classification panel (suburb, property type, price band) |
| `transactions/TransactionAnomalyPanel.tsx` | Transaction anomaly screening panel |

#### ui/ — 46 files — design-system primitives (Radix-based)

| File | Functionality |
|---|---|
| `AlertDialog.tsx` | Accessible alert dialog primitives (Radix) |
| `AnimatedSection.tsx` | Scroll-triggered fade/slide animation wrapper |
| `Badge.tsx` | Status/label badge pill |
| `Breadcrumb.tsx` | Breadcrumb navigation primitives |
| `Button.tsx` | Core button (variants, sizes, loading) — reference FILE-header implementation |
| `Card.tsx` | Card container primitives (header, title, description, content) |
| `Checkbox.tsx` | Accessible checkbox (Radix) |
| `ConfirmDialog.tsx` | Confirmation modal replacing `window.confirm()` |
| `ConnectionDashboard.tsx` | Live diagnostics panel for backend/service health |
| `DataFreshnessPill.tsx` | Pill indicating dataset freshness |
| `DataStatusBanner.tsx` | Banner communicating data availability/schema changes |
| `DepthCard.tsx` | Mouse-reactive 3D-tilt card |
| `Dialog.tsx` | Modal dialog primitives (Radix) |
| `Drawer.tsx` | Bottom-sheet drawer primitives (Radix) |
| `DropdownMenu.tsx` | Dropdown menu primitives (Radix) |
| `EmptyState.tsx` | Empty-state panel for lists/tables |
| `ErrorState.tsx` | Error-state panel for failed loads |
| `FloatingElement.tsx` | Scroll-parallax decorative element |
| `GuidedTour.tsx` | First-visit guided tour overlay |
| `index.ts` | Barrel re-export aggregating every UI primitive |
| `Input.tsx` | Theme-aware text input |
| `Label.tsx` | Form label primitive (Radix) |
| `MapFlythrough.tsx` | Scroll-driven MapLibre flythrough storytelling component |
| `ObservedChartContainer.tsx` | Render-prop container measuring its own dimensions for responsive charts |
| `OnboardingFlow.tsx` | Multi-step onboarding modal |
| `PermissionToggle.tsx` | Grant/revoke toggle for a specific user permission |
| `progress.tsx` | Horizontal progress bar primitive |
| `ProvenanceCard.tsx` | Data-source provenance card (quality, licence, freshness) |
| `ScrollScene.tsx` | Master container for scroll-driven storytelling scenes |
| `select.tsx` | Select dropdown primitives (Radix) |
| `Separator.tsx` | Horizontal/vertical divider |
| `Sheet.tsx` | Side sheet primitives (Radix) |
| `SkeletonBlock.tsx` | Flexible skeleton loading block |
| `Skeleton.tsx` | Pulsing skeleton placeholder |
| `SourceBadge.tsx` | Badge showing a data source's verification state |
| `Spinner.tsx` | Loading spinner (lucide Loader2) |
| `Switch.tsx` | Toggle switch primitive (Radix) |
| `Table.tsx` | Semantic table primitives (header, body, row, cell) |
| `Tabs.tsx` | Tab primitives (Radix) |
| `Textarea.tsx` | Theme-aware multi-line text input |
| `TiltCard.tsx` | 3D tilt card with radial glare overlay |
| `Toaster.tsx` | Mount-point rendering the active toast queue |
| `Toast.tsx` | Toast notification components (5 semantic variants) |
| `Tooltip.tsx` | Tooltip primitives (Radix) |
| `useToast.tsx` | Toast state management hook (singleton queue) |
| `WebGLBackground.tsx` | Full-screen animated parallax gradient background |

#### valuation/ — 4 files, workspace/ — 1 file

| File | Functionality |
|---|---|
| `valuation/ValuationAppealStudio.tsx` | Evidence-backed appeal studio with objections, editable facts, uploaded proofs, and generated bundle (prose returned by Gemini, sectioning by `produceAppealProse`) |
| `valuation/ValuationConfidenceBadge.tsx` | Simple presentational confidence pill |
| `valuation/ValuationExplainPanel.tsx` | Explains how a valuation was derived (factors, comparables, method) |
| `valuation/ValuationSummaryCard.tsx` | Base valuation summary card |
| `workspace/PropertyWorkspacePanel.tsx` | Multi-tab property workspace panel |

> **Section 3 total: 248 files.** Directory counts verified by single-pass `find` recount on 2026-10-01.


---

## 4. Backend / API Surface

Express monolith `server.ts` — **7,847 lines**, **108 `app.(get|post|put|delete|all)`
registrations** (GET 43, POST 60, DELETE 2, ALL 3) plus **6 `app.use()`** middleware/static
handlers. Verified by regex extraction on 2026-10-01 (`app.method('…')` + array-pattern
registrations). Two runtimes: dev `tsx server.ts` (serves the SPA through Vite middlewares) and
prod `dist/server.cjs` (esbuild CJS bundle).

### 4.1 Hosting & Deployment

| Concern | Mechanism |
|---|---|
| Dev server | `npm run dev` → `tsx server.ts` (Vite middlewares, `vite.middlewares`) |
| Build | `npm run build` → `vite build` (SPA → `dist/`) + `esbuild server.ts` → `dist/server.cjs` (18.9 MB verified) |
| Prod start | `npm start` → `NODE_ENV=production node dist/server.cjs` |
| SPA hosting | `npm run deploy:hosting` (`scripts/deploy-firebase.sh`) → Firebase Hosting `https://capewise-fd-dev.web.app` (SPA fallback + immutable `/assets/*`) |
| API hosting | `npm run deploy:azure` (`scripts/deploy-azure.sh`) → Azure App Service `https://capewise-fd-dev-api.azurewebsites.net/` (probe `GET /api/health`) |
| Both | `npm run deploy:all`; deployment verification via `npm run smoke` (`scripts/smoke-test-deployment.ts`) |
| SPA → API bridge | `VITE_API_BASE_URL` + `src/utils/apiConfig.ts` browser interceptor (installed in `src/main.tsx`) |

### 4.2 Route Families (108 registrations across 22 families)

| Family | Reg. | Representative routes |
|---|---|---|
| Platform & proxy | 2 | `ALL /api/proxy` (domain allowlist: `overpass-api.de`, `overpass.kumi.systems`, `nominatim.openstreetmap.org` — must mirror agent-core egress), `GET /api/health` |
| Dev auth | 2 | `POST /api/auth/dev-login`, `POST /api/dev-login` |
| GeoJSON processing | 2 | `POST /api/process-geojson`, `POST /api/recompute-tiles` |
| Search & Gemini | 3 | `GET /api/search`, `POST /api/gemini`, `POST /api/spatial-analyze` |
| Places & Street View | 6 | `GET /api/places/nearby`, `POST /api/places/nearbySearch`, `GET /api/places/details/:placeId`, `GET /api/streetview/static`, `GET /api/property/streetview-availability`, `GET /api/streetview/metadata` |
| Admin bootstrap & auth ops | 7 | `POST /api/admin/bootstrap`, `GET /api/admin/auth-diagnostics`, `GET /api/auth/status`, `POST /api/auth/seed-if-empty`, `POST /api/admin/create-user`, `POST /api/admin/invite`, `POST /api/admin/force-password-reset` |
| Property enrichment | 3 | `POST /api/property/context/enrich`, `POST /api/context/property-dossier`, `GET /api/property/enrichment/:propertyId` |
| Spatial catalog | 3 | `GET /api/spatial/catalog`, `POST /api/spatial/catalog/refresh`, `POST /api/spatial/features` |
| Context feeds | 6 | `GET /api/context/{weather,air-quality,fires,seismic,earth-observation}`, `POST /api/context/earth-observation` |
| Map services (Google-backed) | 12 | `GET /api/map/style-config`, `POST /api/maps/session`, `GET /api/maps/tiles/:session/:z/:x/:y`, `POST /api/maps/solar`, `ALL /api/maps/elevation`, `POST /api/maps/{placesNearby,autocomplete,addressvalidation,places,routes}`, `GET /api/maps/places/:placeId`, `GET /api/maps/places/photo/:photoName` |
| Vector tiles | 3 | `GET /api/tiles/traffic/:z/:x/:y`, `GET /api/tiles/properties/:z/:x/:y.pbf`, `GET /api/tiles/:layerId/:z/:x/:y.pbf` |
| Agent runtime | 3 | `POST /api/gisAgent`, `POST /api/agent/run`, `POST /api/agent/stream` (SSE, D16) |
| MCP | 3 | `GET /api/mcp/sse`, `POST /api/mcp/messages`, `POST /api/mcp/message` |
| CoCT cadastre & Earth Engine | 4 | `ALL /api/cct-cadastre[/*splat]`, `GET /api/earth-engine/{status,catalog}`, `GET /api/earth-engine/tiles/:layerOrYear/:z/:x/:y[/*splat]` |
| Analytics | 2 | `POST /api/analytics/area-summary`, `POST /api/analytics/bigquery` |
| Azure storage | 2 | `POST /api/storage/azure/sas`, `DELETE /api/storage/azure/blob` |
| Database records | 8 | `POST /api/db/sync-user`, `GET/POST/DELETE /api/db/property-notes/*`, `GET/POST /api/db/field-observations/:propertyId`, `GET/POST /api/db/property-leads/:propertyId` |
| Tenancy & access | 9 | `POST /api/{register-tenant,onboard,invite/validate,add-member,validateAccess,user/permissions,stop-impersonation}`, `POST /api/auth/stop-impersonation`, `GET /api/workspaces` |
| Admin identity & impersonation | 7 | `GET /api/admin/{firebase-auth-users,user-mismatch-report}`, `POST /api/admin/{fix-user-mismatch,sync-user-roles}`, `POST /api/auth/check-user-exists`, `POST /api/{impersonate,auth/impersonate}` |
| Planning | 17 | 16 distinct paths — full table in §12 |
| Valuation | 2 | `POST /api/valuation/anomaly-scan`, `POST /api/valuation/appeal/generate-packet` |
| Static & SPA fallbacks | 2 | Prod-only: dev-asset guard `GET [/src/*splat, …]`, SPA index fallback `GET ['/', '/*splat']` |

### 4.3 Middleware & Serving Chain

`app.use()` handlers (6): CORS scoped to `/api`, `express.json()`,
`express.urlencoded({ extended: true, limit: '10mb' })`, Vite middlewares (dev only), static
`/assets` (maxAge 1y, immutable, `fallthrough: false`), and static `dist/`
(`index: false`, fallthrough). Production requests otherwise hit the router; unmatched
non-API paths fall through to the SPA index handler (§4.2 last row); paths with extensions
return 404 instead of `index.html`.

---

## 5. Data Models & Persistence

### 5.1 Firestore Collections (client-facing, per `firestore.rules` — `rules_version = '2'`)

| Collection | Purpose |
|---|---|
| `users/`, `user_profiles/` | Identity, role, and tenant membership records |
| `userPreferences/` | Per-UID map state, theme, basemap, opacities (see §5.4) |
| `tenants/`, `roles/` | Tenancy registry and role definitions |
| `config/`, `ai_configurations/` | Runtime configuration and AI provider settings |
| `annotations/`, `drawings/`, `bookmarks/` | Analyst-authored spatial annotations, drawings, map bookmarks |
| `deals/`, `watchlists/`, `saved_projects/`, `saved_views/` | CRM pipeline, watchlists, saved work |
| `erfs/`, `features/`, `gis_reports/`, `imported_geojson/` | Cadastral/feature records, generated reports, uploads |
| `audit_logs/`, `auditLogs/`, `match_logs/` | Audit and match trails (alias collections coexist) |
| `participatory_submissions/`, `project_evidence/` | Planning participation + GeoVerity evidence |
| `property_attachments/`, `verified_locations/` | Attachments and verified field locations |
| `source_catalog/`, `layer_preferences/`, `diagnostics/` | Open-data source registry, per-user layer state, diagnostics |
| `jobs/`, `tasks/` | Background job/task records |
| `system/`, `system_internal/` (incl. `auditLogs`, `quotaUsage`), `__platform__/superadmin/auditLogs` | System/platform-level state (admin-gated) |

**Not in rules (server-side only):** property notes, field observations, and property leads are
reachable exclusively through `/api/db/*` (§4) with a Firebase ID token — clients never write them
straight to Firestore.

### 5.2 Shared TypeScript Contracts — `src/types/` (27 modules)

Canonical domain interfaces live here (AGENTS.md §6 — never duplicate them inside components):

| Module(s) | Domain |
|---|---|
| `spatial.ts` | **Canonical spatial/valuation contracts** (EPSG:4326 tuples, CoCT bands, valuation matrix) |
| `evidence.ts`, `evidence-model.ts` | GeoVerity evidence/findings domain (`EvidenceType` ×7, `FindingCategory` ×6, `PreflightStatus` = `PASSED|FAILED|WARNING`) |
| `agent.ts` | Agent runtime plan/step/tool contracts |
| `planning.ts`, `dossier.ts`, `siteAssembly.ts` | Planning intelligence + signed dossier models |
| `property.ts`, `valuation.ts`, `valuationAppeal.ts`, `rental.ts`, `risk.ts`, `forecast.ts`, `history.ts`, `segment.ts`, `anomaly.ts` | Property/valuation CRM domain |
| `capewise.ts`, `capewise-gis.ts`, `domain.ts`, `geospatialProvider.ts` | Core platform + provider abstractions |
| `openData.ts`, `dataset-registry.ts`, `LayerCapabilities.ts`, `storage.ts` | Open-data catalogue, layer capability & storage contracts |
| `environmental.ts`, `neighborhood.ts`, `areaSummary.ts`, `simulation3d.ts` | Environmental/neighbourhood/3D domains |

### 5.3 Map-State Persistence Contract (AGENTS.md §4)

`userPreferences/{uid}` stores `viewState {latitude, longitude, zoom, pitch?, bearing?}`,
`mapTheme`, `baseMap`, `defaultViews: string[]`, `opacities: Record<string, number>`.
Viewport pushes are debounced **≥2000ms** locally before Firestore writes; the payload is built by
`src/components/map/workspace/saveViewPayload.ts` and synced back into tables via `tableMapSync.ts`.

### 5.4 Blob Storage

Azure Blob (account `capewisefddev`, private container `app-uploads`) is the only working upload
path: browser PUTs are authorized by short-lived SAS minted at `POST /api/storage/azure/sas`
(Firebase-ID gated, `users/{uid}/` prefix). `VITE_STORAGE_PROVIDER=azure` is set in production
`.env`; the Firebase Storage bucket is unprovisioned.

---

## 6. Design System & Token Contract

**Single source of truth: `src/index.css`** (Tailwind CSS v4 `@theme` + `:root`/`.dark` CSS
variables). Do not create parallel theme files.

| Contract | Rule |
|---|---|
| Primary blue | `primary-500` = `#0e98d9`; use `primary-*` tokens — never raw hex, never `indigo-*` (aliased to the same scale) |
| Surfaces | `surface-*` (50–900) ONLY — they flip automatically in dark mode; never `white`/`black`/`slate-*`/`zinc-*` |
| Semantic status | `state-success`, `state-warning`, `state-error`, `state-info`, `focus-ring` (re-overridden in `.dark`) |
| Valid shades | Only `50 100 200 300 400 500 600 700 800 900 950` — non-standard shades (e.g. `surface-150`) silently no-op |
| Botanical accents | `fynbos-green`, `fynbos-gold` |
| Archived | `src/theme/colors.ts` + `src/theme/capeTownPalette.ts` removed 2026-08-04 — do not restore |
| Feedback | No raw `alert()` — toasts via `ui/Toaster.tsx` + `ui/useToast.tsx`, or visual fallback cards (`AlertTriangle`) |
| Primitives | Radix-based set in `src/components/ui/` (46 files, §3); reference FILE-header implementation: `ui/Button.tsx` |

Quality gates before any build (AGENTS.md §6): `npx eslint --quiet "src/"`, `npx tsc --noEmit`,
zero unused imports, shared interfaces only from `src/types/`.

---

## 7. MVP Scope

**MVP = the shipped, production baseline** (live at `https://capewise-fd-dev.web.app` + Azure
API host). Everything enumerated in §2–§5 is in scope and running:

| In scope (shipped) | Evidence |
|---|---|
| Landing marketing experience + auth/onboarding/tenancy | §2.1–§2.2, `landing/` (25 files), `/api/onboard`, `/api/register-tenant` |
| Primary map workspace (parcels, layers, drawing, Street View, attribute table) | §3 `map/` (82 files), `/api/tiles/*`, `/api/maps/*` |
| CoCT statutory integration (cadastre, zoning, valuation bands, rates) | §11, `coctFY2025()`, `/api/cct-cadastre` |
| Rule-based spatial agent + streaming (POC 6) | `src/agent-core/`, `/api/agent/run`, `/api/agent/stream` |
| Environmental, neighbourhood & EO intelligence | `/api/context/*`, `/api/earth-engine/*`, `env/`, `neighborhood/` |
| Urban-planning intelligence (16 endpoints) | §12 |
| CRM: deals, watchlists, notes, leads, field observations | §3 `deals/`, `/api/db/*` |
| Evidence → findings → preflight → report pipeline (GeoVerity) | `src/types/evidence.ts`, `evidence/`, `finding/`, `report/` |
| Super-admin + tenant admin consoles, impersonation, audit | §3 `admin/`, `audit/`, `/api/admin/*` |
| Production hosting on Azure App Service + Firebase Hosting SPA | §4.1, `npm run deploy:*` |

**Explicitly out of scope (deferred):**

- Firebase App Hosting / Cloud Run API hosting (no Blaze upgrade planned) — Azure is the API host.
- Provisioning the Firebase Storage bucket — Azure Blob is the production upload path.
- Anything gated on enterprise credentials (Google Earth Engine service account) — STAC public
  catalogs are the default (Decision D11).
- Advanced intelligence beyond the current phase — tracked in §8 and
  `docs/product/implementation-roadmap.md`.

---

## 8. Improvements & Extensions Roadmap

Authoritative source: **`docs/product/implementation-roadmap.md`** (phase headings verified
2026-10-01). When code and roadmap disagree, update the roadmap.

| Phase | Focus | Status (as written) |
|---|---|---|
| Phase 0 | Research & Inventory | **DONE** |
| Phase 1 | Agent-Core Skeleton + POC 6 (incl. 1.4 demo) | **CURRENT** |
| Phase 2 | Evidence + Multi-Source Queries | Planned |
| Phase 3 | Environmental + AI Intelligence (ADR-0009) | Planned |
| Phase 3.5 | Neighborhood Profile & Accessibility Intelligence (ADR-0010) | Planned |
| Phase 3 (2nd track) | Remote Sensing (STAC/COG) — roadmap numbers this track "Phase 3" as well | Planned (tools such as `stacSentinelNdvi` already registered) |
| Phase 4 | Production Agent Service & Streaming Intelligence | Planned (partially landed: `/api/agent/run`, `/api/agent/stream`, D16) |
| Phase 5+ | Advanced Intelligence | Planned |

The roadmap also carries **Dependencies** and **Risks & Mitigations** sections — consult them
before scheduling work that touches agent-core, EO credentials, or the Azure host.

---

## 9. User Stories

Personas mirror the landing "Customer Solutions" section (valuer, planner, analyst, developer).

| # | As a… | I want… | So that… | Key surfaces |
|---|---|---|---|---|
| 1 | Property analyst | Search "5 Retreat Road, Cape Town" and land on its parcel with zoning, ward, and rates | I can start an assessment from one address | `map/` search + `RightDetailDrawer`, `/api/search`, `coctFY2025()` |
| 2 | Valuer | Screen comparable sales and generate an appeal packet with evidence | I can defend or challenge a municipal valuation | `property/ComparableSales*`, `/api/valuation/appeal/generate-packet` |
| 3 | Urban planner | Pre-screen a parcel for infill suitability, walkshed, and statutory departures | I can advise on development potential quickly | `planning/`, `/api/planning/*` (§12), `planning_prescreen` tool |
| 4 | GIS analyst | Ask the agent to buffer a parcel and intersect it with zoning, streaming each step | I trust the result because I see the method | `/api/agent/run` + `/api/agent/stream`, `UnifiedIntelligenceRail`, `agent-core` |
| 5 | Tenant admin | Invite members, track usage, and switch tenant contexts | My team stays correctly scoped | `/api/add-member`, `/api/tenants*`, `layout/TenantSwitcher` |
| 6 | Super admin | Impersonate a user and reconcile Firebase/SQL identity mismatches | I can resolve access issues safely | `/api/impersonate`, `admin/*`, `audit/` |
| 7 | Analyst (cross-device) | Return to my last viewport, layers, and opacities on any device | My workflow is continuous | `userPreferences/{uid}` (§5.3), `saveViewPayload.ts`, ≥2000ms debounce |
| 8 | Researcher | Assemble verified evidence, deterministic findings, and a preflighted report | My deliverable is defensible | `evidence/`, `finding/`, `report/`, `src/types/evidence.ts` |
| 9 | Field user | Log field observations and property leads tied to an ERF | Office staff get structured inputs | `/api/db/field-observations`, `/api/db/property-leads`, `annotations/` |
| 10 | Integrator | Connect an MCP client to CapeWise or run the POC 6 CLI demo | My tools consume CapeWise capabilities | `/api/mcp/sse`, `scripts/poc6-demo.ts` |

---

## 10. Software Engineering Concepts Applied

| Concept | Where it lives in this repo |
|---|---|
| Deterministic core, LLM at the edges (D17) | Hybrid planner: sub-5ms slot/regex parser first, `gemini-3-flash-preview` JSON DAG fallback |
| Dependency-injected design | `createEngine({ fetch, now, newId, parcelLookup? })` — no global fetch assumptions; engine built per request |
| Registry + parity testing | `src/agent-core/tools/registry.ts` (17 registered tools) guarded by `registry.parity.test.ts` |
| Node test runner suites | `tsx --test`: `test:security`, `test:cct`, `test:planning` (walkshed engine + parity) |
| Evidence tiering | Tier 0 computed / Tier 1 open data (CoCT, OSM, STAC) / Tier 2 model — answers label evidence vs `[general knowledge]` |
| Live progress protocol | SSE `POST /api/agent/stream` streaming plan steps, tool ticks, cost increments, reasoning tokens (D16) |
| Verifiable artifacts | Planning dossiers carry a SHA-256 checked by `GET /api/planning/dossier/verify/:sha256` |
| Defense in depth | `firestore.rules` v2, Firebase-ID-gated SAS with `users/{uid}/` confinement, proxy domain allowlist, auth-protection rate limits |
| Supply-chain security | CI with Gitleaks + CodeQL (`.github/workflows/ci.yml`), `test:security` guardrail scripts |
| Documentation-as-contract | Mandatory `FILE:` headers (AGENTS.md §10) on every source file — §3 of this doc is extracted from them |
| Failure containment | Error boundaries (e.g. `LandingMapErrorBoundary`), engine `badges` (`partial`, `budget-limited`), `MAX_STEPS = 8` budgets |
| Progressive rendering | Debounced preference writes (≥2000ms), virtualized layers, `geojson-vt`/PMTiles split (D18) |
| Dual-runtime packaging | Dev `tsx server.ts` vs prod esbuild CJS bundle + Vite SPA with SPA fallback |

---

## 11. Appendix: Spatial Invariants & CoCT Rates

### 11.1 EPSG Spatial Invariants (AGENTS.md §2 — non-negotiable)

| Boundary | CRS | Rules |
|---|---|---|
| Storage / JSON / Turf.js | **EPSG:4326** | Coordinates are `[longitude, latitude]`; reject `[0,0]` (Null-Island guard); longitude ∈ `[-180, 180]`, latitude ∈ `[-90, 90]` |
| Map viewport rendering | **EPSG:3857** | MapLibre native; reproject GeoJSON on ingest; avoid `beforeId` overlay chaining during tile resets; raster below vector |
| Geometry hygiene | — | Reject self-intersections, crossing boundaries, orphan vertices before parcel writes |

### 11.2 CoCT Statutory Rate Bands (AGENTS.md §5)

Temporal band tables carried by `src/services/SpatialComputationService.ts`:

| Fiscal year | Residential factor | Commercial factor |
|---|---|---|
| 2024 | 0.0061 | 0.0122 |
| **2025 (canonical)** | **0.0063** | **0.0126** |
| 2026 | 0.0065 | 0.0130 |

Calculation ladder:

1. Choose factor: commercial zoning codes (`GB1`, `MU`, `SR2-Commercial`, …) → `commercialRateFactor`,
   otherwise `residentialRateFactor`.
2. Apply statutory relief: R300 000 residential exemption, then the 15% band rebate for eligible accounts.
3. `monthlyRates = taxableBase × factor ÷ 12`.
4. Add fixed services (water / electricity / refuse) for the `totalMonthlyUtilityEstimateZar`.

Worked example (§2.4, 5 Retreat Road): taxable base **R1 150 000** → **R513** rates + **R120** water +
**R190** electricity + **R155** refuse = **R978 / month**.

**P0 TRUST rule:** never hardcode `0.0063`/`0.0126` in UI, exports, or wrappers — always call
`coctFY2025()` (the single canonical FY2025 entry point; `COCT_VALUATION_BANDS` aliases the 2025 set).
`coctFY2025` must stay the only source of those literals in client code.

---

## 12. Urban Planning Intelligence Domain

The planning domain is a full vertical slice: 16 REST paths (17 registrations) under
`/api/planning/*`, an agent tool (`planning_prescreen`), a server engine
(`src/services/planning/networkWalkshedEngine` + tests), UI cards in `planning/` and
`map/`, and the `participatory_submissions` Firestore collection.

| Endpoint | Method | Capability |
|---|---|---|
| `/api/planning/parcel/:id/pre-screen` | POST | Parcel pre-screen scoring (agent tool backend) |
| `/api/planning/parcel/:id/potential` | GET | Development-potential read (`parcel_potential`) |
| `/api/planning/accessibility/:id` | GET | Accessibility/isochrone profile (`accessibility_isochrones`) |
| `/api/planning/resilience/:id` | GET | Climate-resilience profile (`climate_resilience`) |
| `/api/planning/changes` | GET | Planning-change feed |
| `/api/planning/hotspots` | GET | Hotspot detection |
| `/api/planning/simulate-infrastructure` | POST | Infrastructure scenario simulation |
| `/api/planning/participatory/submissions` | GET + POST | Participatory-planning submissions |
| `/api/planning/observatory/metrics` | GET | Urban observatory metrics |
| `/api/planning/observatory/report` | POST | Observatory report generation |
| `/api/planning/agent/execute` | POST | Planning agent execution |
| `/api/planning/suitability/evaluate` | POST | Weighted suitability evaluation |
| `/api/planning/walkshed` | POST | Network walkshed (`networkWalkshedEngine`, tested) |
| `/api/planning/dossier/generate` | POST | Signed planning dossier |
| `/api/planning/dossier/verify/:sha256` | GET | Dossier integrity verification |
| `/api/planning/departure/draft` | POST | Statutory departure draft (AI narrative) |

UI surfaces: `planning/InfillSuitability.tsx`, `planning/ParcelPlanningTab.tsx`,
`planning/StatutoryDepartureCard.tsx`, plus map studios (`SiteAssemblyStudio`,
`SpatialSuitabilityStudioDrawer`, `map/attribute/useCadastreFilters`).

---

## 13. Documentation Freshness

**Last verified:** 2026-10-01 — branch `feat/urban-intelligence-expansion` @ `3e5d127`.

**Verification scope this pass:** TOC/§1–§2 routes (`src/App.tsx`); §3 component census
(248 files via per-directory `find` recount + each file's `FILE:` header); §4 (regex
extraction over `server.ts` — 108 registrations, 6 `app.use`, 7,847 lines — plus
`package.json` scripts); §5 (`firestore.rules`, `src/types/`); §6 (`src/index.css` token
contract); §7–§12 (`docs/product/implementation-roadmap.md` headings, `src/types/evidence.ts`,
planning route table); quality gates below.

### Quality gates (run 2026-10-01)

| Gate | Command | Result |
|---|---|---|
| Lint | `npx eslint src/` | **PASS** — 0 errors, 772 warnings (all `@typescript-eslint/no-explicit-any`, documented debt §7/AGENTS.md). First run surfaced 3 unused-import errors in `src/components/planning/InfillSuitabilityScreenerPanel.tsx`; the file was updated in the worktree during this session and the final run is clean. |
| Typecheck | `npx tsc --noEmit` | **PASS** (exit 0) |
| Build | `npm run build` | **PASS** — vite 14.78s / 4,582 modules; `dist/server.cjs` 18.9 MB via esbuild; 2 non-fatal warnings (`crypto` browser-externalization in `ReportPreflightService.ts`, `import.meta` emptied under CJS in `adminEmails.ts`) |
| Tests (security) | `npm run test:security` | **PASS** (exit 0) — security-guardrails, auth-guard, cct-search-where |
| Tests (CoCT) | `npm run test:cct` | **PASS** (exit 0) |
| Tests (planning) | `npm run test:planning` | **PASS** (exit 0) — walkshed engine + agent registry parity |

### Repository state & known gaps

- Worktree is intentionally dirty (48 entries) with in-flight urban-intelligence work —
  e.g. untracked `src/components/planning/InfillSuitabilityScreenerPanel.tsx`,
  `src/components/planning/StatutoryDepartureCard.tsx`, modified `ParcelPlanningTab.tsx`.
- §3 census and §4 route table are **dated snapshots** (2026-10-01): re-run the `find` recount
  and the `app.method` extraction whenever components or routes change, then re-date this section.
- Carried-forward gaps: `docs/ai/gemini-integration.md` describes a FastAPI/Next.js/Ollama
  stack that does not match this repo (Express + React/Vite) — do not treat it as
  authoritative; Cloud SQL instance/region strings in downstream docs remain UNVERIFIED
  against local config.
- Canonical rates: `coctFY2025()` in `src/services/SpatialComputationService.ts` remains the
  only allowed source of the FY2025 factors (§11.2).


