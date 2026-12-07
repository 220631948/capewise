<!--
FILE: docs/research/2026-12-06-cw-nf-001-capability-reconciliation.md
PURPOSE: CW-NF-001 research deliverable — reconcile CapeWise trunk capabilities vs the CW-NF "Next Features & Open Data Intelligence" programme; rank top candidate next features with their approval gates. Read-only research; no product code.
LAST-VERIFIED: 2026-12-06 (origin/master ec7f2449; Linear queried live 2026-12-06)
CHANGE NOTES:
  - 2026-12-06: authored from read-only subagent recon (sa-0). Trunk read via git show/git grep; Linear/Notion read-only via MCP.
-->

# CW-NF-001 — Capability reconciliation & ranked candidates (2026-12-06)

Scope: read-only. Trunk = `origin/master` @ `ec7f2449`. Source docs read from trunk, not the stale local branch.

## 1. Capability verification — docs/planning/02 claims vs trunk code

| CAP | Doc claim | Verdict vs trunk | Evidence on origin/master |
|---|---|---|---|
| CAP-001 Map canvas | CURRENT | CONFIRMED | MapContainer.tsx, MapPage.tsx exist |
| CAP-002 Algolia search | cites `src/components/map/search/AlgoliaParcelSearch.tsx` | STALE PATH | file missing; actual UI `src/components/search/OmniSearchPalette.tsx`, server `src/backend/algolia.ts` |
| CAP-004 coctFY2025 | PARTIAL, canonical rates | CONFIRMED | SpatialComputationService.ts:406 + :1080 |
| CAP-005 zoning engine | CURRENT | CONFIRMED | src/utils/zoningLookup.ts, drawer/ZoningTab.tsx |
| CAP-006 3D massing | cites `src/components/valuation/MassingSimulator.tsx` | CONFIRMED, STALE PATH | ZoningEnvelopeMassingService.ts; MassingSimulator.tsx at `src/components/3d/` |
| CAP-008 appeal studio | cites `src/components/valuation/ComparableSalesFinder.tsx` | STALE PATH | finder at `src/components/property/ComparableSalesFinder.tsx` |
| CAP-010 PDF reports | cites PropertyPDFReport.tsx + pdfGenerator.ts | STALE PATHS | dossierPdfService.ts; PropertyPDFReport.tsx at `src/components/report/`; pdfGenerator.ts gone |
| CAP-012 Sentinel-2 STAC | PARTIAL, heuristic NDVI | CONFIRMED | sentinelStacService.ts defaults `ndvi ?? 0.35`; stacSentinelNdvi.ts bbox validation |
| CAP-013 agent SSE | CURRENT | CONFIRMED | `POST /api/agent/stream` server.ts:5081 with requireAuth(); AgentExecutionDrawer.tsx |
| CAP-014 outbound MCP | PARTIAL | CONFIRMED | `POST /api/mcp/messages` server.ts:5368; src/mcp/capewiseMcpServer.ts |
| CAP-015 offline cadastre | CURRENT | CONFIRMED | offlineCadastreService.ts + cadastreHydrationWorker.ts |
| CAP-016 RBAC | CURRENT | CONFIRMED | requireAuth(options{structuredErrors}) server.ts:768 |
| CAP-017/018 tenant+admin | cites RegisterTenantPage.tsx / AdminPage.tsx paths | STALE PATHS | actual: src/pages/RegisterTenantPage.tsx, src/pages/app/SuperAdminDashboard.tsx |
| CAP-019 Azure SAS | cites src/services/azureStorageService.ts | STALE PATH | file missing; routes `/api/storage/azure/sas` live in server.ts |
| CAP-021 payments | row claims "no 503 PSP_NOT_CONFIGURED in code" | CONTRADICTED | trunk has 5 occurrences (server.ts:3707, 7692, 7718, 7805, 7842) |
| CAP-022 entitlement | cites src/services/billing/EntitlementService.ts | STALE PATH | actual `src/server/requireEntitlement.ts` (imported server.ts:367) |
| CAP-023 report sealing | cites src/services/reportSealService.ts | STALE PATH | actual `src/services/reports/ReportSealStore.ts`; `/verify/:sealId` App.tsx:307 |
| CAP-025 sectional units | "pending merge; trunk parent-erf only" | STALE | PR #609 (ec7f2449) merged SectionalUnitsTab/Layer; `sectional_units` layer now rights `approved` |
| CAP-026/027 PermitWise | PARTIAL; routes server.ts:7026/7037 | CONFIRMED + auth upgraded | zoning-feasibility :6989, departure-eval :7027, blockers :7038, scheme-currency :7076 (requireAuth structuredErrors) |
| layerDataRights fail-closed | gate at registry | CONFIRMED | mapLayerRegistry.ts:1669-1672 defaults `?? 'unverified'`; ActiveVectorLayer.tsx:121 gates symbology on `==='approved'`; trunk distribution: 65 layers = 3 approved (erf_boundaries, split_zoning, sectional_units), 1 restricted (zoning_dms), 61 unverified |

## 2. Workstream coverage (HEL-24..39, Linear live 2026-12-06)

All CW-NF issues are **Backlog** with "Implementation authorization: NOT GRANTED" (HEL-36 hard gate live-confirmed). HEL-37 (CW-NF-013) is Done (completedAt 2026-12-05) while the 2026-11-30 crosswalk still says In Progress — stale.

| Issue | Workstream | Existing evidence/spec | Key missing |
|---|---|---|---|
| HEL-24 CW-NF-000 | Master orchestration | 16-WS-00 crosswalk | per-workstream go/revise/blocked; dispatch authority |
| HEL-25 CW-NF-001 | Capability crosswalk | 02 matrix, 15 queue | PBI-032/033 Linear-vs-queue status conflict |
| HEL-26 CW-NF-002 | Competitor benchmark | 2026-11-29 research catalogs | benchmark deliverable (see 2026-12-06-cw-nf-002 doc) |
| HEL-27 CW-NF-003 | CoCT ODP inventory & rights | licence registry, DATA-013..018 | per-layer rights decisions for 61 unverified layers (see 2026-12-06-cw-nf-003 doc) |
| HEL-28 CW-NF-004 | Suburb Intelligence 360 | SuburbBoundaryLayer.tsx; defect list V-01..V-10 | suburb_boundaries rights (unverified, fail-closed); 10 defect fixes |
| HEL-29 CW-NF-005 | Property/erf dossier | FEAT-PROP-001/002 plans; CAP-025 sandbox | RES-004 deeds licensing; real data path |
| HEL-30 CW-NF-006 | Planning studio | PermitWise services/routes; PBI-026..038 plans | PBI-028 blocked (inputs not authoritative); PBI-038 blocked |
| HEL-31 CW-NF-007 | Utilities & infrastructure | capetown-opendata MCP catalog | per-dataset rights audit; grain/cadence; PBI-055 gates |
| HEL-32 CW-NF-008 | Acquisition/site selection | siteAssemblyService; PBI-030/031 | authoritative comps (DATA-004); MVT server |
| HEL-33 CW-NF-009 | Temporal/environmental | PBI-016 implemented; PBI-035; PBI-052/054 cores on master | TiTiler host (PBI-054); FIRMS/SANBI rights |
| HEL-34 CW-NF-010 | AI spatial analyst | agent-core (MAX_STEPS=8); CAP-013/014 | query-plan design; approved-source allowlist |
| HEL-35 CW-NF-011 | Reports/exports | CAP-010/023; PBI-032/033/042/050; /verify page | PBI-042; deployment approval; sealed-delivery gates QDR-130..137 |
| HEL-36 CW-NF-012 | Agent pickup protocol | protocol chain design | separate explicit approval per task — HARD GATE |
| HEL-38/39 CW-NF-014/015 | Notion publish/verify | ledger page | HEL-37→38→39 dependency chain |

## 3. Top-5 ranked candidate next features (with gates)

Ranking basis: fail-closed data-rights position, code/spec already on trunk, blocker count, HEL-36 gate.

1. **PBI-051 Serverless Cadastral PMTiles** (CW-NF-003; opportunity rank #1, P0). erf_boundaries is rights-`approved`; Phase 1–4 code + 13/13 tests exist in worktree `feat/pbi051-pmtiles`; ADR-0028 D1 accepted. Touches: mapLayerRegistry.ts, cctOpenDataClient.ts, server.ts (`/api/tiles/pmtiles/cadastre`), ActiveVectorLayer.tsx. Gates: validated cadastre archive (QDR-134 — none exists; M1–M5 unrun), hosting/storage approval, HEL-36 explicit approval, full quality gates.
2. **CoCT Street Address Points Tier-3 extension** (HEL-27). ODP_SPLIT_6/layer 1 verified live 2026-11-28; Level A TDD plan authored; reuses 3-tier client. Gates: per-layer rights audit + licence-registry entry (new layers default `unverified`), HEL-36 approval, tests.
3. **PBI-052 Wildfire/WUI screener residual** (HEL-33). Core on master (`fa48a423`; routes server.ts:6657; 19/19 tests); owner plan 2026-11-06; boundary-distance decision made (user-entered + UNKNOWN). Gates: NASA FIRMS / Sentinel-2 NBR / SANBI rights audit + layer registration; HEL-36 approval.
4. **PBI-053 15-minute accessibility scorecard** (residual). Core on master (routes :6658); truth-in-data decision made (straight-line-estimate only; `unavailable` without routed provider). Gates: pgRouting provisioning (infra approval — nowhere in repo), CoCT transport/MyCiTi rights audit; HEL-36 approval.
5. **PBI-054 Sentinel-2 STAC raster/NDVI** (residual). Core on master (routes :6659; SSRF closed via asset allowlist; Cache-Control contract). Gates: TiTiler host (TITILER_URL empty; cloud-spend approval), Copernicus/Element84 terms verification; HEL-36 approval.

Common gates for ALL candidates: HEL-36 hard gate (separate explicit implementation approval per Linear issue); per-layer rights audit under the fail-closed `layerDataRights` model; RES-004 for any deeds data; quality gates (tsc, eslint, test:quality, security:gate, governance:gate); feat/* branch off origin/master; never trunk. HEL-28 Suburb 360 deliberately excluded: blocked on suburb_boundaries rights + 10 verified layer defects.

## 4. Discrepancies found (docs vs live state)

1. CAP-021 row "no 503 PSP_NOT_CONFIGURED in code" — false on trunk (5 occurrences).
2. CAP-025 "pending merge" — stale; merged via PR #609; sectional_units now approved.
3. Crosswalk rights register 64 layers / 2 approved — trunk now 65 / 3 approved.
4. Stale file paths in 02 matrix: CAP-002, -006, -008, -010, -017, -018, -019, -022, -023.
5. Crosswalk: HEL-37 "In Progress" — live Linear: Done 2026-12-05.
6. 15-NWQ §1.A retains PBI-032/033 rows (not-dispatchable) while Linear HEL-16/18 show Backlog, no PR links — unresolved source-of-truth conflict.
7. Workspace AGENTS.md claims active branch feat/security-token-compliance; actual checkout is fix/firestore-rules-tenant-isolation.
