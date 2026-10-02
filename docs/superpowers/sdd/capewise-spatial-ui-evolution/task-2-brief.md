# SDD Task 2 Brief: Floating Control Consolidation & Canvas De-Cluttering

## TASK
Consolidate floating controls, eliminate canvas clutter, relocate intrusive schema banners, and ensure the MapLibre canvas owns visual attention in `MapPage.tsx`, `ActiveVectorLayer.tsx`, `DrawToolbar.tsx`, and `MapLegend.tsx`.

## PURPOSE
Resolve the severe floating widget overload captured in Screenshot 2 (at least 8 overlapping floating widgets blocking the selected parcel in the center) and Screenshots 3-4 (the intrusive `Schema Missing: municipality` amber banner plastered at `top-20 left-1/2`).

## USER VALUE
The map canvas becomes clean, readable, and dominant. Users can inspect parcels without their view being occluded by giant popup modals, multiple disconnected toolbars, and persistent schema error banners.

## SCOPE
1. **Remove Intrusive Center Schema Warning**:
   - In `src/components/map/ActiveVectorLayer.tsx`, remove the `absolute top-20 left-1/2 -translate-x-1/2` amber warning banner.
   - Dispatch or surface schema validation status via layer metadata or a compact diagnostic indicator so the user is informed without covering the map canvas.
2. **Consolidate Top Spatial Tool Modes**:
   - In `src/pages/app/MapPage.tsx` and `src/components/map/DrawToolbar.tsx`, consolidate the disjointed floating pills ("Multi", "Draw", "Buffer", "Measure", "Buffer Tools") into a unified, docked top canvas toolbar (`SelectionToolbar` / `DrawToolbar`) with clear active states and mutual exclusion.
3. **Dock Selected Parcel Inspection**:
   - Stop rendering the large floating center modal card (`ERF 2045 — Cape Town Metro` with 6 action buttons) directly over the selected parcel.
   - When a parcel is selected, the primary inspection interface is the Right Detail Drawer (`RightDetailDrawer`), keeping the parcel on the map completely visible and unobscured.
4. **Consolidate Bottom-Left Status & Legend HUD**:
   - Unify the floating status pills (EPSG:4326, lat/lng coordinates, zoom level) and the floating `MapLegend` window into a clean, collapsible bottom HUD bar with a toggle for the legend drawer.
5. **Relocate Satellite Disclaimer & Google Traffic**:
   - Dock the Google satellite disclaimer and live traffic badge to the perimeter (e.g. bottom right or integrated into the top bar) instead of floating in the center of the canvas.

## OUT OF SCOPE
- Re-architecting the backend or altering Turf.js buffer computation logic.
- Rewriting `RightDetailDrawer` internal analytical tabs (handled in Task 3 & 4).

## FILES / MODULES
- `src/components/map/ActiveVectorLayer.tsx`
- `src/pages/app/MapPage.tsx`
- `src/components/map/DrawToolbar.tsx`
- `src/components/map/MapLegend.tsx`

## ACCEPTANCE CRITERIA
1. Center map canvas is completely free from floating modal cards and schema warning banners upon parcel selection.
2. All spatial tools (Select, Draw, Buffer, Measure) are integrated into a single top toolbar with consistent styling, tooltips, and 44px touch targets.
3. Bottom HUD neatly displays EPSG:4326 CRS, coordinates, zoom level, and a toggle for the compact legend.
4. Mandatory FILE: documentation headers conform to AGENTS.md §10.
5. `npx tsc --noEmit` and `npx eslint --quiet` pass with 0 errors.

## TEST REQUIREMENTS
- Typecheck: `npx tsc --noEmit`
- Lint: `npx eslint --quiet "src/components/map/ActiveVectorLayer.tsx" "src/pages/app/MapPage.tsx" "src/components/map/DrawToolbar.tsx" "src/components/map/MapLegend.tsx"`
