<!--
FILE: docs/performance/PERF-005-IMPROVEMENT-PLAN.md
PURPOSE: PERF-005 working plan for /app/map Lighthouse performance, with the measured subject definition and the verified baseline for the current commit.
LAST-VERIFIED: 2026-11-01 (re-measured at commit a1dfde6 with scripts/qa/perf-matrix.mjs, 5 repeats per form factor)
CHANGE NOTES:
  - 2026-11-01: the 2026-10-31 "Current" figures were found not to describe the map workstation under any measured condition; retained verbatim below as a dated superseded claim and replaced with a provenance note plus the actual 5-run medians. Root cause of the bad subject: `.env:95 VITE_USE_FIREBASE_EMULATOR=true` with no emulator listening.
-->

# PERF-005 Implementation Plan Improvements

**Task**: `/app/map` Lighthouse Performance → median ≥ 89 (P0)  
**Target**: median Performance ≥ 89  
**Current**: see "Measured baseline" below — the previously recorded figure is superseded and its subject was invalid.

> **SUPERSEDED (2026-10-31 claim, retained as evidence, not deleted):** "median Performance 63 (hardware GPU, 5 runs: 61/63/64/62/70), TBT ~650ms", FCP 0.8s / LCP 1.3s / CLS 0.003, gates `test:quality 134/134`.
> **Why it is not usable:** no artifact in the repository contains 63 or ~650 ms, and the build configuration that produced any local number of that era pointed the client at a Firebase emulator that was not running (`.env:95` `VITE_USE_FIREBASE_EMULATOR=true`; Auth 9099 / Firestore 18080 / Functions 5000 all refusing connections). Auth therefore never initialized and `/app/map` never mounted MapLibre — the measured page was a shell, not the map. `134/134` is separately superseded by `179/179` (`docs/planning/15-NEXT-WORK-QUEUE.md` `:4`, `:7`), and by `192/192` at `a1dfde6`.

## Measured baseline — `a1dfde6`, 2026-11-01, `scripts/qa/perf-matrix.mjs --repeats 5 --cache cold --require-landed 1`

| Form factor | Perf median (runs) | TBT median | LCP | TTI | First-party KB | Dominant CPU file |
|---|---|---|---|---|---|---|
| mobile | **57** (66, 52, 50, 61, 57) | 409 ms | 6.04 s | 8.9 s | 927 | `vendor-react` 1,461 ms |
| desktop | **26** (26, 26, 26, 27, 26) | 24,001 ms | 6.04 s | 39.3 s | 1,414 | **`vendor-gis` 27,243 ms** |

**The two rows do not measure the same page, and this is the single most important fact for PERF-005.** `MapPage.tsx:613` returns early on mobile (`if (isMobile) return;`), deferring the map behind an explicit tap handled by `requestMapMount` (`MapPage.tsx:631`, wired at `:4568`), and `:636-654` then performs the dynamic `import("@/components/map/MapViewportModule")` that pulls the 1.1 MB `vendor-gis` chunk. Lighthouse performs no interaction, so the mobile run never loads the map (first-party bytes stay at 927 KB) while the desktop run does (1,414 KB). **Any mobile score is therefore a score of the map workstation's chrome with the map absent.** Acceptance must be stated per form factor, or against a run that performs the mount gesture.

Rule adopted for this campaign: before trusting any `/app/map` number, assert that `vendor-gis` appears in the run's request set; a run at ~927 KB first-party is measuring a page with no map and is void.

## Bottlenecks Identified
1. **Main thread blocking** - vendor-gis (MapLibre GL JS ~1.09MB) causes significant blocking; needs code splitting — **measured: 27,243 ms of desktop main-thread time, consistent with the 24,001 ms TBT median. This is the dominant cost and no in-scope package below reduces it.**
2. **Large bundles** - unused JS ~494KB per Lighthouse — **measured at `a1dfde6`: "Est savings of 383 KiB" (mobile) / 553 KiB (desktop). NOT attributable to the unreachable modules `MapContainer.tsx`, `useVectorTileCache.ts`, `MapToolsZone.tsx`: those symbols appear in zero built chunks, so tree-shaking already drops them and deleting them buys no bytes.**
3. **Tile loading** - API interceptor overhead on every tile request
4. **Vector data** - full GeoJSON downloads vs vector tiles (OPT-036 blocked by security)

## Recommended Actions
### Phase 1: Bundle Optimization (Quick Wins)
- [x] **OPT-030**: Singleton cache for verified_locations (done - prevents N reads per layer)
- [x] **OPT-035**: Optimize API interceptor (hoist base URL, early returns) - reduced overhead
- [x] **Viewport stabilization**: Throttle/debounce, memoized paint objects (done in recent commits)
- [ ] **Lazy load more components**: Further code splitting for non-critical map UI — *headroom is small: `MapPage.tsx:247-352` already holds ~60 `lazy()` boundaries and every app route is lazy (`src/App.tsx:91-140`). The remaining eager set is 3 planning services (`MapPage.tsx:418-420`, call sites already activation-gated) plus chrome.*
- [~] **Tree shaking audit**: Remove unused imports/dependencies — **measured outcome, not assumed: converting the `@turf/turf` barrel to subpackage imports moved `vendor-turf` from 371.49 kB to 369.42 kB (−2.07 kB). Rolldown was already tree-shaking the barrel (`voronoi`, `hexGrid`, `isobands`, `clustersDbscan` etc. return zero matches in the built chunk). ~73% of the chunk is `@turf/jsts`, pulled legitimately by `@turf/buffer`. Import hygiene is therefore exhausted as a lever; further reduction requires targeting `buffer`/`jsts` itself.**

### Phase 2: Tile & Data Loading
- [ ] **Vector tiles security**: Resolve OPT-036 blocking issues or find alternative — remains **BLOCKED**; not authorized for implementation.
- [ ] **Tile caching**: Improve tile caching strategy — **de-scoped for the Lighthouse gate:** a tile cache pays off on repeat pan/zoom, and the harness measures one cold navigation (`--cache cold`), so it cannot move this score.
- [ ] **Optimize initial data loads**: Defer non-critical data fetching

### Phase 3: Runtime Optimizations
- [ ] **WebGL optimization**: Ensure proper GPU acceleration
- [ ] **Worker offload**: Move heavy processing to workers — **de-scoped for the Lighthouse gate:** the spatial-bus call site is a user gesture (`src/hooks/useSpatialSelection.ts:251`, inside `queryIntersectingFeatures` on polygon selection), not the mount path, so it is outside the load window being scored.
- [ ] **Memory optimization**: Reduce memory pressure

## Acceptance Criteria
- Median Lighthouse Performance score ≥ 89 on /app/map (desktop, production build) — **soft target ≥85 acceptable with written justification.**
- **Amended 2026-11-01: the criterion must name the form factor and whether the map is mounted.** A mobile run at 927 KB first-party does not contain the map at all (`MapPage.tsx:613`), so a mobile median cannot be cited as the map workstation's score. Desktop (map mounted) is the binding subject for this item; it stands at 26 today.
- TBT significantly reduced (target < 300ms) — desktop TBT median is 24,001 ms, dominated by `vendor-gis`.
- No regression in functionality
- All quality gates pass (tsc, eslint, test:quality, security:gate, governance:gate)
- **Local-gate-only certification. GitHub Actions currently has 0 runners allocated (`gh api .../actions/runners → total_count: 0`); jobs fail in 2–4 s at assignment with empty `steps` and `BlobNotFound` logs, so no CI verdict exists to cite.**

## Measurement Plan
- Use production build deployed to preview — **or locally: `npm run build` then `npx vite preview --host 127.0.0.1 --port 4173 --strictPort`. The `--host 127.0.0.1` is mandatory: default `vite preview` binds `[::1]` only, while `docs/performance/artifacts/routes.json` targets the IPv4 literal, which otherwise measures a connection failure.**
- Run Lighthouse multiple times (>=5 runs) on hardware with GPU acceleration — publish min/max/spread, never a single run. The harness rejects any metric whose (max−min)/median exceeds 25% and aborts when host load1 > cores × 0.5.
- Compare against baseline (median 46) and current (median 63) — **both of those historical figures lack a reproducible artifact and predate the subject-validity finding above; compare against the `a1dfde6` medians in this file instead, preserving the old numbers as dated claims rather than overwriting them.**
- **Discard any run whose `finalDisplayedUrl` is not `/app/map`.** A prior campaign had 14 of 22 reports silently measuring `/sign-in` while named for other routes (`docs/performance/10-LIGHTHOUSE-AFTER.md:23`).
