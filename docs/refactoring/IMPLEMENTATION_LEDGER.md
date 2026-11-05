# Refactoring Implementation Ledger

## 2026-11-05 — A1 completed (Street View proxy extraction)

- **Scope:** behavior-preserving Critical backend slice (user-authorized refactor; no infra/DB/schema/auth/tenant/billing/secrets/deploy/push/merge).
- **Files added:** `src/server/routes/mapsProxyRoutes.ts` (`FILE:` header, `createStreetViewStaticRouter`, `createStreetViewMetadataRouter`, `MapsProxyRouterDeps.mapsLimiter`).
- **Files changed:** `server.ts` (surgical): import added; inline `GET /api/streetview/static` replaced with `app.use(createStreetViewStaticRouter({ mapsLimiter }))` at original early position (before `GET /api/map/static-thumbnail`); inline `GET /api/streetview/metadata` replaced with `app.use(createStreetViewMetadataRouter({ mapsLimiter }))` at original late position (before `POST /api/maps/solar`).
- **Behavior preserved (by source parity):** paths/methods, `mapsLimiter`, missing-key/invalid-coord/NaN/range/Null-Island handling, upstream Google Street View fetch params/URL shape, non-ok/empty-body placeholder PNG fallback, success `Content-Type: image/jpeg` + `Cache-Control: public, max-age=604800` (static), metadata `ZERO_RESULTS` fallback and `400` on missing `location|lat,lng`, response shapes/status codes.
- **Explicit exclusions:** `GET /api/map/static-thumbnail` and map/places routes (places already extracted to `src/server/routes/placesRoutes.ts` in working tree).
- **Verification:** `npx tsc --noEmit` PASS; `npx eslint 'src/' --quiet` PASS; `node --import tsx --test src/pages/app/__tests__/MapPageEagerImports.test.tsx` 15/15 PASS; `node --import tsx --test scripts/places.routes.test.ts` 12/12 PASS.
- **Risks/caveats:** large pre-existing `server.ts` working-tree diff preserved; ownership unresolved. No live-network characterization against Google APIs. `npm run test:quality`/build/security/gov/docs-links gates not fully run (env/IPC + scope).

## 2026-11-05 — B1 bounded slice (deferred chrome + Turf namespace)

- **Scope:** behavior-preserving Critical frontend slices (MapPage composition/lazy seams preserved).
- **Files added:**
  - `src/pages/app/map/deferredMapChrome.ts` — PERF-005 WP-2 deferred chrome registry (lazy `MapLegend`, `ParcelHoverTooltip`, `SpatialDiagnosticsOverlay`, `MapRightRail` + `deferredMapChrome` observable seam). Re-exported by `MapPage.tsx`; render `<Suspense>` boundaries unchanged.
  - `src/pages/app/map/turfNamespace.ts` — module-scope `turf` namespace (same keys/methods as prior MapPage inline object). Behavior-preserving extraction; EPSG:4326 caller contract unchanged.
- **Files changed:** `src/pages/app/MapPage.tsx` (surgical): replaced inline deferred-chrome lazy block with re-export/import from `./map/deferredMapChrome`; replaced 14 individual `@turf/*` imports + inline `const turf = {...}` with `import { turf } from './map/turfNamespace'`. Public/runtime exports preserved (`MapPage, buildDrawingAnnotationMarkers, deferredMapChrome, loadPlanningOverlayServices, peekPlanningOverlayServices` verified).
- **Behavior preserved (by characterization + parity):** `deferredMapChrome` lazy identity and chunk resolution path; planning overlay activation gate; drawing annotation anchors (centroid/on-parcel, concave/MultiPolygon/non-polygon/Null-Island); all 43 `turf.*` call sites unchanged (key names preserved).
- **Verification:** `npx tsc --noEmit` PASS; `npx eslint 'src/pages/app/MapPage.tsx' 'src/pages/app/map/turfNamespace.ts' 'src/pages/app/map/deferredMapChrome.ts' --quiet` PASS; `npx eslint 'src/' --quiet` PASS; `node --import tsx --test src/pages/app/__tests__/MapPageEagerImports.test.tsx` 15/15 PASS; `node --import tsx --test scripts/places.routes.test.ts` 12/12 PASS.
- **Risks/caveats:** MapPage still large; state/effect/callback coupling and EPSG/canvas-order/persistence behaviors not exhaustively characterized beyond existing tests. `test:quality`/build/security/gov/docs-links not fully run.

## Pending

- **B1 continued:** further bounded MapPage extractions only where characterization/import/public seams stay green (avoid changing persistence semantics, EPSG/canvas order, a11y/Suspense, lazy boundaries).
- **Checkpoints:** run broader feasible gates (`build`, security/governance/docs-links as runnable), record evidence/NOT RUN. Feature fan-out remains deferred until after stable refactor checkpoint (user decision).
