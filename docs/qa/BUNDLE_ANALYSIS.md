<!--
FILE: docs/qa/BUNDLE_ANALYSIS.md
PURPOSE: Distinguish existing measured bundle reports from current source-level lazy-loading evidence and unavailable fresh build metrics.
LAST-VERIFIED: 2026-11-02
CHANGE NOTES:
  - 2026-11-02: Links the canonical measured bundle report and records current code-splitting boundaries without running a build.
-->

# Bundle Analysis Addendum — 2026-11-02

The canonical measured analysis is [docs/performance/02-BUNDLE-ANALYSIS.md](../performance/02-BUNDLE-ANALYSIS.md). It reports a **2026-10-07 `vite build --outDir dist-perf` snapshot** of 190 assets and 7,235 kB raw / 2,046 kB gzip / 1,742 kB Brotli; chunk filenames and byte counts belong to that build and are not freshly verified here. Do not compare them directly to a Lighthouse transfer number without matching build, route state, cache, encoding, device and network conditions.

## Current source evidence (static, not byte measurement)

- `App.tsx` keeps `LandingPage` and `PublicLayout` eager, then uses `React.lazy` for AppLayout and public/auth pages, including SignIn, SignUp, Sources, SourceDetail and VerifyReport ([App.tsx:86-103](../../src/App.tsx)). Each `/app/*` page is also declared through lazy imports ([App.tsx:101-140](../../src/App.tsx)).
- The authenticated shell imports `OmniSearchPalette`, and its source imports Algolia, offline cadastre, Gemini spatial query, Turf-derived risk helpers and auth/profile hooks ([AppLayout.tsx:92-103](../../src/layouts/AppLayout.tsx), [OmniSearchPalette.tsx:93-128](../../src/components/search/OmniSearchPalette.tsx)). The AppLayout route split keeps that graph off the eager landing route in source architecture.
- `MapPage` lazy-loads `RightDetailDrawer`, `DockedHUDToolbar`, map controls and panels ([MapPage.tsx:288-298](../../src/pages/app/MapPage.tsx)); its viewport code dynamically imports `MapViewportModule` and `react-map-gl/maplibre` after the deferred mount gate ([MapPage.tsx:875-890](../../src/pages/app/MapPage.tsx)). `RightDetailDrawer` itself only lazy-loads `SiteAssemblyStudio` while importing chart and many analytics modules statically ([RightDetailDrawer.tsx:137-199](../../src/components/map/RightDetailDrawer.tsx)).
- Vite source config groups node_modules via `manualChunks`, pins `@turf/*` and `pdf-lib` groups, disables sourcemaps, and raises the chunk warning threshold to 2,500 kB ([vite.config.ts:106-122](../../vite.config.ts), [vite.config.ts:201-223](../../vite.config.ts)). This is configuration evidence only; grouping does not prove route transfer.

## Status and limits

| Evidence | Status |
|---|---|
| Canonical 2026-10-07 production-build chunk sizes | `MEASURED THEN`; dated report, not refreshed in this pass |
| Current source-level lazy route/component boundaries | `SOURCE REVIEWED`; no built chunk graph produced |
| Fresh `npm run build`, bundle analyzer, sourcemap/module attribution | **NOT RUN**; no build or `dist` mutation was performed |
| Current route-level cold/warm transfer sizes | **NOT RUN** in this pass; latest Lighthouse samples are recorded in [PERFORMANCE_BASELINE.md](PERFORMANCE_BASELINE.md) |
| Enforced bundle byte budget | **NOT ENFORCED**; canonical [07 Performance Budget](../performance/07-PERFORMANCE-BUDGET.md) states the repository has no wired bundle/metric budget gate |

The existing report's unidentified `es-D5UBpnFD.js` chunk remains unresolved in that dated analysis. No attribution is inferred here and no build was run to identify it.
