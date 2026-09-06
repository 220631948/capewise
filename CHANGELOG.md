# Changelog

All notable changes to this project will be documented in this file.

## [2.2.0] - August 2026
### Added
- Integrated **Property Media & Photos Carousel** component into `FeaturePopup` featuring multi-angle Street View POVs (Front, East, South, West) and metadata architectural previews with expand/fullscreen controls.
- Implemented **Smart Map Bounds Collision Avoidance** in `FeaturePopup` using auto-calculated dynamic anchor positioning so parcel summary popovers remain seamlessly within map canvas boundaries near edges.
- Added **Automated PDF Property Report Generator** (`generatePropertyPDFReport`) enabling one-click download of formatted valuation, zoning, and municipal data directly from property popovers.
- Integrated full interactive **Google Street View Modal** inside `FeaturePopup` and property inspection views with direction controls (0° N, 90° E, 180° S, 270° W) and pitch angle controls (-10°, 0°, +20°).
- Introduced 3D Spatial Orientation **MapCompass HUD** overlay displaying real-time map bearing/pitch with single-click Reset-North capability.
- Added direct **Reset North** button on `MapController` spatial toolbar.
- Deployed hardened **Firestore Security Rules** (`firestore.rules`) enabling permission-scoped read/write access for `userPreferences`, `saved_projects`, `watchlist`, and `custom_imported_layers`.

### Changed
- Standardized `safeFirestore` error boundary handling for Firestore permissions exceptions to present non-disruptive feedback.
- Cleaned up obsolete documentation files and consolidated system specifications into `README.md`, `ARCHITECTURE.md`, `AGENTS.md`, and `GEMINI.md`.

## [2.3.0] - September 2026
### Added
- **Agent Core (POC 6)** — deterministic rule-based spatial NL-query engine under `src/agent-core/` (no framework, injected deps), driving `POST /api/agent/run` and `scripts/poc6-demo.ts` with evidence-tiered answers, step traces, and budget enforcement.
- **Phase 2 OSM tools** — `osm_query` (Overpass QL) and `osm_geocoder` (Nominatim) registered in the agent-core tool registry; OSM egress hosts added to the `/api/proxy` allowlist.

### Changed
- Consolidated session/agent docs: `.omg/state/*.md` and 11 root markdown files merged into `docs/` (agent, architecture, decisions, gis, qa, operations, product, research, ui-ux, azure-storage); 5 stale root docs removed; moved-doc cross-references updated.

## [2.1.0] - June 2026
### Added
- Integrated **Centralized API Error Interceptor** logging network failures asynchronously into Firestore `/diagnostics`.
- Developed **Startup Environment Validation Banner** in `main.tsx` checking for critical Google Maps API configurations on boot.
- Added **Dynamic Service Health Status Indicator badge** in `AppLayout` tracking and polling Firebase, ArcGIS portals, and EGIS.
- Overrode **Service Worker API Cache** under `proxy-search-cache-v1` supporting offline search retrievals and exponential retry loops.

### Changed
- Migrated legacy `enableIndexedDbPersistence()` call inside `firebase.ts` to modern, multi-tab `persistentLocalCache` configuration.
- Configured dynamic fallback state inside `firebase.ts` to swap to `memoryLocalCache()` when embedded inside constrained iframe nodes.
- Refactored server proxy routing `/api/proxy` in `server.ts` to execute automated exponential retries for City of Cape Town 503 Service Unavailable occurrences.
- Upgraded the documentation files (`README.md`, `ARCHITECTURE.md`, and `HANDOFF_REPORT.md`) adding system architecture diagrams, Mermaid charts, and credential rotation runbooks.

## [1.0.0] - 2026-06-09
### Added
- Firebase Firestore Offline Persistence support in `src/lib/firebase.ts`.
- Exponential backoff retry logic for critical Firestore document fetches.
- Framer Motion for premium UI transitions.
- Automatic auth failure handling on the sign-in page.

### Changed
- Refactored `FeaturePopup` and various charts to include explicit dimensions (`width`, `height`) for Recharts containers to prevent layout warnings.
- Updated Google Maps API deprecations (`defaultUIHidden` instead of `defaultUIDisabled`).
- Standardized React keys in list renderings across the application to fix duplicate key warnings.
- Optimized and modernized `README.md`, `ARCHITECTURE.md`, and `HANDOFF_REPORT.md` for better developer onboarding.

### Fixed
- Fixed unhandled exceptions in `mapsDiagnostics.ts`.
- Resolved unused import warnings in `AnalyticsPage.tsx` and `OnboardingModal.tsx`.
- Improved image source authenticity in `[OnboardingModal.tsx](src/components/layout/OnboardingModal.tsx)`.
