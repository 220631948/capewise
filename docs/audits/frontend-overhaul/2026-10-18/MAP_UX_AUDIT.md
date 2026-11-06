<!--
FILE: docs/audits/frontend-overhaul/2026-10-18/MAP_UX_AUDIT.md
PURPOSE: Documentation under audits/frontend-overhaul/2026-10-18.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# CapeWise Map Workstation UX & Accessibility Audit

**Audit Date:** 2026-10-18  
**Run ID:** `2026-10-18-frontend-overhaul`  
**Target:** `/app/map` (Workstation, Layers, Docked HUD, Toolbars, Control Stack)  

---

## 1. Map Layout & Stacking Architecture

The Map workstation follows a strictly defined spatial stacking hierarchy in `src/index.css`:

```css
--z-canvas: 0;       /* WebGL canvas & vector tile rendering */
--z-status: 10;      /* Connection badges, coordinate readouts */
--z-controls: 20;    /* MapLibre navigation, pitch, scale controls */
--z-tool-strip: 30;  /* Layer panel trigger, secondary overlays */
--z-dock: 40;        /* Docked HUD toolbar, primary tool triggers */
--z-drawer: 50;      /* Slide-out layer catalog, property inspector */
--z-modal: 100;      /* Confirmation dialogs, export overlays */
--z-toast: 200;      /* Realtime notifications, error banners */
```

### Stacking & Clearance Findings
1. **Control Collisions:** Previous builds suffered from the bottom-docked toolbar colliding with MapLibre's attribution and zoom controls on narrow mobile screens. With CSS media-query offsets (`margin-bottom: 86px` on `<=390px`), bottom-right controls now stay completely clear of the docked HUD.
2. **Layer Panel Overlap:** The left layer management drawer slides over the canvas at `z-drawer` (50), while maintaining keyboard focus trap and backdrop dismissal.
3. **Modal Precedence:** Modals and dialogs (`ConfirmDialog`, export overlays) render with `z-modal` (100) or via Radix portals, preventing WebGL canvas z-fighting.

---

## 2. Accessibility Audit Results (axe-core)

Audited via `@axe-core/playwright` across desktop (`1440 × 900`) and mobile (`390 × 844`):

- **Total Violations:** `0`
- **Violation Nodes:** `0`
- **Passes:** `25` (desktop), `21` (mobile)
- **Key Checks Verified:**
  - `button-name`: All map control buttons, icon triggers, and toolbar items have accessible names via `aria-label` or visible text.
  - `color-contrast`: Foreground text and icons against `surface-*` backgrounds meet or exceed WCAG 2.2 AA ratios (4.5:1 normal text, 3:1 graphical objects).
  - `target-size`: Interactive controls meet the 44×44px minimum touch target requirement.
  - `aria-allowed-attr` & `aria-roles`: ARIA attributes (`aria-pressed`, `aria-haspopup`, `aria-expanded`) conform to W3C specifications.

---

## 3. Performance & Core Web Vitals

Captured via automated CDP & Navigation Timing:

- **Cumulative Layout Shift (CLS):** `0.0016` (Target: <0.1, Excellent)
- **First Contentful Paint (FCP):** `384 ms`
- **Time to First Byte (TTFB):** `4 ms`
- **Total Transfer Size:** `1.43 MB`
- **Console Errors:** `0`
- **Long Tasks during idle:** 11 tasks (peak 825ms during initial tile vector decoding; 0 during user interaction)
