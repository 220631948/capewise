<!--
FILE: docs/engineering/archive/2026-10-02-instruction-refactor/frontend.pre-refactor-rules.md
PURPOSE: Engineering baseline, checklist, or governance document.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

---
paths:
  - "src/**/*.tsx"
  - "src/pages/**"
  - "src/components/**"
  - "src/index.css"
---

# Frontend rules

- Tailwind v4: theme tokens live only in `src/index.css` (`@theme` + `:root`/`.dark`). Never restore `src/theme/*.ts`.
- Colors: `primary-*` only (`primary-500` = `#0e98d9`); surfaces `surface-*` only (auto dark-mode flip; never `white`/`black`/`slate-*`/`zinc-*`); status via `state-success|warning|error|info` + `focus-ring`; accents `fynbos-green`, `fynbos-gold`. Only `50–950` shades exist.
- Feedback: Tailwind-styled toasts or `AlertTriangle` fallback cards — never raw `alert()`.
- Page views are lazy-loaded (React Router 7); keep route-level code-splitting when adding pages.
- Viewport pushes to `userPreferences/{uid}` debounced `2000ms+`.
- Maps: MapLibre reprojects GeoJSON on the fly; mount raster tiles under vector overlays; avoid `beforeId` during tile resets.
