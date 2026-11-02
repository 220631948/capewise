# CapeWise Remediation Backlog & Quality Issue Register

**Generated:** 2026-11-02  
**Governing Standard:** Section 11 & 12 QA Protocol  
**Severity Key:**
- **P0:** Security, tenant leak, data corruption, total crash
- **P1:** Major functional regression, critical a11y blocker, severe perf stall
- **P2:** Meaningful UX friction, rate limit fallback, non-fatal rendering delay
- **P3:** Visual polish, cosmetic alignment, minor documentation drift

---

## 1. Active Issues Under Remediation

| Issue ID | Severity | Status | Scope / Component | Finding Summary | Proposed Remediation |
|---|---|---|---|---|---|
| **ISSUE-QA-001** | **P2** | **In Progress** | `e2e-verification/helpers/auth.ts` | Repeated UI sign-in in standard user tests causes intermittent Firebase Auth rate-limiting timeout (30s) during rapid sequential test execution. | Refactor test runner to reuse authenticated browser context storage state (`storageState`) across route checks instead of re-submitting email/password on each URL. |
| **ISSUE-QA-002** | **P2** | **Verified (Pass)** | `src/components/map/PropertySpatialContextCard.tsx` | External spatial providers (Google Solar 503 missing key, Google Places 403) fall back to client Overpass query which failed with browser CORS. | Verified ADR-QA-002: Authenticated Bearer token attached to `/api/context/property-dossier` allowing server-side proxying with LRU caching. |
| **ISSUE-QA-003** | **P2** | **Verified (Pass)** | `src/hooks/useVectorLayer.ts` | Raw array responses in vector layer loader caused `merged.features.length` crash. | Verified: Hardened FeatureCollection parser and `featureCount` accessor. |
| **ISSUE-QA-004** | **P2** | **Verified (Pass)** | `public/maplibre-gl-worker.mjs` | Mismatched v6.9.0 worker threw deserialization errors against v6.15.0 MapLibre runtime. | Verified: Replaced with v6.15.0 worker build and deployed to Firebase Hosting. |
| **ISSUE-QA-005** | **P2** | **Triaged** | `src/pages/app/MapPage.tsx` | WebGL canvas mount latency under software rendering (`--disable-gpu`) takes up to 6–8s on cold load. | Implement ADR-QA-001: Hybrid memory retention with paused render loop across adjacent studios. |
