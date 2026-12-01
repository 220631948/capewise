---
paths:
  - "src/**/*.tsx"
  - "src/pages/**"
  - "src/components/**"
  - "src/index.css"
---

## Source of record (adapter — introduces no facts)

Upstream chain this file compresses, in precedence order:

1. `AGENTS.md` — "Design System & Token Contract", "Map State & Preference Persistence", "No Governance Markers in User Output"
2. `src/components/AGENTS.md`
3. `docs/engineering/domains/design-tokens.md`

AGENTS.md: adapters may compress, never extend. Any line below that is not traceable to the chain above is a defect — promote the fact upstream, then delete it here. Do not fix drift by editing this file.


# Frontend rules (adapter)

- Tailwind v4: theme tokens live only in `src/index.css` (`@theme` + `:root`/`.dark`). Never restore `src/theme/*.ts`.
- Colors: `primary-*` only (`primary-500` = `#0e98d9`); surfaces `surface-50`–`900` only (`surface-950` only inside `.public-editorial`, LPD-005/"Design System & Token Contract"); never `white`/`black`/`slate-*`/`zinc-*`; only shades 50–950 exist.
- Feedback: Tailwind-styled toasts or `AlertTriangle` fallback cards — never raw `alert()`. Page views lazy-loaded (React Router 7); keep route-level code-splitting.
- Viewport pushes to `userPreferences/{uid}`: `useLayerPreferences` uses a single-flight queue drain (last-write-wins), not a debounce; `useMapSessionPersistence` debounces its localStorage snapshot at 1000ms (`src/hooks/useMapSessionPersistence.ts:169`). Firestore writes are not debounced — see `docs/engineering/domains/tenancy-and-authorization.md`.
- Never hardcode CoCT rates in UI (`LiveMvpGisCard.tsx` is known debt); delegate to `coctFY2025()`.
- No internal governance marker in user-reachable text: JSX text, product copy, string constants and report/PDF output say the mechanism (`City of Cape Town GV2025 statutory sliding-tier bands`), never `AGENTS.md §N` / `Spec §N`; SA statutory citations (`NHRA §34`, `MPBL §35`, `MPRA §49`, `§13quad`) stay — "No Governance Markers in User Output".

Read the frontend counterpart under `.github/instructions/` plus `docs/engineering/ENGINEERING-CHECKLIST.md`, and `docs/engineering/domains/design-tokens.md` / `municipal-valuation.md` before deeper changes. Feature specifications live in `docs/features/` (e.g. `planning-zoning/`, `reports-evidence/`, `spatial-analysis/`). Always update relevant documentation in `docs/` when frontend contracts change.
Compressed adapter. AGENTS.md decides on conflict; no fact here may exist nowhere else upstream.
