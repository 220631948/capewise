<!--
FILE: docs/PRODUCT.md
PURPOSE: Evidence-based description of the live CapeWise product - what it is, who it serves, and what is actually implemented, verified against repository source on 2026-11-29. Companion ownership registered in DOCUMENTATION_MAP.md 3; docs/REQUIREMENTS.md holds approved requirements and stays distinct from this implementation record.
LAST-VERIFIED: 2026-11-29 (repository source inspection)
CHANGE NOTES:
  - 2026-11-29: full rewrite from repository source inspection. The previous content was the supplied v0.2 proposal baseline (2026-10-07 snapshot, reconciled 2026-10-09) and is SUPERSEDED by this file. That baseline was a proposal document self-declared as not a repository verification, asserted no per-row file:line evidence, and is retired. Every status below was re-derived from source.
-->

# CapeWise Product Definition and Scope

**Status:** source-verified against the repository working tree on **2026-11-29**. This file supersedes the supplied v0.2 proposal baseline that previously occupied it (see CHANGE NOTES above).

**What this file is:** the identity, audience and delivered-capability record. It answers "what does CapeWise do today".
**What it is not:** requirements (`docs/REQUIREMENTS.md`), commercial model (`docs/COMMERCIAL_MODEL.md`), feature definitions (`docs/product/feature-registry.md`), or the forensic capability audit (`docs/planning/02-CURRENT-CAPABILITY-MATRIX.md`). Where those owners disagree with this file, source code is the arbiter and the disagreement is flagged here rather than silently reconciled.

All facts cite `path:line` from the working tree inspected 2026-11-29. Claims without a citation are labelled `VERIFY` or `ASSUMPTION`. Nothing unimplemented is described as complete.

---

## 1. North-star job

Turn a selected Cape Town parcel into a transparent, usable property or planning decision backed by municipal, market and spatial evidence, with professional workflows to save, compare, monitor and export that work.

This framing is retained from the v0.2 baseline because source confirms it: the public landing page sells a parcel-centred spatio-economic platform (`src/components/landing/ProductCapabilitiesMatrix.tsx`, `src/pages/Landing.tsx:66`), and the authenticated workspace is organised around the map as the first route (`src/App.tsx:325`), a parcel detail page (`src/App.tsx:375`), a public rates calculator (`src/App.tsx:308`), and sealed-evidence verification (`src/App.tsx:306`, `src/App.tsx:386`, `src/services/reports/ReportSealEngine.ts`).

---

## 2. Product positioning

**Is:** a parcel-centred planning, statutory valuation/rates, spatial-constraint and defensible-evidence workspace for Cape Town and the Western Cape, with a public marketing funnel into the authenticated workspace.

**Is not:** a generic report vendor or a map search clone. The corridor from parcel value to a sealed, verifiable evidence document is the differentiator, backed by server-side seal verification reachable publicly (`src/App.tsx:306-307`, `src/services/reports/ReportSealEngine.ts`, `src/services/reports/ReportVerificationService.ts`).

**Core user (per source, unchanged from baseline):** agents, valuers, planners, architects, developers and property acquisition teams. Public search is the acquisition funnel (`src/pages/Landing.tsx`, `src/App.tsx:297`).

**Live landing page claim check (2026-11-29).** The landing composition is `CinematicMapCanvas` plus lazy sections `AppScreensExplorer`, `CustomerSolutionsSection`, `FeatureCards`, `ProductCapabilitiesMatrix`, `ArchitectureEngineeringSection`, `ProductRoadmapSection`, `PricingSection`, `SpatialStorySection`, `SpatialWorkflowStrip`, `CTASection` (`src/pages/Landing.tsx:41-85`), mounted through a per-section `Suspense`/error boundary (`src/pages/Landing.tsx:135-138`), with `PricingSection` rendered last (`src/pages/Landing.tsx:393`). The page is descriptive marketing copy; its individual claims are not individually re-verified here, which records implementation state only.

---

## 3. Scope and maturity

Status vocabulary follows the repository convention: `CURRENT`, `PARTIAL`, `PLANNED`, `PROPOSED`, `BLOCKED`, `RESEARCH_REQUIRED`. Every evidence cell is a `path:line` in the working tree as inspected 2026-11-29.

| # | Capability | Status | Evidence (path:line) | Honest caveats |
|---|---|---|---|---|
| 1 | Map + parcel search/selection (parcels, parcels by SG26/ERF, viewport-scoped suburb selection) | `CURRENT` | `src/App.tsx:325` (`/app/map`), `src/pages/app/MapPage.tsx`, `src/pages/app/map/MapWorkspacePanels.tsx`, `src/pages/app/map/MapSearchZone.tsx` | `/app/map` is deliberately outside `TenantAuthGuard` for guest/public-first access (`src/App.tsx:80` header note, D-01). `MapPage` remains a large page with feature clusters extracted into `src/pages/app/map/*` hooks (`useSimilarParcels.ts`, `usePlanningOverlays.ts`, `mapLazyChrome.ts`). |
| 2 | Municipal valuation / statutory rates (CoCT FY2024-FY2026 bands) | `CURRENT` | `src/services/SpatialComputationService.ts:1080` (`coctFY2025`), `src/pages/RatesCalculatorPage.tsx:42`, `src/App.tsx:308` (public `/rates`) | Canonical entry `coctFY2025()`. Second live implementation `calculateValuation` diverges (no R300 000 exemption, different commercial detection and July boundary) and is still called at `src/components/compare/LiveCompareColumn.tsx:144` — known debt, not a feature. |
| 3 | Zoning values, bulk envelope, commercial-category detection | `CURRENT` | `src/services/SpatialComputationService.ts:141` (`CoctRatesCategory`), `:267-309` (FY2025 band tables), `src/components/planning/permitwise/Planning3DMassingView.tsx`, `src/agent-core/tools/cctFeatureTools.ts` | Zoning symbology ramp and overlay logic live in the map zone. Detection rules are owned by `docs/engineering/domains/municipal-valuation.md`, not restated here. |
| 4 | Comparables / similar parcels | `CURRENT` (advisory) | `src/pages/app/map/useSimilarParcels.ts:36,205`, `src/agent-core/tools/cctComparables.ts`, `src/App.tsx:385` (`/app/compare`) | **Synthetic fallback match generation is real**: `synth-erf-*` ids with a clamped 70..99 score band (`useSimilarParcels.ts:36`). Synthetic matches are UI scaffolding, not municipal evidence. |
| 5 | Projects, tasks, annotations, drawings, saved maps, bookmarks, imports | `CURRENT` | `src/App.tsx:358-359` (projects, detail), `:360` tasks, `:369` drawings, `:370` annotations, `:371` bookmarks, `:374` saved-maps, `:373` import | Full authenticated CRUD surfaces. |
| 6 | Watchlists | `CURRENT` | `src/App.tsx:372` (`/app/watchlists` → `src/pages/app/WatchlistsPage.tsx`) | |
| 7 | Deals + deal dossier | `CURRENT` | `src/App.tsx:376` (`/app/deals`), `src/pages/app/DealsPage.tsx`, `src/components/deals/AddDealDialog.tsx`, `src/components/deals/dossier/DealDossierDrawer.tsx` | User-authored workspace state. |
| 8 | Reports & evidence dossier (feasibility dossier, valuation appeal packet, solar dossier, report seal/verification) | `CURRENT` | `src/server/routes/planningDossierRoutes.ts`, `src/server/routes/valuationAppealPacket.ts`, `src/services/permitwise/FeasibilityDossierService.ts:161`, `src/services/solar/solarDossierPdfService.ts`, `src/services/reports/ReportSealEngine.ts`, `src/App.tsx:386` (`/app/verification`) | Sealed-report verification is a live authenticated surface. Pricing/entitlement coupling is gated — see section 5, and treat as `PARTIAL` on that dependency. |
| 9 | Agent / MCP tool surface | `CURRENT` | `src/agent-core/index.ts:55` (`createEngine`), `:68` (`BudgetGovernor`, `MAX_STEPS`), tool modules `src/agent-core/tools/*` (incl. `arcGisQuery.ts`, `cctComparables.ts`, `parcelLookup.ts`, `envSolar.ts`, `stacSentinelNdvi.ts`, `floodRisk.ts`, `taxUdzSimulator.ts`), `src/mcp/capewiseMcpServer.ts:128,141-564` (factory + 6 registered tools), `server.ts:4854` `/api/mcp/sse`, `server.ts:4918` `/api/mcp/messages` | Dual transport (stdio bin + SSE) per `src/mcp/AGENTS.md`. **Do not restate a tool count from here** — the registry owns it (`src/mcp/AGENTS.md` §1). |
| 10 | Planning / rezoning workflow | `PARTIAL` | `src/App.tsx:346` (`/app/planning`), `src/pages/app/PlanningPage.tsx`, `src/pages/planning/RezoningWizard.tsx` at `src/App.tsx:399-400` (`/app/rezoning-wizard`, `/app/planning/wizard`) | Interactive planning aid exists; statutory outcome certainty is not claimed. |
| 11 | 3D massing / zoning envelope exploration | `PARTIAL` | `src/pages/app/Map3DPage.tsx` (`/app/map3d`, `src/App.tsx:329`), guest-capable per `src/App.tsx:326-328` (ADR-QA-014/015), `src/components/3d/MassingSimulator.tsx`, `src/components/planning/permitwise/Planning3DMassingView.tsx`, `src/services/planning/ParcelPotentialService.ts` | Single massing simulator plus MCP `compute_zoning_envelope`. `src/components/3d/` holds one component. Exploration aid, not a statutory 3D permit tool. |
| 12 | Scenario engine (parcel-level scenario overrides) | `CURRENT` | `src/hooks/useScenarioEngine.ts:7,25` (Firestore `scenarios/{tenantId}/{scenarioId}`), consumed by `src/pages/app/MapPage.tsx`; test `scripts/pbi-scenario-engine.test.ts` | Tenant-scoped workspace state. Not a published multi-user planning consensus feature. |
| 13 | Suburb + address-point layers (CCT ODP street address numbers) | `PARTIAL` | `src/registry/mapLayerRegistry.ts:676` (`address_points`, "Street Address Numbers (ODP)"), `src/components/map/AddressPointLayer.tsx:6,53,130` (`ADDRESS_POINT_LAYER_IDS`, `queryCctStreetAddressNumbers`), `src/source_connectors/cctOpenDataClient.ts` | **Licensing caveat:** `src/App.tsx:381` records the suburb comparison dashboard as "rights-UNVERIFIED for commercial redistribution". Address-point reuse in a paid workflow is `RESEARCH_REQUIRED` on licensing, not capability. |
| 14 | Suburb / area indexes and comparison | `PARTIAL` | `src/App.tsx:379` (`/app/areas`), `:383` (`/app/suburbs`), `:384` (`/app/areas/:areaId`), `src/pages/app/AreaIndexPage.tsx`, `src/pages/app/SuburbIndexPage.tsx` | Live CoCT valuation roll; redistribution-rights caveat per row 13. |
| 15 | Environmental / solar / risk context (NDVI, solar potential, flood, air quality) | `PARTIAL` | `src/agent-core/tools/envSolar.ts`, `envAirQuality.ts`, `stacSentinelNdvi.ts`, `floodRisk.ts`, `src/App.tsx:398` (`/app/solar`), `src/pages/app/SolarPage.tsx`, `src/services/solar/solarDossierPdfService.ts` | Third-party/provider-dependent; freshness is per-dataset. |
| 16 | Valuation appeals workspace | `CURRENT` | `src/App.tsx:397` (`/app/appeals`), `src/pages/app/ValuationAppealsPage.tsx`, `src/server/routes/valuationAppealPacket.ts` | |
| 17 | Library, heritage, data-status surfaces | `CURRENT` | `src/App.tsx:395` library, `:396` heritage, `:388` data-status | |
| 18 | Public sources register + sealed-report verification | `CURRENT` | `src/App.tsx:303-304` (`/sources`, `/sources/:sourceId`), `:306-307` (`/verify`, `/verify/:sealId`), `src/pages/SourcesPage.tsx`, `SourceDetailPage.tsx`, `VerifyReportPage.tsx` | |
| 19 | Tenant administration (users, roles, permissions, settings, workspaces) | `CURRENT` | `src/App.tsx:361-368`, `:401-402` (role-guarded), `src/pages/app/TenantUsersPage.tsx`, `TenantRolesPage.tsx`, `TenantPermissionsPage.tsx`, `TenantSettingsPage.tsx`, `src/pages/admin/WorkspacesPage.tsx` | |
| 20 | Platform administration (super-admin tenants/users/roles/impersonation) | `CURRENT` | `src/App.tsx:349-353` (super_admin-guarded), `src/pages/app/SuperAdmin*`, `src/pages/app/TenantsPage.tsx`, `src/pages/app/ImpersonationLogsPage.tsx` | |
| 21 | Checkout / payment session (R199 and R450 dossier wedge) | `CURRENT` | `src/hooks/useDossierEntitlement.ts` (`/api/billing/entitlements/status`, `/api/billing/create-checkout-session`), `src/components/planning/permitwise/FeasibilityDossierExportModal.tsx:252,781` (`startCheckout()`), `src/services/commercial/PaymentGatewayService.ts` | Wired to the dossier export modal. General-purpose hook `src/hooks/useEntitlement.ts` complements server-side `src/server/requireEntitlement.ts`. |
| 22 | In-product upgrade / pricing navigation from an authenticated surface | `PARTIAL` — not complete | `src/components/landing/PricingSection.tsx` rendered only on the public landing page (`src/pages/Landing.tsx:75-76`, `:393`); no `/app/*` upgrade, plan or billing route exists in `src/App.tsx` | Checkout exists **without** a discoverable in-product upgrade path. See section 5. |
| 23 | Guest/public funnel without signup | `PARTIAL` | Guest-reachable: public routes `src/App.tsx:297-319`; `src/App.tsx:325` (`/app/map`) and `:329` guest-capable `/app/map3d` | Funnel is strong; conversion instrumentation not evidenced here. |
| 24 | Realtime collaboration / multiplayer editing | `PLANNED` | No route or service in `src/App.tsx`; tenant-scoped state only (`src/hooks/useScenarioEngine.ts:7`) | Not implemented. |
| 25 | Municipal coverage beyond City of Cape Town | `RESEARCH_REQUIRED` | ArcGIS clients are CoCT-scoped: `src/agent-core/tools/arcGisQuery.ts`, `src/source_connectors/cctOpenDataClient.ts` | CoCT is the only live municipal dataset evidenced. Claims of national coverage would be invented. |
| 26 | Production billing provider behaviour | `PARTIAL` / `VERIFY` | `src/hooks/useDossierEntitlement.ts`, `docs/planning/02-CURRENT-CAPABILITY-MATRIX.md:1-10` (open payment state incl. unconfigured checkout/webhook/mock-complete), `src/services/commercial/PaymentGatewayService.ts` | Exact live PSP behaviour must be read from the capability matrix and `server.ts`; not re-derived here. |

---

## 4. Users & roles (what each role can actually reach)

Firestore `/users/` roles are `super_admin`, `tenant_admin`, `standard_user` (repository convention; `src/lib/tenancy.ts` holds the permission-flag matrix and role helpers). Route-level enforcement in `src/App.tsx`:

- **Unauthenticated guest.** Public layout (`src/App.tsx:297-319`): landing, sign-in/up, register-tenant, sources + source detail, verify + verify by seal, rates calculator, privacy, PAIA, terms, support, pilot interest, 404. Also reachable: `/app/map` (`:325`) and guest-capable `/app/map3d` (`:329`, comment `:326-328`).
- **Authenticated `standard_user`** (most of `/app/*`, wrapped in `TenantAuthGuard` at `src/App.tsx:343`, with `RequireAuth`): dashboard (`:345`), analytics (`:344`), planning (`:346`), projects + project detail (`:358-359`), tasks (`:360`), permissions (`:367`), drawings, annotations, bookmarks, watchlists, import, saved maps, parcel detail, deals, areas/suburbs/detail, compare, verification, profile, data-status (`:369-388`), library, heritage, appeals, solar, rezoning wizards (`:395-400`). Excluded (admin-only): team/roles/settings (`:361-368`) and workspaces (`:401-402`).
- **`tenant_admin`** (and `super_admin`): all of the above plus `tenant-dashboard` (`:356`), `team`, `team/invite`, `team/:uid/edit` (`:361-363`), `roles`, `roles/new`, `roles/:roleId/edit` (`:364-366`), `settings` (`:368`), `workspaces` + `admin-workspaces` (`:401-402`).
- **`super_admin`**: additionally `admin-dashboard`, `admin-tenants`, `admin-users`, `admin-roles`, `admin-impersonation-logs` (`:349-353`). Root aliases `/admin-*` redirect into `/app/admin-*` (repository root aliases block).

Server-side authorization is the authoritative gate; UI guards are not security controls. `TenantAuthGuard` (`:343`), `RequireAuth` and `RequireRole` are client-side enforcement only.

Tenant model additions `tier?` (`'pilot' | 'standard' | 'enterprise'`) and `contactEmail?` are optional and absent-by-default per `src/lib/tenancy.ts:62-63` (ADM-011). They must never be synthesised by a caller, and **no entitlement tiering derived from `Tenant.tier` is evidenced at route level**.

---

## 5. Monetization / entitlement reality

**What is gated.** The commercial wedge is per-parcel dossier entitlement: a R199 or R450 transaction unlocks a feasibility dossier for a specific parcel. Evidence: `src/hooks/useDossierEntitlement.ts` header (PBI-039, "R199/R450 commercial wedge entitlement management") with `/api/billing/entitlements/status` + `/api/billing/create-checkout-session`; consumer `src/components/planning/permitwise/FeasibilityDossierExportModal.tsx:252,781`; separate general-purpose hook `src/hooks/useEntitlement.ts` (ENAB-005, defence-in-depth for a `featureKey`/`featureSlug`, complementing server-side `src/server/requireEntitlement.ts`).

**What exists.** Checkout session creation and payment polling are implemented and wired to the dossier export modal; server-side entitlement middleware exists (`src/server/requireEntitlement.ts`).

**What is only planned.** Pricing surfaces beyond the public landing `PricingSection`; a general authenticated upgrade/billing route; a broad multi-feature subscription model. No `/app/*` route exposes plan selection or payment history.

**Honest gap.** Checkout exists **without an in-product upgrade path**. `PricingSection` renders on the public landing page (`src/pages/Landing.tsx:393`), so an authenticated user reaches dossier checkout only from inside the dossier export modal, with no navigation surface to pricing, billing history or entitlement status. Do not describe as a complete self-serve upgrade funnel.

**Exact live payment-provider state** (unconfigured checkout/webhook/mock-complete behaviours, the pending single-factory work) is not re-derived here; the tracked owner is `docs/planning/02-CURRENT-CAPABILITY-MATRIX.md` and `src/services/commercial/PaymentGatewayService.ts`. Read from there before making any commercial claim; treat this section as `PARTIAL` on that dependency.

---

## 6. Known gaps and open questions

1. **No in-product upgrade path.** Authenticated surfaces lack a pricing/billing route (`src/pages/Landing.tsx:75-76,393` only; no such route in `src/App.tsx`). Impact: conversion depends on a user finding the dossier export modal.
2. **Municipal data redistribution rights unresolved.** `src/App.tsx:381` records suburb comparison dashboard data as "rights-UNVERIFIED for commercial redistribution". This blocks paid reuse of ODP-derived suburb/address surfaces (rows 13-14). Resolve in the data-licensing backlog, not in code.
3. **Address-point dataset licensing for commercial use.** `src/registry/mapLayerRegistry.ts:676` and `src/components/map/AddressPointLayer.tsx:6` document 866,457 ODP address points; licensing for a paid workflow is unverified. Same owner as (2).
4. **Comparables include synthetic matches.** `useSimilarParcels.ts:36,205` generates `synth-erf-*` matches with clamped 70..99 scores when rendered polygons are insufficient. Any "X comparable parcels" claim must disclose the synthetic-fallback path.
5. **Valuation divergence between two implementations.** `coctFY2025()` (canonical, `src/services/SpatialComputationService.ts:1080`) vs `calculateValuation()` still live at `src/components/compare/LiveCompareColumn.tsx:144`. Known debt; affects the legacy compare column, but a comparison UI can route a user to two different monthly figures for the same parcel. `VERIFY` current live call sites.
6. **`server.ts` is a large composition root** with inline municipal-rate and route wiring (MCP mounts at `server.ts:4854`, `:4918`). Read server endpoint claims from `server.ts` directly at review time.
7. **`FeatureVerificationPage` alias.** `/app/feature-verification` redirects to `../verification` (`src/App.tsx:392`). Confirm `../verification` is the intended destination before relying on both names in navigation copy.
8. **MCP outbound surface.** Tools registered in `src/mcp/capewiseMcpServer.ts` with dual transport per `src/mcp/AGENTS.md` §1; PII scrubbing is a stated invariant (`src/mcp/AGENTS.md` §2) but no verification evidence is reproduced here. `VERIFY` scrubbing before exposing MCP results externally.
9. **Public landing claims not individually verified.** The landing page enumerates capabilities (including roadmap items via `ProductRoadmapSection`, `src/pages/Landing.tsx:72`); roadmap-shaped copy must not be read as shipped. Only the rows in section 3 are source-verified.
10. **Test-suite health is not asserted here.** This file records implementation state only, not test outcomes.

---

## 7. Companion reading path

Consistent with `docs/DOCUMENTATION_MAP.md` §6, not a new ownership claim:

- **Product / commercial:** `PRODUCT.md` (this file) → `REQUIREMENTS.md` → `COMMERCIAL_MODEL.md` → `planning/15-NEXT-WORK-QUEUE.md`.
- **Per-feature definitions:** `docs/product/feature-registry.md` (owner of feature definitions, including per-capability status).
- **Forensic capability truth:** `docs/planning/02-CURRENT-CAPABILITY-MATRIX.md` (owner of verified capability and of the payment-state corrections in its CHANGE NOTES).
- **Spatial/valuation invariants:** `docs/engineering/domains/spatial-and-projections.md`, `docs/engineering/domains/municipal-valuation.md`.
- **Contracts and data:** `docs/API_CONTRACTS.md`, `docs/DATA_MODEL.md`, `docs/GIS_DATA_GOVERNANCE.md`, `docs/TESTING.md`.

---

## 8. Change-method note

This rewrite touched **only** `docs/PRODUCT.md`. No source file and no other document was created, edited, moved or deleted.

Each status above is a claim about the working tree inspected 2026-11-29. `src/App.tsx` line numbers shifted by roughly 16 lines during this inspection pass as other changes landed in the working tree, so all route citations in sections 3-4 were re-verified against the final state; re-verify before quoting any single line number as current.