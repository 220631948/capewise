<!--
/**
 * ============================================================
 * FILE: docs/ui-ux/map-surface-changes.md
 * PURPOSE: Records the U3 map-surface changes from the MapPage /
 *   components/map UI/UX redesign (feat/map-page-visual-redesign).
 *   Companion to docs/ui-ux/token-changes.md (U1) and
 *   docs/ui-ux/ui-primitive-changes.md (U2).
 *
 * RESPONSIBILITIES:
 *   - List each map surface component changed and why
 *   - Record token-compliance fixes (prohibited colors → state-*/surface-*/primary-*)
 *   - Record accessibility and touch-target improvements
 *
 * ARCHITECTURE ROLE:
 *   Documentation only; describes changes already committed to
 *   src/pages/app/map/* and src/components/map/* on branch
 *   feat/map-page-visual-redesign.
 *
 * KEY ELEMENTS:
 *   - MapPage.tsx: prohibited surface colors replaced
 *   - LayerPanel.tsx, DrawToolbar.tsx, RightDetailDrawer.tsx, FilterPanel.tsx
 *   - MapSearchZone.tsx, MapToolsZone.tsx, MapWorkspacePanels.tsx
 *   - PropertyStreetViewFrame.tsx
 *
 * DEPENDENCIES:
 *   - AGENTS.md token contract (src/index.css single source)
 *   - DESIGN.md / docs/DESIGN_SYSTEM.md (responsive map workspace contract)
 *
 * DATA FLOW:
 *   Input: none (documentation)
 *   Output: change record for the map surface redesign
 *
 * CHANGE NOTES:
 *   - Created to close docs-writer gap: map-surface changes previously only
 *     recorded transitively in docs/planning/2026-11-07-map-workspace-redesign-execution.md
 *
 * AI AGENT NOTES:
 *   - This file describes committed work; it does not authorize new changes.
 *   - See AGENTS.md §7 (design tokens) and §9.M (10 core UI states).
 * ============================================================
 */
-->

# Map Surface Changes (U3)

Records the `src/pages/app/map/*` + `src/components/map/*` UI/UX changes from the MapPage redesign on branch `feat/map-page-visual-redesign`.

## Changes by component

| Component | Change | Why |
|---|---|---|
| `MapPage.tsx` | Replaced prohibited surface colors (`bg-red`, `bg-rose`, `bg-amber`, `bg-emerald`, `text-red`, `text-rose`, `text-amber`, `text-emerald`) with `state-error`/`state-warning`/`state-success`/`surface-*`/`primary-*` tokens | LPD-005 + AGENTS.md token contract; raw accent colors not sanctioned in authenticated app surfaces |
| `LayerPanel.tsx` | `text-white` on dark `surface-900` basemap labels → `text-surface-100 dark:text-surface-900`; `bg-purple-500` 3D toggle → `bg-primary-500` | Contrast + token compliance |
| `DrawToolbar.tsx` | Tooltips `bg-surface-900 text-white` → `bg-surface-800 text-surface-100 dark:text-surface-900`; `shadow-rgb` → `shadow-xl`; `bg-violet-600 text-white` → `bg-primary-600 text-white` | Readability + token compliance |
| `RightDetailDrawer.tsx` | `bg-emerald-600` dossier CTA → `bg-primary-600`; `text-purple-600` icons → `text-primary-600`; error-boundary `bg-amber-500/10` → `bg-state-warning/10` | Token compliance |
| `FilterPanel.tsx` | AI error `text-red-600` → `text-state-error` | Token compliance + consistent error semantics |
| `MapSearchZone.tsx` | Exit-tool button `min-[36px]` → `min-[44px]` touch target | WCAG AA touch-target parity (mobile) |
| `MapToolsZone.tsx` | Similar-parcels HUD `border-amber-500/50` → `border-primary-500/50` | Token compliance |
| `PropertyStreetViewFrame.tsx` | `bg-emerald-50/950` → `bg-state-success/10/15`; `text-white` → `text-surface-50` on primary button; `min-h/w-[44px]` on Hide Frontage button; `tabular-nums` coordinates | Token compliance + touch target + numeric formatting |

## Scope notes

- No GIS vector-layer paint expressions or map style paint colors were changed (out of scope per AGENTS.md §3 — those are data viz, not UI chrome).
- No changes to `src/index.css` (owned by U1 tokens) or `src/components/ui/*` / `src/layouts/*` (owned by U2 shared primitives).
- No governance markers (`AGENTS.md §N`, `Spec §N`) appear in user-reachable output.
- Verification: `tsc --noEmit` 0 errors; `eslint "src/pages/app/map/" "src/components/map/" --quiet` 0 errors.
