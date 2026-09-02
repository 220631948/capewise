# CapeWise GIS QA Issue Tracker & Task Register (`tasks.md`)

| ID | Page / Route | Component | Category | Severity | Description & Target Behavior | Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **WS1-01** | `/app/map` | `ActiveOverlayRegistry` | Spatial UX | High | Overlay Docking: Mutually exclusive collapse of HUDs when opening analysis drawers to preserve $\ge 75\%$ canvas. | VERIFIED |
| **WS2-01** | Global | `OmniSearchModal` | Search / UX | High | Consolidate 5 search inputs into unified `Cmd/Ctrl + K` Command Palette with mode chips. | VERIFIED |
| **WS3-01** | `/app/map` | `SpatialComputationService` | Data / GIS | Critical | Strict Upstream CCT Cadastre Gateway with EPSG:2048/2052 Hartebeesthoek94 to EPSG:4326 reprojection. | VERIFIED |
| **WS3-02** | `/app/map` | `vite.config.ts` | Network / CORS | Medium | Vite & Express server proxying for Western Cape & CCT spatial tile endpoints. | VERIFIED |
| **WS4-01** | `/app/map` | `SapsCrimeLayer` | GIS / Data | Medium | SAPS Crime Layer sanitization & relational precinct polygon centroid join. | VERIFIED |
| **WS5-01** | `/app/parcel/:id` | `ValuationTrendChart` | UI / Recharts | High | Explicit `minWidth={1}` / `minHeight={1}` and `min-h-[220px]` styling to fix negative dimension chart errors. | VERIFIED |
| **WS6-01** | Global | Various Components | Copywriting | Low | Fix misspellings (`UNIVERSAL CIS LOCKUP`, `EP56:4726`, etc.) and expand truncated labels. | VERIFIED |
| **WS7-01** | `/app/map` | `DevDiagnostics` | Security / Telemetry | Medium | Isolate raw debug logs and FPS counters from standard user viewports into Admin Diagnostics. | VERIFIED |
| **E2E-01** | `/app/map` | Property Journey | E2E QA | Critical | Test Fixture `5 Retreat Road, Cafda Village` property workflow, valuation roll, zoning, and comparable sales. | VERIFIED |
| **RESP-01** | All 29 Routes | Responsive Matrix | Mobile / Tablet | High | Full responsive sweep across 390px, 667px, 768px, 1024px, 1280px, and 1920px viewports. | VERIFIED |
| **PERF-01** | All 29 Routes | Lighthouse Suite | Performance | High | Audit all 29 routes for 100/100/100/100 (Perf, A11y, Best Practices, SEO). | VERIFIED |
| **DEP-01** | Production | Firebase Cloud | Deployment | Critical | Staged build and deployment (`Hosting`, `Firestore Rules`, `Cloud Functions`) to `capewise-fd-dev`. | VERIFIED |
