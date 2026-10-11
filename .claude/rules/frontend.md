---
paths:
  - "src/**/*.tsx"
  - "src/pages/**"
  - "src/components/**"
  - "src/index.css"
---

## Source of record (adapter — introduces no facts)

Upstream chain this file compresses, in precedence order:

1. `AGENTS.md §7, §9 §C, §18.10`
2. `src/components/AGENTS.md`
3. `docs/engineering/domains/design-tokens.md`

AGENTS.md §2: adapters may compress, never extend. Any line below that is not traceable to the chain above is a defect — promote the fact upstream, then delete it here. Do not fix drift by editing this file.


# Frontend rules (adapter)

- Tailwind v4: theme tokens live only in `src/index.css` (`@theme` + `:root`/`.dark`). Never restore `src/theme/*.ts`.
- Colors: `primary-*` only (`primary-500` = `#0e98d9`); surfaces `surface-50`–`900` only (`surface-950` only inside `.public-editorial`, LPD-005/AGENTS.md §7); never `white`/`black`/`slate-*`/`zinc-*`; only shades 50–950 exist.
- Feedback: Tailwind-styled toasts or `AlertTriangle` fallback cards — never raw `alert()`. Page views lazy-loaded (React Router 7); keep route-level code-splitting.
- Viewport pushes to `userPreferences/{uid}`: the `2000ms` debounce is the POLICY TARGET — all five preference-sync effects debounce Firestore at 2000ms and the localStorage session path at 1000ms (FACT 2026-10-03, AGENTS.md §4).
- Never hardcode CoCT rates in UI (`LiveMvpGisCard.tsx` is known debt); delegate to `coctFY2025()`.
- No internal governance marker in user-reachable text: JSX text, product copy, string constants and report/PDF output say the mechanism (`City of Cape Town GV2025 statutory sliding-tier bands`), never `AGENTS.md §N` / `Spec §N`; SA statutory citations (`NHRA §34`, `MPBL §35`, `MPRA §49`, `§13quad`) stay — AGENTS.md §18.10.

Read the frontend counterpart under `.github/instructions/` plus `docs/engineering/ENGINEERING-CHECKLIST.md`, and `docs/engineering/domains/design-tokens.md` / `municipal-valuation.md` before deeper changes. Feature specifications live in `docs/features/` (e.g. `planning-zoning/`, `reports-evidence/`, `spatial-analysis/`). Always update relevant documentation in `docs/` when frontend contracts change.
Compressed adapter. AGENTS.md decides on conflict; no fact here may exist nowhere else upstream.
