# Changed Files: Track B Valuation Anomaly & Appeal Engine

| File | Status | Description |
| :--- | :--- | :--- |
| `src/types/valuationAppeal.ts` | Created | Domain contracts for rolls (GV2022 vs GV2025), anomaly analysis, and MPRA Form A/B packets |
| `src/services/valuationAppealService.ts` | Created | Domain service computing statutory rates, anomaly severity, and handling PDF downloads |
| `server.ts` | Modified | Added /api/valuation/anomaly-scan and /api/valuation/appeal/generate-packet (pdf-lib synthesis) |
| `src/components/valuation/ValuationAppealStudioDrawer.tsx` | Created | Floating, dockable studio drawer with Anomaly Radar, Grounds & Evidence, and Packet Generator |
| `src/components/map/ContextualSpatialActionBar.tsx` | Modified | Added Valuation Appeal 1-click trigger button |
| `src/components/map/RightDetailDrawer.tsx` | Modified | Added Valuation Anomaly & MPRA Appeal Studio CTA card in Market & Valuation section |
| `src/pages/app/MapPage.tsx` | Modified | Mounted ValuationAppealStudioDrawer with custom event listener |
