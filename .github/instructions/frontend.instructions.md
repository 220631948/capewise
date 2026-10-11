---
description: Design-token, feedback, 10 UI states, a11y, and performance rules for React source
applyTo: "src/**/*.tsx,src/**/*.ts,src/index.css,src/pages/**,src/components/**"
---

Compressed adapter. AGENTS.md decides on conflict; no fact here may exist nowhere else upstream.

- Theme tokens live only in `src/index.css` (Tailwind v4 `@theme` + `:root`/`.dark`); never restore dead `src/theme/*.ts`.
- Colors: `primary-*` only (never `indigo-*` aliases or raw hex); surfaces/borders via `surface-*` (50–900 only — `surface-950` only inside `.public-editorial`, LPD-005/AGENTS.md §7); status via `state-success|warning|error|info` + `focus-ring` CSS variables.
- Never `white`/`black`/`slate-*`/`zinc-*` for surfaces or borders; `surface-*` flips in dark mode.
- Valid shades only: 50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950; never invent non-standard ones like `surface-150` (they silently no-op).
- **10 Core UI States:** Interactive components must explicitly handle Loading, Success, Empty, Error, Unauthorized, Forbidden, Offline, Slow network, Retry, and Partial failure.
- **Accessibility:** Form inputs labeled; accessible focus rings (`focus-ring`); full keyboard navigability; semantic HTML.
- Feedback: toast system (or `AlertTriangle` fallback cards) — never raw `alert()`.
- Page routes are lazy-loaded; preserve route-level code-splitting when adding pages.
- Debounce expensive handlers (search, filters, geospatial queries ≥300ms, viewport ≥2000ms target); **NEVER debounce instant-feedback inputs** (drawing, pan, zoom, sliders).
- Skeleton loading required for async data fetching; zero visual layout shift.
- No premature memoization (`memo`/`useMemo`/`useCallback` only for measured, profile-evidenced costs).
- Map UI: mount raster tiles underneath vector overlays; avoid `beforeId` positioning during rapid tile state resets (flicker).
- Analytics: GA4 consent denied by default (POPIA); never call `gtag()` outside `ga4AnalyticsHelper.ts`.

Canonical: `docs/engineering/ENGINEERING-CHECKLIST.md` §C, §M, `docs/engineering/domains/design-tokens.md`, AGENTS.md §7, §9.
Feature specifications: See `docs/features/planning-zoning/` (3D massing), `docs/features/reports-evidence/` (dossiers/reporting), and `docs/features/spatial-analysis/` (site assembly) when touching frontend spatial features.
Docs update rule: Always update corresponding documentation in `docs/` and `FILE:` headers when frontend capabilities or component contracts change.

Behaviour is governed by AGENTS.md §18 (plan before code, smallest correct change, fetch upstream before branching, subagent ownership, own the bug through verification, evidence before "done", maintain `.ai-memory`, governance markers stay out of user-reachable output). Those ten rules apply to every path in this file and are not restated here.
