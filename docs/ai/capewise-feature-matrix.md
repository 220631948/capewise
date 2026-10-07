<!--
FILE: docs/ai/capewise-feature-matrix.md
PURPOSE: Status matrix for every feature requested in the full-feature recovery program —
  verified file existence, nearest current implementation, and the plan task that owns it.
  Companion to capewise-full-feature-implementation-plan.md §Dependency graph and §Tasks.
LAST-VERIFIED: 2026-10-06 08:25 +0200
CHANGE NOTES:
  - 2026-10-06: initial publication. Source of truth: read-only architecture audit
    (.ai-memory/evidence/2026-10-06-full-feature-recovery/full-feature-audit-architecture.md, 2026-10-06) + plan task table. An absent
    requested name does not imply the capability is absent (audit §Feature inventory) — the
    "closest current implementation" column must be reused or corrected before new build work.
-->

# CapeWise feature matrix — recovery program status

**Legend (per commit):** PRESENT = requested symbol/file exists; EQUIVALENT = capability
wired under different name/architecture (reuse, don't duplicate); MISSING = no requested
symbol and no established equivalent — greenfield under the plan task. All statuses read-only,
branch `fix/qa-p2-sheet-default-closed`, 2026-10-06. TASK = owning task in
`capewise-full-feature-implementation-plan.md`.

| Requested feature | Status | Closest current implementation (file:line, FACT) | Readiness / boundary note | Task |
| --- | --- | --- | --- | --- |
| RezoningWizard | MISSING (name) / EQUIVALENT (capability) | `src/components/map/SiteAssemblyStudio.tsx:75`, `src/services/siteAssemblyService.ts:169,247`, `src/components/map/drawer/PlanningTab.tsx:49` (calculateScenarioBulk) | Scenario bulk/rezoning feasibility exists; no wizard, no submission workflow — do not claim statutory submission | 8 |
| ComparePage | PRESENT | `src/pages/app/ComparePage.tsx:134`, route `src/App.tsx:269`, `src/contexts/CompareContext.tsx:62-68` (max 4) | Wired; ranking snapshots `:91` vs LiveCompareColumn async `:73` diverge in freshness/provenance; legacy rates at `:143` | 5 |
| WorkspacesPage | MISSING (name) / EQUIVALENT | `src/contexts/WorkspaceContext.tsx`, OnboardPage `:266,:467`, server `/api/workspaces` :5712 | Failed token verification swallowed at `server.ts:5731` (returns all tenant names) — fix before page | 12 + security 1 |
| HeritagePage | MISSING (name) / EQUIVALENT | `src/services/planning/HeritageService.ts:82`, DevelopmentRightsCard `:127`, `dossierModel.ts:406` | Wired into rights/PDF; five static polygons `src/data/coctHeritageBoundaries.ts:60-134`, provenance UNVERIFIED (SP-07) | 8 |
| SG26Autocomplete | EQUIVALENT + P0 defect | `OmniSearchPalette.tsx:576,817` SG26 matching; synthetic generator `src/types/domain.ts:310` | Fabricated SG26 + collision (SP-02) must be removed before/with wiring | 2 |
| DockedHUDToolbar | MISSING (name) / EQUIVALENT | MapPage DrawToolbar lazy `:319`, SelectionToolbar, `UnifiedMapContainer:4433` | Reuse current map architecture; control offsets `:6062,:6316,:6365,:6626` are dirty-file work in flight | 4 |
| MassingSimulator | EQUIVALENT | `Parcel3DMassingCard.tsx:122`, `ZoningEnvelopeMassingService.ts:756,928` | Advisory/model only; envelope ≠ cadastral/legal certification. `three`/deck.gl ABSENT (open question) | 11 |
| ObliqueViewer | MISSING, no equivalent | streetview server routes `:2263,:3659` are adjacent, not georeferenced oblique | No imagery purchase in scope → display "unavailable" adapter | 11 |
| TariffEstimator | EQUIVALENT | `coctFY2025()` canonical; legacy `calculateValuation` at `LiveCompareColumn.tsx:143`; dossier factors hardcoded `server.ts:6179-6180` | FY2025 band table rates UNVERIFIED in law (SP-07); no new hardcodes | 5 |
| useLoCoords | MISSING, no hook | `SpatialComputationService.ts:381,395` (no external callers), useCoordinateThrottling MapPage `:525` | Validate source CRS/outSR at provider boundary; EPSG:2048 defect SP-03 is the blocking work | 3 |
| useVectorTileCache | MISSING (name) / EQUIVALENT | `tileCacheService.ts:61,88,113`, `useOfflineTileFallback.ts:48`; legacy MapContainer `:61`; current MapPage uses UnifiedMapContainer `:4433` | Current main-route wiring NOT established; URL-only IndexedDB keys need tenant-sensitive exclusion if reused | 9 |
| useTransitCatchment | EQUIVALENT (radial) | `OsmTransportProvider.ts:142,155`, `FifteenMinuteCityService.ts:69,88` | Straight-line/radial, not network routing; fixture rows → label estimate/demo | 9 |
| usePropertyWatchlist | EQUIVALENT | `useWatchlists.ts:76,91,126` Firestore CRUD, `WatchlistsPage.tsx:52`, route App `:262` | Owner-scoped; queries unbounded `:91,:96` (fix on touch); webdriver suppresses listeners `:83-89` | 9 |
| avmService | EQUIVALENT | `valuationService.ts:74,137`, ValuationExplainPanel `:65` | Fixed confidence weights `:101-104` are not measured validation; no new comparable feed (no spend) | 10 |
| sentinelStacService | EQUIVALENT (partial) | `StacSentinelProvider.ts:720`, registry `:71`, server earth-observation `:3481,:3512`, MCP `:550` | Live STAC discovery; default parcel NDVI modeled (`:589-600`, default 45), NOT sampled COG pixels | 10 |
| floodRiskService | EQUIVALENT (heuristic) | `riskService.ts:222`, `ClimateResilienceService.ts:54`, PlanningPage `:230` | River check is fixture-key string match `:68`, coastal/constants `:79-124` — not parcel-specific hazard | 10 |
| dossierPdfService | EQUIVALENT (multi-path) | `utils/pdfGenerator.ts:100`, RightDetailDrawer `:690,:932`, `PropertyPDFReport.tsx:84`, `dossierModel.ts:217`, `suitabilityDossierService.ts:135` | Client preserves nulls; server dossier defaults facts (`server.ts:6142-6163`) + "VERIFIED AUTHENTIC" `:6240` — consolidate evidence contract (SP-06/arch audit P0 #2) | 6 |
| osmQueryService | EQUIVALENT | agent tool `src/agent-core/tools/osmQuery.ts:131` (timed Overpass `:110`, attribution `:189`) | Direct server fetch bypasses browser proxy boundary; endpoints fixed | 9 |
| server/mcp/spatialServer | MISSING (path) / EQUIVALENT | `src/mcp/capewiseMcpServer.ts:107`, server SSE `:4828`, message `:4872`, CLI `bin/capewise-mcp.ts` | Six-tool suite + transport tests exist; auth returns boolean, sessions not actor-bound `:4851-4863` (P1) | 7 |
| BudgetGovernor | MISSING | `src/agent-core/loop.ts:139,174` cost check post-handler with `>`; budget hardcoded `server.ts:4580,:4767`; `requiresAuth/egress` types `:122-123` not enforced | Greenfield; preflight budget before tool invocation (arch audit P1) | 7 |
| geometrySanitizer (server/middleware) | MISSING (path) / EQUIVALENT | `spatial-validation.service.ts:273` canonical validator, `ZoningEnvelopeMassingService.ts:868` | `validateAndSanitizeFeature` has no production consumer — wire at mutation/analysis boundary, don't fork another sanitizer | 3 + SP-04 |
| (support) parcel evidence contract | MISSING | `src/types/domain.ts:202-211` ParcelRecordProvenance lacks lineage fields | Shared packet powers drawer/compare/export (arch audit P0 #1-4, gate 1) | 2 |
| (support) authGuard module | MISSING (on this branch) | `7df74ec189d6` lane: `src/server/authGuard.ts` + `scripts/auth-guard.test.ts` — both absent | Recovery §3; security-boundary review before adoption | 1 (recovery) |

## Coverage check

Plan §self-review claims the matrix covers "every requested page/component/hook/service/MCP/
governor/sanitizer". Verified against plan lines 141 (file boundaries), 159 (contracts), 232
(tasks 0-7), 375 (tasks 8-12): all 21 audit inventory rows plus the evidence-contract and
authGuard support rows above map to Tasks 0-12 + recovery. Page-level extras named in the
plan (Workspaces admin UI, heritage route, planning wizard route) are covered by their
capability rows. **ASSUMPTION:** column schema derived from plan claims (no external schema
was supplied); statuses are point-in-time — re-read the audit or the source on any conflict.
