---
description: Surface-50..900 token contract, valid shade list, and archived dead theme files
paths:
  - "src/index.css"
  - "src/**/*.tsx"
  - "src/components/ui/**"
  - "src/components/map/**"
  - "src/pages/app/**"
---

# Design Tokens (adapter)

- `src/index.css` is the single source of truth (`@theme` + `:root`/`.dark`); `primary-500` = `#0e98d9`; use `primary-*`, never raw hex or `indigo-*`.
- Surfaces/borders: `surface-50`–`900` only (auto dark flip); `surface-950` exists in CSS but is NOT sanctioned; never `white`/`black`/`slate-*`/`zinc-*`.
- Only shades 50–950 exist; invalid shades (e.g. `surface-150`, `zinc-850`) silently no-op. Status via `state-*` + `focus-ring`; accents `fynbos-green`/`fynbos-gold`.
- Never restore archived `src/theme/colors.ts` / `capeTownPalette.ts` (removed 2026-08-04). No raw `alert()` — toasts or `AlertTriangle` fallback cards.
- Map layer hierarchy: raster < vector fills/lines < buffer < selection < draw chrome; never `beforeId` during rapid tile resets.

Read `docs/engineering/domains/design-tokens.md` before editing these paths.
Compressed adapter. AGENTS.md decides on conflict; no fact here may exist nowhere else upstream.
