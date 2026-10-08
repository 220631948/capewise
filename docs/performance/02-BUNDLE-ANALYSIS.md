<!--
FILE: docs/performance/02-BUNDLE-ANALYSIS.md
PURPOSE: Rank what the production build actually ships, what each route is forced to download, and which
  dependencies are paying for pages that do not use them. Evidence for PERF-001…PERF-004 in
  06-PERFORMANCE-FINDINGS.md.
LAST-VERIFIED: 2026-10-07 against a fresh `vite build --outDir dist-perf` (Vite ^8.3.1, rolldown runtime),
  byte sizes measured with node:zlib on dist-perf/assets, and per-route request/unused-JS data extracted
  from artifacts/lh-page-00{1,2,5,8}-*.json via scripts/qa/perf-extract.mjs.
CHANGE NOTES:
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

| Route | Esri ArcGIS | maplibre.org | Google Fonts | Other Google | web.app (self) | total reqs |
|---|---|---|---|---|---|---|
| PAGE-001 `/` desktop | **158** | **127** | 4 | 4 | 34 | 335 |
| PAGE-001 `/` mobile | 2 | **0** | 4 | 4 | 25 | 42 |
| PAGE-002 `/sign-in` desktop | 2 | 0 | 4 | 4 | 21 | 38 |
| PAGE-006 `/app/map` mobile | 18 | 2 | 4 | 4 | 66 | 103 |

Two things fall out of this table — both now traced to code:

1. A marketing page fires **285 tile requests to two third-party hosts** on a desktop viewport.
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
