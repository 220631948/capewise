<!--
FILE: docs/designs/suburb-comparison-dashboard.md
PURPOSE: Specification for the Suburb Comparison Dashboard feature (EXP-01).
LAST-VERIFIED: 2026-11-11
CHANGE NOTES:
  - 2026-11-11: Shipped behaviour — public /suburbs route, value-density rename,
    choropleth via static artifact (npm run data:suburbs), terms-modal gate,
    lastUpdated/stale freshness reporting.
  - 2026-11-10: Initial creation per EXP-01 Suburb Development Headroom
-->

# Suburb Comparison Dashboard — Design Specification (EXP-01)

## 1. Overview

The Suburb Comparison Dashboard provides a public, unauthenticated view of City of Cape Town municipal valuation data at the suburb level. Users can compare suburbs by median valuation, indicative value density, property count, and value change (GV2022 → GV2025).

Two routes serve the same page:
- **`/suburbs`** — public, SEO/lead-gen, wrapped in `PublicLayout`, with nav + footer links.
- **`/app/suburbs`** — authenticated, wrapped in `AppLayout`, alongside the guest-capable `map` route.

A single `SuburbIndexPage` serves both; it is layout-aware via `useLocation` pathname (an `/app` prefix renders workspace chrome).

**Data Source:** CoCT Open Data Portal — `Valuations_Suburbs_for_2022_and_2025` FeatureServer (GV2022 General Valuation Roll).

**Key Principle:** Data provenance is explicit. Every metric carries a provenance badge. Users must accept the terms of use before accessing the dashboard.

---

## 2. User Flow

1. **Entry** → Navigate to `/suburbs` (public) or `/app/suburbs` (authenticated).
2. **Terms of Use** → `SuburbTermsOfUseModal` explains data source, limitations, and CoCT Terms of Use. User must accept to proceed.
3. **Dashboard** → Sortable, searchable table of suburbs with:
   - Median Value (ZAR) — from GV2022_VAL
   - Indicative value density — `median value ÷ median land extent` (ZAR/m²). Tooltip states it is a **ratio of medians, not a median of per-parcel rates**.
   - Properties on Record — NUM_RES_PROP
   - Value Change (%) — `(GV2025_VAL − GV2022_VAL) / GV2022_VAL × 100`, signed and coloured.
4. **Map Integration** → Choropleth layer on MapPage, opt-in via `?layer=suburbs` plus a "Suburb values" toggle in `MapToolsZone`, coloured by `medianValueZar`.

---

## 3. UI Components

| Component | File | Purpose |
|-----------|------|---------|
| `SuburbIndexPage` | `src/pages/app/SuburbIndexPage.tsx` | Route-level page, data fetching, state management, layout-aware |
| `SuburbTable` | `src/components/suburb/SuburbTable.tsx` | Sortable, searchable table with loading/error/empty/stale states |
| `SuburbRow` | `src/components/suburb/SuburbRow.tsx` | Individual suburb row with provenance badges |
| `SuburbTermsOfUseModal` | `src/components/suburb/SuburbTermsOfUseModal.tsx` | Terms-of-use acceptance gate on first visit |
| `SuburbChoroplethLayer` | `src/components/suburb/SuburbChoroplethLayer.tsx` | Choropleth layer coloured by metric |
| `SuburbScanLayer` | `src/components/map/SuburbScanLayer.tsx` | Existing valuation-anomaly overlay (unchanged) |

---

## 4. API Contract

**Endpoint:** `GET /api/suburbs`

**Query Parameters:**
- `search` (string) — suburb name filter
- `sort` (string) — `suburb` | `medianValueZar` | `zarPerSqm` | `propertyCount` | `valueChangePct`
- `dir` (string) — `asc` | `desc`
- `page` (integer) — 1-based page number
- `pageSize` (integer) — items per page (max 100)

**Response:**
```json
{
  "suburbs": [
    {
      "suburb": "Camps Bay",
      "medianValueZar": 15000000,
      "zarPerSqm": 18192,
      "propertyCount": 50,
      "valueChangePct": 36.4,
      "provenanceBadge": "CCT Open Data Portal — municipal valuation roll GV2025",
      "centroid": [18.380, -33.955]
    }
  ],
  "total": 659,
  "page": 1,
  "pageSize": 20,
  "totalPages": 33,
  "lastUpdated": "2026-11-11T09:00:00.000Z",
  "stale": false,
  "source": "City of Cape Town Open Data Portal — Valuations_Suburbs_for_2022_and_2025 (GV2025)"
}
```

`lastUpdated` is the snapshot fetch timestamp; `stale` is `true` when an expired cache is served because the upstream is unavailable.

**Choropleth Endpoint:** `GET /api/suburbs/choropleth`

Returns the committed polygon artifact (`public/data/suburb-choropleth.geojson`, EPSG:4326) joined to suburb stats, with `matched` / `unmatched` counts and `lastUpdated`. Generated at build time via `npm run data:suburbs`. Returns `503 CHOROPLETH_UNAVAILABLE` when the artifact is missing from the build.

**Error Responses:**
- `502 UPSTREAM_UNAVAILABLE` — CoCT API unreachable or error, no cache
- `504 UPSTREAM_TIMEOUT` — CoCT API timed out (8 s), no cache
- `503 CHOROPLETH_UNAVAILABLE` — polygon artifact missing from the build

---

## 5. Data Provenance & Disclaimers

**Mandatory Disclaimer** (rendered in terms-of-use modal):
> "All median values and indicative value density are derived from the City of Cape Town General Valuation 2025 (GV2025) roll. Indicative value density is a ratio of medians (median value ÷ median land extent), not a median of per-parcel rates. Property counts are factual. Data is supplied without any remuneration, accuracy disclaimed, and use is strictly at your own risk per CoCT Open Data Terms of Use. No commercial redistribution permitted."

**Per-Row Provenance Badges:**
- Median Value & Value Density: "Provenance — official GV2025 municipal valuation"
- Property Count: "Factual — parcel count from GV2025 roll"
- Value Change: "Computed — GV2022 to GV2025 rolls"
- Freshness: `lastUpdated` timestamp; `stale` flag when cache is expired

---

## 6. Accessibility (WCAG AA)

- Terms modal: role="dialog", aria-modal, focus trap, visible focus ring
- Table headers: native `<button>` with `aria-sort`, keyboard operable (Enter/Space)
- Search input: label-in-name, debounced ≥300ms
- Colour contrast: design tokens only (surface-*, primary-*, state-*, focus-ring)
- Touch targets: min 44px
- Choropleth toggle: `aria-pressed` on "Suburb values" button

---

## 7. Performance

- Server-side pagination, search, sort (max 100 rows/page)
- Upstream fetch timeout: 8 s (AbortController)
- Stats cache: 10 min TTL with stale-serve
- Skeleton loaders matching final dimensions (CLS prevention)
- Choropleth artifact served from memory cache after build-time generation
- No client-side heavy computation

---

## 8. Acceptance Criteria

| ID | Criterion |
|----|-----------|
| AC-01 | `/suburbs` loads public layout; `/app/suburbs` loads app layout; same page component |
| AC-02 | Terms-of-use modal gates first visit |
| AC-03 | Table displays all suburbs with 4 metric columns |
| AC-04 | Sorting works on all 5 sortable fields (keyboard + mouse), nulls last |
| AC-05 | Search filters by suburb name (debounced ≥300ms), request-race guarded |
| AC-06 | Empty, loading, error, stale states displayed correctly |
| AC-07 | Provenance badges visible on every metric |
| AC-08 | Upstream timeout returns 504, upstream error returns 502, missing artifact returns 503 |
| AC-09 | `lastUpdated` stamp exposed; `stale` flag when cache expired |
| AC-10 | No hardcoded colours — only design tokens |
| AC-11 | WCAG AA contrast verified on all interactive elements |
| AC-12 | Choropleth opt-in via `?layer=suburbs` + MapToolsZone toggle |

---

## 9. Related Files

- `src/pages/app/SuburbIndexPage.tsx`
- `src/components/suburb/SuburbTable.tsx`
- `src/components/suburb/SuburbRow.tsx`
- `src/components/suburb/SuburbTermsOfUseModal.tsx`
- `src/components/suburb/SuburbChoroplethLayer.tsx`
- `src/components/map/SuburbScanLayer.tsx`
- `src/pages/app/map/MapToolsZone.tsx`
- `src/pages/app/MapPage.tsx` (`?layer=suburbs` wiring)
- `src/server/routes/suburbRoutes.ts` (`/api/suburbs`, `/api/suburbs/choropleth`)
- `src/services/suburbValuationService.ts`
- `src/types/suburb.ts`
- `scripts/data/generate-suburb-choropleth.mjs` (`npm run data:suburbs`)
- `server.ts` (route registration)
- `src/App.tsx`, `src/layouts/PublicLayout.tsx` (routes + nav/footer links)

---

## 10. Deferred / Out of Scope

- LayerPanel / MapLegend registration for the choropleth
- Metric selector in map UI (fixed `medianValueZar`)
- Suburb detail drill-down page
- Export to CSV/PDF
- Comparison mode (select multiple suburbs)
- Historical trend charts per suburb
