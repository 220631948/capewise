<!--
FILE: docs/qa/REMEDIATION_BACKLOG.md
PURPOSE: QA audit, test report, or quality-evidence document.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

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

---

## 2. Findings from the 2026-11-03 route-integrity probe

Full evidence and reproduction steps: [FINDINGS.md](FINDINGS.md). Workflow states: `Discovered → Reproduced → Triaged → Planned → Approved → Implementing → Testing → Verified → Closed` (plus `Blocked`, `Deferred`, `Rejected`).

| Task ID | Finding | Priority | State | Owner | Affected files | Approach | Risk | Required tests | Approval |
|---|---|---|---|---|---|---|---|---|---|
| **QA-T-001** | QA-F-001 | **P1** | **Verified & Deployed** | Frontend + GIS domain | `src/source_connectors/cctOpenDataClient.ts`, `src/pages/app/ParcelDetailPage.tsx` | Provenance-driven badge + banner, plus `allowFallback:false` on the detail-page path. | Low — presentation + one option | `route-integrity-probe` asserts no `LIVE RECORD` and no fabricated `ERF <n>` (live PASS 7/7) | **Approved & Deployed 2026-11-03** |
| **QA-T-002** | QA-F-002 | P2 | **Verified & Deployed** | Frontend | `src/components/layout/CollapsibleSidebar.tsx:177,188`, `src/App.tsx` | `map3d` `public:true` and outside `TenantAuthGuard`; `analytics` `public:false` and back inside `RequireAuth` per ADR-QA-015. | Low — two flags + route move | Probe asserts guest 3D opens `/app/map3d` and Analytics is `Sign in required` (live PASS 7/7) | **Approved & Deployed 2026-11-03** |
| **QA-T-003** | QA-F-003 | P2 | **Verified & Deployed** | Backend / platform | `firestore.indexes.json` (new), `firebase.json` | Declared the `project_evidence` composite index and deployed to live Firestore database. | Medium — deploy-config change | Deployed successfully via `firebase deploy --only firestore:indexes` | **Approved & Deployed 2026-11-03** |
| **QA-T-004** | QA-F-004 | P3 | **Discovered** | Frontend | `src/pages/app/AreaDetailPage.tsx` | Validate `areaId` against the area catalog; render not-found when absent. | Low | Route probe for an unknown slug | Awaiting approval |
| **QA-T-005** | QA-F-005 | P3 | **Verified** | Docs | `docs/qa/INTERVIEW_DECISIONS.md` | Deleted the duplicated ADR-QA-008/009/010 block. | None | `npm run docs:links` | Applied 2026-11-03 (docs-only) |
| **QA-T-006** | QA-F-006 | P3 | **Verified & Deployed** | Frontend | `src/App.tsx`, `src/pages/NotFoundPage.tsx` | Wildcard renders a 404 page inside `PublicLayout`. | Low | Probe asserts path preserved + `Page not found` heading (live PASS 7/7) | **Approved & Deployed 2026-11-03** |
| **QA-T-007** | QA-F-007 | P2 | **Planned** | Security / product | `src/App.tsx`, `server.ts:6080` | Decide the analytics boundary: gate the route with `RequireRole`, or widen the API. | Medium — authorization policy | Role matrix for standard user | **Awaiting decision** |
| **QA-T-008** | QA-F-008 | P3 | **Planned** | Frontend | `src/components/layout/CollapsibleSidebar.tsx:356` | Render locked items as non-interactive instead of `NavLink to="#"`. | Low | Probe asserts locked item is not a link | Awaiting approval |
| **QA-T-009** | QA-F-009 | P2 | **Planned** | Frontend | `src/source_connectors/cctOpenDataClient.ts`, `ParcelDetailPage.tsx` | Bound the parcel lookup with `AbortSignal.timeout` (~8–10 s) and render the not-found state. | Low–medium — shared fetch helper | Timing probe: settles under 10 s | Awaiting approval |

### Dependencies and ordering

- QA-T-001 is independent and is the highest-value fix; it can ship alone.
- QA-T-002 and QA-T-004 both touch route presentation but different files; either order.
- QA-T-003 requires Firebase deploy access and should not be bundled with UI work.

