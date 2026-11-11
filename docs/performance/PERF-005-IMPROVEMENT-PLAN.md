<!--
FILE: docs/performance/PERF-005-IMPROVEMENT-PLAN.md
PURPOSE: Performance findings document.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# PERF-005 Implementation Plan Improvements

**Task**: `/app/map` Lighthouse Performance → median ≥ 89 (P0)  
**Current**: median Performance 63 (hardware GPU, 5 runs: 61/63/64/62/70), TBT ~650ms  
**Target**: median Performance ≥ 89  
**Gap**: ~26 points  

## Bottlenecks Identified
1. **Main thread blocking** - vendor-gis (MapLibre GL JS ~1.09MB) causes significant blocking; needs code splitting
2. **Large bundles** - unused JS ~494KB per Lighthouse
3. **Tile loading** - API interceptor overhead on every tile request
4. **Vector data** - full GeoJSON downloads vs vector tiles (OPT-036 blocked by security)

## Recommended Actions
### Phase 1: Bundle Optimization (Quick Wins)
- [x] **OPT-030**: Singleton cache for verified_locations (done - prevents N reads per layer)
- [x] **OPT-035**: Optimize API interceptor (hoist base URL, early returns) - reduced overhead
- [x] **Viewport stabilization**: Throttle/debounce, memoized paint objects (done in recent commits)
- [ ] **Lazy load more components**: Further code splitting for non-critical map UI
- [ ] **Tree shaking audit**: Remove unused imports/dependencies

### Phase 2: Tile & Data Loading
- [ ] **Vector tiles security**: Resolve OPT-036 blocking issues or find alternative
- [ ] **Tile caching**: Improve tile caching strategy
- [ ] **Optimize initial data loads**: Defer non-critical data fetching

### Phase 3: Runtime Optimizations
- [ ] **WebGL optimization**: Ensure proper GPU acceleration
- [ ] **Worker offload**: Move heavy processing to workers
- [ ] **Memory optimization**: Reduce memory pressure

## Acceptance Criteria
- Median Lighthouse Performance score ≥ 89 on /app/map (desktop, production build)
- TBT significantly reduced (target < 300ms)
- No regression in functionality
- All quality gates pass (tsc, eslint, test:quality, security:gate, governance:gate)

## Measurement Plan
- Use production build deployed to preview
- Run Lighthouse multiple times (>=5 runs) on hardware with GPU acceleration
- Compare against baseline (median 46) and current (median 63)
