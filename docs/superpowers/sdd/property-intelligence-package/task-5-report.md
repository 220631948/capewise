# Task 5 Report: Search Result Preview Cards in OmniSearch

**STATUS**: Complete

**COMMIT**: `66547f8` (`feat(search): property preview cards with area and confidence badges in OmniSearch (Task 5)`)

## Test & Verification Summary
- `npx tsc --noEmit`: PASS (exit code 0, 0 errors)
- `npx eslint --quiet src/components/search/OmniSearchPalette.tsx`: PASS (exit code 0, 0 errors)
- Area in m² display: PASS (extracts from `extentSqm || areaSqm || extentM2 || properties.SHAPE_Area || properties.OFC_AREA || properties['SHAPE.STArea()']` and formats with `.toLocaleString() m²`)
- Confidence badge display: PASS (renders `ConfidenceBadge` with `DataConfidenceTier.VERIFIED` for cadastre records and `DataConfidenceTier.ESTIMATED` for Google Places / synthetic keys)
- Non-parcel results isolation: PASS (layers, AI prompts, and recent searches remain untouched)
- Keyboard navigation: PASS (`selectedIndex === idx`, ArrowUp/ArrowDown, Enter, and mouse-hover synchronization verified)

---

## Implementation Details

### 1. Extent / Area in m² Extraction & Formatting
- Added `extractAreaSqm` helper resolving parcel area across diverse backend and client schemas:
  - `hit.extentSqm`
  - `hit.areaSqm`
  - `hit.extentM2`
  - `hit.properties?.SHAPE_Area`
  - `hit.properties?.OFC_AREA`
  - `hit.properties?.['SHAPE.STArea()']`
  - `hit.properties?.extentSqm`
  - `hit.properties?.areaSqm`
  - `hit.properties?.extentM2`
- Formatted with `Math.round(num).toLocaleString() m²` (e.g. `495 m²`, `1,240 m²`).
- Displayed on the second line alongside formatted address in a dedicated, monospace pill (`text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded bg-surface-100 dark:bg-surface-800/80 text-surface-600 dark:text-surface-300 border border-surface-200 dark:border-surface-700 shrink-0`).

### 2. Data Confidence Tiering (`ConfidenceBadge`)
- Integrated `DataConfidenceTier` from `@/types/confidence` and `ConfidenceBadge` from `@/components/ui/ConfidenceBadge`.
- Implemented `extractConfidenceTier` helper:
  - `DataConfidenceTier.VERIFIED` if `hit._isInstantCadastre || hit.isOffline || hit.provenance === 'offline_cadastre' || hit.properties?.isOfflineCadastre || hit.sg26Code`.
  - `DataConfidenceTier.ESTIMATED` if `hit._isGooglePlace || hit.id?.startsWith?.('area-code-')` or synthetic fallback.
- Rendered `<ConfidenceBadge tier={confidenceTier} size="sm" source={hit._isGooglePlace ? 'Google Places' : 'CoCT Cadastre'} className="shrink-0" />`.

### 3. Clear Two-Line Visual Hierarchy
- **Top Row**:
  1. Erf number / Name with Surveyor-General key title tooltip (`Erf 1029` / `Parcel ...`)
  2. Instant badge (`⚡ Instant`) for 0ms IndexedDB cadastre matches or Google Place badge (`Google`)
  3. Zoning pill (`extractZoningBadge`) with accessible `aria-label={`Zoning: ${zoningBadge.code}`}`
  4. Confidence badge (`<ConfidenceBadge ... />`)
  5. Suburb pill (`hit.suburb || hit.allotmentArea || hit.properties?.Town_name`)
  6. Low-lying flood hazard indicator (`🌊 Low-Lying`)
- **Bottom Row**:
  1. Formatted address (`hit.formattedAddress || hit.address?.street || ...`) with clean ellipsis truncation
  2. Cadastral extent / area pill (`### m²`) with `shrink-0`
- **Right Column**:
  1. Last municipal valuation in R #.#M (if present on record)
  2. Directional navigation arrow (`ArrowRight`) with hover translation

### 4. Zero New Network Requests & Data Normalization
- Enriched local mapper pipelines so that parcel extent is passed transparently from already-loaded records:
  - `instantCadastreResults`: mapped `extentSqm: h.extentM2, areaSqm: h.extentM2`
  - `CADASTRE_PARCELS_STORE` mapping: mapped `extentM2`, `extentSqm`, `areaSqm`
  - `erfHitsNormalized`: mapped `extentSqm`, `areaSqm`
  - `handleSelectHit`: enriched fallback to include `hit.extentM2 || hit.properties?.SHAPE_Area`
- Zero new network queries or API calls introduced.

### 5. Keyboard Navigation & Synchronization
- Maintained `selectedIndex === idx` styling (`bg-primary-50/70 dark:bg-primary-950/30 border-primary-300 dark:border-primary-800`).
- Preserved ArrowUp, ArrowDown, and Enter key handlers on `inputRef`.
- Added `onMouseEnter={() => setSelectedIndex(idx)}` to synchronize mouse hover position with keyboard selection pointer.
- Added `filterMode` dependency to index reset effect to ensure switching between filter chips resets selection to 0.

### 6. Truthful Header Documentation
- Updated §10 FILE header in `src/components/search/OmniSearchPalette.tsx` with detailed CHANGE NOTES documenting the property preview card upgrade, area pill, confidence badge, and two-line layout.

---

## Changed Files
- `src/components/search/OmniSearchPalette.tsx` (MODIFIED, committed in `66547f8`)
- `.superpowers/sdd/property-intelligence-package/task-5-report.md` (CREATED)
