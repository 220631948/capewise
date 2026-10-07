# Todo — /app/map UI/UX Overlap Repair

- [x] Baseline forensic screenshot capture
- [x] DOM element bounding box and computed style extraction
- [x] Identify root causes of widget collision & stretched hitboxes
- [ ] Fix `-transurface-x-1/2` typos in MapPage.tsx and HeroSection.tsx
- [ ] Fix `SpatialDiagnosticsOverlay` conflicting left-4 / right-2 stretching
- [ ] Fix `FloatingMapFAB` bottom-6 / top-24 stretching and consolidate top-right controls
- [ ] Fix `LayerPanel` embedded duplication (remove redundant search & header)
- [ ] Fix `RecentActivityPanel` fixed bottom-6 left-80 positioning
- [ ] Fix fallback basemap from Carto light_all to Carto voyager
- [ ] Coordinate mutual collapse between TimeSeriesHUD, MapController, and FAB
- [ ] Browser test each fix across desktop, tablet, and mobile viewports
- [ ] Run Lighthouse 100/100/100/100 verification
- [ ] Update QA and repair artifacts
