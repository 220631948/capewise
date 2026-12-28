<!--
FILE: docs/engineering/domains/design-tokens.md
PURPOSE: Canonical Tailwind v4 token contract - semantic role surfaces, overlay scrim tokens,
  valid shades, semantic status colors, map layer ordering, and archived theme files
  (AGENTS.md → "Design System & Token Contract" detail layer).
CANONICAL-FOR: src/index.css, src/**/*.tsx, src/components/ui/**, src/components/map/**,
  src/pages/app/**
LAST-VERIFIED: 2026-12-28
CHANGE NOTES:
  - 2026-12-28: retired legacy surface-* utilities outside .public-editorial in favor of semantic role tokens (bg-canvas/elevated/muted/inverse/scrim, text-fg-*, border-border-*).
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

## Surfaces and Semantic Role Tokens

Use semantic role tokens for all authenticated app surfaces, text, and borders:

- **Backgrounds**: `bg-canvas` (page/app backdrop), `bg-elevated` (cards, modals, drawers, popovers), `bg-muted` (inset panels, secondary surfaces, subtle hover fills), `bg-inverse` (inverted high-contrast callouts/tooltips).
- **Foregrounds**: `text-fg-primary`, `text-fg-secondary`, `text-fg-muted`, `text-fg-placeholder`, `text-fg-inverse`, `text-fg-on-primary`.
- **Borders**: `border-border-default` (structural/card dividers), `border-border-subtle` (hairline dividers), `border-border-control` (WCAG 2.2 AA ≥3:1 interactive form control borders).
- **Non-inverting overlay scrims**: `bg-scrim`, `bg-scrim-subtle`, `text-fg-on-scrim`, `text-fg-on-scrim-muted`, `border-border-on-scrim` — always dark in both light and dark modes for satellite/imagery overlays (e.g. `FeaturePopup` street-view hero, `WebGLBackground`).

These semantic tokens adapt automatically between `:root` (light mode) and `.dark` (dark mode) without `dark:` overrides. Never use `white`, `black`, `slate-*`, `gray-*`, `zinc-*`, `neutral-*`, or `stone-*`.

Legacy numeric `surface-50` through `surface-950` utilities are **retired outside `.public-editorial`** and fail closed in `npm run ui:tokens`. In `src/index.css`, `@theme` `--color-surface-*` resolves exclusively to `--editorial-surface-*` variables defined inside `.public-editorial`. Do not pair `text-white` with `bg-canvas`, `bg-elevated`, or `bg-muted`, and never write `dark:(bg|from|via|to)-surface-(700|800|900)`.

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
