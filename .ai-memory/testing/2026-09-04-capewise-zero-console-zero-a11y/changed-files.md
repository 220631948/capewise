# Changed Files

| File | Workstream | Change Summary |
|------|-----------|----------------|
| src/components/map/SiteAssemblyStudio.tsx | A | Replaced alert() with useToast; added useToast import |
| src/components/ui/Button.tsx | E | Added aria-busy={loading||undefined} |
| src/components/ui/progress.tsx | E | Added role=progressbar + aria-valuenow/min/max |
| src/components/ui/PermissionToggle.tsx | E | Added role=switch + aria-checked + aria-label |
| src/App.tsx | E | Wrapped return in MotionConfig reducedMotion="user" |
| index.html | E/Perf | Made Google Fonts non-blocking via media=print+onload |
| server.ts | Fallback | Graceful fallback on /api/spatial-analyze and /api/gemini when GEMINI_API_KEY missing |
| src/components/charts/PriceForecastChart.tsx | Perf | initialDimension on ResponsiveContainer, explicit ticks on XAxis, renamed gradient ID |
| src/components/charts/ValuationTrendChart.tsx | Perf | initialDimension on ResponsiveContainer, explicit ticks on XAxis, renamed gradient ID |
| src/components/forecast/PriceForecastChart.tsx | Perf | isMounted hydration guard, initialDimension on ResponsiveContainer |
| src/components/map/RightDetailDrawer.tsx | Perf | Memoized valuationResult, stabilized planningRestrictions/transactions with EMPTY_ARRAY |
| src/components/map/SourceManager.tsx | Perf | Filter inactive sources/layers to prevent MapLibre source registration storm |
| src/contexts/useLayerPreferences.ts | Perf | Memoize updatePreferences with useCallback and functional setPreferences updater |
| src/hooks/useErfSearch.ts | Seam | Enhanced searchSuggestions fallback mapping for cadastre store |
| src/pages/app/MapPage.tsx | Perf | Memoized sourceManagerSources and sourceManagerActiveLayers |
| scripts/verify_zero_console_errors.cjs | QA | E2E browser verification script for headless Chrome testing |
