<!--
FILE: docs/archive/historical-audits/chatgpt-export/05-agent-api-cloud-gemini.md
PURPOSE: Historical or superseded documentation retained as evidence, not current instruction.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# 05 — Agent-Core + API + Cloud + Gemini + Audit Asks (Elaborate)

> Source 5/5 — runtime + deployment + AI + how to ask. Pure TS agent shared server.ts + scripts/poc6-demo.ts.

## 1. Agent-core POC6 (AGENTS §12 src/agent-core/)

Entry createEngine({fetch,now,newId,parcelLookup?})->{run(nlQuery,ctx)} per-request (registry cheap, no Node/global leak). ctx {userId,tenantId,sessionId,traceId,budgetRemainingCent} server anonymous/default/cli/fresh-trace/200. Loop loop.ts MAX_STEPS=8 plan->execute->observe->reflect, deterministic slot/regex <5ms + gemini-3-flash-preview JSON DAG fallback D17. Refs {parcels:{$step:'2'},buffer:{$step:'1'}} + {field:geometry} e.g. {polygonJson:{$step:'1',field:'geometry'}} POC6 chain spatial_buffer->cct_parcels->spatial_intersection->evidence_compile. Missing ref fail-fast never fabricate. Costs ZAR cents integer, over-budget badge budget-limited. Result {steps[{toolName,status,content}],evidence[],costs,badges[partial/budget-limited/general-knowledge],converged all-ok,answer per-step citations}. Tiers 0 computed locally source:computed, 1 CoCT open source:cct-open-data / OSM source:osm, 2 ana-intelligence. Label evidence-or-[general knowledge].

Resolvers (loop.ts 291-331):
```ts
MAX_STEPS=8;
resolveInput(step,prior){for(k,v of entries(step.input)) resolved[k]=('$step' in v)?resolveReference(v,prior):v;}
resolveReference(ref{$step,field?},prior){s=prior.find(x=>x.stepId===ref.$step);if(!s?.ok||!s.result) throw `input references step ${ref.$step} unavailable`;payload=s.result.content.find(c=>c.type==='json');if(!payload) throw `step ${ref.$step} no json`;return ref.field?payload.data[ref.field]:payload.data;}
```
14 tools: spatialBuffer, spatialIntersection, arcGisQuery (COCT_FEATURE_ENDPOINTS), cctFeatureTools cct_valuations (registry erf/zoning/address/ward ONLY), osmQuery, osmGeocoder, parcelLookup, evidenceCompile, neighborhoodProfile (N1-N8), geminiAreaSummary, envSolar/envAirQuality, stacSentinelNdvi (STAC-first Element84/PC Sentinel-2 10m L2A COGs, GEE accelerator D11). Gate eslint --quiet src/agent-core server.ts scripts/poc6-demo.ts + tsc --noEmit 0 + tsx scripts/poc6-demo.ts. All files FILE: header + roadmap update on contract change. Streaming D16 POST /api/agent/stream SSE step_start/step_complete/evidence/token/done -> UnifiedIntelligenceRail.tsx. Tiling D18 static ~700k PMTiles Range capewisefddev/app-uploads/tiles/ + dynamic geojson-vt. MCP D19 capewise-mcp dual SSE /api/mcp/sse + stdio bin/capewise-mcp.ts.

## 2. Express API (server.ts 7753L — route table ONLY)

Health GET /api/health (200 ok production) + /api/auth/status. Auth POST /api/auth/dev-login|/api/dev-login (server/test ONLY if ALLOW_DEV_LOGIN+DEV_AUTH_USERS, NO UI route — live login REAL Firebase form /sign-in Google), POST /api/auth/check-user-exists|seed-if-empty, POST /api/admin/bootstrap|create-user|invite|force-password-reset|fix-user-mismatch|sync-user-roles + GET /api/admin/firebase-auth-users|auth-diagnostics (super_admin only via adminRequireRole) + user-mismatch-report, POST /api/register-tenant|add-member|onboard|invite/validate + GET /api/workspaces, POST /api/validateAccess (Bearer ID token, body target only claims server-side) + /api/user/permissions.
AI: POST /api/gemini (actions parseQuery/chat/insights lockstep client/server 400 unknown) + /api/gisAgent + /api/spatial-analyze (SA Spatial Analyst instruction ERF/DMS advisory-only never Approved/Compliant/Safe/No permit/Legally allowed/Guaranteed) + POST /api/property/context/enrich + GET /api/property/enrichment/:id|streetview-availability.
Maps/GIS: GET /api/map/style-config + /api/search + POST /api/process-geojson|recompute-tiles + GET /api/tiles/:layer/:z/:x/:y.pbf|properties/:z/:x/:y.pbf + /api/earth-engine/tiles/:year/:z/:x/:y + /api/maps/tiles/:session/:z/:x/:y + /api/maps/autocomplete|places|placesNearby|addressvalidation|routes|session|solar + ALL /api/maps/elevation + GET /api/maps/places/:placeId|photo/:photoName + GET /api/places/nearby + /api/streetview/metadata|static + ALL /api/proxy (allowedDomains = OSM egress enforcement).
Storage POST /api/storage/azure/sas (ID-token gated users/{uid}/ short-lived PUT). DB GET|POST /api/db/property-notes/:propertyId + DELETE /:noteId + property-leads + field-observations + POST /api/db/sync-user. Analytics POST /api/analytics/bigquery|area-summary. Context GET /api/context/* weather/air/fires/seismic/earth-observation. Valuation POST /api/valuation/*. Functions separate nodejs24 gisAgent/validateInviteCode/onPropertyCreated.

## 3. Gemini (GEMINI.md 151L canonical)

SDK @google/genai lazy getGeminiClient() (GEMINI_API_KEY server-only, verify on load instantiate on invoke no cold crash). Never VITE_ keys, never browser direct (proxy + Firebase AI Logic firebase/ai GoogleAIBackend src/lib/firebaseAi.ts PATH A Nano on-device prefer_on_device + PATH B proxy preserved via geminiService.ts — never delete proxy). Models verified 2026-09-04: gemini-2.5-flash default (+lite alternate) for spatial-analyze/geocoding/chat lowest TTFT, gemini-3-flash-preview parseQuery + planner DAG, gemini-3.5-flash search-grounded tools:[{googleSearch:{}}], gemini-3.1-pro-preview HIGH thinkingBudget 1024 (omit maxOutputTokens), gemini-2.5-pro documented only (no server callsite). Prompts: market-chat factual "Base strictly on JSON, Insufficient data if missing, do NOT guess, label AI-generated insight..."; spatial SA analyst advisory + missing-data checks (zoning cert/CCT portal); walkability Capewise-GPT ZAR/erf/suburb/zoning no vague. Always responseSchema+responseMimeType application/json {suitabilityScore 0-100, keyOpportunities[], regulatoryZoningRisk}. Guards: scrubParcelData strips owner name/type/category/id before proxy/AI, no-key 200 {fallback:true} -> deterministic fallback (not crash), 429 quota /503 overloaded isQuotaExceeded/isUnavailable no hot retry, chat retry-later. 403 = missing key/limit/allowlist (Developer API GEMINI_API_KEY not Vertex). BAN docs/ai/gemini-integration.md.

## 4. Cloud wiring (AGENTS §8)

Firebase capewise-fd-dev/(default) (local .firebaserc+firebase-applet-config.json wins, server resolves DB ID runtime). Hosting npm run build -> firebase deploy --only hosting dist/ SPA fallback + /assets/* immutable versioned rollback console. API Azure App Service prod dist/server.cjs, SPA -> Azure via VITE_API_BASE_URL + src/utils/apiConfig.ts interceptor (main.tsx) full-stack no Firebase backend live. Functions --only functions independent. NO App Hosting/Cloud Run (no Blaze). Blob capewisefddev StorageV2 Hot LRS EastUS Starter-sub 8257a4f5… private app-uploads https://capewisefddev.blob.core.windows.net browser PUT direct SAS short-lived users/{uid}/ confined. Prod .env VITE_STORAGE_PROVIDER=azure + container app-uploads -> resolveStorageProviderId()=azure fallback firebase on fail BUT Firebase bucket UNPROVISIONED so azure only. Keep flag prod builds, code default firebase. AZURE_STORAGE_CONNECTION_STRING server-env never commit/expose. CORS verified 2026-09-05 + SAS 2026-09-06 prod origins+localhost via ARM az rest .../blobServices/default never keys in chat/logs. Legacy studio-77615614-4629c/ai-studio-...-43c07d7e us-west2 HANDOVER reference only. Emulators auth 9099 firestore 18080 hosting 5000 UI 4000.

## 5. Audit state + 5 asks + safety

2026-10-01 branch fix/app-map-zero-fiction-audit artifacts/screenshots/2026-09-30-audit/ seeds standard_user user@companya.com JknQAR4KwQat2hHELdVoMrUs6rk2 tenant_companya + tenant_admin admin@companya.com + super_admin fdavids0214@gmail.com hooks capewise_cached_claims/capwise_browse_mode/#impersonation-notification-bar /app/map guest (no RequireAuth) drawer 12 tabs. Touched RightDetailDrawer/OmniSearchPalette/useErfSearch/cctOpenDataClient. Commits removed fabricated standard_user script + MapLibre worker 6.9.0 + hook-order fix + VITE_E2E_ALLOW_LAYERS + WorkspacePanelLayout resizable-panels + handleToggleLayer cross-link + massing pitch + overlay registry market-chat.

Asks (paste + failing step + ≤20L log + expected invariant cite):
1. Radius change: Given INITIAL 18.4241,-33.9249 steps64 <50000m hierarchy, list files + regression (pref-sync, Lighthouse, tableMapSync)?
2. 401: GET /api/admin/auth-diagnostics as standard_user expected? Cite adminRequireRole super_admin + evidence to close milestone?
3. Valuation: Compute FY2025 R2.5M SR1 vs GB1 commercial via coctFY2025 taxable/factor/monthly+utils no hardcode?
4. Stream: Trace POST /api/agent/stream SSE -> Rail events proving converged vs partial/budget-limited + $step refs?
5. Upload: Verify azure-mode + SAS users/{uid}/ + CORS proof screenshot/log without secret + VITE_STORAGE_PROVIDER?

Safety: EPSG [lon,lat]+reject [0,0]; tenant locked; coctFY2025 only; tokens index.css; FILE headers; feat/* + ask_question before refactor/git + eslint+tsc+test:security+gitleaks+CI; never paste .env/keys/SAS/connection strings; OSM ODbL attribution; tools web_search_exa/web_fetch_exa only.
