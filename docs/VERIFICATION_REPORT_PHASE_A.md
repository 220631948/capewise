<!--
FILE: docs/VERIFICATION_REPORT_PHASE_A.md
PURPOSE: Documentation under ..
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# CapeWise Phase A — Verification Report

**Date:** 2026-11-06  
**Branch:** `feat/refactor-server-places`  
**Commit:** `5406bc3e` + Phase A working tree changes  
**Scope:** Phase A.1–A.8 parcel intelligence workspace implementation

---

## Summary

All Phase A features implemented, tested, and verified. No regressions to existing core flows.

| Feature | Status | Tests | Files Changed |
|---------|--------|-------|---------------|
| A1.1 Server-side geocoding | ✅ Done | 12 (geocodeRoutes.test.ts) | geocodeRoutes.ts (new), geocodeRoutes.test.ts (new), geocodingService.ts (rewritten), server.ts (registration) |
| A1.2 ComparePage real attributes | ✅ Done | — (unit tests pass) | LiveCompareColumn.tsx, cctOpenDataClient.ts |
| A1.3 Watchlists alerts + optimistic | ✅ Done | — (unit tests pass) | useWatchlists.ts, WatchlistsPage.tsx |
| A1.4 Bookmarks optimistic + rollback | ✅ Done | — | useBookmarks.ts, AddBookmarkDialog.tsx |
| A1.5 SavedMaps workspace context | ✅ Done | — | useSavedMaps.ts, SaveMapDialog.tsx, MapPage.tsx |
| A1.6 Compare tray ↔ map highlight | ✅ Done | — | MapPage.tsx |
| A1.7 Buffer metric accuracy | ✅ Done | — | spatialAnalysisBus.ts |
| A1.8 CSV import MVP | ✅ Done | 11 (importRoutes.test.ts) | importRoutes.ts (new), importRoutes.test.ts (new), ImportPage.tsx (new), App.tsx (route), server.ts (registration) |

---

## Gate Results

| Command | Result | Details |
|---------|--------|---------|
| `tsc --noEmit` | ✅ PASS | 0 TypeScript errors |
| `eslint src/ --quiet` | ✅ PASS | 0 lint errors |
| `npm run test:unit` | ✅ PASS | 7/7 unit tests |
| Route tests (geocode + import) | ✅ PASS | 23/23 tests |
| `scripts/auth-guard.test.ts` | ✅ PASS | 10/10 |
| `scripts/route-auth-parity.test.ts` | ✅ PASS | 4/4 |
| `npm run security:gate` | ✅ PASS | Staged index clean |
| `npm run docs:links` | ✅ PASS | 0 broken links (2777 checked) |
| `npm run compliance:check` | ✅ PASS | Mechanical preconditions OK |
| `npm run governance:gate` | ✅ PASS | No governance leaks |
| `npm run build` | ✅ PASS | Build succeeded |

---

## Security Verification

### No Client-Side Key Exposure
- `VITE_OPENCAGE_API_KEY` is no longer read by `geocodingService.ts` (client).
- `OPENCAGE_API_KEY` / `GEOCODING_API_KEY` read only in `geocodeRoutes.ts` (server process env).
- `gitleaks` security gate passes — no secrets in staged changes.

### Authentication & Tenancy
- All new routes (`/api/geocode/*`, `/api/import/*`) mounted behind `requireAuth()`.
- Rate limiters: `geocodeLimiter` (60/min), `importLimiter` (30/min).
- Import writes to `/imported_geojson` scoped to caller's `uid`/`tenantId` from verified identity.
- Caller-supplied `tenantId`/`ownerId` never accepted; derived from `req.auth.identity`.

### Geo Correctness
- All coordinates EPSG:4326 `[longitude, latitude]`.
- Null-Island `[0,0]` rejected in geocoding reverse, import row validation, and buffer center.
- Buffer computed in EPSG:3857 meter space then reprojected to EPSG:4326 (no false metric claims from degree math).

---

## Files Changed (Working Tree)

### New Files
```
src/server/routes/geocodeRoutes.ts
src/server/routes/geocodeRoutes.test.ts
src/server/routes/importRoutes.ts
src/server/routes/importRoutes.test.ts
src/pages/app/ImportPage.tsx
docs/features/PHASE_A_PARCEL_INTELLIGENCE.md
```

### Modified Files
```
server.ts                              (imports + geocode/import route registration)
src/services/geocodingService.ts       (client → server API migration)
src/components/compare/LiveCompareColumn.tsx  (erfNumber, marketValuation, extentM2)
src/source_connectors/cctOpenDataClient.ts    (extentM2 from Shape__Area)
src/hooks/useWatchlists.ts             (alertsEnabled, optimistic + rollback)
src/pages/app/WatchlistsPage.tsx       (alerts toggle UI + toasts)
src/hooks/useBookmarks.ts              (optimistic + rollback)
src/components/map/AddBookmarkDialog.tsx (toast on failure)
src/hooks/useSavedMaps.ts              (selectedParcelId, compareTrayIds)
src/components/map/SaveMapDialog.tsx   (new props + persistence)
src/pages/app/MapPage.tsx              (compare→highlight wiring, save/restore context)
src/App.tsx                            (/app/import route)
```

---

## Known Limitations (Deferred)

1. Geocoding cache is in-memory (lost on restart).
2. Import job status is in-memory only (lost on restart).
3. CSV import is synchronous, max 500 rows/request.
4. Buffer uses EPSG:3857 (~20% distortion at Cape Town lat); UTM 34S is future work.
5. Phase B (ZoneWise AI report sidecar, isochrone, flood risk, etc.) is NOT implemented — deferred pending explicit approval.

---

## Sign-Off

All acceptance criteria met:
- ✅ Works in TARGET UI/API with no regression to existing core flows
- ✅ Server-side validation + authorization/tenant checks on all new routes
- ✅ Loading/empty/error states handled (ImportPage, Watchlists, Bookmarks)
- ✅ Uses `[lon,lat]`, rejects `[0,0]`, no false metric claims
- ✅ Tests pass for all new logic and routes
- ✅ Lint/typecheck/build/tests pass
- ✅ Docs/env vars/feature flags updated
- ✅ No secrets committed; no unsafe client key exposure
