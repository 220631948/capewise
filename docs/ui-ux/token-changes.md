<!--
FILE: docs/ui-ux/token-changes.md
PURPOSE: Records design token changes made for the MapPage + components/map UX refactor (U1, Design Tokens).
LAST-VERIFIED: 2026-11-07
CHANGE NOTES: Created to document token family changes in src/index.css.
-->

# Token Changes — Map Redesign (U1)

One line per token family, what changed and why.

- **surface-50–900 (:root)**: surface-300 changed from `#6b7280` (text color) to `#CBD5E1`; surface-400 changed from `#475569` (text color) to `#94A3B8`. These were text/gray values used as surface colors, violating the "no slate/zinc for surfaces" rule. Now proper light-mode surface colors that complement primary-500 (#0e98d9).
- **surface-50–900 (.dark)**: Replaced inconsistent gray values with a proper flip of the light scale — surface-50 is darkest (`#0F172A`), surface-900 is lightest (`#F8FAFC`). Previous dark values had WCAG AA contrast failures (as low as 1.97:1) and an inverted scale that made surface-800/900 nearly white.
- **surface-950**: Removed from `:root` and `.dark`. Per LPD-005, surface-950 exists only inside `.public-editorial` (landing dark editorial shell). Never used in authenticated app surfaces (map is authenticated).
- **primary-500–950**: Unchanged — primary-500 remains `#0e98d9` (ocean blue), the canonical brand blue. Indigo aliases remain mapped to the primary scale.
- **state-success/warning/error/info**: Unchanged — semantic status colors already correct in both light and dark modes.
- **focus-ring**: Unchanged — `#0e98d9` (light) / `#38bdf8` (dark), visible on all surface values.
- **typography**: Unchanged — semantic scale (text-display-xl through text-meta) already defined and aligned to spec.
- **spacing**: Unchanged — workspace-xs through 4xl already defined.
- **radius**: Added — `--radius-sm` through `--radius-full` for consistent border-radius across map UI (panels, buttons, popovers). Previously only arbitrary `rounded-*` classes were used.
- **z-index**: Unchanged — canvas/status/controls/tool-strip/dock/drawer/dialog/modal/toast scale already defined.

No raw hex, indigo-*, slate-*, or zinc-* surface/border values were introduced. No non-standard shades (e.g. surface-150, zinc-850) were added. Fynbos accents (fynbos-green, fynbos-gold) already existed and were not duplicated.
