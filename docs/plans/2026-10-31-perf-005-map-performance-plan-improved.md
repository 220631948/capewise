<!--
FILE: docs/plans/2026-10-31-perf-005-map-performance-plan-improved.md
PURPOSE: Improved TDD implementation plan for PERF-005 (/app/map Lighthouse Performance → median ≥ 89) with detailed steps, dependencies, acceptance criteria and tests.
LAST-VERIFIED: 2026-10-31
AUTHORITY: High (TDD Implementation Plan)
CHANGE NOTES:
  - 2026-10-31: Initial improved plan authored following goal protocol - analyzed current state (median 63, TBT ~650ms), identified bottlenecks, proposed concrete steps to reach ≥89.
-->

# Implementation Plan — `PERF-005`: /app/map Lighthouse Performance → median ≥ 89

> **Status:** Planning/Analysis Phase  
> **Priority:** P0  
> **Complexity:** L  
> **Current:** median Performance 63 (hardware GPU), TBT ~650ms  
> **Target:** median Performance ≥ 89  
> **Gap:** ~26 points  

## Objective
Improve /app/map Lighthouse Performance score from median 63 to median ≥ 89 on deployed preview (capewise-fd-dev.web.app), with focus on TBT reduction. Soft target ≥85 acceptable with justification if strict ≥89 not achievable.

## Current State Analysis
- **Baseline:** median 46 (build 8e4cf194)  
- **Current:** median 63 (5 runs: 61, 63, 64, 62, 70) after recent optimizations  
- **Improvements applied:** automation guard removed, viewport stabilization, vector tile streaming defaults for tile-capable layers, verified_locations singleton cache, API interceptor optimized  
- **Bottlenecks:** vendor-gis (MapLibre GL JS ~1.09MB) main thread blocking, unused JS ~494KB, tile loading overhead, full GeoJSON downloads  

## Acceptance Criteria
- [ ] Median Lighthouse Performance score ≥ 89 (or ≥85 with documented justification) on deployed preview /app/map
- [ ] TBT < 300ms (significant reduction from ~650ms)
- [ ] No functional regressions
- [ ] All quality gates pass: `npx tsc --noEmit`, `npx eslint "src/" --quiet`, `npm run test:quality`
- [ ] Security and governance gates pass

## Dependencies
- Deployed preview environment accessible for measurement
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
- Must not implement product code beyond what's necessary for performance? Wait - goal says "Do not implement product code" but this is a performance optimization task. Need to be careful about scope.
