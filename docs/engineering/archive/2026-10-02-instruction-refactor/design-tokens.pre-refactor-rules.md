<!--
FILE: docs/engineering/archive/2026-10-02-instruction-refactor/design-tokens.pre-refactor-rules.md
PURPOSE: Engineering baseline, checklist, or governance document.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

---
description: Surface-50..900 token contract, valid shade list, and archived dead theme files
paths:
  - "src/index.css"
  - "src/**/*.tsx"
  - "src/components/ui/**"
  - "src/components/map/**"
  - "src/pages/app/**"
---

# Design System and Token Contract

`src/index.css` is the single source of truth: Tailwind CSS v4 `@theme` plus `:root` and
`.dark` CSS variables. Do not create parallel theme or color files.

## Canonical primary

`primary-500` = `#0e98d9` (ocean blue). `indigo-*` is aliased to the same scale. Use
`primary-*` tokens, never raw hex and never `indigo-*`.

## Surfaces

Use `surface-50` through `surface-900` for surfaces and borders. They flip automatically in
dark mode. Never use `white`, `black`, `slate-*`, or `zinc-*`.

`surface-950` is defined in `src/index.css` but is outside the documented usage range. Do not
reach for it.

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

Mount raster basemap tiles underneath vector overlay definitions, ordering by source-array
or JSX order. Never position layers with `beforeId`: during rapid `styledata` resets the
relative index churn flickers or drops the canvas. Keep the hierarchy raster < vector fills
and lines < buffer < selection highlight < draw chrome.

## User-facing warnings

Standardize warning feedback on tailwind-styled toast triggers, or on a visual fallback
card carrying `AlertTriangle` when a toast cannot own the screen. Raw native `alert()`
calls are forbidden: the source tree contains zero real invocations, and `alert()` blocks
the main thread. Use `useToast` for transient errors and `ConfirmDialog` where a decision
is required.