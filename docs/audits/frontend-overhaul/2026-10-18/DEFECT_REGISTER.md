<!--
FILE: docs/audits/frontend-overhaul/2026-10-18/DEFECT_REGISTER.md
PURPOSE: Documentation under audits/frontend-overhaul/2026-10-18.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# CapeWise Frontend Overhaul Defect Register

**Audit Date:** 2026-10-18  
**Run ID:** `2026-10-18-frontend-overhaul`  
**Surface:** Map Page (`/app/map`), Docked HUD Toolbar, App Shell Layout, Responsive Viewports  

---

## Defect Inventory & Status

| Defect ID | Severity | Category | Component | Affected Viewports | Status | Verified Evidence |
|---|---|---|---|---|---|---|
| **CW-DEF-001** | P1 (High) | Responsive Layout & Stacking | `DockedHUDToolbar.tsx` | Mobile (320px – 390px) | **VERIFIED_FIXED** | Playwright `02-responsive.json` (360px & 390px 0 overflow), `qa_artifacts/app-map/02-mobile-360.png` |
| **CW-DEF-002** | P2 (Medium) | Accessibility & Hit-Targets | `DockedHUDToolbar.tsx` (Chevron triggers) | Mobile (<640px) | **VERIFIED_FIXED** | axe-core `03-axe.json` (0 violations), unified touch target `min-h-[44px]` |
| **CW-DEF-003** | P2 (Medium) | Redundant Controls & Visual Noise | `DockedHUDToolbar.tsx` (3D toggle duplicate) | Mobile (<640px) | **VERIFIED_FIXED** | Hidden `sm:flex`, permanently accessible via bottom-right `UnifiedMapControlStack` |
| **CW-DEF-004** | P2 (Medium) | Test Harness Authentication Collision | `e2e-verification/helpers/auth.ts` | All E2E runs | **VERIFIED_FIXED** | Real UI sign-in via Playwright, port collision avoidance via `APP_MAP_BASE_URL` |
| **CW-DEF-005** | P3 (Low) | Ultrawide / Fold Edge Margin Budget | `DockedHUDToolbar.tsx` | Sub-320px (280px Fold outer) | **DEFERRED** | Documented edge case; 280px screens have 27px margin budget |

---

## Detailed Defect Records

### CW-DEF-001: Mobile Viewport Docked HUD Toolbar Horizontal Overflow
- **Title:** Docked HUD toolbar overflows screen bounds on narrow mobile devices (<390px).
- **Category:** Layout / Responsive.
- **Severity:** P1 (High).
- **Affected Route:** `/app/map`.
- **Affected Component:** `src/components/map/DockedHUDToolbar.tsx`.
- **Root Cause:** Fixed padding (`px-3`), gaps (`gap-1.5`), dual split buttons with distinct trigger elements, and uncompressed buttons produced a fixed 397px width, causing a 49px overflow and off-screen clipping on 360px Android devices.
- **Remediation:** 
  1. Responsive horizontal padding (`px-2 sm:px-3`) and gap (`gap-1 sm:gap-1.5`).
  2. Mobile button width compression (`min-w-[36px] sm:min-w-[44px]`) while strictly maintaining `min-h-[44px]` WCAG touch target height.
  3. Total toolbar footprint reduced to ~253px on mobile viewports.
- **Verification:** Playwright responsive matrix test (`02-responsive.json`) confirmed `horizontalOverflow: false`, `offenders: []`, `blockingCount: 0` across 360px, 390px, 412px, 768px, 1024px, 1280px, 1366px, 1440px, and 1920px.

---

### CW-DEF-002: Sub-44px Touch Targets on Split Secondary Menus
- **Title:** Separate chevron dropdown triggers on mobile created narrow hit targets below recommended guidelines.
- **Category:** Accessibility / Usability.
- **Severity:** P2 (Medium).
- **Affected Route:** `/app/map`.
- **Affected Component:** `src/components/map/DockedHUDToolbar.tsx`.
- **Root Cause:** Separate `<button className="px-1.5 py-2">` chevron buttons adjacent to the primary tool action had narrow hit targets on touch screens.
- **Remediation:**
  1. On mobile viewports (`<sm`), the chevron trigger is embedded directly inside the primary tool button (`Select` and `Draw`), toggling the mode menu when the tool is active.
  2. The separate chevron button is restricted to desktop viewports (`hidden sm:inline-flex`).
- **Verification:** axe-core accessibility audit returned 0 violation nodes on both `desktop-1440` and `mobile-390`.

---

### CW-DEF-003: Redundant 3D Massing Toggle on Mobile
- **Title:** Duplicate 3D toggle button occupying precious mobile toolbar width.
- **Category:** UI / Visual Density.
- **Severity:** P2 (Medium).
- **Affected Route:** `/app/map`.
- **Affected Component:** `src/components/map/DockedHUDToolbar.tsx`.
- **Root Cause:** The docked HUD toolbar featured a 3D massing toggle that duplicated the persistent 2D/3D toggle button in the bottom-right `UnifiedMapControlStack`.
- **Remediation:** Applied `hidden sm:flex` to the 3D toggle in `DockedHUDToolbar.tsx`, freeing 44px of horizontal space on mobile while retaining full 3D toggle capability via `UnifiedMapControlStack`.
- **Verification:** Visual regression check confirmed 3D toggle remains accessible via `UnifiedMapControlStack` across all mobile viewports.
