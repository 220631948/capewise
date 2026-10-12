<!--
FILE: docs/audits/CURRENT_STATE_AUDIT.md
PURPOSE: Read-only current source/configuration audit with evidence and runtime limits.
LAST-VERIFIED: 2026-10-09
CHANGE NOTES: Generated for v0.2 documentation reconciliation; no feature implementation.
-->

# Current State Audit — 2026-10-09

## Scope and checkout

Repository /home/mr/Desktop/firebase-project, branch main. The working tree was already dirty before this task. Its initial status and HEAD are recorded in the local review snapshot at /tmp/capewise-doc-review-01a11f7e. This audit describes the inspected working tree; it is not a clean-branch or deployed-release audit. Review covered manifests, bootstrap/routes, selected Express guards, Firestore rules, database adapters/schema, GIS/valuation/report paths, CSS/theme, Firebase/deployment config, CI and test inventory. No browser, external API, Firebase/Functions emulator, SQL service, Azure service or deployed route was contacted. This is not an exhaustive line-by-line route or datastore review.

## Observed architecture

| Area | Evidence | Limit |
|---|---|---|
| Web | React 19, Vite 8, TypeScript, Tailwind 4, MapLibre 6 and react-map-gl 8 in package.json; app routes in src/App.tsx:207–299; tokens in src/index.css:61–115. | Declared/imported code, not deployed versions or accessibility certification. |
| API | Express 5 in server.ts; dotenv at :169–170, default port 3000 at :302, Vite middleware at :8122–8130. | Local code, not live status. |
| Firebase | .firebaserc selects capewise-fd-dev; firebase.json configures Hosting, Firestore/Storage rules and Functions. | Config does not prove deployment or effective permissions. |
| PostgreSQL | Drizzle pool reads SQL_HOST, SQL_USER, SQL_PASSWORD, SQL_DB_NAME (src/db/index.ts:47–78); schema.ts declares users/notes/observations/leads. | Applied schema and production system of record are unknown. |
| GIS | Turf/GeoJSON/map packages; cctOpenDataClient.ts:137–183; SpatialComputationService.ts:379,404. | Local probes covered selected failures, not every caller. |
| Search/analytics | Verified identity and tenant result filter in server.ts:1152–1174,1298–1306; Algolia and BigQuery packages/routes exist. | Live data, credentials and service health unknown. |
| Agent/report | src/agent-core/loop.ts:133–148 reserves estimated in-process budget before tool execution. server.ts:6431–6677 hashes selected JSON and uses in-memory Map lookup. | Not a durable billing ledger or PDF authenticity proof. |
| CI/release | .github/workflows/ci.yml:57–82 declares Node 22, Gitleaks, ESLint, tsc, build and quality regression. Deploy scripts in package.json. | Gates/deployments were not run. |
| Commercial | Payment checkout, webhook, purchased entitlement and durable usage ledger not found in bounded runtime/manifests inspection. | Bounded search only; configured/deployed services unknown. |

## Source-backed findings

1. **P0 tenant binding:** server.ts:7108–7202 accepts tenant/role from onboarding request and writes membership/custom claims without membership or invite validation. server.ts:7370–7418 can overwrite an existing account after email lookup without checking prior tenant. Source trace only; no exploit was run.
2. **P0 Firestore rules:** firestore.rules:143–155 accepts owner UID as a tenant match. Direct SDK allow/deny behavior was not tested.
3. **P0 imported tiles:** server.ts:4741–4793 resolves geometry by layer ID and returns tile cache without observed tenant membership check. Earlier middleware is compression/CORS/body parsers (:301,638,648–649), not global auth. Data and deployment exposure were not tested.
4. **P0 invite:** server.ts:7231–7256 auto-seeds privileged invite records; count check occurs outside batch update (:7267,7329–7342). Functions path differs (functions/src/invite.ts:121–175). No invite codes included.
5. **P0 Lo19 conversion:** src/source_connectors/cctOpenDataClient.ts:172,181–183 has sign/longitude error and substitutes plausible locations for invalid data. Local PROJ fixture expected [18.5053429,-33.8047966], function returned [19.4946571,-33.8047966]; [0,0] became [19,0], NaN became Cape Town.
6. **P0 parcel identity:** src/types/domain.ts:310–320 and src/hooks/useErfSearch.ts:516–520 infer SG26 from labels. Different sample suburb/ERF inputs collided in a local probe.
7. **P0 statutory fallbacks:** cctOpenDataClient.ts:759–775 assigns default SR1/R2.1m and live/verified labels. Synthetic values can retain municipal labels (src/utils/capeTownMunicipalSearch.ts:287–304) and reach search suggestions (useErfSearch.ts:393–398).
8. **P0 geometry/planning:** SpatialComputationService.validateGeometry (:404) accepted out-of-range point, empty point and open polygon in local probes. PlanningScreeningService.ts:128–163,241–277 defaults missing zoning/area and can emit clear/compliant language.
9. **P0 rates:** canonical coctFY2025 exists (SpatialComputationService.ts:314), but literals remain in valuationAppealService.ts:79, siteAssemblyService.ts:165, RatesScorecard.tsx:132, ValuationAppealStudioDrawer.tsx:212–213, CadastreDataTableModal.tsx:363, SpatialSuitabilityStudioDrawer.tsx:435 and postgres-planning-schema.sql:294–299. Legacy calculateValuation (:321; LiveCompareColumn.tsx:143) differs. Offline R1m/SR1 probe: 312 canonical vs 446.25 legacy monthly. Current statutory rates UNKNOWN.
10. **P0 dossier authenticity:** server.ts:6431–6677 hashes selected JSON, stores a process Map, accepts prefixes and emits authenticity/immutability language (:6532,6676). It does not establish PDF-byte integrity or source authenticity.
11. **P1 report preflight:** EvidenceFindingService.ts:109 defaults verified true; ReportPreflightService.ts:137–154 accepts assertion; its hash omits title/approval (:242–294). Local mutation probe only, not production workflow.
12. **P1 stream/MCP:** server.ts:5055–5058 discards verified principal; :5204–5208 takes body identity; run sessions lack owner (:5028–5035,5101–5107); MCP session ownership needs review (:5236–5304). Replay not exercised.
13. **P1 Cloud Function:** functions/src/gisAgent.ts:105–159 trusts body userId and may write/call model without observed auth check; exported at functions/src/index.ts:81. IAM/deploy status unknown.
14. **P1 tenant header:** server.ts:6125–6133 can use x-tenant-id when claims lack tenant; participating endpoints use resolved value (:6271–6288). Durable data exposure was not established.

## Bounded controls and unknowns

Search applies verified identity and tenant filtering (server.ts:1152–1174,1298–1306); two isolated suites have 25 passing tests recorded in the integration report. This is not whole-API certification. Agent loop reserves estimated cost before handler execution (src/agent-core/loop.ts:133–148), not a paid entitlement ledger.

Unknown: deployed versions/service health; live Firestore data exposure; Cloud Functions IAM; source licenses and legal currency; payment provider; backup/restore; complete route/rules matrix; browser behavior; production store ownership. See IMPLEMENTATION_VERIFICATION_MATRIX.md, ARCHITECTURE_RISKS.md and ../plans/PRIORITIZED_ENGINEERING_BACKLOG.md.
