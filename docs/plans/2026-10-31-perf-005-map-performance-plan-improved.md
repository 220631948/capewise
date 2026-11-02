<!--
FILE: docs/plans/2026-10-31-perf-005-map-performance-plan-improved.md
PURPOSE: Improved TDD implementation plan for PERF-005 (/app/map Lighthouse Performance → median ≥ 89) with detailed steps, dependencies, acceptance criteria and tests.
LAST-VERIFIED: 2026-11-02 (reconciled against measured evidence and the mandatory gate; see CHANGE NOTES)
AUTHORITY: High (TDD Implementation Plan)
CHANGE NOTES:
  - 2026-10-31: Initial improved plan authored following goal protocol - analyzed current state (median 63, TBT ~650ms), identified bottlenecks, proposed concrete steps to reach ≥89.
  - 2026-11-02: RECONCILED against real measurement. The "median 63 / TBT ~650ms / gap ~26 points" premise is
    **withdrawn**: no `/app/map` (PAGE-006) artifact on disk supports it — the only recorded 63 belongs to PAGE-001
    `/` mobile in `docs/performance/artifacts/site-wide-baseline-summary.json`. Replaced with the first genuine
    ≥5-run medians (`docs/performance/artifacts/lighthouse-perf005-5run-head.json`, commit `1dd0110`; the 10 raw
    per-run reports stay in machine-local `.ai-memory/evidence/perf/2026-11-02-perf005-5run-head/` per AGENTS.md
    §18.7 evidence separation). Acceptance is
    restated against **GATE-09** (`docs/planning/12-QUALITY-GATES.md`), the repo's mandatory gate, which the prior
    "≥89 on deployed preview" wording did not match; the deploy dependency was removed because
    `.github/workflows/lighthouse-ci.yml` measures `/app/map` on a local Express server without deploying.
-->

# Implementation Plan — `PERF-005`: /app/map Lighthouse Performance → median ≥ 89

> **Status:** Planning/Analysis Phase  
> **Priority:** P0  
> **Complexity:** L  
> **Current:** desktop **median 83** (runs 97/82/83/83/84), best **97** at host load1 3.07; mobile **median 53** (53/53/51/57/55) — measured 2026-11-02, commit `1dd0110`  
> **Target:** **GATE-09** (mandatory): desktop Performance ≥ 85, LCP ≤ 2.5 s, TBT ≤ 200 ms, CLS ≤ 0.05  
> **Gap:** desktop ~2 points, and only under host contention — the quiet-host run already scored 97 and met all four GATE-09 budgets  

## Objective
Bring `/app/map` into compliance with **GATE-09** (`docs/planning/12-QUALITY-GATES.md`): desktop Performance ≥ 85, LCP ≤ 2.5 s, TBT ≤ 200 ms, CLS ≤ 0.05.

The prior wording ("from median 63 to ≥ 89 on deployed preview, capewise-fd-dev.web.app") is withdrawn on two counts, and both are load-bearing for how this item gets dispatched:
1. **The 63 baseline never existed.** No `/app/map` (PAGE-006) artifact supports it; the only recorded 63 belongs to PAGE-001 `/` mobile. Designing optimization work against it risks tuning a number that was never measured.
2. **≥ 89 on the deployed host is stricter than the repo's own mandatory gate and implies a deploy that is not authorized.** GATE-09 says desktop ≥ 85, and `.github/workflows/lighthouse-ci.yml` measures `/app/map` against a local Express server on `:3001` without deploying. Use that path.

TBT is no longer the constraint it was assumed to be: measured desktop TBT is 17–70 ms on a GPU-enabled run (the historic "~650 ms" and the "vendor-gis 25,976 ms" attribution were SwiftShader/software-WebGL artifacts of `--disable-gpu`, see `gotchas/lighthouse-ci-disable-gpu-false-failure.md`).

## Current State Analysis
- **Baseline:** median 46 (build 8e4cf194)  
- **Withdrawn:** "median 63 (5 runs: 61, 63, 64, 62, 70)" — no PAGE-006 artifact exists; those five figures match no recorded run on disk. Treat as unmeasured, not as history.  
- **Measured 2026-11-02** (`1dd0110`, local preview `:4179`, cold cache, 5 runs/form factor, `--require-landed 1`, map presence verified via `vendor-gis` + `maplibre` + 48 ArcGIS tile requests): desktop median **83** (97/82/83/83/84), LCP 2,508 ms, TBT 62 ms; mobile median **53** (53/53/51/57/55), LCP 6,309 ms, TBT 521 ms. Evidence: `docs/performance/artifacts/lighthouse-perf005-5run-head.json`. Reliability caveat: `perf` verdict stable both factors; **TBT and LCP were variance-`rejected`** — do not quote them as settled.  
- **Subject caveats:** local preview ≠ the deployed-host baseline in `docs/performance/08-LIGHTHOUSE-BASELINE.md` (never compare the two), and **mobile `/app/map` does not mount the map** (`MapPage.tsx` early `if (isMobile) return;`), so mobile 53 measures a different page than desktop 83.  
- **Improvements applied:** automation guard removed, viewport stabilization, vector tile streaming defaults for tile-capable layers, verified_locations singleton cache, API interceptor optimized  
- **Bottlenecks:** vendor-gis (MapLibre GL JS ~1.09MB) main thread blocking, unused JS ~494KB, tile loading overhead, full GeoJSON downloads  

## Acceptance Criteria
- [ ] **GATE-09 desktop:** median Lighthouse Performance ≥ 85, LCP ≤ 2.5 s, TBT ≤ 200 ms, CLS ≤ 0.05 — measured on ≥5 runs with a GPU-enabled Chrome (`--enable-gpu`) and a desktop preset (`cpuSlowdownMultiplier: 1`), on the local preview subject, host load1 < 3
- [ ] **Subject assertion recorded per run:** `vendor-gis` present in the request set (proves the map mounted) plus `formFactor`/`throttling`/WebGL renderer in the artifact — a desktop number without them is not evidence (see `gotchas/lighthouse-ci-disable-gpu-false-failure.md`)
- [ ] Mobile treated as its own decision, not folded into the desktop score (mobile `/app/map` currently renders without the map)
- [ ] No functional regressions
- [ ] All quality gates pass: `npx tsc --noEmit`, `npx eslint "src/" --quiet`, `npm run test:quality`
- [ ] Security and governance gates pass

## Dependencies
- **No deploy is required to measure this.** `.github/workflows/lighthouse-ci.yml` builds the app, boots the local Express server on `:3001` and audits `/` and `/app/map`; for manual runs `npm run build` + `npx vite preview` + `scripts/qa/perf-matrix.mjs` against `routes.json` (127.0.0.1:4173) is the same class of subject. Deploying to `capewise-fd-dev.web.app` is an alternative, not a prerequisite — and is **not currently authorized**.
- **The Lighthouse CI job must be fixed before it can be trusted as the acceptance signal:** it passes `--disable-gpu` (→ SwiftShader, TBT ~4.5 s, perf ~55 on a build that scores 83–97 with GPU) and asserts **no threshold at all**, so it reports without gating. Both defects are documented; GATE-09 numbers should be asserted only after the flag fix.
- Production build capability
- Owner approval for any security changes (OPT-036)

## Implementation Steps

### Phase 1: Bundle Analysis & Quick Wins (TDD)
1. **Analyze bundle** - Run bundle analyzer to identify largest chunks and unused code
2. **Tree shaking audit** - Remove unused imports/dependencies
3. **Further code splitting** - Lazy load heavy map components not needed for initial paint
4. **Preload optimization** - Optimize critical resource loading

### Phase 2: TBT Reduction (Focus Area)
1. **Defer non-critical work** - Move heavy computations (turf operations) to idle callbacks/workers
2. **Optimize React rendering** - Ensure proper memoization, avoid unnecessary re-renders
3. **Reduce main thread blocking** - Break up long tasks
4. **MapLibre optimization** - Optimize layer rendering, reduce draw calls

### Phase 3: Data Loading Optimization
1. **Resolve OPT-036 security** - Add auth/tenant scoping to tiles endpoints OR find alternative (PMTiles)
2. **Optimize tile loading** - Improve caching, reduce requests
3. **Defer non-critical data** - Load data after initial paint

### Phase 4: Measurement & Validation
1. **Build production** - Create optimized production build
2. **Deploy to preview** - Deploy to capewise-fd-dev.web.app
3. **Run Lighthouse** - Multiple runs (>=5) in realistic conditions
4. **Analyze results** - Compare against targets, iterate if needed
5. **Document** - Record results and justification if < 89

## Tests
- Unit tests for any new utilities
- Integration tests for tile auth if implemented
- Lighthouse regression tests (manual measurement)
- No functional regressions in existing tests

## Risk Mitigation
- **OPT-036 security**: Must add proper auth/tenant scoping before enabling vector tiles by default
- **MapLibre compatibility**: Test thoroughly across browsers
- **Breaking changes**: Keep fallbacks, feature flags where possible

## Notes
- Focus on TBT as highest lever per user feedback
- Soft target ≥85 acceptable with justification
- **Scope:** product code may change only where measurement shows it is the constraint. Measurement now shows desktop TBT is not the constraint (17–70 ms on GPU), so **do not spend the next cycle on JS trimming for TBT's sake** — re-measure on a quiet host first, then target whatever GATE-09 budget is actually unmet.
- **Do not treat the ≥ 89 figure as the requirement.** GATE-09 (≥ 85 desktop + the three budgets) is the repo's mandatory gate; 89 was an aspirational number attached to an unsubstantiated baseline.
- **Open conflict for the owner:** PR #541 (`docs/perf005-measurement-provenance`) corrects the same baseline and is not integrated; it conflicts with this branch on `docs/planning/15-NEXT-WORK-QUEUE.md`. Reconcile #541 with this plan rather than maintaining two competing corrections.
