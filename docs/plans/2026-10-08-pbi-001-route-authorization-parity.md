<!--
FILE: docs/plans/2026-10-08-pbi-001-route-authorization-parity.md
PURPOSE: Implementation-ready (TDD) plan for PBI-001 / ENAB-001 / IMP-001 — Express route
  authorization parity and guard coverage in server.ts. Built from a re-measured route census
  because the inherited inventory (docs/specifications/evidence/endpoints.tsv) is incomplete.
LAST-VERIFIED: 2026-10-08
CHANGE NOTES:
  - Authored under a planning-only mandate: NO application code, config, CSS, schema, or Firebase
    rules were modified to produce this document. Every number below was counted on 2026-10-08 by
    the commands shown; nothing inherited from docs/planning/** was re-accepted without re-counting.
  - Corrects the census used by `docs/planning/05-PRODUCT-BACKLOG.md` ("76 of 99") and
    `docs/features/administration/FEAT-ADM-001-route-authorization-parity.md` ("23 of 99 guarded"):
    `endpoints.tsv` has 99 records but `server.ts` registers 103 `/api/*` routes. See §1.1.
  - Deliberate deviation from FEAT-ADM-001 §9: the parity test is `node:test` + `tsx`, not Vitest.
    Vitest is not a dependency of this repo and no new dependencies may be added (AGENTS.md §11
    "testing reality", §18.2). See Global Constraints.
-->

# PBI-001 — Express Route Authorization Parity & Guard Coverage (Implementation Plan)

> **For agentic workers:** REQUIRED SUB-SKILL: use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Do not start any task until Task 0 has re-established the census on your own working tree — every line number in this document was true on `master` on 2026-10-08 and line numbers move.

## Document control

| Field | Value |
|---|---|
| Work item | `PBI-001` Express Route Authorization Parity & Guard Coverage |
| Enabler | `ENAB-001` Express API Route Authorization & Guard Parity (`docs/planning/06-TECHNICAL-ENABLER-BACKLOG.md:20`) |
| Wave item | `IMP-001`; delivery milestone `MS-01` (`docs/planning/10-DELIVERY-WAVES.md:220`) |
| Queue position | **#1** of `NOW READY` (`docs/planning/15-NEXT-WORK-QUEUE.md:29`) |
| Owner spec | `docs/features/administration/FEAT-ADM-001-route-authorization-parity.md` (Level A, 37 sections) |
| Gates satisfied | `GATE-04` Authorization & RBAC, `GATE-05` Multi-Tenant Isolation, `GATE-06` Secret Hygiene, `GATE-11` Automated Testing & Regression, `GATE-14` Deployment & Build (`docs/planning/12-QUALITY-GATES.md:23,24,25,30,33`) |
| **Status** | **`PLANNED`** — nothing described here is `CURRENT`. No code was changed while authoring it. |
| Priority | `P0` |
| Complexity | **L** (not `M` as recorded in `05-PRODUCT-BACKLOG.md:48` — see §1.5 for why the re-grade is justified) |
| Owner lanes | PLATFORM (server guards), WEB/GIS (client bearer plumbing), QA/SEC (parity harness + guest probe) |
| Depends on | Nothing. `PBI-001` is the root blocker for `PBI-004`, `PBI-012`, `PBI-018`, `PBI-019`. |
| Blocks | `MS-02`…`MS-13`; `CDG-01` ("Safe to charge?") which `10-DELIVERY-WAVES.md:266` records as **failing by default today** |

---

## Goal

Make authorization on the Express API surface **declarative, measured, and non-regressable**: one machine-readable policy that classifies every `/api/*` route, one static scanner that proves each registration matches its classification, one CI-attached assertion so the gap can only shrink, and one anonymous probe that proves legitimate public access is never broken.

**Architecture**

Two new pure modules plus one test script, then route-group-by-route-group guard insertion:

1. `src/server/routeAuthPolicy.ts` — the *contract*: a data table naming every route and its required class (`public` / `dev-gated` / `auth` / `role` / `tenant-scoped` / `review-guest` / `deferred`). Type-only imports, zero runtime dependencies, exactly like `src/server/authGuard.ts`.
2. `src/server/routeAuthParity.ts` — a pure function that parses the text of `server.ts` and returns findings where reality diverges from the policy.
3. `scripts/route-auth-parity.test.ts` — `node:test` runner over those two modules; run with `npx tsx`.
4. Existing guards are reused, never re-implemented: `requireAuth()` (`server.ts:502`) and `adminRequireRole()` (`server.ts:484`), both of which delegate to `createRequireAuth` / `createRequireRole` (`src/server/authGuard.ts:89,113`).

**Tech Stack:** Node 22, Express 5 (`express ^5.2.1`), TypeScript strict, `firebase-admin ^14.5.0` (type-only in the new modules), `tsx ^4.23.15` as the test loader, `node:test` + `node:assert/strict`, Playwright (`@playwright/test ^1.63.0`) for the guest regression proof.

## Global Constraints

- **Express 5, single process.** `server.ts` is bundled to `dist/server.cjs` by `npm run build`; there is no second server. All work lands in `server.ts` — do not split routes into a router package (AGENTS.md §12).
- **Guard factories, verbatim:**
  - `const requireAuth = (): express.RequestHandler => { … }` — `server.ts:502`. It is a **factory**: mount it as `requireAuth()`, never `requireAuth`.
  - `const adminRequireRole = (roles: readonly string[]): express.RequestHandler => { … }` — `server.ts:484`.
  - Both return `500 { error: 'Firebase Admin not initialized' }` when `adminApp` or `getDb()` is null (`server.ts:487-490,505-508`), and both build `AuthGuardDeps` per request: `{ verifyToken: (idToken) => adminApp!.auth().verifyIdToken(idToken), resolveIdentity: (decoded) => resolveRequesterIdentity(decoded, { db }) }` (`server.ts:491-494,509-512`).
- **Error contract already exists — do not invent a second one.** `createRequireAuth` answers `401 { error: 'missing bearer token' }` (`authGuard.ts:94`) and `401 { error: 'invalid or expired token' }` (`:101`); `createRequireRole` answers `403 { error: 'insufficient role' }` (`:127`). Bearer extraction is `/^Bearer\s+(\S+)$/i` (`:85`). **FEAT-ADM-001 §12 (FR-FEAT-ADM-002/003) specifies different bodies (`"Authentication required"` / `"Insufficient privileges"`) and §24 a `code: 'AUTH_REQUIRED'` field. The source is the arbiter (AGENTS.md §2): keep the existing strings. Changing them is an unrequested breaking change and is OUT OF SCOPE.** Record the spec contradiction rather than acting on it.
- **Role names verbatim:** `super_admin`, `tenant_admin`, `standard_user` (AGENTS.md §6). Two legacy aliases exist in code and must be preserved, not renamed: `SUPER_ADMIN_ROLES = ['super_admin', 'superadmin']` (`server.ts:372`, normalised at `:470`) and `'owner'`, which is accepted by `adminRequireRole(['tenant_admin', 'owner'])` at `server.ts:3299,3361,3424` and folded into `isTenantAdmin` at `server.ts:476`.
- **Identity resolution is claims-first; email is never an authorization input** (`server.ts:394-478`, doc comment at `:398-389`). Deny-by-default: `role: null` can never satisfy a role allow-list (`authGuard.ts:126`).
- **The four quality gates** (AGENTS.md §11) run before push/merge and their tails get pasted into the completion note:
  ```bash
  npx tsc --noEmit
  npx eslint "src/" --quiet
  npm run test:quality
  npm run security:scan
  ```
  Baseline measured 2026-10-08 on `master`: `npx tsc --noEmit` → exit `0`, no output. That is the bar; a red gate is not "already broken".
- **No new dependencies.** No Vitest, no Supertest, no Jest. `scripts/auth-guard.test.ts` and `scripts/search-authorization.test.ts` are the house pattern: `node:test` + `node:assert/strict` + injected fakes, run with `npx tsx <file>`. Never write `npm run test:security` in a tracked file — that script does not exist and `scripts/qa/verify-documented-scripts.mjs` exists precisely to fail such phantom claims (its `DOC_SURFACES` does not include `docs/plans/**`, so this document is not scanned, but the discipline still applies).
- **Tenant invariant:** the effective tenant for a guarded request comes from `req.auth.identity.tenantId` / `isSuperAdmin`, never from a query param, request body, or `x-tenant-id` header. Header trust today is a **non-production-only convenience** (`server.ts:5965-6010`); widening it is prohibited.
- **EPSG/geometry rules are not touched by this plan.** No coordinate, projection, buffer, or valuation-rate code is in scope. If a guard edit lands inside a `/api/planning/*` handler that also computes rates, delegate to `coctFY2025()` and change nothing else (AGENTS.md §5).
- **`FILE:` headers (AGENTS.md §8).** The two new `src/server/*.ts` modules and the new `scripts/*.ts`/`scripts/qa/*.mjs` files carry the full ~35–60-line `FILE:` skeleton; reference implementations in-repo are `src/server/authGuard.ts` (TypeScript) and `scripts/qa/verify-documented-scripts.mjs` (`.mjs`). Every edited file gets its header truthfully updated.
- **Secrets:** env vars appear in this plan by **name and purpose only**. Never paste a value. Files that must not be opened or committed: `credentials_export.md`, `seeded_credentials.json`, `mydatabase.db` (all untracked; verified 2026-10-08 with `git check-ignore -v credentials_export.md seeded_credentials.json` → `.gitignore:76` (`*.md` blanket) and `.gitignore:21` respectively).

---

## 1. Evidence — the measured gap (FACT, 2026-10-08)

### 1.1 The inventory you were told to start from is incomplete

`docs/specifications/evidence/endpoints.tsv` carries **99** records (`awk 'END{print NR}' docs/specifications/evidence/endpoints.tsv` → `99`; note the file has no trailing newline, so `wc -l` reports `98`). `server.ts` registers **103** `/api/*` routes. The TSV is missing exactly four:

| Route | `server.ts` line | Why the TSV missed it |
|---|---|---|
| `ALL /api/proxy` | 647 | registered with `app.all(...)`, outside the TSV's verb set |
| `ALL /api/cct-cadastre` (+ `/api/cct-cadastre/*splat`) | 824 | `app.all(...)` |
| `ALL /api/maps/elevation` | 4107 | `app.all(...)` |
| `GET /api/earth-engine/tiles/:layerOrYear/:z/:x/:y` | 5282 | array-of-paths registration |

**This matters more than it looks.** `/api/proxy` is the single most load-bearing public route on the platform, and it is invisible in the file the backlog tells the implementer to audit against (`05-PRODUCT-BACKLOG.md:75` "Audit all endpoints in `server.ts` against `endpoints.tsv`"). It is called **anonymously by the signed-out landing page** (`src/components/landing/HeroSection.tsx:621` builds `new URL("/api/proxy", window.location.origin)` and `:626` fetches it) and by the CoCT/Western-Cape providers whose own header states the design intent: "Live proxying routes exclusively through /api/proxy to maintain **zero-token client security**" (`src/services/geospatialProviders/CityOfCapeTownProvider.ts:41`; also `src/source_connectors/cctOpenDataClient.ts:444`, `src/geocodingService.ts:83`, `src/services/geospatialProviders/OpenGeoJsonProvider.ts:200`). Guarding it breaks the guest demo card *and* the map.

### 1.2 The census (the command that produced it)

Run from the repo root. It is read-only, prints counts, and is the calibration target for Task 2.

```bash
node - <<'EOF'
const fs=require("fs");
const lines=fs.readFileSync("server.ts","utf8").split(/\r?\n/);
const re=/^\s*app\.(get|post|put|patch|delete|all)\(/;
const routes=[]; lines.forEach((l,i)=>{ if(re.test(l)) routes.push({line:i+1,text:l.trim()}); });
for(let k=0;k<routes.length;k++) routes[k].next=(k+1<routes.length?routes[k+1].line:lines.length+1);
const api=routes.filter(r=>/\/api\//.test(r.text));
let A=[],R=[],H=[],N=[];
for(const r of api){
  const body=lines.slice(r.line-1,r.next-1).join("\n");
  const m=r.text.match(/^app\.(\w+)/)[1].toUpperCase();
  const paths=(r.text.match(/["']([^"']*)["']/g)||[]).join("|");
  const rec=`${m} ${paths} @${r.line}`;
  if(/adminRequireRole\(/.test(r.text)) R.push(rec);
  else if(/requireAuth\(\)/.test(r.text)) A.push(rec);
  else if(/verifyIdToken\(|enforceSearchAccess\(|resolvePlanningTenant\(/.test(body)) H.push(rec);
  else N.push(rec);
}
console.log("TOTAL /api:",api.length,"| requireAuth:",A.length,"| adminRequireRole:",R.length,
            "| handler-check:",H.length,"| none:",N.length);
EOF
```

Measured output on `master`, 2026-10-08 (`server.ts` is 8,060 lines):

```
TOTAL /api: 103 | requireAuth: 23 | adminRequireRole: 8 | handler-check: 16 | none: 56
```

**PROVENANCE / KNOWN LIMITATION of that command:** a route's "body" is the text up to the *next* registration, so a helper defined between two routes is attributed to the route above it. That is why `resolvePlanningTenant` (defined at `server.ts:5965`, i.e. after `/api/workspaces` at 5875) is credited to `/api/workspaces` and to the nine planning routes that call it. Task 2's scanner must exclude function-definition lines from handler-check detection; if the corrected scanner disagrees with `23/8/16/56`, the scanner is wrong, not the number — reconcile before writing assertions.

### 1.3 Bucket B — 8 role-guarded routes (already correct, they define the house style)

```
GET  /api/admin/auth-diagnostics      adminRequireRole(['super_admin'])               @2914
POST /api/admin/create-user           adminRequireRole(['tenant_admin','owner'])      @3299
POST /api/admin/invite                adminRequireRole(['tenant_admin','owner'])      @3361
POST /api/admin/force-password-reset  adminRequireRole(['tenant_admin','owner'])      @3424
GET  /api/admin/firebase-auth-users   adminRequireRole(['super_admin'])               @7421
GET  /api/admin/user-mismatch-report  adminRequireRole(['super_admin'])               @7443
POST /api/admin/fix-user-mismatch     adminRequireRole(['super_admin'])               @7652
POST /api/admin/sync-user-roles       adminRequireRole(['super_admin'])               @7761
```

### 1.4 Bucket D — the 56 routes with no detectable identity check

Grouped by the decision Task 1 encodes. **Line numbers are `server.ts:2026-10-08`.**

**D1 · must stay `public` (28)** — guest map / guest landing / dependency-free probe:

```
ALL  /api/proxy                                  @647    Landing.tsx guest proof card (HeroSection.tsx:621)
ALL  /api/cct-cadastre[/*splat]                  @824    legacy cadastre alias (cctOpenDataClient.ts:14)
GET  /api/health                                 @877    dependency-free probe (smoke-test-deployment.ts:121,
                                                          ConnectionHealthContext.tsx:100) — AGENTS.md §11/§12
GET  /api/places/nearby                          @2010   mapsLimiter only
GET  /api/streetview/static                      @2570   pdfGenerator.ts:452, StreetViewCard.tsx:61
GET  /api/map/static-thumbnail                   @2773   pdfGenerator.ts:468
GET  /api/property/streetview-availability       @2809   mapsLimiter only
GET  /api/context/weather                        @3559   EnvironmentalContext (public map overlay)
GET  /api/context/air-quality                    @3588   AirQualityPanel.tsx:65
GET  /api/context/fires                          @3719   FirmsFireProvider.ts:214-218
GET  /api/context/seismic                        @3786   map overlay — caller not located this pass (TBD, §1.6)
GET  /api/context/earth-observation              @3820   StacSentinelProvider.ts:23
POST /api/context/earth-observation              @3851   StacSentinelProvider.ts:23
GET  /api/map/style-config                       @3895   map boot — caller not located this pass (TBD, §1.6)
POST /api/maps/session                           @3909   mints the tile session token
GET  /api/maps/tiles/:session/:z/:x/:y           @3969   session-tokened; MapLibre XHR cannot carry a header
GET  /api/streetview/metadata                    @3998   mapsLimiter only
GET  /api/property/enrichment/:propertyId        @4465   parcel read used by the public detail surface
GET  /api/tiles/traffic/:z/:x/:y                 @4485   GoogleMapsSource.ts:88
GET  /api/tiles/properties/:z/:x/:y.pbf          @4492   MapPage.tsx:5067, WcgpSources.ts:76
GET  /api/tiles/:layerId/:z/:x/:y.pbf            @4680   MapPage.tsx:4873, WcgpSources.ts:130
GET  /api/layers/udz                              @4740   mapLayerRegistry.ts:370
GET  /api/earth-engine/status                    @5222   EarthEngineProvider.ts:70
GET  /api/earth-engine/catalog                   @5244   sibling metadata — caller not located (TBD, §1.6)
GET  /api/earth-engine/tiles/:layerOrYear|:layerId/:z/:x/:y  @5282  EarthEngineProvider.ts:136-291
ALL  /api/maps/elevation                         @4107   InsightPanel.tsx:111 (map panel, guest-reachable)
GET  /api/auth/status                            @2942   pre-sign-in probe; body is only `{ exists: boolean }`
GET  /api/planning/dossier/verify/:sha256        @6514   FEAT-ADM-001 §19 lists /verify/:sealId as PUBLIC
```

**D2 · `dev-gated` (3)** — registration is already conditional; they *mint* identity, so a bearer guard is impossible:

```
POST /api/auth/dev-login   @1032   registered only when ALLOW_DEV_LOGIN==='true' AND DEV_AUTH_USERS valid (server.ts:901,961)
POST /api/dev-login        @1033   same handler, same gate
POST /api/auth/seed-if-empty @3234 registered only when ALLOW_DEV_SEED==='true' AND BOOTSTRAP_SEED_USERS valid (server.ts:3178)
```
`FEAT-ADM-001` §8.3 / FR-FEAT-ADM-006 ("quarantine dev routes") is therefore **already satisfied** — these are 404 by default, not 401. Do not "fix" this. Task 1 records it as fact so a future agent does not re-litigate it.

**D3 · `role` required (1)**

```
POST /api/admin/bootstrap @2851   today: gated only by the ADMIN_BOOTSTRAP_SECRET shared secret
                                  (server.ts:2856-2865) and mints claims for any role in
                                  ASSIGNABLE_ROLES = ['standard_user','tenant_admin','super_admin'] (@2871)
```

**D4 · `tenant-scoped` (7)** — `/app/planning` + valuation studio, `planningLimiter` only, no identity at all. `docs/performance/01-ROUTE-INVENTORY.md:85` records PAGE-011 `/app/planning` as requiring an authenticated user (`AU+`), so these are private by product intent:

```
GET  /api/planning/accessibility/:id   @6065
GET  /api/planning/resilience/:id      @6079
GET  /api/planning/changes             @6091
GET  /api/planning/hotspots            @6108
GET  /api/planning/observatory/metrics @6165
POST /api/valuation/anomaly-scan       @6562
POST /api/valuation/appeal/generate-packet @6634
```
(The other nine planning routes are in bucket C because they call `resolvePlanningTenant(req)` — verified at `server.ts:6040,6053,6131,6142,6153,6182,6206,6231,6304`.)

**D5 · `auth` required (5)** — user/tenant-scoped work or metered spend, no identity:

```
POST /api/property/context/enrich @3457
POST /api/gisAgent                 @4745   handler receives `{ query, userId: profile?.uid, phase }` — identity FROM BODY
POST /api/agent/run                @4877   ctx from body: userId @4914, tenantId @4915 (falls back to 'anonymous'/'default')
POST /api/analytics/area-summary   @5319   (RadiusResultsPanel.tsx:85)
POST /api/analytics/bigquery       @5419   (AnalyticsPage.tsx:910 — an authenticated page)
```
`/api/agent/run` is the sharpest §6 violation in the file: *"Authentication ≠ authorization"* while `server.ts:4914-4916` accepts `tenantId` straight from the JSON body.

**D6 · `deferred` to a named owner (3)** — MCP. `PBI-012` (`05-PRODUCT-BACKLOG.md:59`) owns the outbound API-key guard; `15-NEXT-WORK-QUEUE.md:66` states the risk in one line ("Exposing MCP server without token authentication risks unmetered data scraping"). This plan does **not** invent a second auth scheme for MCP; it records the gap in the policy with an owner so the ratchet cannot silently widen.

```
GET  /api/mcp/sse      @5167
POST /api/mcp/messages @5211
POST /api/mcp/message  @5212
```

**D7 · `review-guest` — cost-bearing proxies or dossier surfaces whose guest-reachability is not proven either way (9):**

```
POST /api/context/property-dossier @3508   PropertySpatialContextCard.tsx:169 sends NO auth header today
POST /api/maps/solar          @4030   SolarPotentialPanel.tsx:67, InsightPanel.tsx:94
POST /api/maps/placesNearby   @4158   InsightPanel
POST /api/maps/autocomplete   @4243   OmniSearchPalette.tsx:469, useGooglePlaces.ts:115, PlacesAutocompleteInput.tsx:92
POST /api/maps/addressvalidation @4289 useAddressValidation.ts:50, AddressValidationPanel.tsx:60
POST /api/maps/places         @4336   useGooglePlaces.ts
GET  /api/maps/places/:placeId @4362  useGooglePlaces.ts
GET  /api/maps/places/photo/:photoName @4412
POST /api/maps/routes         @4437
```
`US-FEAT-ADM-03` (FEAT-ADM-001 §11) forbids login prompts for a guest who searches parcels, and `RISK-008` (`docs/planning/11-RISK-ASSUMPTION-DECISION-REGISTER.md:33`) is an *unmetered-token* risk, not an authz risk. The correct disposition is **evidence, not opinion**: Task 4's guest probe decides each of these, and no route in D7 may be flipped to `auth` in this campaign without a green guest run.

### 1.5 Why the inherited numbers are wrong, and why complexity is `L`

- `PBI-001` "Problem Statement: 76 of 99 Express API endpoints lack inline `requireAuth` guards" is **arithmetically consistent with a different question**: 99 (TSV rows) − 23 (`requireAuth()` only) = 76. It silently counts the 8 `adminRequireRole` and 16 handler-checked routes as unguarded and omits the 4 routes the TSV never saw.
- `FEAT-ADM-001:11` "23 of 99 endpoints guarded" has the same denominator defect.
- Measured truth: **103 routes, 31 guarded at registration (23 + 8), 16 verified inside the handler, 56 with no detectable identity check.** Of those 56, **28 must stay anonymous**, 3 are env-gated by design, 3 are owned by another backlog item, 9 need evidence before they can move, and **13 are the actual P0 exposure** (D3 = 1, D4 = 7, D5 = 5). 28 + 3 + 3 + 9 + 13 = 56.
- Complexity re-grade `M → L`: the guard insertion itself is small, but every D4/D5 route requires a **coordinated client change**, because the client does not send bearer tokens on those paths. `src/utils/apiConfig.ts` — the thing production builds rely on for cross-origin routing — rewrites **URLs only**; it never adds an `Authorization` header (`:88-113` fetch, `:120-138` XHR, whose header pass-through is explicitly untouched). `src/services/valuationAppealService.ts:367` and `src/agent-core/tools/neighborhoodProfile.ts:178` send `'x-tenant-id'` and no token. There is no central auth-header helper to compose (verified: bearer-token attachment appears ad hoc in `src/components/workspace/PropertyWorkspacePanel.tsx` and `src/lib/storage/azureStorageProvider.ts:94,154` only). AGENTS.md §18.2 forbids inventing the abstraction unless the change needs it; here 5+ call sites need it, so one small helper is in scope.

### 1.6 Open items carried as `TBD` (not guessed)

| Item | What is missing | Command the implementer runs first |
|---|---|---|
| `GET /api/map/style-config` @3895, `GET /api/earth-engine/catalog` @5244, `GET /api/context/seismic` @3786, `GET /api/property/streetview-availability` @2809, `GET /api/streetview/metadata` @3998, `GET /api/places/nearby` @2010 | I did not locate a client caller for each, so "public" is inferred from purpose (map boot / metadata) rather than proven from a call site. | `grep -rn "api/map/style-config\|api/earth-engine/catalog\|api/context/seismic\|api/property/streetview-availability\|api/streetview/metadata\|api/places/nearby" src scripts bin` |
| D7 Google proxies | Guest-reachability of Solar/Places/Routes panels on a signed-out `/app/map` is unproven. | Task 4, Step 5 (guest Playwright capture) |
| `/api/agent/run` HTTP callers | Whether `bin/capewise-mcp.ts` or `scripts/poc6-demo.ts` POST to it (AGENTS.md §13 says poc6 constructs the engine in-process, which would make the route client-free). | `grep -rn "api/agent/run" src bin scripts e2e-verification` |
| Whether `resolvePlanningTenant`'s non-production header fallback may be closed | `playwright.config.ts:53` boots `npx tsx server.ts` with `NODE_ENV` unset, so specs run on the **dev header path**. Making it fail-closed may break `e2e-verification/planning-intelligence.spec.ts`. | `grep -rn "planning" e2e-verification \| head -20` and one guest+auth Playwright run |
| `HYPOTHESIS` | "Guarding a route with `requireAuth()` yields 401 for anonymous callers" is *assumed* from `authGuard.ts:92-96` and is proven, not assumed, by Task 2 Step 4's in-process HTTP test. | — |

---

## 2. Classification table (the contract the scanner enforces)

Every route the implementer touches is in exactly one class. `Public` is a **safety property, not an oversight**.

| Class | Meaning | Guard required at registration | Scanner rule |
|---|---|---|---|
| `public` | must answer anonymously | none | presence of any guard (registration or in-handler) is a **`guard-on-public` finding** |
| `dev-gated` | registration is conditional on an env flag | none | entry must carry `reason` naming the flag; a guard is a `guard-on-public` finding |
| `auth` | any authenticated identity | `requireAuth(),` | missing it is an `unguarded-private` finding |
| `role` | specific claim role(s) | `adminRequireRole([...],)` | missing it, or role-list drift from the policy, is a finding |
| `tenant-scoped` | authenticated + tenant match | `requireAuth(),` **or** a named in-handler resolver that verifies | neither is an `unguarded-private` finding |
| `review-guest` | provisional public; needs a guest capture before it can become `auth` | none yet | the **count** may only shrink; a guard appearing on one is a `state-mismatch` finding (promotion is a policy edit, then a code edit) |
| `deferred` | known gap owned by another backlog ID | none yet | entry must carry `owner:`; the **count** may only shrink; a guard appearing is a `state-mismatch` finding |

**Two ratchets, two numbers (never conflated):**

- `UNGUARDED_GAP_CEILING = 13` — the D3/D4/D5 routes that must be guarded in *this* campaign (Task 5 closes 1, Task 6 closes 12 → the constant lands at `0`). Compared against `unguarded-private` findings.
- `HELD_REVIEW_CEILING = 12` — 9 `review-guest` + 3 `deferred` routes deliberately left unguarded **with a written owner or reason**. Compared against the policy count, so no future agent can quietly park a new gap here instead of fixing it.

**Ratchet invariant (the point of the whole exercise):** both ceilings may only ever be lowered, and any lowering must happen in the same commit that closes the gap. A test that can only stay green by adding exceptions is not a control.

---

## 3. Regression risks and how each is proved

| # | Risk | Severity | Proof |
|---|---|---|---|
| R1 | **Breaking legitimate anonymous access** — the audit that produced `docs/performance/01-ROUTE-INVENTORY.md:58` measures `/app/map` as guest-allowed (PAGE-006), and `/api/health` is the dependency-free probe (`AGENTS.md` §11/§12). A guard on D1 breaks the landing proof card, the map, tiles, PDFs, and the smoke test. | **CRITICAL — the single biggest risk in this plan** | Task 4 `scripts/qa/public-api-anonymous-probe.mjs` asserts each D1 route answers **non-401/403** with no `Authorization` header, plus `npx playwright test -c playwright.appmap.config.ts app-map-probe` whose existing assertion `expect(failed.length).toBe(0)` (`e2e-verification/app-map-probe.spec.ts:335`) turns any new guest 401 into a hard red |
| R2 | Breaking authenticated sessions because the client never sent a bearer token on those paths (`apiConfig.ts` adds none; `valuationAppealService.ts:367` sends `x-tenant-id`) | High | Task 6 Step 3 (client header helper) lands **before** the server guard in the same commit pair; the parity test cannot be satisfied without both |
| R3 | Breaking `npm run test:quality`, which already asserts on `server.ts` text: `check('api/planning-tenant-auth-wiring')` requires `resolvePlanningTenant`, `verifyIdToken`, `TENANT_MISMATCH`, `planningLimiter`, `assertPlanningId` within 6,000 chars before the pre-screen anchor, and `check('api/planning-require-bearer-strict')` requires the literal `Bearer token missing` and forbids the regex `/if\s*\(!idToken/` inside 3,200 chars of `const resolvePlanningTenant` (`src/services/planning/capewise-quality.regression.test.ts:366-397`) | High | Task 3 runs the suite after every server edit; Task 6 Step 4 keeps the `if (bearerToken.length === 0)` spelling and the existing message strings, and re-runs |
| R4 | Dev tooling / e2e red because the non-production header identity fallback disappears | Medium | Task 6 Step 5 makes the fallback **explicit** (`ALLOW_DEV_IDENTITY`) instead of implicit, default off, and re-runs the app-map Playwright config |
| R5 | Denying a legitimate role because `'owner'` is not in an allow-list, or `superadmin` spelling is normalised away | Medium | Task 1 encodes the exact role arrays; Task 2 asserts the parsed `adminRequireRole([...])` list **equals** the policy list; `scripts/auth-guard.test.ts` already covers `isSuperAdmin` bypass |
| R6 | 500 instead of 401 when `adminApp`/`getDb()` is null (`server.ts:487-490,505-508`) — a cold-start guard can look like an outage | Low/Medium | Task 2 Step 4 asserts 401 on the *no-header* path using injected deps, and the probe records status codes per route |
| R7 | Guarding MCP before `PBI-012`'s API-key scheme exists, silently breaking `bin/capewise-mcp.ts` | High if done | Explicitly **not in scope**; recorded as `deferred` with owner `PBI-012` (Task 1 Step 3) |
| R8 | Secret exposure while touching `admin/bootstrap` (`ADMIN_BOOTSTRAP_SECRET`) | High if done | Task 5 never logs or copies the secret; `npm run security:scan` (gitleaks) is a required gate; no value appears in the diff or in `.ai-memory` |

## Rollback strategy

Every route-group guard is its own commit, so rollback is `git revert <sha>` of one group — never a reset. Ordering is deliberate: enforcement (Tasks 1–4) ships **before** any behaviour change (Tasks 5–7), so if Tasks 5–7 are reverted the scanner still holds the line at the pre-existing state. The policy file's ratchet ceiling is the only mutable safety number; a revert restores it with the commit. `dist/server.cjs` is rebuilt by `npm run build`; the deployed Azure process (AGENTS.md §12) is redeployed with the previous `dist` artifact if a revert is needed — nothing in this plan touches Firestore rules, the DB schema, or `firebase.json`, so there is no data migration to unwind.

---

## 4. Tasks

- [ ] ### Task 0 — Re-establish the census before editing anything

**Files:** read-only (`server.ts`, `docs/specifications/evidence/endpoints.tsv`).

- [ ] **Step 1** — `git status` and `git rev-parse --abbrev-ref origin/HEAD` (AGENTS.md §11 trunk resolution). Create a branch off the resolved trunk: `git checkout -b feat/pbi-001-route-auth-parity`.
- [ ] **Step 2** — Run the §1.2 census command. Expected: `TOTAL /api: 103 | requireAuth: 23 | adminRequireRole: 8 | handler-check: 16 | none: 56`, or a *small* delta.
- [ ] **Step 3** — If the delta is non-zero, paste the diff of route lines into your first commit message body and treat §1.4's lists as PROPOSED for the affected routes only. Do not silently re-derive the whole table.
- [ ] **Step 4** — No commit (nothing changed).

- [ ] ### Task 1 — `routeAuthPolicy.ts`: the declarative contract

**Files:**
- Create: `src/server/routeAuthPolicy.ts`
- Test: `scripts/route-auth-policy.test.ts`
- Reference for header + style: `src/server/authGuard.ts:1-62` (full `FILE:` skeleton), types pattern `src/server/authGuard.ts:64-80`

**Interfaces:**
- Produces `type RouteAuthClass = 'public' | 'dev-gated' | 'auth' | 'role' | 'tenant-scoped' | 'review-guest' | 'deferred'`
- Produces `interface RouteAuthEntry { method: 'GET'|'POST'|'PUT'|'PATCH'|'DELETE'|'ALL'; path: string; cls: RouteAuthClass; roles?: readonly string[]; reason: string; evidence?: string; owner?: string }`
- Produces `const ROUTE_AUTH_POLICY: readonly RouteAuthEntry[]`
- Produces `const UNGUARDED_GAP_CEILING: number` and `const HELD_REVIEW_CEILING: number`
- Produces `function policyFor(method: string, path: string): RouteAuthEntry | undefined`

- [ ] **Step 1: Write the failing test**

```typescript
// scripts/route-auth-policy.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ROUTE_AUTH_POLICY,
  policyFor,
  type RouteAuthEntry,
} from '../src/server/routeAuthPolicy.ts';

test('policy covers the guest-critical routes as public', () => {
  for (const p of [
    'GET /api/health',
    'ALL /api/proxy',
    'GET /api/tiles/properties/{z}/{x}/{y}.pbf',
    'GET /api/map/static-thumbnail',
  ]) {
    const [method, path] = p.split(' ');
    assert.equal(policyFor(method, path)?.cls, 'public', `${p} must be public`);
  }
});

test('every non-auth entry carries a written reason', () => {
  const offenders = ROUTE_AUTH_POLICY
    .filter((e: RouteAuthEntry) => e.cls !== 'auth' && e.cls !== 'role' && !e.reason.trim())
    .map((e: RouteAuthEntry) => `${e.method} ${e.path}`);
  assert.deepEqual(offenders, [], 'unexplained policy entries');
});

test('deferred entries name an owner backlog id', () => {
  const offenders = ROUTE_AUTH_POLICY
    .filter((e: RouteAuthEntry) => e.cls === 'deferred' && !e.owner)
    .map((e: RouteAuthEntry) => `${e.method} ${e.path}`);
  assert.deepEqual(offenders, []);
});

test('role entries carry the exact claim allow-list', () => {
  const invite = policyFor('POST', '/api/admin/invite');
  assert.equal(invite?.cls, 'role');
  assert.deepEqual(invite?.roles, ['tenant_admin', 'owner']);
  const diag = policyFor('GET', '/api/admin/auth-diagnostics');
  assert.deepEqual(diag?.roles, ['super_admin']);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx tsx scripts/route-auth-policy.test.ts`
Expected: FAIL — module resolution error naming `src/server/routeAuthPolicy.ts` (tsx prints `Error: Cannot find module '…/src/server/routeAuthPolicy.ts'`; exact wording is tsx-version-dependent, the exit code is non-zero either way).

- [ ] **Step 3: Write minimal implementation**

Create `src/server/routeAuthPolicy.ts` with the full `FILE:` header, then:

```typescript
export type RouteAuthClass =
  | 'public' | 'dev-gated' | 'auth' | 'role' | 'tenant-scoped' | 'review-guest' | 'deferred';

export interface RouteAuthEntry {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'ALL';
  /** Express path exactly as written in server.ts (array routes use the first entry). */
  path: string;
  cls: RouteAuthClass;
  /** Required when cls === 'role'; must equal the adminRequireRole([...]) array verbatim. */
  roles?: readonly string[];
  reason: string;
  /** file:line that justifies the class — public and review-guest entries must cite one. */
  evidence?: string;
  /** Backlog id that owns the follow-up; required when cls === 'deferred'. */
  owner?: string;
}

/** Gaps this campaign must close (D3 1 + D4 7 + D5 5). Lower only in the commit that closes one. */
export const UNGUARDED_GAP_CEILING = 13;
/** Gaps deliberately parked with an owner or an evidence requirement (9 review-guest + 3 deferred). */
export const HELD_REVIEW_CEILING = 12;

export const ROUTE_AUTH_POLICY: readonly RouteAuthEntry[] = [
  // ---- D1: must answer anonymously. Guarding any of these is a DEFECT, not a hardening.
  { method: 'ALL',  path: '/api/proxy', cls: 'public',
    reason: 'CoCT/WC open-data proxy; signed-out landing proof card and zero-token map providers',
    evidence: 'src/components/landing/HeroSection.tsx:621; src/services/geospatialProviders/CityOfCapeTownProvider.ts:41' },
  { method: 'GET',  path: '/api/health', cls: 'public',
    reason: 'dependency-free health probe (AGENTS.md §11/§12)',
    evidence: 'scripts/smoke-test-deployment.ts:121; src/contexts/ConnectionHealthContext.tsx:100' },
  // …one entry per route in §1.4 D1 (28 total), each with its own evidence pointer…

  // ---- D2: env-gated by design. FEAT-ADM-001 §8.3 is already satisfied — 404, not 401.
  { method: 'POST', path: '/api/auth/dev-login', cls: 'dev-gated',
    reason: 'registered only when ALLOW_DEV_LOGIN==="true" AND DEV_AUTH_USERS validates; mints the token, so it cannot require one',
    evidence: 'server.ts:901,961' },

  // ---- D3..D5: the P0 exposure this campaign closes.
  { method: 'POST', path: '/api/admin/bootstrap', cls: 'role', roles: ['super_admin'],
    reason: 'mints custom claims; shared secret stays as a second factor, RBAC is the control',
    evidence: 'server.ts:2851,2856-2871' },
  { method: 'GET',  path: '/api/planning/accessibility/:id', cls: 'tenant-scoped',
    reason: 'PAGE-011 /app/planning requires an authenticated user',
    evidence: 'docs/performance/01-ROUTE-INVENTORY.md:85; server.ts:6065' },

  // ---- D7: provisional. May not become 'auth' without a green guest capture.
  { method: 'POST', path: '/api/maps/solar', cls: 'review-guest',
    reason: 'cost-bearing Google Solar proxy; guest-reachability of SolarPotentialPanel not proven',
    evidence: 'src/components/env/SolarPotentialPanel.tsx:67' },

  // ---- D6: owned elsewhere on purpose (PBI-012).
  { method: 'GET',  path: '/api/mcp/sse', cls: 'deferred', owner: 'PBI-012',
    reason: 'outbound MCP API-key guard is PBI-012 scope; inventing a second scheme here would diverge' },

  // ---- 31 already-guarded routes: 23 {cls:'auth'} + 8 {cls:'role', roles:[...]} entries,
  // ---- 16 {cls:'tenant-scoped'} handler-check entries. Enumerate all of them: the policy
  // ---- must account for 103/103 or Task 2 reports 'missing-from-policy' findings.
];

export function policyFor(method: string, path: string): RouteAuthEntry | undefined {
  const m = method.toUpperCase();
  return ROUTE_AUTH_POLICY.find((e) => e.method === m && e.path === path);
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx tsx scripts/route-auth-policy.test.ts`
Expected: PASS — `# pass 4`, `# fail 0`.

- [ ] **Step 5: Commit**

```bash
git add src/server/routeAuthPolicy.ts scripts/route-auth-policy.test.ts
git commit -m "feat(security): add declarative route authorization policy for PBI-001"
```

- [ ] ### Task 2 — Static parity scanner + failing test against real `server.ts`

**Files:**
- Create: `src/server/routeAuthParity.ts`
- Create: `scripts/route-auth-parity.test.ts`
- Consumes: `ROUTE_AUTH_POLICY`, `policyFor`, `UNGUARDED_GAP_CEILING`, `HELD_REVIEW_CEILING` (Task 1)
- Reference: parsing style of `src/services/planning/capewise-quality.regression.test.ts:366-380` (`readRepo('server.ts')` + string scan), `scripts/auth-guard.test.ts:56-135` (fakes + `runGuard`)

**Interfaces:**
- Produces `interface RouteRegistration { method: string; path: string; line: number; guard: 'requireAuth' | 'adminRequireRole' | 'handler-check' | 'none'; roles: string[] }`
- Produces `function parseRouteRegistrations(serverSource: string): RouteRegistration[]`
- Produces `type ParityFindingKind = 'unguarded-private' | 'guard-on-public' | 'missing-from-policy' | 'policy-not-in-source' | 'roles-mismatch' | 'state-mismatch' | 'ratchet-grown'`
- Produces `interface ParityFinding { kind: ParityFindingKind; route: string; line: number; detail: string }`
- Produces `function auditRouteParity(regs: RouteRegistration[], policy: readonly RouteAuthEntry[], gapCeiling: number, heldCeiling: number): ParityFinding[]`

- [ ] **Step 1: Write the failing test**

```typescript
// scripts/route-auth-parity.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  ROUTE_AUTH_POLICY,
  UNGUARDED_GAP_CEILING,
  HELD_REVIEW_CEILING,
  type RouteAuthEntry,
} from '../src/server/routeAuthPolicy.ts';
import {
  parseRouteRegistrations,
  auditRouteParity,
} from '../src/server/routeAuthParity.ts';

const SRC = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
const audit = (regs: ReturnType<typeof parseRouteRegistrations>) =>
  auditRouteParity(regs, ROUTE_AUTH_POLICY, UNGUARDED_GAP_CEILING, HELD_REVIEW_CEILING);

test('scanner reproduces the 2026-10-08 census', () => {
  const regs = parseRouteRegistrations(SRC);
  const by = (g: string) => regs.filter((r) => r.guard === g).length;
  assert.equal(regs.length, 103, 'api route count moved');
  assert.equal(by('requireAuth'), 23, 'requireAuth count moved');
  assert.equal(by('adminRequireRole'), 8, 'adminRequireRole count moved');
});

test('no public route carries a guard', () => {
  const offenders = audit(parseRouteRegistrations(SRC)).filter((f) => f.kind === 'guard-on-public');
  assert.deepEqual(offenders, [], `public routes were guarded: ${JSON.stringify(offenders)}`);
});

test('policy and source agree on the set of routes', () => {
  const kinds = audit(parseRouteRegistrations(SRC)).map((f) => f.kind);
  assert.ok(!kinds.includes('missing-from-policy'), 'a live route is absent from the policy');
  assert.ok(!kinds.includes('policy-not-in-source'), 'the policy names a route that no longer exists');
});

test('the held-gap ceiling is respected', () => {
  const kinds = audit(parseRouteRegistrations(SRC)).map((f) => f.kind);
  assert.ok(!kinds.includes('ratchet-grown'), 'a new gap was parked instead of closed');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx tsx scripts/route-auth-parity.test.ts`
Expected: FAIL on module resolution for `src/server/routeAuthParity.ts`.

- [ ] **Step 3: Write minimal implementation**

```typescript
// src/server/routeAuthParity.ts  (full FILE: header first)
import type { RouteAuthEntry } from './routeAuthPolicy';

const ROUTE_RE = /^\s*app\.(get|post|put|patch|delete|all)\(/;
/** A line that DEFINES a helper, so its body must not be credited to the preceding route. */
const FUNC_DEF_RE = /^\s*(export\s+)?(async\s+)?const\s+\w+\s*=\s*(async\s*)?\(/;

export interface RouteRegistration {
  method: string; path: string; line: number;
  guard: 'requireAuth' | 'adminRequireRole' | 'handler-check' | 'none';
  roles: string[];
}

export function parseRouteRegistrations(serverSource: string): RouteRegistration[] {
  const lines = serverSource.split(/\r?\n/);
  const hits: { line: number; text: string }[] = [];
  lines.forEach((l, i) => { if (ROUTE_RE.test(l)) hits.push({ line: i + 1, text: l.trim() }); });
  const out: RouteRegistration[] = [];
  hits.forEach((h, k) => {
    const end = k + 1 < hits.length ? hits[k + 1].line - 1 : lines.length;
    const method = h.text.match(/^app\.(\w+)/)![1].toUpperCase();
    const first = h.text.match(/["']([^"']+)["']/);
    if (!first || !first[1].startsWith('/api/')) return; // non-API static/SPA fallbacks
    const regLine = h.text;
    const body = lines.slice(h.line, end).filter((l) => !FUNC_DEF_RE.test(l)).join('\n');
    let guard: RouteRegistration['guard'] = 'none';
    const roles: string[] = [];
    const roleMatch = regLine.match(/adminRequireRole\(\[([^\]]*)\]\)/);
    if (roleMatch) {
      guard = 'adminRequireRole';
      roleMatch[1].split(',').forEach((s) => roles.push(s.trim().replace(/^['"]|['"]$/g, '')));
    } else if (/requireAuth\(\)/.test(regLine)) {
      guard = 'requireAuth';
    } else if (/verifyIdToken\(|enforceSearchAccess\(|resolvePlanningTenant\(/.test(body)) {
      guard = 'handler-check';
    }
    out.push({ method, path: first[1], line: h.line, guard, roles });
  });
  return out;
}

export type ParityFindingKind =
  | 'unguarded-private' | 'guard-on-public' | 'missing-from-policy'
  | 'policy-not-in-source' | 'roles-mismatch' | 'state-mismatch' | 'ratchet-grown';

export interface ParityFinding { kind: ParityFindingKind; route: string; line: number; detail: string }

export function auditRouteParity(
  regs: RouteRegistration[],
  policy: readonly RouteAuthEntry[],
  gapCeiling: number,
  heldCeiling: number
): ParityFinding[] {
  const findings: ParityFinding[] = [];
  const seen = new Set<string>();
  for (const r of regs) {
    const key = `${r.method} ${r.path}`;
    seen.add(key);
    const entry = policy.find((p) => p.method === r.method && p.path === r.path);
    if (!entry) {
      findings.push({ kind: 'missing-from-policy', route: key, line: r.line, detail: 'live route has no policy entry' });
      continue;
    }
    const guarded = r.guard !== 'none';
    if ((entry.cls === 'public' || entry.cls === 'dev-gated') && guarded) {
      findings.push({ kind: 'guard-on-public', route: key, line: r.line, detail: `${entry.cls} route now carries ${r.guard}` });
    }
    if ((entry.cls === 'review-guest' || entry.cls === 'deferred') && guarded) {
      findings.push({ kind: 'state-mismatch', route: key, line: r.line, detail: `${entry.cls} route is guarded; promote the policy entry in the same commit` });
    }
    if (entry.cls === 'role') {
      if (r.guard !== 'adminRequireRole') {
        findings.push({ kind: 'unguarded-private', route: key, line: r.line, detail: 'role route lacks adminRequireRole()' });
      } else if (entry.roles && r.roles.join(',') !== entry.roles.join(',')) {
        findings.push({ kind: 'roles-mismatch', route: key, line: r.line, detail: `source [${r.roles}] != policy [${entry.roles}]` });
      }
    }
    if (entry.cls === 'auth' && r.guard !== 'requireAuth') {
      findings.push({ kind: 'unguarded-private', route: key, line: r.line, detail: 'auth route has no requireAuth()' });
    }
    if (entry.cls === 'tenant-scoped' && !guarded) {
      findings.push({ kind: 'unguarded-private', route: key, line: r.line, detail: 'tenant-scoped route verifies nothing' });
    }
  }
  for (const p of policy) {
    if (!seen.has(`${p.method} ${p.path}`)) {
      findings.push({ kind: 'policy-not-in-source', route: `${p.method} ${p.path}`, line: 0, detail: 'policy names a dead route' });
    }
  }
  const openGaps = policy.filter((p) => p.cls === 'deferred' || p.cls === 'review-guest').length;
  if (openGaps > heldCeiling) {
    findings.push({ kind: 'ratchet-grown', route: 'policy', line: 0, detail: `${openGaps} held gaps exceed ceiling ${heldCeiling}` });
  }
  const unguarded = findings.filter((f) => f.kind === 'unguarded-private').length;
  if (unguarded > gapCeiling) {
    findings.push({ kind: 'ratchet-grown', route: 'source', line: 0, detail: `${unguarded} unguarded private routes exceed ceiling ${gapCeiling}` });
  }
  return findings;
}
```

- [ ] **Step 4: Add the behavioural 401/403 proof — in-process Express, no new dependencies**

Append to `scripts/route-auth-parity.test.ts`. This is the step that converts the §1.6 `HYPOTHESIS` into a FACT: it asserts *guard behaviour over real HTTP*, not guard text.

```typescript
import express from 'express';
import { createRequireAuth, createRequireRole, type AuthGuardDeps, type AuthedRequest } from '../src/server/authGuard.ts';
import type { DecodedIdToken } from 'firebase-admin/auth';

const DEPS: AuthGuardDeps = {
  verifyToken: async (t) => (t === 'good' ? ({ uid: 'u1' } as unknown as DecodedIdToken) : (() => { throw new Error('bad'); })()),
  resolveIdentity: async () => ({ role: 'standard_user', isSuperAdmin: false, tenantId: 'tenant_a' }),
};

async function withServer(routes: (app: express.Express) => void): Promise<string> {
  const app = express();
  routes(app);
  const srv = app.listen(0);
  await new Promise((r) => srv.once('listening', r));
  const addr = srv.address();
  return `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
}

test('an auth-guarded route answers 401 anonymously and 200 with a bearer token', async () => {
  const base = await withServer((app) => {
    app.get('/api/x', createRequireAuth(DEPS), (_req, res) => res.json({ ok: true }));
  });
  const anon = await fetch(`${base}/api/x`);
  assert.equal(anon.status, 401, 'anonymous request must be 401');
  assert.deepEqual(await anon.json(), { error: 'missing bearer token' });
  const authed = await fetch(`${base}/api/x`, { headers: { Authorization: 'Bearer good' } });
  assert.equal(authed.status, 200, 'valid bearer must pass');
});

test('a role-guarded route answers 403 for an under-privileged caller', async () => {
  const base = await withServer((app) => {
    app.get('/api/admin/x', createRequireRole(['super_admin'], DEPS), (_req, res) => res.json({ ok: true }));
  });
  const res = await fetch(`${base}/api/admin/x`, { headers: { Authorization: 'Bearer good' } });
  assert.equal(res.status, 403);
  assert.deepEqual(await res.json(), { error: 'insufficient role' });
});

test('guard attaches req.auth for downstream tenant checks', async () => {
  let captured: string | undefined;
  const base = await withServer((app) => {
    app.get('/api/y', createRequireAuth(DEPS), (req, res) => {
      captured = (req as AuthedRequest).auth.identity.tenantId ?? undefined;
      res.json({ ok: true });
    });
  });
  await fetch(`${base}/api/y`, { headers: { Authorization: 'Bearer good' } });
  assert.equal(captured, 'tenant_a');
});
```

- [ ] **Step 5: Run the parity test and read the findings**

Run: `npx tsx scripts/route-auth-parity.test.ts`
Expected: **the census test and the behavioural tests PASS; the parity assertions may FAIL with `unguarded-private` findings for exactly the D3/D4/D5 routes.** If any `guard-on-public`, `missing-from-policy`, or `policy-not-in-source` finding appears, fix Task 1/Task 2 (that is a modelling error, not a security gap). Do not lower `UNGUARDED_GAP_CEILING` or `HELD_REVIEW_CEILING` to make red tests green.

- [ ] **Step 6: Commit**

```bash
git add src/server/routeAuthParity.ts scripts/route-auth-parity.test.ts src/server/routeAuthPolicy.ts
git commit -m "feat(security): add static route authorization parity scanner with 401/403 proof"
```

- [ ] ### Task 3 — Attach the scanner to CI through `test:quality` (no workflow edit)

**Files:**
- Modify: `src/services/planning/capewise-quality.regression.test.ts` — add one `check(...)` block in the `main()` sequence, immediately after the existing `api/admin-auth-diagnostics-rbac` check (≈ line 400); extend the `FILE:` header `CHANGE NOTES` and the numbered check inventory.
- Reference: `check()` and `readRepo()` at `capewise-quality.regression.test.ts:123-139`; CI runs this file verbatim (`.github/workflows/ci.yml:96` → `npx tsx src/services/planning/capewise-quality.regression.test.ts`).

**Interfaces:** consumes `parseRouteRegistrations`, `auditRouteParity`, `ROUTE_AUTH_POLICY`, `UNGUARDED_GAP_CEILING`, `HELD_REVIEW_CEILING`.

- [ ] **Step 1: Write the failing assertion** — add to the import block and the checks:

```typescript
import {
  parseRouteRegistrations,
  auditRouteParity,
} from '../../server/routeAuthParity';
import {
  ROUTE_AUTH_POLICY,
  UNGUARDED_GAP_CEILING,
  HELD_REVIEW_CEILING,
} from '../../server/routeAuthPolicy';
```

```typescript
  // 14d. PBI-001: route authorization parity — the guard-coverage ratchet.
  await check('api/route-authorization-parity', () => {
    const src = readRepo('server.ts');
    const regs = parseRouteRegistrations(src);
    const findings = auditRouteParity(
      regs, ROUTE_AUTH_POLICY, UNGUARDED_GAP_CEILING, HELD_REVIEW_CEILING
    );
    const structural = findings.filter((f) =>
      f.kind === 'guard-on-public' || f.kind === 'missing-from-policy' || f.kind === 'policy-not-in-source'
    );
    assert.deepEqual(structural, [], `policy/source drift: ${JSON.stringify(structural)}`);
    const open = findings.filter((f) => f.kind === 'unguarded-private');
    assert.ok(
      open.length <= UNGUARDED_GAP_CEILING,
      `unguarded private routes grew to ${open.length} (ceiling ${UNGUARDED_GAP_CEILING}): ${open.map((f) => f.route).join(', ')}`
    );
    console.log(
      `      parity: ${regs.length} /api routes, ${open.length} open private gaps ` +
      `(ceiling ${UNGUARDED_GAP_CEILING}), held ${ROUTE_AUTH_POLICY.filter(
        (p) => p.cls === 'deferred' || p.cls === 'review-guest'
      ).length} (ceiling ${HELD_REVIEW_CEILING})`
    );
  });
```

- [ ] **Step 2: Run to verify it fails while the ratchet is not yet encoded**

Run: `npm run test:quality`
Expected: `FAIL api/route-authorization-parity :: policy/source drift: …` on the first run *if* Task 1 omitted any of the 103 routes (that is the point of the drift check). Once Tasks 1–2 are consistent, it must print the `parity: 103 /api routes, 13 open private gaps (ceiling 13), held 12 (ceiling 12)` line and `PASS`.

- [ ] **Step 3: Fix the policy, not the assertion, then re-run**

Run: `npm run test:quality`
Expected: `0 failed` for the whole suite. If `api/planning-tenant-auth-wiring` or `api/planning-require-bearer-strict` now fails, you moved or renamed text those checks anchor on — restore the text (risk R3), do not edit those checks.

- [ ] **Step 4: Commit**

```bash
git add src/services/planning/capewise-quality.regression.test.ts
git commit -m "test(security): enforce route authorization parity ratchet in the quality regression suite"
```

- [ ] ### Task 4 — Prove legitimate anonymous access still works

**Files:**
- Create: `scripts/qa/public-api-anonymous-probe.mjs` (full `FILE:` skeleton; shape reference `scripts/qa/verify-documented-scripts.mjs`)
- Consumes: nothing new; plain global `fetch` (Node 22)
- Existing harness reused: `e2e-verification/app-map-probe.spec.ts` (records every request + response status at `:126-155` and asserts `failed.length === 0` at `:335`), `playwright.appmap.config.ts` (`testMatch: ['app-map-*.spec.ts', …]`, `baseURL` from env, deliberately **no** `webServer` — you start the server).

- [ ] **Step 1: Write the probe**

```javascript
// scripts/qa/public-api-anonymous-probe.mjs
// Routes that MUST answer an anonymous caller. A 401/403 here is a P1 regression.
const BASE = process.env.QA_BASE_URL || 'http://127.0.0.1:3000';
const PUBLIC_READS = [
  ['GET', '/api/health'],
  ['GET', '/api/proxy?url=https://sampleserver6.arcgisonline.com/arcgis/rest/services/USA/MapServer?f=json'],
  ['GET', '/api/map/style-config'],
  ['GET', '/api/layers/udz'],
  ['GET', '/api/earth-engine/status'],
  ['GET', '/api/earth-engine/catalog'],
  ['GET', '/api/context/weather?lat=-33.92&lon=18.42'],
  ['GET', '/api/context/air-quality?lat=-33.92&lon=18.42'],
  ['GET', '/api/context/fires?lat=-33.92&lon=18.42'],
  ['GET', '/api/context/seismic?lat=-33.92&lon=18.42'],
  ['GET', '/api/tiles/traffic/10/513/342'],
  ['GET', '/api/tiles/properties/10/513/342.pbf'],
  ['GET', '/api/map/static-thumbnail?bbox=18.42,-33.93,18.43,-33.92&size=400x300'],
  ['GET', '/api/streetview/static?lat=-33.92&lon=18.42&size=400x300'],
  ['GET', '/api/property/streetview-availability?lat=-33.92&lon=18.42'],
  ['GET', '/api/places/nearby?lat=-33.92&lon=18.42&type=restaurant'],
  ['GET', '/api/auth/status'],
  ['GET', '/api/search?q=retreat'],
];

let worst = 0;
for (const [method, pathWithQuery] of PUBLIC_READS) {
  const res = await fetch(`${BASE}${pathWithQuery}`, { method });
  const denied = res.status === 401 || res.status === 403;
  if (denied) worst += 1;
  console.log(`${denied ? 'DENIED' : 'ok    '} ${method} ${pathWithQuery} -> ${res.status}`);
}
console.log(`\n${worst === 0 ? 'PASS' : 'FAIL'} - ${worst} public route(s) refused an anonymous caller.`);
process.exit(worst === 0 ? 0 : 1);
```

- [ ] **Step 2: Start the server and run the probe (this is the pre-change baseline)**

```bash
npm run dev        # tsx server.ts, port 3000 (playwright.config.ts:53 uses the same command)
node scripts/qa/public-api-anonymous-probe.mjs
```
Expected: all `ok`, `PASS - 0 public route(s) refused an anonymous caller.` Any `DENIED` before you changed anything is a pre-existing product bug: report it, do not fold it into this plan's commits.

- [ ] **Step 3: Guest browser proof**

```bash
npx playwright test -c playwright.appmap.config.ts app-map-probe
```
Expected: PASS. Its `expect(failed.length).toBe(0)` fails the moment a guest `/app/map` session sees a 4xx — the strongest available guarantee that `US-FEAT-ADM-03` ("a public guest can search parcels and view the map without a login prompt") survives every later task.

- [ ] **Step 4: Resolve the six TBD classifications from §1.6** with the grep in that table; set each D1 entry's `evidence:` to the real call site, or move it to `review-guest` if it has no client caller and its purpose is not map boot. Record each decision in the commit body.

- [ ] **Step 5: Commit**

```bash
git add scripts/qa/public-api-anonymous-probe.mjs src/server/routeAuthPolicy.ts scripts/route-auth-policy.test.ts
git commit -m "test(security): add anonymous public-surface probe and settle guest-route classifications"
```

- [ ] ### Task 5 — Smallest real guard: `/api/admin/bootstrap` → `super_admin`

**Files:**
- Modify: `server.ts:2851` (registration line only)
- Test: `scripts/route-auth-parity.test.ts` (policy state flips from `role`-missing to satisfied)
- Preserved: `ADMIN_BOOTSTRAP_SECRET` check at `server.ts:2856-2865` stays — defence in depth, not a duplicate. **Never log, echo, or commit the secret value.**

- [ ] **Step 1 — flip the policy expectation and watch it fail.** In `scripts/route-auth-policy.test.ts` add:

```typescript
test('/api/admin/bootstrap is role-gated, not secret-only', () => {
  assert.deepEqual(policyFor('POST', '/api/admin/bootstrap')?.roles, ['super_admin']);
  const src = require('node:fs').readFileSync('server.ts', 'utf8').split('\n');
  const line = src.find((l: string) => l.includes("'/api/admin/bootstrap'"));
  assert.match(line as string, /adminRequireRole\(\['super_admin'\]\)/, 'bootstrap is not RBAC-gated');
});
```
Run: `npx tsx scripts/route-auth-policy.test.ts`
Expected: FAIL — `AssertionError … bootstrap is not RBAC-gated`.

- [ ] **Step 2 — minimal implementation.** One edit, preserving argument order (`limiter` → `guard` → handler) and the `FILE:` header's CHANGE NOTES:

```typescript
// before (server.ts:2851)
app.post('/api/admin/bootstrap', async (req, res) => {
// after
app.post('/api/admin/bootstrap', adminRequireRole(['super_admin']), async (req, res) => {
```

- [ ] **Step 3 — run the guards.**
`npx tsc --noEmit` → exit 0. `npx eslint "src/" --quiet` → clean. `npx tsx scripts/route-auth-parity.test.ts` → the `unguarded-private` finding for `POST /api/admin/bootstrap` disappears; gap count drops by 1.

- [ ] **Step 4 — confirm the secret path is untouched.** `grep -n "bootstrapSecret\|ADMIN_BOOTSTRAP_SECRET" server.ts` still shows the 503-when-unconfigured and 403-on-mismatch branches. Confirm no secret value appears in `git diff`.

- [ ] **Step 5 — commit.**

```bash
git add server.ts scripts/route-auth-policy.test.ts
git commit -m "fix(security): require super_admin role on /api/admin/bootstrap alongside its secret"
```

- [ ] ### Task 6 — Close the D4/D5 private-data and spend routes (server **and** client together)

**Files:**
- Modify: `server.ts` registrations `@6065, @6079, @6091, @6108, @6165` (planning reads), `@6562, @6634` (valuation), `@4745` (`/api/gisAgent`), `@4877` (`/api/agent/run`), `@5319, @5419` (analytics), `@3457` (`/api/property/context/enrich`)
- Modify: `src/services/valuationAppealService.ts:363-390` (adds the bearer header it currently omits; today only `'x-tenant-id'` at `:367`)
- Create: `src/utils/authedFetch.ts` — one small helper (justified by ≥5 call sites, AGENTS.md §18.2; the interceptor deliberately adds no Authorization header, `apiConfig.ts:88-138`)
- Modify: `src/components/ai/GisAgentPanel.tsx:108` and `src/components/map/RadiusResultsPanel.tsx:85` — replace the body/header-supplied identity with the token
- Test: `scripts/route-auth-parity.test.ts`, `e2e-verification/planning-intelligence.spec.ts` (observation only)
- **Do not modify:** `resolvePlanningTenant` (`server.ts:5965-6010`) — those checks are already present and two `test:quality` assertions pin its exact text (§1.5/R3). Mounting `requireAuth()` on D4 adds a second, *unconditional* gate in front of the conditional dev fallback; that is the intended hardening.

**Interfaces:**
- Consumes `requireAuth()` (`server.ts:502`), `req.auth: { decodedToken, identity }` (`authGuard.ts:70-75`), `RequesterIdentity { role, isSuperAdmin, tenantId }` (`:64-68`)
- Produces `authedFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>` — attaches `Authorization: Bearer <currentUser idToken>` when a Firebase user exists, otherwise behaves exactly like `fetch`

- [ ] **Step 1 — failing parity assertions.** In `scripts/route-auth-parity.test.ts`:

```typescript
test('D4/D5 private routes carry requireAuth()', () => {
  const regs = parseRouteRegistrations(SRC);
  const wanted = [
    'GET /api/planning/accessibility/:id', 'GET /api/planning/resilience/:id',
    'GET /api/planning/changes', 'GET /api/planning/hotspots', 'GET /api/planning/observatory/metrics',
    'POST /api/valuation/anomaly-scan', 'POST /api/valuation/appeal/generate-packet',
    'POST /api/gisAgent', 'POST /api/agent/run',
    'POST /api/analytics/area-summary', 'POST /api/analytics/bigquery',
    'POST /api/property/context/enrich',
  ];
  for (const w of wanted) {
    const [method, path] = w.split(' ');
    const reg = regs.find((r) => r.method === method && r.path === path);
    assert.ok(reg, `${w} not found in server.ts`);
    assert.equal(reg!.guard, 'requireAuth', `${w} must be registered with requireAuth()`);
  }
});
```
Run: `npx tsx scripts/route-auth-parity.test.ts`
Expected: FAIL on the first wanted route, `… must be registered with requireAuth` — `operator == 'none'`.

- [ ] **Step 2 — create the client helper first** (so no commit ever ships a guarded route with an unauthenticated caller):

```typescript
// src/utils/authedFetch.ts — full FILE: header, then:
import { getAuth } from 'firebase/auth';
import { app } from '../lib/firebase';           // use the app's existing exported init, verify the symbol
import { resolveApiUrl } from './apiConfig';

export async function authedFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const user = getAuth(app).currentUser;
  const headers = new Headers(init.headers ?? {});
  if (user && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${await user.getIdToken()}`);
  }
  const url = typeof input === 'string' ? resolveApiUrl(input) : input;
  return fetch(url, { ...init, headers });
}
```
**Verify before writing:** the exported Firebase app symbol and its path (`grep -rn "initializeApp" src/lib src/contexts`) and that `firebase/auth` is already a dependency. If the app instance is not exported, export it in this same commit rather than duplicating `initializeApp()` in a helper.

- [ ] **Step 3 — migrate the callers.** Example for the valuation pair:

```typescript
// src/services/valuationAppealService.ts:363-368 — before
const response = await fetch('/api/valuation/appeal/generate-packet', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'x-tenant-id': payload.tenantId || 'capewise-default-tenant'
// after — the token is the identity signal; x-tenant-id stays only as a hint the server may reject
const response = await authedFetch('/api/valuation/appeal/generate-packet', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'x-tenant-id': payload.tenantId || 'capewise-default-tenant'
```
Repeat for the other nine `fetch('/api/…')` sites found by `grep -rn "fetch('/api/" src` intersected with this task's route list. Then run `npx tsc --noEmit` → exit 0.

- [ ] **Step 4 — add the guards, one line per route.** Each registration gains `requireAuth(),` after the limiter and before the handler, preserving existing limiter names:

```typescript
// server.ts:6065 before
app.get('/api/planning/accessibility/:id', planningLimiter, async (req, res) => {
// after
app.get('/api/planning/accessibility/:id', planningLimiter, requireAuth(), async (req, res) => {
```

For `/api/agent/run` (`server.ts:4877`) also stop trusting the body — replace lines 4913-4917 with identity derived from the verified request:

```typescript
        {
          userId: (req as AuthedRequest).auth.decodedToken.uid,
          tenantId: (req as AuthedRequest).auth.identity.tenantId ?? 'default',
          sessionId: String(typeof body.sessionId === 'string' ? body.sessionId : 'cli').slice(0, 64),
          traceId: crypto.randomUUID(),
          budgetRemainingCent: 200,
        }
```
`/api/gisAgent` (`server.ts:4745`) gets the same treatment for `userId` (`GisAgentPanel.tsx:11` documents that the client currently puts `profile?.uid` in the body). Do **not** change what these handlers compute — only where identity comes from (AGENTS.md §18.2; `computeValuationMatrix`/`coctFY2025()` paths are untouched).

- [ ] **Step 5 — dev identity stays explicit, never implicit.** `server.ts:5971-5978` and `:5985-5990` fall back to header identity whenever `NODE_ENV !== 'production'`, which is what `playwright.config.ts:53` runs. Gate that fallback on `ALLOW_DEV_IDENTITY === 'true'` (name only, no value anywhere) so local runs opt in deliberately, and re-run Task 4 Step 3 if any e2e spec depended on it (risk R4).

- [ ] **Step 6 — run everything.**

```bash
npx tsx scripts/route-auth-parity.test.ts   # wanted routes green; unguarded-private findings drop 13 -> 1
npm run test:quality                        # 0 failed, incl. the two resolvePlanningTenant text checks
npx eslint "src/" --quiet                   # clean
npx tsc --noEmit                            # exit 0
node scripts/qa/public-api-anonymous-probe.mjs   # still PASS, 0 denied
```

- [ ] **Step 7 — commit (two commits, server and client separable).**

```bash
git add src/utils/authedFetch.ts src/services/valuationAppealService.ts src/components/ai/GisAgentPanel.tsx src/components/map/RadiusResultsPanel.tsx
git commit -m "feat(client): attach Firebase bearer tokens to planning, valuation and analytics calls"
git add server.ts scripts/route-auth-parity.test.ts src/server/routeAuthPolicy.ts
git commit -m "fix(security): require authentication on planning reads, valuation packs, agent and analytics routes"
```

- [ ] **Step 8 — lower the ratchet** to the new gap count in `src/server/routeAuthPolicy.ts` (`UNGUARDED_GAP_CEILING` 13 → 1, then 1 → 0 once Task 5's role route is confirmed) and commit `chore(security): lower route authorization parity gap ceiling to 0`. A ceiling nobody lowers is how a P0 stays open.

- [ ] ### Task 7 — Tenant-match guard factory (`GATE-05` coverage for guarded handlers)

**Files:**
- Modify: `src/server/authGuard.ts` (append one factory after `createRequireRole`, `:133`; update its `KEY ELEMENTS` + `CHANGE NOTES` header)
- Test: `scripts/auth-guard.test.ts` (add cases; house fakes `makeReq`/`makeRes`/`runGuard` at `:56-135`)

**Interfaces:**
- Produces `createRequireSameTenant<T>(readTenantId: (req: Request) => string | undefined | null, deps: AuthGuardDeps): RequestHandler` — authenticate, then `403 { error: 'tenant mismatch' }` unless `identity.isSuperAdmin` or `identity.tenantId === readTenantId(req)`; where `readTenantId` returns nothing, pass through (the handler stays scoped by the verified identity, mirroring `enforceSearchAccess`'s semantics at `authGuard.ts:167`).

- [ ] **Step 1 — failing tests** (append to `scripts/auth-guard.test.ts`, following its existing fake style):

```typescript
test('same-tenant guard passes the owner and 403s a cross-tenant caller', async () => {
  const deps: AuthGuardDeps = {
    verifyToken: async () => DECODED,
    resolveIdentity: async () => ({ role: 'standard_user', isSuperAdmin: false, tenantId: 'tenant_a' }),
  };
  const cross = await runGuard(
    createRequireSameTenant(() => 'tenant_b', deps),
    { headers: { authorization: 'Bearer whatever' } }
  );
  assert.equal(cross.status, 403);
  assert.deepEqual(cross.body, { error: 'tenant mismatch' });

  const own = await runGuard(
    createRequireSameTenant(() => 'tenant_a', deps),
    { headers: { authorization: 'Bearer whatever' } }
  );
  assert.equal(own.nextCalled, true);
});

test('super_admin satisfies the same-tenant guard across tenants', async () => {
  const deps: AuthGuardDeps = {
    verifyToken: async () => DECODED,
    resolveIdentity: async () => ({ role: 'super_admin', isSuperAdmin: true, tenantId: null }),
  };
  const out = await runGuard(createRequireSameTenant(() => 'tenant_b', deps), {
    headers: { authorization: 'Bearer whatever' },
  });
  assert.equal(out.nextCalled, true);
});
```

- [ ] **Step 2 — run to verify it fails.** `npx tsx scripts/auth-guard.test.ts` → FAIL, `createRequireSameTenant is not a function`.
- [ ] **Step 3 — minimal implementation** in `src/server/authGuard.ts`:

```typescript
export function createRequireSameTenant<T>(
  readTenantId: (req: Request) => string | undefined | null,
  deps: AuthGuardDeps
): RequestHandler {
  const authenticate = createRequireAuth(deps);
  return (req: Request, res: Response, next: NextFunction) => {
    authenticate(req, res, (err?: unknown) => {
      if (err) { next(err); return; }
      if (res.headersSent) return;
      const { identity } = (req as AuthedRequest).auth;
      const requested = readTenantId(req);
      if (!requested || identity.isSuperAdmin || identity.tenantId === requested) {
        next();
        return;
      }
      res.status(403).json({ error: 'tenant mismatch' });
    });
  };
}
```
- [ ] **Step 4 — run to verify it passes.** `npx tsx scripts/auth-guard.test.ts` → all cases green, exit 0.
- [ ] **Step 5 — adopt it on ONE route** so the factory ships with a real consumer instead of an unused abstraction: `app.get('/api/workspaces', requireAuth(), …)` at `server.ts:5875` becomes `app.get('/api/workspaces', requireAuth(), createSameTenantWorkspace(...), …)`, reading the workspace's tenant from the route's own input rather than trusting the handler. Note that `createRequireSameTenant` needs the `AuthGuardDeps` pair the same way `requireAuth()` does (`server.ts:509-512`), so the in-`startServer` wrapper factory must be defined next to `requireAuth` (`server.ts:502`) and not imported cold. Do not migrate further routes in this task.
- [ ] **Step 6 — commit.**

```bash
git add src/server/authGuard.ts scripts/auth-guard.test.ts server.ts
git commit -m "feat(security): add createRequireSameTenant guard and adopt it on /api/workspaces"
```

- [ ] ### Task 8 — Close-out: gates, docs pass, session memory

**Files:** `AGENTS.md` §15 freshness entry (only if a documented contract moved), the `FILE:` headers of every file edited above, `docs/features/administration/FEAT-ADM-001-route-authorization-parity.md` §7/§36 (the spec's counts are stale — §1.5), `.ai-memory/security/<…>.md` (AGENTS.md §11 step 2, §18.7 domain-first taxonomy).

- [ ] **Step 1 — full gate set, paste the tails:**

```bash
npx tsc --noEmit
npx eslint "src/" --quiet
npm run test:quality
npm run security:scan
npm run build
node scripts/qa/public-api-anonymous-probe.mjs
npx playwright test -c playwright.appmap.config.ts app-map-probe
```
`GATE-14` requires the build to be clean (12-QUALITY-GATES.md:33). `security:scan` is gitleaks — zero findings expected; if it flags `credentials_export.md` / `seeded_credentials.json`, they are untracked and ignored (§1 Global Constraints), so the fix is a `.gitleaks.toml`/path question for the operator, not a code edit here.
- [ ] **Step 2 — phantom-script check:** `node scripts/qa/verify-documented-scripts.mjs` → `PASS - all N documented npm script(s) exist`.
- [ ] **Step 3 — docs pass via the `docs-writer` agent** (AGENTS.md §11 completion protocol): update FEAT-ADM-001 §7 "Current CapeWise State" with the 103/31/16/56 census and the pointer to `src/server/routeAuthPolicy.ts` instead of restating counts; update `docs/engineering/domains/tenancy-and-authorization.md` with the guard-parity contract (that doc is `CANONICAL-FOR: server.ts`, currently `LAST-VERIFIED: 2026-10-02`).
- [ ] **Step 4 — one `.ai-memory` note** recording: the corrected census command, the `endpoints.tsv` blind spot for `app.all`, that `apiConfig.ts` never adds an Authorization header (the reason server guards need client work), and every gate tail actually run.
- [ ] **Step 5 — diff hygiene** (`git status`, `git diff --stat`) then push the branch and open the PR against the dynamically resolved trunk. No commits on `master`.

---

## 5. Definition of Done

- [ ] `src/server/routeAuthPolicy.ts` accounts for **all 103** `/api/*` registrations; the scanner reports zero `missing-from-policy` and zero `policy-not-in-source`.
- [ ] `api/route-authorization-parity` runs inside `npm run test:quality`, therefore inside CI (`ci.yml:96`), with `UNGUARDED_GAP_CEILING` **lowered** from the 2026-10-08 measurement of 13 open private gaps (and `HELD_REVIEW_CEILING` never raised above 12).
- [ ] Zero unauthenticated private endpoints remain in buckets D3/D4/D5 (`MS-01` acceptance: "`requireAuth` + role check on every private Express route; scanner reports zero unauthenticated private endpoints").
- [ ] **`node scripts/qa/public-api-anonymous-probe.mjs` → `PASS - 0` and `npx playwright test -c playwright.appmap.config.ts app-map-probe` → green** ("guest `/app/map` reads still work" — `MS-01`, `US-FEAT-ADM-03`).
- [ ] `POST /api/admin/bootstrap` requires `super_admin` **and** keeps `ADMIN_BOOTSTRAP_SECRET`; no secret value in any diff, log, or memory note (`GATE-06`).
- [ ] No route accepts identity from a query param, request body, or `x-tenant-id` header where it previously did, as a *result of this campaign*; the remaining known instances are classified in the policy with an owner (`GATE-04`, `GATE-05`).
- [ ] `npx tsc --noEmit`, `npx eslint "src/" --quiet`, `npm run test:quality`, `npm run security:scan`, `npm run build` all run with pasted tails (`GATE-11`, `GATE-14`). Baseline was exit 0 / clean before the first edit.
- [ ] MCP routes remain `deferred` to `PBI-012` with a written reason — not silently unguarded (`15-NEXT-WORK-QUEUE.md:66`).
- [ ] Every new file carries the `FILE:` skeleton; every edited file's header is truthful; FEAT-ADM-001 §7 and the tenancy domain doc point at the policy rather than restating counts (AGENTS.md §2 sync mandate, §8).
- [ ] `.ai-memory/security/` session note written with the verification tail or an explicit `NOT RUN: reason` (AGENTS.md §11 step 2, §18.6).

**Out of scope, stated so nobody "helpfully" drifts:** entitlement/quota middleware (`PBI-005` / `ENAB-005`, 402 responses); the `/api/onboard` invite-code rewrite (`PBI-002`, already `requireAuth()`-gated — see `10-DELIVERY-WAVES.md:221` `CONFLICT-009`); Firestore rules (`ENAB-003`); the hardcoded rate factors disclosed in AGENTS.md §5; error-body rewording demanded by FEAT-ADM-001 §12; adding Vitest/Supertest; changing the guard error contract; CSP/CORS changes; the §5 P0 rate reconciliation.

## 6. Verification performed while authoring this plan (2026-10-08)

All commands run from `/home/mr/Desktop/firebase-project` on `master` (`origin/HEAD → master`) with pre-existing working-tree modifications that were not touched:

| Command | Result |
|---|---|
| `awk 'END{print NR}' docs/specifications/evidence/endpoints.tsv` | `99` records (no trailing newline; `wc -l` says `98`) |
| `awk -F'\t' '$3=="guard"' …endpoints.tsv \| wc -l` / `'$3=="-"'` | `31` / `68` |
| census script (§1.2, `node - <<'EOF'`) | `TOTAL /api: 103 \| requireAuth: 23 \| adminRequireRole: 8 \| handler-check: 16 \| none: 56` |
| `wc -l < server.ts` | `8060` |
| `node -e '<package.json scripts>'` | no `test` script; `test:quality`, `security:scan`, `lint`, `build`, `dev`, `smoke` exist; no `test:security` |
| dependency scan of `package.json` | no `vitest`, no `supertest`, no `jest`; `express ^5.2.1`, `firebase-admin ^14.5.0`, `tsx ^4.23.15`, `@playwright/test ^1.63.0` |
| `npx tsc --noEmit` | exit `0`, no output — the baseline the plan must not regress |
| `git check-ignore -v credentials_export.md seeded_credentials.json` | `.gitignore:76` (`*.md`), `.gitignore:21` — both untracked; never opened |
| `grep -n "verifyIdToken" server.ts` | `492,510` (guard factories) + `1140,1398,1502,1903,2184,2497,5151,5710,5993` (in-handler) |
| `grep -n "resolvePlanningTenant" server.ts` | defined `:5965`; called `:6040,6053,6131,6142,6153,6182,6206,6231,6304` |

**Not run (and therefore not claimed):** `npm run test:quality`, `npm run build`, `npm run security:scan`, and the Playwright app-map spec — all require a live Firestore/Admin credentials path or a production bundle and were outside the planning-only mandate. Task 3, 4 and 8 run them for real. `docs/specifications/evidence/endpoints.tsv` was read, not regenerated; `credentials_export.md`, `seeded_credentials.json`, `mydatabase.db` and the personal files in `/home/mr/Downloads/` were not opened.

---
*End of Implementation Plan PBI-001*
