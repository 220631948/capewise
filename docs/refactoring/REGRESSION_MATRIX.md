# Regression Matrix

## A1 — Street View proxy extraction

| Contract | Before | After | Evidence |
|---|---|---|---|
| Static route | `GET /api/streetview/static` inline `server.ts` @2205 w/ `mapsLimiter` | `createStreetViewStaticRouter({ mapsLimiter })` mounted @2207 (before `/api/map/static-thumbnail`) | source parity; `server.ts` diff |
| Metadata route | `GET /api/streetview/metadata` inline `server.ts` @4069 w/ `mapsLimiter` | `createStreetViewMetadataRouter({ mapsLimiter })` mounted @4019 (before `/api/maps/solar`) | source parity; `server.ts` diff |
| Static key/validation fallback | missing key / invalid lat/lng / NaN / out-of-range / Null Island -> PNG placeholder | preserved | `mapsProxyRoutes.ts` handler parity |
| Static success | upstream OK -> `image/jpeg`, `Cache-Control: public, max-age=604800`, buffer | preserved | handler parity |
| Metadata fallback | missing key -> `{status:'ZERO_RESULTS',fallback:true}`; catch -> same | preserved | handler parity |
| Metadata validation | missing `location|lat,lng` -> 400; numeric `lat,lng` accepted | preserved | handler parity |

## Places routes (pre-existing extraction, regression check)

| Check | Evidence |
|---|---|
| `scripts/places.routes.test.ts` characterization/contracts | 12/12 PASS (`node --import tsx --test`) |

## B1 — MapPage bounded extractions

| Contract | Evidence |
|---|---|
| `MapPageEagerImports`: deferred chrome lazy + resolves, planning overlay activation gate, drawing annotation anchors (centroid/on-parcel, concave, MultiPolygon, convex, non-polygon/Null-Island fail structured+loud) | 15/15 PASS (`node --import tsx --test`) before/after B1 slices |
| Public/runtime exports (`MapPage, buildDrawingAnnotationMarkers, deferredMapChrome, loadPlanningOverlayServices, peekPlanningOverlayServices`) | `node --import tsx -e` verified |
| Turf namespace key parity (43 call sites unchanged) | static scan + tsc/eslint/MapPageEagerImports pass |

## Known gaps / not run

- Live Google Maps API characterization (no network). 
- `npm run test:quality` via IPC: env-blocked in this session; compatible targeted runner used for characterization.
- Full `build`, `security:scan`, `security:gate`, `governance:gate`, `docs:links` not run this slice.
