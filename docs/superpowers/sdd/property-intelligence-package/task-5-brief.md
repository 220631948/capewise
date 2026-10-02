# Task 5 Brief — Search Result Preview Cards

## TASK
Enhance OmniSearch dropdown results with inline preview cards showing property
intelligence data (area, zoning, confidence badge) before selection.

## PURPOSE
Users currently see plain text results in the search dropdown. Adding key property
metrics inline reduces the number of clicks needed to find the right property and
provides confidence signals before navigation.

## USER VALUE
Analysts can pre-assess properties directly from search results, reducing wasted
clicks on wrong parcels and accelerating the search-to-insight workflow.

## SCOPE
1. In `src/components/search/OmniSearchPalette.tsx`:
   - Enhance the result rendering for parcel/erf results to show:
     a) Erf number + suburb (existing)
     b) Area (m²) — from the offline cadastre record
     c) Zoning badge (color-coded by zone category: Residential green, Commercial
        blue, Industrial amber, Mixed-use purple)
     d) Mini confidence indicator (VERIFIED dot if from cadastre, ESTIMATED if synthetic)
   - Keep the existing result layout compact — add a second line below each result
     with the preview data in a small text row
   - Only show preview data for parcel results (not layer toggles or AI queries)
2. The preview data comes from the already-loaded offline cadastre hit or Algolia
   hit — no new API calls

## OUT OF SCOPE
- Thumbnail images
- Map preview in dropdown
- Valuation data in search results (privacy concern for public-facing dropdown)

## FILES / MODULES
- MODIFY: `src/components/search/OmniSearchPalette.tsx` (result rendering section)

## INTERFACES
- Consumes: existing result objects (Algolia hits, offline cadastre records)
- Consumes: `ConfidenceBadge` from `@/components/ui/ConfidenceBadge` (small size variant)
- Consumes: `DataConfidenceTier` from `@/types/confidence`

## DEPENDENCIES
- Task 1 (ConfidenceBadge component)
- Existing search infrastructure (Algolia, offlineCadastreService)

## ACCEPTANCE CRITERIA
1. Parcel search results show area, zoning badge, and confidence dot
2. Preview data appears on a compact second line
3. Non-parcel results (layers, AI) are unchanged
4. No new API calls or network requests
5. Keyboard navigation still works (focus, enter, escape)
6. `npx tsc --noEmit` passes
7. `npx eslint --quiet "src/"` passes

## TEST REQUIREMENTS
- TypeScript compilation
- Manual verification of search result rendering

## SECURITY REQUIREMENTS
- No valuation data exposed in search dropdown (could be visible to unauthenticated)
- No PII exposure

## GIS REQUIREMENTS
- Area in m² with proper formatting

## ACCESSIBILITY REQUIREMENTS
- Preview text readable by screen reader
- Zoning badge has aria-label
- No change to keyboard navigation behavior

## PERFORMANCE REQUIREMENTS
- Zero new network requests
- Preview data sourced from existing search result objects
- No rendering delay

## EVIDENCE REQUIREMENTS
- `npx tsc --noEmit` exit 0
- `npx eslint --quiet "src/"` exit 0

## STOP CONDITIONS
- Do not add map preview to dropdown
- Do not add valuation data to search results
- Do not modify the search logic itself (Algolia/Google/offline)
- Do not create new hooks
