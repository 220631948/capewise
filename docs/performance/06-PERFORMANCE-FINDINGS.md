<!--
FILE: docs/performance/06-PERFORMANCE-FINDINGS.md
PURPOSE: Consolidated cross-site root causes. Shared architecture problems are stated once with their
  affected-page range, instead of being re-reported per route. This is the input to
  09-PERFORMANCE-IMPLEMENTATION-PLAN.md; no finding here may become a task without evidence.
LAST-VERIFIED: 2026-10-07. Measurement evidence: artifacts/diagnostics/{metrics.tsv,by-file.tsv,diagnostics.json}
  (reduced from 22 Lighthouse 13.5.0 reports). Code evidence: static import/behaviour trace of
  src/main.tsx, src/App.tsx, src/contexts/*, src/hooks/*, src/components/landing/*, src/registry/*,
  src/pages/app/MapPage.tsx, vite.config.ts, index.html, dist/index.html, public/sw.js.
CHANGE NOTES:
  - 2026-10-08: added **PERF-022** (Google Maps key rejects an unlisted referrer → a console error on
    local-origin `/app/map` runs) from `node scripts/qa/verify-lazy-regressions.mjs http://localhost:4188`
    against `dist/`. Filed first as P2/measurement-contaminant; **downgraded to P3/developer-experience the
    same day** after the origin census proved all 22 baseline reports were taken against the deployed host
    (zero localhost rows), so no published Best Practices score was affected. The production question the
    census could not answer was then settled directly: the deployed `/app/map` logs **zero** console errors.
    PERF-021 is unchanged apart from section order.
  - "PROVEN" = a file:line fact or a measured number. "HYPOTHESIS" = mechanism not yet demonstrated;
    each carries the test that would prove or kill it. Nothing in this file was fixed.
  - Severity is USER IMPACT × FREQUENCY × MEASURED COST ÷ IMPLEMENTATION RISK, not ease of fix.
  - PERF-000 and PERF-00A are measurement-validity findings. They come first because every other number
    depends on them.
-->

# 06 · Performance Findings

Scope of what follows: 4 routes measured on the deployed origin (n=1 each, mobile+desktop), 18 code-level
root causes, 2 measurement-validity defects. Authenticated routes other than `/app/map` remain
**UNRESOLVED** — they have never been measured, and this file does not pretend otherwise.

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
| PERF-020 | Glyphs/sprite served from MapLibre's **demo** host, preconnect-only | network/ops | 001, 006 | P2 | PROVEN |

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
**Root cause (proven)** `HeroSection.tsx:111` lazy-mounts `TerrainHeroMap`, which at
`TerrainHeroMap.tsx:62` does `import * as maplibregl` (+`:63` CSS, `:64` config); the scene decision at
`HeroSection.tsx:127-138` returns `"fallback"` under `max-width: 767px` (`:130`).
**Proposed fix** replace the decorative hero canvas with a static/pre-rendered visual or a prefetch-on-idle
chunk; if a live map is a product requirement, self-host its style and gate it behind interaction.
**Benefit** removes ~285 third-party requests and the largest single chunk from the public page; FCP/SI/
LCP on `/` desktop and the TTI floor.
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
