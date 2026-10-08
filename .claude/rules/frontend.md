---
paths:
  - "src/**/*.tsx"
  - "src/pages/**"
  - "src/components/**"
  - "src/index.css"
---

# Frontend rules (adapter)

- Tailwind v4: theme tokens live only in `src/index.css` (`@theme` + `:root`/`.dark`). Never restore `src/theme/*.ts`.
- Colors: `primary-*` only (`primary-500` = `#0e98d9`); surfaces `surface-50`–`900` only (`surface-950` exists but is not sanctioned); never `white`/`black`/`slate-*`/`zinc-*`; only shades 50–950 exist.
- Feedback: Tailwind-styled toasts or `AlertTriangle` fallback cards — never raw `alert()`. Page views lazy-loaded (React Router 7); keep route-level code-splitting.
- Viewport pushes to `userPreferences/{uid}`: the `2000ms` debounce is the POLICY TARGET — all five preference-sync effects debounce Firestore at 2000ms and the localStorage session path at 1000ms (FACT 2026-10-03, AGENTS.md §4).
- Never hardcode CoCT rates in UI (`LiveMvpGisCard.tsx` is known debt); delegate to `coctFY2025()`.

Read the frontend counterpart under `.github/instructions/` plus `docs/engineering/ENGINEERING-CHECKLIST.md`, and `docs/engineering/domains/design-tokens.md` / `municipal-valuation.md` before deeper changes. Feature specifications live in `docs/features/` (e.g. `planning-zoning/`, `reports-evidence/`, `spatial-analysis/`). Always update relevant documentation in `docs/` when frontend contracts change.
Compressed adapter. AGENTS.md decides on conflict; no fact here may exist nowhere else upstream.
