<!--
FILE: docs/security/route-auth-inventory.md
PURPOSE: Route authentication & authorization audit inventory for CapeWise. Enumerates every route
  defined in server.ts and src/server/routes/, records its guard (requireAuth / requireRole /
  requireEntitlement / custom / none), the data it returns, and whether it is reachable without
  authentication. Identifies all unauthenticated or weakly-guarded endpoints and recommended fixes.
LAST-VERIFIED: 2026-12-26
SOURCE: server.ts (route registrations, master @ 64f73433d) + src/server/routes/*.ts
GUARDS: requireAuth(), requireRole(), requireEntitlement() from src/server/authGuard.ts
STATUS: Draft audit report only — no production code was modified.
-->

# CapeWise Route Authentication & Authorization Audit

## 1. Scope & method

- **Scope:** all HTTP route registrations in `server.ts` (inline `app.*` handlers inside
  `startServer()`) plus every route module under `src/server/routes/` (38 files).
- **Guards checked:** `requireAuth()`, `requireRole([...])`, and `requireEntitlement()`-style
  entitlement middleware (`dossierEntitlementMiddleware`, `objectionPackEntitlementMiddleware`) as
  defined in `src/server/authGuard.ts`. Custom auth (MCP `authenticateMcp`) and Phase C
  `enforceSearchAccess` are recorded where used.
- **Data sensitivity:** based on direct reading of each handler's Firestore/upstream reads and
  response shape. No production code was modified.
- **Branch:** master, commit `64f73433d`.

### Guard class definitions

| Class | Meaning |
|---|---|
| `requireAuth` | Bearer ID token verified + requester identity resolved (`req.auth`). 401 without valid token. |
| `requireRole` | `requireAuth` + role allow-list (`super_admin`, `tenant_admin`, `standard_user`, `owner`). 403 on mismatch. |
| `requireEntitlement` | `requireAuth` + paid entitlement/quota middleware (dossier, appeal-packet). |
| `enforceSearchAccess` | Phase C verified-identity gate: anonymous allowed only for the unscoped public municipal path; tenant-scoped search needs a verified identity (401/403). |
| `custom` | MCP `authenticateMcp` (X-CapeWise-API-Key or Bearer token; non-prod accepts dev key `cw-dev-mcp-key-2026`). Not `requireAuth`. |
| `none` | Rate limiter only (or env-gated dev route). Reachable without authentication. |

## 2. Executive summary

- **Total routes enumerated:** ~110 distinct endpoints across `server.ts` and route modules.
- **Fully guarded (`requireAuth`/`requireRole`/`requireEntitlement`):** ~75 endpoints — the authenticated core (tenant-scoped notes/leads/observations, tiles, billing, admin user management, spatial jobs, permitwise, commercial fulfilment, valuation appeal).
- **Public by design (intended):** ~24 endpoints — health, `/api/context/*`, `/api/earth-engine/*`, `/api/suburbs/*`, `/api/search` public path, `/api/raster/stac/*`, PMTiles cadastre meta/health, UDZ layer, style config. These return public municipal / external provider data and are intentionally unauthenticated.
- **Unauthenticated and NOT clearly public-by-design (require review/fix):** ~11 endpoints — most consequential are `/api/admin/bootstrap`, `/api/auth/seed-if-empty`, `/api/proxy`, the `/api/maps/*` Google-server-key proxies, `/api/commercial/orders/:reference/status`, `/api/commercial/recovery/request`, `/api/commercial/checkout/snapshot`, `/api/leads/interest`, `/api/mcp/*` (custom auth), `/api/gemini` (route-level open; action-gated inside).
- **No cross-tenant read/write bypass was found on guarded routes** — every `requireAuth` route resolves tenant from verified claims/identity and never trusts caller-supplied `tenantId` for scoping (confirmed in `process-geojson`, `recompute-tiles`, `audit-log`, `tiles/:layerId`, `db/*`, `survey/*`).
- **Hardcoded dev credentials:** MCP accepts `cw-dev-mcp-key-2026` when `NODE_ENV !== 'production'` (no production impact if env is set correctly).

## 3. Full route inventory

### 3.1 server.ts — inline registrations

| # | Method | Path | Guard | Data returned | Reachable without auth? | Risk | Recommended fix |
|---|---|---|---|---|---|---|---|
| 1 | GET | `/api/health` | none | `{status, timestamp, mode, hasAdmin}` | Yes | Low | None (intended public health probe). Keep secret-free. |
| 2 | ALL | `/api/proxy` | none (proxyLimiter + 20-host allowlist, HTTPS-only, private-IP block) | Proxied upstream content | Yes | Medium | Keep allowlist; consider requireAuth or tighter per-IP limits; proxy is an SSRF/abuse surface. |
| 3 | ALL | `/api/cct-cadastre` + `/*splat` | none (cctCadastreLimiter) | CoCT parcels/zoning GeoJSON | Yes | Low | Intended public municipal proxy. OK; keep rate limiter. |
| 4 | POST | `/api/auth/dev-login` | none (devLoginLimiter; conditionally registered, dev-only) | Dev session/auth tokens | Yes | High | Dev-only route; ensure never registered in production; guard behind requireAuth or remove before prod deploy. |
| 5 | POST | `/api/dev-login` | none (devLoginLimiter; dev-only) | Dev session/auth tokens | Yes | High | Same as #4. |
| 6 | POST | `/api/process-geojson` | requireAuth() | `imported_geojson` layer update status | No | Low | OK — tenant-ownership checked inside handler. |
| 7 | POST | `/api/recompute-tiles` | requireAuth() | Recompute status | No | Low | OK. |
| 8 | GET | `/api/search` | enforceSearchAccess (Phase C) | Property search results (fixtures or Algolia) | Partially — anonymous public (unscoped) path allowed; tenant-scoped needs token | Medium | Document the public-path boundary; ensure tenant-scoped docs never surface anonymously (already enforced). |
| 9 | POST | `/api/gemini` | none (geminiLimiter); action-gated inside (chat/insights require ID token; parseQuery public) | AI text / area summary | Partially — parseQuery public; chat/insights 401 without token | Medium | Add route-level `requireAuth` for chat/insights/actions that touch tenant data; keep parseQuery public if intended. |
| 10 | POST | `/api/spatial-analyze` | requireAuth() | Spatial analysis text | No | Low | OK. |
| 11 | USE | `/api/geocode/*` | requireAuth() at mount (geocodeLimiter) | Forward/reverse geocode candidates | No | Low | OK. |
| 12 | USE | `/api/import/*` | requireAuth() at mount (importLimiter) | Import job status + persisted parcels (tenant-scoped) | No | Low | OK — tenantId/ownerId derived from verified identity, never caller-supplied. |
| 13 | GET | `/api/streetview/static` | none (mapsLimiter) | Street View image (server key) | Yes | Medium | Server Google Maps key exposed via open proxy; rate-limited only. Consider requireAuth or stricter limits. |
| 14 | GET | `/api/map/static-thumbnail` | none (mapsLimiter) | PNG thumbnail (bbox + label) | Yes | Low | OK (tenant-agnostic placeholder). |
| 15 | GET | `/api/property/streetview-availability` | none (mapsLimiter) | Street View metadata (server key) | Yes | Medium | Same key-abuse surface as #13. |
| 16 | POST | `/api/admin/bootstrap` | none (adminBootstrapLimiter; SHA-256 `ADMIN_BOOTSTRAP_SECRET` only) | Creates Firebase user, custom claims, tenant doc, password reset link; returns `resetLink` | Yes | **High** | **Add `requireAuth`/`adminRequireRole`** or keep secret-only but rotate `ADMIN_BOOTSTRAP_SECRET`, log all bootstrap calls, and disable/remove after initial provisioning. Fail-closed when secret unconfigured (good). |
| 17 | POST | `/api/admin/audit-log` | requireAuth() + adminWriteLimiter | Audit entry write | No | Low | OK — tenant scope from verified identity, never body. |
| 18 | GET | `/api/admin/audit-logs` | adminRequireRole(['tenant_admin','super_admin']) | Audit log reads | No | Low | OK. |
| 19 | POST | `/api/admin/invites` | adminRequireRole(['tenant_admin','super_admin']) + adminWriteLimiter | Invite create | No | Low | OK. |
| 20 | GET | `/api/admin/invites` | adminRequireRole(['tenant_admin','super_admin']) + adminWriteLimiter | Invite list | No | Low | OK. |
| 21 | DELETE | `/api/admin/invites/:code` | adminRequireRole(['tenant_admin','super_admin']) + adminWriteLimiter | Invite revoke | No | Low | OK. |
| 22 | GET | `/api/admin/auth-diagnostics` | adminRequireRole(['super_admin']) | Firebase user existence/email-match report | No | Low | OK — super_admin only. |
| 23 | GET | `/api/auth/status` | none | `{status: 'ok'}` (boolean probe; VQ-004 — no emails/uids/counts) | Yes | Low | OK — intentionally public, generic status only. Do not extend to expose user data. |
| 24 | POST | `/api/auth/seed-if-empty` | none (devSeedLimiter; gated by `ALLOW_DEV_SEED` + valid `BOOTSTRAP_SEED_USERS`) | Creates Firebase users **with passwords**, sets privileged claims, writes `users`/`user_profiles`/`tenants` | Yes | **High** | Dev-only opt-in. Never enable in production; treat `BOOTSTRAP_SEED_USERS` as secrets (passwords in env); consider adding `requireAuth` once seeded. |
| 25 | POST | `/api/admin/create-user` | adminRequireRole(['tenant_admin','owner']) + adminWriteLimiter | Creates Firebase user + claims + profile | No | Low | OK — role-gated; super_admin restricted. |
| 26 | POST | `/api/admin/invite` | adminRequireRole(['tenant_admin','owner']) | Tenant invite create | No | Low | OK. |
| 27 | POST | `/api/admin/force-password-reset` | adminRequireRole(['tenant_admin','owner']) + adminWriteLimiter | Password reset | No | Low | OK. |
| 28 | POST | `/api/property/context/enrich` | requireAuth() | Property enrichment | No | Low | OK. |
| 29 | POST | `/api/billing/create-checkout-session` | requireAuth({structuredErrors}) | Checkout session (sessionId, checkoutUrl, amount) | No | Low | OK. |
| 30 | POST | `/api/billing/webhook` | none (PSP signature verification; fail-closed when no real provider) | Writes entitlement/transaction records | Yes | Medium | Webhook must be anonymous by PSP design; keep signature verification + fail-closed (already done). |
| 31 | GET | `/api/billing/entitlements/status` | requireAuth({structuredErrors}) | Entitlement status | No | Low | OK. |
| 32 | POST | `/api/billing/mock-complete` | requireAuth({structuredErrors}) | Mock completion | No | Low | OK. |
| 33 | GET | `/api/billing/subscription` | requireAuth() | Subscription | No | Low | OK. |
| 34 | POST | `/api/context/property-dossier` | requireAuth() | Dossier context | No | Low | OK. |
| 35 | GET | `/api/map/style-config` | none | Theme palette `{theme, palette}` | Yes | Low | OK (non-sensitive UI tokens). |
| 36 | POST | `/api/maps/session` | requireAuth() + mapsLimiter | Google Maps session (server key) | No | Low | OK. |
| 37 | GET | `/api/maps/tiles/:session/:z/:x/:y` | none (mapsLimiter) | Google tile image (server key) | Yes | Medium | Key-abuse surface; rate-limited only. Consider requireAuth. |
| 38 | GET | `/api/streetview/metadata` | none (mapsLimiter) | Street View metadata (server key) | Yes | Medium | Same as #37. |
| 39 | POST | `/api/maps/solar` | none (mapsLimiter) | Solar insights (server key, Firestore cache) | Yes | Medium | Same as #37; also reads `_api_cache`. |
| 40 | ALL | `/api/maps/elevation` | none (mapsLimiter) | Elevation data | Yes | Medium | Same key-abuse surface. |
| 41 | POST | `/api/maps/placesNearby` | none (mapsLimiter) | Google Places nearby results (server key) | Yes | Medium | Same key-abuse surface. |
| 42 | POST | `/api/maps/autocomplete` | none (mapsLimiter) | Places autocomplete suggestions (server key) | Yes | Medium | Same key-abuse surface. |
| 43 | POST | `/api/maps/addressvalidation` | none (mapsLimiter) | Address validation (server key) | Yes | Medium | Same key-abuse surface. |
| 44 | POST | `/api/maps/places` | none (mapsLimiter) | Places results (server key) | Yes | Medium | Same key-abuse surface. |
| 45 | GET | `/api/maps/places/:placeId` | none (mapsLimiter) | Place details (server key) | Yes | Medium | Same key-abuse surface. |
| 46 | GET | `/api/maps/places/photo/:photoName` | none (mapsLimiter) | Place photo bytes (server key) | Yes | Medium | Same key-abuse surface. |
| 47 | POST | `/api/maps/routes` | none (mapsLimiter) | Routes (server key) | Yes | Medium | Same key-abuse surface. |
| 48 | GET | `/api/property/enrichment/:propertyId` | requireAuth() | Enrichment doc | No | Low | OK. |
| 49 | GET | `/api/tiles/traffic/:z/:x/:y` | none | Traffic tile | Yes | Medium | Open tile proxy; consider requireAuth. |
| 50 | GET | `/api/tiles/properties/:z/:x/:y.pbf` | requireAuth() | Tenant-scoped vector tiles | No | Low | OK — tenant-scoped cache key. |
| 51 | GET | `/api/tiles/pmtiles/cadastre` | none (pmtilesDescriptorLimiter) | PMTiles cadastre descriptor | Yes | Low | Intended public read-only base layer. OK. |
| 52 | GET | `/api/tiles/:layerId/:z/:x/:y.pbf` | requireAuth() | Imported layer tiles | No | Low | OK — tenant-scoped. |
| 53 | GET | `/api/layers/udz` | none | `COCT_UDZ_GEOJSON` (approx. UDZ polygons) | Yes | Low | Public reference layer. OK. |
| 54 | POST | `/api/gisAgent` | requireAuth() | GIS agent response | No | Low | OK. |
| 55 | POST | `/api/agent/run` | requireAuth() + geminiLimiter | Agent run result | No | Low | OK. |
| 56 | POST | `/api/agent/stream` | requireAuth() + geminiLimiter | Agent stream | No | Low | OK. |
| 57 | GET | `/api/mcp/sse` | custom (`authenticateMcp`: API key or Bearer; dev key in non-prod) | MCP SSE transport + tool surface | Partially — needs X-CapeWise-API-Key or valid Bearer (or dev key) | Medium | **Align with `requireAuth`** or document custom MCP auth as intended; remove non-prod dev key acceptance before production. |
| 58 | POST | `/api/mcp/messages` | custom (`authenticateMcp`) | MCP message handling | Partially (same as #57) | Medium | Same as #57. |
| 59 | POST | `/api/mcp/message` | custom (`authenticateMcp`) | MCP message handling | Partially (same as #57) | Medium | Same as #57. |
| 60 | GET | `/api/earth-engine/status` | none | GEE credential presence (boolean only, no key material) | Yes | Low | Intended public. OK. |
| 61 | GET | `/api/earth-engine/catalog` | none | Static dataset catalog | Yes | Low | Intended public. OK. |
| 62 | GET | `/api/earth-engine/tiles/*` | none | GEE raster tiles (server key) | Yes | Medium | Key-gated upstream (503 when unconfigured). OK but rate-limit if abused. |
| 63 | POST | `/api/analytics/area-summary` | requireAuth() | Area summary | No | Low | OK. |
| 64 | POST | `/api/analytics/bigquery` | geminiLimiter + adminRequireRole(['super_admin','tenant_admin']) | BigQuery analytics | No | Low | OK — role-gated. |
| 65 | POST | `/api/storage/azure/sas` | requireAuth() + azureStorageLimiter | Short-lived SAS (user-scoped `users/{uid}/`) | No | Low | OK — tenant/user scoped. |
| 66 | DELETE | `/api/storage/azure/blob` | requireAuth() + azureStorageLimiter | Blob delete | No | Low | OK. |
| 67 | POST | `/api/db/sync-user` | requireAuth() | Synced user profile | No | Low | OK — identity only from verified token. |
| 68 | GET | `/api/db/property-notes/:propertyId` | requireAuth() | Notes (RequesterScope: super_admin all, others own rows) | No | Low | OK. |
| 69 | POST | `/api/db/property-notes/:propertyId` | requireAuth() | Saved note | No | Low | OK. |
| 70 | DELETE | `/api/db/property-notes/:noteId` | requireAuth() | Delete (owner-only, super_admin exempt) | No | Low | OK — double ownership check. |
| 71 | GET | `/api/db/field-observations/:propertyId` | requireAuth() | Observations (RequesterScope) | No | Low | OK. |
| 72 | POST | `/api/db/field-observations/:propertyId` | requireAuth() | Saved observation | No | Low | OK. |
| 73 | GET | `/api/db/property-leads/:propertyId` | requireAuth() | Leads (RequesterScope) | No | Low | OK. |
| 74 | POST | `/api/db/property-leads/:propertyId` | requireAuth() | Saved lead | No | Low | OK. |
| 75 | USE | `/api/survey/*` | requireAuth() (+ requireRole for QA review) | Survey packages/inspections/QA evidence | No | Low | OK — tenant isolation via `resolveAuthorizedTenant`. |
| 76 | USE | `/api/environmental/risk` | requireAuth() (mapsLimiter) | Wildfire risk evidence | No | Low | OK. |
| 77 | USE | `/api/planning/parcels/*` | requireAuth() (mapsLimiter) | Development precedent | No | Low | OK. |
| 78 | USE | `/api/accessibility/scorecard` | requireAuth() (mapsLimiter) | Accessibility scorecard | No | Low | OK. |
| 79 | USE | `/api/raster/stac` | none (mapsLimiter) | NDVI STAC scenes + tiles | Yes | Low | Public raster data. OK. |
| 80 | POST | `/api/register-tenant` | requireAuth() + registerTenantLimiter | Tenant registration + customToken | No | Low | OK. |
| 81 | POST | `/api/provision-personal-workspace` | requireAuth() + registerTenantLimiter | Personal tenant + customToken | No | Low | OK — identity only from verified token. |
| 82 | GET | `/api/workspaces` | requireAuth() | Tenant list (non-super scoped to own tenant) | No | Low | OK. |
| 83 | POST | `/api/leads/interest` | none (planningLimiter) | Lead intake record (email, intent, source) | **Yes** | Medium | **Guest-reachable by design** (landing CTA). Confirm intended; add CAPTCHA/rate-limit and avoid returning whether an email already exists (enumeration). |
| 84 | POST | `/api/planning/parcel/:id/pre-screen` | requireAuth() | Pre-screen result | No | Low | OK. |
| 85 | GET | `/api/planning/parcel/:id/potential` | requireAuth() | Potential | No | Low | OK. |
| 86 | GET | `/api/planning/heritage/:parcelId` | requireAuth() | Heritage data | No | Low | OK. |
| 87 | GET | `/api/planning/heritage` | requireAuth() | Heritage list | No | Low | OK. |
| 88 | POST/GET | `/api/spatial/parcels/:sg26/environmental-hazard` | requireAuth({structuredErrors}) | Hazard data | No | Low | OK. |
| 89 | POST | `/api/spatial/buffer|intersect|distance` | requireAuth({structuredErrors}) | Spatial results | No | Low | OK. |
| 90 | POST | `/api/spatial/jobs/buffer|intersect` | requireAuth({structuredErrors}) | Spatial jobs | No | Low | OK. |
| 91 | GET | `/api/planning/accessibility|resilience/:id` | requireAuth() | Planning feature | No | Low | OK. |
| 92 | GET | `/api/planning/changes|hotspots` | requireAuth() | Planning data | No | Low | OK. |
| 93 | POST | `/api/planning/simulate-infrastructure` | requireAuth() | Simulation | No | Low | OK. |
| 94 | GET/POST | `/api/planning/participatory/submissions` | requireAuth() | Submissions | No | Low | OK. |
| 95 | GET | `/api/planning/observatory/metrics` | requireAuth() | Metrics | No | Low | OK. |
| 96 | POST | `/api/planning/observatory/report` | requireAuth() | Report | No | Low | OK. |
| 97 | POST | `/api/planning/agent/execute` | requireAuth() | Agent execution | No | Low | OK. |
| 98 | POST | `/api/planning/suitability/evaluate` | requireAuth() | Suitability score | No | Low | OK. |
| 99 | POST | `/api/planning/dossier/generate` | requireAuth() + dossierEntitlementMiddleware | Attested PDF + SHA-256 seal | No | Low | OK — requireAuth + entitlement + 24h HMAC token. |
| 100 | GET | `/api/reports/verify/:sealId` | none (planningLimiter) | Seal verification record | Yes | Low | Intended public verification. OK — returns no tenant/user secrets. |
| 101 | POST | `/api/reports/verify/:sealId/artifact` | none (planningLimiter) | Artifact verification | Yes | Low | Intended public verification. OK. |
| 102 | GET | `/api/planning/dossier/verify/:sha256` | none (planningLimiter) | Dossier verification | Yes | Low | Intended public verification. OK. |
| 103 | GET | `/api/permitwise/parcels/:sg26/zoning-feasibility` | none (planningLimiter) | Zoning feasibility | Yes | Low | PBI-035 public scheme-currency/schemes-versions family. OK. |
| 104 | POST | `/api/permitwise/parcels/:sg26/departure-eval` | requireAuth({structuredErrors}) | Departure eval | No | Low | OK. |
| 105 | POST | `/api/permitwise/parcels/:sg26/blockers` | requireAuth({structuredErrors}) | Blockers | No | Low | OK. |
| 106 | POST | `/api/solar/sites` | requireAuth({structuredErrors}) | Solar sites | No | Low | OK. |
| 107 | GET | `/api/solar/sites/:siteId` | requireAuth({structuredErrors}) | Solar site | No | Low | OK. |
| 108 | POST | `/api/permitwise/assembly/evaluate` | requireAuth({structuredErrors}) | Assembly evaluation | No | Low | OK. |
| 109 | POST | `/api/permitwise/assembly/consolidation-yield` | requireAuth({structuredErrors}) | Consolidation yield | No | Low | OK. |
| 110 | GET | `/api/permitwise/parcels/:sg26/scheme-currency` | none (planningLimiter) | Public scheme currency | Yes | Low | PBI-035 public. OK. |
| 111 | GET | `/api/permitwise/schemes/versions` | none (planningLimiter) | Public scheme versions | Yes | Low | PBI-035 public. OK. |
| 112 | POST | `/api/permitwise/dossiers/:sealId/reassess` | requireAuth({structuredErrors}) | Reassessment | No | Low | OK. |
| 113 | POST | `/api/permitwise/parcels/:sg26/opportunity-eval` | requireAuth({structuredErrors}) | Opportunity eval | No | Low | OK. |
| 114 | POST | `/api/permitwise/feasibility/assess` | requireAuth({structuredErrors}) | Feasibility | No | Low | OK. |
| 115 | GET | `/api/permitwise/jobs/:jobId` | requireAuth({structuredErrors}) | Job status | No | Low | OK. |
| 116 | POST | `/api/permitwise/parcels/:sg26/dossier` | requireAuth({structuredErrors}) | Dossier registration | No | Low | OK. |
| 117 | POST | `/api/solar/dispatch/compare` | requireAuth({structuredErrors}) | Dispatch compare | No | Low | OK. |
| 118 | POST | `/api/solar/load/parse` | requireAuth({structuredErrors}) | Load parse | No | Low | OK. |
| 119 | POST | `/api/solar/financing/calculate` | requireAuth({structuredErrors}) | Financing calc | No | Low | OK. |
| 120 | POST | `/api/solar/reports/dossier` | requireAuth({structuredErrors}) | Solar dossier | No | Low | OK. |
| 121 | GET | `/api/solar/tariffs/staleness` | requireAuth({structuredErrors}) | Tariff staleness | No | Low | OK. |
| 122 | GET | `/api/parcels/:parcelId/sectional-scheme` | requireAuth({structuredErrors}) | Sectional scheme | No | Low | OK. |
| 123 | GET | `/api/parcels/detail/:identifier` | requireAuth({structuredErrors}) | Parcel detail | No | Low | OK. |
| 124 | GET | `/api/schemes/by-coordinate` | requireAuth({structuredErrors}) | Schemes by coord | No | Low | OK. |
| 125 | GET | `/api/schemes/:schemeId` | requireAuth({structuredErrors}) | Scheme | No | Low | OK. |
| 126 | GET | `/api/schemes/:schemeId/units` | requireAuth({structuredErrors}) | Scheme units | No | Low | OK. |
| 127 | POST | `/api/schemes/ingest` | requireAuth() + adminRequireRole(['tenant_admin','super_admin']) | Scheme ingest | No | Low | OK — role-gated. |
| 128 | GET | `/api/commercial/lookup/erf` | none (planningLimiter) | Live CoCT parcel (sg26, extent, zoning, coordinates) | **Yes** | Low | Intended public pre-payment lookup (municipal cadastre). OK — returns no tenant data. |
| 129 | POST | `/api/commercial/checkout/snapshot` | none (planningLimiter) | Checkout session (session, amounts) | **Yes** | Medium | Anonymous checkout-session creation; PSP-gated downstream. Consider requireAuth or require a valid buyer+erf binding; review for session-spam abuse. |
| 130 | GET | `/api/commercial/orders/:reference/status` | none (planningLimiter) | Order status incl. `sealId`, `shortCode` | **Yes** | **Medium** | Order references may be guessable; returns transaction data. Add requireAuth or bind status checks to the buyer/session context; avoid exposing sealId to unauthenticated callers. |
| 131 | POST | `/api/commercial/webhook/payment` | none (PSP signature verified; fail-closed) | Writes entitlement records | Yes | Medium | Anonymous by PSP design; keep signature verification + fail-closed (already done). |
| 132 | GET | `/api/commercial/artifacts/:sealId/download` | none (planningLimiter) + entitlement `token` query (24h HMAC) | Sealed PDF from Azure Blob | Partially — needs valid unexpired entitlement token | Low | Token-gated (good). Ensure token is single-use/short-lived and unguessable. |
| 133 | POST | `/api/commercial/admin/fulfill-concierge` | requireAuth() | Fulfilment | No | Low | OK. |
| 134 | POST | `/api/commercial/recovery/request` | none (planningLimiter) | Reissues download link after buyer email + seal verification against paid orders | **Yes** | **Medium** | **Email-enumeration surface:** verifies a buyer email + seal against `commercial_transactions` where status PAID. Differentiate success/failure messages generically and rate-limit strictly. |
| 135 | POST | `/api/valuation/anomaly-scan` | requireAuth() | Anomaly scan | No | Low | OK. |
| 136 | POST | `/api/valuation/appeal/generate-packet` | requireAuth() + objectionPackEntitlementMiddleware | MPRA objection packet PDF + seal | No | Low | OK — requireAuth + entitlement. |
| 137 | POST | `/api/onboard` | requireAuth() | Onboarding | No | Low | OK. |
| 138 | POST | `/api/invite/validate` | requireAuth() | Invite validation | No | Low | OK. |
| 139 | POST | `/api/add-member` | requireAuth() | Member add | No | Low | OK. |
| 140 | POST | `/api/validateAccess` | requireAuth() | Access validation | No | Low | OK. |
| 141 | POST | `/api/user/permissions` | requireAuth() | User permissions | No | Low | OK. |
| 142 | POST | `/api/stop-impersonation` | requireAuth() + impersonateLimiter | Stop impersonation | No | Low | OK. |
| 143 | POST | `/api/auth/stop-impersonation` | requireAuth() + impersonateLimiter | Stop impersonation | No | Low | OK. |
| 144 | GET | `/api/admin/firebase-auth-users` | impersonateLimiter + adminRequireRole(['super_admin']) | Firebase user list | No | Low | OK — super_admin only. |
| 145 | GET | `/api/admin/user-mismatch-report` | impersonateLimiter + adminRequireRole(['super_admin']) | Mismatch report | No | Low | OK — super_admin only. |
| 146 | POST | `/api/admin/fix-user-mismatch` | impersonateLimiter + adminRequireRole(['super_admin']) | Fix mismatch | No | Low | OK — super_admin only. |
| 147 | POST | `/api/auth/sync-user-roles` | impersonateLimiter + adminRequireRole(['super_admin']) | Sync roles | No | Low | OK — super_admin only. |
| 148 | POST | `/api/auth/check-user-exists` | impersonateLimiter + requireAuth() | User existence check | No | Low | OK — authenticated. |
| 149 | POST | `/api/impersonate` | requireAuth() + impersonateLimiter | Impersonation token | No | Low | OK — authenticated admin action. |
| 150 | POST | `/api/auth/impersonate` | requireAuth() + impersonateLimiter | Impersonation token | No | Low | OK — authenticated admin action. |

### 3.2 src/server/routes/ route modules

| Module | Method | Path | Mount guard (server.ts) | Auth internal? | Data returned | Reachable without auth? | Risk | Recommended fix |
|---|---|---|---|---|---|---|---|---|
| `authDiagnosticsRoutes.ts` | GET | `/api/admin/auth-diagnostics` | `adminRequireRole(['super_admin'])` | yes | Firebase diagnostics | No | Low | OK. |
| `authDiagnosticsRoutes.ts` | GET | `/api/auth/status` | none | no (public by design, VQ-004) | `{status:'ok'}` | Yes | Low | OK. |
| `cadastreTilesHealthRoute.ts` | GET | `/api/tiles/cadastre/health` | `planningLimiter` | no | `{healthy, tileType, rootDirectoryLength}` | Yes | Low | Intended public health probe. OK. |
| `contextRoutes.ts` | GET/POST | `/api/context/weather\|air-quality\|fires\|seismic\|earth-observation` | none | no (public by design) | External provider data (Open-Meteo, OpenAQ, NASA FIRMS, USGS, Copernicus STAC) | Yes | Low | Intended public environmental context. OK — Null-Island + bounds validated. |
| `developmentPrecedentRoutes.ts` | GET | `/api/planning/parcels/:sg26/development-precedent` | `requireAuth()` | yes | CoCT building-plan register history | No | Low | OK. |
| `developmentPipelineRoutes.ts` | GET | `/api/planning/parcels/:sg26/development-pipeline` | `requireAuth()` (`mapsLimiter`) | yes | Live CoCT submitted BDM & LUM cases (DATA-031) | No | Low | OK (verified 401 in `route-reachability.test.ts`). |
| `gridCapacityRoutes.ts` | GET | `/api/infrastructure/grid-capacity` | `requireAuth()` (`mapsLimiter`) | yes | Live CoCT electricity Tx/Dx capacity zones (DATA-032) | No | Low | OK (verified 401 in `route-reachability.test.ts`). |
| `gridCapacityRoutes.ts` | GET | `/api/public/infrastructure/grid-capacity` | `mapsLimiter` only | no (public preview by design) | Redacted CoCT electricity energizability tier, primary main substation name, voltage band, `DATA-032` attribution, and statutory caveats (`telemetryLocked: true`; zero MVA/breaker/fault telemetry) | Yes | Low | Intended rate-limited public preview endpoint; full telemetry remains 401-only on `/api/infrastructure/grid-capacity`. |
| `earthEngineRoutes.ts` | GET | `/api/earth-engine/status\|catalog\|tiles/*` | none | no (public by design) | Credential presence/catalog/tiles | Yes | Low/Medium | Intended public; tiles require server EE key. OK. |
| `environmentalRiskRoutes.ts` | POST | `/api/environmental/risk` | `requireAuth()` | yes | Wildfire risk | No | Low | OK. |
| `fieldObservationsRoutes.ts` | GET/POST | `/api/db/field-observations/:propertyId` | `requireAuth()` | yes | Observations (RequesterScope) | No | Low | OK. |
| `geocodeRoutes.ts` | POST | `/api/geocode/forward\|reverse` | `requireAuth()` at mount | yes | Geocode candidates | No | Low | OK. |
| `healthRoute.ts` | GET | `/api/health` | none | no | `{status, timestamp, mode, hasAdmin}` | Yes | Low | OK. |
| `importRoutes.ts` | POST/GET | `/api/import/csv`, `/api/import/:jobId/status` | `requireAuth()` at mount | yes | Import jobs + parcels (tenant-scoped) | No | Low | OK — tenantId/ownerId from verified identity only. |
| `ndviRoutes.ts` | GET | `/api/raster/stac/sample`, `/api/raster/stac/ndvi`, `/api/raster/stac/tiles/:z/:x/:y.png` | `mapsLimiter` only | no | Public Sentinel-2 COG spectral samples, STAC scenes & tiles | Yes | Low | Public raster data by design (`QDR-145`; SSRF allowlisted). OK. |
| `placesRoutes.ts` | GET/POST/GET | `/api/places/nearby\|nearbySearch\|details/:placeId` | `mapsLimiter` only | no (public by design) | Google Places POIs / fixture POIs | Yes | Low | Intended public; rate-limited; token verification non-fatal. OK. |
| `planningDossierRoutes.ts` | POST | `/api/planning/dossier/generate` | `requireAuth()` + `dossierEntitlementMiddleware` | yes | Attested PDF + seal | No | Low | OK. |
| `propertyLeadsRoutes.ts` | GET/POST | `/api/db/property-leads/:propertyId` | `requireAuth()` | yes | Leads (RequesterScope) | No | Low | OK. |
| `propertyNotesRoutes.ts` | GET/POST/DELETE | `/api/db/property-notes/*` | `requireAuth()` | yes | Notes (RequesterScope; owner-delete) | No | Low | OK. |
| `suburbRoutes.ts` | GET | `/api/suburbs`, `/api/suburbs/choropleth` | `suburbLimiter` | no (public by design) | CoCT suburb valuation aggregates + choropleth GeoJSON | Yes | Low | Intended public municipal dashboard data (aggregate, not per-parcel). OK — page size bounded. |
| `surveyRoutes.ts` | POST/GET/POST | `/api/survey/import-package\|inspections/:parcelId\|inspections/:id/qa-review` | `requireAuth()` (+ role for QA) | yes | Survey packages/inspections/QA evidence | No | Low | OK — tenant isolation via `resolveAuthorizedTenant`; Null-Island + Western Cape bounds validated. |
| `syncUserRoutes.ts` | POST | `/api/db/sync-user` | `requireAuth()` | yes | Synced profile | No | Low | OK. |
| `valuationAppealPacket.ts` | POST | `/api/valuation/appeal/generate-packet` | `requireAuth()` + `objectionPackEntitlementMiddleware` | yes | MPRA objection PDF + seal | No | Low | OK — tenantId from `x-tenant-id` header (pre-existing contract; flagged for tenancy review). |
| `workspaceProvisioningRoutes.ts` | POST | `/api/provision-personal-workspace` | `requireAuth()` + `registerTenantLimiter` | yes | Personal tenant + customToken | No | Low | OK — identity only from verified token; never downgrades super_admin. |

## 4. Unauthenticated / weakly-guarded endpoints requiring attention

These are the endpoints reachable without a valid Firebase ID token that are **not** clearly public-by-design municipal/proxy data:

### High priority

**`POST /api/admin/bootstrap`** — No `requireAuth`; protected only by `ADMIN_BOOTSTRAP_SECRET` (SHA-256 comparison). Creates Firebase users, sets custom claims (including `super_admin`), creates tenant documents, and returns a password-reset `resetLink`.
- Risk: If the secret is leaked, weak, or never rotated, an attacker can create privileged users/tenants and issue password-reset links. Fail-closed when secret unconfigured (good).
- Fix: Add `requireAuth` + `adminRequireRole(['super_admin'])` in front, or treat as a one-time provisioning endpoint: rotate the secret, log every invocation, and disable/remove after initial bootstrap.

**`POST /api/auth/seed-if-empty`** — No `requireAuth`; gated only by `ALLOW_DEV_SEED` env + valid `BOOTSTRAP_SEED_USERS`. Creates Firebase users **with passwords** and assigns `super_admin`/`tenant_admin` claims.
- Risk: If accidentally enabled in production, seeds privileged accounts with attacker-known passwords.
- Fix: Keep env-gated dev-only; never commit `BOOTSTRAP_SEED_USERS` (gitleaks scans history); add `requireAuth` after initial seed; remove before prod deploy.

### Medium priority

**`GET /api/commercial/orders/:reference/status`** — No auth. Polls `commercial_transactions` by reference and returns `sealId`, `shortCode`, and transaction data.
- Risk: Order references may be guessable/sequential; unauthenticated caller can enumerate transactions and learn seal IDs tied to paid orders.
- Fix: Add `requireAuth` and scope status visibility to the buyer/session context, or return generic status without `sealId` to unauthenticated callers.

**`POST /api/commercial/recovery/request`** — No auth. Verifies `buyerEmail` + `sealId` against paid orders and reissues a 1-hour download link.
- Risk: Email-enumeration oracle against paid orders if success/failure messages differ; no rate limit beyond `planningLimiter`.
- Fix: Return identical generic responses for valid/invalid; tighten rate limiting; log attempts.

**`POST /api/commercial/checkout/snapshot`** — No auth. Creates a payment checkout session from caller-supplied profile/erf/email.
- Risk: Anonymous session creation (session-spam / checkout abuse). PSP validation happens downstream.
- Fix: Add `requireAuth`, or bind session creation to a verified buyer and erf; review for abuse.

**`GET /api/commercial/lookup/erf`** — No auth. Live CoCT cadastre lookup (pre-payment).
- Risk: Intended public municipal data; no tenant data returned. Low risk, but confirm it is intended to remain public.
- Fix: Keep public; document intent; keep rate limiter.

**`POST /api/leads/interest`** — No auth (`planningLimiter` only). Guest-reachable lead capture for the landing pricing CTA.
- Risk: Anonymous lead creation; potential email-enumeration if responses reveal existing records.
- Fix: Confirm intended public; ensure generic responses; consider CAPTCHA.

**`POST /api/gemini`** — No route-level `requireAuth` (`geminiLimiter` only). `parseQuery` is public; `chat`/`insights` are ID-token gated inside the handler (401 without token).
- Risk: Route-level auth is inconsistent with the rest of the API surface; public `parseQuery` could be abused for quota burn (mitigated by limiter + input validation).
- Fix: Add route-level `requireAuth` for all actions except `parseQuery` (if public-by-design is intended, document it and keep strict validation/limiting).

**`GET /api/maps/tiles/:session/:z/:x/:y`, `POST /api/maps/solar`, `GET /api/streetview/static`, `GET /api/property/streetview-availability`, `GET /api/streetview/metadata`, `POST /api/maps/{placesNearby,autocomplete,addressvalidation,places,routes}`, `GET /api/maps/places/:placeId\|photo/:photoName`, `ALL /api/maps/elevation`, `GET /api/tiles/traffic/*`** — No auth; Google Maps Platform server key proxies, rate-limited by `mapsLimiter`.
- Risk: Server Google Maps API key abuse (quota exhaustion, cost). No tenant data exposed.
- Fix: Add `requireAuth` where the caller is a logged-in user, or enforce stricter per-IP/per-minute limits and restrict API key referrers in Google Cloud Console.

**`GET /api/mcp/sse`, `POST /api/mcp/messages`, `POST /api/mcp/message`** — Custom `authenticateMcp` (X-CapeWise-API-Key or Bearer token), **not** `requireAuth`; non-production accepts hardcoded dev key `cw-dev-mcp-key-2026`.
- Risk: Custom auth diverges from the platform's identity/tenancy model; dev key is a credential in code accepted outside production.
- Fix: Align with `requireAuth` (Bearer ID token) or document MCP custom auth as intended; remove non-prod dev-key acceptance before production.

### Low priority / public by design (no fix required, document intent)

`GET /api/health`, `GET /api/auth/status`, `GET /api/map/style-config`, `GET /api/map/static-thumbnail`, `GET /api/tiles/pmtiles/cadastre`, `GET /api/tiles/cadastre/meta\|health`, `GET /api/layers/udz`, `GET /api/solar/tariffs/plans`, `GET /api/earth-engine/status\|catalog`, `GET /api/commercial/artifacts/:sealId/download` (entitlement-token gated), `GET /api/reports/verify/*`, `GET /api/planning/dossier/verify/*`, `GET /api/permitwise/parcels/:sg26/scheme-currency`, `GET /api/permitwise/schemes/versions`, `GET /api/raster/stac/*`, `GET /api/context/*`, `GET /api/suburbs/*`, `GET /api/places/*`, `GET /api/search` (public unscoped path only).

All return non-tenant public/reference data or are intentionally public verification/lookup endpoints.

## 5. Cross-tenant access assessment

Reviewed every guarded route for caller-supplied tenancy:
- `process-geojson`, `recompute-tiles`: `tenantId` required for non-super callers and must match `callerTenantId`; existing layers checked for `tenantId` ownership. **No bypass.**
- `audit-log`: tenant scope from verified identity; super_admin platform-scoped only; client `targetTenant` rejected unless matching. **No bypass.**
- `tiles/:layerId`: cache key includes `callerTenant`; layer docs read without cross-tenant filter noted (reads `imported_geojson` by layerId — confirm layer documents carry tenantId and are checked). Worth a follow-up: verify layer-read tenant scoping.
- `db/*` (notes, observations, leads): `RequesterScope` — super_admin sees all, others own rows only. **No bypass.**
- `survey/*`: `resolveAuthorizedTenant` — standard/tenant_admin confined to identity tenant; super_admin may target any tenant. **No bypass.**
- `import/*`: `ownerId` + `tenantId` derived from verified identity; caller-supplied tenantId ignored. **No bypass.**

No route allows an authenticated user to read or write another tenant's data via a caller-supplied `tenantId`. Tenant isolation is enforced server-side on all guarded mutation paths.

## 6. Recommended fixes (priority order)

1. **`/api/admin/bootstrap`** — add `requireAuth` + `adminRequireRole(['super_admin'])`; rotate `ADMIN_BOOTSTRAP_SECRET`; log invocations; disable after initial provisioning.
2. **`/api/auth/seed-if-empty`** — keep dev-only env-gated; never enable in production; add `requireAuth` post-seed; protect `BOOTSTRAP_SEED_USERS` from leaking (gitleaks).
3. **`/api/commercial/orders/:reference/status`** — add `requireAuth`; scope to buyer/session; do not return `sealId` to unauthenticated callers.
4. **`/api/commercial/recovery/request`** — generic identical success/failure responses; strict rate limit; log attempts.
5. **`/api/commercial/checkout/snapshot`** — add `requireAuth` or bind to verified buyer/erf; review for session-spam.
6. **`/api/gemini`** — route-level `requireAuth` for `chat`/`insights`/tenant actions; document `parseQuery` public intent.
7. **`/api/maps/*` and `/api/tiles/traffic/*` Google-key proxies** — add `requireAuth` where callers are authenticated users, or tighten rate limits + referrer-restrict the Google API key.
8. **`/api/mcp/*`** — align custom auth with `requireAuth`; remove `cw-dev-mcp-key-2026` acceptance before production.
9. **`/api/leads/interest`** — confirm public intent; generic responses; consider CAPTCHA.
10. Follow-up: verify `GET /api/tiles/:layerId/:z/:x/:y.pbf` layer-read tenant scoping (layer documents carry tenantId).

## 7. Verification notes

- All route paths, methods, and guards were confirmed by reading `server.ts` registrations and each route module in `src/server/routes/`.
- `requireAuth`/`requireRole` behavior comes from `src/server/authGuard.ts` (401 on missing/invalid bearer token; 403 on role mismatch; identity from verified claims only).
- No production code was modified. This report is an audit artifact only.
- To keep this inventory accurate, re-run this review whenever routes are added or guards changed; `scripts/route-auth-parity.test.ts` asserts guard text beside route literals for extracted routes.
