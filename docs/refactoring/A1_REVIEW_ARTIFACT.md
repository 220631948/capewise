# A1 Review Artifact — Street View proxy extraction (checkpoint)

**Date:** 2026-11-05  
**Branch:** `feat/local-dev-enhancements` (working tree contains pre-existing unrelated changes)  
**Decision:** isolate A1 in a clean review path; keep `server.ts` dirty diff untouched outside surgical A1 blocks; no further server refactors until ownership clarified.

## Scope (behavior-preserving only)
- Extract Google Street View proxy handlers from `server.ts` into `src/server/routes/mapsProxyRoutes.ts`.
- Preserve: paths, methods, `mapsLimiter` middleware, request parsing, validation/Null-Island handling, upstream Google fetch URL/params, response status/content-type/cache, placeholder/fallback semantics, and route registration order.
- No changes to auth/tenant/billing/payment/secrets/infra/DB/schema/API contracts/business logic/deploy.

## A1-owned files
| File | Change | Review focus |
|---|---|---|
| `src/server/routes/mapsProxyRoutes.ts` | **NEW (143 lines, untracked)** | `createStreetViewStaticRouter`, `createStreetViewMetadataRouter`, `MapsProxyRouterDeps.mapsLimiter`; static success `image/jpeg` + `Cache-Control: public, max-age=604800`; invalid/Null-Island/missing-key/upstream failure -> placeholder PNG; metadata missing key/catch -> `ZERO_RESULTS` fallback; missing location/coords -> 400. |
| `server.ts` | **Surgical mixed diff** | A1-only markers/positions below; **all other `server.ts` hunks are pre-existing/out of A1 scope** (ownership unresolved). |

## Exact A1 insertion points in `server.ts` (current file, verified)
```text
339: import { createStreetViewStaticRouter, createStreetViewMetadataRouter } from './src/server/routes/mapsProxyRoutes.ts';
2206: // A1 extraction: behavior-preserving; keep original registration order.
2207: app.use(createStreetViewStaticRouter({ mapsLimiter }));
2208: (blank)
2209: // STATIC MAP THUMBNAIL FALLBACK (CW-PAR-004-ENH Task 1)  [next route preserved]
4018: // A1 extraction: mounted at original late position (before /api/maps/solar).
4019: app.use(createStreetViewMetadataRouter({ mapsLimiter }));
4021: app.post('/api/maps/solar', mapsLimiter, ...)  [next route preserved]
```
- **Static original:** inline `GET /api/streetview/static` was at ~2205 (with `mapsLimiter`) before `/api/map/static-thumbnail` (now ~2211 block comment context). Replaced by factory mount at 2207.
- **Metadata original:** inline `GET /api/streetview/metadata` was at ~4069 (with `mapsLimiter`) before `/api/maps/solar`. Replaced by factory mount at 4019.

## Contract parity (source-level)
| Endpoint | Preserved |
|---|---|
| `GET /api/streetview/static` | `mapsLimiter`; key missing -> PNG placeholder; bad/NaN/out-of-range/Null-Island coords -> PNG placeholder; proxies Street View Static (`size/location/pitch/fov/heading/source=outdoor/radius=50/return_error_code=true/key`); non-ok or empty body -> placeholder; success `Content-Type: image/jpeg`, `Cache-Control: public, max-age=604800`, binary buffer; catch -> placeholder. |
| `GET /api/streetview/metadata` | `mapsLimiter`; key missing -> `{"status":"ZERO_RESULTS","fallback":true}`; accepts `location` or numeric `lat,lng`; missing -> 400; proxies metadata endpoint; catch -> `ZERO_RESULTS` fallback. |

## Exclusions (intentional)
- `GET /api/map/static-thumbnail` (pure PNG fallback helper; separate proof if moved).
- Places/map routes; `placesRoutes.ts` extraction already present in working tree and not part of A1.

## Verification (VERIFIED)
| Command | Result |
|---|---|
| `npx tsc --noEmit` | PASS |
| `npx eslint 'src/' --quiet` | PASS |
| `node --import tsx --test src/pages/app/__tests__/MapPageEagerImports.test.tsx` | 15/15 pass |
| `node --import tsx --test scripts/places.routes.test.ts` | 12/12 pass (regression check; places extraction pre-existing) |
| `npm run build` | PASS (checkpoint run) |
| `npm run docs:links` | PASS |
| `npm run governance:gate` | PASS (staged) |
| `npm run security:gate` | PASS (staged) |

## Not run / blocked
- `npm run test:quality` — **ENV-BLOCKED** in this session (tsx IPC EPERM `/tmp/claude-1000/tsx-1000/*.pipe`); use compatible `node --import tsx --test` for targeted characterization.
- `npm run security:scan` (whole history) — not run this A1 slice (staged gate passed); run separately if required.
- Live Google Maps/Street View network characterization — not run (no external API proof in this checkpoint).

## Review caveats
1. **`server.ts` is mixed-dirty.** Do not treat non-A1 hunks as part of this review; A1 is limited to the import and two factory mounts above.
2. **Static PNG placeholder helper** is duplicated by design parity (module-local in extracted router, same behavior as original inline helper) — acceptable for behavior preservation; dedupe only in a separate, characterized slice.
3. **Route inventory parity** is evidenced by position/order checks; a full 154-route automated inventory diff was not added in this slice.
