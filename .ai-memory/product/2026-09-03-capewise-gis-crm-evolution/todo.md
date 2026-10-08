# To-Do List — CapeWise GIS + CRM Evolution

- [ ] 1. Inspect `src/components/deals/AddDealDialog.tsx` to ensure it can receive initial parcel data (erf, address, valuation, extent, zoning) and create deals cleanly.
- [ ] 2. Inspect and update `src/components/map/RightDetailDrawer.tsx` to include an "Add to Deals Pipeline" button and current deal status chip.
- [ ] 3. Inspect and update `src/components/map/CadastreDataTableModal.tsx` to support creating deals directly from selected rows, plus verify CSV/GeoJSON export actions.
- [ ] 4. Inspect `src/components/map/ArcGisSpatialGeoprocessingHUD.tsx` to ensure `capewise:create-deal` events are handled reliably.
- [ ] 5. Inspect `src/pages/app/DealsPage.tsx` and `src/components/deals/kanban/KanbanBoard.tsx` to ensure smooth drag-and-drop across all 10 stages with clear valuation score cards and DEMO labeling for fallback fixtures.
- [ ] 6. Inspect `src/components/landing/FeatureCards.tsx` and `src/components/landing/LandingMiniMap.tsx` to ensure GIS workflows, CRM pipeline, and keyless basemaps are prominently and accurately presented.
- [ ] 7. Run `npm run lint` and `npm run build` to verify clean compilation with 0 errors.
- [ ] 8. Launch dev server and run automated Playwright MCP browser testing across all critical journeys.
