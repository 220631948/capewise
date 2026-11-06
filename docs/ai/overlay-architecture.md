<!--
FILE: docs/ai/overlay-architecture.md
PURPOSE: AI / Gemini integration report, plan, or capability matrix.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# CapeWise Canonical Overlay Architecture Specification

- **Document ID**: CW-ARCH-OVERLAY-001
- **Status**: Production Authoritative
- **Version**: 2.1.0
- **Last Verified**: 2026-10-08

## 1. Overview & Architectural Problem
In high-density WebGIS environments, multiple UI surfaces compete for screen space:
1. Floating navigational and base-map controls
2. Docked toolbars and HUD panels
3. Slide-out detail drawers (parcel information, zoning, valuation)
4. Fullscreen or centered modals (cadastre data tables, open data explorer, export)
5. Floating search palettes and autocomplete popups
6. Contextual map tooltips and hover inspect cards

Historical regressions caused overlay collisions, z-index inflation, and floating controls obscuring critical parcel geometry or navigation controls. This architecture establishes a strict **deterministic state machine**, **z-layer contract**, and **collision dismissal policy**.

---

## 2. Canonical State Machine

```
              ┌──────────────┐
              │    CLOSED    │◄─────────────────┐
              └──────┬───────┘                  │
                     │ User action / Event      │
                     ▼                          │
              ┌──────────────┐                  │
              │   OPENING    │ (transition)     │
              └──────┬───────┘                  │
                     │ Animation complete       │
                     ▼                          │
              ┌──────────────┐                  │ Dismiss / Close
       ┌─────►│     OPEN     ├──────────┐       │
       │      └──────┬───────┘          │       │
       │             │ Focus / Select   │       │
       │             ▼                  ▼       │
       │      ┌──────────────┐   ┌────────────┐ │
       └──────┤   FOCUSED    │   │ MINIMIZED  │ │
       Blur   └──────┬───────┘   └──────┬─────┘ │
                     │                  │       │
                     └─────────┬────────┘       │
                               │                │
                               ▼                │
                        ┌──────────────┐        │
                        │   CLOSING    ├────────┘
                        └──────────────┘
```

### Lifecycle States
- **CLOSED**: Overlay unmounted or hidden via `aria-hidden="true"` and `pointer-events-none`.
- **OPENING**: Entrance transition (slide, fade-in, scale). Interaction locked during 150ms animation.
- **OPEN**: Rendered and interactive. Focus managed per accessibility standards.
- **FOCUSED**: Active user input target. Receives keyboard capture / escape trapping if modal.
- **MINIMIZED**: Collapsed docked state (e.g. HUD toolbar docked to bottom edge, bottom sheet docked at 64px peek).
- **CLOSING**: Exit transition (slide-out, fade-out). Resources cleaned up on finish.

---

## 3. Strict Z-Layer Hierarchy

Arbitrary `z-[9999]` or ad-hoc Tailwind utility z-indexes are prohibited. All overlays must draw from the global design token contract:

| Priority | Layer Type | Tailwind Class | CSS `z-index` | Examples | Collision Behavior |
| :---: | :--- | :--- | :---: | :--- | :--- |
| **L7** | **System Notifications** | `z-notification` | `90` | Toast notifications, offline banner | Always topmost |
| **L6** | **Modal Dialogs** | `z-modal` | `80` | Cadastre Table, Data Export, OpenData Explorer | Focus trapped, backdrop blur, dismisses L5-L1 popovers |
| **L5** | **Command Palette** | `z-palette` | `70` | Quick ERF search, Global search autocomplete | Focus trapped, closes on outside click or ESC |
| **L4** | **Right / Left Drawers** | `z-drawer` | `60` | RightDetailDrawer (Valuation, Zoning, AVM, Planning) | Slides over map, docks HUD margin |
| **L3** | **Analysis & Floating Tools** | `z-tool` | `50` | Buffer tool, Measurement HUD, Massing simulator | Stays within map viewport, docks on drawer open |
| **L2** | **Docked HUD & Navigation** | `z-hud` | `40` | DockedHUDToolbar, Zoom/Pitch controls, Compass | Fixed dock, never obscures center viewport |
| **L1** | **Map Popups & Tooltips** | `z-tooltip` | `30` | Hover inspection, Erf number badge | Transient, dismissed on map pan/zoom |
| **L0** | **Map Canvas & WebGL** | `z-canvas` | `0` | MapLibre GL canvas, deck.gl layers, 3D tiles | Basemap and vector layers |

---

## 4. Deterministic Precedence & Collision Rules

```text
Modal (L6)
  > Command Palette (L5)
    > Right Detail Drawer (L4)
      > Analysis Tool Panels (L3)
        > Docked HUD Toolbar (L2)
          > Map Controls (L2)
            > Map Popups (L1)
```

### Invariant Rules
1. **Single Drawer Invariant**: Only one full detail drawer may be active at any time. Opening the Rezoning Wizard or Planning drawer cleanly minimizes or closes the Property Summary drawer.
2. **Drawer-to-HUD Docking Rule**: When `RightDetailDrawer` opens (width 420px–480px on desktop), `DockedHUDToolbar` dynamically shifts its right margin by `calc(var(--drawer-width) + 16px)` to prevent any overlap.
3. **Mobile Viewport Separation**: On viewports `< 1024px`, `RightDetailDrawer` transforms into a bottom sheet:
   - Default state: Closed or peek at 48px.
   - Half sheet: 45vh.
   - Full sheet: 88vh with top drag handle.
   - While bottom sheet is expanded (> 50vh), the HUD toolbar auto-minimizes to avoid touch target conflicts.
4. **Escape Key Protocol**:
   - `ESC` while Modal is open: Closes Modal.
   - `ESC` while Search Autocomplete is open: Closes Autocomplete, retains search string.
   - `ESC` while Drawer is open: Closes Drawer, restores full map focus.
   - `ESC` while Drawing/Measuring: Cancels active measurement or polygon drawing.

---

## 5. Verified Implementation Files

- **Docked HUD Toolbar**: `src/components/map/DockedHUDToolbar.tsx`
- **Right Detail Drawer**: `src/components/layout/RightDetailDrawer.tsx`
- **Map Page Layout & Orchestration**: `src/pages/app/MapPage.tsx`
- **Command Palette & Omnisearch**: `src/components/search/SG26Autocomplete.tsx`
- **Site Measurement HUD**: `src/components/map/SiteMeasurementHUD.tsx`
- **Cadastre Data Table Modal**: `src/components/cadastre/CadastreDataTableModal.tsx`
