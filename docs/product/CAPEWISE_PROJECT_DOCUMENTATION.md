<!--
FILE: docs/product/CAPEWISE_PROJECT_DOCUMENTATION.md
PURPOSE: Master reference for the CapeWise WebGIS platform — success criteria, screen/component inventory, backend/API surface, design system contract, MVP scope, roadmap, user stories, and engineering concepts.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES:
  - 2026-11-06: Added FILE header (§8); added route modularization section; updated Vite version reference.
  - 2026-11-30: **Repo** path corrected to this checkout (`/home/mr/Desktop/capewise`); it named `/home/mr/Desktop/firebase-project`, an unrelated checkout that is not present on this machine. Wording only — no other line in this document was changed, and the surrounding claims were not re-verified against current source.
-->
# CapeWise Urban Property Intelligence — Project Master Documentation

**Platform:** Urban Property Intelligence + GIS Analysis for Cape Town (CoCT)
**Repo:** `/home/mr/Desktop/capewise`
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
   - [2.4 Primary Map Journey (5 Retreat Road / Erf 1029)](#24-primary-map-journey-5-retreat-road--erf-1029)
   - [2.5 Competitive Intelligence & Strategic Backlog](#25-competitive-intelligence--strategic-backlog)
3. [Component Architecture](../specifications/02-TECHNICAL-REQUIREMENTS.md#2-frontend-component-architecture)
4. [Backend / API Surface](../API_CONTRACTS.md)
5. [Data Models & Persistence](../DATA_MODEL.md)
6. [Design System & Token Contract](../DESIGN_SYSTEM.md)
7. [MVP Scope & Overview](overview.md)
8. [Improvements & Extensions Roadmap](../ROADMAP.md)
9. [User Workflow Inventory](workflow-inventory.md)
10. [Engineering Principles & Governance](../AGENT_DOCUMENTATION_RULES.md)
11. [Spatial Invariants & CoCT Rates](../engineering/domains/municipal-valuation.md)
12. [Urban Planning Intelligence Domain](planning-scheme-heritage-learnings.md)
13. [Documentation Source Map](../DOCUMENTATION_MAP.md)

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

|| # | Success Criterion | Definition of Done | Metric / Guardrail |
|---|---|---|---|---|
|| S1 | **Searchable City** | Address search returns the target parcel via Algolia-backed autocomplete + Firestore query | Resolves "5 Retreat Road, Cafda Village" within 2s; tenant-isolated |
|| S2 | **Valuable Parcel** | Market value computed from comparable sales w/ confidence score | Median ZAR/sqm × parcel area OR municipal-roll fallback; `ConfidenceCategory` output |
|| S3 | **Stationary Analysis** | Buffer, proximity, and polygon-selection queries run in-browser | Turf.js; EPSG:4326 `[lng, lat]` invariant; Null-Island rejected |
|| S4 | **Statutorily Correct** | Monthly property rates match CoCT sliding-tier formula | `(taxableValuation × rateFactor)/12`; commercial vs residential factor |
|| S5 | **Tenancy-Secure** | Roles locked to `tenantId`; no write-escalation | Firestore rules check `request.resource.data.role == resource.data.role` |
|| S6 | **Cross-Device Persistence** | Map state (view, theme, layers, opacities) synced | `userPreferences/{uid}`; ≥2000ms debounce on viewport writes |
|| S7 | **Clean Deploy** | No unused imports, no raw alerts | `npx eslint --quiet "src/"` passes; tailwind toasts used |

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

|| Route | Page | Purpose |
|---|---|---|---|
|| `/` | LandingPage | Marketing entry point |
|| `/sign-in` | SignInPage | Google auth provider sign-in (verified: NOT under `/auth/`) |
|| `/sign-up` | SignUpPage | Registration (verified: NOT under `/auth/`) |
|| `/register-tenant` | RegisterTenantPage | Create a tenant org with `tenant_admin` |
|| `/auth/onboard` | OnboardPage | Standalone onboarding interceptor (outside `AppLayout`) |
|| **`/app/map`** | MapPage | **Primary map workspace (MVP core)** |
|| `/app/planning` | PlanningPage | Urban Planning Intelligence studios (§12; 10 live modules) |
|| `/app/map3d` | Map3DPage | 3D map experience |
|| `/app/projects`, `/app/projects/:projectId` | Projects/ProjectDetail | Workspace projects |
|| `/app/parcel/:parcelId`, `/app/areas`, `/app/areas/:areaId` | Parcel/Area pages | Parcel inspector + area analysis |
|| `/app/dashboard`, `/app/analytics`, `/app/data-status` | Dashboards | Org + data-status views |
|| `/app/deals`, `/app/compare`, `/app/verification` | Deal/compare/lab | Pipeline, comparison, Diagnostics Lab (`feature-verification` redirects to `verification`) |
|| `/app/library` | LibraryPage | Unified library (5 Studio routes kept as deep-links) |
|| `/app/drawings`, `/app/annotations`, `/app/bookmarks`, `/app/watchlists`, `/app/saved-maps`, `/app/tasks` | Workspace | Drawings/annotations/curation/tasks |
|| `/app/team`, `/app/team/invite`, `/app/team/:uid/edit`, `/app/roles`, `/app/permissions`, `/app/settings` | Tenant mgmt | Team + roles + settings |
|| `/app/admin-dashboard`, `/app/admin-tenants`, `/app/admin-users`, `/app/admin-roles`, `/app/admin-impersonation-logs` | SuperAdmin | Platform consoles (also aliased at `/*` root, e.g. `/admin-dashboard`) |
|| `/app/tenant-dashboard` | TenantDashboard | Tenant admin console |
|| `/sources` | SourcesPage | List imported geospatial sources/URLs |
|| `/sources/:sourceId` | SourceDetailPage | Per-source detail + layers |
|| `/app/*` | (see above) | Org & platform management |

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

## 2.4 Primary Map Journey (5 Retreat Road / Erf 1029)

The primary due diligence journey focuses on **5 Retreat Road, Cafda Village** (Erf 1029):
1. **Search & Cadastre**: User searches "5 Retreat Road" or "1029" via `SearchBar` or `OmniSearchPalette`. Map flies to `[18.4720, -34.0580]`, selecting Erf 1029 with verified polygon boundaries.
2. **Statutory Municipal Valuation**: `RightDetailDrawer` displays official GV2025 roll valuation of R1,450,000. Under canonical `coctFY2025()`, monthly property rates are calculated as R513/mo (after R300k statutory residential exemption) with R978/mo total utility estimate.
3. **Zoning & Entitlements**: Single Residential 1 (SR1) base zoning with DMS 2015 rights: 10.0m height, 1.0 floor factor, 50% max coverage, and permitted secondary dwelling under §21.
4. **500m Catchment Buffer**: 1-click execution draws a 500m walking radius circle via Turf.js, computing intersected parcels and proximal transit stops.
5. **AI Spatial Query**: 1-click "Ask CapeWise AI" pre-fills the prompt into `GisAgentPanel` / `UnifiedIntelligenceRail` for automated statutory due diligence.

## 2.5 Competitive Intelligence & Strategic Backlog

- [Competitive Landscape & Market Drivers](../competitive/competitive-landscape.md)
- [Feature-by-Feature Capability Matrix](../competitive/competitive-matrix.md)
- [City of Cape Town & Western Cape Competitor Deep Dive](../competitive/cape-town-competitors.md)
- [Competitor Feature Gaps & CPS Scoring](../competitive/competitor-feature-gaps.md)
- [Competitive Research & Source Verification Ledger](../competitive/competitive-research-ledger.md)
- [Product Evolution Backlog Matrix](product-backlog-matrix.md)