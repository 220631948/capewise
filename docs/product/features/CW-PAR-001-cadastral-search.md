<!--
 * ============================================================
 * FILE: docs/product/features/CW-PAR-001-cadastral-search.md
 * PURPOSE:
 *   Technical specification for CapeWise Cadastral Parcel & Address Search
 *   Autocomplete engine with SG26 key formatting and zoning pills.
 *
 * RESPONSIBILITIES:
 *   - Document multi-source cadastre search (offline IDB, Algolia, Places).
 *   - Detail 26-character Surveyor-General (SG26) key formatting contracts.
 *   - Map OmniSearchPalette, AlgoliaFloatingSearch, and useErfSearch.
 *
 * ARCHITECTURE ROLE:
 *   Canonical product specification governing the PROPERTY and PARCEL stages
 *   in the CapeWise decision chain (PROPERTY -> PARCEL).
 *
 * KEY ELEMENTS:
 *   - Synthetic SG26 key generator (formatSyntheticSg26)
 *   - OmniSearchPalette and AlgoliaFloatingSearch UI components
 *   - Multi-source dedup and sub-100ms autocomplete engine
 *
 * DEPENDENCIES:
 *   - src/hooks/useErfSearch.ts
 *   - src/components/search/OmniSearchPalette.tsx
 *   - src/services/offlineCadastreService.ts
 *   - src/types/domain.ts
 *
 * CHANGE NOTES:
 *   - 2026-09-21: Consolidated P0-2 SG26 formatting enhancements and tests.
 *
 * AI AGENT NOTES:
 *   - Coordinates must be EPSG:4326. Reject [0,0] Null-Island.
 * ============================================================
 -->

---
id: CW-PAR-001
title: Cadastral Parcel & Address Search Autocomplete
status: COMPLETE
delivery: PRODUCTION
priority: P0
recommendation: KEEP
owner: Property Intelligence Lead
confidence: HIGH
last_verified: 2026-09-21
---

# CW-PAR-001: Cadastral Parcel & Address Search Autocomplete

## Summary

High-precision property and cadastre search engine supporting Erf numbers, street addresses, suburbs, and canonical 26-character Surveyor-General (SG26) keys with instant typeahead suggestions and direct map viewport navigation.

## User and Problem

- **Target User**: Property Analysts, Land Surveyors, Urban Planners, Property Developers.
- **Job to be Done**: Quickly locate any land parcel among 700,000+ properties across the City of Cape Town without typing full cadastral codes.
- **Current Problem**: Complex sectional titles or ambiguous street names can lead to incorrect parcel selection or slow map discovery.
- **Current Workaround**: Manually panning across MapLibre vector tiles to visually locate the site.

## Decision-Chain Alignment

Strengthens **PROPERTY** and **PARCEL** discovery: the first two links in the canonical chain `PROPERTY -> PARCEL -> ZONING -> PLANNING -> ENVIRONMENT -> ANALYSIS -> EVIDENCE -> DECISION`.

## Current Implementation

- **Entry Points**: `Cmd+K` keyboard shortcut, top-center search bar on `/app/map`.
- **Routes**: `/app/map`, `/app/dashboard`.
- **Components**: `src/components/search/OmniSearchPalette.tsx`, `src/components/map/AlgoliaFloatingSearch.tsx`, `src/components/places/PlacesAutocompleteInput.tsx`.
- **Hooks & Services**: `src/hooks/useErfSearch.ts`, `src/services/offlineCadastreService.ts`, `src/source_connectors/cctOpenDataClient.ts`.
- **Tests**: `src/services/planning/capewise-quality.regression.test.ts` (Test 33: `cadastre/search-autocomplete-sg26-and-zoning-badges`).

## Evidence

- Commit `61973e9`: `feat(search): P0-2 canonical SG26 badges + drop SR1 default`.
- Commit `867bacf`: `feat(search): add regression tests for autocomplete SG26 keys & zoning badges`.
- Test Suite: 37/37 regression tests green, verifying 26-character SG code formatting (`C016...`) and valid EPSG:4326 center coordinates.

## Current Behavior

- Type "1029" or "Retreat": suggestions appear within 150ms showing Erf number, suburb, full 26-character SG code badge with tooltip, and zoning pill (e.g. `SR1`).
- Clicking a suggestion flies the MapLibre camera to zoom 17.5 centered on the parcel, highlights the boundary polygon, and opens `RightDetailDrawer`.
- Offline fallback uses IndexedDB cadastre cache if remote ArcGIS servers are slow or disconnected.

## Requirements

- **Functional**: Instant fuzzy search across Erf, street, and suburb fields; synthetic SG26 key generation using `formatSyntheticSg26`.
- **GIS & Data**: All coordinates must be valid EPSG:4326 `[longitude, latitude]`. Null-Island `[0,0]` coordinates strictly rejected.
- **Accessibility**: Full keyboard navigation (`ArrowUp`/`ArrowDown`/`Enter`/`Escape`), `aria-expanded`, and visible focus rings.
- **Performance**: Sub-100ms response time on cached records; debounced input queries.

## Acceptance Criteria

- SG26 26-character code present on Erf hits.
- Zoning pill rendered when zoning data is available.
- No `undefined` on area-code or geocode hits.
- Full keyboard-only selection works seamlessly.
- Tenant filter enforced on every Algolia request.
