<!--
FILE: docs/performance/06-PERFORMANCE-FINDINGS.md
PURPOSE: Consolidated cross-site root causes. Shared architecture problems are stated once with their
  affected-page range, instead of being re-reported per route. This is the input to
  09-PERFORMANCE-IMPLEMENTATION-PLAN.md; no finding here may become a task without evidence.
LAST-VERIFIED: 2026-10-30 (Task 1 addendum only; historical baseline verified 2026-10-08).
  Historical measurement evidence: artifacts/diagnostics/{metrics.tsv,by-file.tsv,diagnostics.json}
  (reduced from 22 Lighthouse 13.5.0 reports). Code evidence: static import/behaviour trace of
  src/main.tsx, src/App.tsx, src/contexts/*, src/hooks/*, src/components/landing/*, src/registry/*,
  src/pages/app/MapPage.tsx, vite.config.ts, index.html, dist/index.html, public/sw.js.
CHANGE NOTES:
  - 2026-10-30: Added a scoped PERF-005 startup addendum for the redundant WebGL
    probe removal and unavailable-WebGL2 fallback regression; historical metrics remain unchanged.
  - 2026-10-08 (PERF-029 **Step 2 IMPLEMENTED + VALIDATED**, and the first Step-2 attempt falsified): the hero's
    `map.on('load')` gate in `TerrainHeroMap.tsx:478-540` is now an idempotent `runReadySideEffects()` on `load` +
    `styledata` + `sourcedata`, opened only by a content-specific predicate (`getLayer('hero-labels')` plus
    `isSourceLoaded` for `hero-parcels`/`hero-flows`). Measured on a **same-tree** before/after pair
    (`artifacts/hero-map/ab36-pair.json`, two builds of one tree differing only in that file): `getTerrain()`
    `null` → `{source:'demotiles-terrain',exaggeration:0.8}`, `hero-analysis-ring-fill`/`-stroke` MISSING → visible,
    camera `INITIAL_CAMERA` z10.8 → `SETTLE_CAMERA` z14/pitch 55/`[18.4241,-33.9249]`, identical at 14 s and 30 s, with
    the six overlay layers and all nine `aria-pressed` values unchanged. **Withdrawn as the remediation:** the
    `isStyleLoaded()`+`styledata` gate this section and `09` first proposed *measured dead* (terrain null, ring MISSING,
    z10.8 at 30 s) because the app's style never completes at the shipped camera. **Bounds kept loud:** `map.loaded()`
    and `isStyleLoaded()` are still false at 30 s on both sides — the change removes the dependency, it does not fix
    readiness; `onReady` is an INFERENCE from the ready body completing, not a measurement; the pair's
    `requests.total` is 0 on both sides so the added traffic is unmeasured; and the deployed origin has not been
    re-probed with the fixed build. OPT-058/PERF-028 is genuinely unblocked. Nothing here closes OPT-055/PERF-025,
    PERF-027's 400-vs-0 conflict, or `INITIAL_CAMERA.pitch: 62` (still clamped to 60, still dead).
  - 2026-10-08 (PERF-027 root cause UPGRADED HYPOTHESIS → FACT, and two of my own claims corrected): the `demotiles`
    half is a wrong-key defect in our own source — `TerrainHeroMap.tsx:326-330` passes a tileJSON **document** as a
    `tiles:` template, so no `{z}/{x}/{y}` substitution happens and the page requests one 641-byte JSON 400 times;
    `storyMapStyle.ts:71-77` declares the identical source correctly with `url:`, which proves it is a per-file
    error, not a platform limit. Withdrawn: my "requests issued then aborted" mechanism (they are duplicate
    requests, not aborted) and my checked-and-false suspicion that the DEM might not cover Cape Town (`bounds` are
    global). Left as INFERENCE: whether the hero paints real elevation at all — no pixel evidence yet, so severity
    stays P2 with an explicit "→ P1 if the A/B shows nothing painted". The Esri over-fetch half remains open, and
    Lighthouse 13 exposes no `network-records` items here (probed 0), so it needs a CDP capture.
  - 2026-10-08 (PERF-027): **PERF-027** filed and immediately *attributed*, because the targeted PAGE-001 × 3
    re-run that `02` §4 asked for completed. `/` desktop = 1,104 requests vs `/` mobile = 44, same route and
    build; 1,052 of the desktop requests (95.3 %) are `server.arcgisonline.com` (652 / 80 kB) plus
    `demotiles.maplibre.org` (400 / **1 kB**) while first-party carries 877 of the ~1,207 kB. Kept deliberately
    separate from PERF-024 (`services.arcgisonline.com`, workstation) — that one-character host-pair collision is
    PERF-024's own lesson. Cause stays HYPOTHESIS with two named deciding tests; no fix proposed, and `preconnect`
    is pre-rejected as a non-fix.
  - 2026-10-08 (PERF-025, PERF-026): two findings from the first completed 16-row deployed matrix (`08` §7.4).
    **PERF-025** names the console error that `08` §3 carried anonymously for a day — `InvalidStateError: The source
    image could not be decoded.` on the two desktop rows that render `/`, Best Practices 0.96, absent on mobile, and
    explicitly *not* the retired PERF-022 case. **PERF-026** is `/sources/:sourceId` CLS 0.0964 mobile with a 0.5 %
    run-to-range — the only stable timing-class number in the whole matrix — on a route that had never been
    baselined, cause UNATTRIBUTED because the harness records `shiftElements: []` for it. Both are filed as
    diagnose-first: neither has a proposed fix yet, and PERF-026 states plainly that the obvious remedy
    (reserve layout) was withheld because the shifting node is unknown. Owned by **OPT-055** / **OPT-056**.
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
| PERF-023 | Workstation connection-health probe fires on public routes that render no consumer of it | network/waste | 001, 002, 003, 004 (+ `/app/*` every 5 min) | P3 | **FIXED 2026-10-09 (OPT-053)** — was PROVEN, scope corrected same day; see section |
| PERF-024 | Workstation basemap pulls a **fourth** Esri host — the audit's largest unregistered third-party payload | network/payload | 006 (+007 3D, story-map style) | P2 | PROVEN (host never registered before 2026-10-08) |
| PERF-025 | Landing page at desktop viewport throws `InvalidStateError: The source image could not be decoded` on the deployed host | errors/best-practices | 001 desktop (and 008, which lands on the same document) | P2 | **ROOT CAUSE NAMED 2026-10-08**: the hero's `demotiles-terrain` `raster-dem` source declares `tiles: ['https://demotiles.maplibre.org/terrain-tiles/tiles.json']`, so every "tile" MapLibre fetches is a tileJSON **document**, not an image, and image decode fails on each one. Reproduced with **zero app code**: `.qa/ab31` arm 3 (two ESRI rasters + that DEM + `hillshade`) logged **19** `The source image could not be decoded` errors over 87 `demotiles.maplibre.org` requests, while the identical arm with a real `{z}/{x}/{y}.png` template logged **0** decode errors (`docs/performance/artifacts/hero-map/ab33-demgate.json`). PROVEN on deployed origin; visible-content impact still unchecked. **Scope widened by direct endpoint probing 2026-10-08 18:50 SAST — the plan's proposed fix is partly falsified:** the source's own TileJSON advertises `tiles: ["…/terrain-tiles/{z}/{x}/{y}.png"]`, `bounds [-180,-85.05,180,85.05]`, `maxzoom 12`, and that advertisement is **false**. Probes: `0/0/0.png` → 200 `image/png` 1907 B; `3/4/2.png` → 200 2617 B; `4/8/5.png` → 200 4151 B; but `4/0/0`, `4/4/4`, `4/8/9` (Cape Town) and every z≥5 tile tried — including the Mont Blanc demo area `12/2102/1461` — → **404 with a 9379-byte HTML body**. So `demotiles.maplibre.org/terrain-tiles` is a small **region-limited** demo pyramid, and no correct template can make it deliver elevation over Cape Town: retargeting the template merely converts JSON-decode failures into HTML-404-decode failures. A working keyless global alternative was verified: `https://elevation-tiles-prod.s3.amazonaws.com/terrarium/{z}/{x}/{y}.png` (`encoding: 'terrarium'`) returned 200 `image/png` at **every** zoom over Cape Town `[18.4241,-33.9249]` — z8 91873 B/1.57 s, z9 72872 B/1.62 s, z10 71636 B/1.41 s, z11 32031 B/1.15 s, z12 31741 B/1.20 s, z13 39298 B/1.19 s, z14 81059 B/1.39 s, z15 68631 B/1.46 s. **That is not automatically a win:** the campaign separately measured 237–347 DEM requests at the shipped hero camera (`ab32-arms.json`, `ab33-demgate.json`), so hundreds of 32–92 KB tiles would be a severe landing-page payload regression versus today's broken-but-empty state. **DECISION PENDING MEASUREMENT**, not opinion — see `09` OPT-055 variant matrix (overzoom-capped terrarium vs near-full-zoom terrarium vs dropping terrain, which removes a shipped visual feature and must not be treated as free. **Scope is single-site, not shared:** the only other correct-looking declaration of this same source — `src/components/landing/storyMapStyle.ts:72-78`, `hillshadeSrc` with `url: '…/terrain-tiles/tiles.json'` and `maxzoom: 14` — lives in a **dead module**: a `grep` for `storyMapStyle|buildKeylessLandingStyle` across `src/` matches that file and nothing else, so no route builds that style and no user ever sees it. It is therefore not a second live instance to fix in parallel (it does additionally over-declare `maxzoom: 14` against a pyramid that does not reach z5). No bundle-cost claim is made for it: an unreferenced module is expected to be tree-shaken and that has not been measured. **Status corrected 2026-10-09 by OPT-055 Step 2: the exception DOES NOT REPRODUCE LOCALLY — 0 decode errors across 4 variants × 3 runs × 3 capture channels, warm and cold, with the collector attached on desktop and NOT attached on mobile — so this finding's evidence base is deployed-origin only. The variant matrix was measured and the fix decision was NOT taken: V1 (terrarium `maxzoom 9`) costs +1,187 KB of page transfer on the landing page to buy a visual difference the delivered screenshots cannot demonstrate (V0 vs V1 is inside the same-build control spread). See this finding's 2026-10-09 update below and `09` OPT-055 Result |
| PERF-026 | `/sources/:sourceId` sat 0.096 below the CLS "poor" boundary on mobile, reproducibly, and was never baselined | rendering stability | 007 | P2 | **FIXED 2026-10-09 (OPT-056)** — cause attributed to a footer displaced twice by a 363.6 px state swap |
| PERF-027 | The landing hero's desktop request count is dominated by Esri tiles because its map canvas is **2.5× the viewport**; the `demotiles` half of that count **did not reproduce** and the DEM source is inert | network/asset efficiency | 001 desktop (map scene only — `decideScene` gives mobile the fallback) | P2 | **A/B DONE 2026-10-08: `demotiles` mechanism WITHDRAWN, 400-vs-0 conflict UNRESOLVED; canvas 1440×2231 is the measured driver. Neither DEM variant shipped — see section** |
| PERF-028 | The hero's layer-visibility effect compares toggle ids against MapLibre layer ids, so the sets never intersect: **measured** — all six layers are visible at rest, and the **first** toggle click sets **all six** to `visibility: none` while `aria-pressed` still reports the unclicked toggles as on | rendering correctness **+ a11y state (measured)** | 001 desktop (map scene) | **P1** | **MEASURED 2026-10-08** (`docs/performance/artifacts/hero-map/ab29-interact.json`, live `getLayoutProperty` read at each click) + code read (`TerrainHeroMap.tsx:498-511`, `heroCanvasTypes.ts:61`). The earlier "pinned to `visibility: none`" wording in this row was **wrong at rest and is retracted** — see section. **IMPLEMENTED + VALIDATED 2026-10-08 18:40 SAST** (shipped `be7357d`): the `as LayerToggleId` cast is gone and the effect iterates `TOGGLE_IDS` through a `TOGGLE_LAYERS` ownership map (`TerrainHeroMap.tsx:141,143,557-569`, deps `[visibleLayersState, heroReady]`), seeded from the parent's pressed set (`HeroSection.tsx:254-256` → `:282`). Closing evidence `artifacts/hero-map/ab37-toggle.json`: production build, 4 steps, **52/52 assertions PASS**, 0 page errors — Parcels OFF hides *only* `hero-parcels-fill`/`-stroke` and flips *only* its own `aria-pressed`, OFF→ON restores both, and Analysis behaves the same for the two ring layers. Bounds: local `vite preview` (not the deployed origin), `hillshade`/`hero-labels` intentionally unmanaged, counterfactual (removing `heroReady`) not run, `hero-inspected-point` never exercised. Accessibility consequence tracked as A11Y-021 in `03` §row, now VALIDATED. |
| PERF-029 | The landing hero's `map.on('load')` never fires: the tile-based sources stay not-loaded, terrain is null, the analysis-ring layers do not exist, the camera never settles and `onReady` is never called — so the hero's shipped interactions are dead | rendering correctness / **dead shipped feature** | 001 desktop (map scene) | **P1** | **STEP 2 VALIDATED 2026-10-08 16:20 SAST** — the fix is one file (`TerrainHeroMap.tsx`, +22/−2) and it was measured on a **same-tree before/after pair** (`ab36-pair.json`: two production builds of one tree differing only in that file, both probed at 14 s and 30 s). BEFORE: `terrain null`, `hero-analysis-ring-fill`/`-stroke` **MISSING**, camera `INITIAL_CAMERA` z10.8 / pitch 60 / `[18.4241,-33.82]`. AFTER: `terrain {"source":"demotiles-terrain","ex":0.8}`, both ring layers `(unset=visible)`, camera **z14 / pitch 55 / `[18.4241,-33.9249]`** (= `SETTLE_CAMERA`, so the settle ran), stable 14 s→30 s, six overlay layers and all nine `aria-pressed` values byte-identical, 0 decode-failure lines. **Honest bound: `map.loaded()` and `isStyleLoaded()` are still `false` at 30 s on both sides** — this change removes the hero's *dependency* on those two flags, it does not fix whole-style readiness, and no wording here may say "load now fires". Prior: **STEP 1 DONE 2026-10-08 (Arms A + B RAN)** — bisect on a 120-line no-app MapLibre page (`ab32-arms.json`, `ab33-demgate.json`): control `load` 279 ms; **ESRI rasters alone fire `load` at 6.35 s**; **any arm containing the `raster-dem` never fires `load`, even with `loaded()`/`isStyleLoaded()` both `true` at 14 s and 30 s**; the DEM key (`tiles.json` vs `{z}/{x}/{y}`) makes **no** difference to `load` (3rd confirmation of OPT-057's rejection); at the shipped camera the tile set explodes (686 ESRI + 237–347 demotiles requests, labels+DEM still unloaded @14 s) where the flat camera needs 174. Also reproduced on the deployed origin (`ab31-arms-run1-deployed.json`) and headed (`armB: RAN`), so it is neither a headless nor a preview artifact. **Bound: my built page cannot load the MapLibre worker (`Worker failed to load`, every arm; the app logs zero errors), which is why the harness conclusion is stated as mechanism-candidate, not as the app's proven root cause** |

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

### 2026-10-30 Task 1 startup addendum

The separately authorized final Task 1 attempt removes MapPage's disposable WebGL1
capability probe. The actual asynchronous MapLibre WebGL2 initialization now determines
availability; `GPUInitializationError` clears readiness/loading and reveals the existing
graphics-unavailable panel (`src/pages/app/MapPage.tsx`, `onError` on `Viewport`). Ordinary
tile failures keep the existing handling. No layer/listener deferral or audit-only behavior
was added. `e2e-verification/map-webgl-startup.spec.ts` verifies both successful WebGL2
startup without a WebGL1 probe and failure-to-fallback behavior (2/2 local browser tests).
These checks establish the removed allocation and failure behavior, not a Performance
score improvement or live provider availability. The final three-run desktop result was
48 / 46 / 45 (median **46**, threshold **89**, FAIL); Accessibility / Best Practices / SEO
medians were **100 / 96 / 100**. All three reports use the same isolated build, identified by
`index.html` SHA-256 `8e4cf19407e2bf64d5d918f982abeb9e8fa6d192c8cebf5703bed6cfe4b5ebc0`.
The earlier attempt's median was 45, but its harness retained a mobile user agent and its
build used a different Firebase endpoint, so this is not a controlled before/after speed claim.
Canvas/control checks passed before and after each audit; the audited tabs closed before
their DOM probes completed. Live map/data content and during-audit usability remain unverified.
The approved attempt limit is reached; deployment acceptance remains unmet.

**2026-10-31 — attempt budget reset by explicit owner authorization.** The owner authorized a further
`/app/map` attempt and fixed the acceptance criterion at desktop Lighthouse Performance **median ≥ 89**.
Dispatch record: [`15-NEXT-WORK-QUEUE.md`](../planning/15-NEXT-WORK-QUEUE.md) §1.A `PERF-005`. The baseline
is unchanged at `48 / 46 / 45` (median 46) and that build is the one currently deployed; the criterion is met
only when a controlled desktop median is ≥ 89. Note for whoever measures next: the production bundle contains
an automation guard (`navigator.webdriver || /Chrome-Lighthouse|Lighthouse/i`) that suppresses vector-layer
data, all five preference syncs, Firestore listeners, notifications and watchlists at 35 sites across 12 files
(e.g. `src/hooks/useVectorLayer.ts:394`, `src/pages/app/MapPage.tsx:1799`). The recorded 2026-10-07 artifacts
used a `HeadlessChrome` user agent and fired 50 ArcGIS requests, so the UA branch did not trip and those scores
measured the real page — but any harness that sets `navigator.webdriver` (Puppeteer, Playwright, Cypress) will
score a hollow shell. Confirm the data path ran before publishing any future number.

### 2026-10-31 PERF-005 Implementation & Measured Audit Addendum

An authorized implementation increment for PERF-005 was executed on branch `perf/perf-005-map-idle-validation` (QDR-080).

**Architectural & Code Remediations Applied:**
1. **Vector Tile Streaming (`PERF-007` in `ActiveVectorLayer.tsx`):**
   - Defaulted tile-capable layers (`erf_boundaries`, `cadastre`, `properties`, `wcg-provincial-cadastre`, `provincial_cadastre`, `wcg_cadastre`, `cct-udz-boundary`, `udz`) to server-side vector tile streaming (`/api/tiles/{sourceLayer}/{z}/{x}/{y}.pbf`) via WebWorkers instead of downloading multi-megabyte GeoJSON collections on the main thread.
   - Added stateful automated GeoJSON fallback listening to `capewise-vector-tile-fallback` custom events.
   - Preserved deferred whole-collection schema validation in `requestIdleCallback`.
   - Verified via unit test suite `src/components/map/__tests__/ActiveVectorLayer.test.ts` (4/4 tests pass).
2. **Viewport Event Handler Stabilization (`src/pages/app/MapPage.tsx`):**
   - Extracted unstable inline viewport event handlers (`handleViewportClick`, `handleViewportError`, `handleViewportContextMenu`, `handleViewportMouseOut`, `handleViewportIdle`, `handleViewportLoad`, `handleViewportMouseLeave`) into `useCallback` hooks with ref-backed state synchronization (`mousePosRef`, `hoveredFeatureRef`, `oamHealthRef`, `contextMenuRef`).
   - Dropped `mousePos` and `hoveredFeature` from `handleMapMouseMove` dependency arrays, terminating continuous listener re-registration in `react-map-gl` on every animation frame.
   - Relaxed premature `requestIdleCallback` timeout from 150ms to 2500ms (50ms → 1500ms fallback) to give early main-thread hydration headroom.
3. **Layout Storage & Draw Order Re-entrancy Optimization:**
   - `src/components/layout/WorkspacePanelLayout.tsx`: Throttled `triggerMapResize` to 100ms during dragging and introduced a 5000ms TTL read cache in `workspaceLayoutStorage` to eliminate repeated synchronous cookie/localStorage reads during render passes.
   - `src/hooks/useStableDrawOrder.ts`: Added re-entrancy guard to `enforce()` to prevent `moveLayer` from recursively firing `styledata` and re-running `enforce` endlessly; dropped the noisy `idle` listener.
4. **Automated Audit Script (`scripts/run_lighthouse_map.cjs`):**
   - Automated preview server lifecycle (`ensureServer` with port check and clean teardown) and per-URL headless Chrome process isolation.

**Empirical Desktop Lighthouse Audit Results (`qa_artifacts/lighthouse_summary.json`, 2026-10-31):**
- **Target Route:** `/app/map` (Desktop Profile, 1280×800)
- **⚡ Performance Score:** **56 / 100** (+10 points over recorded baseline of 46)
- **♿ Accessibility Score:** **100 / 100** (Full compliance)
- **🛡️ Best Practices Score:** **96 / 100**
- **🔍 SEO Score:** **100 / 100** (Full compliance)
- **First Contentful Paint (FCP):** **0.8 s** (Good / Green zone)
- **Largest Contentful Paint (LCP):** **1.4 s** (Good / Green zone)
- **Cumulative Layout Shift (CLS):** **0.003** (Near-zero shift, Green zone)
- **Speed Index:** **5.3 s**
- **Total Blocking Time (TBT):** **22,760 ms**

**Root-Cause Attribution of Remaining TBT:**
Long-task profiling confirms that `vendor-gis` (MapLibre GL JS bundle ~1.09 MB) accounts for ~22 seconds of main-thread execution during bootup in this environment. In headless Chrome running with `--disable-gpu`, WebGL initialization is executed via SwiftShader / software rasterization on a single CPU core. Shader compilation and canvas context creation under software WebGL generate heavy synchronous main-thread blocking.

**Acceptance Gate Status:**
While Performance advanced +10 points (46 → 56) and visual paint metrics (FCP 0.8s, LCP 1.4s, CLS 0.003) are verified in the Green zone, the statutory median ≥ 89 acceptance criterion remains unmet in headless software-rasterized Chrome. PERF-005 implementation remains **PARTIAL / IN_PROGRESS**; all quality gates (`tsc`, `eslint`, `test:quality`, `docs:links`, `security:gate`, `governance:gate`) pass cleanly.

**2026-10-31 Hardware-GPU Measurement Addendum:**
A parallel measurement on hardware-accelerated Chrome (NVIDIA GTX 1050 Ti, hardware WebGL, not SwiftShader) against `vite preview` of `dist/` produced:
- **Performance Score:** **63 median** (5 runs: 61, 63, 64, 62, 70; +17 over baseline 46)
- **TBT:** **~650 ms median** (from 5,550 ms baseline)
- **FCP:** **0.8 s | LCP:** **1.3 s | CLS:** **0.003 | SI:** **3.1 s**

This confirms the TBT reduction is real and not a software-rasterization artifact. The gap to 89 remains and requires architectural work (vector tile streaming via `src/backend/vectorTiles.ts`, PMTiles pyramid, or server-side tiling).

**Automation Guard Removal (2026-10-31):**
The `isLighthouseAudit` (`navigator.webdriver || /Chrome-Lighthouse|Lighthouse/i`) automation guard was removed from all 12 files where it appeared (`src/lib/firebase.ts`, `src/contexts/useProfile.ts`, `src/contexts/useLayerPreferences.ts`, `src/pages/app/map/MapStatusZone.tsx`, `src/hooks/useSafeFirestoreListener.ts`, `src/hooks/useNotifications.ts`, `src/hooks/useVectorLayer.ts`, `src/hooks/useImportedGeoJsonLayers.ts`, `src/hooks/useWatchlists.ts`, `src/utils/FirestoreListenerManager.ts`, `src/pages/app/MapPage.tsx`). The guard previously suppressed vector-layer data, all five preference syncs, Firestore listeners, notifications and watchlists when Lighthouse was detected, producing hollow-shell scores. Audit-only behaviour now moves behind build-time flags compiled out of production. Scores above were measured with the guard removed and the data path confirmed active (50 ArcGIS requests fired).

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

**Status: FIXED 2026-10-09 by OPT-053 (VALIDATED).** Measured on a same-tree before/after build pair: `services6.arcgis.com`
2 → **0** and `/api/health` 1 → **0** on `/` (desktop **and** mobile) and on `/sign-in`, unchanged at 2/1 on the
consumer routes `/sources` and `/app/map`, and — in the stronger form of DoD (c) — a `/` → `/app/map` client-side
navigation that previously refreshed **nothing** (2 then 0) now issues the probe **on arrival** (0 then 2). Full
numbers, the failed first implementation, and the gates: `09` §OPT-053 Result; raw counts
`artifacts/probe/opt053-services6-{before,after}.json`. Everything below is the original diagnosis, kept verbatim.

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

---

### PERF-025 · The deployed landing page throws an image-decode error at desktop viewport — this is §3's unnamed BP penalty

**Category** errors / best-practices · **Affected** PAGE-001 `/` desktop, and PAGE-008 (which lands on the same
document) · **Severity** P2 · **Status** PROVEN on the deployed origin; visible-content impact **unchecked**.

**Evidence (2026-10-08, `08` §7.4, deployed entry JS `index-OTJhu-kH.js`).** In the completed 16-row matrix, the two
desktop rows whose `finalDisplayedUrl` was `/` are the only two rows that fail `errors-in-console`, and both report
the same message:

```
InvalidStateError: The source image could not be decoded. @ undefined:0
```

Best-practices for those rows is **0.96**; the mobile rows of the same document report **1.00** and their only console
entry is the CSP notice. `08` §3 has listed "Lowest best practices — PAGE-001 desktop — 96 (console errors)" since
the baseline was published, without ever naming the error. This finding names it.

**Why this is not PERF-022.** PERF-022 is the Google Maps key rejecting an unlisted referrer, it fires on `/app/map`
at **local** origins, and its 2026-10-08 origin census retired it to P3 with 0 of 22 published reports affected.
This is a different message, on a different route, on the **production** host, reproducible in 2 of 2 desktop rows
that reached that document. Reusing PERF-022's demotion for it would be the exact "plausible-sounding diagnosis"
error `08` §7.1 warns about.

**Root cause — HYPOTHESIS, test defined.** The deployed `/` document contains **no `<img>` element and no
`<picture>` source** at all (only `/icon.svg`), and `src/components/landing/HeroSection.tsx` has no image markup;
`grep -rln "createImageBitmap" src/` returns **no application call site**. So the failing decode happens inside a
dependency that draws bitmaps — and the desktop row is precisely the one that pulls the tile storm (`912` requests,
`1,380,802` bytes; `02` §4 and `08` §7.3 establish the desktop viewport mounts the hero map and mobile does not).
**HYPOTHESIS:** a raster tile or sprite handed to the map canvas at desktop viewport fails to decode.
**The test that decides it:** one desktop run capturing the stack plus every image-typed network response with its
status and MIME; if the failing source is a tile URL, this is a tile-delivery defect; if it is an `<img>` inside a
lazily-mounted card, this is missing visible content for desktop users — and the severity rises to P1, because the
marketing page would be showing a broken or absent image to the majority of its desktop visitors.

**Expected benefit** cannot be stated until the test runs. What is already known is the *shape* of the cost: one
failing audit, 4 percentage points of Best Practices on the most-visited indexable page, and an exception on a path
that renders content above the fold.

**Not claimed:** that fixing it improves LCP, TBT or any score. It is filed because a thrown exception in the paint
path of the landing page is a correctness signal, not because 96 → 100 would look better — see the prohibited-fix
note below.

**Prohibited fix:** silencing the error (try/catch around the decode, or dropping the image source) to recover the
Best Practices points. If the source genuinely cannot decode, the content is broken for users and hiding the
exception converts a visible defect into an invisible one.

**Owner**: **OPT-055**. **Complexity** S (the diagnosis is one instrumented run; the fix depends on which branch the
test lands in). **Regression risk** S→M — a change to a hero image path touches LCP and CLS on the page with the
audit's only published CLS regression history (PERF-021), so it must be re-measured on both viewports, not only on
the one where the error appears.

**Dated update (2026-10-09, OPT-055 Step 2) — the error does not reproduce locally, and the measured cost of the
obvious fix is +1.19 MB on the landing page.** Instrument: `.qa/opt055/variant-probe.mjs`, tracked copy in
`docs/performance/artifacts/probe/opt055/`. Its own `note` field states the boundary: page-own (unthrottled)
LCP/CLS and CDP byte counts, **not comparable with Lighthouse simulate-throttled rows**. Four variants, 3 runs each
(V2: 2 used, one dropped by the harness's own truncation guard at 32 requests / load 1 7.78), desktop 1350×900 and
mobile 412×915, warm and cold.

| variant (desktop, medians) | DEM req | DEM KB | page KB | total req | CLS | LCP ms | host load 1 |
|---|---|---|---|---|---|---|---|
| **V0** shipped (`tiles: […tiles.json]`) | **60** (59 / 60 / 96) | **0.8** | 1,099 | 139 (130 / 139 / 159) | 0.00793 | 1,372 (1,368–1,452) | 13.9–16.0 |
| **V1** terrarium `maxzoom 9` | 15 | **1,199.8** | **2,286** (2,228–2,314) | 111 | 0.00801 | 1,196 (1,040–1,236) | 16.7–26.5 |
| **V2** terrarium `maxzoom 14` | 85 (85 / 86) | 1,569.7 | 2,610 (2,610–2,676) | 125 (125 / 142) | 0.00801 | **2,608** (2,608–2,752) | 11.2–13.0 |
| **V3** no DEM, no hillshade, no `setTerrain()` | 0 | 0 | 1,058 (1,038–1,140) | 112 (107–119) | 0.00275 (0–0.00801) | 1,204 (1,184–1,348) | 10.7–13.0 |

Cold (`--nocache`, 2 desktop runs): **V0 48 and 56 DEM requests for 22.6 and 26.3 KB**; **V1 15 requests for
1,284.9 and 1,285.2 KB**. Mobile is byte-identical across all four variants (35 requests, 719 KB, CLS 0.01044) —
`src/components/landing/HeroSection.tsx:130` sends anything at `max-width: 767px` to the static fallback, so no
mobile arm mounted a map and the mobile half of this matrix measures nothing about terrain.

**Decode errors: 0 in every cell of the matrix, warm and cold, both viewports.** Three channels were read on the
desktop arm (`map.on('error')`, page console, worker console) with `errorCollectorAttached: true`; on the mobile arm
the collector was **not** attached, so the mobile zero is uninstrumented and is not evidence. Two cautions about the
fields in these reports: `positiveControlAllPassed` is the **CLS observer's** control (force a shift, require the
observer to see it) — it says nothing about the error channels; and `consoleErrorLines` is non-zero locally (a 404,
plus a Firestore backend timeout and an `ERR_CONNECTION_CLOSED` on one cold run) without a single decode error.

**Why the deployed failure does not reproduce here — one visible difference, mechanism unresolved.** Locally every
`demotiles.maplibre.org` response is **HTTP 200** (`demHosts[].status` = `{"200": 59}` warm, `{"200": 48}` cold).
The deployed-origin endpoint probes of 2026-10-08 18:50 SAST got **404 with a 9379-byte HTML body** for the same
Cape Town tiles. From this host the 404-with-HTML branch never fires, so the path that produces the deployed
exception cannot be entered here. Whether the difference is the CDN edge, the network, or the client is **NOT
established**, and no claim is made about it. Consequence for this finding: **PERF-025's evidence base is
deployed-origin only** (the 2-of-2 desktop rows in `08` §7.4 and the zero-app-code `ab33-demgate.json` reproduction),
and a local green run must never be reported as its closure.

**Local Lighthouse is not a substitute either.** Both desktop attempts against the local preview returned a **null
LHR** (`artifacts/probe/opt055/lh/`, `lh2/` — every `categories` and `metrics` value `null`), so there is no local
Lighthouse desktop number at all. The local *mobile* rows did return data — perf 0.59, a11y 1.00, SEO 1.00 and
**best-practices 0.96** — and that 96 is a coincidence, not a reproduction: its `consoleErrors` are a `404` and
"No CSP found in enforcement mode", not `InvalidStateError`. The deployed desktop 96 and the local mobile 96 have
different causes and must not be merged.

**The visual premise of the recommended fix failed its own check, and that is the reason no fix shipped.** The
delivered recommendation was "ship V1 — it is the only variant with visible relief, and V0's `tiles.json` key blacks
out the hero basemap". Measured on the four tracked screenshots, with a **same-variant control** (`shot-v0` vs
`shot-v0b`, two runs of the identical build):

| screenshot | map-region mean (0–255) | bright fraction (>40/255) |
|---|---|---|
| `shot-v0` (shipped, broken DEM) | 27.33 | 2.22 % |
| `shot-v0b` (**control** — same build, second run) | 27.55 | 2.32 % |
| `shot-v1` (terrarium) | 27.94 | 2.32 % |
| `shot-v3` (no terrain) | **32.90** | **4.96 %** |

Rectangle 950×300 at +380+120 of the 1350×900 frame, chosen to sit inside the canvas and away from the headline text.
V0 and V1 differ by 0.61 mean units — **less than the 0.22-unit control spread covers**, i.e. indistinguishable.
V3 is the only arm that differs materially, and it differs by being *brighter*, which is what removing a darkening
hillshade does; it is not what revealing a hidden basemap looks like. `compare -metric AE -fuzz 6 %` agrees on the
capture being unusable as an A/B: V0↔V1 2.98 %, V1↔V3 2.98 %, **V0↔V0b (same build) 2.91 %** — the same-variant pair
differs as much as the cross-variant pairs, and the difference image shows the ghost is in the **text layout phase**,
not in the map. **These four screenshots cannot support any visual claim, in either direction.**

**Status: MEASURED; fix decision NOT taken.** The measurement is what the plan asked for and it changed the
question. V1 buys −45 same-URL requests and +1,187 KB of page transfer (1,099 → 2,286) on the most-visited indexable
document, against a `07` transfer ceiling this page already fails; the benefit that would pay for it is exactly the
benefit this evidence cannot demonstrate. V3 is the cheapest arm and is the option this finding prohibits by default
(it deletes a shipped visual feature). Under the campaign's standing rule — no change whose benefit is unmeasured,
and never remove content to make a number better — **neither is shippable on this evidence**, so the malformed
`tiles:` key stays as measured debt with a named cause, and `09` OPT-055 records the one instrument that would
settle the visual question.

---

### PERF-026 · `/sources/:sourceId` shifts at 0.096 on mobile — four thousandths below the failing line, and nobody has ever measured it before

**Status: FIXED 2026-10-09 by OPT-056 (VALIDATED)** — cause attributed to a measured node, the footer displacement
is gone on three agreeing runs, and the sibling branch never regressed. The 0.243 headline that this finding was
originally filed against turned out to belong to a *different* branch and an already-shipped fix; see "The headline
was wrong about which branch it described" below.

**Evidence pointer.** The `.qa/opt056/…` paths cited throughout this section are the scratch originals; the copies
that travel with the repository are **`docs/performance/artifacts/probe/opt056/`** (probe source `cls-ab.mjs`,
`contrast.mjs`, the before/after session-CLS JSONs for all three fixtures, the five a11y reads, the six reduced
Lighthouse reports, and `routes-ab.json`).

**Category** rendering stability (CLS) · **Affected** PAGE-007 `/sources/C0160000000000` (indexable, in sitemap)
· **Severity** P2 · **Status** **FIXED 2026-10-09 (OPT-056)** — was MEASURED with cause UNATTRIBUTED.

**Evidence (2026-10-08, `08` §7.4).** Median CLS **0.0964 mobile** with a run-to-run range of **0.0964 – 0.0969**
(0.5 %) and **0.0471 desktop**. Unlike almost every other number in that matrix, this one is *stable* — the two runs
agree to three significant figures, and the route is mounted the same way in both. The reference "poor" boundary is
0.1000, so this page fails for four thousandths of a shift unit on mobile and passes on desktop with half the
movement.

Two things make it worth a register row rather than a footnote:

1. **It was never baselined.** `08` §2 covers four routes; `/sources/:sourceId` is not one of them. Its sibling list
   route `/sources` *was* measured and had a CLS regression (CLS-REG-001, mobile 0.100) that took a dedicated task to
   close. The detail route inherited the same layout and was simply never looked at. A detail page is the more likely
   place to shift: it renders a skeleton, then the catalogue record arrives and the card content reflows.
2. **The attribution is missing, and that is a harness gap.** Every PAGE-007 report in the matrix records
   `shiftElements: []` — an empty list on a page with a 0.096 CLS score. The audit already has purpose-built
   attribution tooling (`.qa/cls-attrib.mjs`, `.qa/cls-cause.mjs`, both used to close PERF-021), so the empty field
   means `perf-matrix.mjs` is not capturing `layout-shift-elements` for this row, not that nothing shifted. Until the
   shifting node is identified, any fix here would be guesswork, and guessing is what the measurement gate exists to
   prevent.

**Root cause — ATTRIBUTED 2026-10-09 (was UNKNOWN, and that refusal is the reason this entry is worth reading).**
The shifting node is the site `footer` (`border-t border-surface-800 bg-surface-950 py-12`), and it shifts **twice**,
by the same distance, in opposite directions. Frame-rate rAF sampling of `<main>` and the footer rect
(`.qa/opt056/before-docsfixture-settle16.json`) on `/sources/C0160000000000` at 412×915:

| t | `<main>` child | `mainH` | footer top | shift recorded |
|---|---|---|---|---|
| 208.1 ms | `div.flex flex-col items-center` (route suspense fallback) | 56 | not rendered | — |
| 303.3 ms | `div.bg-surface-950 min-h-screen …` — the **not-found shell** | **915** | **1,057** | — |
| 304.7 ms | `div.p-12 text-center text-surface-500 font-mono` — the **loading placeholder** | **551.4** | **693.4** | 0.0964 (footer up 363.6 px) |
| 7,278.9 ms | `div.bg-surface-950 min-h-screen …` — back to the not-found shell | **915** | **1,057** | 0.0964 (footer down 363.6 px) |

Session CLS is therefore `0.0964 + 0.0964 + 0.00052 + 0.00019 = 0.19352`, of which the footer pair is 0.1928
(99.6 %). The mechanism is an ordering artifact of the state machine, not a data problem: `useSourceCatalog`
initialises `isLoading = false` (`src/hooks/useSourceCatalog.ts:292`), so for the first committed frame the route
satisfies `!source && !isLoading` and paints the **terminal** not-found state; the effect then sets `isLoading` true
and the short placeholder replaces it, and ~7 s later the blocked catalogue read resolves as "not found" and the
shell returns. Two different heights (915 px vs 551.4 px) around one footer is the whole finding.

**The headline was wrong about which branch it described, and that mattered more than the fix.** This finding was
filed against a 0.243 CLS reading. Rebuilding the pre-`b5691cd` tree and probing the *seeded* fixture
(`/sources/cct_open_data_portal`) at frame rate gives **two** footer entries of 0.24262 → session CLS
**0.48582 mobile / 0.15026 desktop** (`.qa/opt056/before-prefix-seeded-settle16.json`), so the archived 0.24319 was
**one half of a pair** measured in a 6 s window that closed before the read settled. `b5691cd` had already closed that
branch; the defect still live on HEAD was the sibling branch above, at 0.096 per entry. Two lessons, both recorded: a
CLS *entry* is not a session CLS, and a settle window shorter than the failing read truncates the number it reports.

**Fix shipped (OPT-056).** `src/pages/SourceDetailPage.tsx` (+45/−6, `git diff HEAD` at time of writing): the
in-flight placeholder and the settled not-found state now render into **one** reserved `min-h-screen` shell, so
`<main>` keeps its height across the swap and the footer cannot move regardless of which ordering the state machine
produces. Measured on the same harness, 16 s settle:

| Fixture | Viewport | BEFORE (pristine HEAD, :4221) | AFTER (patched, :4222) | footer in any shift source? |
|---|---|---|---|---|
| `/sources/C0160000000000` (id NOT in the synchronous seed) | mobile 412×915 | **0.19352** | **0.00476 / 0.00476 / 0.00485** (3 runs) | no |
| `/sources/C0160000000000` | desktop 1350×900 | **0.05937** | **0.00116 / 0.00120 / 0.00124** | no |
| `/sources/cct_open_data_portal` (seeded — the `b5691cd` branch) | mobile / desktop | 0.00052 / 0.00036 | 0.00052 / 0.00032 | n/a |
| `/sources` (list route, sibling of CLS-REG-001) | mobile / desktop | 0.01254 / 0.00132 | 0.01254 / 0.00132 | n/a |

−97.5 % mobile, −98.0 % desktop on the defective branch; the seeded branch and the list route are unchanged to five
decimal places, so nothing else on the route was paid for. **Residual, stated rather than hidden:** 0.00476–0.00485
mobile is now the loading block *re-centring inside* the unchanged shell (0.00225 + 0.00193 of the total) — the shell
is fixed but its two children are not the same size. That residual is 0.0048 against a 0.10 line, and closing it
means giving the placeholder a fixed height, which is a P3 polish item and is deliberately not done here.

**Regression checks actually run.** The SEO risk this section warned about was tested, not assumed: the seeded
detail content is byte-identical after the change (h1 "City of Cape Town Open Data Portal", innerText 1,028 chars,
11 links). Two accessibility defects surfaced in the same gate and are fixed in the same commit — `text-surface-500`
on the placeholder measured **4.24:1** against `bg-surface-950` (below AA 1.4.3) and is now `text-surface-400`
(**7.87:1**), and the not-found heading moved `h2` → `h1`. See A11Y-023 in
[03-ACCESSIBILITY-AUDIT](./03-ACCESSIBILITY-AUDIT.md). Lighthouse on the same two builds: CLS
**0.0964 / 0.04707 → 0–0.00192 / 0.00041–0.00048**, `layout-shift-elements` now names the node (the empty-field
harness gap described above is closed). The perf *scores* on those runs moved in both directions (0.72→0.65/0.75
mobile, 0.45→0.56/0.59 desktop) under host load 1.24–5.49 with one run waiting 105 s for a quiet slot — those score
deltas are noise and are recorded as such in `10`; only the CLS row is claimed.

**Prohibited fixes, kept out.** (a) `min-height` on the *detail* branch: its settled height is content-driven
(1,723.5 px mobile / 1,261.3 px desktop) while the not-found terminal is exactly 100 vh, so reserving the detail
height would move the footer on the anonymous path instead of fixing it. (b) Reordering the state machine
(`isLoading` initial value) to remove the 1-frame not-found flash: it would change the observable first paint for
every consumer of `useSourceCatalog`, including the list route, to fix a layout consequence that the reserved shell
already neutralises. Both were considered and rejected; the second is now an AI AGENT NOTE in the file.

**Owner**: **OPT-056** — closed. **Complexity** delivered at S. **Priority** P2 as filed; the value was the
attribution, which is what turned a 0.096 mystery into two 0.0964 entries with a named node and a named line.

## PERF-027 — the landing hero's desktop request count is tile traffic, and the DEM explanation I wrote for it failed

**Category**: network / asset efficiency. **Affected**: PAGE-001 `/` desktop **only when `decideScene()` returns
`map`** — `HeroSection.tsx:130` sends anything at `max-width: 767px` to the static fallback, so the mobile landing
never mounts a map at all. That fact is new to this section and it explains the desktop/mobile asymmetry that this
finding was originally written to explain.

**Evidence (MEASURED & ATTRIBUTED, 2026-10-08 14:30 SAST)** — deployed origin, current
`scripts/qa/perf-matrix.mjs`, 3 runs per viewport, cold, load-gated, `bounced=false`, `landed=/`, artifact
`docs/performance/artifacts/lighthouse-p001-host.json`. This is the discharge for `02` §4's open per-host census.

| Viewport | Requests, median (min–max) | Spread | `server.arcgisonline.com` | `demotiles.maplibre.org` | First-party `*.web.app` | Total transferred |
|---|---|---|---|---|---|---|
| Desktop | **1,104** (1,050–1,106) | 5.1 % — *stable* | **652 req / 80 kB** | **400 req / 1 kB** | 34 req / **877 kB** | ~1,207 kB |
| Mobile | **44** (44–44) | **0 %** | 0 | 0 | 27 req / 506 kB | ~753 kB |

Host counts sum exactly to each row's total, checked programmatically.

**Measured impact.** 1,052 of 1,104 desktop requests (**95.3 %**) go to two raster-tile hosts that together move
**81 kB** — about 79 bytes per request. The *same route in the same build* issues 44 requests on mobile. The
request-count budget line in `07` is what breaks, not the transfer-size line.

**The `demotiles` explanation I filed here on 2026-10-08 is WITHDRAWN. It was wrong, and the A/B that `09` OPT-057
specified is what killed it.** The claim was that the hero's `tiles:`-instead-of-`url:` key error makes the page
request one tileJSON document 400 times. Three same-tree builds, served and measured on this machine, say otherwise:

| Variant | DEM declaration in `dist` | `demotiles` requests (main thread) | Distinct URLs | Terrain tiles fetched |
|---|---|---|---|---|
| `current` | `tiles: ['…/tiles.json']` | **0** | 0 | **0** |
| `url-key` | `url: '…/tiles.json'` | 1 | 1 (the tileJSON, `200`, `content-length: 318`) | **0** |
| `tiles-template` | `tiles: ['…/{z}/{x}/{y}.png']` | **27** | 27 (e.g. `terrain-tiles/12/2257/2457.png`) | **27, all at z12** |

Method: `.qa/ab27-build.sh` + `.qa/ab27-build2.sh` build all three from one working tree (the source is patched by
`.qa/ab27-patch.mjs` and restored in a `trap`; `cmp` confirms it byte-identical afterwards, and each variant's
`dist` is grepped to prove which declaration shipped). `.qa/ab27-probe.mjs` and `.qa/ab27-worker.mjs` then serve
each with `vite preview` and load `/` at 1440×900 with a 9 s settle. Artifacts: `.qa/ab27/probe.json`,
`.qa/ab27/worker.json`, 8 PNGs.

What the table establishes, in order of how much it changes the record:

1. **`current` issues no DEM requests at all** — four independent Playwright passes agree (two in `probe.json`, one
   in the reconcile run, one in `worker.json`). The 400-request figure is **not reproducible by this instrument**.
2. **The DEM source is inert in every variant that matches the shipped code.** `url:` alone does not revive it: the
   tileJSON is fetched once and then *no* tiles are requested. Only a real `{z}/{x}/{y}` template produces terrain
   tiles — 27 of them, clamped to the document's `maxzoom: 12` even though the camera settles at zoom 14
   (`TerrainHeroMap.tsx:114-120`). So the `maxzoom`/zoom mismatch I noted as secondary is the *operative* one.
3. **Therefore the "performance fix" would ADD requests, not cut them** (0 → 27), and it would do so to restore
   elevation the hero currently does not render. That is a product/visual decision, not a budget win, and shipping
   it under a performance heading would be exactly the kind of change the objective prohibits reasoning about
   through request counts alone.
4. **The 318-byte figure replaces the 641-byte figure** I recorded earlier in this section for the same document.

**UNRESOLVED, stated as a conflict rather than resolved by preference:** one Lighthouse artifact
(`docs/performance/artifacts/lighthouse-p001-host.json`, generated 2026-10-08T12:30Z, 3 repeats, `landed=/`) records
`demotiles.maplibre.org: 400 req / 1 kB` on this same route, against four Playwright passes that record 0. Both are
real measurements of the same build. The candidate explanation I tested and **could not support** is that Playwright
misses worker-issued requests: `worker.json` shows the MapLibre worker
(`maplibre-gl-worker.mjs`) is created in all three variants and issues **0 `fetch` calls**, while the 27 terrain
tiles in `tiles-template` appear on the **main thread** — so DEM tile traffic here is main-thread traffic and was
never hidden from the page-level capture. What remains is an unexplained difference between the two harnesses
(Lighthouse's simulated session, its 1366×768 emulation, or its request accounting) and it needs one Lighthouse run
against `.qa/ab27/current` to close. **Until then the 400 figure keeps its place as the published baseline number
and must not be restated as caused by the `tiles:` key.**

**Correction to a harness claim in this section:** I wrote that "Lighthouse 13 does not expose
`audits['network-records'].details.items`". The audit is named **`network-requests`**, and
`scripts/qa/perf-matrix.mjs:353` already reads it — that is how `requestsByHost` exists at all. The 0-items probe
result was my wrong key, not a Lighthouse limitation. Distinct-URL counting is available from the report itself.

**The Esri half is now attributed, and it is a layout fact, not a tile-maths guess.** The hero canvas measures
**1440 × 2231** at a 1440 × 900 viewport — identical in all four desktop runs — because `TerrainHeroMap` renders
`absolute inset-0` inside `HeroSection`'s `relative min-h-screen` section, and that section is ~2.5 viewports tall
(the sandbox panel lives inside it). MapLibre sizes its backing store and its tile coverage to the canvas, so the
hero fetches tiles for 3.2 Mpx of off-screen surface: 276–319 distinct `server.arcgisonline.com` tiles per run
(declared `content-length` summed to 818–958 kB — note this is *declared* size, not the 80 kB *transfer* size the
Lighthouse row reports; the two are not comparable and must not be quoted against each other). The deciding test
`09` asked for — requested z/x/y set vs tiles in the painted frame — is answered by the canvas box: the painted
frame is 900 px of a 2231 px canvas.

**Do not confuse this with PERF-024.** PERF-024 is `services.arcgisonline.com` on the workstation route. This is
`server.arcgisonline.com` on the landing page — the one-character-apart hostname pair that PERF-024 explicitly
warns were previously merged into a single fake "Esri ArcGIS" column. Keeping them separate is the point.

**Regression risk of any change here.** The hero map is a visual product feature. The `tiles-template` variant
*adds* 27 requests and changes what is painted, so it cannot be judged by request count in either direction: it
must be judged on whether elevation is meant to be visible at all. Deleting the DEM source would cut nothing (it
issues 0 requests today) while silently removing a declared capability, which is the score-gaming pattern the
objective prohibits.

**Prohibited non-fix:** adding `preconnect`/`dns-prefetch` for these hosts and calling the problem solved — that
changes when the requests start, not how many there are.

**Pixel noise floor, recorded because it bounds what the screenshots can prove.** Two runs of the *same* `current`
build differ by `meanChannelAbsDiff 0.252` / `0.57 %` of pixels (the camera choreography is time-based). Against
that baseline: `url-key` = 0.563 / 1.10 %, `tiles-template` = 1.591 / 2.96 %. Both variants move more pixels than
the noise floor, but neither is large enough to read as "elevation appeared", and `url-key` fetches no terrain at
all — so the honest reading is that the DEM key change is **visually near-inert at this settle time**, not that it
is proven inert.

**Owner**: **OPT-057** (closed as REJECTED — no code change shipped; `09` records the decision and the follow-ups).
**Complexity** S for the key change, M for the canvas-size question that actually drives the count. **Priority** P2:
the measured inefficiency is real (a canvas 2.5× the viewport, fetching tiles for the part nobody sees) but no user-
facing slowness is attributable to it yet, and the fix is a layout decision, not a config edit.

---

## PERF-028 — the hero's layer toggles compare two id vocabularies that never intersect

**Category**: rendering correctness, with an accessibility-state consequence. **Affected**: PAGE-001 `/` desktop
(map scene only).

**Evidence — FACT by code read, three files:**

```ts
// src/components/landing/heroCanvasTypes.ts:61
export type LayerToggleId = "buildings" | "parcels" | "analysis" | "flows";

// src/components/landing/TerrainHeroMap.tsx:498-511
const allLayerIds = ['hillshade','hero-buildings-fill','hero-parcels-fill',
                     'hero-parcels-stroke','hero-flow-lines','hero-labels'] as const;
allLayerIds.forEach(id => {
  const visible = visibleLayersState.includes(id as LayerToggleId);   // ← never true
  if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', visible ? 'visible' : 'none');
});
```

`visibleLayersState` holds `LayerToggleId`s; `allLayerIds` holds **MapLibre layer ids**. The two sets have no member
in common, so `visible` is `false` for all six layers on every run of this effect. The `as LayerToggleId` assertion
is what keeps the compiler quiet: I checked the pattern in isolation with the repo's own TypeScript
(`--strict --target es2020`) and it compiles with **exit 0**, so no gate will ever catch this.

**Two further consequences of the same two lines.** (a) `hillshade` and `hero-labels` are not toggle ids at all, so
even a correct comparison could never turn them back on. (b) `HeroSection.tsx:187-192` initialises
`layers = {buildings:true, parcels:true, analysis:true, flows:true}` and renders the toggle bar with
`aria-pressed={layers[id]}` (`:499`), but mounts `TerrainHeroMap` at `:268-275` **without** the `visibleLayers`
prop — so the child's state starts `[]` and the parent's four "on" flags are never conveyed. The control surface
reports four active layers.

**Measured, not inferred (2026-10-08).** The read-only React-fiber probe (`docs/performance/artifacts/hero-map/ab28-fiber.json`) and the click probe
(`docs/performance/artifacts/hero-map/ab29-interact.json`, Playwright chromium headless, 1440×900, `.qa/ab27/current` served by `vite preview`) read
`getLayoutProperty(id,'visibility')` off the live Map instance beside the live `aria-pressed` of each toggle. Retesting
falsified what this section first claimed, so the claim is stated in the order the measurements came in:

| Step (one page load, clicks in this order) | `hillshade` | `hero-buildings-fill` | `hero-parcels-fill` | `hero-parcels-stroke` | `hero-flow-lines` | `hero-labels` | `aria-pressed` B/P/A/F |
|---|---|---|---|---|---|---|---|
| at rest (10.5 s) | `(unset)` | `(unset)` | `(unset)` | `(unset)` | `(unset)` | `(unset)` | true/true/true/true |
| after clicking **Buildings 3D** | `none` | `none` | `none` | `none` | `none` | `none` | **false**/true/true/true |
| after clicking **Parcels** | `none` | `none` | `none` | `none` | `none` | `none` | false/**false**/true/true |
| after clicking **Analysis**, **Data Flows** | `none` ×6, unchanged | | | | | | false/false/**false**/**false** |

`(unset)` is MapLibre's default, i.e. **visible**. So:

- **Retracted:** "all six hero overlay layers are pinned to `visibility: none`". At rest they are *not* pinned — the
  effect at `:498-511` has not run yet, and the layers sit at their default. The screenshots that looked like "hidden"
  are explained by PERF-029 (`load` never fires, so the layers are never *styled/painted* either), not by this effect.
- **Confirmed, and worse than "inert":** the **first** interaction hides **all six** layers, including `hillshade` and
  `hero-labels` which belong to no toggle, and they never come back — no later click restores any of them, because
  `visible` is `false` for every id on every run.
- **The a11y consequence is now measured, not "candidate":** after clicking Buildings 3D, three toggles report
  `aria-pressed="true"` while the layers they claim to control are `visibility: none`. That is `aria-pressed`
  (4.1.2 Name, Role, Value) asserting a state the product does not have, on top of the correctness bug.

The two further consequences of the same lines still stand: `hillshade`/`hero-labels` are not toggle ids at all, so a
correct comparison could never address them (`:498-511`), and `HeroSection.tsx:268-275` mounts `TerrainHeroMap`
**without** the `visibleLayers` prop while `:499` renders `aria-pressed={layers[id]}` from an all-true `layers`
(`:187-192`) — the parent's four "on" flags are never conveyed to the child, whose state starts `[]`.
The `as LayerToggleId` assertion keeps the compiler quiet: I checked the pattern in isolation with the repo's own
TypeScript (`--strict --target es2020`) and it compiles with **exit 0**, so no gate will ever catch this.

**Environment caveat, stated because it bounds the claim:** the click sequence was measured in headless Chromium
against a local preview build. The mechanism itself (two disjoint id vocabularies compared with `includes`) is a code
fact and does not depend on the browser; the *observed* hiding does, and has not been re-checked in a headed browser
or on the deployed origin.

**Why this is P1 while PERF-027 is P2.** It is not a budget item; it is a shipped feature that does not work and a
control whose reported state does not match the product. Under the objective's severity model that is correctness
and a11y-state, not polish — and the accessibility rule means a performance change may not be used to paper over it.

**Prohibited non-fix:** hiding the toggle bar, or defaulting `layers` to `false` so the buttons match the map. That
makes the lie consistent instead of fixing it.

**Owner**: **OPT-058** (filed in `09`). **Complexity** S once the vocabularies are reconciled. **Priority** P1.

---

## PERF-029 — the hero's `map.on('load')` never fires, so every side effect inside it is dead

**Category**: rendering correctness / shipped feature that does not run. **Affected**: PAGE-001 `/` desktop, map scene
only (mobile and reduced-motion get the fallback per `HeroSection.tsx:127-138 decideScene()`).

**Evidence — MEASURED 2026-10-08 14:17 SAST**, artifact `docs/performance/artifacts/hero-map/ab30-attrib.json`
(README in that directory explains how to read it and how to reproduce it). Playwright chromium (headless), 1440×900,
three **same-build** variants from `.qa/ab27/` served by `vite preview`. The probe walks the React fiber tree read-only
to reach the live `map`, then installs `map.once('load')` and `map.on('error')` at **≈1 s** — before the style could
settle — so a late fire would be timestamped rather than missed. Nothing in `src/` was modified.

| Variant | main-thread requests | `loaded()` at 4 s / 11 s / 21 s | `loadFiredAt` | `getTerrain()` | `hero-analysis-ring-fill` | zoom | `map.on('error')` fires |
|---|---|---|---|---|---|---|---|
| `current` (as shipped) | 286 | false / false / false | **null** | **null** | **MISSING** | 10.8 | **0** |
| `url-key` (DEM `url:`) | 316 | false / false / false | **null** | null | MISSING | 10.8 | 0 |
| `tiles-template` (DEM `{z}/{x}/{y}`) | 295 | false / false / false | **null** | null | MISSING | 10.8 | 0 |

Per-source `map.isSourceLoaded(id)` — identical in all three variants at all three timestamps:

```
esri-dark-gray        (raster,      server.arcgisonline.com/…/World_Dark_Gray_Base/…/{z}/{y}/{x})  → false
esri-dark-gray-labels (raster,      server.arcgisonline.com/…/World_Dark_Gray_Reference/…/{z}/{y}/{x}) → false
demotiles-terrain     (raster-dem)  → false
openfreemap-buildings (vector,      tiles.openfreemap.org/planet)                                  → true
hero-parcels          (geojson)     → true
hero-flows            (geojson)     → true
```

**What is dead as a result.** `map.on('load')` is the only place `TerrainHeroMap.tsx` runs `setTerrain`,
`setAnalysisRing`, `isReadyRef.current = true; onReady?.()`, the canvas click handler, and the delayed `easeTo` to
`SETTLE_CAMERA` (zoom 14). Measured directly: `getTerrain()` is `null`, the analysis-ring and inspected-point layers
do not exist, the camera is still at `INITIAL_CAMERA` (`zoom 10.8`, `[18.4241, -33.82]`, pitch 60, bearing −18) after
21 s, and `onReady` therefore never fires. Three independent symptoms, one cause — which is why the earlier
"the layers are hidden" reading of the same screenshots was wrong: they were never *configured*, not never *created*.

**Attribution, and the limit of it.** The sources that never complete are exactly the two `raster` sources and the
one `raster-dem`; the `vector` source (also a third-party HTTP tile host) and both `geojson` sources do complete. So
the discriminator in this measurement is **raster-family tile sources**, not "third party" and not "network failure" —
there were **no** failed requests, **no** `error` events from MapLibre, and the only HTTP ≥ 400 in the whole page was
first-party (`GET /api/health` → 404 on the preview origin, which has no API; that 404 is OPT-053's subject and is not
related to the map).

**Correcting my own earlier sentence about the DEM key.** OPT-057's close-out said the `tiles:`/`url:` defect was
"inert". Measured against `load`, it *is* inert in the specific sense that matters: **all three variants behave
identically**, including the one that successfully fetched 27 real terrain PNGs. Fixing the DEM key does not make the
hero work. That is a stronger rejection of OPT-057-as-a-perf-fix than the request-count A/B alone, and it also means
nobody should "fix" the DEM key and then claim the hero is repaired.

**It reproduces on the deployed origin — this is not my harness (2026-10-08 14:33 SAST).** The same read-only fiber
probe run **anonymously against `https://capewise-fd-dev.web.app/`** in Playwright Chromium returned
(`docs/performance/artifacts/hero-map/ab31-arms-run1-deployed.json`):

| Probe | `loaded()` | `isSourceLoaded` (esri / esri-labels / DEM / ofm-buildings / parcels / flows) | `terrain` | ring layer | zoom | canvas |
|---|---|---|---|---|---|---|
| @12 s | **false** | false / false / false / true / true / **false** | **null** | **MISSING** | 10.8 | 1440×2231 |
| @22 s | **false** | false / false / false / true / true / true | null | MISSING | 10.8 | 1440×2231 |

Two things make this conclusive rather than suggestive. First, `map.loaded()` is a live state query, so `false` at 22 s
means the load had not happened by then regardless of when the probe attached — the hook timestamp alone could not
distinguish "missed" from "never", the state query does. Second, every symptom that made this a *product* problem is
present on the live site: `getTerrain()` null, `hero-analysis-ring-fill` missing, camera still at `INITIAL_CAMERA` z10.8
after 22 s, and the same 1440×2231 canvas PERF-027 measured. The `hero-flows` geojson source flipping to loaded between
the two probes also proves sources *can* complete here — so this is not a global "MapLibre is stuck" state.

**Therefore: real desktop users get a hero with no terrain, no analysis ring, no click-to-inspect and no camera
choreography, and `onReady` never fires.** That is a P1 correctness defect on the landing page, not a measurement
artifact, and it outranks every request-count question on this route.

**OPT-059 Step 1 is now RUN, and it splits this finding in two** (2026-10-08 15:14 SAST;
`docs/performance/artifacts/hero-map/ab32-arms.json` — 7 arms × 14 s, headless **and** headed — and
`ab33-demgate.json` — 6 arms read at 14 s **and** 30 s). The page under test is `.qa/ab31/`, a 120-line MapLibre
style with no React, no Tailwind and no app bundle, whose sources, layer order and camera are copied from
`TerrainHeroMap.tsx:303-425`.

| Arm (flat camera, canvas 1440×2231) | Sources | `load` fired? | `map.loaded()` | `isSourceLoaded` per source | ESRI reqs | demotiles reqs | decode-failure errors |
|---|---|---|---|---|---|---|---|
| **control** — empty style | none | **yes, 279 ms** | true | (no sources) | 0 | 0 | 0 |
| **B2** — `esri-dark-gray` + `esri-dark-gray-labels` only | 2 raster | **yes, 6 350 ms** | true | both **true** | 174 | 0 | **0** |
| **B3** — B2 + `demotiles-terrain` (`tiles:[…tiles.json]`, as shipped) + `hillshade` | 2 raster + raster-dem | **no, 14 s and 30 s** | **true** | all three **true** | 174 | 87 | **19** |
| **D7** — B3 with the DEM key swapped to `{z}/{x}/{y}.png` | 2 raster + raster-dem | **no, 14 s and 30 s** | **true** | all three **true** | 174 | 135 | **0** |
| **B3b/D7b** — same two, shipped camera (pitch clamps 62→60) | 2 raster + raster-dem | no, 14 s and 30 s | false @14 s (B3b reaches true by 30 s) | labels + DEM **not** loaded @14 s | **686** | 237–347 | 0 |

Four conclusions, and the third one is the reason this finding changed shape:

1. **The two ESRI `raster` sources are exonerated.** With the DEM absent they both complete and `load` fires
   (B2). So `openfreemap-buildings`'s early success in the app was not a vector-vs-raster distinction — the
   ESri rasters are simply slower (6.35 s for two of them).
2. **The `demotiles-terrain` key is not the `load` gate.** B3 and D7 differ only in that one declaration and behave
   identically: no `load` at 30 s in either. That is the *third* independent confirmation of OPT-057's rejection, and
   it means the DEM key must never be offered as the hero fix.
3. **`load` is not delivered even when every public completion flag says the map is ready.** In B3 and D7
   `map.loaded()` and `map.isStyleLoaded()` are both `true` and all three sources report loaded, at 14 s *and* 30 s,
   while the `once('load')` handler attached synchronously after `new Map()` never ran. That is a
   ready-state/event divergence, and it is the single most actionable fact in this section: **a hero that gates its
   side effects on `load` alone can never become ready on a style containing a `raster-dem` source, no matter how
   fast the network is.**
4. **The shipped camera is a second, independent blocker.** At pitch 62 (clamped to 60 by MapLibre) the same arms need
   686 ESRI and 237–347 demotiles requests and the labels + DEM sources are still unloaded at 14 s, where the flat
   camera needed 174 and reached completion. This connects PERF-029 to PERF-027's measured 1440×2231 canvas: the canvas
   and pitch multiply the tile set a raster source must finish before it is complete.

**Bounds on what the harness proves — stated, not hidden.**

- Every arm of my built page logs `Worker failed to load. Check that the worker URL is correct.` The **app does not**
  (ab30 recorded zero MapLibre `error` events). Terrain/DEM quantization normally happens in that worker, so a
  harness-only DEM failure mode cannot be excluded from conclusion 3. The control firing at 279 ms and B2 at 6 350 ms
  show the harness *can* deliver `load`; what it cannot prove alone is that the app's missing `load` has the same
  mechanism as my arms' missing `load`.
- In the app the two ESRI rasters and the DEM all report **not** loaded, while in B2 the ESRI rasters report loaded.
  So the app's non-completion is *not* reproduced here, and the app's `load` failure is most likely conclusion 4
  (camera × canvas × raster completion) rather than conclusion 3. Both point at the same remediation, which is why the
  plan can proceed without resolving this last distinction by more probing.
- The `?h=` canvas was fixed by the driver, not by the hero's own flex/grid CSS, so it reproduces the 2231 px height
  without reproducing how the app arrives at it.
- `arms 5/6` in `ab32-arms.json` used an **empty** `FeatureCollection` for `hero-parcels`/`hero-flows` for simplicity.
  Those two rows therefore under-report geojson completion versus the app (which uses real `heroSceneData`) and must not
  be read as evidence about the geojson sources. `ab30`/`ab31` remain the geojson evidence.

**Therefore: real desktop users get a hero with no terrain, no analysis ring, no click-to-inspect and no camera
choreography, and `onReady` never fires.** That is a P1 correctness defect on the landing page, not a measurement
artifact, and it outranks every request-count question on this route. The remediation is now named in `09` OPT-059
Step 2: gate the hero's ready path on `isStyleLoaded()`/`loaded()` with `styledata` as the trigger instead of `load`
alone, and stop making a shipped feature depend on an event that this evidence shows is not reliably delivered.
**That named remediation was itself falsified by measurement on the same day and replaced — see the Step 2 block
below. Read it as the superseded first attempt, not as the plan.**


**Why this is P1 and sits above OPT-058 in the dependency order.** OPT-058's toggle mapping cannot be *verified* while
`load` never fires: the layers a corrected toggle would address are the same layers whose styling never gets applied,
and `hero-analysis-ring-fill` does not exist at all — the Analysis toggle has nothing to toggle. Fixing the vocabulary
without resolving this produces a control that is correctly wired to a dead feature. **Closed 2026-10-08 16:20 SAST:
the ring layers now exist on the live map (Step 2 below), so OPT-058 is genuinely unblocked rather than
provisionally unblocked as it was at 15:14.**

**OPT-059 Step 2 — implemented and measured (2026-10-08 16:20 SAST). Status: VALIDATED for the readiness effect; the
request-cost and deployed-origin halves of its DoD are NOT met (see bounds).** One file changed,
`src/components/landing/TerrainHeroMap.tsx`, **+22/−2**. The single `map.on('load', …)` gate is replaced by an
idempotent `runReadySideEffects()` registered on `load`, `styledata` **and** `sourcedata`, which runs only when a
content-specific predicate passes (`TerrainHeroMap.tsx:478-480`, body `:482-535`, registration `:538-540`; line
numbers as of 2026-10-08 18:35 SAST, after OPT-058 landed in the same file and shifted them):

```
const HERO_GEOJSON_SOURCES = ['hero-parcels', 'hero-flows'];
const heroContentReady = () =>
  !!map.getLayer('hero-labels') && HERO_GEOJSON_SOURCES.every((id) => map.isSourceLoaded(id));
```

`runReadySideEffects()` returns early while the predicate is false or `isReadyRef.current` is set; when it does run it
`map.off`s its own three listeners **before** executing, then performs exactly the body that was already inside
`load` — `setTerrain`, `setAnalysisRing(heroSceneData.rings)`, `isReadyRef.current = true`, `onReady?.()`, the canvas
click handler, the `prefersReducedMotion`-gated `easeTo` — so no new behaviour ships and nothing was moved outside the
ready body. The predicate is content-specific on purpose: `getLayer('hero-labels')` because the ring layers are
inserted with `beforeId: 'hero-labels'`, and the two geojson sources because they are the sources the side effects
consume and ab30/ab31 measured them loaded (by 4 s and 14 s) while the raster family never completes.

**The first Step-2 attempt was gated on whole-style readiness and it measured dead.** `isStyleLoaded()` + `styledata`
gave `terrain=null`, ring MISSING, zoom 10.8 at 30 s: the app's style never completes at the shipped camera, so that
gate — which `09` proposed and which this section recommended above — could not open. That is the falsification, and
the per-source gate replaced it. Neither gate is a timer, so the prohibited non-fix below is still respected.

| Live `map` read by the read-only fiber probe (chromium headless, viewport 1440×900, deviceScaleFactor 1, production builds served by `vite preview`; read at 14 s **and** 30 s, identical at both) | BEFORE (`ab36-pair.json` → `variants.before`) | AFTER (`ab36-pair.json` → `variants.after`, agreeing with `ab35-verify.json`) |
|---|---|---|
| `getTerrain()` | `null` | `{"source":"demotiles-terrain","ex":0.8}` |
| `hero-analysis-ring-fill` / `hero-analysis-ring-stroke` | **MISSING / MISSING** | `(unset=visible)` / `(unset=visible)` |
| camera | z **10.8**, pitch 60, `[18.4241,-33.82]` = `INITIAL_CAMERA` (never settled) | z **14**, pitch 55, `[18.4241,-33.9249]` = `SETTLE_CAMERA` (the settle ran) |
| `map.loaded()` / `map.isStyleLoaded()` | false / false | **false / false — NOT fixed** |
| six overlay layers (`hillshade`, `hero-buildings-fill`, `hero-parcels-fill`, `hero-parcels-stroke`, `hero-flow-lines`, `hero-labels`) | all `(unset=visible)` | all `(unset=visible)` — unchanged, nothing hidden |
| `hero-inspected-point` | MISSING | MISSING — it is created only by a click and the probe does not click, so this row is evidence about nothing |
| `aria-pressed`, nine buttons | `FY20=false, C3=false, SR1=false, Macro Orbit=false, District Massing=true, Buildings 3D=true, Parcels=true, Analysis=true, Data Flows=true` | the same nine values, unchanged |
| canvas | 1440×2231 | 1440×2231 |
| `The source image could not be decoded` console lines | 0 | **0** |
| entry chunk | `assets/index-CirozJ6Q.js` | `assets/index-DgF8y6qE.js` (build tails `✓ built in 3.00s` / `2.88s`) |

The before/after columns above are the **same-tree pair**: both builds come from one working tree (`trunk 6f4e940253`,
worktree `/home/mr/Desktop/capewise-ab36-pair`) and differ in exactly this one file, which is what makes the pair
attributable — the earlier `ab30`/`ab31` before-state was a different build and is superseded here as the "before"
column for this comparison. `.qa/ab35-verify.json` is a separate later read of the final code on the main tree and
agrees with the AFTER column on every row it records (its `outDir` is `.qa/ab34/after`, so it is not part of the
`ab36` pair); `ab36` additionally carries the BEFORE column. The screenshot pair
`.qa/ab36-before.png` / `.qa/ab36-after.png` (823 kB / 816 kB) stays in the gitignored `.qa/` tree by campaign rule —
enormous binaries are not committed without a reason — and `hero-map/README.md` records where to find it.

**Bounds on Step 2 — stated, not hidden.**

- **`map.loaded()` and `map.isStyleLoaded()` remain `false` at 30 s on both sides.** The change does not make the
  style complete and must never be worded as "load now fires" or "`loaded()` is now true": it removes the hero's
  *dependency* on those two flags. Whether `load` itself ever fires in the app is still not measured.
- `onReady` firing is an **INFERENCE, not a measurement.** No artifact counts the callback. The inference is: the
  scheduled `easeTo` is the last statement of the ready body and the camera demonstrably reached `SETTLE_CAMERA`, and
  `onReady?.()` precedes it in the same synchronous block. That is strong, but it is a code position plus a measured
  runtime effect, not an observation of the callback. The probe also records zoom/pitch/center only — `bearing` (0 in
  `SETTLE_CAMERA`) was never read.
- **No request-count evidence comes from the pair.** `requests.total` is `0` on both sides, i.e. this capture recorded
  no requests, so the restored layers' traffic cost is unmeasured and OPT-059's "added request count measured and
  reported" DoD item is **not met**. `scripts/qa/perf-matrix.mjs` `requestsByHost` for PAGE-001 desktop ×3 remains
  outstanding, and PERF-027's Lighthouse-400-vs-Playwright-0 conflict stays **UNRESOLVED**.
- **The deployed origin has not been re-probed with the fixed build.** `ab31-arms-run1-deployed.json` proved the defect
  live; the live site still serves the unfixed bundle as of this entry, so "users are fixed" is not a claim this file
  can make yet.
- The Step-1 harness bound is carried forward unchanged: every arm of the built bisect page logs
  `Worker failed to load. Check that the worker URL is correct.` while the app logs zero MapLibre errors, so the Step-1
  conclusion remains a **mechanism candidate, not the app's proven root cause**. Step 2 is correct under either
  explanation, because a per-source content gate does not care which of the two mechanisms starved `load`.
- **Still open, not closed by this change:** OPT-055/PERF-025 — the `demotiles-terrain` `tiles: […tiles.json]` key, now
  *named* as the cause of the decode errors, is a separate unfixed defect (this probe ran on a preview origin and
  logged 0 decode lines, which does not clear the deployed-desktop case); `INITIAL_CAMERA.pitch: 62` is still clamped
  to 60 by MapLibre and remains a dead declared value, deliberately left out of scope here; OPT-058/PERF-028 was
  unblocked by this change and has since landed in the same working tree — its own evidence and status belong to the
  PERF-028 section above and are not spoken to by this entry. Because both changes are now in one tree, the
  outstanding `requestsByHost` capture should be taken on the build that carries **both**.

**Gates run on the final code:** `npx tsc --noEmit` exit 0 · `npx eslint src/components/landing/TerrainHeroMap.tsx
--quiet` exit 0 · `npm run test:quality` `SUMMARY passed=40 failed=0` · `npm run security:scan` gitleaks, no leaks
found · `git diff --check` clean. **No accessibility regression:** nothing hidden, no label/focus/state semantics
changed — all six overlay layers remain visible and the nine `aria-pressed` values are identical before and after.
**No SEO-relevant surface touched.** NOT RUN: any Lighthouse re-run (no CWV or category delta is claimed anywhere in
this block), and the deployed-origin re-probe named above.

**Prohibited non-fix:** swapping `map.on('load')` for `map.once('render')`/`setTimeout`, or calling `setTerrain`
before the source is loaded. That silences the symptom and can produce a blank or frozen hero, which is the visual
regression this finding is currently *protecting against*.

**Owner**: **OPT-059** (filed in `09`). **Complexity** — Step 1 S (measurement only), Step 2 **S, confirmed**: one
file, +22/−2, no new dependency and no new abstraction. **Priority** P1. **Status: Step 2 VALIDATED 2026-10-08 16:20
SAST**, with the four named bounds above (whole-style readiness still false, `onReady` inferred not measured, request
count not captured, deployed origin not re-probed) still open.

---

### PERF-030 · The GIS workstation loads third-party basemap tiles with no provider attribution rendered at all

**Category: third-party licensing / correctness — NOT a performance finding.** It is registered here because the
`06` register is the cross-site findings list and this was surfaced by `09` OPT-054's own Step 0 attribution check;
it is filed explicitly as non-performance so nobody files it a second time as a "best practices" item.

**Severity P1.** Discovered 2026-10-09, **fixed and verified the same day**.

**Affected routes**: `/app/map` (measured), `/3d-story` and the landing hero (code-adjacent, not measured).
`/app/map3d` is **auth-gated** (`App.tsx:239` — verified twice: it redirects to `/sign-in` on both the deployed
origin and a local production build), so its runtime state is **UNVERIFIED** and remains blocked on `OPT-003`.

**Evidence (deployed origin, guest, real Chrome, 1350×900, canvas 1051×804, HTTP 200, `finalUrl` = `/app/map`).**
The MapLibre attribution control is present and carries **`maplibregl-attrib-empty`** — MapLibre's own class for
"no source contributed any attribution":

```html
<details class="maplibregl-ctrl maplibregl-ctrl-attrib maplibregl-attrib-empty" …>
  <summary class="maplibregl-ctrl-attrib-button" title="Toggle attribution" aria-label="Toggle attribution"></summary>
  <div class="maplibregl-ctrl-attrib-inner"></div>
```

and a whole-document `innerText` scan returned **Esri 0 · Maxar 0 · Earthstar 0 · OpenStreetMap 0 · CARTO 0 ·
MapLibre 0**. The only text inside the map container was the scale control's `500 m`.

**Root cause — and it is not the control.** `MapPage.tsx:6086` mounts a working
`<AttributionControl position="bottom-right" compact …>` whose inline style matches the empty `<details>` exactly,
so the control was correctly wired all along. The Esri raster `<Source>` declarations at
`MapPage.tsx:4776-4803` (basemap, five tile-URL branches) and `:4806-4812` (hybrid labels) **omit the
`attribution` property**, so there was nothing for any control to render. Contrast `:653`, where injected
open-data vector sources *do* set attribution — a guest sees none of those, which is why the control rendered empty.
`DataAttributionModal.tsx` holds the correct statutory Esri credit string, but it is an opt-in dialog, not
on-map attribution; `LayerAttributionBar.tsx` is typed `activeLayers: ActiveInjectedLayer[]` — injected layers
only, never the basemap.

**Fix (shipped).** Supply attribution at the source: `attribution` on the basemap `<Source>`, conditional so
`terrain` credits `© OpenTopoMap (CC-BY-SA)` rather than Esri (crediting Esri for OpenTopoMap tiles would have
been a second wrong-attribution defect), and `© Esri, Maxar, Earthstar Geographics` on the hybrid-labels source —
the same string `Map3DPage.tsx:251` already uses, so no new canonical text was invented.

**Verified** in a production build at a guest origin: the control flips to
`maplibregl-compact-show` and `.maplibregl-ctrl-attrib-inner` contains
`© Esri, Maxar, Earthstar Geographics`; the document scan now reports Esri 1 / Maxar 1 / Earthstar 1.

**Regression caught and corrected, not shipped.** Attribution created a `<summary>` target where none had
rendered, so axe reported **`target-size` (serious, WCAG 2.5.8)** — `/app/map` desktop read **2 rules / 3 nodes
including `target-size ×1 — summary`**, against **0 rules / 0 nodes** in the artifact committed before this task on
the same route (`.qa/opt054/a11y-ts.log`). The cause is invisible to a code read: the element measures **44×44** with `min-height: 44px`, yet its
`<details>` parent is **24 px** tall, so axe scored the *unobscured* hit area as **44×7 with a 2 px safe
distance**. Resolved with `compact={false}` in both surfaces (`MapPage.tsx:6089`,
`MapCanvasZone.tsx:284`) — no toggle exists to be undersized, and the credit is now permanently visible rather
than collapsible, which is the stronger licence posture as well as the WCAG-safe one. Verified: `target-size`
gone, mobile 0/0. Full write-up: `09` §OPT-054 Result, `03` §14.

**Explicitly out of scope**: the 536 kB / 48-request basemap payload itself. Per NO-SCORE-GAMING the basemap is
the product; shrinking it by degrading the map is not an optimisation. That half stays in `PERF-024`/`OPT-054`.

**Owner**: **OPT-054** Step 0 (this finding is that step's outcome). **Priority** P1 · **Complexity** XS.
**Status: VALIDATED 2026-10-09.**

---

## PERF-031 · **RETRACTED** — the 0.22 / 0.33 "late landing-page shift" was the probe's own positive control, not a page event

**Category** rendering stability (CLS) — **reclassified to measurement-integrity** · **Affected** no route; affected
the instrument · **Severity** ~~P2~~ → **not a defect** · **Status** **RETRACTED 2026-10-09, same day it was filed.
HARNESS ARTIFACT.** · **Owner** was **OPT-061**, now closed rejected.

> **Why this section stays in the file.** The audit's own rule is that a retraction is evidence and must not be
> buried. What is kept below: the claim as originally filed, the numbers that appeared to support it, and the two
> checks that destroyed it. What is corrected: every consequence drawn from it.

**The claim as filed (2026-10-09, ~11:40 SAST).** Every `.qa/opt055/*` run carries a `cls.parts` array alongside the
headline `cls.value`, and the parts contained a second entry the value did not:

| arm | reported `cls.value` (desktop) | extra part | at | reported (mobile) | extra part | at |
|---|---|---|---|---|---|---|
| V0 shipped | 0.00793 / 0.00793 / 0.00775 | **0.22222** `div` | 33,996–35,892 ms | 0.01044 ×3 | **0.32787** `div` | 42,215–42,266 ms |
| V1 terrarium | 0.00801 / 0.00305 / 0.00801 | 0.22222 `div` | 44,226–57,360 ms | 0.01044 ×3 | 0.32787 `div` | 42,286–42,336 ms |
| V2 terrarium-z14 | 0 / 0.00801 / 0.00801 | 0.22222 `div` | 37,377–37,965 ms | 0.01044 ×3 | 0.32787 `div` | 42,317–44,187 ms |
| V3 no terrain | 0 / 0.00801 / 0.00275 | 0.22222 `div` | 30,928–30,968 ms | 0.01044 / 0 / 0 | 0.32787 `div` | 42,236–42,309 ms |
| OPT-059 **before** Step 2 | 0.00305 / 0.00775 / 0.00793 | 0.22222 `div` | 31,233–32,398 ms | 0.00696 / 0.01044 / 0.01044 | 0.32787 `div` | 42,226–42,288 ms |

From that table the filed conclusion was: a deterministic, build-independent shift of exactly 0.22222 / 0.32787,
firing after the reads, therefore `/`'s session CLS is **0.2301 desktop / 0.3383 mobile** — over the 0.10 line on the
most-visited indexable page, while every published number said 0.0077. **That conclusion was wrong.**

**Disproof 1 — an independent instrument does not see it.** `.qa/cls-attrib.mjs` (the tool that closed PERF-021) was
run against `/` on a current-tree build with a **65-second** settle window and no injected content. It reports
**desktop CLS 0.0080 with a single 6,111 ms event** (the hero `h1` text moving `dy=-6`, plus header/button width
changes) and **mobile CLS 0.0104 with a single 4,375 ms event**. Nothing at 31 s, nothing at 42 s, nothing at 57 s.
The 0.0080 / 0.0104 match the published 0.0077 / 0.0104, so the published numbers were never the truncated ones.

**Disproof 2 — the values are the viewport arithmetic of the probe's own control.** `.qa/opt055/variant-probe.mjs`
line ~228:

```js
// positive control: force a layout shift and require the observer to see it, else "CLS 0" is meaningless
const ctrlBefore = await page.evaluate(() => window.__cls);
await page.evaluate(() => { const d = document.createElement('div');
  d.style.cssText = 'height:300px;…'; document.body.prepend(d); });
```

The probe **prepends a 300 px block to `document.body`** to prove its CLS observer works, and `cls.value` is
deliberately sampled *before* that injection — which is exactly why the value excludes it and the parts array
includes it. The magnitudes are then fixed by viewport height, not by the page:

- desktop 1350×900: distance fraction 300/900 = 0.33333, impact fraction 600/900 = 0.66667 → **0.33333 × 0.66667 = 0.22222**
- mobile 412×915: 300/915 = **0.327868…** → recorded **0.32787**

Two "mysterious" constants, both exactly derivable from the viewport height of the harness. The "34 of 34 runs"
reproducibility that made the claim look airtight is the reproducibility of a `waitForTimeout` sequence, and the
desktop spread (31–57 s) is simply when each arm reached that point in its own timeline.

**What was wrong in the filed version, item by item.**

1. *"The event is not caused by anything OPT-055 or OPT-059 changed"* — correct observation, wrong subject: it is not
   caused by the application at all.
2. *"A shift value that repeats to five decimal places across five builds is a deterministic geometry change"* — the
   reasoning was sound and the conclusion was right; the geometry was the harness's, injected on purpose.
3. *"`/`'s session CLS is 0.2301 desktop / 0.3383 mobile, over the 0.10 line"* — **withdrawn.** Those sums added a
   self-inflicted shift to a valid total. `/` remains 0.0077 / 0.0104 as published, corroborated by an independent
   65 s instrument.
4. *The "same measurement trap as PERF-026, at four times the magnitude"* — **withdrawn.** PERF-026's
   entry-vs-session distinction is unaffected: `.qa/opt056/cls-ab.mjs` injects nothing (checked: no
   `createElement`/`prepend` in that instrument), so the `/sources/:sourceId` 0.19352 session value stands on its own
   frame-rate trace.

**What survives, and is the actually useful part.**

- **A positive control that mutates the DOM must be excluded from every derived metric, and the exclusion must be
  visible in the artifact.** `variant-probe.mjs` does exclude it from `cls.value` — correctly — but writes it into
  `cls.parts`, where a reader six hours later cannot tell an injected control from an observed event. Fix for any
  future probe: tag control-generated entries (e.g. `injected: true`) or write the control's shift to a separate
  field.
- **Reproducibility is not evidence of externality.** A harness bug reproduces perfectly; that is the least
  distinguishing property it has.
- **The cheap disproof was available before filing.** One `grep -n "prepend\|createElement" <the probe>` against the
  instrument that produced the artifact answers "is this ours?" in seconds. It was run only after a second
  instrument happened to disagree.
- **Related but separate, still true:** the landing-page best-practices 96 seen on the *local* Lighthouse mobile row
  is a 404 plus a missing CSP, not PERF-025's decode error (see PERF-025's 2026-10-09 update). That stays.

**No action required on the application.** `05`, `07`, `09` and `11` carried the withdrawn session-CLS figures; each
is corrected in place. **Filed and retracted the same day; retained as a measurement-integrity record.**

---

### ⚠ SUPERSEDED — the original filing of this finding, retained verbatim for the audit trail

**Everything from here to the end of this section is the text as first written on 2026-10-09 and is contradicted by
the retraction above.** It is kept because the retraction is only meaningful if the mistake is readable: the table is
real data, the reasoning was valid on its face, and the conclusion was wrong. Do not cite any number below without
the retraction above it.

| arm | reported `cls.value` (desktop) | the part it excludes | at | reported (mobile) | the part it excludes | at |
|---|---|---|---|---|---|---|
| V0 shipped | 0.00793 / 0.00793 / 0.00775 | **0.22222** `div` | 33,996–35,892 ms | 0.01044 ×3 | **0.32787** `div` | 42,215–42,266 ms |
| V1 terrarium | 0.00801 / 0.00305 / 0.00801 | 0.22222 `div` | 44,226–57,360 ms | 0.01044 ×3 | 0.32787 `div` | 42,286–42,336 ms |
| V2 terrarium-z14 | 0 / 0.00801 / 0.00801 | 0.22222 `div` | 37,377–37,965 ms | 0.01044 ×3 | 0.32787 `div` | 42,317–44,187 ms |
| V3 no terrain | 0 / 0.00801 / 0.00275 | 0.22222 `div` | 30,928–30,968 ms | 0.01044 / 0 / 0 | 0.32787 `div` | 42,236–42,309 ms |
| OPT-059 **before** Step 2 | 0.00305 / 0.00775 / 0.00793 | 0.22222 `div` | 31,233–32,398 ms | 0.00696 / 0.01044 / 0.01044 | 0.32787 `div` | 42,226–42,288 ms |

**What the numbers say.**

1. **The event is not caused by anything OPT-055 or OPT-059 changed.** The magnitude is *identical* — 0.22222
   desktop, 0.32787 mobile — in every variant, including the arm with no terrain source at all and the pre-Step-2
   build. A shift value that repeats to five decimal places across five builds is a deterministic geometry change,
   not a data-dependent one: the same element, the same displacement, every time.
2. **It is late, and it is outside the measurement window.** Desktop lands 31–57 s after navigation start (the
   spread tracks host contention, not build), mobile at 42.2–44.2 s. The probe's own reads are at 14 s and 30 s, so
   `cls.value` — and every Lighthouse CLS this campaign has published for `/` — is a **pre-event** number. This is
   the same entry-vs-session trap that turned `/sources/:sourceId`'s "0.0964" into a 0.19352 session value
   (PERF-026), now caught on the landing page at four times the magnitude.
3. **Consequence for the published record:** `/`'s CLS is not 0.0077. Over a 60-second session it is
   **0.2301 desktop** and **0.3383 mobile** — both **over the 0.10 CWV line**, on the site's most-visited indexable
   page. Those two sums are arithmetic on measured parts (`0.00793 + 0.22222`, `0.01044 + 0.32787`), not a new
   measurement, and they are only valid for a session that stays open that long.

**Root cause: UNKNOWN — recorded as unknown, not inferred.** The tag is `div` with no further attribution in these
artifacts, and the audit already has two precedents for what happens when a plausible cause is guessed here
(PERF-022's diagnosis died on measurement; PERF-026's attribution was missing entirely). The candidates that the
timing makes *tempting* — a carousel or testimonial auto-advance, a scroll-reveal that changes a container's height,
the hero's camera choreography finishing, a lazily-mounted section below the fold — are **not** supported by
anything in these files, and the desktop spread (31→57 s) versus the mobile cluster (42.2 s) means a single
wall-clock timer explains the mobile arm but not the desktop one. No cause is claimed.

**Escalation condition.** This stays P2 while the shifting node is unknown. It becomes **P1 immediately if the node
is above the fold** — a 0.22–0.33 displacement of visible hero content at 30+ s is a mis-targeted-click risk for a
reader who is still looking at the headline, not a metric curiosity. It is P3 if the node turns out to be a
below-the-fold section that only a scrolling user can see.

**Prohibited fixes, named before anyone implements them:** (a) "fixing" it by capping the measurement window or
reporting only the 30 s value — the audit's own `07` rule now says measure CLS over the session; (b) wrapping the
late content in a fixed-height container chosen from a screenshot, which is how PERF-026's neighbour nearly shipped
a clipped card; (c) deleting the auto-advancing/revealing content because it shifts, if it turns out to be the
cause — that is hiding useful content for a score.

**Evidence:** `docs/performance/artifacts/probe/opt055/{v0,v1,v2,v3,v0-nocache,opt059-prefix}.json`, field
`runs[].cls.parts`. Attribution tooling that already exists and closed PERF-021: `.qa/cls-attrib.mjs`,
`.qa/cls-cause.mjs`.

**Complexity** S (attribution) then XS–S (the reservation, if one is warranted). **Priority** P2 pending
attribution. **Related:** PERF-026 / OPT-056 (same measurement trap, smaller magnitude), PERF-021 (the route's CLS
history), `07` CLS row (the session-window rule), OPT-061 (new).
