<!--
FILE: docs/qa/MAP_PERFORMANCE_AUDIT.md
PURPOSE: Reconcile current MapLibre/WebGL map lifecycle source with the 2026-11-02 Lighthouse and heap evidence.
LAST-VERIFIED: 2026-11-02
CHANGE NOTES:
  - 2026-11-02: Records software-rendered mobile lab results, the field p75 target, the preliminary heap trend, and the approved retained-map fallback separately.
-->

# MapLibre / WebGL Performance Audit

**Review date:** 2026-11-02  
**Scope:** `/app/map`, `/app/map3d`, MapLibre setup and workers, WebGL capability checks, prior Lighthouse and Chrome CDP artifacts.  
**Method:** current source inspection and reconciliation with the executed route audit. No code or tests were changed or run in this workstream.

## Evidence status

| Evidence | Result | Correct interpretation |
|---|---|---|
| Lighthouse 13.5.0 mobile lab run, `/` | Performance 49; LCP 5.5 s; TBT 930 ms; CLS 0; Accessibility 98; SEO 92 | One simulated, software-rendered lab sample on the dev deployment. Useful for diagnosis; not field LCP or a route-wide baseline. Lighthouse attributed the LCP to the hero paragraph and reported about 6.45 s element render delay. |
| Lighthouse 13.5.0 mobile lab run, `/sources` | Performance 49; LCP 8.0 s; TBT 350 ms; CLS 0; Accessibility 100; SEO 92 | One lab sample. TTFB was about 3.0 s and element render delay about 8.6 s; upstream/host variability may dominate. No source-detail route was measured. |
| Lighthouse 13.5.0 mobile lab run, guest `/app/map` | Performance 43; LCP 5.6 s; TBT 2,860 ms; CLS 0; Accessibility 96; SEO 100 | One lab sample on a software-rendered browser. The audited map state has test-specific layer suppression and skips the overview mini-map. TBT is a measured lab concern; this run does not represent a hardware-GPU user session or authenticate a tenant. |
| Chrome CDP JS heap across three `/app/map` ↔ `/app/planning` cycles | Post-GC heap 17.48 MB at baseline and 20.11 MB after the third return, a +2.63 MB trend. Canvas count was 1 on map and 0 on planning. | Preliminary three-cycle trend only. The increase could reflect retained caches/work or a leak. It is **not a leak proof**: there is no attributed heap snapshot, longer soak, or repeated controlled baseline. Canvas disappearance does show that this route transition currently unmounts the map canvas. |
| Interactive Chrome DevTools trace / interaction profiling | **NOT RUN** | The route audit records that the Chrome DevTools MCP could not start because no X server was available. The CDP heap sample is separate and does not supply an interaction trace, FPS, GPU timing, or input latency. |
| Field Core Web Vitals | **NOT RUN** | User-confirmed release target is field p75 LCP ≤2.5 s across routes. No field p75, INP, or representative device cohort is present in these artifacts. Lab scores do not pass or fail that target. |

The underlying run details are recorded in [route-navigation-accessibility-20261102.md](route-navigation-accessibility-20261102.md#executed-verification) and [route-qa-followups-20261102.md](route-qa-followups-20261102.md#measurement-and-broad-qa--pending). Raw Lighthouse JSON and the heap sample were saved under `/tmp/capewise-*-20261102.*`; those files are machine-local evidence, not durable repo artifacts.

## Current map lifecycle and render path

`/app/map` is a distinct route element in [src/App.tsx:230-238](../../src/App.tsx), rendered into the layout's `<Outlet />` in [src/layouts/AppLayout.tsx:369-381](../../src/layouts/AppLayout.tsx). Navigating to `/app/planning` replaces the route page, so the map is not kept mounted by the current route tree. This matches the observed zero canvas during planning.

The normal 2D path defers its WebGL canvas: mobile waits for an explicit “Load interactive map” action, while desktop schedules nested idle callbacks, with timeout fallbacks ([MapPage.tsx:822-873](../../src/pages/app/MapPage.tsx)). Once mounted, MapPage dynamically imports the viewport module and `react-map-gl/maplibre` ([MapPage.tsx:875-890](../../src/pages/app/MapPage.tsx)); the actual canvas lives in [MapViewportModule.tsx:67-134](../../src/components/map/MapViewportModule.tsx). Loading, retry, and WebGL unavailable states are represented in [MapPage.tsx:4785-4859](../../src/pages/app/MapPage.tsx).

The map uses `/maplibre-gl-worker.mjs`; [maplibreConfig.ts:57-77](../../src/utils/maplibreConfig.ts) sets the worker URL and registers the PMTiles protocol on the MapLibre instance. `public/maplibre-gl-worker.mjs` is the shipped worker asset. This repo's `src/workers/cadastreHydrationWorker.ts` and `src/workers/spatial.worker.ts` are separate client spatial workers; they are not the MapLibre GL worker.

The page's initial active-layer list is capped to five, and automated/Lighthouse sessions start with no active layers ([MapPage.tsx:2034-2051](../../src/pages/app/MapPage.tsx)). That keeps the lab state lighter than a user's populated map. `preserveDrawingBuffer` is enabled by default in the viewport and passed as `true` from MapPage ([MapViewportModule.tsx:67-105](../../src/components/map/MapViewportModule.tsx), [MapPage.tsx:4857-4864](../../src/pages/app/MapPage.tsx)); this supports canvas capture but retains framebuffer data and is a GPU-memory cost to profile, not a demonstrated defect.

MapLibre `Map` is rendered by `react-map-gl/maplibre` in both `/app/map` and `/app/map3d`; despite stale comments in `Map3DPage.tsx` and `CoreMapViewer.tsx`, the current `/app/map3d` route is not the Google Maps 3D renderer. It creates a separate MapLibre instance with Esri raster tiles ([Map3DPage.tsx:48-56](../../src/pages/app/Map3DPage.tsx), [Map3DPage.tsx:117-124](../../src/pages/app/Map3DPage.tsx), [Map3DPage.tsx:234-292](../../src/pages/app/Map3DPage.tsx)). Map3D is lazy-loaded as a distinct authenticated route ([src/App.tsx:249-259](../../src/App.tsx)); its canvas lifecycle and performance were not profiled in the current route audit.

`src/utils/webgl.ts` probes a newly-created canvas for WebGL2 or WebGL support and returns `false` on errors ([webgl.ts:35-56](../../src/utils/webgl.ts)). It is capability detection, not runtime context-loss recovery or a performance measurement. It does not establish that the eventual MapLibre context will remain available under memory pressure.

### Cleanup interpretation

The app code does not call `map.remove()` directly when leaving these routes. However, the installed `react-map-gl` MapLibre wrapper owns destruction on unmount: its cleanup calls `maplibre.destroy()` unless `reuseMaps` is enabled, and `destroy()` calls the underlying MapLibre map's `.remove()` (`node_modules/react-map-gl/dist/maplibre.cjs:515-517,846-855`). Therefore, “no explicit app-level destroy call” alone is not evidence of a canvas/worker leak. The current behavior is full unmount and wrapper cleanup; the approved adjacent-route retention policy requires changing the lifecycle, then preserving a correct full destroy on app-scope exit or low-memory fallback.

## User-approved behavior and implementation status

The decision register confirms **retain the map instance and pause its WebGL render loop while moving to adjacent app studios** such as planning or parcel; **fully unmount only after leaving `/app/*` or when low-memory conditions require release** ([INTERVIEW_DECISIONS.md:11-16](INTERVIEW_DECISIONS.md)). The separate follow-up checklist also identifies implementation and verification as pending ([route-qa-followups-20261102.md:69-74](route-qa-followups-20261102.md)).

**Current source status: not implemented.** The map route and its state are still mounted only under `/app/map`; no `pause`, `resume`, or route-visibility render control was found in the inspected MapPage, Map3DPage, MapViewportModule, MapCanvasZone, AppLayout, or MapLibre configuration. The route-cycle evidence observes that unmount. Implementing retention must retain camera/filter state, pause rendering during adjacent routes, destroy on app exit, and have a low-memory release path. The low-memory signal and transition should be selected and tested without assuming that a JS-heap reading measures GPU memory.

## Reconciliation with earlier QA notes

- The current route audit's one-run Lighthouse values supersede older broad statements that LCP is “good” or already below 2.5 s. The 2026-11-02 mobile lab LCP values are 5.5 s, 8.0 s, and 5.6 s for landing, Sources, and guest map, respectively; they remain lab-only.
- `docs/qa/map-pages-performance-audit-20261102.md` is a static review and recommendation list, not a measured runtime profile. Its generic target table and tentative cleanup concerns must not be read as measured performance or confirmed leak findings.
- `docs/qa/GIS_FUNCTIONAL_AUDIT.md` states that MapLibre is not explicitly destroyed. This is narrowly true at the app layer but incomplete for this runtime: the installed `react-map-gl` wrapper destroys its owned map on unmount. The user-approved design changes from destroy-on-route-leave to retain-and-pause for adjacent routes; it still needs explicit final teardown semantics at app exit/low memory.
- The 2.63 MB three-cycle JS-heap rise is neither GPU memory nor a leak verdict. It is too small a sample to distinguish cache growth, retained references, and collection noise.

## Performance risks and next evidence

| Finding | Evidence level | Next useful check |
|---|---|---|
| Mobile guest map has high lab TBT and LCP in the one recorded run | Measured once in software-rendered Lighthouse | Repeat on stable lab host and representative device; split startup chunk, idle, tile readiness, and interaction spans. Do not substitute repeated lab scores for field p75. |
| Map is unmounted on map → planning → map | Observed in three-cycle CDP sample and implied by route elements | After implementing approved lifecycle, verify one canvas across adjacent-route transitions, paused render while hidden, restored camera/filter state, and teardown on app exit/low-memory path. |
| +2.63 MB post-GC JS heap over three cycles | Preliminary trend; not a leak | Capture attributed heap snapshots and longer controlled route cycles on a supported browser; track JS heap and GPU/context observations separately. |
| `preserveDrawingBuffer: true` on map canvases | Source fact; GPU impact unmeasured | Compare capture functionality and GPU memory/render cost with it enabled/disabled on target devices before changing the setting. |
| `/app/map3d` has a separate MapLibre canvas and remote raster sources | Source fact; route performance not measured | Profile this route separately, including map load, raster request failures, context loss, and teardown. |
| Lab instrumentation suppresses user workload | Source fact at MapPage active-layer initialization and OverviewMiniMap gate | Keep this as a diagnostic-only path; compare Lighthouse with field/device evidence using realistic layer state. |

**No code fix is proposed by this audit alone.** The field target, lifecycle policy, and low-memory fallback are user decisions; implementation and verification remain outstanding.
