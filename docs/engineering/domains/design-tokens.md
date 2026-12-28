<!--
FILE: docs/engineering/domains/design-tokens.md
PURPOSE: Canonical Tailwind v4 token contract - surface range, valid shades, semantic status
  colors, map layer ordering, and archived theme files (AGENTS.md §7 detail layer).
CANONICAL-FOR: src/index.css, src/**/*.tsx, src/components/ui/**, src/components/map/**,
  src/pages/app/**
LAST-VERIFIED: 2026-12-27
CHANGE NOTES:
  - 2026-12-27: updated Map layer ordering to permit `beforeId` exclusively for the four permanent slot anchor IDs (`capewise-slot-raster`, `capewise-slot-overlay`, `capewise-slot-buffer`, `capewise-slot-selection`) while continuing to forbid sibling data-layer `beforeId` chains
  - 2026-12-27: documented unlocked variable font weight axes (Inter 100 900, JetBrains Mono 400 800) and 10px text-caption compact typography floor.
  - 2026-10-02: promoted from .claude/rules/design-tokens.md during instruction-system refactor; fact corrections applied
-->

# Design System and Token Contract

`src/index.css` is the single source of truth: Tailwind CSS v4 `@theme` plus `:root` and
`.dark` CSS variables. Do not create parallel theme or color files.

## Typography and Variable Fonts

- Self-hosted variable fonts in `public/assets/fonts/` declare their full native OpenType `wght`
  axes in `src/index.css`: `Inter` (`100 900`), `Space Grotesk` (`300 700`), and `JetBrains Mono`
  (`400 800`) so bold monospace readouts never trigger browser faux-bolding.
- Prefer semantic `@theme` typography utilities (`text-display-xl/lg/md`, `text-h1/h2/h3`,
  `text-body`, `text-small`, `text-meta`, `text-caption`).
- `text-caption` (`0.625rem` / `10px`) is the minimum compact floor for dense GIS badges,
  keyboard hints, and metadata captions. Sub-10px arbitrary `text-[...px]` utilities are forbidden
  in non-exempt source files and enforced by `npm run ui:tokens`.

## Canonical primary

`primary-500` = `#0e98d9` (ocean blue). `indigo-*` is aliased to the same scale. Use
`primary-*` tokens, never raw hex and never `indigo-*`.

## Surfaces

Use `surface-50` through `surface-900` for surfaces and borders. They flip automatically in
dark mode. Never use `white`, `black`, `slate-*`, or `zinc-*`.

`surface-950` is defined in `src/index.css` but is **not sanctioned for surface use** - it is
outside the documented 50–900 range. Do not reach for it.

## Semantic status

`state-success`, `state-warning`, `state-error`, `state-info`, and `focus-ring`. These are
CSS variables defined in `:root` and overridden in `.dark`.

## Valid shades only

`50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950`

Anything else silently no-ops. `surface-150` and `zinc-850` do not exist; using them
yields an element with no styling at all rather than a compile error, which makes the
mistake expensive to find.

## Botanical accents

`fynbos-green` and `fynbos-gold` are the two named accents.

## Archived files

`src/theme/colors.ts` and `src/theme/capeTownPalette.ts` were dead code and were removed
on 2026-08-04. Do not restore them.

## Map layer ordering

Mount raster basemap tiles underneath vector overlay definitions, keeping both static JSX
order and dynamic layer inserts aligned to the canonical hierarchy: raster < vector fills
and lines < buffer < selection highlight < draw chrome. Position layers with `beforeId`
**only** against the four permanent invisible GeoJSON slot anchor IDs (`capewise-slot-raster`,
`capewise-slot-overlay`, `capewise-slot-buffer`, `capewise-slot-selection`), guarded by
checking that the target anchor exists on the active MapLibre style. Sibling data-layer
`beforeId` chains remain forbidden: during rapid `styledata` resets, chaining layers against
volatile sibling data-layer IDs causes relative index churn, flicker, or missing-layer errors.

## User-facing warnings

Standardize warning feedback on tailwind-styled toast triggers, or on a visual fallback
card carrying `AlertTriangle` when a toast cannot own the screen. Raw native `alert()`
calls are forbidden: the source tree contains zero real invocations, and `alert()` blocks
the main thread. Use `useToast` for transient errors and `ConfirmDialog` where a decision
is required.
