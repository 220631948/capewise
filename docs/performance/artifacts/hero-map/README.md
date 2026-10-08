<!--
FILE: docs/performance/artifacts/hero-map/README.md
PURPOSE: Machine-generated evidence behind PERF-025, PERF-028 and PERF-029 in
         06-PERFORMANCE-FINDINGS.md. Records the live MapLibre state of the landing hero at rest and
         after each toggle click, the per-source load state of three same-build DEM variants, and the
         no-app-code source bisect that decided OPT-059 Step 1.
LAST-VERIFIED: 2026-10-08 (captured 2026-10-08 14:05–15:14 SAST)
CHANGE NOTES: Copied out of the gitignored .qa/ scratch tree so the tracked findings cite tracked
         evidence. Reproduced by .qa/ab28-fiber.mjs, .qa/ab29-interact.mjs, .qa/ab30-attrib.mjs,
         .qa/ab31-run.mjs, .qa/ab32-arms.mjs, .qa/ab33-demgate.mjs (those scripts stay untracked
         scratch; these JSONs are the durable output).
-->

# Hero-map live-state artifacts

The first four were produced by read-only Playwright probes that reach the live `Map` through the React
fiber tree. No file under `src/` was modified to produce any of them. Environment: chromium (headless
unless stated), viewport 1440×900, deviceScaleFactor 1, three production builds of the same working tree
served by `vite preview`. The last two drive `.qa/ab31/`, a ~130-line MapLibre page with no React, no app
bundle and no Tailwind, whose sources, layer order and camera are copied from
`TerrainHeroMap.tsx:303-425`.

| File | Produced by | What it establishes |
|---|---|---|
| `ab28-fiber.json` | `.qa/ab28-fiber.mjs` | Hero layers are `(unset)` → visible at rest; `terrain: null`; camera at `INITIAL_CAMERA` z10.8; `hero-analysis-ring-fill` / `hero-inspected-point` absent; four toggles `aria-pressed="true"`. |
| `ab29-interact.json` | `.qa/ab29-interact.mjs` | PERF-028's mechanism: the **first** toggle click sets **all six** hero layers to `visibility: none` and they never return, while `aria-pressed` still reports the unclicked toggles as on. Six steps, one page load. |
| `ab30-attrib.json` | `.qa/ab30-attrib.mjs` | PERF-029: `map.on('load')` never fires (`once('load')` hooked at ≈1 s, `loadFiredAt: null` at 21 s) in **all three** DEM variants; `isSourceLoaded` false for the two `raster` + one `raster-dem` source, true for `vector` + both `geojson`; zero `map.on('error')` events; zero failed requests. |
| `ab31-arms-run1-deployed.json` | `.qa/ab31-run.mjs` (Arm C) | **The arm that decided user impact**: the same read-only probe against the **deployed origin**, anonymously. `map.loaded()` false at 12 s and 22 s, `terrain` null, ring layer MISSING, zoom 10.8, canvas 1440×2231, and `hero-flows` flipping to loaded between the probes — so sources can complete and PERF-029 is a live defect, not a headless artifact. |
| `ab32-arms.json` | `.qa/ab32-arms.mjs` | OPT-059 Arms A + B. **Arm A control: empty style fires `load` at 211 ms**, so the bisect page is capable of reaching `load` and every row after it is interpretable. ESRI base raster alone fires at 9 464 ms (pitched) / 2 478 ms (flat). Full hero style: never, **headless and headed both** (`armB: RAN`). Every arm also logs one MapLibre error, `Worker failed to load. Check that the worker URL is correct.` |
| `ab33-demgate.json` | `.qa/ab33-demgate.mjs` | The isolation. **`load` fires with the two ESRI rasters alone (6 350 ms, 0 decode errors) and never fires in any arm containing the `raster-dem` — at 14 s and 30 s, while `loaded()` and `isStyleLoaded()` are both `true` and all three sources report loaded.** DEM key swapped to `{z}/{x}/{y}.png` removes the 19 decode errors and does **not** restore `load`, so the key is not the `load` gate (3rd confirmation of OPT-057's rejection) but **is** the cause of PERF-025's `The source image could not be decoded`. At the shipped camera the same arms need 686 Esri + 237–347 demotiles requests and the labels/DEM sources are still unloaded at 14 s, where flat needs 174 and finishes. |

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

**Bounds — read these before citing any row.**
1. `ab32`/`ab33` every arm logs `Worker failed to load`; the **app logs zero MapLibre errors** (`ab30`).
   DEM/vector decoding normally happens in that worker, so the harness's "no `load` despite `loaded()`" is
   a **mechanism candidate for the app, not a proven app root cause**. `06` PERF-029 and `09` OPT-059 both
   state this; `09` OPT-059 Step 2 is written to be correct whichever mechanism the app is on.
2. `ab32` arms 5 and 6 use an **empty** `FeatureCollection` for `hero-parcels`/`hero-flows` for simplicity,
   so those rows under-report geojson completion versus the app. They must not be cited as evidence about
   the geojson sources — `ab30`/`ab31` are that evidence.
3. The canvas height in `ab32`/`ab33` is set by the driver (`?h=2231`), reproducing PERF-027's measured
   1440×2231 without reproducing how the hero's CSS arrives at it.
4. `MapLibre clamps the requested pitch 62 to 60`, so every "pitch 62" arm above actually ran at 60 — the
   same as the app, and the reason `INITIAL_CAMERA.pitch: 62` is recorded as a dead value.
5. These prove behaviour in Chromium (headless and headed) against `vite preview` plus one anonymous
   deployed-origin probe. No field/RUM data is involved, and no throttling was applied.
