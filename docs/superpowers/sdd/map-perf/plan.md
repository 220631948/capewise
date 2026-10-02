# Implementation Plan — /app/map Lighthouse Performance >= 80

Branch: `feat/property-intelligence-package`
Base commit: `bafdaa0`
Campaign start (UTC): 2026-09-14T11:44:15Z
Target: Lighthouse desktop Performance >= 80 on `/app/map`, zero map regression.

## Baselines (desktop preset, headless Chrome)

- `:3000` external stale prod build: PERF **27** (LCP 6.3s, TBT 2340ms, TTI 8.6s).
- `:3001` current-tree prod build: PERF **26** (LCP 6.6s, TBT 3650ms, TTI 10.7s,
  FCP 3.4s, SI 5.3s, CLS 0). #1 opportunity unused-javascript 2730ms; script
  eval 5108ms. Transfers uncompressed (~4.5MB): vendor-gis 1035, firebase 617,
  maplibre-shared 502, MapPage 446, es(pdf-lib?) 423, ui 343, turf 340,
  index.css 312, CartesianChart 273, RightDetailDrawer 256, react 232, draw 187.

## Prior art (do not redo)

vite.config manualChunks already splits react/gis/draw/turf/firebase/algolia/ui
(09-03→09-11 PERF TRACK). Remaining fat is UNCOMPRESSED transfer + eager
below-fold chunks (drawer→recharts+pdf-lib, DrawControl→mapbox-gl-draw).

## Tasks

- Task 1 (P0) — HTTP compression middleware (skip binary: pbf/images), new
  `compression` dep. Attacks transfer bytes (LCP/SI).
- Task 2 (P0) — Defer below-fold map weight: React.lazy RightDetailDrawer
  (drags recharts + pdf-lib with it) with NO eager modulepreload; lazy
  DrawControl behind draw activation. Attacks eval/TBT. Interactivity verified
  by CONTROLLER via Playwright (implementer: build + chunk-set proof).
- Task 3 (contingent, brief unwritten) — only if still <80: firebase/turf
  defer or es-chunk split. Stop rule: no Task 3 if target met.

## Dependency graph

T1 (server.ts + package files) and T2 (MapPage/drawer/draw/vite-config) are
file-disjoint but run SEQUENTIALLY (shared :3001 rebuild + audit loop).
T1 → audit → T2 → audit → Task-3 decision.

## Servers

:3000 external (never touch). :3001 owned by this campaign: implementers
rebuild (`npm run build`) + restart (`PORT=3001 NODE_ENV=production
node dist/server.cjs`) + curl-prove; controller Lighthouse-audits.

## Global constraints

- Map stability is the completion gate: markers, canvas, drawer-open,
  draw-tool, layer toggles must work (Playwright evidence by controller).
- No audit-gaming: no `navigator.webdriver` branches, no Lighthouse-only code.
- §10 headers; no new design tokens; tsc/eslint/build green per task.
- Rebuilds overwrite dist/ under the external :3000 server (accepted, recorded;
  :3000 not used for measurement after baseline).
