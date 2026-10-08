<!--
FILE: docs/performance/06-PERFORMANCE-FINDINGS.md
PURPOSE: Consolidated cross-site root causes. Shared architecture problems are stated once with their
  affected-page range, instead of being re-reported per route. This is the input to
  09-PERFORMANCE-IMPLEMENTATION-PLAN.md; no finding here may become a task without evidence.
LAST-VERIFIED: 2026-10-08. Measurement evidence: artifacts/diagnostics/{metrics.tsv,by-file.tsv,diagnostics.json}
  (reduced from 22 Lighthouse 13.5.0 reports). Code evidence: static import/behaviour trace of
  src/main.tsx, src/App.tsx, src/contexts/*, src/hooks/*, src/components/landing/*, src/registry/*,
  src/pages/app/MapPage.tsx, vite.config.ts, index.html, dist/index.html, public/sw.js.
CHANGE NOTES:
  - 2026-10-08 (PERF-024): added **PERF-024** — `/app/map`'s largest third-party payload (48 requests / 536 kB
    desktop, 16 / 201 kB mobile) comes from `services.arcgisonline.com`, a host that appeared in no finding, no
    table and no budget until today. The root cause is a reporting one: `02` §4's "Esri ArcGIS" column was a
    vendor rollup computed from the landing reports, where the value is `server.arcgisonline.com`, so two hostnames
    one character apart were merged and the workstation's actual tile host was invisible. Filed **P2, not P1**,
    deliberately: the basemap is necessary functionality, and shrinking it by degrading the map is the exact
    score-gaming this campaign prohibits. One genuine asymmetry fell out of it — `index.html:38-40` preconnects
    `services.arcgisonline.com` but **not** `server.arcgisonline.com`, the largest fan-out in the audit (156 tiles)
    — owned by new plan task **OPT-054**. Esri raster attribution was **not checked** and is recorded as an
    open question inside that task's Step 0, not as a pass.
  - 2026-10-08 (PERF-023 + register completion): added **PERF-023** (app-wide connection-health probe fetches
    ArcGIS endpoints on the four public routes that render no consumer of it), found while recomputing `02` §4
    per-host from the raw reports. Filed **P3** and owned by new plan task **OPT-053**. Its first draft claimed
    "no public route consumes this context"; that was disproved before publishing — `/sources` and
    `/sources/:sourceId` are public and do consume it (`SourcesPage.tsx:238,260`), so the finding's scope is
    narrower than it first looked, and the obvious fix (moving the provider into `AppLayout`) would throw at
    `ConnectionHealthContext.tsx:284-288` on two indexable pages. The probe's constancy is now measured across
    **all 22** archived reports (exactly 2 requests on every one), not on a three-report sample. Also added the
    missing **PERF-021** and **PERF-022** register rows: both had sections but no row, so the register
    under-reported its own contents.
  - 2026-10-08 (request-cost correction): **PERF-020 raised P2 → P1** and **PERF-002's request figures
    restated** from the three deployed `baseline-v2` repeats in `08` §7.3 — PAGE-001 desktop totals
    778 / 912 / 997 requests (743 / 877 / 962 third-party), so the single-sample "335 total / ~285 tile"
    numbers this file carried from 2026-10-07 understate the desktop cost by ~2.3–3×. Mobile is the
    repeatable row (44, three runs). No severity here changed except PERF-020, and it changed on a
    measurement rather than an opinion.
  - 2026-10-08: added **PERF-022** (Google Maps key rejects an unlisted referrer → a console error on
    local-origin `/app/map` runs) from `node scripts/qa/verify-lazy-regressions.mjs http://localhost:4188`
    against `dist/`. Filed first as P2/measurement-contaminant; **downgraded to P3/developer-experience the
    same day** after the origin census proved all 22 baseline reports were taken against the deployed host
    (zero localhost rows), so no published Best Practices score was affected. The production question the
    census could not answer was then settled directly: the deployed `/app/map` logs **zero** console errors.
    PERF-021 is unchanged apart from section order.
  - "PROVEN" = a file:line fact or a measured number. "HYPOTHESIS" = mechanism not yet demonstrated;
    each carries the test that would prove or kill it.
  - **Corrected 2026-10-08:** this header previously asserted "Nothing in this file was fixed." That stopped
    being true while the campaign was still running — PERF-021 is VALIDATED (landing CLS 0.2707 → 0.0077),
    PERF-014 is FIXED-MEASURED (localStorage reads 35–54 → 1) and PERF-005 is FIXED-MEASURED with partial
    attribution. The register `State` column, not this header, is the authority on which findings have shipped.
    A blanket claim in a header that three rows below contradict is a defect, not a summary.
  - Severity is USER IMPACT × FREQUENCY × MEASURED COST ÷ IMPLEMENTATION RISK, not ease of fix.
  - PERF-000 and PERF-00A are measurement-validity findings. They come first because every other number
    depends on them.
-->

# 06 · Performance Findings

Scope of what follows: 4 routes measured on the deployed origin (n=1 each, mobile+desktop), plus
measurement-validity defects and code-level root causes. The register below is the authoritative list — counts
are deliberately not restated here, because a prose count goes stale on every new finding (this line said "18"
while the register reached PERF-023). Authenticated routes other than `/app/map` remain **UNRESOLVED** — they
have never been measured, and this file does not pretend otherwise.

| ID | Title | Cat. | Pages | Sev | State |
|---|---|---|---|---|---|
| PERF-000 | Benchmark host is oversubscribed; timing results are not comparable | validity | all | P1 | CURRENT |
| PERF-00A | Anonymous Lighthouse silently measures a different page on 7 routes | validity | PAGE-010…039 | P1 | CURRENT |
| PERF-001 | Firebase/UI/registry graph is statically eager on every route | bundle | 001,002,005,006 + all 39 app routes | **P1** | PROVEN |
| PERF-002 | Landing hero mounts MapLibre (1.04 MB) on ≥768 px viewports | bundle/render | 001 | **P1** | PROVEN |
| PERF-003 | Page shell shifts after async content lands | render/CLS | 001 desktop | **P1** | PARTLY PROVEN |
| PERF-004 | Document TTFB of 3.5–4.8 s for `/sources` on the deployed host | network/infra | 005 (+2 alias rows) | **P1** | HYPOTHESIS |
| PERF-005 | Map workstation blocks the main thread through first commit | render | 006 | **P0/P1** | **FIXED-MEASURED 2026-10-08** (attribution still partial — see §PERF-014 for the measured part) |
| PERF-006 | `InvalidStateError: The source image could not be decoded` ≥10× on the landing page | errors | 001 desktop | P2 | CURRENT |
| PERF-007 | Active vector layers fetch full ArcGIS GeoJSON and validate feature-by-feature | network/render | 006 + every layer-heavy route | **P1** | PROVEN |
| PERF-008 | No source maps in production, while 2.6 MB of third-party maps ship from `public/` | build | all | P2 | PROVEN |
| PERF-009 | One `<title>`/canonical for all routes; identity pages left indexable | seo | all public | P1 | PROVEN (=SEO-003/001) |
| PERF-010 | `useVerifiedLocations` reads an unfiltered collection once **per layer instance** | network/N+1 | 006 + app routes | **P1** | PROVEN |
| PERF-011 | `imported_geojson` features fetched per document inside a live listener | network/N+1 | 006 | **P1** | PROVEN |
| PERF-012 | Auth claim resolution polls up to 30 token refreshes + 30 Firestore reads | network | all signed-in routes | **P1** | PROVEN |
| PERF-013 | Preference load is a 3-hop sequential waterfall with a 4th write | network | all signed-in routes | P2 | PROVEN |
| PERF-014 | `useRef(getSavedMapSessionState())` re-parses localStorage on **every render** of a 7,210-line component | render | 006 | P2 | **FIXED-MEASURED** (reads 35–54 → 1; +7–13 per 10 renders → +0) |
| PERF-015 | Global `XMLHttpRequest`/`fetch` patch runs on every tile request | side-effect | 006 + hero | P2 | PROVEN |
| PERF-016 | `manualChunks` pins all of `@turf/*` into one bucket; two functions drag 372 kB | bundle | 001, 006 | P2 | PROVEN |
| PERF-017 | Single-flight guard re-initialises per render and IndexedDB connections are never closed | correctness/leak | 006 + prefs | P2 | **SHIPPED, NOT MEASURED** — the code path is user-gated; a guest `/app/map` never opens `capewise_offline_db` (`09` §OPT-034 Result) |
| PERF-018 | Generated CSS is 328 kB for a Tailwind v4 app with no `@source` bounds | bundle | all | P2 | **HYPOTHESIS** |
| PERF-019 | Landing fetch helpers have no timeout, abort, or response cache | network | 001 | P3 | PROVEN |
| PERF-020 | Glyphs/sprite served from MapLibre's **demo** host, preconnect-only | network/ops | 001, 006 | **P1** (was P2; raised 2026-10-08 on measured request cost) | PROVEN |
| PERF-021 | Lazy third-party CSS flips a decorative absolute canvas into the document flow (landing CLS 0.2707) | render/CLS | 001 | **P1** | **VALIDATED** 0.2707 → 0.0077 — register row added 2026-10-08; the section existed without one |
| PERF-022 | Google Maps key rejects non-allowlisted referrers → console error + Best Practices penalty | errors/best-practices | 006 (local origins only) | P3 (was P2; demoted by origin census) | **RESOLVED-AS-DEV-ONLY** — 0/22 published reports affected |
| PERF-023 | Workstation connection-health probe fires on public routes that render no consumer of it | network/waste | 001, 002, 003, 004 (+ `/app/*` every 5 min) | P3 | PROVEN (scope corrected same day — see section) |
| PERF-024 | Workstation basemap pulls a **fourth** Esri host — the audit's largest unregistered third-party payload | network/payload | 006 (+007 3D, story-map style) | P2 | PROVEN (host never registered before 2026-10-08) |

---

## PERF-000 — the machine was not quiet enough to measure on
**Category** validity · **Severity** P1 · **Pages** all
**Evidence** `/proc/loadavg` = `14.41 17.00 12.43` with `nproc` = 12 while reports were produced; two
resident Lighthouse Chromiums (`/tmp/lighthouse.*`), one GPU process at 475 % CPU.
**Measured impact** `mainthread-work-breakdown` "Other" 15,012 ms against 403 ms script evaluation on
PAGE-002 desktop; TBT 11,136 ms desktop vs 399 ms mobile for the same page — physically inverted.
**Root cause** OS thread starvation entering the trace as long tasks that belong to no bundle.
**Proposed fix** load gate in `scripts/qa/perf-matrix.mjs`: wait until `loadavg(1) < nproc×0.5`, stamp
every run with the load it saw, and refuse to publish a median whose spread exceeds 25 %.
**Benefit** every other finding becomes trustworthy; before/after becomes possible at all.
**Complexity** S · **Regression risk** none (tooling only) · **Depends on** nothing. Blocks PERF-004,
PERF-005 attribution and all of §4 of `08-LIGHTHOUSE-BASELINE`.

## PERF-00A — routes were "measured" that never rendered
**Evidence** `finalDisplayedUrl = /sign-in` for alias rows 009, 010, 021, 025, 029, 037, 038.
**Root cause** `<RequireAuth>` client redirect; anonymous Lighthouse cannot get past it.
**Fix** authenticated harness (Playwright sign-in → CDP → Lighthouse) that asserts `landed === requested`
before a row is accepted, credentials only from gitignored env, never written to artifacts.
**Complexity** M · **Risk** low if the fixture account is read-only; **must not** create or mutate
production data. 36 of 47 inventory rows are dark until this exists.

## PERF-001 — the whole runtime is eager on every route
**Affected** PAGE-001, 002, 005, 006 and, by construction, all 39 authenticated routes.
**Measured impact** `/sign-in` (two inputs) transfers 657 kB, 513 kB JS, of which 195 kB is never
executed; `/` desktop 1,299 kB with 417 kB unexecuted; the Vite-injected preload list
(`dist/index.html:104-113`) pulls `vendor-firebase` 159 kB br + `vendor-ui` 96 + `vendor-react` 72 =
≈327 kB br before the 25 kB entry chunk on a page that paints text.
**Root cause (proven chain)** `App.tsx:70 → contexts/AuthContext.tsx:66,69 → lib/firebase.ts:63-66` and
`AuthContext.tsx:71 → hooks/useMapSessionPersistence.ts:62 → registry/mapLayerRegistry.ts:108-109`, plus
`App.tsx:75 → ImpersonationContext.tsx:45 → services/AuditService.ts:40`, `App.tsx:144 →
WorkspaceContext.tsx:52 → useProjects.ts:52 → lib/firestoreRetry`, `App.tsx:66,68,143 → motion/react,
lucide-react, Radix Toaster`. All static. `lib/firebase.ts:99,155,156` additionally **self-initialise**
auth persistence, Firestore and Storage at import time, before React paints.
**Proposed fix** (a) lazy getters in `lib/firebase.ts` + dynamic `import('@/lib/firebase')` where the
public tree actually needs it; (b) dynamic import of `clearAllMapLocalState` inside the logout handler
instead of a top-level registry import; (c) drop `mapLayerRegistry` from the boot graph.
**Expected benefit** initial JS on public routes from 513 kB → targeted ≤200 kB (07); TBT/TTI on
`/sign-in` and `/` fall with parse+compile work; no behaviour change if done as import-site refactors.
**Complexity** L · **Regression risk M-H**: `AuthContext` is the tenant triangle's client half — a lazy
import must not delay claims resolution or allow a render before role state exists. Guarded by the
existing authorization tests and a re-run of the a11y/SEO probes (focus + metadata must not change).
**Depends on** PERF-000 (otherwise the win is unmeasurable).

## PERF-002 — the marketing page ships a WebGL engine
**Measured impact** PAGE-001 desktop: `vendor-gis` (1,040 kB raw / 231 kB br) requested at priority High
with `vendor-gis-*.css` at VeryHigh; 146 kB of it unexecuted; 335 requests of which Esri 158 +
`demotiles.maplibre.org` 127. Mobile same route: none of it — 42 requests.
**Corrected 2026-10-08 by three deployed repeats (`08` §7.3):** the desktop request total is **778 / 912 /
997** (median 912, spread 28.1 % → row REJECTED), of which **743 / 877 / 962 are third-party**. So the
"335" above was one observation of a quantity that has no stable value, and it understates the desktop cost
by ~2.3–3×. The mobile figure is the stable one: **44 in all three repeats** (42 in the 2026-10-07 sample —
a two-request difference, not a different page), because the mobile hero never mounts the map.
**Root cause (proven)** `HeroSection.tsx:111` lazy-mounts `TerrainHeroMap`, which at
`TerrainHeroMap.tsx:62` does `import * as maplibregl` (+`:63` CSS, `:64` config); the scene decision at
`HeroSection.tsx:127-138` returns `"fallback"` under `max-width: 767px` (`:130`).
**Proposed fix** replace the decorative hero canvas with a static/pre-rendered visual or a prefetch-on-idle
chunk; if a live map is a product requirement, self-host its style and gate it behind interaction.
**Benefit** removes the hero's tile/glyph traffic and the largest single chunk from the public page;
FCP/SI/LCP on `/` desktop and the TTI floor. Size of the win, stated honestly: all three repeats put the
page's **third-party** request count at 743–962, but that total spans every external origin, and the only
per-host split on record is the 2026-10-07 sample (Esri 158 + `demotiles` 127 = 285). So this task provably
removes the tile-host traffic and the MapLibre module loads; how much of the larger third-party number is
tile-originated is **UNATTRIBUTED** until the harness counts requests per host.
**Complexity** M · **Regression risk**: this is a *brand* element — a product decision, not a pure perf
change. Flag for owner approval; do not silently downgrade the hero. **Depends on** PERF-000, PERF-020.

## PERF-003 — shell reflow produces the worst CLS in the audit
**Measured impact** PAGE-001 desktop **CLS 0.258** vs mobile 0.022; shift node
`<div class="relative z-[2] flex min-h-screen flex-col">`.
**Root cause** partial: the shifting element is the page shell, and the async arrival most likely to move
it is the hero scene swap (PERF-002) — the same viewport asymmetry. Attribution is **PARTLY PROVEN**:
needs the trace's shift timing vs the hero mount timestamp.
**Fix** reserve space (explicit height/aspect for the hero slot), and stop swapping layout after paint.
**Benefit** CLS 0.258 → <0.10 on the page every prospect sees. **Complexity** S-M. **Risk**: layout change
visible to users; verify mobile/desktop at 360/768/1024/1350. **Test** re-run CLS + read
`layout-shifts` node list; must show the shell no longer shifting.

## PERF-004 — multi-second document TTFB, probably not the app
**Measured impact** PAGE-005 mobile 3,468 ms / desktop 4,816 ms document TTFB; PAGE-001 245/66 ms;
PAGE-006 58/318 ms. Same origin, same build.
**HYPOTHESIS** CDN/edge variance or a per-route cold path, not application code — supported by the local
preview answering in 4 ms for the same artifact (08 §5).
**Test** 5 sequential `curl -w '%{time_starttransfer}'` per public route from this host, plus the same
matrix row repeated 3× on a quiet machine. If TTFB tracks route rather than time, look for a hosting
rewrite/cache difference; if it tracks time, it is network and must be reported as out of scope rather
than "fixed" in the frontend.

## PERF-005 — the map workstation is unusable for ~60 s on mobile
**Measured impact** PAGE-006 mobile: LCP 12,804 ms with **251 ms TTFB + 8,822 ms element render delay**,
TBT 43,114 ms, TTI 60,973 ms, script evaluation 9,668 ms, 20+ long tasks, `vendor-gis` the largest
`bootup-time` contributor and named in `long-tasks` (495 ms tasks, first at t≈58.8 s). The LCP element is
a **paragraph** ("Enterprise spatial analytics", 278×156 px) — the canvas never becomes LCP.
**Root cause** the first commit does work that is not needed to make the panel legible. Candidate
contributors, each proven to exist, attribution between them **UNRESOLVED** without a trace:
PERF-007 (GeoJSON + per-feature validation), PERF-010/011 (collection fan-out), PERF-014
(per-render localStorage parse), PERF-015 (per-tile XHR patch), PERF-016 (turf bucket), plus
`mapLayerRegistry.ts:204,1281,1296,1300,1361,1407` module-scope derives.
**Fix** measure first (trace with long-task attribution on a quiet machine), then move non-visible work
out of the commit: keep the existing `requestIdleCallback` canvas gate (`MapPage.tsx:575-592`, already
correct), defer layer data until a layer is visible, and stop computing at import time.
**Benefit** the single largest user-facing win in this audit. **Complexity** L-XL. **Risk**: the map is
the product; deferring layer load changes what a user sees at t+2 s — must be verified visually, not just
by TBT. **Depends on** PERF-000, PERF-00A.

## PERF-007 — layers download whole GeoJSON instead of tiles, then validate every feature
**Evidence (proven)** `ActiveVectorLayer.tsx:88` defaults `useVectorTiles = false` → `:91`
`useVectorLayer(config, !useVectorTiles)` → `useVectorLayer.ts:446,452` GeoJSON path; per-feature loop
`ActiveVectorLayer.tsx:96-120`, rendered per layer at `MapPage.tsx:5599-5601`. Meanwhile
`geojson-vt`/`supercluster`/`vt-pbf` are **not in the client boot path at all** — only
`src/backend/vectorTiles.ts:61-63` imports them.
**Impact** the 1,346 kB / 103-request mobile load and a share of the render delay.
**Fix** flip the default to tiles (or pass it from `MapPage`) after confirming the tile endpoint serves
the same layers. **Benefit** payload and main-thread both. **Complexity** M — needs the server-side tile
path verified (the reconcile workflow independently found the tile endpoint is unauthenticated and
un-tenant-scoped: that is a **security** finding, not this audit's to fix, and it must be resolved before
routing more traffic through it). **Risk**: visual parity between GeoJSON and tiled rendering.

## PERF-010/011/012/013 — four Firestore access patterns that multiply per unit of UI
- **PERF-010** `useVerifiedLocations.ts:63-64` runs `query(collection(db,'verified_locations'))` with no
  filter, no cache, `useEffect(...,[])` (`:60,:73`) — and it is called from `useVectorLayer.ts:371`, i.e.
  **once per layer instance**. Cost scales with layer count, not data.
- **PERF-011** `useImportedGeoJsonLayers.ts:69-76`: inside a live listener,
  `snapshot.docs.map(async doc => getDocs(collection(db,'imported_geojson', doc.id, 'features')))` —
  classic N+1, eagerly imported by `MapPage.tsx:261`.
- **PERF-012** `AuthContext.tsx:221-287`: `maxAttempts = 30`, each attempt `getIdTokenResult(true)`
  (`:230`) + `getDoc(user_profiles/uid)` (`:249`) + 200 ms sleep (`:285`), no abort, no cache. Up to 30
  forced token refreshes and 30 reads for one user. Replace with a single `onSnapshot`.
- **PERF-013** `useLayerPreferences.ts:156 → :192 → :194 setDoc → :198 re-read`, with an awaited IDB read
  (`:144`) before it and an awaited IDB write (`:208`) before `setPreferences`. Two documents are
  candidates and could be `Promise.all`'d.
**Fixes** are local and mechanical; each removes round-trips on the critical path of every signed-in
route. **Severity** P1 (010, 011, 012), P2 (013). **Risk** low-medium; auth changes (012) touch the
claims triangle and must keep the "no unauthenticated render of privileged UI" invariant, verified against
the existing authorization tests.

## PERF-014 — a 7,210-line component re-parses storage on every render
`MapPage.tsx:491` `useRef(getSavedMapSessionState())` — the argument is evaluated on **every** render
whatever `useRef` semantics; that function does `getItem` + `JSON.parse` + `Array.from(new Set(…map()))`
(`useMapSessionPersistence.ts:100-131,:124`) inside a component with 44 effects
(`MapPage.tsx:512…3418`) and viewport-driven state. Fix: `useRef<T>()` + initialise-if-empty.
**Complexity** XS. **Risk** none. **Benefit** removes a parse from each render of the hottest component.

## PERF-015/016/017/019/020 — smaller structural items
- **PERF-015** `main.tsx:58 → apiConfig.ts:120-138` rewrites `XMLHttpRequest.prototype.open` with a
  `startsWith` + `replace` per request, and wraps `fetch` (`:88`) — on the tile hot path, for every layer.
  Resolve the base once at module scope and bypass when unset.
- **PERF-016** `vite.config.ts:130-135` buckets every id containing `/@turf/` into one chunk with a
  priority pin at `:211`, so `LandingMiniMap.tsx:54-55` (two functions) drags 372 kB;
  `MapPage.tsx:336-353,355` imports the `@turf/turf` barrel and rebuilds the namespace object, defeating
  isolation. Fix: subpath imports + separate turf group. **Also note**: `MapPage.tsx:336` barrel-style
  import is exactly the pattern AGENTS.md §9/`ENGINEERING-CHECKLIST` warns about.
- **PERF-017** `useLayerPreferences.ts:89` declares `let syncInFlight = false` **inside** the hook body,
  so the documented single-flight guard (`:86-88`) resets every render; `preferencesIndexedDB.ts:51`
  `openDB()` is re-invoked at `:75,:97,:118,:146,:168,:196` and never `close()`d. Correctness bug with a
  performance tail. Two independent `useLayerPreferences` instances also run on `/app/map`
  (`MapPage.tsx:485` and `EnvironmentalContext.tsx:57`, the latter mounted for all routes via
  `App.tsx:197`) duplicating the whole preference path.
- **PERF-019** `HeroSection.tsx:630-641` bare `fetch(url)`, and `LiveMvpGisCard.tsx:169-174` re-fires per
  `current.suburb` change with only a `.catch` — no timeout, no abort, no cache. Note: the GIS *card*'s
  hotspot data is fixture-resolved (`ServiceHotspotService.ts:140-141`), so this is about the other
  landing fetches, not tiles.
- **PERF-020** glyphs + sprite point at `demotiles.maplibre.org` (`MapPage.tsx:3562-3563`, also
  `storyMapStyle.ts`); `index.html:33-37` deliberately offers preconnect only, so per-glyph-range `.pbf`
  requests start after style resolution — inside the 8.8 s render delay. Self-host glyphs/sprite; preload
  the two constant ranges.
  **Severity raised P2 → P1 on 2026-10-08, on measurement.** Three deployed repeats of PAGE-001 desktop
  counted **743 / 877 / 962 third-party requests per load** (`08` §7.3); that spread (28.1 %) is what makes
  the landing page's desktop request count fail OPT-004's repeatability rule and is why `07` withdrew its
  desktop ceiling. Before this, the host was flagged only as an uptime / attribution risk; it is now also
  implicated in the measured instability. **Scope limit stated, not assumed:** 743–962 covers *all* third-party
  origins; the per-host share belonging to `demotiles.maplibre.org` is unmeasured in the repeats, the only
  split on record being the 2026-10-07 sample's 127 of 335.

## PERF-006, PERF-008, PERF-009, PERF-018 — remaining items
- **PERF-006** `errors-in-console` (PAGE-001 desktop, BP 96): ≥10×
  `InvalidStateError: The source image could not be decoded.` Reproduced only on desktop, matching the
  hero mount of PERF-002 — **HYPOTHESIS** it is hero/MapLibre image or sprite decoding. Test: re-run with
  the hero scene forced to `fallback` and check the console audit; if the error disappears it is the hero.
- **PERF-008** `valid-source-maps` fails in **all 22 reports**: app chunks ship without maps. Meanwhile
  `public/maplibre-gl-shared.mjs.map` (2.5 MB) and `…worker.mjs.map` (86 kB) are deployed simply because
  they sit in `public/`. Not a secret leak; a debuggability gap plus pointless public weight.
- **PERF-009** metadata is identical on every route and identity/app pages are left indexable
  (=SEO-001/003/007). Owned by [04](./04-SEO-AUDIT.md); listed here so one fix covers both.
- **PERF-018** the emitted stylesheet is 328,588 bytes, a single render-blocking
  `<link rel="stylesheet">` (`dist/index.html:114`). **HYPOTHESIS**: Tailwind v4 auto-source scanning
  includes build and doc output (`src/index.css:59` has only `@import "tailwindcss"`; no
  `tailwind.config.*`; `.gitignore:7` ignores `dist/` but not `dist-perf/`, and `:82` force-un-ignores
  `!docs/**/*.md`). Test: instrument one build with explicit `@source` bounds and compare byte counts.
  Not a license to touch the token contract — if the ceiling is real, the fix is scannable paths, not CSS.

## What this file deliberately does not claim
No fix has been implemented. No finding was promoted from a single contaminated timing value. The
authenticated surface is essentially unmeasured (36 rows), so "the app is slow/because of X" for any of
those routes is **not** an available conclusion yet.

### PERF-021 · Lazy third-party CSS flips a decorative absolute container into the document flow

**Category** rendering stability / CSS delivery · **Severity P1** · **State VALIDATED (2026-10-07)**

**Affected** PAGE-001 `/` (desktop; mobile renders the `ReducedMotionFallback` branch so it never
mounts MapLibre). Any route that mounts a MapLibre map inside a Tailwind `absolute` container inherits
the same latent defect once its chunk CSS lands.

**Measured impact** `/` desktop CLS **0.2707**, of which one entry is **0.2696** at 1055 ms — the worst
single measured layout shift on any public route in this audit. Hero copy displaced 400 px downward and
the hero section's own height dropped 2671 → 2271 px after the fix (the phantom in-flow block disappears;
total document height after the fix is 11716 px — the pre-fix total was not recorded, so no delta is
claimed for it). Post-fix CLS over 8 desktop runs: **median 0.0077, range 0.0027–0.0080** (the spread is
the webfont swap, which sometimes lands outside the 6 s settle window).

**Evidence** `.qa/cls-attrib.mjs` (layout-shift sources with prev/next rects + ancestor chain):
`div[relative z-[2] flex min-h-screen flex-col]` prev `y=81 h=819` → next `y=481 h=419` (bottom pinned
at 900 by `section[overflow-hidden]`). `.qa/cls-cause.mjs` (MutationObserver ≥120 px):
`@912ms <div class="maplibregl-canvas-container"> h=400`. Build evidence:
`grep -o '\.maplibregl-map{[^}]*}' dist/assets/*.css` →
`dist/assets/vendor-gis-B8-mEBLf.css: .maplibregl-map{…position:relative;overflow:hidden}`.
Code: `src/components/landing/TerrainHeroMap.tsx:581` (container class), `:63` (CSS import inside the
lazy chunk), `src/components/landing/HeroSection.tsx:266-277` (`React.lazy` + `Suspense fallback={null}`).

**Root cause** Cascade order, not layout math. `.maplibregl-map` and Tailwind's `.absolute` are both
single-class selectors, so the later-applied stylesheet wins. Because the MapLibre stylesheet is
imported from a lazily loaded component, Vite emits it as a separate chunk CSS injected at ~0.8 s —
first paint is correct, then the page re-lays-out.

**Fix (shipped)** `absolute` → `absolute!` on the map container, i.e. `position:absolute!important`,
which outranks the vendor rule at every point in the load timeline. MapLibre's own children
(`.maplibregl-canvas-container`, markers, controls) are absolutely positioned against this container,
and `position:absolute` establishes that containing block exactly as `relative` does, so rendering is
unchanged (verified by screenshot + canvas geometry).

**Alternatives rejected** (a) importing `maplibre-gl.css` eagerly in `index.css`/`main.tsx` — would
make the flip happen at first paint instead of at 0.8 s, i.e. still wrong layout plus render-blocking
CSS on every route; (b) reserving hero slot height in `HeroSection.tsx` — treats the symptom, and that
file is under concurrent edit by another pass (§18.4); (c) wrapping the map in a second absolutely
positioned div — extra DOM for the same guarantee.

**Regression risk** XS, contained to the landing hero. Re-checked: a11y 0 forbidden nodes, no console
errors, canvas sized 1350x2271, hero copy legible over the mesh.

**Rollback** revert the class to `absolute` (one token) — CLS returns to 0.2707.


### PERF-022 · Google Maps key rejects the localhost referrer, emitting a console error on every local `/app/map` run

**Category** best practices / developer experience · **Severity P3** — downgraded from P2 on 2026-10-08 by the
origin census below · **State RESOLVED-AS-DEV-ONLY (2026-10-08)**

**Affected** PAGE-008 `/app/map` and any route that mounts `@vis.gl/react-google-maps`, **when the page is
served from a localhost origin**. The `@googlemaps` JS API key's HTTP-referrer allowlist covers the two
production origins and, per `AGENTS.md` §12, localhost dev ports — but this run came from a
`vite preview` origin (`http://localhost:4188`), which the key rejected.

**Evidence** 2026-10-08, `node scripts/qa/verify-lazy-regressions.mjs http://localhost:4188` against the
existing `dist/` build (system Chrome, anonymous session). Harness console tally: `console errors total: 2`,
`pageerrors total: 0`:

```
[0] Failed to load resource: the server responded with a status of 404 (Not Found)
[1] Google Maps JavaScript API error: RefererNotAllowedMapError
    https://developers.google.com/maps/documentation/javascript/error-messages#referer
```

**Root cause** Not application code. It is the key's referrer restriction in Google Cloud Console relative to
the origin the browser is loading from. No app-side fix is proposed and none should be made: relaxing the
allowlist to make a score happier would widen who can spend the key, which is the wrong trade (§NO SCORE
GAMING).

**Origin census (settles the question the first draft left open)** The first draft of this finding was filed
**P2 / measurement methodology** on the claim that it "silently contaminates every Best Practices comparison
taken from a local origin". That rationale was unverified, so it was tested by reading `finalDisplayedUrl` out
of every stored report rather than by re-running anything:

```
node -e 'const fs=require("fs");const d="docs/performance/artifacts";const f=fs.readdirSync(d)
  .filter(n=>/^lh-page-.*\.json$/.test(n));const h={};for(const n of f){const j=JSON.parse(
  fs.readFileSync(d+"/"+n));const u=new URL(j.finalDisplayedUrl);h[u.host]=(h[u.host]||0)+1}
  console.log("files:",f.length,"-> hosts:",JSON.stringify(h))'

files: 22 -> hosts: {"capewise-fd-dev.web.app":22}
```

**All 22 baseline reports were taken against the deployed origin. Zero localhost rows.** So no Best Practices
score published in `08-LIGHTHOUSE-BASELINE.md`, `10-LIGHTHOUSE-AFTER.md` or `11-BEFORE-AFTER.md` was affected
by this error, and the P2 justification was wrong. Severity is **P3 / developer experience**: the defect is
real, but its measured blast radius on this audit is nil and its user impact is confined to developers
running the app from an origin the key does not allow.

**What it does still apply to** (a) any future run taken from a preview or dev origin — the 2026-10-08
lazy-regression harness above is exactly such a run and did carry the error; (b) developers on localhost,
whose `/app/map` console shows `RefererNotAllowedMapError` and whose map may not render. Neither is a
published-score problem.

**Action required** Record the origin (host + port) next to every run in `08`/`10`, and before comparing Best
Practices across passes confirm both runs share an origin class. OPT-001 added per-run provenance for exactly
this reason; this census is the first time it was actually consumed. The old open question — which rows in
`08`/`10` were localhost-origin — is **RESOLVED: none were.**

**Production status: VERIFIED CLEAN on the one route tested (2026-10-08).** The test named above was run —
`node scripts/qa/verify-lazy-regressions.mjs https://capewise-fd-dev.web.app` (system Chrome, anonymous
session; `/app/map` is guest-allowed, `src/App.tsx:223` has no `RequireAuth`, so the Maps API does load):

```
=== LAZY CONVERSION REGRESSION — https://capewise-fd-dev.web.app/app/map ===
  baseline: map canvas present=1 boundary=false
  pageerrors total: 0
  console errors total: 0
  map canvas still present: YES
```

Zero console errors from the deployed origin, and no `RefererNotAllowedMapError`. So the key's referrer
allowlist **does** cover `capewise-fd-dev.web.app` and the error is confined to origins the key has never been
configured for. Scope of this verification: **one route, one origin, n=1.** Console-error *presence* is
deterministic and load-insensitive (unlike the timings in PERF-000), so the absence result is trustworthy for
this pass; it is not a claim that every deployed route is console-clean.

The same pass reproduced the identical three `NOT RENDERED` rows seen locally (`SourceManager`,
`SpatialCommandBar`, `CoreMapViewer(3D)`) — already explained as auth/gated boundaries, not regressions.

---

### PERF-023 · The workstation connection-health probe runs on public routes that render no consumer of it

**Category** network waste · **Severity P3** · **State PROVEN** (scope corrected the same day it was filed — see
"Scope correction" below) · **Discovered** 2026-10-08 while recomputing `02` §4 per-host from the raw reports

**Affected** PAGE-001 `/`, PAGE-002 `/sign-in`, PAGE-003 `/sign-up`, PAGE-004 `/register-tenant` — plus one
extra probe cycle per 5 minutes of dwell on every route, including these four.

**Evidence (network)** `02` §4's per-host table, recomputed from `docs/performance/artifacts/lh-page-001-*.json`
and `lh-page-002-desktop.json`: `services6.arcgis.com` issues **2 requests / 8 kB** on `/sign-in` desktop and on
`/` mobile — routes on which no MapLibre instance and no map layer exists. The only code in the repo that
requests `services6.arcgis.com` outside the map is the health probe:
`src/contexts/ConnectionHealthContext.tsx:86` (`${CCT_OPEN_DATA_CONFIG.parcelsEndpoint}?f=json`) and `:93`
(`zoningEndpoint}?f=json`), i.e. two of the four entries in `INITIAL_SERVICES` (`:75-104`). The other two are a
Firestore check and `/api/health` (`:100`).

**Evidence (code)** The provider is mounted above the entire route tree at `src/App.tsx:195` (closing at `:308`),
so it exists on every route regardless of whether anything reads it. Its effect (`:234-251`) schedules
`checkAllServices()` on `requestIdleCallback(..., { timeout: 8000 })` at mount and then re-runs the whole set on
`setInterval(..., 5 * 60 * 1000)`. `checkAllServices` is an unconditional `Promise.all` over all four services
(`:227`) — there is no per-route gating and no consumer check.

**Root cause** A provider mounted for convenience at the app root, not for need. The probe's *payload* is small;
the defect is that it is **unconditional**, so anonymous marketing traffic pays a third-party round trip to an
ArcGIS host that the page never displays anything from.

**Scope correction — stated because the first draft of this finding was wrong.** The finding was initially going
to be written as "no public route consumes this context". That is false and was disproved before publishing:
`/sources` (PAGE-005) and `/sources/:sourceId` (PAGE-007) are **inside `PublicLayout`** (`App.tsx:213,214` — no
`RequireAuth`) and both render live consumers of it: `src/pages/SourcesPage.tsx:238` mounts
`<ConnectionDashboard />` and `:260` a `<DataStatusBanner>`, and `src/pages/SourceDetailPage.tsx:101,107` render
`DataStatusBanner`. So the probe **belongs** on `/sources`; the waste is confined to the four public routes that
render neither component. This is the same class of error as the PERF-022 P2 demotion — a plausible-sounding
"no consumer" claim that one grep overturns.

**Negative check, run because the correction above showed how easy this is to get wrong.** No transitive consumer
reaches the four affected routes: a scan of `src/components/landing/`, `src/pages/LandingPage.tsx`,
`SignInPage.tsx`, `SignUpPage.tsx`, `RegisterTenantPage.tsx` and `src/layouts/PublicLayout.tsx` for
`DataStatusBanner|ConnectionDashboard|ProvenanceCard|useConnectionHealth` returns **zero files**. The only other
`DataStatusBanner` render site reachable through a wrapper is `ProvenanceCard.tsx:62-64`, and its consumers are
`SourcesPage.tsx`, `app/ParcelDetailPage.tsx`, `app/AreaDetailPage.tsx` and
`components/compare/LiveCompareColumn.tsx` — the last reachable only from `/app/compare` (`App.tsx:272`,
`RequireAuth`).

**Why this matters more than 8 kB — the prohibited fix.** The obvious remediation is "move
`ConnectionHealthProvider` from `App.tsx` into `AppLayout`". **Do not do that.** `useConnectionHealth()` throws
when the context is undefined (`ConnectionHealthContext.tsx:284-288`: `throw new Error('useConnectionHealth must
be used within a ConnectionHealthProvider')`), and `DataStatusBanner` / `ConnectionDashboard` call it
unconditionally (`:83`, `:52`). Removing the provider from above `PublicLayout` would therefore **crash
`/sources` and `/sources/:sourceId`** — two publicly indexed pages, one of which (`/sources`) is the page that
already carries PERF-004's 3.5–4.8 s TTFB. Turning a P3 network saving into a P0 white screen on an indexable
page is exactly the trade the NO-SCORE-GAMING rule forbids. Any fix must keep the provider reachable by every
route that consumes it.

**Measured cost, bounded honestly.** 2 requests + 1 `/api/health` per load on four public routes, repeated every
5 minutes while the tab stays open. Not claimed: any effect on LCP, TBT or CLS. These requests are issued from
idle-time callback (`:234-251`), are 8 kB total, and no row in `08` was measured with and without them, so
asserting a timing benefit here would be fabrication. The finding is a **request-count and third-party-dependency**
finding, not a Core Web Vitals finding.

**Proposed fix (PROPOSED, not implemented)** Gate the probe on the presence of a consumer rather than relocating
the provider — e.g. have the effect no-op until a consumer registers with the provider (a ref-counted subscribe
in context), so `/` and the auth pages never fetch, while `/sources` and `/app/*` behave exactly as today. This
keeps `App.tsx:195` untouched and cannot crash a consumer. Owner: **OPT-053** in
[09-PERFORMANCE-IMPLEMENTATION-PLAN](./09-PERFORMANCE-IMPLEMENTATION-PLAN.md).

**Complexity** S · **Regression risk** M — the risk is not the network change, it is the provider/consumer
contract; a naive move is a crash, and the ref-count must also keep `checkAllServices` manual re-check working for
`ConnectionDashboard` (`:52`).

**Validation** `02` §4 per-host recount must show `services6.arcgis.com: 0` on `/` and `/sign-in` while still
showing `2` on `/sources`; `/app/map` unchanged; no new console errors; `test:quality` green.

---

### PERF-024 · The workstation's largest third-party payload sits on a host no register, budget or finding named

**Category** network / payload · **Severity P2** · **State PROVEN** · **Discovered** 2026-10-08 by the same
per-host recompute that produced PERF-023

**Affected** PAGE-006 `/app/map` (both viewports); the same host is also declared for `/app/map3d`
(`Map3DPage.tsx:248,256`) and for the landing story-map style (`storyMapStyle.ts:59,67`, which did **not**
request tiles in any archived run — `02` §4 shows `services.arcgisonline.com = 0` on `/`).

**Evidence (measured)** `02` §4, sum-asserted rows: `/app/map` desktop = **48 requests / 536 kB**,
`/app/map` mobile = **16 requests / 201 kB** from `services.arcgisonline.com`. That is the single largest
third-party payload on the application's most important route — roughly 4× the `demotiles.maplibre.org` cost on
the same page and the only tile host the workstation uses at all.

**Evidence (code)** The basemap picker at `MapPage.tsx:4776-4803` is **one** `<Source type="raster">` whose tile
URL is selected by `baseMap` / `mapTheme`: `World_Imagery` (`:4781`), `World_Dark_Gray_Base` (`:4785`),
`World_Street_Map` (`:4787`) and `World_Light_Gray_Base` (`:4788`) are all on
`services.arcgisonline.com`; only `terrain` (`:4783`) leaves it (`tile.opentopomap.org`). A second source,
`World_Boundaries_and_Places` labels (`:4809`), mounts **only** when `baseMap === 'hybrid'` (`:4805`).

**Why the audit missed it** This is a *reporting* root cause, not a code one. `02` §4's previous column was
labelled "Esri ArcGIS" and was computed from the **landing** reports, where the value is
`server.arcgisonline.com`. Two Esri hosts with names one character apart were collapsed into one bucket, so the
workstation's actual tile host was never visible in any table — and a dependency that appears in no table appears
in no budget and no task. `07`'s third-party ceiling and `06`'s PERF-007 (vector GeoJSON) both silently excluded it.

**The distinction that matters for severity**: this is **necessary functionality**, not waste. The basemap *is*
the map. Removing it or swapping it to a placeholder to reduce a number would be the exact score-gaming the
brief prohibits, and the picker is user-visible state (`AGENTS.md` §4 persists `baseMap`). So P2, not P1.

**One real, cheap asymmetry found while filing this** — the preconnect list is inverted relative to the cost.
`index.html:38-40` preconnects `services.arcgisonline.com` (48 tiles on one route), `services6.arcgis.com` (the
probe, 2 tiles everywhere) and `demotiles.maplibre.org`. It does **not** preconnect
`server.arcgisonline.com` — the host that fires **156 tile requests** on the landing page desktop
(`02` §4). The host with the largest fan-out in the whole audit is the one with no connection warm-up.
**PROPOSED CHANGE**: add `<link rel="preconnect" href="https://server.arcgisonline.com" crossorigin />` beside
`:38-40`. That is a head-only change to a tile origin already in use; it does not hide content, change rendering
or affect a11y/SEO. It must still be measured, not assumed — `07`'s own caveat is that head hints without a
before/after trace are decoration.

**Also unresolved by this finding**: Esri World Basemap terms require visible attribution. Whether `/app/map` and
`/app/map3d` render the required Esri/Maxar attribution string for these raster sources was **not checked** and
is not claimed either way. It belongs to the same task, as a check before any change to the basemap sources.

**Owner**: **OPT-054** in [09-PERFORMANCE-IMPLEMENTATION-PLAN](./09-PERFORMANCE-IMPLEMENTATION-PLAN.md).
**Complexity** XS (one link element + one attribution check) · **Regression risk** XS — a preconnect to a host
already contacted cannot break rendering; the only failure mode is a wasted connection, which is measurable.
