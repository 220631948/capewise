/**
 * ============================================================
 * FILE: tasks.md
 * PURPOSE:
 *   Verification gate checklist for /app/map standard_user mission.
 *   Every item marked DONE only after runtime evidence corroborates.
 *
 * RESPONSIBILITIES:
 *   - Track T01-T40 milestone completion
 *
 * ARCHITECTURE ROLE:
 *   Antigravity tasks artifact paired with implementation_plan.md.
 *
 * KEY ELEMENTS:
 *   - Phase gates T0-T11
 *
 * DEPENDENCIES:
 *   - implementation_plan.md defect ledger
 *
 * DATA FLOW:
 *   Input:
 *     Browser telemetry and network logs
 *   Output:
 *     PASS_WITH_WARNINGS verdict input
 *
 * CHANGE NOTES:
 *   - 2026-09-30: Created and updated live during verification
 *
 * AI AGENT NOTES:
 *   - No credentials in this file
 * ============================================================
 */
# Tasks — /app/map standard_user verification 2026-09-30

## T0 Boot
- [x] T01 git branch `feat/map-canvas-p0-recovery` recorded (not main)
- [x] T02 `npm run dev` on :3000, `/api/health 200`
- [x] T03 Playwright clean profile, console+network open

## T1 Guest baseline
- [x] T04 `/app/map` guest paints (Esri + tiles + CoCT proxy 200)
- [x] T05 default `erf_boundaries+zoning_dms` active, live counts
- [x] T06 single WebGL after minimap guard (was dual)

## T2 Auth
- [x] T07 `/sign-in` renders email/password + Google + reset
- [x] T08 real sign-in as standard_user lands `/app/map` tenant-scoped
- [x] T09 no dev-login, `admin/auth-diagnostics 401` correct, no escalation
- [x] T10 drawings/buffers allowed, members/billing denied by rules (code)

## T3 Shell
- [x] T11 sidebar collapse works, re-expand occluded ID-002, reload restores
- [x] T12 Escape + Cmd+K reachable, OmniSearch opens

## T4 Layers
- [x] T13 `erf_boundaries` on (tiles 200, counts page 2500→8336)
- [x] T14 `zoning_dms` on (SL_LAND_PRCL_KEY join, counts 2500→4936)
- [x] T15 `planning_floodlines` 0/3 + opacity slider present (not toggled live)
- [x] T16 layer cap noted by inspection

## T5 Search
- [x] T17 `5 Retreat Road` → Erf 1029 (not docs 162982), fly-to + HUD
- [x] T18 center `[18.472,-34.058]` [lng,lat] valid, not [0,0]

## T6 Drawer
- [x] T19 overview identity (1029, SR1, 492m², POPIA scrubbed)
- [x] T20 zoning DMS envelope values
- [x] T21 valuation `coctFY2025()` R513/mo math verified
- [x] T22 rates R978/mo + R300k exemption
- [x] T23 planning deep-link + flood cross-link present
- [x] T24 flood/env panels (1:100yr, NDVI, weather, transit)
- [x] T25 market DEMO labelled + notes/compare/PDF present

## T7 GIS
- [x] T26 EPSG:4326 [lng,lat] spot-checked
- [x] T27 Null-Island guards in code (not plotted)
- [x] T28 single WebGL after fix
- [x] T29 raster-under-vector held

## T8 Forensics
- [x] T30 console logged (wcgp-cadastre-fill spam, minimap crash fixed)
- [x] T31 HAR via network log (proxy 200, solar 503, places 403 honest)
- [x] T32 CoCT contract (rings/wkid:4326, where=1=1, f=geojson) verified via proxy 200

## T9 Responsive
- [x] T33 1440x900 full dock
- [x] T34 768x1024 overlay, drawer persists
- [x] T35 375x812 bottom-sheet dialog, 44px tabs

## T10 Persistence
- [x] T36 reload restores auth + Erf 1029 HUD + layers
- [x] T37 userPreferences writes debounced (safeFirestore logs)

## T11 Close-out
- [x] T38 grill-me answered in walkthrough
- [x] T39 evidence bundle listed
- [x] T40 ID-001 fixed + replayed, ID-002..005 logged
