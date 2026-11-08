# CapeWise Map Workspace UX Remediation

* **Author:** github-actions[bot]
* **Date:** 2026-11-08

## Overview

CapeWise is a spatial intelligence application for property intelligence and cadastre analysis. The primary user workspace is the MapPage (/app/map), a MapLibre GL GIS canvas with a 5-tab right detail drawer (Overview, Planning & Rights, Valuation & Rates, Environment, Deals & Notes), a unified bottom-right control stack, and zone-based left/right panel orchestration.

A live-browser QA audit was performed against the deployed application (https://capewise-fd-dev.web.app/) and a local dev server (http://127.0.0.1:3010) with Firebase Auth and Firestore emulators. Public routes load cleanly across 7 viewports (1920×1080 down to 360×800) with no console errors, network failures, or horizontal overflow. Authenticated access was initially blocked because the Firebase Auth emulator was running but not seeded with test users; after re-seeding, sign-in succeeds and /app/map loads with a working map canvas, basemap, and controls.

## The Problem

The map workspace ships with one confirmed functional defect and several UX/responsive issues:

1. **Cadastre PMTiles tile endpoint returns HTTP 404.** The `wcgp-cadastre-vector` layer is declared in LayerPanel and MapPresetSelector presets, and the `GET /api/tiles/pmtiles/cadastre` route is mounted in `server.ts` but returns 404 because the `PMTILES_CADASTRE_ENABLED` kill-switch env var is not set to `true`. The map canvas shows "Loading 1 layer…" indefinitely, so the cadastre overlay never renders. The client silently falls back to PBF tiles (`/api/tiles/properties/{z}/{x}/{y}.pbf`) when the descriptor is unavailable, masking the failure. Parcel selection, feature popups, and any workflow depending on cadastre data are degraded.

2. **Sign-in error state offers no recovery path.** When authentication fails (e.g., emulator offline, invalid credentials), the sign-in page displays a static error alert with no Retry button, no support link, and no guest preview option. Users are stuck with no actionable next step.

3. **Drawer tab labels may truncate on narrow viewports.** The DrawerTabBar uses `truncate max-w-[140px]` with `whitespace-nowrap`. Tab labels such as "Planning & Rights" and "Valuation & Rates" risk truncation at 360–390px widths, hiding category names from mobile users.

## Goals

- Restore the cadastre PMTiles tile layer so the map canvas loads all declared layers without a perpetual "Loading" state.
- Add a Retry button and support link to the sign-in error alert so users have an actionable recovery path.
- Make drawer tab labels fully readable at all viewport widths (down to 360px) without truncation.
- Preserve existing GIS functionality: MapLibre canvas, basemap rendering, 44px touch targets, error boundaries, and token conventions (surface-*, primary-*, state-*).

## Non-Goals

- Redesigning the map canvas, drawer shell, or control stack beyond the specific defects above.
- Implementing guest/public map preview mode (deferred; requires product decision).
- Fixing the Firebase Auth emulator stability itself (infrastructure/ops concern; seeding is a one-time dev setup step).
- Changes to pages outside the map workspace unless a defect is found there.

## Technical Plan

### Proposed Changes

Three defects require code changes, all scoped to the map workspace:

#### Fix 1: Enable the cadastre PMTiles descriptor route (MAP-002)

The `GET /api/tiles/pmtiles/cadastre` route is mounted in `server.ts` but returns HTTP 404 because the kill-switch env var `PMTILES_CADASTRE_ENABLED` is not set to `true`, and `PMTILES_CADASTRE_MANIFEST` is not provided. The route handler (`createCadastrePmtilesDescriptorHandler` in `src/services/tiles/pmtilesDescriptor.ts`) returns 404 when `PMTILES_CADASTRE_ENABLED !== 'true'`. The client hook `useCadastralPmtilesSource` silently falls back to PBF tiles when the descriptor is unavailable, masking the failure.

**Changes:**
- Add `PMTILES_CADASTRE_ENABLED=true`, `PMTILES_CADASTRE_MANIFEST`, and `PMTILES_CADASTRE_PUBLIC_BASE_URL` to `.env` (local dev only).
- The manifest JSON describes a versioned `coct-cadastre-vYYYY-MM-DD.pmtiles` archive with sha256, bytes, featureCount, counts, source, attribution, minzoom, maxzoom, tileType `mvt`, crs `EPSG:4326`, and build info (`tippecanoe`). The build pipeline (`scripts/tiles/build-coct-pmtiles.ts`) produces this manifest; a sample manifest must be committed for local dev.
- When enabled and configured, the route returns a 200 descriptor; the client hook `useCadastralPmtilesSource` then mounts a `pmtiles://` source via the already-registered protocol in `src/utils/maplibreConfig.ts`.

**Files touched:** `.env` (add env vars), plus a sample manifest file committed to `src/data/` or `scripts/tiles/` for local dev.

**Example sample manifest** (`src/data/cadastre-manifest.sample.json`):

```json
{
  "schemaVersion": "1.0.0",
  "layerId": "coct-cadastre",
  "archive": "coct-cadastre-v2026-01-01.pmtiles",
  "sha256": "a3f5c2d8e1b4f6a7c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1",
  "bytes": 2457600,
  "featureCount": 15420,
  "counts": {
    "fetched": 15420,
    "valid": 15420,
    "rejected": 0
  },
  "source": {
    "name": "CoCT Open Data — Cadastre Parcels",
    "url": "https://data.capetown.gov.za/datasets/cadastre-parcels/2026-01-01.geojson",
    "layerId": 0,
    "retrievedAt": "2026-01-15T10:30:00Z",
    "copyrightText": "City of Cape Town Open Data",
    "licenceBasis": "CoCT Open Data Policy 27781 + SDI Act"
  },
  "attribution": "City of Cape Town Open Data",
  "minzoom": 10,
  "maxzoom": 22,
  "tileType": "mvt",
  "crs": "EPSG:4326",
  "build": {
    "tool": "tippecanoe",
    "version": "2.1.0"
  }
}
```

#### Fix 2: Sign-in error recovery (UX-001)

The sign-in error alert on `/sign-in` is a static message with no recovery affordance. Add a "Retry" button that re-attempts sign-in, and a link to `/support`.

**Files touched:** `src/pages/SignInPage.tsx`, plus any shared error-alert component it uses.

#### Fix 3: Drawer tab label truncation (UX-003)

`DrawerTabBar` (`src/components/map/drawer/DrawerTabBar.tsx`) renders tab labels with `truncate max-w-[140px]` and `whitespace-nowrap`. At 360–390px widths, "Planning & Rights" and "Valuation & Rates" truncate.

**Changes:** Change tab label `max-w-[140px]` to a responsive value: `max-w-[96px]` at mobile breakpoints (`<640px`), `max-w-[140px]` on desktop. Preserve the single-line pill aesthetic; labels may still truncate at very narrow widths below 360px. Do not remove `whitespace-nowrap` or allow wrapping.

**Files touched:** `src/components/map/drawer/DrawerTabBar.tsx`.

### Data Flow Diagram (text-based)

```
Client (MapPage)
  │
  ├─ useCadastralPmtilesSource()
  │      fetches GET /api/tiles/pmtiles/cadastre
  │                      │
  │                      v
  │              server.ts (mounted route)
  │              createCadastrePmtilesDescriptorHandler()
  │                      │
  │              ┌───────┴───────┐
  │              │ PMTILES_      │
  │              │ CADASTRE_     │
  │              │ ENABLED=true? │
  │              └───────┬───────┘
  │                      │ no
  │                      v 404
  │              client falls back to PBF tiles (/api/tiles/properties/{z}/{x}/{y}.pbf)
  │                      │ yes
  │                      v
  │              reads PMTILES_CADASTRE_MANIFEST
  │              validates + builds descriptor
  │              returns 200 JSON descriptor
  │                      │
  │                      v
  │      client mounts pmtiles:// source via maplibre protocol
  │      map renders cadastre vector tiles
  │
  ├─ Sign-in form
  │      on error → show alert
  │            [NEW] Retry button → re-attempt sign-in
  │            [NEW] Link → /support
  │
  └─ RightDetailDrawer → DrawerTabBar
         [NEW] responsive max-width on tab labels
         tab labels readable at 360px–1920px
```

### Rollback Plan

- Fix 1 (PMTiles env vars): Removing `PMTILES_CADASTRE_ENABLED=true` from `.env` restores the pre-existing 404 behavior immediately; no code revert needed.
- Fix 2 (sign-in retry): Revert `SignInPage.tsx` changes; error alert returns to static message.
- Fix 3 (drawer truncation): Revert `DrawerTabBar.tsx` changes; labels return to `max-w-[140px]` truncation.

### Verification

- `npm run lint` passes (eslint + tsc --noEmit)
- `npm run test:quality` passes
- Playwright: `/app/map` loads without 404 on `/api/tiles/pmtiles/cadastre`; layer status shows loaded
- Playwright: sign-in error alert includes a Retry button
- Playwright: drawer tab labels readable at 360px viewport

## Alternatives Considered

### Fix 1: Cadastre PMTiles layer (MAP-002)

**Alternative: Keep the cadastre layer disabled (status quo).**
- *Rejected by author:* The `wcgp-cadastre-vector` layer is already declared in `LayerPanel.tsx:529` and referenced across multiple `MapPresetSelector` presets. Leaving it broken means the UI advertises a capability that silently fails, which is worse than not offering it at all.

**Alternative: Implement dynamic PBF tile generation at `/api/tiles/:layerId/:z/:x/:y.pbf` for cadastre.**
- *Rejected by author:* That route is wrapped in `requireAuth()` and generates tiles dynamically via `geojson-vt`, which is heavier than serving a static PMTiles descriptor. It also couples cadastre rendering to authentication, whereas the PMTiles descriptor route is intentionally public read-only (D-051.5-A) with no SAS or auth header.

**Alternative: Use the per-component PMTilesLayerToggle with a caller-supplied SAS URL.**
- *Rejected by author:* `PMTilesLayerToggle` already supports an `archiveUrl` prop, but supplying a SAS URL was explicitly a user decision (deferred). The descriptor-route approach (`/api/tiles/pmtiles/cadastre`) requires no SAS and no credentials, matching the public read-only delivery model.

### Fix 2: Sign-in error recovery (UX-001)

**Alternative: Auto-retry sign-in on error.**
- *Rejected by author:* Automatic retries could hammer a failing auth service and are not user-initiated. A Retry button gives the user control over when to re-attempt.

**Alternative: Redirect to `/support` on error.**
- *Rejected by author:* Redirecting abandons the sign-in flow entirely. A Retry button keeps the user in context with an actionable next step, plus a support link as a secondary option.

### Fix 3: Drawer tab label truncation (UX-003)

**Alternative: Allow wrapping (remove `whitespace-nowrap`, enable multi-line labels).**
- *Rejected by author:* Multi-line labels change the tab bar height unpredictably on mobile and disrupt the single-line pill aesthetic. A responsive `max-width` preserves the layout while preventing truncation.

**Alternative: Reduce font size further (below `text-xs`).**
- *Rejected by author:* Reducing below `text-xs` harms readability and conflicts with the project's micro-label minimum of 11px.

**Alternative: Hide text labels, show icons only.**
- *Rejected by author:* Icon-only tabs lose category meaning and hurt accessibility; the ARIA `tablist`/`tab` roles already depend on visible text for the accessible name.

## Glossary

| Term | Definition |
|------|------------|
| PMTiles | Protocol and file format for serving vector tiles as a single `.pmtiles` archive over HTTP/HTTPS, using HTTP range requests for efficient tile retrieval. |
| `pmtiles://` | Custom URL protocol registered in `src/utils/maplibreConfig.ts` that tells MapLibre GL to fetch tiles from a PMTiles archive via HTTP range requests instead of individual tile URLs. |
| Descriptor | Small JSON document served by `GET /api/tiles/pmtiles/cadastre` that describes a PMTiles archive: archive URL, attribution, min/max zoom, feature count, SHA-256, and CRS. |
| MVT | Mapbox Vector Tile — the vector tile format used inside PMTiles archives. |
| tippecanoe | Tool used by the build pipeline to generate MBTiles/PMTiles vector tiles from GeoJSON/PostGIS sources. |
| CRS `EPSG:4326` | Coordinate reference system using WGS84 latitude/longitude (degrees), used as the interchange boundary for all CapeWise coordinates `[longitude, latitude]`. |
| SAS | Shared Access Signature — a time-limited, scoped access token for Azure Blob Storage, used for secure archive access without exposing long-lived credentials. |
| `requireAuth()` | Express middleware in `src/server/authGuard.ts` that verifies a Firebase ID token and extracts custom claims (`role`, `tenantId`, `isSuperAdmin`) before allowing access to protected routes. |
| `geojson-vt` | Library used by `/api/tiles/:layerId/:z/:x/:y.pbf` to dynamically generate vector tiles from GeoJSON on the server. |
| `wcgp-cadastre-vector` | Canonical layer ID for the Western Cape cadastre vector layer in `mapLayerRegistry.ts`. |
| D-051.5-A | Architectural decision record governing the public read-only delivery model for the cadastral PMTiles descriptor (no SAS, no auth header on the descriptor endpoint). |

## Defect Code Legend

| Code | Severity | Description | Owner |
|------|----------|-------------|-------|
| MAP-002 | Medium | Cadastre PMTiles tile endpoint returns HTTP 404; layer shows perpetual "Loading 1 layer…" | Frontend / Backend |
| UX-001 | Medium | Sign-in error alert lacks recovery affordance (no Retry button or support link) | Frontend / UX |
| UX-002 | Low | Landing page "Live Map" CTA leads to authenticated `/app/map` route | Frontend / UX |
| UX-003 | Low | Drawer tab labels may truncate at narrow viewports (360–390px) | Frontend / UI |
| D-051.5-A | — | Architectural decision: public read-only descriptor route for cadastral PMTiles (no SAS or auth header) | Architecture |

## Detailed Implementation

### Single Implementation List

All changes are scoped to the map workspace and local dev configuration. No production infrastructure changes are required.

1. **Commit a sample cadastre PMTiles manifest** for local dev so the descriptor route can return a 200 without the full build pipeline.
2. **Add PMTiles cadastre env vars to `.env`** (`PMTILES_CADASTRE_ENABLED`, `PMTILES_CADASTRE_MANIFEST`, `PMTILES_CADASTRE_PUBLIC_BASE_URL`) so the local dev server enables the route.
3. **Add a Retry button and `/support` link to the sign-in error alert** so users have an actionable recovery path on auth failure.
4. **Make DrawerTabBar tab labels responsive** so they remain readable at 360px–1920px widths without truncation.
5. **Run lint, type check, and quality tests** to confirm no regressions.
6. **Re-run Playwright baseline** on `/app/map` to confirm the cadastre 404 is resolved.

### Files to Change, Create, or Delete

| File | Action | Rationale (what and why) |
|------|--------|--------------------------|
| `scripts/tiles/build-coct-pmtiles.ts` | Read only (reference) | Reference for manifest schema; no change needed. The sample manifest in step 1 mirrors its output shape. |
| `src/data/cadastre-manifest.sample.json` | Create | Provides a valid versioned `coct-cadastre-vYYYY-MM-DD.pmtiles` manifest for local dev so `PMTILES_CADASTRE_MANIFEST` has a concrete value. Mirrors the `CadastreArchiveManifest` contract in `src/types/pmtiles.ts`. |
| `.env.example` | Modify | Adds `PMTILES_CADASTRE_ENABLED=true`, `PMTILES_CADASTRE_MANIFEST=<path to sample manifest>`, and `PMTILES_CADASTRE_PUBLIC_BASE_URL=<local-dev-manifest-url>` so the descriptor route returns 200 instead of 404 in local dev. Local-dev only; production values are operator-supplied via `.env.example`. |
| `src/pages/SignInPage.tsx` | Modify | Locate the generic `error` alert branch and add a "Retry" button (re-attempts sign-in) and a link to `/support`. |
| `src/components/map/drawer/DrawerTabBar.tsx` | Modify | Change tab label `max-w-[140px]` to a responsive value: `max-w-[96px]` at mobile breakpoints (`<640px`), `max-w-[140px]` on desktop. Preserve the single-line pill aesthetic; labels may still truncate at very narrow widths below 360px. Do not remove `whitespace-nowrap` or allow wrapping. |
| `e2e-verification/qa-map-focused.spec.ts` | Modify | Extend the focused Playwright test to assert: (a) no 404 on `/api/tiles/pmtiles/cadastre`, (b) PMTiles source mounts via `pmtiles://` protocol (not silently falling back to PBF), (c) layer status shows "loaded" not "Loading 1 layer…", (d) sign-in error alert contains a Retry button, (e) drawer tab labels readable at 360px viewport. |

### No new components or APIs required

All three fixes reuse existing infrastructure:
- The `/api/tiles/pmtiles/cadastre` route is already mounted in `server.ts`; only env vars need to be set.
- The `pmtiles://` protocol is already registered in `src/utils/maplibreConfig.ts`.
- The `useCadastralPmtilesSource` hook (`src/hooks/useCadastralPmtilesSource.ts`) already falls back to `/api/tiles/properties/{z}/{x}/{y}.pbf` when the descriptor is unavailable.
- The `DrawerTabBar` already uses ARIA `tablist`/`tab` roles; only the CSS width needs adjustment.

### Verification criteria

- `npm run lint` passes (eslint + tsc --noEmit)
- `npm run test:quality` passes
- Playwright `/app/map` loads without a 404 on `/api/tiles/pmtiles/cadastre`; PMTiles source mounts via `pmtiles://` protocol (not silently falling back to PBF); layer status shows "loaded" not "Loading 1 layer…"
- Playwright sign-in error alert includes a visible Retry button
- Playwright drawer tab labels are fully readable at 360px viewport width

**Existing Playwright baseline:** `e2e-verification/qa-map-focused.spec.ts` already asserts sign-in succeeds and `/app/map` loads, captures console errors and HTTP failures, and captures screenshots at desktop (1920×1080) and mobile (390×844) viewports. Extension points: add assertions for the cadastre PMTiles 404, Retry button visibility, and drawer tab readability.
