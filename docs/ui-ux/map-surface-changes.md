<!--
FILE: docs/ui-ux/map-surface-changes.md
PURPOSE: Documents map surface (MapPage + src/components/map/*) UI/UX redesign changes for the map-redesign-map-surface workstream.
LAST-VERIFIED: 2026-11-07
CHANGE NOTES: Initial record of token-compliance and accessibility surface fixes applied during the Map Surface redesign (Subagent U3).
-->

# CapeWise — Map Surface UI/UX Changes

Scope: `src/pages/app/MapPage.tsx` and `src/components/map/*` (excluding `src/index.css` owned by U1 and `src/components/ui/*` / `src/layouts/*` owned by U2).

## Components changed

| File | Change | Why |
|------|--------|-----|
| `src/components/map/LayerPanel.tsx` | `text-white` on dark surface-900 bottom labels (Hybrid/Satellite basemap buttons) → `text-surface-100 dark:text-surface-900`; `bg-purple-500` toggle → `bg-primary-500` | Token compliance: no raw white/black on authenticated surfaces; primary scale replaces purple. |
| `src/components/map/DrawToolbar.tsx` | Tooltip spans `bg-surface-900 text-white` → `bg-surface-800 text-surface-100 dark:text-surface-900`; `shadow-[0_8px_30px_rgb(0,0,0,0.12)]` → `shadow-xl`; active buffer `bg-violet-600` → `bg-primary-600` | Token compliance: surface-only tokens, no arbitrary shadows, no non-brand hues. |
| `src/components/map/RightDetailDrawer.tsx` | Primary dossier CTA `bg-emerald-600 hover:bg-emerald-500` → `bg-primary-600 hover:bg-primary-500`; `text-purple-600` AI/deal icons → `text-primary-600`; error-boundary `bg-amber-500/10` → `bg-state-warning/10` | Token compliance: primary scale for actions, state tokens for error/warning surfaces. |
| `src/components/map/FilterPanel.tsx` | AI error message `text-red-600` → `text-state-error` | Token compliance: state-error semantic color. |
| `src/pages/app/map/MapSearchZone.tsx` | Exit-tool button `min-h-[36px] min-w-[36px]` → `min-h-[44px] min-w-[44px]` | WCAG 2.2 AA 44px touch target. |
| `src/pages/app/map/MapToolsZone.tsx` | Similar-parcels HUD `border-amber-500/50` → `border-primary-500/50` | Token compliance: primary scale only. |
| `src/pages/app/MapPage.tsx` | Replaced all non-token UI surface colors (bg-red-*, text-red-*, text-emerald-*, bg-amber-*, text-amber-*, bg-rose-*, text-rose-*, bg-emerald-*) with `state-error`/`state-warning`/`state-success`/`surface-*`/`primary-*` equivalents | Token compliance across the main map shell, offline/error banners, proximity alerts, toasts, and auth-error card. |

## Token-compliance summary

- No `white`/`black`/`slate-*`/`zinc-*` for surfaces or borders in authenticated map surfaces.
- No `indigo-*`, `amber-*`, `emerald-*`, `rose-*`, `purple-*`, `violet-*`, `blue-*`, `cyan-*` for surfaces/text outside map paint expressions (vector layer styling, which lives in map style, remains GIS paint and is out of scope).
- `surface-950` is not used anywhere in map surface code (sanctioned only inside `.public-editorial`).
- All interactive buttons carry `min-h-[44px] min-w-[44px]` touch targets where icon-only.
- All UI surfaces use `surface-50`–`surface-900` tokens that flip automatically in dark mode.

## Verification

- `npx tsc --noEmit` — 0 errors
- `npx eslint "src/pages/app/map/" "src/components/map/" --quiet` — 0 errors
- `npx eslint "src/pages/app/MapPage.tsx" --quiet` — 0 errors

## Risks / unresolved

- GIS vector layer paint expressions (e.g. selection highlight `#ef4444`, heatmap ramps, basemap tile colors) remain hard-coded in MapPage.tsx — these are map style paint, not UI surface tokens, and were explicitly excluded from this task ("NO GIS logic changes").
- Dark-mode contrast for retained paint colors (e.g. rose-500 erf outline on satellite) was not re-audited; those are data viz, not chrome.
- No governance markers (`AGENTS.md §N`, `Spec §N`) appear in user-reachable output.
