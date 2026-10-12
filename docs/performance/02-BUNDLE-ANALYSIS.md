<!--
FILE: docs/performance/02-BUNDLE-ANALYSIS.md
PURPOSE: Rank what the production build actually ships, what each route is forced to download, and which
  dependencies are paying for pages that do not use them. Evidence for PERF-001…PERF-004 in
  06-PERFORMANCE-FINDINGS.md.
LAST-VERIFIED: 2026-10-08 for §4 and §4.1 (§4 recomputed from all 22 `artifacts/lh-page-*.json` full reports and
§4.1 from the targeted `artifacts/lighthouse-p001-host.json`, every row sum-asserted against its own total);
2026-10-07 for bundle sizes, against a fresh
`vite build --outDir dist-perf` (Vite ^8.3.1, rolldown runtime), byte sizes measured with node:zlib on
dist-perf/assets, and per-route request/unused-JS data extracted from artifacts/lh-page-00{1,2,5,8}-*.json via
scripts/qa/perf-extract.mjs.
CHANGE NOTES:
  - 2026-10-08 (§4.1 added): the open item at the end of §4 — "the wider desktop fan-out is UNATTRIBUTED" — is
    **closed** by the targeted PAGE-001 × 3 re-run. `/` desktop = 1,104 requests (spread 5.1 %, stable) against
    `/` mobile = 44 (spread 0 %), same route and build. `server.arcgisonline.com` 652 req / 80 kB and
    `demotiles.maplibre.org` 400 req / 1 kB together are 95.3 % of the desktop requests for 6.7 % of the bytes.
    Filed as **PERF-027 / OPT-057**; cause left as HYPOTHESIS. No bundle, chunk or byte figure in §1–§3 changed.
  - 2026-10-08 (§4 rewritten twice in one day; the second rewrite corrected the first): §4 is now a per-host
    table across **four** distinct routes (`/`, `/sign-in`, `/sources`, `/app/map`), every row sum-asserted.
    Three new facts came out of it. (1) **PERF-023** — `services6.arcgis.com` issues exactly 2 requests on
    **all 22** archived reports, on map-less routes included, which proves the connection-health probe is
    unconditional (`ConnectionHealthContext.tsx:86,93`, provider at `App.tsx:195`). (2) **PERF-024** — the
    workstation's largest third-party payload, `services.arcgisonline.com` 48 req / 536 kB desktop, had never
    appeared in this file, because the old "Esri ArcGIS" column was a **vendor rollup computed from the landing
    reports** and silently merged two hostnames one character apart (`server.` vs `services.arcgisonline.com`).
    (3) `/app/map` rows were restored, not withdrawn: an earlier draft of this rewrite claimed they were
    unrecoverable because `lh-page-006-mobile.json` does not exist — true, but irrelevant, because `/app/map`
    is archived as `lh-page-008-*.json`. **All 22 `lh-page-*.json` are full reports carrying
    `network-requests`.** The lesson is the one `01` §8 already teaches: identify evidence by route, never by
    filename number.
  - §4's request counts are **n = 1** and now known to understate: three deployed repeats of PAGE-001
    desktop measured 778 / 912 / 997 requests (743 / 877 / 962 third-party), 28.1 % spread — see
    08-LIGHTHOUSE-BASELINE.md §7.3. The desktop rows in §4 are kept as the observation they were, with
    that correction attached; the mobile row is the one that repeats.
  - Sizes are stated three ways (raw / gzip / brotli) because Firebase Hosting negotiates on
    `accept-encoding` (observed `vary: x-fh-requested-host, accept-encoding`); comparing a raw number to
    a transferred number is how bundle audits usually lie to themselves.
  - "Unused JavaScript" is a Lighthouse coverage measure over the measured window only. On an
    interactive map route, bytes used after the user clicks are NOT waste. This file says which is which.
  - Corrects an earlier draft claim: vendor-gis is NOT in index.html's modulepreload list. It arrives by
    runtime request on the landing page. Preload and runtime-fetch have different fixes.
-->

# 02 · Bundle Analysis

**Status: CURRENT** for every byte figure below (measured, not estimated). Route-level *timing* is not
claimed here — see [01-ROUTE-INVENTORY §6](./01-ROUTE-INVENTORY.md) for the contention caveat.

## 1. What the build ships

`vite build --outDir dist-perf` → **190 asset files, 7,235 kB raw / 2,046 kB gzip / 1,742 kB brotli**.

| Family | Files | Raw |
|---|---|---|
| vendor chunks (`vendor-*`) | 9 | 2,961 kB |
| route / page / component chunks | 180 | 3,954 kB |
| CSS | 1 | 321 kB |

One stylesheet, 321 kB raw → **27 kB brotli**. CSS is not a problem and must not be "optimized".

## 2. Largest chunks, and who actually needs them

| Chunk | raw | gzip | brotli | Needed on the landing page? | Needed on `/sign-in`? |
|---|---|---|---|---|---|
| `vendor-gis-1JU3cOkT.js` (MapLibre GL) | 1,040 kB | 281 | **231** | only if the hero map mounts | no |
| `vendor-firebase-DvNcIUEv.js` | 624 kB | 188 | **159** | no (auth SDK is `esm`/auth path) | partially — Auth yes, Firestore no |
| `es-D5UBpnFD.js` (unidentified, ES5-transpiled) | 423 kB | 175 | **161** | no | no |
| `vendor-turf-DWf4VwUe.js` | 364 kB | 92 | **78** | no | no |
| `MapPage-Dm_rTiUH.js` | 358 kB | 98 | 79 | no | no |
| `vendor-ui-DhYdaggq.js` | 348 kB | 111 | **96** | partially (Radix primitives it renders) | partially |
| `vendor-react-BiS5rDNC.js` | 264 kB | 83 | 72 | **yes** | **yes** |
| `RightDetailDrawer-*.js` | 301 kB | 67 | 53 | no | no |
| `CartesianChart-*.js` (recharts) | 273 kB | 78 | 65 | no | no |
| `vendor-draw-DLrRaDwk.js` | 180 kB | 48 | 37 | no | no |
| `vendor-d3-*.js` | 64 kB | — | — | no | no |
| `index-DRXUi8Ws.js` (entry) | 102 kB | 29 | 25 | yes | yes |
| `index-DhlFGVbO.css` | 321 kB | 37 | 27 | yes | yes |

**The five biggest JS chunks are 2,819 kB raw (720 kB brotli) and none of them belong to a marketing
page or a login form.**

`es-D5UBpnFD.js` is a single 433,067-byte ES5-transpiled chunk whose only import is
`rolldown-runtime`, with no `sourceMappingURL`. String probes hit `PDFDocument`, `Zod`, `WKT`, `wfs`,
`kml` — consistent with an OGC-client + schema + PDF-export graph, **identity UNRESOLVED**. Test that
settles it: build with `rollup-plugin-visualizer` (or `--sourcemap` and inspect the map's `sources`) and
read the module paths that land in that chunk. It is 161 kB brotli and must not be deleted on a guess.

## 3. The eager graph — what every route is handed

The built `dist/index.html:104-113` carries a Vite-injected `modulepreload` list — it is **not** authored
in the source `index.html`, whose only preloads are Google Fonts (`index.html:41-43`) and preconnects
(`:30-31,38-40`). Every route, including `/` and `/sign-in`, is therefore handed:

```
<script type="module" src="/assets/index-DRXUi8Ws.js">        (dist/index.html:103)
modulepreload: rolldown-runtime, vendor-react, vendor-ui, vendor-firebase,
               esm, apiConfig, mapLayerRegistry, AuthContext, AuditService, firestoreRetry
```

That preload set is ≈ **327 kB brotli before the entry chunk** (react 72 + ui 96 + firebase 159), for a
first visit whose above-the-fold content is text and one image. `AuthContext`, `AuditService` and
`firestoreRetry` are preloaded on anonymous pages where they can only ever idle.

Why they are in the graph at all — every hop below is a **static** import, so it parses and executes on
`/`, `/sign-in` and every other route:

```
index.html → src/main.tsx
├─ main.tsx:54 → utils/apiConfig.ts:79-142   (interceptor installed at main.tsx:58)
├─ main.tsx:55 → services/analytics/ga4AnalyticsHelper.ts:55-56
└─ main.tsx:52 → App.tsx
   ├─ App.tsx:70 → contexts/AuthContext.tsx:66,69 → lib/firebase.ts:63-66 → vendor-firebase
   │     └─ import-time side effects: firebase.ts:99 initializeAuth(), :155 initializeFirestore(), :156 getStorage()
   │        AuthContext.tsx:71 → hooks/useMapSessionPersistence.ts:62 → registry/mapLayerRegistry.ts:108-109
   │        └─ module-scope work: mapLayerRegistry.ts:204 (1,471-line literal), :1281, :1296, :1300, :1361, :1407
   ├─ App.tsx:75 → contexts/ImpersonationContext.tsx:45 → services/AuditService.ts:40 → lib/firebase
   ├─ App.tsx:144 → contexts/WorkspaceContext.tsx:52 → hooks/useProjects.ts:52 → lib/firestoreRetry
   └─ App.tsx:66,68,143 → motion/react, lucide-react, ui/Toaster (Radix) → vendor-ui
```

`esm-*.js` in that list is the zustand/appStore chunk (`AuthContext.tsx:67 → store/appStore.ts`) — not to
be confused with the separate 423 kB `es-D5UBpnFD.js` of §2.

Confirmed by measurement, not inference — the deployed reports show these as real requests:

| Route | `vendor-ui` | `vendor-firebase` | `vendor-turf` | `vendor-gis` | requests | transferred |
|---|---|---|---|---|---|---|
| PAGE-001 `/` desktop | High | High | High | **High (+ CSS VeryHigh)** | 335 | 1,299 kB |
| PAGE-001 `/` mobile | High | High | High | absent in this run | 42 | 743 kB |
| PAGE-002 `/sign-in` desktop | High | High | absent | absent | 38 | 657 kB |
| PAGE-005 `/sources` desktop | High | High | absent | absent | 36 | 587 kB |
| PAGE-006 `/app/map` mobile | High | High | High | High | 103 | 1,346 kB |

`/sign-in` — a form with two inputs — transfers **657 kB**, 513 kB of it JavaScript.

### Unexecuted bytes on pages that downloaded them (Lighthouse `unused-javascript`)

| Page | unused by chunk (kB, transfer-scale) |
|---|---|
| PAGE-001 `/` desktop | vendor-gis 146, vendor-firebase 115, vendor-turf 77, vendor-ui 48, vendor-react 31 → **417 kB** |
| PAGE-002 `/sign-in` | vendor-firebase 115, vendor-ui 49, vendor-react 31 → **195 kB** |
| PAGE-006 `/app/map` mobile | vendor-gis 141, vendor-firebase 115, vendor-ui 50, vendor-turf 49, MapPage 41, vendor-react 31 |

Honest reading of the last row: on `/app/map` a large part of "unused" is *not yet* used — geometry and
tile code executes on interaction. On `/` and `/sign-in` there is no later interaction that needs
MapLibre or Turf, so those two rows are waste, not deferral. **Do not use the map row to argue for
removing turf**; use the landing rows.

## 4. Third-party request cost (from `network-requests` entities)

> **2026-10-09 note on the `services6.arcgis.com` column.** The values below are a faithful record of the build that
> was measured, and they are **not** rewritten by a later fix. They are now historical for four of the routes: OPT-053
> shipped consumer-aware scheduling for that probe, and a same-tree before/after build pair measured
> `services6.arcgis.com` **2 → 0** on `/` (desktop and mobile) and `/sign-in`, with **2/1 unchanged** on `/sources` and
> `/app/map`. Current-code counts live in `artifacts/probe/opt053-services6-{before,after}.json` and `06` §PERF-023.

| Route (final path) | `services6.arcgis.com` (probe) | `server.arcgisonline.com` | `services.arcgisonline.com` | `demotiles.maplibre.org` | `tiles.openfreemap.org` | Google family | CapeWise origins | other | **total** |
|---|---|---|---|---|---|---|---|---|---|
| `/` desktop | 2 | **156** (384 kB) | 0 | **127** (127 kB) | **1** | 11 (142 kB) | 37 (1 065 kB) | 1 | **335** ✓ |
| `/` mobile | 2 | 0 | 0 | **0** | 0 | 11 (143 kB) | 28 (689 kB) | 1 | **42** ✓ |
| `/sign-in` desktop | 2 | 0 | 0 | 0 | 0 | 11 (143 kB) | 24 (602 kB) | 1 | **38** ✓ |
| `/sign-in` mobile | 2 | 0 | 0 | 0 | 0 | 11 (143 kB) | 24 (602 kB) | 1 | **38** ✓ |
| `/sources` desktop | 2 | 0 | 0 | 0 | 0 | 11 (143 kB) | 28 (629 kB) | 2 ᶠ | **43** ✓ |
| `/sources` mobile | 2 | 0 | 0 | 0 | 0 | 11 (142 kB) | 28 (628 kB) | 2 ᶠ | **43** ✓ |
| `/app/map` desktop | 2 | 0 | **48** (536 kB) | 2 (18 kB) | 0 | 12 (143 kB) | 69 (1 272 kB) | 2 | **135** ✓ |
| `/app/map` mobile | 2 | 0 | **16** (201 kB) | 2 (45 kB) | 0 | 12 (143 kB) | 69 (1 273 kB) | 2 | **103** ✓ |

Recomputed 2026-10-08 from the raw `network-requests` items of all 22 archived reports (`perf-matrix`'s
`originSummary` cannot answer this — it buckets by entity kind, not host). Every row was checked with a
programmatic column-sum assertion (`sum == total`, shown as ✓); the "Google family" column is
`fonts.googleapis.com` + `fonts.gstatic.com` + `firestore.googleapis.com` + `apis.google.com` +
`www.googleapis.com`, and "CapeWise origins" is `*.web.app` + `*.firebaseapp.com` +
`*.azurewebsites.net`. ᶠ = `www.transparenttextures.com` 1 + `(non-host)` 1.

**Correction (2026-10-08, after the completed matrix):** the first full deployed re-collection (`08` §7.4) landed
`/` desktop at a median **912 requests** (bounce row 1,097), but it **did not add a per-host split** — `requestsByHost`
is absent from every row of `lighthouse-baseline-v2.json`, because the matrix process started before that field
existed and Node does not hot-reload its own module. So the 22-report census below remained the only per-host
attribution on record for these routes.

**§4.1 CLOSED 2026-10-08 14:30 SAST — the targeted discharge ran, and it attributes the desktop fan-out.**
`PAGE-001` `/` on the deployed origin, current harness, 3 runs per viewport, cold, load-gated, `bounced=false`,
`landed=/`. Column sums are asserted against each row's own total (`lighthouse-p001-host.json`):

| Viewport | Requests (median, n=3) | Spread | `server.arcgisonline.com` | `demotiles.maplibre.org` | Both tile hosts | First-party (`*.web.app`) |
|---|---|---|---|---|---|---|
| Desktop | **1,104** (1,050–1,106) | 5.1 % — **stable** | **652 req / 80 kB** | **400 req / 1 kB** | **1,052 = 95.3 % of requests** | 34 req / **877 kB** |
| Mobile | **44** (44–44) | **0 %** | 0 | 0 | 0 | 27 req / 506 kB |

Three things follow, and only these:

1. **The request-count problem is a tile problem, and it is desktop-only.** Mobile `/` issues 44 requests; desktop
   issues 1,104 — a **25×** difference for the same route in the same build. The entire delta is the two raster
   hosts above. `OPT-023`/`OPT-024` therefore target the hero map's tile fan-out, not the document.
2. **The two hosts move almost no bytes.** 1,052 requests for **81 kB**, i.e. ~79 B per request, while the 34
   first-party requests carry **877 kB**. So the payload budget is first-party and the *request* budget is tiles —
   two different problems that must not be optimized against each other.
3. **The 400 `demotiles.maplibre.org` requests are NOT explained by the wrong-key defect I claimed here — that
   explanation is withdrawn (2026-10-08, same-build A/B).** What is FACT: `TerrainHeroMap.tsx:326-330` declares the
   DEM source with `tiles: ['…/terrain-tiles/tiles.json']`, and `tiles` must be a `{z}/{x}/{y}` template
   (`storyMapStyle.ts:71-77` uses `url:` for the same source). What the A/B measured (`.qa/ab27/worker.json`, three
   builds from one tree): the shipped `tiles:` form issues **0** requests to that host; `url:` issues **1** (the
   tileJSON, `content-length` **318 B** — not the 641 B stated in the first draft here) and then **0 tiles**; only a
   real `{z}/{x}/{y}.png` template fetches terrain, and it fetches **27** of them, all at **z12** (the document's
   `maxzoom`, clamped from the camera's zoom 14). So the wrong key is a *dead-source* defect, not a duplicate-request
   flood, and repairing it **raises** this host's request count from 0 to 27. The 400 figure stands in the baseline
   as what Lighthouse recorded, flagged UNRESOLVED against four Playwright passes that recorded 0 — see `06`
   PERF-027 for the conflict and for the worker/main-thread check that failed to explain it. Coverage is not the
   issue (bounds are global). Owner **OPT-057**, now closed REJECTED with **OPT-058** opened for the layer-visibility
   defect the same screenshots exposed; deliberately kept out of PERF-024, which is `services.arcgisonline.com` on
   the workstation — the one-character-apart pair PERF-024 itself warns about.

**Timing note on this same row, stated without interpretation:** desktop TBT median **75,181 ms**
(74,229–75,412, spread **1.6 %** → *stable* under the `08` §7.4 per-metric rule) while host load during the run
peaked at 13.76 on 12 cores with the harness waiting between runs. Reproducible ≠ explained: this remains the
`08` §7.4 REGRESSION-CANDIDATE (5,437 → 53,817 → 75,181 ms across three build states) and still requires a
same-build A/B before any cause or trend is claimed.

A targeted PAGE-001 desktop × 3 run with the current harness was the cheapest way to close this, and it has now
been done; the earlier sentence "the wider desktop fan-out measured on 2026-10-08 is still UNATTRIBUTED" is
superseded by §4.1.

**The previous version of this table was wrong in four ways, all now fixed:**

1. **Its columns did not sum to its own total.** `158 + 127 + 4 + 4 + 34 = 327`, not 335. Eight requests per
   desktop load were unaccounted for, and the row looked plausible anyway. Every row here is sum-asserted.
2. **A third tile/vector host was missing entirely: `tiles.openfreemap.org`.** The hero style declares
   `openfreemap-buildings` at `TerrainHeroMap.tsx:331-333` (`url: 'https://tiles.openfreemap.org/planet'`),
   consumed by layers at `:365` and `:437`. So the desktop hero depends on **three** external map hosts, not
   two. It is 1 request, so the *cost* is negligible; the *dependency* is the finding.
3. **"Esri ArcGIS 158" was a vendor rollup of two hosts** (`server.arcgisonline.com` 156 +
   `services6.arcgis.com` 2). Splitting it is what exposed PERF-023 below.
4. **NEW — the largest third-party dependency on the workstation was not in this file at all.**
   `/app/map` pulls **48 requests / 536 kB (desktop)** and **16 requests / 201 kB (mobile)** from
   `services.arcgisonline.com` — a host that appears in **no** register, **no** budget row and **no** finding
   in `06`, because `02` §4 previously collapsed "Esri ArcGIS" into one column and that column was computed
   from the *landing* reports. Note it is a different host from the one the hero uses: the landing page pulls
   `server.arcgisonline.com`, the workstation pulls `services.arcgisonline.com`. Recorded as **PERF-024**.

**Why `services6.arcgis.com` appears on routes that render no map** — 2 requests occur on **every one of the 22
archived reports**, on `/`, `/sign-in`, `/sources` and `/app/map` alike. That constancy is the proof: the producer
is not the hero and not the workstation map, it is the connection-health probe,
`ConnectionHealthContext.tsx:86,93`, whose provider is mounted app-wide at `App.tsx:195` and whose idle-time
effect at `:234-251` re-runs the whole set every 5 minutes. Recorded as **PERF-023** in
[06-PERFORMANCE-FINDINGS](./06-PERFORMANCE-FINDINGS.md), owned by **OPT-053** in
[09-PERFORMANCE-IMPLEMENTATION-PLAN](./09-PERFORMANCE-IMPLEMENTATION-PLAN.md). The scope limit matters: `/sources`
and `/sources/:sourceId` are public routes that *do* consume this context (`SourcesPage.tsx:238,260`), so it is
waste only on `/`, `/sign-in`, `/sign-up` and `/register-tenant`.

**Correction to a claim this rewrite first made, then disproved.** An earlier draft of this section said the
`/app/map` row had to be withdrawn because its source report was no longer on disk, citing
`artifacts/lh-page-006-mobile.json`. That was an artifact-*number* assumption, not a check. The file simply is not
named after the canonical PAGE id: `/app/map` is archived as **`lh-page-008-{desktop,mobile}.json`**, and all 22
`lh-page-*.json` files are full reports carrying `network-requests`. So nothing was lost, the row is restorable,
and it is restored above. This is the exact failure mode `01-ROUTE-INVENTORY.md` §8 warns about — **match evidence
by route, never by number** — and this session walked into it anyway. The `ls` of `artifacts/` is the check that
settles it; run it before declaring any evidence unrecoverable.

Two things fall out of this table — both traced to code:

1. A marketing page fires **285 tile requests to two third-party hosts** on a desktop viewport.
   **Corrected 2026-10-08: 285 is one sample, and it understates the cost.** Three deployed repeats of
   PAGE-001 desktop measured **743 / 877 / 962 third-party requests** per load (`08` §7.3), with a 28.1 %
   spread that fails OPT-004's own repeatability rule. Treat every number in the desktop row above as a
   single observation of a fan-out that has no stable value while the hero pulls live tiles; the mobile row
   is the one that repeats (44 across all three runs) because the mobile hero never mounts the map.
   The producer is the hero, not the proof card: `src/components/landing/HeroSection.tsx:111` lazily
   mounts `TerrainHeroMap`, which at `src/components/landing/TerrainHeroMap.tsx:62` does
   `import * as maplibregl` (plus `:63` `maplibre-gl.css`, `:64` config). The style behind it points
   glyphs and sprite at **`demotiles.maplibre.org`** — MapLibre's *demo* host (`src/utils/maplibreConfig.ts:55,65-68`,
   and the same host in `src/components/landing/storyMapStyle.ts`; `MapPage.tsx:3562-3563` repeats it
   for the workstation). Demo-hosted glyphs/sprite in production is an uptime and attribution risk as
   well as a performance one, because per-glyph-range `.pbf` requests can only start after the style
   resolves — inside the measured render delay.
2. **Desktop loads the map runtime and mobile does not**, and the reason is a CSS media query:
   `HeroSection.tsx:130` returns `"fallback"` under `max-width: 767px`, so the mobile landing never
   mounts the MapLibre hero. Consequence for this audit: **PAGE-001 is two different pages depending on
   viewport**, so every landing metric must be stated per viewport. A single "landing LCP" number would
   describe neither.

Also refuted by the trace: the "live GIS proof card" performs **no** network or tile work —
`LandingMiniMap.tsx:102-197` renders a static inline SVG and the hotspot service resolves from fixtures
(`ServiceHotspotService.ts:140-141` → `DatasetAdapterService.ts:238-243`). Any earlier statement that
the card fetches catalogue data was wrong and is corrected here.

## 5. Library questions, answered with numbers

| Dependency | Used? | On every page? | Load only when needed? | Lighter alternative? | Native platform? | Harm from removal? |
|---|---|---|---|---|---|---|
| `maplibre-gl` (vendor-gis, 231 kB br) | yes, map + hero card | currently yes on `/` desktop | **yes — it is a route asset, not an app asset** | no viable one at this fidelity | no | no, if the map route keeps it |
| `@turf/turf` (78 kB br) | yes, spatial buffers | requested on `/`, `/sign-in` runs too | **yes — computation belongs to the routes that compute** | subset imports (`@turf/buffer` et al.) | no | low risk, mechanical |
| Firebase SDKs (159 kB br) | Auth yes; Firestore/Storage per feature | **preloaded everywhere** | yes — split auth from datastore | no | no | medium: auth must stay eager |
| `vendor-ui` Radix/lucide (96 kB br) | yes | yes | partially — menu/dialog primitives are per-route | no | some (`<dialog>`) | high — design-system dependency |
| `recharts` via `CartesianChart` (65 kB br) | analytics/planning only | no (already lazy) | already correct | `visx`/hand-rolled not worth it | `<canvas>` | no |
| `es-D5UBpnFD.js` (161 kB br) | **unknown** | **preloaded or runtime? unknown — in the graph, seen on map route** | blocked on identity | blocked on identity | maybe (`Intl`, `fetch`) | cannot judge — see §7 |
| `vendor-draw` (37 kB br) | drawing mode only | no | already lazy | no | no | no |

## 6. Refuted during this pass

- **"The Google Fonts stylesheet is render-blocking / duplicated."** It is requested once, deferred with
  `media="print" onload="this.media='all'"` plus a `<noscript>` fallback (`index.html:41-43`) and
  preconnected (`index.html:30-31`). The duplication I inferred from the *built* HTML is the noscript
  fallback doing its job. **No font surgery warranted** on current evidence.
- **"vendor-gis is eagerly modulepreloaded."** It is not in the preload list; it is fetched at runtime on
  the landing page. The fix is a mount/graph question, not a preload-tag deletion.
- **"Source maps are leaking production source."** The opposite: `valid-source-maps` fails because the
  app's own chunks have **no** maps ("Large JavaScript file is missing a source map"). The 2.5 MB
  `public/maplibre-gl-shared.mjs.map` + 86 kB worker map are third-party sources, deployed because they
  sit in `public/`. Not a secret leak; a field-debugging gap.

## 7. Blocking unknowns (each has a test, none is hand-waved)

1. `es-D5UBpnFD.js` identity → visualizer/sourcemap run (§2).
2. Which code mounts the hero map, and why it is desktop-only → grep the `maplibregl.Map` construction in
   `src/components/landing/*` + responsive gate, then re-measure with the host blocked (§4).
3. Whether `mapLayerRegistry` (preloaded everywhere) statically imports MapLibre/Turf → static import
   trace; this is the single highest-value chain to prove before touching `vite.config.ts` chunking.
4. Real per-route initial JS after any change → the budget in [07](./07-PERFORMANCE-BUDGET.md) is only
   enforceable once `metrics.tsv` is regenerated from a quiet machine.

## 8. What this file changes about the plan

The dominant cost is **not** a heavy library; it is *which routes are made to pay for libraries that
belong to one route*. Any plan that starts by swapping MapLibre or trimming Radix is optimizing the wrong
variable. Order of attack implied by these numbers: eager graph membership → hero-map mount condition →
preload list → only then dependency internals.
