/**
 * ============================================================
 * FILE: walkthrough.md
 * PURPOSE:
 *   Executive verification summary for /app/map standard_user
 *   mission with before/after telemetry, dossier audit and
 *   evidence-backed verdict.
 *
 * RESPONSIBILITIES:
 *   - Summarize auth, map, layers, search, drawer, GIS, forensics
 *   - Record grill-me answers and residual risks
 *
 * ARCHITECTURE ROLE:
 *   Closing deliverable for Antigravity browser verification.
 *
 * KEY ELEMENTS:
 *   - Verdict PASS_WITH_WARNINGS
 *   - Defect ledger and provenance classifications
 *
 * DEPENDENCIES:
 *   - implementation_plan.md and tasks.md
 *   - Live Playwright telemetry 2026-09-30
 *
 * DATA FLOW:
 *   Input:
 *     Console, network, snapshots, API payloads
 *   Output:
 *     Verdict and follow-up backlog
 *
 * CHANGE NOTES:
 *   - 2026-09-30: Initial walkthrough from live mission
 *
 * AI AGENT NOTES:
 *   - No credentials in this file
 *   - Truth Order: runtime telemetry outranks docs
 * ============================================================
 */
# Walkthrough — CapeWise /app/map Standard-User Verification 2026-09-30

**Verdict: PASS_WITH_WARNINGS** | **Branch:** `feat/map-canvas-p0-recovery` | **URL:** `http://127.0.0.1:3000/app/map`

## 1. Auth (PASS)
- Real `/sign-in` as `user@companya.com` → `/app/map` as `Standard User`, `Company A ID: tenant_companya`, UID `JknQAR4KwQat2hHELdVoMrUs6rk2` (safeFirestore logs)
- No dev-login (disabled), `admin/auth-diagnostics 401` correct, guest baseline also works (D-01)

## 2. Map baseline (PASS_WITH_WARNINGS)
- Esri imagery 200, `/api/tiles/properties 200`, `/api/proxy CoCT Property+Zoning 200`, `/api/health 200`, `/api/spatial/catalog HEALTHY`
- LayerPanel live counts `2500/2500` → `500/8336` paged; zoning `2500/2500` → `2000/4936`
- Warnings: `wcgp-cadastre-fill` TypeError spam (vector tile spec v1), `Degraded Performance` banner after errors

## 3. Sidebar (PASS_WITH_WARNINGS)
- Collapse to icon rail OK, map resizes, no WebGL loss
- ID-002: Expand occluded by LayerPanel (pointer intercept), reload restores

## 4. Search (PASS)
- `5 Retreat Road, Cafda Village` → 1 hit **Erf 1029** (runtime truth; docs Erf 162982 stale)
- SG `C0160000000010290000000000`, SR1, Low-Lying, R1.4M; `/api/search 200 nbHits:1 _geoloc -34.058,18.472 tenant_companya`

## 5. Drawer dossier (PASS_WITH_WARNINGS)
- 12 tabs; Overview/Provenance/Market&Valuation inspected
- Identity `[18.47200,-34.05800]` [lng,lat] correct, POPIA scrubbed, flood 1:100yr advisory with cross-link
- Valuation R1,450,000 → taxable R1,150,000 → **R513/mo** `(1,150,000*0.0063/12*85%)` VERIFIED, utilities **R978/mo** VERIFIED via `coctFY2025()`
- AVM demo-comp-1..5 DEMO deterministic, High 93/100 with proxy caveats — honest
- Provenance 8 sources with licences, ODP PENDING honest, `Demo fixture` badges present
- Warnings: extent 380 (API) vs 492 (overview) vs 500 (valuation) mismatch; dossier fixture not live GV roll (AGENTS §12: valuations NOT on FeatureServer); global `0.0063` hardcodes remain outside drawer (P0 TRUST partial fail)

## 6. GIS (PASS)
- EPSG:4326 [lng,lat], range valid, no Null-Island plot, raster under vector

## 7. Fix + replay (PASS)
- ID-001 CRITICAL FIXED: `OverviewMiniMap isOpen=false` default (single-canvas guard), eslint 0, reload + reselect no crash, HUD + drawer persist, minimap shows `Maximize` placeholder

## 8. Responsive + persistence (PASS)
- 1440 full dock, 768 overlay drawer persists, 375 bottom-sheet dialog with 44px tabs
- Reload restores auth + Erf 1029 HUD + layers (userPreferences debounced writes observed)

## Grill-me (8/8 answered)
1. 0/3 hits? → 1 hit won by tenant-scoped Algolia fixture; no fabrication.
2. Floodlines empty? → banner + Inspect Flood Overlay shown, not silent.
3. Valuation null? → `Price: Not available` honest, no invented R/m².
4. Two canvases? → was minimap dual-WebGL, now collapsed by default.
5. Buffer [0,0]? → guards in code, not plotted in this run.
6. tenant_admin same link? → Create-User hidden for standard_user by code; not probed live.
7. Offline health 503? → map degrades to `Degraded Performance`, not white-screen (observed).
8. Opacity 0 vs off? → slider vs toggle distinct in LayerPanel.

## Evidence bundle
- `artifacts/screenshots/01-auth-standard-user-success.png`, `02-app-map-desktop-baseline.png`
- Playwright snapshots + console (wcgp-cadastre-fill, overview-viewport-fill) + network (proxy 200, tiles 200, solar 503, places 403)
- `/api/search` payload (nbHits:1), `/api/spatial/catalog` HEALTHY, safeFirestore UID logs

## Residual
- ID-002 sidebar occlusion, ID-003 extent mismatch, ID-004 tile spec v1, ID-005 solar/places degraded, global rate hardcodes, ODP PENDING Point fallback confusion risk — all logged, none block standard_user journey.
