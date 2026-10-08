<!--
FILE: docs/performance/artifacts/hero-map/README.md
PURPOSE: Machine-generated evidence behind PERF-028 and PERF-029 in 06-PERFORMANCE-FINDINGS.md.
         Records the live MapLibre state of the landing hero at rest and after each toggle click,
         and the per-source load state of three same-build DEM variants.
LAST-VERIFIED: 2026-10-08 (captured 2026-10-08 ~14:20 SAST)
CHANGE NOTES: Copied out of the gitignored .qa/ scratch tree so the tracked findings cite tracked
         evidence. Reproduced by .qa/ab28-fiber.mjs, .qa/ab29-interact.mjs, .qa/ab30-attrib.mjs
         (those scripts stay untracked scratch; these JSONs are the durable output).
-->

# Hero-map live-state artifacts

All three were produced by read-only Playwright probes that reach the live `Map` through the React fiber tree.
No file under `src/` was modified to produce any of them. Environment: chromium (headless), viewport 1440×900,
deviceScaleFactor 1, three production builds of the same working tree served by `vite preview`.

| File | Produced by | What it establishes |
|---|---|---|
| `ab28-fiber.json` | `.qa/ab28-fiber.mjs` | Hero layers are `(unset)` → visible at rest; `terrain: null`; camera at `INITIAL_CAMERA` z10.8; `hero-analysis-ring-fill` / `hero-inspected-point` absent; four toggles `aria-pressed="true"`. |
| `ab29-interact.json` | `.qa/ab29-interact.mjs` | PERF-028's mechanism: the **first** toggle click sets **all six** hero layers to `visibility: none` and they never return, while `aria-pressed` still reports the unclicked toggles as on. Six steps, one page load. |
| `ab30-attrib.json` | `.qa/ab30-attrib.mjs` | PERF-029: `map.on('load')` never fires (`once('load')` hooked at ≈1 s, `loadFiredAt: null` at 21 s) in **all three** DEM variants; `isSourceLoaded` false for the two `raster` + one `raster-dem` source, true for `vector` + both `geojson`; zero `map.on('error')` events; zero failed requests. |
| `ab31-arms-run1-deployed.json` | `.qa/ab31-run.mjs` (Arm C only in this copy) | **The arm that decides user impact**: the same read-only probe against the **deployed origin** anonymously. `map.loaded()` false at 12 s and 22 s, `terrain` null, ring layer MISSING, zoom 10.8, canvas 1440×2231, and `hero-flows` flipping to loaded between the probes — so sources can complete and PERF-029 is a live defect, not a headless artifact. Arms A (source bisect) and B (headed browser) are recorded in it as NOT RUN. |

**Reading `ab30-attrib.json`:** `variants.<name>.steps[]` are the three timestamps (~4 s, ~11 s, ~21 s);
`hook.hookedAtMs` is when the `load`/`error` listeners were attached — it must precede any fire for `loadFiredAt: null`
to mean "never" rather than "missed". `requestsTotal` is main-thread Playwright requests on the local preview origin,
which is **not** comparable with the deployed-origin Lighthouse counts in `06` PERF-027 (different origin, no
throttling, and — as these same records show — the camera never settles to z14).

**Bounds:** these prove behaviour in headless Chromium against `vite preview`. They do **not** establish whether the
same `load` failure occurs for users on the deployed origin — that is OPT-059 Step 1.
