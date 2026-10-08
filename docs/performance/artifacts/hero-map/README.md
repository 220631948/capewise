<!--
FILE: docs/performance/artifacts/hero-map/README.md
PURPOSE: Machine-generated evidence behind PERF-025, PERF-028 and PERF-029 in
         06-PERFORMANCE-FINDINGS.md. Records the live MapLibre state of the landing hero at rest and
         after each toggle click, the per-source load state of three same-build DEM variants, the
         no-app-code source bisect that decided OPT-059 Step 1, and the same-tree before/after pair
         that measures OPT-059 Step 2.
LAST-VERIFIED: 2026-10-08 (captured 2026-10-08 14:05–16:20 SAST)
CHANGE NOTES: Copied out of the gitignored .qa/ scratch tree so the tracked findings cite tracked
         evidence. Reproduced by .qa/ab28-fiber.mjs, .qa/ab29-interact.mjs, .qa/ab30-attrib.mjs,
         .qa/ab31-run.mjs, .qa/ab32-arms.mjs, .qa/ab33-demgate.mjs, .qa/ab35-verify.mjs and
         .qa/ab36-pair.mjs (those scripts stay untracked scratch; these JSONs are the durable output).
         2026-10-08: added ab35-verify.json (the OPT-059 Step-2 verification read of the shipped fix) and
         ab36-pair.json (the same-tree before/after pair that makes Step 2 attributable). The pair's two
         screenshots, .qa/ab36-before.png and .qa/ab36-after.png (823 kB / 816 kB), are deliberately NOT
         copied here — the campaign rule is not to commit enormous artifacts without a reason, and the JSONs
         carry every number cited from them.
-->

# Hero-map live-state artifacts

Rows `ab28`–`ab31`, `ab35` and `ab36` were produced by read-only Playwright probes that reach the live `Map`
through the React fiber tree. No file under `src/` was modified to produce any of them. Environment: chromium
(headless unless stated), viewport 1440×900, deviceScaleFactor 1; for the app rows, production builds served by
`vite preview` — `ab28`–`ab31` from three same-build DEM variants of the same working tree in `.qa/ab27/`,
`ab35` from the final fixed code, and `ab36` from two builds of **one** working tree that differ in exactly one
file. Rows `ab32`/`ab33` drive `.qa/ab31/`, a ~130-line MapLibre page with no React, no app bundle and no
Tailwind, whose sources, layer order and camera are copied from `TerrainHeroMap.tsx:303-425`.

| File | Produced by | What it establishes |
|---|---|---|
| `ab28-fiber.json` | `.qa/ab28-fiber.mjs` | Hero layers are `(unset)` → visible at rest; `terrain: null`; camera at `INITIAL_CAMERA` z10.8; `hero-analysis-ring-fill` / `hero-inspected-point` absent; four toggles `aria-pressed="true"`. |
| `ab29-interact.json` | `.qa/ab29-interact.mjs` | PERF-028's mechanism: the **first** toggle click sets **all six** hero layers to `visibility: none` and they never return, while `aria-pressed` still reports the unclicked toggles as on. Six steps, one page load. |
| `ab30-attrib.json` | `.qa/ab30-attrib.mjs` | PERF-029: `map.on('load')` never fires (`once('load')` hooked at ≈1 s, `loadFiredAt: null` at 21 s) in **all three** DEM variants; `isSourceLoaded` false for the two `raster` + one `raster-dem` source, true for `vector` + both `geojson`; zero `map.on('error')` events; zero failed requests. |
| `ab31-arms-run1-deployed.json` | `.qa/ab31-run.mjs` (Arm C) | **The arm that decided user impact**: the same read-only probe against the **deployed origin**, anonymously. `map.loaded()` false at 12 s and 22 s, `terrain` null, ring layer MISSING, zoom 10.8, canvas 1440×2231, and `hero-flows` flipping to loaded between the probes — so sources can complete and PERF-029 is a live defect, not a headless artifact. |
| `ab32-arms.json` | `.qa/ab32-arms.mjs` | OPT-059 Arms A + B. **Arm A control: empty style fires `load` at 211 ms**, so the bisect page is capable of reaching `load` and every row after it is interpretable. ESRI base raster alone fires at 9 464 ms (pitched) / 2 478 ms (flat). Full hero style: never, **headless and headed both** (`armB: RAN`). Every arm also logs one MapLibre error, `Worker failed to load. Check that the worker URL is correct.` |
| `ab33-demgate.json` | `.qa/ab33-demgate.mjs` | The isolation. **`load` fires with the two ESRI rasters alone (6 350 ms, 0 decode errors) and never fires in any arm containing the `raster-dem` — at 14 s and 30 s, while `loaded()` and `isStyleLoaded()` are both `true` and all three sources report loaded.** DEM key swapped to `{z}/{x}/{y}.png` removes the 19 decode errors and does **not** restore `load`, so the key is not the `load` gate (3rd confirmation of OPT-057's rejection) but **is** the cause of PERF-025's `The source image could not be decoded`. At the shipped camera the same arms need 686 Esri + 237–347 demotiles requests and the labels/DEM sources are still unloaded at 14 s, where flat needs 174 and finishes. |

| `ab35-verify.json` | `.qa/ab35-verify.mjs` | **OPT-059 Step 2 — the verification read of the shipped fix.** On the final code, at 14 s **and** 30 s, identical at both: `terrain {"source":"demotiles-terrain","ex":0.8}`; `hero-analysis-ring-fill` / `-stroke` `(unset=visible)` where `ab28`/`ab30` recorded MISSING; camera z14 / pitch 55 / `[18.4241,-33.9249]` = `SETTLE_CAMERA`, so the settle ran; all six overlay layers still visible; nine `aria-pressed` values unchanged; canvas 1440×2231; `decodeErrorConsoleLines: 0`. **`loaded` and `styleLoaded` are still `false` at 30 s** — that is the bound, not an oversight. Its `outDir` is `.qa/ab34/after`, so it is **not** part of the `ab36` pair; it corroborates that pair's AFTER column from a separate build. |
| `ab36-pair.json` | `.qa/ab36-pair.mjs` | **The attributable before/after.** Two production builds of **one** working tree (`trunk 6f4e940253`, worktree `/home/mr/Desktop/capewise-ab36-pair`) differing only in `src/components/landing/TerrainHeroMap.tsx`, each probed at 14 s and 30 s with the same result at both. `before`: `terrain null`, `hero-analysis-ring-fill`/`-stroke` **MISSING**, camera `INITIAL_CAMERA` z10.8 / pitch 60 / `[18.4241,-33.82]`. `after`: terrain applied, both ring layers visible, camera `SETTLE_CAMERA` z14 / pitch 55 / `[18.4241,-33.9249]`. Distinct entry chunks (`index-CirozJ6Q.js` vs `index-DgF8y6qE.js`, build tails 3.00 s / 2.88 s) prove two real builds, not one build read twice. **`requests.total` is `0` on both sides, so this file carries no request-count evidence whatsoever** (bound 6a). `hero-inspected-point` is MISSING on both sides because the probe never clicks. Screenshots stay in gitignored `.qa/` at `.qa/ab36-before.png` and `.qa/ab36-after.png` (823 kB / 816 kB) — not committed, see CHANGE NOTES. |

**Reading `ab30-attrib.json`:** `variants.<name>.steps[]` are the three timestamps (~4 s, ~11 s, ~21 s);
`hook.hookedAtMs` is when the `load`/`error` listeners were attached — it must precede any fire for
`loadFiredAt: null` to mean "never" rather than "missed". `requestsTotal` is main-thread Playwright
requests on the local preview origin, which is **not** comparable with the deployed-origin Lighthouse
counts in `06` PERF-027 (different origin, no throttling, and — as these records show — the camera never
settles to z14).

**Reading `ab32`/`ab33`:** `arms[].loadFiredAt` is the `once('load')` timestamp and `arms[].loaded` is the
live `map.loaded()` query read at the same moment; `ab33` adds `secondRead` for any arm whose `load` had
not fired by 14 s. `decodeErrs` counts `The source image could not be decoded` and `otherErrs` the rest,
which is what separates the PERF-025 signal from the harness's worker failure. `hostCounts` is per-host
Playwright responses, so a tile-volume claim can be checked rather than trusted.

**Reading `ab35`/`ab36`:** `steps[]` (`ab35`) and `variants.<side>.at14` / `.at30` (`ab36`) are the two read timestamps
of one page load — a difference between them would mean the state was still moving, and there is none. `(unset=visible)`
means MapLibre's default applies: the probe reads `getLayoutProperty(id,'visibility')`, so an explicit `visible` string
is not expected and is not missing evidence. `terrain` is the live `getTerrain()` object and `camera` is
`getZoom()`/`getPitch()`/`getCenter()`, which is how "the settle actually ran" is distinguished from "the source
contains an `easeTo` call" — the latter alone would be a code read, not a measurement. `ariaPressed` is read from the
DOM, not from React state. `ab36` adds `build.entry`/`build.tail` and `requests` — **which recorded 0 and must never be
read as "the hero made no requests"**.

**Bounds — read these before citing any row.**
1. `ab32`/`ab33` every arm logs `Worker failed to load`; the **app logs zero MapLibre errors** (`ab30`, and likewise in
   `ab35`/`ab36`, whose only console event line is the preview origin's `/api/health` 404). DEM/vector decoding normally
   happens in that worker, so the harness's "no `load` despite `loaded()`" is a **mechanism candidate for the app, not a
   proven app root cause**. `06` PERF-029 and `09` OPT-059 both state this; **OPT-059 Step 2's shipped gate is correct
   under whichever mechanism the app is on**, because a content-specific per-source predicate does not depend on why
   `load` starved.
2. `ab32` arms 5 and 6 use an **empty** `FeatureCollection` for `hero-parcels`/`hero-flows` for simplicity,
   so those rows under-report geojson completion versus the app. They must not be cited as evidence about
   the geojson sources — `ab30`/`ab31` are that evidence.
3. The canvas height in `ab32`/`ab33` is set by the driver (`?h=2231`), reproducing PERF-027's measured
   1440×2231 without reproducing how the hero's CSS arrives at it.
4. `MapLibre clamps the requested pitch 62 to 60`, so every "pitch 62" arm above actually ran at 60 — the
   same as the app, and the reason `INITIAL_CAMERA.pitch: 62` is recorded as a dead value.
5. These prove behaviour in Chromium (headless and headed) against `vite preview` plus one anonymous
   deployed-origin probe. No field/RUM data is involved, and no throttling was applied.
6. **Step-2-specific bounds — the ones that make `ab35`/`ab36` easy to over-claim.**
   a. `ab36` records `requests.total: 0` on **both** sides: that capture collected no request data, so nothing in this
      directory measures the traffic the restored terrain/ring/label layers add. `scripts/qa/perf-matrix.mjs`
      `requestsByHost` for PAGE-001 desktop ×3 is still the deciding test, and PERF-027's Lighthouse-400-vs-Playwright-0
      conflict stays UNRESOLVED.
   b. `loaded` and `styleLoaded` are still `false` at 30 s **after** the fix. These files prove the hero no longer
      *depends* on them; they prove nothing about the style completing, and any wording of the form "`load` now fires"
      is unsupported by anything here.
   c. `onReady` is not counted by any probe in this directory. Its firing is an **inference** from the ready body
      reaching its last statement (the measured camera settle) plus its position in the same synchronous block.
   d. There is **no post-fix probe of the deployed origin** here. `ab31-arms-run1-deployed.json` is pre-fix evidence
      about the live site; it does not show the fix working there, and the live bundle was not redeployed for this work.
   e. `hero-inspected-point` reads MISSING on both sides of `ab36` because the probe performs no click — unexercised,
      neither a pass nor a fail.
   f. No Lighthouse or accessibility-score run accompanies `ab35`/`ab36`. The nine `aria-pressed` values and the six
      overlay-layer visibilities are the whole regression evidence, and they are flat; no category score or Core Web
      Vitals delta is claimed for this change anywhere in the campaign.
