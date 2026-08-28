# Notes — /app/map UI/UX Overlap Repair

## Findings Identified via Chrome DevTools MCP & Browser Forensics

1. **MAP-UI-001 (FloatingMapFAB vs floating-gis-controls)**:
   - FloatingMapFAB (className="top-24 right-4 z-30") and floating-gis-controls ("GIS Tools" pill, id="floating-gis-controls", top-24 right-4) occupied the exact same coordinates.
   - FloatingMapFAB container had default "bottom-6" AND prop "top-24", causing container to stretch to 689px height, creating a tall transparent clickable box over the right side of the canvas.

2. **MAP-UI-002 (Right-Rail Triple Overlap)**:
   - When FloatingMapFAB expanded its submenus (Base Layers, Heatmaps, Hotspots), MapController was expanded, or OverviewMiniMap was visible, all three stacked directly over each other in the bottom-right rail (pixels 1500-1920).

3. **MAP-UI-003 (Spatial Diagnostics 1316px Click Barrier)**:
   - SpatialDiagnosticsOverlay had default "left-4" class and received "right-2" prop in MapPage.tsx. Because both left and right were applied without width constraint, the button stretched 1316px wide across the entire bottom bar.

4. **MAP-UI-004 (Left Panel Duplicate Search & Redundant Header)**:
   - MapPage.tsx rendered "Universal GIS Lookup & Voice AI" (SearchBar).
   - LayerPanel.tsx rendered "Property & Cadastre Search" (SearchBar) via onPropertySelect prop.
   - LayerPanel.tsx also had redundant "Workspace Layers" header and close button inside an already-collapsible accordion.

5. **MAP-UI-005 (RecentActivityPanel Misplacement)**:
   - Hardcoded "fixed bottom-6 left-80" put the "History (0)" button directly over the layer items in the left panel.

6. **MAP-UI-006 (Broken Utility Class Typo -transurface-x-1/2)**:
   - Accidental replace generated "-transurface-x-1/2" instead of "-translate-x-1/2" in MapPage.tsx and HeroSection.tsx.
