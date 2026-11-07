<!--
FILE: docs/audits/frontend-overhaul/2026-10-18/RESPONSIVE_MATRIX.md
PURPOSE: Documentation under audits/frontend-overhaul/2026-10-18.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# CapeWise Responsive Matrix & Viewport Verification

**Audit Date:** 2026-10-18  
**Run ID:** `2026-10-18-frontend-overhaul`  
**Test Harness:** Playwright (`chromium-map`, headless)  
**Configuration:** `playwright.appmap.config.ts`  

---

## 1. Viewport Coverage Matrix

| Viewport Target | Dimensions (W × H) | Category | Horizontal Overflow | Off-Screen Offender Count | Blocking Elements | Map Canvas Render | Screenshot Evidence |
|---|---|---|---|---|---|---|---|
| **1920px** | 1920 × 1080 | Full HD Desktop | **False** | 0 | 0 | **Pass** | `qa_artifacts/app-map/02-desktop-1920.png` |
| **1440px** | 1440 × 900 | Standard Desktop | **False** | 0 | 0 | **Pass** | `qa_artifacts/app-map/02-laptop-1440.png` |
| **1366px** | 1366 × 768 | WXGA Laptop | **False** | 0 | 0 | **Pass** | `qa_artifacts/app-map/02-laptop-1366.png` |
| **1280px** | 1280 × 720 | 720p Laptop | **False** | 0 | 0 | **Pass** | `qa_artifacts/app-map/02-desktop-1280.png` |
| **1024px** | 1024 × 768 | Tablet Landscape | **False** | 0 | 0 | **Pass** | `qa_artifacts/app-map/02-tablet-1024.png` |
| **768px** | 768 × 1024 | Tablet Portrait | **False** | 0 | 0 | **Pass** | `qa_artifacts/app-map/02-tablet-portrait-768.png` |
| **412px** | 412 × 915 | Large Mobile (Pixel 7 / S20) | **False** | 0 | 0 | **Pass** | `qa_artifacts/app-map/02-mobile-412.png` |
| **390px** | 390 × 844 | Standard Mobile (iPhone 12–15) | **False** | 0 | 0 | **Pass** | `qa_artifacts/app-map/02-mobile-390.png` |
| **360px** | 360 × 800 | Small Android (Galaxy A-series) | **False** | 0 | 0 | **Pass** | `qa_artifacts/app-map/02-mobile-360.png` |

---

## 2. Key Layout Invariants Verified

1. **Map Viewport Clearance:**
   - MapLibre canvas occupies 100% of the active workstation pane (`.maplibregl-canvas-container`).
   - Bottom-right map controls (`.maplibregl-ctrl-bottom-right`) maintain explicit clearance from bottom docked HUD:
     - Desktop: `margin-right: 12px`, `margin-bottom: 8px`
     - Mobile (<=768px): `margin-right: 72px`, `margin-bottom: 72px`
     - Mobile (<=390px): `margin-bottom: 86px`, `margin-right: 12px`

2. **Docked HUD Toolbar Anchoring:**
   - Positioned fixed at `bottom-4` (`bottom-6` on sm), centered horizontally via `left-1/2 -translate-x-1/2`.
   - Z-index set to `z-dock` (`40`), above canvas (`0`) and map controls (`20`), below modal dialogs (`100`).
   - Responsive width: ~253px on mobile (<640px), 397px on desktop (>=640px).

3. **Touch Target Sizing:**
   - All interactive controls maintain minimum 44px height (`min-h-[44px]`) matching WCAG 2.2 AA target size criteria.
   - Map attribution links and info button styled with `min-width: 44px`, `min-height: 44px`.
