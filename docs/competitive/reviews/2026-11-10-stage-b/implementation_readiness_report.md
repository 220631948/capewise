<!--
FILE: docs/competitive/reviews/2026-11-10-stage-b/implementation_readiness_report.md
PURPOSE: Stage 9 implementation readiness review of the Stage B proposal first slice.
LAST-VERIFIED: 2026-11-10
CHANGE NOTES:
  - 2026-11-10: Initial implementation readiness review.
-->

# Stage 9 Implementation Readiness Review

---

### A. Implementation Readiness — Can this slice be built as specified? What is missing from the DoD?

| Severity | Target Lines | Finding & Guidance |
|----------|--------------|-------------------|
| 🔴 Blocker | §12 lines 332–338 (DoD items 1–5) | The DoD states **what must exist**, not **what to change**. Missing: (a) exact file paths to create/modify for the build script, endpoint, panel, component; (b) data schema/artifact format for the per-suburb artefact (fields, types, versioning); (c) endpoint route, auth posture (public vs authenticated), rate limiter, response contract; (d) drawer tile component composition — which tab, which slot in `RightDetailDrawer`, whether it reuses `ValuationTab` or needs a new `SuburbScanTab`; (e) provenance footer data source contract (which fields from the artefact). Without these, the implementer must make design choices. |
| 🔴 Blocker | §12 line 343 | "One build script, one endpoint, one panel, one component, tests" — but no test cases specified (happy path, pilot-suburb validation, insufficient-evidence state, auth parity, provenance traceability). The implementation-readiness standard requires explicit test assertions. |
| 🟡 Major | §12 lines 334–335 | Build script: unclear whether it runs at deploy time, on a schedule, or on-demand; no mention of where artefacts are stored (file system, Firestore, SQL, blob), retention, or versioning. Endpoint: no route pattern (e.g., `/api/suburb-development-headroom/:suburb` or `/api/suburb-development-headroom?suburbs=...`), no caching headers, no ETag strategy. |
| 🟡 Major | §12 line 336 | "Drawer renders four tiles plus provenance footer" — no specification of tile metrics (what four numbers?), tile layout (grid, stack), interaction (click → drill-down?), or how the insufficient-evidence state is triggered (threshold logic: `< 100 parcels` or `< 90% classified`). The `RightDetailDrawer` has 5 canonical tabs (overview, planning, valuation, environment, deals) — which tab hosts this, or is a new tab added? |
| 🟡 Major | §12 line 338 | "No owner name, no per-unit claim, no market-value claim, no sales claim" — valid constraint, but no enforcement mechanism (lint rule, schema validation, runtime guard) specified. |
| 🟢 Nit | §12 line 339 | "Short evidence note records pilot suburbs and observed distribution" — no format specified (markdown file, JSON artefact field, commit message). |

---

### B. Codebase Details — Verify every file path, import pattern, route registration, component composition

| Severity | Target Lines | Discrepancy / Verification |
|----------|--------------|----------------------------|
| 🔴 Blocker | §12 line 332 (artefact) | No existing artefact store or build script for per-suburb data found in codebase. `server.ts` has no `/api/suburb*` routes. `src/services/` has no suburb-aggregation service. The pilot suburbs (Retreat, Grassy Park, Muizenberg, Strandfontein, Tokai, Lakeside, Rondebosch) are not enumerated in any config file — they must be added. |
| 🔴 Blocker | §12 line 335 (endpoint) | Route-auth parity test (`scripts/route-auth-parity.test.ts`) asserts against `endpoints.tsv`. A new endpoint must be added to `endpoints.tsv` with its guard class (public/authenticated) and the test will fail until the route is registered in `server.ts` with the correct middleware chain. The document does not specify the guard class. |
| 🟡 Major | §12 line 336 (drawer) | `RightDetailDrawer.tsx:108–138` defines `RightDetailDrawerProps`. It receives `feature?: ErfRecord | null`, `selectedParcels?: ErfRecord[]`, and renders 5 canonical tabs via `CANONICAL_DRAWER_TABS` (imported from `src/components/map/drawer`). A suburb-level panel is **not a parcel feature** — it would need a new tab ID (e.g., `suburb-scan`) added to `CANONICAL_DRAWER_TABS` in `src/components/map/drawer/index.ts` and a new tab component (e.g., `SuburbScanTab.tsx`). The document does not specify this. |
| 🟡 Major | §12 line 336 (tiles) | `RightDetailDrawer` tabs receive `DrawerTabComponentProps` (lines 582–636) which includes `feature`, `valuationResult`, `coctRatesResult`, `zoningEnvelope`, etc. A suburb panel needs different props (suburb name, parcel counts, classified counts, exclusions, provenance). No existing component matches this shape. |
| 🟡 Major | §12 line 337 (provenance) | Provenance data (source dates) must come from the artefact. `server.ts` has no pattern for serving dated artefacts with source-date metadata. The `CCT_UPSTREAMS` cache (line 892) stores `contentType` and `body` but not source timestamps. |
| 🟢 Nit | §12 line 334 (pilot suburbs) | Suburb names exist in `src/services/neighborhood/fixtures.ts` as `CAPE_TOWN_RECORDED_PLACES` (imported in `server.ts:372`). The 7 pilot suburbs should be validated against that list. |
| 🟢 Nit | §12 line 336 (insufficient-evidence state) | `DataStatusBanner` (imported in `RightDetailDrawer.tsx:58`) supports `variant="warning"` and `globalAlert`. This could be reused, but the trigger logic (thresholds) is not in the codebase. |

---

### C. Style — Plain English, no promotional adjectives, governance markers, file:line citations

| Severity | Target Lines | Style Rationale |
|----------|--------------|-----------------|
| 🟡 Major | §12 line 330 | "the only proposal that (a) uses the capability CapeWise actually owns..." — subjective justification. Replace with factual comparison: "Selected because it uses existing capability X, requires no deeds licence, computes entitlement (competitors A and B do not), and aligns with target personas documented in [ref]." |
| 🟡 Major | §12 line 343 | "If it cannot be delivered in that shape, the scope is wrong and should be cut rather than expanded." — prescriptive tone. Use: "If the scope exceeds this shape, reduce scope." |
| 🟡 Major | §13 line 351 | "(Recommendation: yes.)" — inline recommendation in decision list. Move to a separate "Recommendations" section or footnote. |
| 🟡 Major | §13 line 352 | `EXP-01`, `EXP-03` — undefined references. Define or link. |
| 🟡 Major | §13 line 353 | `RES-028`, `Document 08` — undefined references. Define or link. |
| 🟡 Major | §13 line 354 | "corpus stops being quotable in its current state" — vague. Specify: "correct the 48/48 score in [file], the 'sole platform bridging' claim in [file], and add missing competitor [name]." |
| 🟢 Nit | §14 lines 361–366 | Each bullet starts with "It does not establish..." — repetitive. Consolidate: "This document does not establish: (1) DMS 2015 implementation correctness (`CAP-026` records 11/12 zones on SR1 fallbacks); (2) market demand or willingness to pay; (3) competitor number accuracy; (4) stability of free/paid boundary; (5) pilot suburb distribution interest; (6) authorization for implementation, deployment, schema/pricing changes, or customer contact." |
| 🟢 Nit | §12 line 328 | "Suburb Development Headroom" — title case is fine, but "Headroom" is a domain term; ensure it is defined in a glossary or first use. |

---

**Summary**
- **Implementation Readiness**: 3 Blockers, 3 Major — slice cannot be built as specified; DoD lacks executable detail.
- **Codebase Details**: 2 Blockers, 4 Major — key files/patterns missing or mismatched (artefact store, endpoint registration, drawer tab system, provenance contract).
- **Style**: 6 Major, 2 Nit — promotional language, undefined references, repetitive structure, inline recommendations.

**Risk**: Proceeding to implementation without resolving Blockers will cause rework and design drift.