<!--
FILE: docs/audits/IMPLEMENTATION_VERIFICATION_MATRIX.md
PURPOSE: Map important claims to inspected code and verification limits.
LAST-VERIFIED: 2026-10-09
CHANGE NOTES: Replaced stale draft evidence with source paths and offline probe results.
-->

# Implementation Verification Matrix — 2026-10-09

VERIFIED confirms the bounded claim. PARTIAL means code exists but acceptance is incomplete. PLANNED is approved intent without verified implementation; PROPOSED awaits a decision; SUPERSEDED is replaced by newer evidence; UNKNOWN lacks evidence. BLOCKED/RESEARCH_REQUIRED are workflow statuses, not implementation maturity.

| Claim | Status | Evidence | Limit / follow-up |
|---|---|---|---|
| React 19 / Vite 8 / Tailwind 4 | VERIFIED declared | package.json; src/index.css:61–115 | Not deployed version or WCAG evidence. |
| MapLibre 6 / react-map-gl 8 | VERIFIED declared/used | package.json; src/pages/app/map/MapCanvasZone.tsx | Route-specific usage varies. |
| deck.gl 9 | SUPERSEDED current claim | No package declaration or app import found in bounded search. | Re-search before adoption. |
| Express 5 + Vite dev middleware | VERIFIED source | server.ts:169–170,302,8122–8130 | Deployment not probed. |
| Firebase/Functions configuration | VERIFIED config; deployed state UNKNOWN | .firebaserc; firebase.json; functions/package.json | No cloud probe. |
| PostgreSQL + Drizzle | VERIFIED adapter; PARTIAL authority | src/db/index.ts:47–78; schema.ts | Applied schema/source of record unknown. |
| Onboarding enforces authorized membership/role | PARTIAL; source gap | server.ts:7108–7202 | Runtime exploit not tested. SEC-001. |
| Add-member protects existing tenant | PARTIAL; source gap | server.ts:7370–7418 | Account mutation not executed. SEC-001. |
| Invite redemption is uniform/atomic | PARTIAL; source gap | server.ts:7231–7256,7267,7329–7342; functions/src/invite.ts:121–175 | Concurrency/expiry not run. SEC-002. |
| Firestore rules enforce membership | PARTIAL; risk present | firestore.rules:143–155,281–302 | Emulator allow/deny NOT RUN. SEC-003. |
| Imported tiles enforce tenant ownership | PARTIAL | server.ts:4741–4793; preceding middleware :301,638,648–649 | Exposure not run. SEC-004. |
| Search identity/filtering | VERIFIED bounded route | server.ts:1152–1174,1298–1306; isolated tests | Not whole-server certification. |
| Agent/MCP sessions bind verified principal | PARTIAL | server.ts:5028–5035,5055–5058,5101–5107,5204–5208,5236–5304 | Replay not tested. SEC-005. |
| GIS Cloud Function authenticates caller | PARTIAL; source gap | functions/src/gisAgent.ts:105–159; index.ts:81 | IAM unknown. SEC-006. |
| Tenant header represents membership | PARTIAL; source gap | server.ts:6125–6133,6271–6288 | Data is currently in-memory in inspected service; SEC-007. |
| Lo19 to WGS84 conversion | PARTIAL; counterexample | cctOpenDataClient.ts:137–183 | PROJ expected lon 18.5053429, code lon 19.4946571. GIS-001. |
| Invalid GIS coordinates remain unavailable | PARTIAL; substituted | cctOpenDataClient.ts:145,172–183,592–593,796–799 | Local converter probe only. |
| SG26 source identity is unique | PARTIAL; collisions reproduced | src/types/domain.ts:310–320; useErfSearch.ts:362,440,516–520 | Missing key inferred from labels. GIS-002. |
| Synthetic parcel facts stay synthetic | PARTIAL | cctOpenDataClient.ts:759–775; capeTownMunicipalSearch.ts:287–304; useErfSearch.ts:393–398 | UI labels not browser-tested. GIS-003. |
| Geometry validator rejects bad shapes | PARTIAL; bad examples accepted | SpatialComputationService.ts:379,404 | Out-of-range, empty Point, open ring passed local call. GIS-004. |
| Missing planning evidence returns unknown | PARTIAL; defaults found | PlanningScreeningService.ts:128–163,241–277 | Legal currency unreviewed. GIS-005. |
| All rate callers use one formula | PARTIAL; divergent | SpatialComputationService.ts:314,321; LiveCompareColumn.tsx:143; valuationAppealService.ts:79; siteAssemblyService.ts:165; RatesScorecard.tsx:132; ValuationAppealStudioDrawer.tsx:212–213; CadastreDataTableModal.tsx:363; SpatialSuitabilityStudioDrawer.tsx:435; SQL :294–299 | Local R1m probe 312 canonical vs 446.25 legacy/month; statutory source unknown. VAL-001. |
| Dossier hash proves PDF authenticity | PARTIAL | server.ts:6431–6677 | Selected JSON, process Map, prefix lookup; not PDF bytes/source. REP-001. |
| Client preflight/signature proves reviewer | PARTIAL | EvidenceFindingService.ts:109; ReportPreflightService.ts:137–154,242–294; modal.tsx:152 | Local mutation test only. REP-002. |
| Paid checkout/entitlement ledger exists | PROPOSED / not located | Feature docs and bounded server/manifest search | Deployment/provider unknown. COM-001. |
| Agent request budget is a billing ledger | SUPERSEDED | src/agent-core/loop.ts:133–148; firestore.rules:272–273 | In-process estimate; tenant can write quota document. |
| CI gates configured | VERIFIED source | .github/workflows/ci.yml:57–82 | Workflow not executed here. |
| Canonical documented npm scripts exist | VERIFIED bounded | node scripts/qa/verify-documented-scripts.mjs → PASS, 27 references / 15 scripts | Six documentation surfaces only. |
| Firebase/Azure live and healthy | UNKNOWN | Config/deploy scripts only | No cloud or network probe. |

See ../plans/PRIORITIZED_ENGINEERING_BACKLOG.md and ARCHITECTURE_RISKS.md. A source finding does not assert a demonstrated deployed exploit.
