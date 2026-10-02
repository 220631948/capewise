/**
 * ============================================================
 * FILE: implementation_plan.md
 * PURPOSE:
 *   Live browser verification plan for CapeWise /app/map as
 *   standard_user with statutory cadastre audit. Tracks boot,
 *   auth, sidebar, layers, search, drawer, GIS, forensics,
 *   responsive, persistence, grill-me and fix replay.
 *
 * RESPONSIBILITIES:
 *   - Record verification targets and evidence locations
 *   - Link runtime truth to source contracts
 *
 * ARCHITECTURE ROLE:
 *   Antigravity session artifact for /plan /boost /browser mission.
 *
 * KEY ELEMENTS:
 *   - Phase checklist T01-T40
 *   - Defect ledger ID-001 to ID-005
 *
 * DEPENDENCIES:
 *   - AGENTS.md spatial invariants and FILE header policy
 *   - src/services/SpatialComputationService.ts coctFY2025()
 *
 * DATA FLOW:
 *   Input:
 *     Live browser telemetry and source inspection
 *   Output:
 *     tasks.md statuses and walkthrough.md verdict
 *
 * CHANGE NOTES:
 *   - 2026-09-30: Created during autonomous map verification mission
 *   - 2026-09-30: ID-001 minimap crash fixed via isOpen=false guard
 *
 * AI AGENT NOTES:
 *   - Never echo credentials into artifacts
 *   - Runtime truth outranks docs per Truth Order
 * ============================================================
 */
# CapeWise /app/map Live Verification — Implementation Plan

**Branch:** `feat/map-canvas-p0-recovery` | **Runtime:** `http://127.0.0.1:3000` | **Role:** `standard_user (tenant_companya)` | **Date:** 2026-09-30

## Phase 1 — Boot
- `npm run dev` (`tsx server.ts`) already live, port 3000, `/api/health 200`
- Guest `/app/map` renders (Decision D-01 public-first), then real `/sign-in` as `user@companya.com`

## Phase 2 — Auth
- SignInPage has NO dev-login fallback (removed 2026-09-27). Real Firebase `capewise-fd-dev` only.
- Verified: `Standard User (user@companya.com)`, `Company A ID: tenant_companya`, UID `JknQAR4KwQat2hHELdVoMrUs6rk2` via safeFirestore logs
- Negative: `/api/admin/auth-diagnostics 401` for standard_user (correct), no `/api/auth/dev-login` (disabled, ALLOW_DEV_LOGIN unset)

## Phase 3 — Baseline
- MapLibre canvas mounted, Esri World Imagery 200, `/api/tiles/properties 200`, `/api/proxy CoCT Property+Zoning 200`
- LayerPanel live counts: parcels 2500/2500 up to 500/8336 paged, zoning 2500/2500
- Single WebGL after minimap fix (was dual-WebGL crash)

## Phase 4 — Sidebar
- Collapse to icon rail works, map does not collapse to 0, counts keep paging
- Defect ID-002: Expand button occluded by LayerPanel (pointer-events intercept) — reload restores

## Phase 5 — Search
- OmniSearch `5 Retreat Road, Cafda Village` → 1 hit: Erf 1029 (NOT docs Erf 162982 — runtime truth wins)
- Badges: Verified SG, SR1, Cafda Village Retreat, SG `C0160000000010290000000000`, Low-Lying, R1.4M
- `/api/search?q=...&tenantId=tenant_companya 200`, `nbHits:1`, `_geoloc lat -34.058 lng 18.472`

## Phase 6 — Drawer dossier (ERF 1029)
- 12 tabs, Overview + Provenance + Market&Valuation inspected
- Identity: `5 Retreat Road`, `1029 / wcgp-1029`, SR1, `[18.47200,-34.05800]` EPSG:4326 [lng,lat] correct, POPIA scrubbed
- Valuation: Municipal R1,450,000, Monthly R513/mo via `coctFY2025()` (1,150,000*0.0063/12*85%), Utilities R978/mo (513+120+190+155), R300k rebate, Band B 15%
- AVM comparables DEMO deterministic (demo-comp-1..5), labelled DEMO, High 93/100 with proxy warnings — honest
- Planning: Height 10m, FAR 1.0, GFA 1500m², Coverage 50%, Setbacks 3.5/1.5/3m
- Flood: Cape Flats 1:100yr advisory + Inspect Flood Overlay cross-link
- Provenance: 8 sources, ODP PENDING (honest), Record wcgp-1029, Point point-overview, licences shown
- Extent inconsistency: API 380 vs Overview 492 vs Valuation 500 m² — ID-003

## Phase 7 — GIS
- EPSG:4326 [lng,lat] holds, range valid, Null-Island not hit, raster under vector, resize ok

## Phase 8 — Forensics
- Console: `wcgp-cadastre-fill` TypeError spam (vector tile spec v1) + `overview-viewport-fill` crash (fixed)
- Network: CoCT proxy 200, tiles 200, Esri 200, Firestore 200, `/api/maps/solar 503`, `/api/maps/placesNearby 403` (degraded honest), `/api/context/property-dossier ABORTED` during crash

## Defects
- ID-001 CRITICAL FIXED: OverviewMiniMap dual-WebGL crash on parcel select → `isOpen=false` default
- ID-002 HIGH OPEN: Sidebar expand occluded
- ID-003 MEDIUM OPEN: Extent 380/492/500 mismatch
- ID-004 MEDIUM OPEN: `wcgp-cadastre-fill` v1 spec errors
- ID-005 LOW OPEN: `placesNearby 403`, `solar 503` degraded (expected without keys)
