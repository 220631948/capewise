<!--
FILE: docs/features/PHASE_A_PARCEL_INTELLIGENCE.md
PURPOSE: Engineering feature specification (FEAT-*).
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# CapeWise Phase A — Parcel Intelligence Workspace Implementation

## Overview

This document describes the Phase A implementation of the CapeWise parcel intelligence workspace, extending TARGET (`/home/mr/Desktop/capewise`) with features ported from the SOURCE project (Cape Town Urban & Regional Property Open Intelligence).

All changes are in TARGET only, following its Vite 8 + React 19 + Express 5 + Firebase/Firestore + Azure Blob architecture. No Laravel, FastAPI, Go, or PostGIS RLS was introduced.

## Features Implemented (Phase A)

### A1.1 — Server-Side Geocoding Routes

**Problem:** `src/services/geocodingService.ts` read `VITE_OPENCAGE_API_KEY` on the client via `import.meta.env`, exposing the API key to the browser (violates AGENTS.md §9.G — secrets server-side only).

**Solution:** 
- New `src/server/routes/geocodeRoutes.ts` — Express routes `POST /api/geocode/forward` and `POST /api/geocode/reverse` that run OpenCage (primary) + Nominatim (fallback) entirely server-side. Uses Zod validation, rejects Null-Island `[0,0]` and out-of-range coordinates, server-side TTL cache (10 min), rate-limited (60/min).
- Routes mounted in `server.ts` behind `requireAuth()` + `geocodeLimiter`.
- Client `geocodingService.ts` rewritten to call `/api/geocode/*` instead of calling providers directly. No `VITE_OPENCAGE_API_KEY` reads remain on the client.
- Tests: `src/server/routes/geocodeRoutes.test.ts` (12 tests) — validation, Null-Island rejection, OpenCage primary, Nominatim fallback, 502 on upstream failure. All pass.

**Files:**
- `src/server/routes/geocodeRoutes.ts` (new)
- `src/server/routes/geocodeRoutes.test.ts` (new)
- `src/services/geocodingService.ts` (rewritten)
- `server.ts` (imports + route registration)

### A1.2 — ComparePage Real Parcel Attributes

**Problem:** `LiveCompareColumn.tsx` displayed `liveData.id` (internal `wcgp-` ID) instead of `erfNumber`, used `liveData.valuationZar` (never populated) instead of `liveData.marketValuation`, and had no area display.

**Solution:**
- Identifier row now shows `liveData.erfNumber || liveData.id`.
- Official Valuation row now uses `liveData.marketValuation` (populated from `MARKET_VALUATION`/`VALUATION` upstream fields).
- New Area (m²) row shows `liveData.extentM2`.
- `cctOpenDataClient.getLiveErfRecordById` now populates `extentM2` from `Shape__Area` in both the strict and fallback lookup paths.

**Files:**
- `src/components/compare/LiveCompareColumn.tsx` (edited)
- `src/source_connectors/cctOpenDataClient.ts` (edited)

### A1.3 — Watchlists: Alerts Flag + Optimistic UI + Rollback

**Problem:** `useWatchlists.ts` had no `alertsEnabled` flag and no optimistic updates — failed writes left ghost entries or silent failures.

**Solution:**
- `Watchlist` interface gains `alertsEnabled: boolean` (defaults to `false`).
- `createWatchlist`/`updateWatchlist`/`deleteWatchlist` are now optimistic with rollback on failure; errors are re-thrown for the page layer to toast.
- `WatchlistsPage.tsx` gains: alerts toggle switch in the create form, per-watchlist bell icon toggle, "Alerts On" badge, "Alerts: Enabled/Disabled" status line, and destructive toasts on failure.

**Files:**
- `src/hooks/useWatchlists.ts` (rewritten)
- `src/pages/app/WatchlistsPage.tsx` (rewritten)

### A1.4 — Bookmarks: Optimistic UI + Rollback

**Problem:** `useBookmarks.ts` create/update/delete were not optimistic — failed writes left the UI out of sync with no rollback or user-facing error.

**Solution:**
- `createBookmark`/`updateBookmark`/`deleteBookmark` now apply optimistically and roll back on failure; errors are re-thrown.
- `AddBookmarkDialog.tsx` shows a destructive toast on save failure.

**Files:**
- `src/hooks/useBookmarks.ts` (edited)
- `src/components/map/AddBookmarkDialog.tsx` (edited)

### A1.5 — Saved Maps: Full Workspace Context

**Problem:** `SavedMap` only stored viewport + visibleLayers. No selected parcel or compare tray persistence.

**Solution:**
- `SavedMap` interface gains `selectedParcelId: string | null` and `compareTrayIds: string[]`.
- `SaveMapDialog` accepts and passes these fields to `createSavedMap`.
- `MapPage.tsx` passes `selectedParcelId` (from `selectedErf`) and `compareTrayIds` (from `compareItems`) when saving.
- On restore, `MapPage.tsx` looks up the saved parcel in `/erfs` (or CADASTRE store fallback) and re-adds compare tray IDs to the compare tray.

**Files:**
- `src/hooks/useSavedMaps.ts` (edited)
- `src/components/map/SaveMapDialog.tsx` (edited)
- `src/pages/app/MapPage.tsx` (edited)

### A1.6 — Compare Tray ↔ Map Highlight Wiring

**Problem:** Compare tray parcels were not highlighted on the map; search→map fly/fit already existed via `omni:select-property` → `zoomToErfPolygon`.

**Solution:**
- New useEffect in `MapPage.tsx` syncs compare-tray parcels (type `parcel` with geometry) to `useSpatialSelection`, so they render via `SelectionHighlightLayers` (primary-500 fill + outline). Parcels leaving the tray are unhighlighted. Manual selection is not disturbed.

**Files:**
- `src/pages/app/MapPage.tsx` (edited)

### A1.7 — Buffer/Measurement Metric-Accuracy Fix

**Problem:** `getBufferPolygon` in `spatialAnalysisBus.ts` ran `turf.buffer` directly on EPSG:4326 degree coordinates with `units:'meters'`, which is not metric-accurate (~20% overstatement at Cape Town's −33.9° latitude).

**Solution:**
- `getBufferPolygon` now projects the center to EPSG:3857 (Web Mercator meters) via `SpatialComputationService.toEPSG3857`, buffers in true meter space, then reprojects all coordinates back to EPSG:4326 via `toEPSG4326`. A `transformGeometryCoords` helper walks all geometry coordinate types (Point, MultiPoint, LineString, MultiLineString, Polygon, MultiPolygon, GeometryCollection).
- Null-Island, range, and radius guards preserved.

**Files:**
- `src/services/spatialAnalysisBus.ts` (edited)

### A1.8 — CSV Import MVP

**Problem:** No CSV import capability existed.

**Solution:**
- New `src/server/routes/importRoutes.ts` — `POST /api/import/csv` validates rows (erfNumber required, WKT or GeoJSON geometry, Null-Island/range rejection, topology validity via `SpatialComputationService.validateGeometry`), persists valid parcels to `/imported_geojson` scoped to caller's tenant, returns jobId + status + error rows. `GET /api/import/:jobId/status` for polling. Rate-limited (30/min), behind `requireAuth()`.
- New `src/pages/app/ImportPage.tsx` — client UI: CSV file input, client-side CSV parser (comma-separated, quote-aware), row preview, submit → poll progress, valid/error row report, success/destructive toasts.
- New route `/app/import` registered in `App.tsx`.
- Tests: `src/server/routes/importRoutes.test.ts` (11 tests) — validation, Null-Island, out-of-range, missing geometry, valid row, 404 for unknown job. All pass.

**Files:**
- `src/server/routes/importRoutes.ts` (new)
- `src/server/routes/importRoutes.test.ts` (new)
- `src/pages/app/ImportPage.tsx` (new)
- `src/App.tsx` (route registration)
- `server.ts` (imports + route registration)

## Data Model Changes

| Collection | New Fields | Notes |
|------------|-----------|-------|
| `watchlists/{id}` | `alertsEnabled: boolean` | Owner-scoped, defaults false |
| `saved_views/{id}` | `selectedParcelId: string \| null`, `compareTrayIds: string[]` | Tenant-scoped, optional |
| `imported_geojson/{id}` | (existing) | CSV import writes here; tenant-scoped |

No new collections created. Firestore rules already scope `/watchlists`, `/saved_views`, and `/imported_geojson` to owner + tenant.

## API Contracts

### POST /api/geocode/forward
- Auth: required (Bearer)
- Body: `{ q: string }` (1–200 chars)
- Response: `{ results: [{ address, lat, lng, source, confidence? }], source, cached }`
- Errors: 400 validation, 502 upstream unavailable

### POST /api/geocode/reverse
- Auth: required
- Body: `{ lat: number, lng: number }` (range-checked, Null-Island rejected)
- Response: `{ result: { address, lat, lng, source, confidence? } \| null, cached }`

### POST /api/import/csv
- Auth: required
- Body: `{ rows: [{ erfNumber?, wkt?, geojson?, ...] }[] }` (max 500 rows)
- Response: `{ jobId, status, rowCount, processedRows, errorRows: [{ row, field, reason }], resultLayerId? }`

### GET /api/import/:jobId/status
- Auth: required
- Response: `{ jobId, status, rowCount, processedRows, errorRows, resultLayerId }`

## Env Vars

- `OPENCAGE_API_KEY` or `GEOCODING_API_KEY` — server-side only, read in `geocodeRoutes.ts`. Never exposed to client.
- `VITE_OPENCAGE_API_KEY` — no longer read by client code (may still exist in `.env` but is unused).

## Verification

| Check | Result |
|-------|--------|
| `tsc --noEmit` | PASS (0 errors) |
| `eslint src/ --quiet` | PASS (0 errors) |
| `test:unit` | PASS (7/7) |
| Geocode route tests | PASS (12/12) |
| Import route tests | PASS (11/11) |
| Auth guard + route parity | PASS (14/14) |
| `security:gate` | PASS |
| `docs:links` | PASS (0 broken) |
| `compliance:check` | PASS (mechanical) |
| `governance:gate` | PASS |
| `npm run build` | PASS |

## Known Limitations

1. **Geocoding cache** is in-memory (Map) — lost on server restart. Acceptable for MVP.
2. **Import jobs** are in-memory only — status lost on server restart. Production should persist to `/jobs` collection.
3. **CSV import** max 500 rows per request, synchronous processing. Larger imports need a job queue.
4. **Compare tray ↔ map highlight** uses parcel geometry from compare item `data`; items without geometry are not highlighted.
5. **Saved map restore** looks up selected parcel by `erfNumber` in `/erfs`; parcels only in CADASTRE store or CCT live data may not resolve.
6. **Metric buffer** uses EPSG:3857 (Web Mercator) which has ~20% scale distortion at Cape Town latitude. For survey-grade accuracy, UTM Zone 34S would be needed (future work).
