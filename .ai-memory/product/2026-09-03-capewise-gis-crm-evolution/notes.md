# Notes & Architecture Map

## Spatial Seam & State
- MapLibre GL is powered by `react-map-gl/maplibre`.
- Selection state is managed via `useSpatialSelection` hook and visualized via `SelectionHighlightLayers`.
- Buffer operations utilize Turf.js geodesic circle generation (64 steps) via `useParametricBuffer` and `ParametricBufferLayers`.
- Spatial intersections are computed using `spatialAnalysisBus` (Turf booleanIntersects / booleanPointInPolygon) against loaded vector features.
- Cadastre table is hosted in `CadastreDataTableModal` and uses `useCadastreFilters`.
- Deal storage is persisted in Firestore via `useDeals` under tenant isolation (`tenantId`).
- Design tokens conform to Tailwind v4 in `src/index.css` (`surface-*`, `primary-*`, `state-*`).
