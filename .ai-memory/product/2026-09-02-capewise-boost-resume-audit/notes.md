# Technical Notes — CapeWise Boost Resume

## Runtime & Server Architecture
- `server.ts` combines Express API routing (`/api/auth/*`, `/api/admin/*`, `/api/cct-cadastre/*`) with embedded Vite SSR/development middleware on port 3000.
- Database: Firestore default DB on Google Cloud project `capewise-fd-dev`.
- Spatial Invariants: EPSG:4326 `[lng, lat]` data interchange, EPSG:3857 metric projection for rendering.
- Rates Engine: City of Cape Town sliding-tier valuation formula with statutory R300,000 residential rebate deduction.

## Evidence Matrix
- Invariants Suite: 12 tests passed (`test_gis_valuation_invariants.ts`).
- Evidence & Sealing: 12 tests passed (`test_evidence_finding_preflight.ts`).
- Security & Roles: 4 flows passed (`verify-all-flows.ts`).
- Real-Browser Journey: 6 screenshots generated and verified (`run_property_journey_detailed.cjs`).
- Static Analysis: TypeScript clean compilation, ESLint 0 errors.
