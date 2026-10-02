# SDD ledger — plan: .superpowers/sdd/map-perf/plan.md

- Branch: `feat/property-intelligence-package`; base: `bafdaa0`
- Campaign start (UTC): 2026-09-14T11:44:15Z
- Task 1: complete (commit a5add90; review APPROVE 4/4; re-audit 26→46)
- Task 2: pending (dispatch now — re-audit proves need)
- Reviews: T1 clean (2 MINOR: octet-stream filter gap, redundant pbf path check;
  1 IMPORTANT-advisory: esbuild externalization watch — all non-blocking).
  Fix rounds: 0.
- Note: external server listens on :3100 now (was :3000 at campaign start);
  still never touched. :3001 is the campaign server.

## Rulings

- Ruling: T1 dispatched over foreign dirt (disjoint allowlist); mid-task the
  external campaign committed d476903 (property overview card, file-disjoint).
  Review range pinned d476903..a5add90 — external commit excluded from review.
- Ruling: pbf binary-skip proven at filter/header level only (no non-empty 200
  tile in this env) — accepted; filter mirrors content-type blocklist.
- chrome_devtools MCP is NOT installed in this environment (verified tool list)
  — substituted with repo-native Lighthouse (`lighthouse` devDep) driving
  system Chrome, plus Playwright browser tools for interaction evidence.
- Servers: external prod build on :3000 (owner: external agent — never restart);
  own prod builds served on :3001 (`npm run build` + `PORT=3001
  NODE_ENV=production node dist/server.cjs`). Baseline first on :3000, then all
  iteration against :3001 (current-tree builds).
- Caveat: `useVectorLayer` suppresses cold-start ArcGIS fetching under
  `navigator.webdriver` — audits measure the lighter path; recorded, not gamed
  (no audit-only code changes permitted).

## RE-AUDIT after Task 1 — :3001 (desktop preset)

- Performance **46** (was 26) | LCP 2.9s | TBT 1310ms | TTI 4.5s | FCP 0.9s |
  SI 3.2s | unused-js 830ms (was 2730ms). Compression alone: +20 pts.
  Remaining gap to 80 is eval/TBT → Task 2 dispatched on need, not on schedule.

## RE-AUDIT after Task 2 + interaction verification (desktop preset, :3001)

- Performance **45 / 44** (two runs) vs 46 post-T1, 26 baseline. Transfer
  -72% (~4.5MB→~1.2MB); eval 5108→3768ms. TBT volatile (1310/3370/1750 —
  box load avg 18-23), LCP pinned 2.8-3.3s on map-canvas render.
- Playwright evidence: map renders (canvas, zoom, compass, layers, selection
  toolbar); GIS Tools open on demand; Draw Polygon click fetched
  DrawControl + vendor-draw chunks lazily with ZERO new console errors
  (21 errors all pre-existing env: ArcGIS proxy + seed 500s, no egress here).
- Drawer-open with live parcel NOT verifiable here (ArcGIS unreachable →
  0 features); same latch mechanism as proven draw path (reviewer-verified).
- Incidental find (pre-existing, out of scope): onboarding modal backdrop
  (z-200) intercepts pointer events over its own dialog buttons.

## Ruling — NO Task 3, target 80 NOT met in this environment

- Remaining levers (firebase deferral, LCP canvas fast-path) risk auth/map-core
  regressions while measurement is noise-dominated (TBT 2x run variance under
  load 18-23). Per budget §§4/35: expected value < integration risk. Stop.
- 80 remains credible on a quiet box/CI (eval still ~3.8s of react+maplibre
  parse); next campaign: firebase-init deferral + canvas LCP fast-path with
  Playwright parcel coverage where ArcGIS is reachable.

- Performance **46** (was 26) | LCP 2.9s | TBT 1310ms | TTI 4.5s | FCP 0.9s |
  SI 3.2s | unused-js 830ms (was 2730ms). Compression alone: +20 pts.
  Remaining gap to 80 is eval/TBT → Task 2 dispatched on need, not on schedule.

- Performance **27** | LCP 6.3s | TBT 2340ms | TTI 8.6s | FCP 3.4s | SI 4.4s | CLS 0.006
- #1 opportunity: unused-javascript 2730ms. Mainthread: eval 2731ms, other 3400ms.
- Top transfers (transfer size — compression ABSENT on :3000): vendor-gis 1035KB,
  vendor-firebase 617KB, maplibre-gl-shared 502KB, MapPage 446KB, es-* 423KB,
  vendor-ui 343KB, vendor-turf 340KB, index.css 313KB, CartesianChart(recharts)
  273KB, RightDetailDrawer 246KB, vendor-react 232KB, vendor-draw 187KB.
- Candidate levers: (1) server compression middleware [no `compression` dep —
  needs adding]; (2) defer recharts + lazy mapbox-gl-draw; (3) route/panel
  splits. NOTE: :3000 build staleness unknown — true base = :3001 current-tree
  build (next step).

Lighthouse Performance >= 80 on `/app/map` (desktop preset, primary target),
no map regression (markers/canvas/interactivity verified via Playwright).
Verification reserve 20% + recovery 10% held.
